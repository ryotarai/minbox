package devices

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"sync"
	"testing"
	"time"
)

func testKey(t *testing.T) string {
	t.Helper()
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKIXPublicKey(&k.PublicKey)
	if err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(der)
}

// Adds, revokes, accepts and touches at once lose nothing, and a revoked device stays revoked.
func TestConcurrentChanges(t *testing.T) {
	dir := t.TempDir()
	now := time.Now()
	var gone []string
	for i := 0; i < 10; i++ {
		d, err := Add(dir, "old", testKey(t), now)
		if err != nil {
			t.Fatal(err)
		}
		gone = append(gone, d.ID)
	}
	var reqs []string
	for i := 0; i < 5; i++ {
		r, err := NewRequest(dir, "paired", testKey(t), "", "", now, nil)
		if err != nil {
			t.Fatal(err)
		}
		reqs = append(reqs, r.Code)
	}
	keys := make([]string, 20)
	for i := range keys {
		keys[i] = testKey(t)
	}
	var wg sync.WaitGroup
	errs := make(chan error, 100)
	for _, k := range keys {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := Add(dir, "new", k, now); err != nil {
				errs <- err
			}
		}()
	}
	for _, id := range gone {
		wg.Add(2)
		go func() {
			defer wg.Done()
			if ok, err := Revoke(dir, id); err != nil || !ok {
				errs <- err
			}
		}()
		go func() { // a sign-in of the device being revoked
			defer wg.Done()
			_ = Touch(dir, id, now.Add(time.Second))
		}()
	}
	for _, c := range reqs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, _, err := Accept(dir, c, now); err != nil {
				errs <- err
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Error(err)
	}
	list, err := List(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != len(keys)+len(reqs) {
		t.Fatalf("%d devices, want %d", len(list), len(keys)+len(reqs))
	}
	for _, d := range list {
		if d.Name == "old" {
			t.Fatalf("a revoked device came back: %+v", d)
		}
	}
}
