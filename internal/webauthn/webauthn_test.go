package webauthn_test

import (
	"crypto/rand"
	"crypto/rsa"
	"encoding/binary"
	"errors"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/webauthn"
	"github.com/ryotarai/minbox/internal/webauthn/webauthntest"
)

const (
	rpID   = "box.example.ts.net"
	origin = "https://box.example.ts.net"
)

func challenge() []byte {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	return b
}

func expect(ch []byte) webauthn.Expect {
	return webauthn.Expect{Challenge: ch, RPID: rpID, Origin: origin}
}

func register(t *testing.T, a *webauthntest.TestAuthenticator) *webauthn.Credential {
	t.Helper()
	ch := challenge()
	cd, att := a.Create(rpID, origin, ch)
	c, err := webauthn.VerifyRegistration(expect(ch), cd, att)
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	return c
}

func TestRegistrationES256(t *testing.T) {
	a := webauthntest.NewTestAuthenticator()
	a.SignCount = 5
	c := register(t, a)
	if string(c.ID) != string(a.CredID) || c.Alg != webauthn.AlgES256 || c.SignCount != 5 {
		t.Fatalf("credential = %+v", c)
	}
	if _, err := webauthn.ParseCOSEKey(c.PublicKey); err != nil {
		t.Fatal(err)
	}
}

func TestRegistrationRS256(t *testing.T) {
	a := webauthntest.NewTestAuthenticator()
	k, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	a.RSAKey = k
	c := register(t, a)
	if c.Alg != webauthn.AlgRS256 {
		t.Fatalf("alg %d", c.Alg)
	}
	ch := challenge()
	cd, ad, sig := a.Get(rpID, origin, ch)
	if _, err := webauthn.VerifyAssertion(expect(ch), c.PublicKey, cd, ad, sig); err != nil {
		t.Fatal(err)
	}
}

func TestRegistrationRefusals(t *testing.T) {
	a := webauthntest.NewTestAuthenticator()
	ch := challenge()
	cd, att := a.Create(rpID, origin, ch)
	cases := []struct {
		name string
		e    webauthn.Expect
		cd   []byte
		att  []byte
		want string
	}{
		{"other challenge", expect(challenge()), cd, att, "challenge"},
		{"no challenge", webauthn.Expect{RPID: rpID, Origin: origin}, cd, att, "challenge"},
		{"other origin", webauthn.Expect{Challenge: ch, RPID: rpID, Origin: "https://evil.example"}, cd, att, "origin"},
		{"http origin", webauthn.Expect{Challenge: ch, RPID: rpID, Origin: "http://box.example.ts.net"}, cd, att, "origin"},
		{"other rp id", webauthn.Expect{Challenge: ch, RPID: "localhost", Origin: origin}, cd, att, "RP ID"},
		{"get, not create", expect(ch), webauthntest.ClientDataJSON("webauthn.get", ch, origin), att, "type"},
		{"not json", expect(ch), []byte("{"), att, "JSON"},
		{"truncated attestation", expect(ch), cd, att[:len(att)-3], "attestation"},
		{"trailing bytes", expect(ch), cd, append(append([]byte(nil), att...), 0), "trailing"},
		{"not a map", expect(ch), cd, webauthntest.EncodeCBOR([]any{int64(1)}), "not a map"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, err := webauthn.VerifyRegistration(c.e, c.cd, c.att)
			if err == nil || !errors.Is(err, webauthn.ErrVerify) || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("err = %v, want one about %q", err, c.want)
			}
		})
	}

	// No user verification (only presence): refused.
	b := webauthntest.NewTestAuthenticator()
	b.Flags = webauthn.FlagUP
	ch = challenge()
	cd, att = b.Create(rpID, origin, ch)
	if _, err := webauthn.VerifyRegistration(expect(ch), cd, att); err == nil || !strings.Contains(err.Error(), "verified") {
		t.Fatalf("no UV: %v", err)
	}
	b.Flags = webauthn.FlagUV
	cd, att = b.Create(rpID, origin, ch)
	if _, err := webauthn.VerifyRegistration(expect(ch), cd, att); err == nil || !strings.Contains(err.Error(), "present") {
		t.Fatalf("no UP: %v", err)
	}
}

func TestRegistrationUnsupportedKey(t *testing.T) {
	a := webauthntest.NewTestAuthenticator()
	ch := challenge()
	cd, _ := a.Create(rpID, origin, ch)
	// An EdDSA (OKP) key: not supported.
	ad := a.AuthData(rpID, false)
	ad[32] |= webauthn.FlagAT
	ad = append(ad, make([]byte, 16)...)
	ad = binary.BigEndian.AppendUint16(ad, uint16(len(a.CredID)))
	ad = append(ad, a.CredID...)
	ad = append(ad, webauthntest.EncodeCBOR(map[any]any{int64(1): int64(1), int64(3): int64(-8), int64(-1): int64(6), int64(-2): make([]byte, 32)})...)
	att := webauthntest.EncodeCBOR(map[any]any{"fmt": "none", "attStmt": map[any]any{}, "authData": ad})
	if _, err := webauthn.VerifyRegistration(expect(ch), cd, att); err == nil || !strings.Contains(err.Error(), "unsupported key") {
		t.Fatalf("err = %v", err)
	}
	// A point off the curve.
	bad := webauthntest.EncodeCBOR(map[any]any{int64(1): int64(2), int64(3): int64(-7), int64(-1): int64(1), int64(-2): make([]byte, 32), int64(-3): make([]byte, 32)})
	if _, err := webauthn.ParseCOSEKey(bad); err == nil {
		t.Fatal("a zero point was accepted")
	}
}

