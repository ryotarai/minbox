package server

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/ryotarai/minbox/internal/devices"
	"github.com/ryotarai/minbox/internal/store"
	"github.com/ryotarai/minbox/internal/webauthn"
)

// Passkeys: a browser that is not paired signs in with a passkey (WebAuthn)
// registered on a paired browser (Settings › Passkeys), and becomes a paired
// device then, as accepting its pairing request would make it: its own device
// key (lib/device.ts) is added to devices.json, and it gets the same session
// cookie. It signs in with that key from then on, and shows in Settings ›
// Devices, where it can be revoked. Revoking the device that registered a
// passkey deletes the passkey too.
//
// Origins and RP IDs. The origins passkeys work at are the server's own, never
// what a request names:
//   - http://localhost:<the port this connection reached>, for a request
//     straight to loopback (not through a proxy);
//   - the configured public origins (Config.PublicOrigins: tailscale serve's
//     https://<MagicDNS name>[:port]).
//
// A ceremony's origin is the one of these the page's Origin header equals, and
// clientDataJSON must name exactly that origin: a page of another port of the
// same host (a dev server on localhost:3000) shares the RP ID, so the
// authenticator offers it the passkey, but its assertion names its own origin
// and is refused. The RP ID is the origin's host name: a passkey registered on
// localhost works only on localhost, one registered on the tailnet name only
// there. WebAuthn needs a secure context and a host name, so plain http:// on
// another host and IP addresses never qualify (the pairing screen hides the
// button and says why).
//
// Checks: single-use challenges (5 minutes, in memory, bound to the origin;
// a registration's to the device asking, a sign-in's to the device key the
// browser will pair, whose signature over the challenge it must send);
// clientDataJSON's type, challenge and exact origin; the RP ID hash; user
// presence and verification; ES256 / RS256 signatures; the signature counter
// (a counter that does not move forward is refused, unless both are 0 as
// synced passkeys send); size bounds on every field.
//
// Limits: per client address (clientIP: X-Forwarded-For only from tailscale
// serve) and overall, per minute. The overall sign-in limit counts failed
// sign-ins only, so the person's own sign-in is refused only while someone
// else fails more than passkeyLoginFailAll times a minute; that someone is a
// process on this machine or the person's own Tailscale identity (the guard
// refuses other users), and pairing by code keeps working meanwhile.
//
// The log gets a line per registration, rename, deletion and sign-in (refusals
// too), with passkey ids and names only: never key material, challenges or
// responses.

const (
	passkeyChallengeTTL = 5 * time.Minute
	// Ceremonies waiting, per kind: sign-ins cannot crowd out registrations.
	passkeyMaxPendingLogin    = 1000
	passkeyMaxPendingRegister = 100
	// Per client address per window, and over all addresses.
	passkeyLoginPerIP     = 10
	passkeyLoginFailAll   = 60
	passkeyOptionsPerIP   = 30
	passkeyOptionsAll     = 300
	passkeyRateWindow     = time.Minute
	passkeyRateMaxEntries = 10000
	passkeyNameMax        = 64
	// Request bodies: the largest field (64 KB of attestation) as base64, and the rest.
	passkeyBodyMax = 128 << 10
)

type passkeyCeremony struct {
	kind       string // "register" | "login"
	origin     string
	rpID       string
	expires    time.Time
	deviceID   string // register: the device asking
	userHandle []byte // register
	name       string // register
	deviceKey  string // login: the device key (base64 SPKI DER) to pair
}

type rateWindow struct {
	start time.Time
	n     int
}

type passkeyState struct {
	ceremonies map[string]passkeyCeremony // base64url challenge → ceremony
	rate       map[string]*rateWindow
}

func newPasskeyState() passkeyState {
	return passkeyState{ceremonies: map[string]passkeyCeremony{}, rate: map[string]*rateWindow{}}
}

// over reports whether key reached max in its window (without counting). Callers hold a.mu.
func (p *passkeyState) over(key string, max int, now time.Time) bool {
	w := p.rate[key]
	return w != nil && now.Sub(w.start) < passkeyRateWindow && w.n >= max
}

