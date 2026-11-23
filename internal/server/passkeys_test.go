package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/devices"
	"github.com/ryotarai/minbox/internal/webauthn"
	"github.com/ryotarai/minbox/internal/webauthn/webauthntest"
)

const tsHost = "mbp.tail1234.ts.net"

// pkClient is a browser on one origin: its requests carry the Host and Origin a
// browser on that page sends, and (through tailscale serve) the proxy's headers.
type pkClient struct {
	e      *env
	host   string // the Host header
	origin string
	remote bool
	cookie string
}

func (e *env) tailnetClient(cookie string) *pkClient {
	e.srv.cfg.PublicHosts = []string{tsHost}
	return &pkClient{e: e, host: tsHost, origin: "https://" + tsHost, remote: true, cookie: cookie}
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
		for k, v := range remoteHeaders("") {
			req.Header.Set(k, v)
		}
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

func (c *pkClient) loginOptions() (string, string) {
	c.e.t.Helper()
	code, opts, _ := c.do("POST", "/api/passkeys/login/options", map[string]string{})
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

func (c *pkClient) login(r loginResp, k *browserKey) (int, map[string]any, string) {
	c.e.t.Helper()
	code, obj, cookies := c.do("POST", "/api/passkeys/login", map[string]string{
		"challenge": r.challenge, "credential_id": r.credID, "client_data_json": r.cd, "authenticator_data": r.ad,
		"signature": r.sig, "user_handle": r.uh, "public_key": k.spki, "browser": "Safari on iPhone",
	})
	for _, ck := range cookies {
		if ck.Name == deviceCookie {
			return code, obj, deviceCookie + "=" + ck.Value
		}
	}
	return code, obj, ""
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
	if pk["name"] != "My  iPhone" || pk["rp_id"] != tsHost || pk["this_host"] != true || pk["algorithm"] != "ES256" {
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
	k := newBrowserKey(t)
	ch, rp := phone.loginOptions()
	if rp != tsHost {
		t.Fatalf("rp id %q", rp)
	}
	resp := phone.assert(a, ch, rp, phone.origin)
	code, obj, cookie := phone.login(resp, k)
	if code != 200 || cookie == "" {
		t.Fatalf("login: %d %v", code, obj)
	}
	dev := obj["device"].(map[string]any)
	if dev["name"] != "Passkey: My  iPhone on Safari on iPhone" || dev["fingerprint"] != k.fp {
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
		if d.Fingerprint == k.fp && strings.HasPrefix(d.Name, "Passkey: ") {
			found = true
		}
	}
	if !found {
		t.Fatalf("devices.json: %+v", list2)
	}
	if c, ck := e.signIn(k, with(remoteHeaders(""))); c != 200 || ck == "" {
		t.Fatalf("the device key's own sign-in: %d", c)
	}
	_, list, _ = laptop.do("GET", "/api/passkeys", nil)
	if p := list["passkeys"].([]any)[0].(map[string]any); p["last_used_at"] == nil {
		t.Fatalf("last used: %v", p)
	}

	// Replay: the same response (and challenge) again is refused.
	if code, _, ck := phone.login(resp, newBrowserKey(t)); code != 401 || ck != "" {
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
	fresh := e.tailnetClient("")
	ch, rp = fresh.loginOptions()
	if code, _, _ := fresh.login(fresh.assert(a, ch, rp, fresh.origin), newBrowserKey(t)); code != 401 {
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

func TestPasskeyOriginAndRPID(t *testing.T) {
	e := newEnv(t)
	laptop := e.tailnetClient(pairedCookie(t, e.srv, "Laptop"))
	a := webauthntest.NewTestAuthenticator()
	if code, obj := laptop.register(a, "Key"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	k := newBrowserKey(t)
	phone := e.tailnetClient("")

	// The authenticator signed for another origin (a phishing page relaying the challenge).
	ch, rp := phone.loginOptions()
	if code, _, _ := phone.login(phone.assert(a, ch, rp, "https://evil.example"), k); code != 401 {
		t.Fatalf("wrong origin: %d", code)
	}
	// For another RP ID.
	ch, rp = phone.loginOptions()
	if code, _, _ := phone.login(phone.assert(a, ch, "evil.example", phone.origin), k); code != 401 {
		t.Fatalf("wrong rp id: %d", code)
	}
	// On localhost, the tailnet's passkey is not this host's.
	local := &pkClient{e: e, host: "localhost:" + strings.Split(e.ts.URL, ":")[2], origin: "http://localhost:" + strings.Split(e.ts.URL, ":")[2]}
	ch, rp = local.loginOptions()
	if rp != "localhost" {
		t.Fatalf("local rp: %q", rp)
	}
	if code, _, _ := local.login(local.assert(a, ch, rp, local.origin), k); code != 401 {
		t.Fatalf("passkey of another host: %d", code)
	}
	// A wrong user handle.
	ch, rp = phone.loginOptions()
	r := phone.assert(a, ch, rp, phone.origin)
	r.uh = webauthn.B64.EncodeToString([]byte("someone else"))
	if code, _, _ := phone.login(r, k); code != 401 {
		t.Fatalf("user handle: %d", code)
	}
	// Plain http on a name other than localhost, or an IP address: no passkeys.
	plain := &pkClient{e: e, host: tsHost, origin: "http://" + tsHost, remote: true}
	if code, obj, _ := plain.do("POST", "/api/passkeys/login/options", map[string]string{}); code != 400 || !strings.Contains(obj["error"].(string), "https") {
		t.Fatalf("plain http: %d %v", code, obj)
	}
	ip := &pkClient{e: e, host: strings.TrimPrefix(e.ts.URL, "http://"), origin: e.ts.URL}
	if code, obj, _ := ip.do("POST", "/api/passkeys/login/options", map[string]string{}); code != 400 || !strings.Contains(obj["error"].(string), "IP address") {
		t.Fatalf("IP address: %d %v", code, obj)
	}
	// The challenge of one origin answered from another (same host, other port).
	ch, rp = phone.loginOptions()
	moved := &pkClient{e: e, host: tsHost + ":8443", origin: "https://" + tsHost + ":8443", remote: true}
	if code, _, _ := moved.login(moved.assert(a, ch, rp, moved.origin), k); code != 401 {
		t.Fatalf("other origin than the challenge's: %d", code)
	}
	// And still fine on the right origin.
	ch, rp = phone.loginOptions()
	if code, obj, _ := phone.login(phone.assert(a, ch, rp, phone.origin), k); code != 200 {
		t.Fatalf("login: %d %v", code, obj)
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
	ch, rp := phone.loginOptions()
	if code, _, _ := phone.login(phone.assert(a, ch, rp, phone.origin), newBrowserKey(t)); code != 200 {
		t.Fatalf("login 11: %d", code)
	}
	// A clone of the authenticator, behind: refused.
	clone := *a
	clone.SignCount = 8 // Get makes it 9
	ch, rp = phone.loginOptions()
	if code, _, _ := phone.login(phone.assert(&clone, ch, rp, phone.origin), newBrowserKey(t)); code != 401 {
		t.Fatalf("regressed counter: %d", code)
	}
	// Equal: refused too.
	clone.SignCount = 10
	ch, rp = phone.loginOptions()
	if code, _, _ := phone.login(phone.assert(&clone, ch, rp, phone.origin), newBrowserKey(t)); code != 401 {
		t.Fatalf("equal counter: %d", code)
	}
	ch, rp = phone.loginOptions()
	if code, _, _ := phone.login(phone.assert(a, ch, rp, phone.origin), newBrowserKey(t)); code != 200 {
		t.Fatalf("login 12: %d", code)
	}

	// A synced passkey never counts: 0 and 0 sign in again and again.
	b := webauthntest.NewTestAuthenticator()
	if code, obj := laptop.register(b, "Synced"); code != 201 {
		t.Fatalf("register: %d %v", code, obj)
	}
	for i := 0; i < 2; i++ {
		ch, rp = phone.loginOptions()
		if code, _, _ := phone.login(phone.assert(b, ch, rp, phone.origin), newBrowserKey(t)); code != 200 {
			t.Fatalf("synced login %d: %d", i, code)
		}
	}
}

func TestPasskeyLoginRateLimit(t *testing.T) {
	e := newEnv(t)
	phone := e.tailnetClient("")
	k := newBrowserKey(t)
	bad := loginResp{challenge: "nope", credID: "AA", cd: "AA", ad: "AA", sig: "AA", uh: "AA"}
	for i := 0; i < passkeyLoginPerIP; i++ {
		if code, _, _ := phone.login(bad, k); code != 401 {
			t.Fatalf("attempt %d: %d", i, code)
		}
	}
	if code, _, _ := phone.login(bad, k); code != 429 {
		t.Fatalf("past the limit: %d", code)
	}
	// Another address is not held up by this one.
	other := e.tailnetClient("")
	other.remote = false
	other.e = e
	req := func() int {
		code, _, _ := other.do("POST", "/api/passkeys/login", map[string]string{"challenge": "nope", "public_key": k.spki})
		return code
	}
	if c := req(); c != 401 {
		t.Fatalf("another address: %d", c)
	}
}
