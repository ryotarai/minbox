package server

import (
	"crypto/rand"
	"crypto/subtle"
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
// Devices, where it can be revoked.
//
// RP ID and origins. A passkey belongs to the host name it was registered on
// (WebAuthn's RP ID): one registered on localhost works only on localhost, one
// registered on the tailnet name (tailscale serve) only there. The RP ID is the
// host name of the page's origin (the Origin header), which the guard already
// holds to the request's own host, and which must be a host minbox answers
// (allowedHost). WebAuthn needs a secure context and a host name:
//   - https:// on any allowed host name, or http://localhost;
//   - not plain http:// on another host (browsers withhold WebAuthn there: the
//     pairing screen hides the button and says why), and not an IP address
//     (not a valid RP ID).
//
// Checks: single-use challenges (5 minutes, kept in memory, bound to the
// origin and, for a registration, to the device asking); clientDataJSON's
// type, challenge and exact origin; the RP ID hash; user presence and
// verification; ES256 / RS256 signatures; the signature counter (a counter
// that does not move forward is refused, unless both are 0 as synced passkeys
// send). Sign-ins are rate limited per client address and overall. The log
// gets a line per registration, rename, deletion and sign-in (refusals too),
// with passkey ids and names only: never key material, challenges or responses.

const (
	passkeyChallengeTTL = 5 * time.Minute
	passkeyMaxPending   = 1000
	// Sign-in attempts per client address per window, and over all addresses.
	passkeyLoginPerIP   = 10
	passkeyLoginAll     = 60
	passkeyOptionsPerIP = 30
	passkeyRateWindow   = time.Minute
	passkeyNameMax      = 64
)

type passkeyCeremony struct {
	kind       string // "register" | "login"
	origin     string
	rpID       string
	expires    time.Time
	deviceID   string // register: the device asking
	userHandle []byte // register
	name       string // register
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

// allow counts one attempt for key; false past max in the window. Callers hold a.mu.
func (p *passkeyState) allow(key string, max int, now time.Time) bool {
	w := p.rate[key]
	if w == nil || now.Sub(w.start) >= passkeyRateWindow {
		if len(p.rate) > 10000 { // sweep
			for k, v := range p.rate {
				if now.Sub(v.start) >= passkeyRateWindow {
					delete(p.rate, k)
				}
			}
		}
		w = &rateWindow{start: now}
		p.rate[key] = w
	}
	if w.n >= max {
		return false
	}
	w.n++
	return true
}

func (s *Server) passkeyAllow(keys map[string]int) bool {
	a := s.devAuth
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	ok := true
	for k, max := range keys {
		if !a.passkey.allow(k, max, now) {
			ok = false
		}
	}
	return ok
}

// passkeyOrigin answers the page's origin and its RP ID, or why passkeys do
// not work there.
func (s *Server) passkeyOrigin(r *http.Request) (origin, rpID string, err error) {
	o := r.Header.Get("Origin")
	if o == "" {
		return "", "", errors.New("the request has no Origin")
	}
	u, err := url.Parse(o)
	if err != nil || u.Host == "" || u.Path != "" || u.User != nil {
		return "", "", errors.New("the request's Origin is not an origin")
	}
	// The guard already refused an Origin of another host; this is the same
	// check again, for a handler reached another way.
	if !sameHost(u.Host, requestHost(r)) || !s.allowedHost(u.Host) {
		return "", "", errors.New("passkeys work only on a host this minbox answers")
	}
	host := strings.ToLower(u.Hostname())
	if net.ParseIP(host) != nil {
		return "", "", errors.New("passkeys need a host name, not an IP address: open minbox at localhost or its https:// name")
	}
	switch {
	case u.Scheme == "https":
	case u.Scheme == "http" && (host == "localhost" || strings.HasSuffix(host, ".localhost")):
	default:
		return "", "", errors.New("passkeys need https:// (or http://localhost)")
	}
	return u.Scheme + "://" + strings.ToLower(u.Host), host, nil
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
	for k, v := range a.passkey.ceremonies {
		if now.After(v.expires) {
			delete(a.passkey.ceremonies, k)
		}
	}
	if len(a.passkey.ceremonies) >= passkeyMaxPending {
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
	ID          string     `json:"id"`
	Name        string     `json:"name"`
	RPID        string     `json:"rp_id"`
	Synced      bool       `json:"synced"`
	CreatedAt   time.Time  `json:"created_at"`
	LastUsedAt  *time.Time `json:"last_used_at"`
	ThisHost    bool       `json:"this_host"`
	Algorithm   string     `json:"algorithm"`
	CreatedFrom string     `json:"created_from,omitempty"`
}

func toPasskeyJSON(p store.Passkey, rpID string) passkeyJSON {
	alg := "ES256"
	if p.Alg == webauthn.AlgRS256 {
		alg = "RS256"
	}
	return passkeyJSON{ID: p.ID, Name: p.Name, RPID: p.RPID, Synced: p.BackupEligible, CreatedAt: p.CreatedAt, LastUsedAt: p.LastUsedAt, ThisHost: p.RPID == rpID, Algorithm: alg}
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
		out = append(out, toPasskeyJSON(p, rpID))
	}
	writeJSON(w, 200, map[string]any{"passkeys": out, "rp_id": rpID, "unavailable": whyNot})
}

// passkeyOriginOf: for a GET (no Origin header), the page's origin as the request names it.
func (s *Server) passkeyOriginOf(r *http.Request) (string, string, string) {
	if r.Header.Get("Origin") == "" {
		scheme := "http"
		if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
			scheme = "https"
		}
		r = r.Clone(r.Context())
		r.Header.Set("Origin", scheme+"://"+requestHost(r))
	}
	o, rp, err := s.passkeyOrigin(r)
	if err != nil {
		return "", "", err.Error()
	}
	return o, rp, ""
}

func (s *Server) passkeyRegisterOptions(w http.ResponseWriter, r *http.Request) {
	dev := s.passkeyDevice(w, r)
	if dev == nil {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if !decode(w, r, &req) {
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
	if !decode(w, r, &req) {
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
	writeJSON(w, 201, map[string]any{"ok": true, "passkey": toPasskeyJSON(*p, c.rpID)})
}

func (s *Server) renamePasskey(w http.ResponseWriter, r *http.Request) {
	dev := s.passkeyDevice(w, r)
	if dev == nil {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if !decode(w, r, &req) {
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
	ip := clientIP(r)
	if !s.passkeyAllow(map[string]int{"options:" + ip: passkeyOptionsPerIP}) {
		httpError(w, http.StatusTooManyRequests, "too many passkey sign-ins; wait a minute")
		return
	}
	origin, rpID, err := s.passkeyOrigin(r)
	if err != nil {
		httpError(w, 400, err.Error())
		return
	}
	challenge, err := s.newCeremony(passkeyCeremony{kind: "login", origin: origin, rpID: rpID})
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
	ip := clientIP(r)
	if !s.passkeyAllow(map[string]int{"login:" + ip: passkeyLoginPerIP, "login:*": passkeyLoginAll}) {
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
		// The browser's own device key (lib/device.ts), to be paired, and its name ("Chrome on Mac").
		PublicKey string `json:"public_key"`
		Browser   string `json:"browser"`
	}
	if !decode(w, r, &req) {
		return
	}
	pkID := ""
	refuse := func(why string) {
		log.Printf("passkey: sign-in from %s refused (passkey %s): %s", ip, orNone(pkID), why)
		httpError(w, http.StatusUnauthorized, "the passkey sign-in failed")
	}
	c, raw, ok := s.takeCeremony(req.Challenge, "login")
	if !ok {
		refuse("unknown, used or expired challenge")
		return
	}
	if origin, _, err := s.passkeyOrigin(r); err != nil || origin != c.origin {
		refuse("another origin than the challenge's")
		return
	}
	if _, _, err := devices.ParsePublicKey(req.PublicKey); err != nil {
		httpError(w, 400, "this browser's key: "+err.Error())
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
	dev, err := devices.Add(s.cfg.DataDir, "Passkey: "+p.Name+" on "+browser, req.PublicKey, time.Now())
	if err != nil {
		storeError(w, err)
		return
	}
	s.startDeviceSession(w, r, dev)
	log.Printf("passkey: sign-in with %s %q (%s) from %s: paired as device %s (%s)", p.ID, p.Name, p.RPID, ip, dev.ID, dev.Name)
	s.publishDevices()
	writeJSON(w, 200, map[string]any{"ok": true, "device": toDeviceJSON(*dev, dev.ID)})
}

func orNone(s string) string {
	if s == "" {
		return "-"
	}
	return s
}
