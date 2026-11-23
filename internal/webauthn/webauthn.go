// Package webauthn verifies passkey (WebAuthn Level 2) registrations and
// sign-ins with the Go standard library only.
//
// What it supports, and on purpose no more:
//   - attestation "none": the server asks for none and trusts no attestation
//     statement (it never says who made the authenticator; the person
//     registering is already signed in, which is what vouches for the key).
//     Whatever format a client sends, its statement is not used.
//   - ES256 (ECDSA P-256 with SHA-256, COSE -7) and RS256 (RSASSA-PKCS1-v1_5
//     with SHA-256, COSE -257) credential keys.
//   - user verification required (UV) besides user presence (UP).
//
// Every check the caller needs is here: clientDataJSON type, challenge and
// origin; the authenticator data's RP ID hash and flags; the signature; the
// signature counter (CheckSignCount).
package webauthn

import (
	"bytes"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
)

// COSE algorithm identifiers.
const (
	AlgES256 = -7
	AlgRS256 = -257
)

// Authenticator data flags.
const (
	FlagUP = 0x01 // user present
	FlagUV = 0x04 // user verified
	FlagBE = 0x08 // backup eligible (a synced passkey)
	FlagBS = 0x10 // backed up
	FlagAT = 0x40 // attested credential data included
	FlagED = 0x80 // extension data included
)

// MaxCredentialIDLen is the spec's bound on a credential id.
const MaxCredentialIDLen = 1023

// Size bounds on what a client sends: far above what authenticators produce.
const (
	MaxClientDataLen = 4 << 10
	MaxAuthDataLen   = 64 << 10 // authenticator data, and the attestation object around it
	MaxSignatureLen  = 1 << 10
)

// CheckSizes refuses values past the bounds above (0 for one not sent).
func CheckSizes(credentialID, clientDataJSON, authOrAttestation, signature int) error {
	switch {
	case credentialID > MaxCredentialIDLen:
		return fail("credential id of %d bytes", credentialID)
	case clientDataJSON > MaxClientDataLen:
		return fail("clientDataJSON of %d bytes", clientDataJSON)
	case authOrAttestation > MaxAuthDataLen:
		return fail("authenticator data of %d bytes", authOrAttestation)
	case signature > MaxSignatureLen:
		return fail("signature of %d bytes", signature)
	}
	return nil
}

// ErrVerify is wrapped by every refusal.
var ErrVerify = errors.New("webauthn: verification failed")

func fail(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrVerify, fmt.Sprintf(format, a...))
}

// B64 is unpadded base64url, how WebAuthn values travel in JSON.
var B64 = base64.RawURLEncoding

// DecodeB64 reads base64url with or without padding.
func DecodeB64(s string) ([]byte, error) {
	for len(s) > 0 && s[len(s)-1] == '=' {
		s = s[:len(s)-1]
	}
	return B64.DecodeString(s)
}

// Expect is what a ceremony must match.
type Expect struct {
	Challenge []byte // the server's single-use challenge
	RPID      string // the relying party id: the host name
	Origin    string // the exact origin, e.g. "https://box.tailnet.ts.net" or "http://localhost:8080"
}

// ClientData is the parsed clientDataJSON.
type ClientData struct {
	Type        string `json:"type"`
	Challenge   string `json:"challenge"`
	Origin      string `json:"origin"`
	CrossOrigin bool   `json:"crossOrigin"`
}

func checkClientData(raw []byte, typ string, e Expect) (*ClientData, error) {
	var cd ClientData
	if err := json.Unmarshal(raw, &cd); err != nil {
		return nil, fail("clientDataJSON is not JSON")
	}
	if cd.Type != typ {
		return nil, fail("clientDataJSON type %q, want %q", cd.Type, typ)
	}
	ch, err := DecodeB64(cd.Challenge)
	if err != nil || len(e.Challenge) == 0 || subtle.ConstantTimeCompare(ch, e.Challenge) != 1 {
		return nil, fail("challenge mismatch")
	}
	if cd.Origin != e.Origin {
		return nil, fail("origin %q, want %q", cd.Origin, e.Origin)
	}
	if cd.CrossOrigin {
		return nil, fail("cross-origin ceremony")
	}
	return &cd, nil
}

