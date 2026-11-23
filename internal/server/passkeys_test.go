package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/ryotarai/minbox/internal/devices"
	"github.com/ryotarai/minbox/internal/webauthn"
	"github.com/ryotarai/minbox/internal/webauthn/webauthntest"
)

const (
	tsHost  = "mbp.tail1234.ts.net"
	tsLogin = "me@example"
)

// pkClient is a browser on one origin: its requests carry the Host and Origin a
// browser on that page sends, and (through tailscale serve) the proxy's headers.
type pkClient struct {
	e      *env
	host   string // the Host header
	origin string
	remote bool
	xff    string // through tailscale serve: the browser's address
	cookie string
	key    *browserKey // the browser's device key (lib/device.ts)
}

// tailnetClient is a browser on the tailnet, through tailscale serve on 443.
func (e *env) tailnetClient(cookie string) *pkClient {
	e.srv.cfg.PublicHosts = []string{tsHost}
	e.srv.cfg.PublicOrigins = []string{"https://" + tsHost}
	e.srv.cfg.TailscaleLogin = tsLogin
	return &pkClient{e: e, host: tsHost, origin: "https://" + tsHost, remote: true, xff: "100.64.0.7", cookie: cookie, key: newBrowserKey(e.t)}
}

func (e *env) port() string { return e.ts.URL[strings.LastIndex(e.ts.URL, ":")+1:] }

// localClient is a browser on this machine at http://localhost:<port>.
func (e *env) localClient(port string) *pkClient {
	return &pkClient{e: e, host: "localhost:" + port, origin: "http://localhost:" + port, key: newBrowserKey(e.t)}
}

func (c *pkClient) do(method, path string, body any) (int, map[string]any, []*http.Cookie) {
	c.e.t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, c.e.ts.URL+path, rd)
	req.Host = c.host
	if c.origin != "" {
		req.Header.Set("Origin", c.origin)
	}
	if c.remote {
		for k, v := range remoteHeaders(tsLogin) {
			req.Header.Set(k, v)
		}
		req.Header.Set("X-Forwarded-For", c.xff)
	}
	if c.cookie != "" {
		req.Header.Set("Cookie", c.cookie)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		c.e.t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	var obj map[string]any
	_ = json.Unmarshal(raw, &obj)
	return resp.StatusCode, obj, resp.Cookies()
}

// register runs a registration ceremony on a paired client with a software authenticator.
func (c *pkClient) register(a *webauthntest.TestAuthenticator, name string) (int, map[string]any) {
	c.e.t.Helper()
	code, opts, _ := c.do("POST", "/api/passkeys/register/options", map[string]string{"name": name})
	if code != 200 {
		return code, opts
	}
	ch, _ := webauthn.DecodeB64(opts["challenge"].(string))
	rp := opts["rp"].(map[string]any)["id"].(string)
	a.UserID, _ = webauthn.DecodeB64(opts["user"].(map[string]any)["id"].(string))
	cd, att := a.Create(rp, c.origin, ch)
	code, obj, _ := c.do("POST", "/api/passkeys/register", map[string]string{
		"challenge": opts["challenge"].(string), "credential_id": webauthn.B64.EncodeToString(a.CredID),
		"client_data_json": webauthn.B64.EncodeToString(cd), "attestation_object": webauthn.B64.EncodeToString(att),
	})
	return code, obj
}

type loginResp struct {
	challenge, credID, cd, ad, sig, uh string
}

func (c *pkClient) tryLoginOptions() (int, map[string]any) {
	code, opts, _ := c.do("POST", "/api/passkeys/login/options", map[string]string{"public_key": c.key.spki})
	return code, opts
}

func (c *pkClient) loginOptions() (string, string) {
	c.e.t.Helper()
	code, opts := c.tryLoginOptions()
	if code != 200 {
		c.e.t.Fatalf("login options: %d %v", code, opts)
	}
	if l, ok := opts["allowCredentials"].([]any); !ok || len(l) != 0 || opts["userVerification"] != "required" {
		c.e.t.Fatalf("login options: %v", opts)
	}
	return opts["challenge"].(string), opts["rpId"].(string)
}

func (c *pkClient) assert(a *webauthntest.TestAuthenticator, challenge, rpID, origin string) loginResp {
	ch, _ := webauthn.DecodeB64(challenge)
	cd, ad, sig := a.Get(rpID, origin, ch)
	return loginResp{challenge: challenge, credID: webauthn.B64.EncodeToString(a.CredID), cd: webauthn.B64.EncodeToString(cd),
		ad: webauthn.B64.EncodeToString(ad), sig: webauthn.B64.EncodeToString(sig), uh: webauthn.B64.EncodeToString(a.UserID)}
}