// count counts one for key; false when the table is full (then every new
// address is refused until windows run out). Callers hold a.mu.
func (p *passkeyState) count(key string, now time.Time) bool {
	w := p.rate[key]
	if w == nil || now.Sub(w.start) >= passkeyRateWindow {
		if w == nil && len(p.rate) >= passkeyRateMaxEntries {
			for k, v := range p.rate {
				if now.Sub(v.start) >= passkeyRateWindow {
					delete(p.rate, k)
				}
			}
			if len(p.rate) >= passkeyRateMaxEntries {
				return false
			}
		}
		w = &rateWindow{start: now}
		p.rate[key] = w
	}
	w.n++
	return true
}

// passkeyAllow counts an attempt against every limit given; false (nothing
// counted) when one is reached.
func (s *Server) passkeyAllow(limits map[string]int) bool {
	a := s.devAuth
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	for k, max := range limits {
		if a.passkey.over(k, max, now) {
			return false
		}
	}
	for k := range limits {
		if !a.passkey.count(k, now) {
			return false
		}
	}
	return true
}

// passkeyFailed counts a failed sign-in towards the overall limit.
func (s *Server) passkeyFailed() {
	a := s.devAuth
	a.mu.Lock()
	a.passkey.count("login-fail:*", time.Now())
	a.mu.Unlock()
}

func (s *Server) passkeyLoginLocked() bool {
	a := s.devAuth
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.passkey.over("login-fail:*", passkeyLoginFailAll, time.Now())
}

// passkeyOrigins are the origins passkeys work at for this request (see the top).
func (s *Server) passkeyOrigins(r *http.Request) []string {
	var out []string
	if !remote(r) {
		if la, ok := r.Context().Value(http.LocalAddrContextKey).(net.Addr); ok {
			if _, port, err := net.SplitHostPort(la.String()); err == nil && port != "" {
				out = append(out, "http://localhost:"+port)
			}
		}
	}
	for _, o := range s.cfg.PublicOrigins {
		if u, err := url.Parse(strings.ToLower(strings.TrimSuffix(o, "/"))); err == nil && u.Scheme == "https" && u.Host != "" {
			if u.Port() == "443" {
				u.Host = u.Hostname()
			}
			out = append(out, u.Scheme+"://"+u.Host)
		}
	}
	return out
}

// passkeyOrigin answers which of the server's origins the page is on (its
// Origin header must be one) and its RP ID, or why passkeys do not work there.
func (s *Server) passkeyOrigin(r *http.Request) (origin, rpID string, err error) {
	o := strings.ToLower(r.Header.Get("Origin"))
	if o == "" {
		return "", "", errors.New("the request has no Origin")
	}
	u, err := url.Parse(o)
	if err != nil || u.Host == "" {
		return "", "", errors.New("the request's Origin is not an origin")
	}
	for _, mine := range s.passkeyOrigins(r) {
		if o == mine {
			mu, _ := url.Parse(mine)
			return mine, mu.Hostname(), nil
		}
	}
	host := u.Hostname()
	switch {
	case net.ParseIP(host) != nil:
		return "", "", errors.New("passkeys need a host name, not an IP address: open minbox at localhost or its https:// name")
	case u.Scheme != "https" && host != "localhost":
		return "", "", errors.New("passkeys need https:// (or http://localhost)")
	}
	return "", "", errors.New("passkeys work only at this minbox's own addresses (http://localhost:<its port>, or its tailscale serve name), not " + o)
}

// passkeyOriginOf: for a GET (no Origin header), the server's origin whose host name the request names.
func (s *Server) passkeyOriginOf(r *http.Request) (string, string, string) {
	host := strings.ToLower(requestHost(r))
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	for _, o := range s.passkeyOrigins(r) {
		if u, _ := url.Parse(o); u != nil && u.Hostname() == host {
			return o, host, ""
		}
	}
	if net.ParseIP(strings.Trim(host, "[]")) != nil {
		return "", "", "Passkeys need a host name, not an IP address: open minbox at localhost or its https:// name."
	}
	return "", "", "Passkeys work only at this minbox's own addresses: http://localhost:<its port>, or its tailscale serve name."
}

// newCeremony issues a single-use challenge.
func (s *Server) newCeremony(c passkeyCeremony) (string, error) {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	key := webauthn.B64.EncodeToString(b)
	a := s.devAuth
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	n := 0
	for k, v := range a.passkey.ceremonies {
		if now.After(v.expires) {
			delete(a.passkey.ceremonies, k)
		} else if v.kind == c.kind {
			n++
		}
	}
	max := passkeyMaxPendingLogin
	if c.kind == "register" {
		max = passkeyMaxPendingRegister
	}
	if n >= max {
		return "", errors.New("too many passkey requests at once; try again in a few minutes")
	}
	c.expires = now.Add(passkeyChallengeTTL)
	a.passkey.ceremonies[key] = c
	return key, nil
}