// AuthData is the parsed authenticator data.
type AuthData struct {
	RPIDHash  []byte
	Flags     byte
	SignCount uint32
	// With FlagAT (registration):
	AAGUID       []byte
	CredentialID []byte
	PublicKey    []byte // the COSE_Key, as sent
}

// ParseAuthData reads authenticator data (WebAuthn §6.1).
func ParseAuthData(b []byte) (*AuthData, error) {
	if len(b) < 37 {
		return nil, fail("authenticator data too short")
	}
	a := &AuthData{RPIDHash: b[:32], Flags: b[32], SignCount: binary.BigEndian.Uint32(b[33:37])}
	rest := b[37:]
	if a.Flags&FlagAT != 0 {
		if len(rest) < 18 {
			return nil, fail("attested credential data too short")
		}
		a.AAGUID = rest[:16]
		n := int(binary.BigEndian.Uint16(rest[16:18]))
		rest = rest[18:]
		if n == 0 || n > MaxCredentialIDLen || n > len(rest) {
			return nil, fail("bad credential id length")
		}
		a.CredentialID = rest[:n]
		rest = rest[n:]
		_, used, err := decodeCBOR(rest)
		if err != nil {
			return nil, fail("credential public key: %v", err)
		}
		a.PublicKey = rest[:used]
		rest = rest[used:]
	}
	if a.Flags&FlagED != 0 {
		v, used, err := decodeCBOR(rest)
		if err != nil {
			return nil, fail("extensions: %v", err)
		}
		if _, ok := v.(map[any]any); !ok {
			return nil, fail("extensions are not a map")
		}
		rest = rest[used:]
	}
	if len(rest) != 0 {
		return nil, fail("trailing bytes after authenticator data")
	}
	return a, nil
}

func (a *AuthData) check(rpID string) error {
	want := sha256.Sum256([]byte(rpID))
	if subtle.ConstantTimeCompare(a.RPIDHash, want[:]) != 1 {
		return fail("RP ID hash mismatch")
	}
	if a.Flags&FlagUP == 0 {
		return fail("user not present")
	}
	if a.Flags&FlagUV == 0 {
		return fail("user not verified")
	}
	return nil
}

// PublicKey is a parsed credential public key.
type PublicKey struct {
	Alg   int64
	ECDSA *ecdsa.PublicKey
	RSA   *rsa.PublicKey
}

func intOf(m map[any]any, k int64) (int64, bool) {
	v, ok := m[k].(int64)
	return v, ok
}

func bytesOf(m map[any]any, k int64) ([]byte, bool) {
	v, ok := m[k].([]byte)
	return v, ok
}

// ParseCOSEKey reads a COSE_Key (RFC 9052/9053) of an ES256 or RS256 credential.
func ParseCOSEKey(b []byte) (*PublicKey, error) {
	v, used, err := decodeCBOR(b)
	if err != nil {
		return nil, fail("COSE key: %v", err)
	}
	if used != len(b) {
		return nil, fail("COSE key: trailing bytes")
	}
	m, ok := v.(map[any]any)
	if !ok {
		return nil, fail("COSE key is not a map")
	}
	kty, _ := intOf(m, 1)
	alg, _ := intOf(m, 3)
	switch {
	case kty == 2 && alg == AlgES256: // EC2
		crv, _ := intOf(m, -1)
		x, okx := bytesOf(m, -2)
		y, oky := bytesOf(m, -3)
		if crv != 1 || !okx || !oky || len(x) != 32 || len(y) != 32 {
			return nil, fail("not a P-256 key")
		}
		pt := append(append([]byte{4}, x...), y...)
		pub, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), pt)
		if err != nil {
			return nil, fail("P-256 point: %v", err)
		}
		return &PublicKey{Alg: alg, ECDSA: pub}, nil
	case kty == 3 && alg == AlgRS256: // RSA
		n, okn := bytesOf(m, -1)
		e, oke := bytesOf(m, -2)
		if !okn || !oke || len(e) == 0 || len(e) > 4 {
			return nil, fail("not an RSA key")
		}
		nn := new(big.Int).SetBytes(n)
		if nn.BitLen() < 2048 || nn.BitLen() > 8192 {
			return nil, fail("RSA key of %d bits", nn.BitLen())
		}
		ee := 0
		for _, c := range e {
			ee = ee<<8 | int(c)
		}
		if ee != 65537 { // what every authenticator uses
			return nil, fail("RSA exponent %d, want 65537", ee)
		}
		return &PublicKey{Alg: alg, RSA: &rsa.PublicKey{N: nn, E: ee}}, nil
	}
	return nil, fail("unsupported key (kty %d, alg %d): only ES256 and RS256", kty, alg)
}