// loginWith answers with the given device key (its public half, and its signature over the challenge).
func (c *pkClient) loginWith(r loginResp, key *browserKey, sigKey *browserKey) (int, map[string]any, string) {
	c.e.t.Helper()
	raw, _ := webauthn.DecodeB64(r.challenge)
	code, obj, cookies := c.do("POST", "/api/passkeys/login", map[string]string{
		"challenge": r.challenge, "credential_id": r.credID, "client_data_json": r.cd, "authenticator_data": r.ad,
		"signature": r.sig, "user_handle": r.uh, "public_key": key.spki, "device_signature": sigKey.sign(c.e.t, passkeyDeviceSigned(raw)), "browser": "Safari on iPhone",
	})
	for _, ck := range cookies {
		if ck.Name == deviceCookie {
			return code, obj, deviceCookie + "=" + ck.Value
		}
	}
	return code, obj, ""
}

func (c *pkClient) login(r loginResp) (int, map[string]any, string) {
	c.e.t.Helper()
	return c.loginWith(r, c.key, c.key)
}

// signInWith runs a whole sign-in with a passkey on the client's origin.
func (c *pkClient) signInWith(a *webauthntest.TestAuthenticator) int {
	c.e.t.Helper()
	ch, rp := c.loginOptions()
	code, _, _ := c.login(c.assert(a, ch, rp, c.origin))
	return code
}

func TestPasskeyRegisterAndSignIn(t *testing.T) {
	e := newEnv(t)
	laptop := e.tailnetClient(pairedCookie(t, e.srv, "Laptop"))

	a := webauthntest.NewTestAuthenticator()
	code, obj := laptop.register(a, "  My\x07 iPhone  ")
	if code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	pk := obj["passkey"].(map[string]any)
	if pk["name"] != "My  iPhone" || pk["rp_id"] != tsHost || pk["this_host"] != true || pk["algorithm"] != "ES256" || pk["created_from"] != "Laptop" {
		t.Fatalf("passkey: %v", pk)
	}
	code, list, _ := laptop.do("GET", "/api/passkeys", nil)
	if code != 200 || len(list["passkeys"].([]any)) != 1 || list["rp_id"] != tsHost || list["unavailable"] != "" {
		t.Fatalf("list: %d %v", code, list)
	}
	// The same authenticator again: listed as excluded, and refused if it answers anyway.
	_, opts, _ := laptop.do("POST", "/api/passkeys/register/options", map[string]string{"name": "again"})
	if ex := opts["excludeCredentials"].([]any); len(ex) != 1 {
		t.Fatalf("exclude: %v", opts)
	}
	sel := opts["authenticatorSelection"].(map[string]any)
	if sel["residentKey"] != "required" || sel["userVerification"] != "required" || opts["attestation"] != "none" {
		t.Fatalf("selection: %v", opts)
	}
	again := *a // its user handle changes with the new registration's
	if code, obj := laptop.register(&again, "again"); code != 409 {
		t.Fatalf("a second registration of the same credential: %d %v", code, obj)
	}

	// A fresh browser on the tailnet: unpaired, then signed in with the passkey.
	phone := e.tailnetClient("")
	if code, _, _ := phone.do("GET", "/api/sessions", nil); code != 401 {
		t.Fatalf("unpaired: %d", code)
	}
	ch, rp := phone.loginOptions()
	if rp != tsHost {
		t.Fatalf("rp id %q", rp)
	}
	resp := phone.assert(a, ch, rp, phone.origin)
	code, obj, cookie := phone.login(resp)
	if code != 200 || cookie == "" {
		t.Fatalf("login: %d %v", code, obj)
	}
	dev := obj["device"].(map[string]any)
	if dev["name"] != "Passkey: My  iPhone on Safari on iPhone" || dev["fingerprint"] != phone.key.fp {
		t.Fatalf("device: %v", dev)
	}
	// It is a paired device now, as pairing makes one: the cookie works, it is in the list, and
	// its own key signs in after the cookie is gone.
	phone.cookie = cookie
	if code, _, _ := phone.do("GET", "/api/sessions", nil); code != 200 {
		t.Fatalf("API after passkey sign-in: %d", code)
	}
	if _, me, _ := phone.do("GET", "/api/devices/me", nil); me["via"] != "device" {
		t.Fatalf("me: %v", me)
	}
	list2, _ := devices.List(e.dir)
	found := false
	for _, d := range list2 {
		if d.Fingerprint == phone.key.fp && strings.HasPrefix(d.Name, "Passkey: ") {
			found = true
		}
	}
	if !found {
		t.Fatalf("devices.json: %+v", list2)
	}
	if c, ck := e.signIn(phone.key, remoteHeaders(tsLogin)); c != 200 || ck == "" {
		t.Fatalf("the device key's own sign-in: %d", c)
	}
	_, list, _ = laptop.do("GET", "/api/passkeys", nil)
	if p := list["passkeys"].([]any)[0].(map[string]any); p["last_used_at"] == nil {
		t.Fatalf("last used: %v", p)
	}

	// Replay: the same response (and challenge) again is refused.
	if code, _, ck := phone.login(resp); code != 401 || ck != "" {
		t.Fatalf("replay: %d", code)
	}

	// Rename; delete. Deleting does not sign the browser out (it has its own key).
	id := pk["id"].(string)
	if code, _, _ := laptop.do("PATCH", "/api/passkeys/"+id, map[string]string{"name": "Phone"}); code != 200 {
		t.Fatalf("rename: %d", code)
	}
	if code, _, _ := laptop.do("PATCH", "/api/passkeys/"+id, map[string]string{"name": "  "}); code != 400 {
		t.Fatalf("empty name: %d", code)
	}
	if code, _, _ := laptop.do("DELETE", "/api/passkeys/"+id, nil); code != 200 {
		t.Fatalf("delete: %d", code)
	}
	if code, _, _ := phone.do("GET", "/api/sessions", nil); code != 200 {
		t.Fatalf("the signed-in browser after the deletion: %d", code)
	}
	// The deleted passkey signs in no more.
	if code := e.tailnetClient("").signInWith(a); code != 401 {
		t.Fatalf("deleted passkey: %d", code)
	}
}