func TestAssertion(t *testing.T) {
	a := webauthntest.NewTestAuthenticator()
	a.SignCount = 1
	c := register(t, a)

	ch := challenge()
	cd, ad, sig := a.Get(rpID, origin, ch)
	got, err := webauthn.VerifyAssertion(expect(ch), c.PublicKey, cd, ad, sig)
	if err != nil {
		t.Fatal(err)
	}
	if got.SignCount != 2 {
		t.Fatalf("count %d", got.SignCount)
	}

	// The same response against another expectation.
	for name, e := range map[string]webauthn.Expect{
		"other challenge": expect(challenge()),
		"other origin":    {Challenge: ch, RPID: rpID, Origin: "https://box.example.ts.net:8443"},
		"other rp id":     {Challenge: ch, RPID: "other.example.ts.net", Origin: origin},
	} {
		if _, err := webauthn.VerifyAssertion(e, c.PublicKey, cd, ad, sig); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	// A created clientData, a tampered signature, data or client data, another key.
	if _, err := webauthn.VerifyAssertion(expect(ch), c.PublicKey, webauthntest.ClientDataJSON("webauthn.create", ch, origin), ad, sig); err == nil {
		t.Error("type create accepted")
	}
	bad := append([]byte(nil), sig...)
	bad[len(bad)-1] ^= 1
	if _, err := webauthn.VerifyAssertion(expect(ch), c.PublicKey, cd, ad, bad); err == nil {
		t.Error("tampered signature accepted")
	}
	ad2 := append([]byte(nil), ad...)
	ad2[36]++ // the counter
	if _, err := webauthn.VerifyAssertion(expect(ch), c.PublicKey, cd, ad2, sig); err == nil {
		t.Error("tampered authenticator data accepted")
	}
	other := webauthntest.NewTestAuthenticator()
	if _, err := webauthn.VerifyAssertion(expect(ch), other.COSEKey(), cd, ad, sig); err == nil {
		t.Error("another key accepted")
	}
	// Signed by an authenticator with no user verification.
	a.Flags = webauthn.FlagUP
	ch = challenge()
	cd, ad, sig = a.Get(rpID, origin, ch)
	if _, err := webauthn.VerifyAssertion(expect(ch), c.PublicKey, cd, ad, sig); err == nil || !strings.Contains(err.Error(), "verified") {
		t.Errorf("no UV: %v", err)
	}
}

func TestCheckSignCount(t *testing.T) {
	for _, c := range []struct {
		stored, got uint32
		ok          bool
	}{
		{0, 0, true}, // a synced passkey
		{0, 1, true},
		{4, 5, true},
		{5, 5, false},
		{5, 4, false},
		{5, 0, false},
	} {
		if err := webauthn.CheckSignCount(c.stored, c.got); (err == nil) != c.ok {
			t.Errorf("%d -> %d: %v", c.stored, c.got, err)
		}
	}
}

func TestParseAuthDataLimits(t *testing.T) {
	if _, err := webauthn.ParseAuthData(make([]byte, 36)); err == nil {
		t.Error("short data accepted")
	}
	a := webauthntest.NewTestAuthenticator()
	ad := a.AuthData(rpID, false)
	if _, err := webauthn.ParseAuthData(append(ad, 1)); err == nil {
		t.Error("trailing byte accepted")
	}
	// Extensions: a map after the fixed part.
	ext := append([]byte(nil), ad...)
	ext[32] |= webauthn.FlagED
	ext = append(ext, webauthntest.EncodeCBOR(map[any]any{"credProps": map[any]any{"rk": true}})...)
	if _, err := webauthn.ParseAuthData(ext); err != nil {
		t.Errorf("extensions: %v", err)
	}
	// A credential id longer than the data.
	at := a.AuthData(rpID, true)
	binary.BigEndian.PutUint16(at[37+16:], 0xffff)
	if _, err := webauthn.ParseAuthData(at); err == nil {
		t.Error("overlong credential id accepted")
	}
}

func TestDecodeB64(t *testing.T) {
	for _, s := range []string{"AQID", "AQI", "AQI="} {
		if _, err := webauthn.DecodeB64(s); err != nil {
			t.Errorf("%q: %v", s, err)
		}
	}
	if _, err := webauthn.DecodeB64("a+b/"); err == nil {
		t.Error("standard alphabet accepted")
	}
}