// takeCeremony answers a challenge's ceremony once: a second answer finds nothing.
func (s *Server) takeCeremony(challenge, kind string) (passkeyCeremony, []byte, bool) {
	a := s.devAuth
	a.mu.Lock()
	c, ok := a.passkey.ceremonies[challenge]
	delete(a.passkey.ceremonies, challenge)
	a.mu.Unlock()
	if !ok || c.kind != kind || time.Now().After(c.expires) {
		return passkeyCeremony{}, nil, false
	}
	raw, err := webauthn.DecodeB64(challenge)
	if err != nil {
		return passkeyCeremony{}, nil, false
	}
	return c, raw, true
}

// decodePasskey reads a passkey request's JSON body, smaller than other bodies.
func decodePasskey(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, passkeyBodyMax)
	return decode(w, r, v)
}

func cleanPasskeyName(name string) string {
	name = strings.Map(func(c rune) rune {
		if c < 0x20 || c == 0x7f {
			return ' '
		}
		return c
	}, strings.TrimSpace(name))
	if r := []rune(name); len(r) > passkeyNameMax {
		name = strings.TrimSpace(string(r[:passkeyNameMax]))
	}
	return name
}

type passkeyJSON struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	RPID       string     `json:"rp_id"`
	Synced     bool       `json:"synced"`
	CreatedAt  time.Time  `json:"created_at"`
	LastUsedAt *time.Time `json:"last_used_at"`
	ThisHost   bool       `json:"this_host"`
	Algorithm  string     `json:"algorithm"`
	// CreatedFrom: the name of the paired browser that registered it (revoking that browser deletes it).
	CreatedFrom string `json:"created_from"`
}

func (s *Server) toPasskeyJSON(p store.Passkey, rpID string) passkeyJSON {
	alg := "ES256"
	if p.Alg == webauthn.AlgRS256 {
		alg = "RS256"
	}
	from := ""
	if d, ok := s.lookupDevice(p.CreatedByDevice); ok {
		from = d.Name
	}
	return passkeyJSON{ID: p.ID, Name: p.Name, RPID: p.RPID, Synced: p.BackupEligible, CreatedAt: p.CreatedAt, LastUsedAt: p.LastUsedAt, ThisHost: p.RPID == rpID, Algorithm: alg, CreatedFrom: from}
}

// orphaned: the device that registered the passkey is gone (revoked, from the
// CLI too): the passkey is deleted and lets no one in. When devices.json
// cannot be read, nothing is deleted: the error is answered instead.
func (s *Server) orphaned(r *http.Request, p store.Passkey) (bool, error) {
	_, ok, err := s.lookupDeviceErr(p.CreatedByDevice)
	if err != nil {
		return false, err
	}
	if ok {
		return false, nil
	}
	if _, err := s.store.DeletePasskey(r.Context(), p.ID); err == nil {
		log.Printf("passkey: deleted %s %q: device %s that registered it was revoked", p.ID, p.Name, p.CreatedByDevice)
	}
	return true, nil
}

// ---- registration (a paired browser) ----

func (s *Server) passkeyDevice(w http.ResponseWriter, r *http.Request) *devices.Device {
	t := trustOf(r)
	if t.device == nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "this browser is not paired with this minbox", "code": "unpaired"})
		return nil
	}
	return t.device
}

func (s *Server) listPasskeys(w http.ResponseWriter, r *http.Request) {
	if s.passkeyDevice(w, r) == nil {
		return
	}
	list, err := s.store.ListPasskeys(r.Context())
	if err != nil {
		storeError(w, err)
		return
	}
	_, rpID, whyNot := s.passkeyOriginOf(r)
	out := []passkeyJSON{}
	for _, p := range list {
		gone, err := s.orphaned(r, p)
		if err != nil {
			storeError(w, err)
			return
		}
		if !gone {
			out = append(out, s.toPasskeyJSON(p, rpID))
		}
	}
	writeJSON(w, 200, map[string]any{"passkeys": out, "rp_id": rpID, "unavailable": whyNot})
}