func TestPasskeyRegistrationNeedsAPairedBrowser(t *testing.T) {
	e := newEnv(t)
	stranger := e.tailnetClient("")
	for _, p := range []struct{ m, path string }{
		{"GET", "/api/passkeys"}, {"POST", "/api/passkeys/register/options"}, {"POST", "/api/passkeys/register"},
		{"PATCH", "/api/passkeys/pk_x"}, {"DELETE", "/api/passkeys/pk_x"},
	} {
		if code, obj, _ := stranger.do(p.m, p.path, map[string]string{"name": "x"}); code != 401 || obj["code"] != "unpaired" {
			t.Errorf("%s %s: %d %v", p.m, p.path, code, obj)
		}
	}
	// A cross-origin page (CSRF) with the paired cookie: refused by the guard as every API is.
	laptop := e.tailnetClient(pairedCookie(t, e.srv, "Laptop"))
	laptop.origin = "https://evil.example"
	if code, _, _ := laptop.do("POST", "/api/passkeys/register/options", map[string]string{"name": "x"}); code != 403 {
		t.Fatalf("cross-origin: %d", code)
	}
	// A registration answered by another paired browser than the one that started it.
	laptop.origin = "https://" + tsHost
	_, opts, _ := laptop.do("POST", "/api/passkeys/register/options", map[string]string{"name": "x"})
	other := e.tailnetClient(pairedCookie(t, e.srv, "Other"))
	a := webauthntest.NewTestAuthenticator()
	ch, _ := webauthn.DecodeB64(opts["challenge"].(string))
	cd, att := a.Create(tsHost, other.origin, ch)
	code, obj, _ := other.do("POST", "/api/passkeys/register", map[string]string{"challenge": opts["challenge"].(string), "credential_id": webauthn.B64.EncodeToString(a.CredID),
		"client_data_json": webauthn.B64.EncodeToString(cd), "attestation_object": webauthn.B64.EncodeToString(att)})
	if code != 400 || !strings.Contains(obj["error"].(string), "another browser") {
		t.Fatalf("another device: %d %v", code, obj)
	}
	// The name is required.
	if code, _, _ := laptop.do("POST", "/api/passkeys/register/options", map[string]string{"name": " "}); code != 400 {
		t.Fatalf("no name: %d", code)
	}
}

