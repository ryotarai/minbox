package webpush

import (
	"context"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func mustB64(t *testing.T, s string) []byte {
	t.Helper()
	b, err := DecodeB64(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// RFC 8291 §5: the example's keys, salt and result.
func TestEncryptRFC8291Vector(t *testing.T) {
	plaintext := []byte("When I grow up, I want to be a watermelon")
	asPriv, err := ecdh.P256().NewPrivateKey(mustB64(t, "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"))
	if err != nil {
		t.Fatal(err)
	}
	if got := b64.EncodeToString(asPriv.PublicKey().Bytes()); got != "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8" {
		t.Fatalf("as_public = %s", got)
	}
	uaPublic := mustB64(t, "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")
	auth := mustB64(t, "BTBZMqHH6r4Tts7J_aSIgg")
	salt := mustB64(t, "DGv6ra1nlYgDCS1FRnbzlw")
	got, err := encrypt(plaintext, uaPublic, auth, asPriv, salt)
	if err != nil {
		t.Fatal(err)
	}
	want := "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
	if b64.EncodeToString(got) != want {
		t.Fatalf("ciphertext\n got %s\nwant %s", b64.EncodeToString(got), want)
	}
	// And the receiver of the example reads it back.
	uaPriv, err := ecdh.P256().NewPrivateKey(mustB64(t, "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"))
	if err != nil {
		t.Fatal(err)
	}
	pt, err := Decrypt(got, uaPriv, auth)
	if err != nil || string(pt) != string(plaintext) {
		t.Fatalf("decrypt: %q %v", pt, err)
	}
}

func receiver(t *testing.T) (*ecdh.PrivateKey, []byte) {
	t.Helper()
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	auth := make([]byte, 16)
	_, _ = rand.Read(auth)
	return k, auth
}

func TestEncryptRoundTrip(t *testing.T) {
	ua, auth := receiver(t)
	msg := []byte(`{"title":"Needs you","body":"日本語も","url":"/#v=task&k=tsk_1"}`)
	ct, err := Encrypt(msg, ua.PublicKey().Bytes(), auth)
	if err != nil {
		t.Fatal(err)
	}
	pt, err := Decrypt(ct, ua, auth)
	if err != nil || string(pt) != string(msg) {
		t.Fatalf("round trip: %q %v", pt, err)
	}
	// Another auth secret does not open it.
	other := make([]byte, 16)
	if _, err := Decrypt(ct, ua, other); err == nil {
		t.Fatal("opened with the wrong auth secret")
	}
	// Two encryptions of the same message differ (fresh key and salt).
	ct2, _ := Encrypt(msg, ua.PublicKey().Bytes(), auth)
	if string(ct) == string(ct2) {
		t.Fatal("same ciphertext twice")
	}
	if _, err := Encrypt(make([]byte, MaxPayload+1), ua.PublicKey().Bytes(), auth); err == nil {
		t.Fatal("oversize payload accepted")
	}
}

func TestParseSubscription(t *testing.T) {
	ua, auth := receiver(t)
	p := b64.EncodeToString(ua.PublicKey().Bytes())
	a := b64.EncodeToString(auth)
	if _, err := ParseSubscription("https://push.example/abc", p, a); err != nil {
		t.Fatal(err)
	}
	// Padded / standard alphabet is accepted too.
	if _, err := ParseSubscription("https://push.example/abc", p+"=", strings.NewReplacer("-", "+", "_", "/").Replace(a)+"=="); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string][3]string{
		"no scheme":  {"push.example/abc", p, a},
		"ftp":        {"ftp://push.example/abc", p, a},
		"bad key":    {"https://push.example/abc", b64.EncodeToString(make([]byte, 65)), a},
		"short auth": {"https://push.example/abc", p, b64.EncodeToString(auth[:8])},
	} {
		if _, err := ParseSubscription(c[0], c[1], c[2]); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestVAPIDKeyFileAndJWT(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "vapid.pem")
	v, err := LoadOrCreateVAPID(path)
	if err != nil {
		t.Fatal(err)
	}
	fi, err := os.Stat(path)
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("key file: %v %v", fi.Mode(), err)
	}
	again, err := LoadOrCreateVAPID(path)
	if err != nil || again.PublicKey() != v.PublicKey() {
		t.Fatalf("reload gave another key: %v", err)
	}
	pub := mustB64(t, v.PublicKey())
	if len(pub) != 65 || pub[0] != 4 {
		t.Fatalf("public key: %d bytes", len(pub))
	}

	exp := time.Now().Add(12 * time.Hour).Truncate(time.Second)
	h, err := v.Header("https://push.example:8443/send/abc?x=1", "mailto:me@example.com", exp)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(h, "vapid t=") || !strings.HasSuffix(h, ", k="+v.PublicKey()) {
		t.Fatalf("header = %s", h)
	}
	jwt := strings.TrimSuffix(strings.TrimPrefix(h, "vapid t="), ", k="+v.PublicKey())
	parts := strings.Split(jwt, ".")
	if len(parts) != 3 {
		t.Fatalf("jwt = %s", jwt)
	}
	var head, claims map[string]any
	_ = json.Unmarshal(mustB64(t, parts[0]), &head)
	_ = json.Unmarshal(mustB64(t, parts[1]), &claims)
	if head["alg"] != "ES256" || head["typ"] != "JWT" {
		t.Fatalf("head = %v", head)
	}
	if claims["aud"] != "https://push.example:8443" || claims["sub"] != "mailto:me@example.com" || int64(claims["exp"].(float64)) != exp.Unix() {
		t.Fatalf("claims = %v", claims)
	}
	sig := mustB64(t, parts[2])
	if len(sig) != 64 {
		t.Fatalf("sig %d bytes", len(sig))
	}
	key, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), pub)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if !ecdsa.Verify(key, sum[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		t.Fatal("signature does not verify with the public key")
	}

	// A file that is not a VAPID key is an error, not silently replaced.
	bad := filepath.Join(t.TempDir(), "bad.pem")
	_ = os.WriteFile(bad, []byte("nope"), 0o600)
	if _, err := LoadOrCreateVAPID(bad); err == nil {
		t.Fatal("bad file accepted")
	}
}

func TestSendToPushService(t *testing.T) {
	v, err := LoadOrCreateVAPID(filepath.Join(t.TempDir(), "vapid.pem"))
	if err != nil {
		t.Fatal(err)
	}
	ua, auth := receiver(t)
	var got struct {
		hdr  http.Header
		body []byte
		path string
	}
	status := 201
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.hdr, got.path = r.Header.Clone(), r.URL.Path
		got.body, _ = io.ReadAll(r.Body)
		w.WriteHeader(status)
		_, _ = w.Write([]byte("gone away"))
	}))
	defer srv.Close()
	sub, err := ParseSubscription(srv.URL+"/push/secret-token", b64.EncodeToString(ua.PublicKey().Bytes()), b64.EncodeToString(auth))
	if err != nil {
		t.Fatal(err)
	}
	res, err := v.Send(context.Background(), srv.Client(), sub, []byte(`{"title":"hi"}`), Options{TTL: time.Hour, Urgency: "high", Topic: "tsk_abc.def/123", Subject: "mailto:x@example.com"})
	if err != nil || res.Status != 201 || res.Gone {
		t.Fatalf("send: %+v %v", res, err)
	}
	if got.path != "/push/secret-token" || got.hdr.Get("TTL") != "3600" || got.hdr.Get("Urgency") != "high" || got.hdr.Get("Topic") != "tsk_abcdef123" ||
		got.hdr.Get("Content-Encoding") != "aes128gcm" || !strings.HasPrefix(got.hdr.Get("Authorization"), "vapid t=") {
		t.Fatalf("request: %s %v", got.path, got.hdr)
	}
	pt, err := Decrypt(got.body, ua, auth)
	if err != nil || string(pt) != `{"title":"hi"}` {
		t.Fatalf("decrypt: %q %v", pt, err)
	}

	status = 410
	res, err = v.Send(context.Background(), srv.Client(), sub, []byte(`{}`), Options{Subject: "mailto:x@example.com"})
	if err == nil || !res.Gone || res.Status != 410 || !strings.Contains(err.Error(), "410") {
		t.Fatalf("410: %+v %v", res, err)
	}
	status = 500
	res, err = v.Send(context.Background(), srv.Client(), sub, []byte(`{}`), Options{Subject: "mailto:x@example.com"})
	if err == nil || res.Gone {
		t.Fatalf("500: %+v %v", res, err)
	}
	// A transport error does not carry the endpoint (its path is a secret).
	srv.Close()
	_, err = v.Send(context.Background(), &http.Client{Timeout: time.Second}, sub, []byte(`{}`), Options{Subject: "mailto:x@example.com"})
	if err == nil || strings.Contains(err.Error(), "secret-token") {
		t.Fatalf("closed: %v", err)
	}
}