func (s *Server) passkeyRegisterOptions(w http.ResponseWriter, r *http.Request) {
	dev := s.passkeyDevice(w, r)
	if dev == nil {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if !decodePasskey(w, r, &req) {
		return
	}
	name := cleanPasskeyName(req.Name)
	if name == "" {
		httpError(w, 400, "name the passkey")
		return
	}
	origin, rpID, err := s.passkeyOrigin(r)
	if err != nil {
		httpError(w, 400, err.Error())
		return
	}
	handle := make([]byte, 32)
	_, _ = rand.Read(handle)
	challenge, err := s.newCeremony(passkeyCeremony{kind: "register", origin: origin, rpID: rpID, deviceID: dev.ID, userHandle: handle, name: name})
	if err != nil {
		httpError(w, http.StatusTooManyRequests, err.Error())
		return
	}
	list, err := s.store.ListPasskeys(r.Context())
	if err != nil {
		storeError(w, err)
		return
	}
	exclude := []map[string]string{}
	for _, p := range list {
		if p.RPID == rpID {
			exclude = append(exclude, map[string]string{"type": "public-key", "id": webauthn.B64.EncodeToString(p.CredentialID)})
		}
	}
	// PublicKeyCredentialCreationOptions, binary values as base64url.
	writeJSON(w, 200, map[string]any{
		"challenge": challenge,
		"rp":        map[string]string{"id": rpID, "name": "minbox"},
		"user":      map[string]string{"id": webauthn.B64.EncodeToString(handle), "name": "minbox: " + name, "displayName": name},
		"pubKeyCredParams": []map[string]any{
			{"type": "public-key", "alg": webauthn.AlgES256},
			{"type": "public-key", "alg": webauthn.AlgRS256},
		},
		"timeout":     int(passkeyChallengeTTL / time.Millisecond),
		"attestation": "none",
		"authenticatorSelection": map[string]any{
			"residentKey": "required", "requireResidentKey": true, "userVerification": "required",
		},
		"excludeCredentials": exclude,
	})
}

func (s *Server) passkeyRegister(w http.ResponseWriter, r *http.Request) {
	dev := s.passkeyDevice(w, r)
	if dev == nil {
		return
	}
	var req struct {
		Challenge         string `json:"challenge"`
		CredentialID      string `json:"credential_id"`
		ClientDataJSON    string `json:"client_data_json"`
		AttestationObject string `json:"attestation_object"`
	}
	if !decodePasskey(w, r, &req) {
		return
	}
	refuse := func(why string) {
		log.Printf("passkey: registration refused for device %s: %s", dev.ID, why)
		httpError(w, 400, "the passkey could not be registered: "+why)
	}
	c, raw, ok := s.takeCeremony(req.Challenge, "register")
	if !ok {
		refuse("the request expired or was used already; try again")
		return
	}
	if c.deviceID != dev.ID {
		refuse("it was started by another browser")
		return
	}
	if origin, _, err := s.passkeyOrigin(r); err != nil || origin != c.origin {
		refuse("it was started on another origin")
		return
	}
	cd, err1 := webauthn.DecodeB64(req.ClientDataJSON)
	att, err2 := webauthn.DecodeB64(req.AttestationObject)
	credID, err3 := webauthn.DecodeB64(req.CredentialID)
	if err1 != nil || err2 != nil || err3 != nil {
		refuse("the response is not base64url")
		return
	}
	if err := webauthn.CheckSizes(len(credID), len(cd), len(att), 0); err != nil {
		refuse(err.Error())
		return
	}
	cred, err := webauthn.VerifyRegistration(webauthn.Expect{Challenge: raw, RPID: c.rpID, Origin: c.origin}, cd, att)
	if err != nil {
		refuse(err.Error())
		return
	}
	if subtle.ConstantTimeCompare(cred.ID, credID) != 1 {
		refuse("the credential id does not match its attested data")
		return
	}
	p := &store.Passkey{CredentialID: cred.ID, PublicKey: cred.PublicKey, Alg: cred.Alg, SignCount: cred.SignCount, Name: c.name, RPID: c.rpID,
		UserHandle: c.userHandle, BackupEligible: cred.Flags&webauthn.FlagBE != 0, CreatedByDevice: dev.ID}
	if err := s.store.CreatePasskey(r.Context(), p); err != nil {
		if errors.Is(err, store.ErrPasskeyExists) {
			httpError(w, 409, err.Error())
			return
		}
		storeError(w, err)
		return
	}
	log.Printf("passkey: registered %s %q for %s by device %s (%s)", p.ID, p.Name, p.RPID, dev.ID, dev.Name)
	s.publishDevices()
	writeJSON(w, 201, map[string]any{"ok": true, "passkey": s.toPasskeyJSON(*p, c.rpID)})
}

func (s *Server) renamePasskey(w http.ResponseWriter, r *http.Request) {
	dev := s.passkeyDevice(w, r)
	if dev == nil {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if !decodePasskey(w, r, &req) {
		return
	}
	name := cleanPasskeyName(req.Name)
	if name == "" {
		httpError(w, 400, "name the passkey")
		return
	}
	id := r.PathValue("id")
	if err := s.store.RenamePasskey(r.Context(), id, name); err != nil {
		storeError(w, err)
		return
	}
	log.Printf("passkey: renamed %s to %q by device %s", id, name, dev.ID)
	s.publishDevices()
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// deletePasskey forgets a passkey. The browsers that signed in with it stay
// paired (each has its own device key): revoke them in Settings › Devices.
func (s *Server) deletePasskey(w http.ResponseWriter, r *http.Request) {
	dev := s.passkeyDevice(w, r)
	if dev == nil {
		return
	}
	p, err := s.store.DeletePasskey(r.Context(), r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	log.Printf("passkey: deleted %s %q (%s) by device %s", p.ID, p.Name, p.RPID, dev.ID)
	s.publishDevices()
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// ---- sign-in (a browser not paired yet) ----

func (s *Server) passkeyLoginOptions(w http.ResponseWriter, r *http.Request) {
	ip := s.clientIP(r)
	if !s.passkeyAllow(map[string]int{"options:" + ip: passkeyOptionsPerIP, "options:*": passkeyOptionsAll}) {
		httpError(w, http.StatusTooManyRequests, "too many passkey sign-ins; wait a minute")
		return
	}
	var req struct {
		// The browser's own device key (lib/device.ts), the one it will pair.
		PublicKey string `json:"public_key"`
	}
	if !decodePasskey(w, r, &req) {
		return
	}
	_, der, err := devices.ParsePublicKey(req.PublicKey)
	if err != nil {
		httpError(w, 400, "this browser's key: "+err.Error())
		return
	}
	origin, rpID, err := s.passkeyOrigin(r)
	if err != nil {
		httpError(w, 400, err.Error())
		return
	}
	challenge, err := s.newCeremony(passkeyCeremony{kind: "login", origin: origin, rpID: rpID, deviceKey: base64.StdEncoding.EncodeToString(der)})
	if err != nil {
		httpError(w, http.StatusTooManyRequests, err.Error())
		return
	}
	// PublicKeyCredentialRequestOptions: no allowCredentials, the authenticator offers its passkeys for this host.
	writeJSON(w, 200, map[string]any{
		"challenge":        challenge,
		"rpId":             rpID,
		"timeout":          int(passkeyChallengeTTL / time.Millisecond),
		"userVerification": "required",
		"allowCredentials": []any{},
	})
}

func (s *Server) passkeyLogin(w http.ResponseWriter, r *http.Request) {
	ip := s.clientIP(r)
	if s.passkeyLoginLocked() || !s.passkeyAllow(map[string]int{"login:" + ip: passkeyLoginPerIP}) {
		log.Printf("passkey: sign-in from %s refused: rate limited", ip)
		httpError(w, http.StatusTooManyRequests, "too many passkey sign-ins; wait a minute")
		return
	}
	var req struct {
		Challenge         string `json:"challenge"`
		CredentialID      string `json:"credential_id"`
		ClientDataJSON    string `json:"client_data_json"`
		AuthenticatorData string `json:"authenticator_data"`
		Signature         string `json:"signature"`
		UserHandle        string `json:"user_handle"`
		// The browser's own device key, as sent for the options, and its signature
		// over the challenge (base64 IEEE P1363, as /api/devices/auth): it holds the key.
		PublicKey       string `json:"public_key"`
		DeviceSignature string `json:"device_signature"`
		Browser         string `json:"browser"` // "Chrome on Mac"
	}
	if !decodePasskey(w, r, &req) {
		return
	}
	pkID := ""
	// The overall cap counts only failures that used up a real challenge: garbage
	// (an unknown challenge) costs nothing to send, and must not lock the person out.
	ceremony := false
	refuse := func(why string) {
		if ceremony {
			s.passkeyFailed()
		}
		log.Printf("passkey: sign-in from %s refused (passkey %s): %s", ip, orNone(pkID), why)
		httpError(w, http.StatusUnauthorized, "the passkey sign-in failed")
	}
	c, raw, ok := s.takeCeremony(req.Challenge, "login")
	if !ok {
		refuse("unknown, used or expired challenge")
		return
	}
	ceremony = true
	if origin, _, err := s.passkeyOrigin(r); err != nil || origin != c.origin {
		refuse("another origin than the challenge's")
		return
	}
	pub, der, err := devices.ParsePublicKey(req.PublicKey)
	if err != nil || base64.StdEncoding.EncodeToString(der) != c.deviceKey {
		refuse("another device key than the challenge's")
		return
	}
	dsig, err := base64.StdEncoding.DecodeString(req.DeviceSignature)
	if err != nil || !devices.Verify(pub, passkeyDeviceSigned(raw), dsig) {
		refuse("no valid signature of the device key over the challenge")
		return
	}
	credID, err0 := webauthn.DecodeB64(req.CredentialID)
	cd, err1 := webauthn.DecodeB64(req.ClientDataJSON)
	ad, err2 := webauthn.DecodeB64(req.AuthenticatorData)
	sig, err3 := webauthn.DecodeB64(req.Signature)
	uh, err4 := webauthn.DecodeB64(req.UserHandle)
	if err0 != nil || err1 != nil || err2 != nil || err3 != nil || err4 != nil || len(credID) == 0 {
		refuse("the response is not base64url")
		return
	}
	if err := webauthn.CheckSizes(len(credID), len(cd), len(ad), len(sig)); err != nil {
		refuse(err.Error())
		return
	}
	p, err := s.store.PasskeyByCredentialID(r.Context(), credID)
	if errors.Is(err, store.ErrNotFound) {
		refuse("no such passkey (deleted, or registered on another minbox)")
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	pkID = p.ID
	if gone, err := s.orphaned(r, *p); err != nil {
		log.Printf("passkey: sign-in from %s refused (passkey %s): devices.json: %v", ip, p.ID, err)
		storeError(w, err)
		return
	} else if gone {
		refuse("the browser that registered it was revoked")
		return
	}
	if p.RPID != c.rpID {
		refuse("the passkey belongs to " + p.RPID + ", not " + c.rpID)
		return
	}
	// A discoverable credential always answers its user handle.
	if subtle.ConstantTimeCompare(uh, p.UserHandle) != 1 {
		refuse("user handle mismatch")
		return
	}
	got, err := webauthn.VerifyAssertion(webauthn.Expect{Challenge: raw, RPID: c.rpID, Origin: c.origin}, p.PublicKey, cd, ad, sig)
	if err != nil {
		refuse(err.Error())
		return
	}
	if err := webauthn.CheckSignCount(p.SignCount, got.SignCount); err != nil {
		refuse(err.Error() + " (a cloned authenticator?)")
		return
	}
	if err := s.store.UsePasskey(r.Context(), p.ID, p.SignCount, got.SignCount); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			refuse("the passkey changed meanwhile (deleted, or another sign-in)")
			return
		}
		storeError(w, err)
		return
	}
	browser := strings.TrimSpace(req.Browser)
	if r := []rune(browser); len(r) > 40 {
		browser = string(r[:40])
	}
	if browser == "" {
		browser = "a browser"
	}
	dev, err := devices.Add(s.cfg.DataDir, "Passkey: "+p.Name+" on "+browser, c.deviceKey, time.Now())
	if err != nil {
		storeError(w, err)
		return
	}
	s.startDeviceSession(w, r, dev)
	log.Printf("passkey: sign-in with %s %q (%s) from %s: paired as device %s (%s)", p.ID, p.Name, p.RPID, ip, dev.ID, dev.Name)
	s.publishDevices()
	writeJSON(w, 200, map[string]any{"ok": true, "device": toDeviceJSON(*dev, dev.ID)})
}

// passkeyDeviceSigned is what the device key signs in a passkey sign-in: the
// challenge under a prefix of its own, so that it is never a valid answer to a
// key sign-in's challenge (/api/devices/auth) nor the other way round.
func passkeyDeviceSigned(challenge []byte) []byte {
	return append([]byte("minbox-passkey-login:"), challenge...)
}

func orNone(s string) string {
	if s == "" {
		return "-"
	}
	return s
}
