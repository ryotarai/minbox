// Package webpush sends Web Push messages: the payload encrypted for the browser's subscription
// (RFC 8291, "aes128gcm" content coding of RFC 8188) and the request signed with the server's
// VAPID key (RFC 8292). Only the standard library is used.
package webpush

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// recordSize is the rs of the single record a message is sent as (the RFC 8291 examples use 4096).
const recordSize = 4096

// MaxPayload is the most plaintext one message carries: push services accept 4096 bytes of
// body, and the header (86 bytes), the padding delimiter (1) and the GCM tag (16) take their part.
const MaxPayload = recordSize - 86 - 1 - 16

// b64 is the unpadded URL-safe base64 Web Push uses everywhere.
var b64 = base64.RawURLEncoding

// DecodeB64 reads URL-safe base64 with or without padding (browsers send it unpadded; some
// libraries pad, some use the standard alphabet).
func DecodeB64(s string) ([]byte, error) {
	s = strings.TrimRight(strings.TrimSpace(s), "=")
	s = strings.NewReplacer("+", "-", "/", "_").Replace(s)
	return b64.DecodeString(s)
}

// Subscription is a browser's PushSubscription: where to send and the keys to encrypt for.
type Subscription struct {
	Endpoint string
	P256dh   []byte // the browser's P-256 public key, uncompressed (65 bytes)
	Auth     []byte // the authentication secret (16 bytes)
}

// ParseSubscription checks a subscription as the browser's PushSubscription.toJSON() gives it.
func ParseSubscription(endpoint, p256dh, auth string) (Subscription, error) {
	s := Subscription{Endpoint: strings.TrimSpace(endpoint)}
	u, err := url.Parse(s.Endpoint)
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return s, errors.New("endpoint must be an https URL")
	}
	if s.P256dh, err = DecodeB64(p256dh); err != nil {
		return s, errors.New("keys.p256dh is not base64url")
	}
	if _, err := ecdh.P256().NewPublicKey(s.P256dh); err != nil {
		return s, errors.New("keys.p256dh is not a P-256 public key")
	}
	if s.Auth, err = DecodeB64(auth); err != nil || len(s.Auth) != 16 {
		return s, errors.New("keys.auth must be 16 bytes of base64url")
	}
	return s, nil
}

// ---- RFC 8291 encryption ----

// Encrypt encrypts plaintext for the subscription's keys as one aes128gcm record.
func Encrypt(plaintext, uaPublic, authSecret []byte) ([]byte, error) {
	as, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return nil, err
	}
	return encrypt(plaintext, uaPublic, authSecret, as, salt)
}

// encrypt is Encrypt with the sender's key pair and the salt given (the RFC's test vector).
func encrypt(plaintext, uaPublic, authSecret []byte, as *ecdh.PrivateKey, salt []byte) ([]byte, error) {
	if len(plaintext) > MaxPayload {
		return nil, fmt.Errorf("payload of %d bytes is over %d", len(plaintext), MaxPayload)
	}
	ua, err := ecdh.P256().NewPublicKey(uaPublic)
	if err != nil {
		return nil, fmt.Errorf("receiver key: %w", err)
	}
	if len(authSecret) != 16 {
		return nil, errors.New("auth secret must be 16 bytes")
	}
	if len(salt) != 16 {
		return nil, errors.New("salt must be 16 bytes")
	}
	asPublic := as.PublicKey().Bytes()
	cek, nonce, err := deriveKeys(as, ua, uaPublic, asPublic, authSecret, salt)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	// The one (last) record: the plaintext, then its delimiter 0x02 (no further padding).
	rec := append(append(make([]byte, 0, len(plaintext)+1), plaintext...), 0x02)
	hdr := make([]byte, 0, 16+4+1+len(asPublic))
	hdr = append(hdr, salt...)
	hdr = binary.BigEndian.AppendUint32(hdr, recordSize)
	hdr = append(hdr, byte(len(asPublic)))
	hdr = append(hdr, asPublic...)
	return gcm.Seal(hdr, nonce, rec, nil), nil
}

// deriveKeys is RFC 8291 §3.4 and RFC 8188 §2.2: the content encryption key and the nonce.
// priv is the local private key and pub the peer's: (as, ua) when sending, (ua, as) when decrypting.
func deriveKeys(priv *ecdh.PrivateKey, pub *ecdh.PublicKey, uaPublic, asPublic, authSecret, salt []byte) (cek, nonce []byte, err error) {
	ecdhSecret, err := priv.ECDH(pub)
	if err != nil {
		return nil, nil, err
	}
	keyInfo := "WebPush: info\x00" + string(uaPublic) + string(asPublic)
	ikm, err := hkdf.Key(sha256.New, ecdhSecret, authSecret, keyInfo, 32)
	if err != nil {
		return nil, nil, err
	}
	prk, err := hkdf.Extract(sha256.New, ikm, salt)
	if err != nil {
		return nil, nil, err
	}
	if cek, err = hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16); err != nil {
		return nil, nil, err
	}
	if nonce, err = hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12); err != nil {
		return nil, nil, err
	}
	return cek, nonce, nil
}