// Passkeys work at the server's own origins only: http://localhost:<the port it listens on> and
// the configured tailscale serve origin, not another port of the same host.
func TestPasskeyOriginsArePinned(t *testing.T) {
	e := newEnv(t)
	port := e.port()

	// localhost at the real port: fine, RP ID localhost; a passkey registered there signs in there.
	local := e.localClient(port)
	local.cookie = e.cookie
	if ch, rp := local.loginOptions(); rp != "localhost" || ch == "" {
		t.Fatalf("local rp: %q", rp)
	}
	a := webauthntest.NewTestAuthenticator()
	if code, obj := local.register(a, "Local key"); code != 201 {
		t.Fatalf("register on localhost: %d %v", code, obj)
	}
	if code := e.localClient(port).signInWith(a); code != 200 {
		t.Fatalf("sign-in on localhost: %d", code)
	}

	// Another port of localhost (a dev server there, say): its page shares the RP ID, so the
	// authenticator would offer it the passkey; minbox refuses its ceremonies.
	evil := e.localClient("3000")
	if code, obj := evil.tryLoginOptions(); code != 400 || !strings.Contains(obj["error"].(string), "own addresses") {
		t.Fatalf("localhost:3000 options: %d %v", code, obj)
	}
	evil.cookie = e.cookie
	if code, _ := evil.register(webauthntest.NewTestAuthenticator(), "x"); code != 400 {
		t.Fatalf("localhost:3000 register: %d", code)
	}
	// Its page relaying a challenge of the real origin: the assertion names its own origin.
	ch, rp := local.loginOptions()
	if code, _, _ := local.login(local.assert(a, ch, rp, "http://localhost:3000")); code != 401 {
		t.Fatalf("assertion for localhost:3000: %d", code)
	}

	// The tailnet: the configured origin works; another port of the same name does not.
	phone := e.tailnetClient("")
	if _, rp := phone.loginOptions(); rp != tsHost {
		t.Fatalf("tailnet rp: %q", rp)
	}
	moved := e.tailnetClient("")
	moved.host, moved.origin = tsHost+":8443", "https://"+tsHost+":8443"
	if code, obj := moved.tryLoginOptions(); code != 400 || !strings.Contains(obj["error"].(string), "own addresses") {
		t.Fatalf("tailnet :8443 options: %d %v", code, obj)
	}
	// The challenge of the right origin answered from the other port.
	ch, rp = phone.loginOptions()
	moved.key = phone.key
	if code, _, _ := moved.login(moved.assert(a, ch, rp, moved.origin)); code != 401 {
		t.Fatalf("answered from :8443: %d", code)
	}
	// A configured port other than 443 is the origin then.
	e.srv.cfg.PublicOrigins = []string{"https://" + tsHost + ":3125"}
	if code, _ := phone.tryLoginOptions(); code != 400 {
		t.Fatalf("443 when the origin is :3125: %d", code)
	}
	moved.host, moved.origin = tsHost+":3125", "https://"+tsHost+":3125"
	if code, _ := moved.tryLoginOptions(); code != 200 {
		t.Fatalf(":3125: %d", code)
	}
	e.srv.cfg.PublicOrigins = []string{"https://" + tsHost}

	// The localhost origin is not one for a request through the proxy.
	viaProxy := e.localClient(port)
	viaProxy.remote, viaProxy.xff = true, "100.64.0.9"
	if code, _ := viaProxy.tryLoginOptions(); code != 400 {
		t.Fatalf("localhost through the proxy: %d", code)
	}
	// Plain http on a name other than localhost, or an IP address: no passkeys.
	plain := e.tailnetClient("")
	plain.origin = "http://" + tsHost
	if code, obj := plain.tryLoginOptions(); code != 400 || !strings.Contains(obj["error"].(string), "https") {
		t.Fatalf("plain http: %d %v", code, obj)
	}
	ip := &pkClient{e: e, host: strings.TrimPrefix(e.ts.URL, "http://"), origin: e.ts.URL, key: newBrowserKey(t)}
	if code, obj := ip.tryLoginOptions(); code != 400 || !strings.Contains(obj["error"].(string), "IP address") {
		t.Fatalf("IP address: %d %v", code, obj)
	}

	// The passkey of localhost is not the tailnet's, nor the other way round.
	if code := e.tailnetClient("").signInWith(a); code != 401 {
		t.Fatalf("localhost passkey on the tailnet: %d", code)
	}
}

