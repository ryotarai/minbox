// Package webauthntest is a software authenticator for tests.
package webauthntest

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"sort"

	"github.com/ryotarai/minbox/internal/webauthn"
)

// TestAuthenticator is a software authenticator for tests (this package's and
// the server's): it makes credentials and signs assertions as a CTAP2
// authenticator would, with keys made at run time. Never used outside tests.
type TestAuthenticator struct {
	Key       *ecdsa.PrivateKey
	RSAKey    *rsa.PrivateKey // set: RS256 instead of ES256
	CredID    []byte
	UserID    []byte
	SignCount uint32
	Flags     byte // default: UP|UV
}

// NewTestAuthenticator makes an ES256 credential.
func NewTestAuthenticator() *TestAuthenticator {
	k, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	id := make([]byte, 16)
	_, _ = rand.Read(id)
	return &TestAuthenticator{Key: k, CredID: id, Flags: webauthn.FlagUP | webauthn.FlagUV}
}

// COSEKey is the credential's public key as a COSE_Key.
func (a *TestAuthenticator) COSEKey() []byte {
	if a.RSAKey != nil {
		e := big32(a.RSAKey.E)
		return EncodeCBOR(map[any]any{int64(1): int64(3), int64(3): int64(webauthn.AlgRS256), int64(-1): a.RSAKey.N.Bytes(), int64(-2): e})
	}
	pt, _ := a.Key.PublicKey.Bytes()
	return EncodeCBOR(map[any]any{int64(1): int64(2), int64(3): int64(webauthn.AlgES256), int64(-1): int64(1), int64(-2): pt[1:33], int64(-3): pt[33:65]})
}

func big32(e int) []byte {
	b := []byte{byte(e >> 24), byte(e >> 16), byte(e >> 8), byte(e)}
	for len(b) > 1 && b[0] == 0 {
		b = b[1:]
	}
	return b
}

// AuthData builds authenticator data for rpID; attested adds the credential.
func (a *TestAuthenticator) AuthData(rpID string, attested bool) []byte {
	h := sha256.Sum256([]byte(rpID))
	out := append([]byte(nil), h[:]...)
	flags := a.Flags
	if attested {
		flags |= webauthn.FlagAT
	}
	out = append(out, flags)
	out = binary.BigEndian.AppendUint32(out, a.SignCount)
	if attested {
		out = append(out, make([]byte, 16)...) // AAGUID: zeros
		out = binary.BigEndian.AppendUint16(out, uint16(len(a.CredID)))
		out = append(out, a.CredID...)
		out = append(out, a.COSEKey()...)
	}
	return out
}

// ClientData is a clientDataJSON as a browser writes it.
func ClientDataJSON(typ string, challenge []byte, origin string) []byte {
	b, _ := json.Marshal(map[string]any{"type": typ, "challenge": webauthn.B64.EncodeToString(challenge), "origin": origin, "crossOrigin": false})
	return b
}

// Create answers navigator.credentials.create: clientDataJSON and attestationObject ("none").
func (a *TestAuthenticator) Create(rpID, origin string, challenge []byte) (clientDataJSON, attestationObject []byte) {
	cd := ClientDataJSON("webauthn.create", challenge, origin)
	att := EncodeCBOR(map[any]any{"fmt": "none", "attStmt": map[any]any{}, "authData": a.AuthData(rpID, true)})
	return cd, att
}

// Get answers navigator.credentials.get: it counts up (unless the counter is 0) and signs.
func (a *TestAuthenticator) Get(rpID, origin string, challenge []byte) (clientDataJSON, authenticatorData, signature []byte) {
	if a.SignCount != 0 {
		a.SignCount++
	}
	cd := ClientDataJSON("webauthn.get", challenge, origin)
	ad := a.AuthData(rpID, false)
	return cd, ad, a.Sign(ad, cd)
}

// Sign signs authenticatorData || SHA-256(clientDataJSON).
func (a *TestAuthenticator) Sign(authData, clientDataJSON []byte) []byte {
	cdh := sha256.Sum256(clientDataJSON)
	msg := append(append([]byte(nil), authData...), cdh[:]...)
	h := sha256.Sum256(msg)
	if a.RSAKey != nil {
		sig, _ := rsa.SignPKCS1v15(rand.Reader, a.RSAKey, crypto.SHA256, h[:])
		return sig
	}
	sig, _ := ecdsa.SignASN1(rand.Reader, a.Key, h[:])
	return sig
}

// EncodeCBOR is a canonical-enough CBOR encoder for test values: int64, int,
// []byte, string, bool, []any and map[any]any (keys sorted as CTAP2 does:
// shorter encodings first, then bytewise).
func EncodeCBOR(v any) []byte {
	head := func(major byte, n uint64) []byte {
		switch {
		case n < 24:
			return []byte{major<<5 | byte(n)}
		case n < 1<<8:
			return []byte{major<<5 | 24, byte(n)}
		case n < 1<<16:
			return binary.BigEndian.AppendUint16([]byte{major<<5 | 25}, uint16(n))
		case n < 1<<32:
			return binary.BigEndian.AppendUint32([]byte{major<<5 | 26}, uint32(n))
		}
		return binary.BigEndian.AppendUint64([]byte{major<<5 | 27}, n)
	}
	switch x := v.(type) {
	case int:
		return EncodeCBOR(int64(x))
	case int64:
		if x >= 0 {
			return head(0, uint64(x))
		}
		return head(1, uint64(-1-x))
	case []byte:
		return append(head(2, uint64(len(x))), x...)
	case string:
		return append(head(3, uint64(len(x))), x...)
	case bool:
		if x {
			return []byte{0xf5}
		}
		return []byte{0xf4}
	case nil:
		return []byte{0xf6}
	case []any:
		out := head(4, uint64(len(x)))
		for _, e := range x {
			out = append(out, EncodeCBOR(e)...)
		}
		return out
	case map[any]any:
		type kv struct{ k, v []byte }
		var kvs []kv
		for k, val := range x {
			kvs = append(kvs, kv{EncodeCBOR(k), EncodeCBOR(val)})
		}
		sort.Slice(kvs, func(i, j int) bool {
			if len(kvs[i].k) != len(kvs[j].k) {
				return len(kvs[i].k) < len(kvs[j].k)
			}
			return string(kvs[i].k) < string(kvs[j].k)
		})
		out := head(5, uint64(len(x)))
		for _, e := range kvs {
			out = append(append(out, e.k...), e.v...)
		}
		return out
	}
	panic("EncodeCBOR: unsupported type")
}
