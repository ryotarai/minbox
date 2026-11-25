package server

import (
	"context"
	"errors"
	"testing"
	"testing/fstest"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// Once the person started Chief, it simply runs: a minbox that starts with chief_enabled set starts
// Chief by itself (its process gone with the old minbox), with no one pressing anything.
func TestChiefStartsWithMinboxWhenOn(t *testing.T) {
	t.Setenv("MINBOX_CHIEF_WATCH_MS", "20")
	e := newEnv(t)
	ctx := context.Background()
	chief := e.startChief() // the first minbox's watch is manual from here: it never restarts Chief
	// The first minbox goes away: Chief's process with it; Chief stays on.
	e.srv.sessions.onExit(ctx, chief.ID, 1)
	if s, _ := e.st.GetSession(ctx, chief.ID); s.Status != store.StatusEnded {
		t.Fatalf("status %s", s.Status)
	}
	if !e.srv.chiefEnabled(ctx) {
		t.Fatal("off after its process ended")
	}

	// A new minbox over the same data: its watch starts Chief again once the host is there.
	srv2 := New(e.srv.cfg, e.st, fstest.MapFS{"index.html": {Data: []byte("<html>app</html>")}})
	t.Cleanup(srv2.Close)
	host := newFakeHost()
	srv2.sessions.setHost(host)
	srv2.chiefExited("") // what RunHost does once the host is connected
	deadline := time.Now().Add(5 * time.Second)
	for {
		host.mu.Lock()
		n := len(host.spawned)
		host.mu.Unlock()
		s, _ := e.st.GetSession(ctx, chief.ID)
		if n > 0 && s.Status != store.StatusEnded {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("Chief not started with minbox: spawned %d, status %s", n, s.Status)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// A fresh install (chief_enabled never set): minbox never starts Chief by itself; the person starts
// it once, from the first-time dialog.
func TestChiefNotStartedUntilThePersonDoes(t *testing.T) {
	t.Setenv("MINBOX_CHIEF_WATCH_MS", "20")
	e := newEnv(t)
	e.srv.chiefExited("")
	time.Sleep(300 * time.Millisecond)
	if _, err := e.st.ChiefSession(context.Background()); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("Chief started without the person: %v", err)
	}
	e.host.mu.Lock()
	defer e.host.mu.Unlock()
	if len(e.host.spawned) != 0 {
		t.Fatalf("spawned %d", len(e.host.spawned))
	}
}