// Verify checks a signature over msg (authenticatorData || SHA-256(clientDataJSON)).
func (k *PublicKey) Verify(msg, sig []byte) bool {
	h := sha256.Sum256(msg)
	switch {
	case k.ECDSA != nil:
		return ecdsa.VerifyASN1(k.ECDSA, h[:], sig)
	case k.RSA != nil:
		return rsa.VerifyPKCS1v15(k.RSA, crypto.SHA256, h[:], sig) == nil
	}
	return false
}

// Credential is what a registration yields, to keep.
type Credential struct {
	ID        []byte
	PublicKey []byte // COSE_Key
	Alg       int64
	SignCount uint32
	Flags     byte
}

// VerifyRegistration checks navigator.credentials.create's response.
func VerifyRegistration(e Expect, clientDataJSON, attestationObject []byte) (*Credential, error) {
	if err := CheckSizes(0, len(clientDataJSON), len(attestationObject), 0); err != nil {
		return nil, err
	}
	if _, err := checkClientData(clientDataJSON, "webauthn.create", e); err != nil {
		return nil, err
	}
	v, used, err := decodeCBOR(attestationObject)
	if err != nil {
		return nil, fail("attestation object: %v", err)
	}
	if used != len(attestationObject) {
		return nil, fail("attestation object: trailing bytes")
	}
	m, ok := v.(map[any]any)
	if !ok {
		return nil, fail("attestation object is not a map")
	}
	if _, ok := m["fmt"].(string); !ok {
		return nil, fail("attestation object has no fmt")
	}
	if _, ok := m["attStmt"].(map[any]any); !ok {
		return nil, fail("attestation object has no attStmt")
	}
	// The statement itself is not used: attestation "none" (see the package comment).
	raw, ok := m["authData"].([]byte)
	if !ok {
		return nil, fail("attestation object has no authData")
	}
	ad, err := ParseAuthData(raw)
	if err != nil {
		return nil, err
	}
	if err := ad.check(e.RPID); err != nil {
		return nil, err
	}
	if ad.Flags&FlagAT == 0 {
		return nil, fail("no attested credential data")
	}
	pk, err := ParseCOSEKey(ad.PublicKey)
	if err != nil {
		return nil, err
	}
	return &Credential{ID: append([]byte(nil), ad.CredentialID...), PublicKey: append([]byte(nil), ad.PublicKey...), Alg: pk.Alg, SignCount: ad.SignCount, Flags: ad.Flags}, nil
}

// Assertion is a verified sign-in.
type Assertion struct {
	SignCount uint32
	Flags     byte
}

// VerifyAssertion checks navigator.credentials.get's response against the
// stored credential's COSE key.
func VerifyAssertion(e Expect, coseKey, clientDataJSON, authenticatorData, signature []byte) (*Assertion, error) {
	if err := CheckSizes(0, len(clientDataJSON), len(authenticatorData), len(signature)); err != nil {
		return nil, err
	}
	if _, err := checkClientData(clientDataJSON, "webauthn.get", e); err != nil {
		return nil, err
	}
	ad, err := ParseAuthData(authenticatorData)
	if err != nil {
		return nil, err
	}
	if ad.Flags&FlagAT != 0 {
		return nil, fail("attested credential data in an assertion")
	}
	if err := ad.check(e.RPID); err != nil {
		return nil, err
	}
	pk, err := ParseCOSEKey(coseKey)
	if err != nil {
		return nil, err
	}
	cdh := sha256.Sum256(clientDataJSON)
	msg := append(bytes.Clone(authenticatorData), cdh[:]...)
	if !pk.Verify(msg, signature) {
		return nil, fail("bad signature")
	}
	return &Assertion{SignCount: ad.SignCount, Flags: ad.Flags}, nil
}

// CheckSignCount: a counter that does not move forward means a cloned
// authenticator, unless both are 0 (synced passkeys never count).
func CheckSignCount(stored, got uint32) error {
	if stored == 0 && got == 0 {
		return nil
	}
	if got <= stored {
		return fail("signature counter went from %d to %d", stored, got)
	}
	return nil
}