// Decrypt reverses Encrypt as the browser does (single-record messages): uaPrivate is the
// receiver's key. minbox only needs it in tests and for the e2e fake push service.
func Decrypt(body []byte, uaPrivate *ecdh.PrivateKey, authSecret []byte) ([]byte, error) {
	if len(body) < 21 {
		return nil, errors.New("short body")
	}
	salt, idlen := body[:16], int(body[20])
	if len(body) < 21+idlen {
		return nil, errors.New("short header")
	}
	asPublic := body[21 : 21+idlen]
	as, err := ecdh.P256().NewPublicKey(asPublic)
	if err != nil {
		return nil, err
	}
	uaPublic := uaPrivate.PublicKey().Bytes()
	cek, nonce, err := deriveKeys(uaPrivate, as, uaPublic, asPublic, authSecret, salt)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	rec, err := gcm.Open(nil, nonce, body[21+idlen:], nil)
	if err != nil {
		return nil, err
	}
	i := bytes.LastIndexByte(rec, 0x02)
	if i < 0 || len(bytes.Trim(rec[i+1:], "\x00")) != 0 {
		return nil, errors.New("no last-record delimiter")
	}
	return rec[:i], nil
}

// ---- RFC 8292 VAPID ----

// VAPID is the server's application server key pair.
type VAPID struct {
	Key *ecdsa.PrivateKey
}

const vapidPEMType = "MINBOX VAPID P-256 KEY"

// LoadOrCreateVAPID reads the key pair at path, or makes one and stores it there (0600).
func LoadOrCreateVAPID(path string) (*VAPID, error) {
	if b, err := os.ReadFile(path); err == nil {
		blk, _ := pem.Decode(b)
		if blk == nil || blk.Type != vapidPEMType {
			return nil, fmt.Errorf("%s is not a minbox VAPID key", path)
		}
		k, err := ecdsa.ParseRawPrivateKey(elliptic.P256(), blk.Bytes)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		return &VAPID{Key: k}, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	raw, err := k.Bytes()
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, pem.EncodeToMemory(&pem.Block{Type: vapidPEMType, Bytes: raw}), 0o600); err != nil {
		return nil, err
	}
	if err := os.Rename(tmp, path); err != nil {
		return nil, err
	}
	return &VAPID{Key: k}, nil
}

// PublicKey is the applicationServerKey the browser subscribes with: the uncompressed point,
// base64url.
func (v *VAPID) PublicKey() string {
	b, _ := v.Key.PublicKey.Bytes()
	return b64.EncodeToString(b)
}

// Header is the Authorization header for a request to endpoint: "vapid t=<JWT>, k=<key>".
// subject is a mailto: or https: contact for the push service.
func (v *VAPID) Header(endpoint, subject string, exp time.Time) (string, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Host == "" {
		return "", errors.New("bad endpoint")
	}
	head := b64.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`))
	claims, _ := json.Marshal(map[string]any{"aud": u.Scheme + "://" + u.Host, "exp": exp.Unix(), "sub": subject})
	signing := head + "." + b64.EncodeToString(claims)
	sum := sha256.Sum256([]byte(signing))
	r, s, err := ecdsa.Sign(rand.Reader, v.Key, sum[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return "vapid t=" + signing + "." + b64.EncodeToString(sig) + ", k=" + v.PublicKey(), nil
}

// ---- sending ----

// Options of one message.
type Options struct {
	// TTL: how long the push service keeps an undelivered message.
	TTL time.Duration
	// Urgency: very-low | low | normal | high ("" = normal).
	Urgency string
	// Topic: a newer message with the same topic replaces an undelivered older one. Up to 32
	// characters of the base64url alphabet; other characters are dropped.
	Topic string
	// Subject: the VAPID contact (mailto: or https:).
	Subject string
}

// Result of a send.
type Result struct {
	Status int
	// Gone: the subscription no longer exists (404 or 410): forget it.
	Gone bool
}

// Error is a push service's refusal.
type Error struct {
	Status int
	Body   string
}

func (e *Error) Error() string {
	msg := "push service answered " + strconv.Itoa(e.Status)
	if b := strings.TrimSpace(e.Body); b != "" {
		if len(b) > 200 {
			b = b[:200] + "…"
		}
		msg += ": " + b
	}
	return msg
}

// Send encrypts payload for sub and posts it. A 2xx is success (nil error); any other status is
// an *Error, with Result.Gone set for 404 and 410.
func (v *VAPID) Send(ctx context.Context, c *http.Client, sub Subscription, payload []byte, o Options) (Result, error) {
	body, err := Encrypt(payload, sub.P256dh, sub.Auth)
	if err != nil {
		return Result{}, err
	}
	auth, err := v.Header(sub.Endpoint, o.Subject, time.Now().Add(12*time.Hour))
	if err != nil {
		return Result{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, sub.Endpoint, bytes.NewReader(body))
	if err != nil {
		return Result{}, err
	}
	ttl := int(o.TTL / time.Second)
	if ttl < 0 {
		ttl = 0
	}
	req.Header.Set("TTL", strconv.Itoa(ttl))
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Authorization", auth)
	if o.Urgency != "" {
		req.Header.Set("Urgency", o.Urgency)
	}
	if t := topic(o.Topic); t != "" {
		req.Header.Set("Topic", t)
	}
	if c == nil {
		c = http.DefaultClient
	}
	resp, err := c.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			// The endpoint URL carries the subscription's secret path: keep it out of errors and logs.
			err = ue.Err
		}
		return Result{}, err
	}
	defer resp.Body.Close()
	res := Result{Status: resp.StatusCode, Gone: resp.StatusCode == 404 || resp.StatusCode == 410}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return res, nil
	}
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
	return res, &Error{Status: resp.StatusCode, Body: string(b)}
}

func topic(s string) string {
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
			if b.Len() == 32 {
				break
			}
		}
	}
	return b.String()
}