func TestPasskeyAssertionChecks(t *testing.T) {
	e := newEnv(t)
	laptop := e.tailnetClient(pairedCookie(t, e.srv, "Laptop"))
	a := webauthntest.NewTestAuthenticator()
	if code, obj := laptop.register(a, "Key"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	phone := e.tailnetClient("")

	// The authenticator signed for another origin (a phishing page relaying the challenge).
	ch, rp := phone.loginOptions()
	if code, _, _ := phone.login(phone.assert(a, ch, rp, "https://evil.example")); code != 401 {
		t.Fatalf("wrong origin: %d", code)
	}
	// For another RP ID.
	ch, rp = phone.loginOptions()
	if code, _, _ := phone.login(phone.assert(a, ch, "evil.example", phone.origin)); code != 401 {
		t.Fatalf("wrong rp id: %d", code)
	}
	// A wrong user handle.
	ch, rp = phone.loginOptions()
	r := phone.assert(a, ch, rp, phone.origin)
	r.uh = webauthn.B64.EncodeToString([]byte("someone else"))
	if code, _, _ := phone.login(r); code != 401 {
		t.Fatalf("user handle: %d", code)
	}
	// The device key: another key than the one the challenge was issued for (whoever relays the
	// passkey response pairs their own key), or no proof of holding it.
	thief := newBrowserKey(t)
	ch, rp = phone.loginOptions()
	if code, _, _ := phone.loginWith(phone.assert(a, ch, rp, phone.origin), thief, thief); code != 401 {
		t.Fatalf("another device key: %d", code)
	}
	ch, rp = phone.loginOptions()
	if code, _, _ := phone.loginWith(phone.assert(a, ch, rp, phone.origin), phone.key, thief); code != 401 {
		t.Fatalf("signed by another key: %d", code)
	}
	ch, rp = phone.loginOptions()
	raw := phone.assert(a, ch, rp, phone.origin)
	code, _, _ := phone.do("POST", "/api/passkeys/login", map[string]string{"challenge": raw.challenge, "credential_id": raw.credID, "client_data_json": raw.cd,
		"authenticator_data": raw.ad, "signature": raw.sig, "user_handle": raw.uh, "public_key": phone.key.spki})
	if code != 401 {
		t.Fatalf("no device signature: %d", code)
	}
	if code, _, _ := phone.do("POST", "/api/passkeys/login/options", map[string]string{}); code != 400 {
		t.Fatalf("options without a device key: %d", code)
	}
	// Fields past their bounds.
	ch, rp = phone.loginOptions()
	big := phone.assert(a, ch, rp, phone.origin)
	big.credID = webauthn.B64.EncodeToString(make([]byte, webauthn.MaxCredentialIDLen+1))
	if code, _, _ := phone.login(big); code != 401 {
		t.Fatalf("long credential id: %d", code)
	}
	// A body past the passkey bound.
	if code, _, _ := phone.do("POST", "/api/passkeys/login", map[string]string{"challenge": strings.Repeat("A", passkeyBodyMax)}); code != 400 {
		t.Fatalf("large body: %d", code)
	}
	// And still fine with everything right.
	if code := phone.signInWith(a); code != 200 {
		t.Fatalf("login: %d", code)
	}
}

func TestPasskeySignCount(t *testing.T) {
	e := newEnv(t)
	laptop := e.tailnetClient(pairedCookie(t, e.srv, "Laptop"))
	a := webauthntest.NewTestAuthenticator()
	a.SignCount = 10
	if code, obj := laptop.register(a, "Counting key"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	phone := e.tailnetClient("")
	if code := phone.signInWith(a); code != 200 {
		t.Fatalf("login 11: %d", code)
	}
	// A clone of the authenticator, behind: refused.
	clone := *a
	clone.SignCount = 8 // Get makes it 9
	if code := phone.signInWith(&clone); code != 401 {
		t.Fatalf("regressed counter: %d", code)
	}
	// Equal: refused too.
	clone.SignCount = 10
	if code := phone.signInWith(&clone); code != 401 {
		t.Fatalf("equal counter: %d", code)
	}
	if code := phone.signInWith(a); code != 200 {
		t.Fatalf("login 12: %d", code)
	}

	// A synced passkey never counts: 0 and 0 sign in again and again.
	b := webauthntest.NewTestAuthenticator()
	if code, obj := laptop.register(b, "Synced"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	for i := 0; i < 2; i++ {
		if code := phone.signInWith(b); code != 200 {
			t.Fatalf("synced login %d: %d", i, code)
		}
	}
}

// Revoking the browser that registered a passkey deletes the passkey; Devices says how many it has.
func TestPasskeysGoWithTheirDevice(t *testing.T) {
	e := newEnv(t)
	laptopCookie := pairedCookie(t, e.srv, "Laptop")
	laptop := e.tailnetClient(laptopCookie)
	a := webauthntest.NewTestAuthenticator()
	if code, obj := laptop.register(a, "Laptop key"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	b := webauthntest.NewTestAuthenticator()
	if code, obj := e.tailnetClient(e.cookie).register(b, "Main key"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	_, list, _ := e.do("GET", "/api/devices", nil, nil)
	laptopID := ""
	for _, d := range list["devices"].([]any) {
		d := d.(map[string]any)
		if d["name"] == "Laptop" {
			laptopID = d["id"].(string)
			if d["passkeys"] != float64(1) {
				t.Fatalf("passkeys of the laptop: %v", d)
			}
		}
	}
	if code, _, _ := e.do("DELETE", "/api/devices/"+laptopID, nil, nil); code != 200 {
		t.Fatalf("revoke: %d", code)
	}
	pks, _ := e.st.ListPasskeys(t.Context())
	if len(pks) != 1 || pks[0].Name != "Main key" {
		t.Fatalf("passkeys after the revoke: %+v", pks)
	}
	if code := e.tailnetClient("").signInWith(a); code != 401 {
		t.Fatalf("sign-in with the revoked device's passkey: %d", code)
	}

	// Revoked from the CLI (devices.json only): its passkeys let no one in, and leave the list.
	c := webauthntest.NewTestAuthenticator()
	other := e.tailnetClient(pairedCookie(t, e.srv, "Other"))
	if code, obj := other.register(c, "Other key"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	devs, _ := devices.List(e.dir)
	for _, d := range devs {
		if d.Name == "Other" {
			if _, err := devices.Revoke(e.dir, d.ID); err != nil {
				t.Fatal(err)
			}
		}
	}
	if code := e.tailnetClient("").signInWith(c); code != 401 {
		t.Fatalf("sign-in with a CLI-revoked device's passkey: %d", code)
	}
	_, pl, _ := e.do("GET", "/api/passkeys", nil, nil)
	if n := len(pl["passkeys"].([]any)); n != 1 {
		t.Fatalf("listed: %v", pl)
	}
}

func TestPasskeyLimits(t *testing.T) {
	e := newEnv(t)
	phone := e.tailnetClient("")
	bad := loginResp{challenge: "nope", credID: "AA", cd: "AA", ad: "AA", sig: "AA", uh: "AA"}
	for i := 0; i < passkeyLoginPerIP; i++ {
		if code, _, _ := phone.login(bad); code != 401 {
			t.Fatalf("attempt %d: %d", i, code)
		}
	}
	if code, _, _ := phone.login(bad); code != 429 {
		t.Fatalf("past the limit: %d", code)
	}
	// Another tailnet address is not held up by this one.
	other := e.tailnetClient("")
	other.xff = "100.64.0.8"
	if code, _, _ := other.login(bad); code != 401 {
		t.Fatalf("another address: %d", code)
	}
	// X-Forwarded-For counts only from tailscale serve: a direct client's is ignored, so changing it
	// does not escape the limit.
	// (Not in Tailscale mode: there the guard refuses a request with no Tailscale user outright.)
	e.srv.cfg.TailscaleLogin = ""
	direct := e.localClient(e.port())
	for i := 0; i < passkeyLoginPerIP; i++ {
		direct.xff = "10.0.0." + string(rune('a'+i))
		req, _ := http.NewRequest("POST", e.ts.URL+"/api/passkeys/login", strings.NewReader(`{"challenge":"nope"}`))
		req.Host = direct.host
		req.Header.Set("Origin", direct.origin)
		req.Header.Set("X-Forwarded-For", direct.xff)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
	}
	direct.xff = "10.0.0.99"
	if code, _, _ := direct.do("POST", "/api/passkeys/login", map[string]string{"challenge": "nope"}); code != 429 {
		t.Fatalf("a direct client with a new X-Forwarded-For escaped the limit: %d", code)
	}
	e.srv.cfg.TailscaleLogin = tsLogin
	if got := e.srv.clientIP(func() *http.Request {
		r, _ := http.NewRequest("GET", "/", nil)
		r.RemoteAddr = "127.0.0.1:5000"
		r.Header.Set("X-Forwarded-For", "1.2.3.4")
		return r
	}()); got != "127.0.0.1" {
		t.Fatalf("client IP from a direct request's X-Forwarded-For: %q", got)
	}
	r, _ := http.NewRequest("GET", "/", nil)
	r.RemoteAddr = "127.0.0.1:5000"
	r.Header.Set("X-Forwarded-For", "6.6.6.6, 100.64.0.9")
	r.Header.Set("Tailscale-User-Login", tsLogin)
	if got := e.srv.clientIP(r); got != "100.64.0.9" {
		t.Fatalf("client IP through tailscale serve: %q (the proxy's entry is the last)", got)
	}

	// Ceremonies waiting, per kind: sign-ins do not crowd out registrations.
	for i := 0; i < passkeyMaxPendingLogin; i++ {
		if _, err := e.srv.newCeremony(passkeyCeremony{kind: "login"}); err != nil {
			t.Fatalf("login ceremony %d: %v", i, err)
		}
	}
	if _, err := e.srv.newCeremony(passkeyCeremony{kind: "login"}); err == nil {
		t.Fatal("past the login ceremonies' limit")
	}
	if _, err := e.srv.newCeremony(passkeyCeremony{kind: "register"}); err != nil {
		t.Fatalf("a registration while sign-ins are full: %v", err)
	}
	e.srv.devAuth.mu.Lock()
	e.srv.devAuth.passkey.ceremonies = map[string]passkeyCeremony{}
	e.srv.devAuth.mu.Unlock()

	// Options: per address and overall.
	opts := e.tailnetClient("")
	opts.xff = "100.64.1.1"
	n := 0
	for {
		code, _ := opts.tryLoginOptions()
		if code == 429 {
			break
		}
		n++
		if n > passkeyOptionsPerIP {
			t.Fatalf("no options limit per address")
		}
	}
	if n != passkeyOptionsPerIP {
		t.Fatalf("options per address: %d", n)
	}
	e.srv.devAuth.mu.Lock()
	e.srv.devAuth.passkey.rate["options:*"].n = passkeyOptionsAll
	e.srv.devAuth.mu.Unlock()
	fresh := e.tailnetClient("")
	fresh.xff = "100.64.1.2"
	if code, _ := fresh.tryLoginOptions(); code != 429 {
		t.Fatalf("options past the overall limit: %d", code)
	}

	// The overall sign-in limit counts failures; the rate table is bounded.
	e.srv.devAuth.mu.Lock()
	e.srv.devAuth.passkey.rate = map[string]*rateWindow{}
	e.srv.devAuth.mu.Unlock()
	for i := 0; i < passkeyRateMaxEntries+10; i++ {
		e.srv.passkeyAllow(map[string]int{"login:" + base64.StdEncoding.EncodeToString([]byte{byte(i >> 8), byte(i)}): 1})
	}
	e.srv.devAuth.mu.Lock()
	size := len(e.srv.devAuth.passkey.rate)
	e.srv.devAuth.mu.Unlock()
	if size > passkeyRateMaxEntries {
		t.Fatalf("rate table of %d entries", size)
	}
}

// The overall failure limit: a flood of failures holds up sign-ins for the window only.
func TestPasskeyGlobalFailureLimit(t *testing.T) {
	e := newEnv(t)
	laptop := e.tailnetClient(pairedCookie(t, e.srv, "Laptop"))
	a := webauthntest.NewTestAuthenticator()
	if code, obj := laptop.register(a, "Key"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	// Successes do not count towards it.
	for i := 0; i < 3; i++ {
		if code := e.tailnetClient("").signInWith(a); code != 200 {
			t.Fatalf("login %d: %d", i, code)
		}
	}
	for i := 0; i < passkeyLoginFailAll; i++ {
		e.srv.passkeyFailed()
	}
	if code := e.tailnetClient("").signInWith(a); code != 429 {
		t.Fatalf("past the overall failure limit: %d", code)
	}
}

// Garbage (unknown challenges) from many addresses does not count towards the overall cap: the
// person's real sign-in still goes through.
func TestPasskeyGarbageDoesNotLockOut(t *testing.T) {
	e := newEnv(t)
	laptop := e.tailnetClient(pairedCookie(t, e.srv, "Laptop"))
	a := webauthntest.NewTestAuthenticator()
	if code, obj := laptop.register(a, "Key"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	bad := loginResp{challenge: "nope", credID: "AA", cd: "AA", ad: "AA", sig: "AA", uh: "AA"}
	for i := 0; i < 2*passkeyLoginFailAll; i++ {
		c := e.tailnetClient("")
		c.xff = fmt.Sprintf("100.64.2.%d", i%20) // 20 addresses, each under its own limit
		if code, _, _ := c.login(bad); code != 401 && code != 429 {
			t.Fatalf("garbage %d: %d", i, code)
		}
	}
	if e.srv.passkeyLoginLocked() {
		t.Fatal("garbage locked passkey sign-in")
	}
	if code := e.tailnetClient("").signInWith(a); code != 200 {
		t.Fatalf("the real sign-in after the garbage: %d", code)
	}
}

// An unreadable devices.json deletes no passkey (it is not the same as a revoked device), and a
// browser pairing again with the same key keeps its device id, so its passkeys stay.
func TestPasskeysSurviveUnreadableDevicesAndRepairing(t *testing.T) {
	e := newEnv(t)
	k := newBrowserKey(t)
	pair := func() string {
		r, err := devices.NewRequest(e.dir, "Laptop", k.spki, "127.0.0.1", "", time.Now(), nil)
		if err != nil {
			t.Fatal(err)
		}
		_, d, err := devices.Accept(e.dir, r.Code, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		return d.ID
	}
	id := pair()
	token := randomToken(32)
	e.srv.devAuth.mu.Lock()
	e.srv.devAuth.sessions[token] = deviceSession{deviceID: id, expires: time.Now().Add(time.Hour)}
	e.srv.devAuth.mu.Unlock()
	laptop := e.tailnetClient(deviceCookie + "=" + token)
	a := webauthntest.NewTestAuthenticator()
	if code, obj := laptop.register(a, "Key"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}

	// (b) The laptop pairs again with the same key: same device id, the passkey stays and works.
	if again := pair(); again != id {
		t.Fatalf("pairing again with the same key: id %s, was %s", again, id)
	}
	if again, err := devices.Add(e.dir, "Laptop", k.spki, time.Now()); err != nil || again.ID != id {
		t.Fatalf("adding the same key: %v %v", again, err)
	}
	if code := e.tailnetClient("").signInWith(a); code != 200 {
		t.Fatalf("sign-in after pairing again: %d", code)
	}

	// (a) devices.json unreadable: the sign-in fails, the passkey is kept.
	file := devices.File(e.dir)
	good, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("{corrupt"), 0o600); err != nil {
		t.Fatal(err)
	}
	if code := e.tailnetClient("").signInWith(a); code != 500 {
		t.Fatalf("sign-in with devices.json unreadable: %d", code)
	}
	p, _ := e.st.ListPasskeys(t.Context())
	if gone, err := e.srv.orphaned(httptest.NewRequest("GET", "/", nil), p[0]); gone || err == nil {
		t.Fatalf("orphaned with devices.json unreadable: %v %v", gone, err)
	}
	if pks, _ := e.st.ListPasskeys(t.Context()); len(pks) != 1 {
		t.Fatalf("passkeys after an unreadable devices.json: %d", len(pks))
	}
	if err := os.WriteFile(file, good, 0o600); err != nil {
		t.Fatal(err)
	}
	if code := e.tailnetClient("").signInWith(a); code != 200 {
		t.Fatalf("sign-in once devices.json reads again: %d", code)
	}
}

// The device signature is over the challenge under the passkey prefix: a raw-challenge signature
// (a key sign-in's) is refused.
func TestPasskeyDeviceSignatureIsDomainSeparated(t *testing.T) {
	e := newEnv(t)
	laptop := e.tailnetClient(pairedCookie(t, e.srv, "Laptop"))
	a := webauthntest.NewTestAuthenticator()
	if code, obj := laptop.register(a, "Key"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	phone := e.tailnetClient("")
	ch, rp := phone.loginOptions()
	r := phone.assert(a, ch, rp, phone.origin)
	raw, _ := webauthn.DecodeB64(ch)
	code, _, _ := phone.do("POST", "/api/passkeys/login", map[string]string{"challenge": r.challenge, "credential_id": r.credID, "client_data_json": r.cd,
		"authenticator_data": r.ad, "signature": r.sig, "user_handle": r.uh, "public_key": phone.key.spki, "device_signature": phone.key.sign(t, raw)})
	if code != 401 {
		t.Fatalf("a raw-challenge device signature: %d", code)
	}
}
