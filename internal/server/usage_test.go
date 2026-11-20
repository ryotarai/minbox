package server

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The usage limits (usage.go): an agent's `usage` event is kept as the latest snapshot, served at
// GET /api/v3/usage to the person's browser only, announced over SSE and kept across restarts.

func TestUsageReportIsServedAndAnnounced(t *testing.T) {
	p := newProto(t)
	events := make(chan Event, 16)
	p.srv.hub.mu.Lock()
	p.srv.hub.subs[events] = struct{}{}
	p.srv.hub.mu.Unlock()

	// Nothing reported yet.
	if code, o, _ := p.do("GET", "/api/v3/usage", nil, nil); code != 200 || o["usage"] != nil {
		t.Fatalf("empty: %d %v", code, o)
	}
	p.event(map[string]any{"type": "usage", "rate_limits": []any{
		map[string]any{"kind": "five_hour", "used_percent": 62.04, "resets_at": "2026-11-20T15:00:00Z"},
		map[string]any{"kind": "seven_day", "used_percent": 18, "resets_at": "2026-11-25T03:00:00+09:00"},
		map[string]any{"kind": "seven_day", "used_percent": 99},   // a duplicate kind: dropped
		map[string]any{"kind": "bogus", "used_percent": -5},       // out of range: dropped
		map[string]any{"kind": "no_percent", "resets_at": "soon"}, // no figure: dropped
	}})
	select {
	case ev := <-events:
		if ev.Type != "usage" {
			t.Fatalf("event %v", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no usage event")
	}
	code, o, _ := p.do("GET", "/api/v3/usage", nil, nil)
	u, _ := o["usage"].(map[string]any)
	if code != 200 || u == nil {
		t.Fatalf("usage: %d %v", code, o)
	}
	ws := u["windows"].([]any)
	if len(ws) != 2 {
		t.Fatalf("windows %v", ws)
	}
	w0, w1 := ws[0].(map[string]any), ws[1].(map[string]any)
	if w0["kind"] != "five_hour" || w0["used_percent"] != 62.0 || w0["resets_at"] != "2026-11-20T15:00:00Z" {
		t.Fatalf("five_hour %v", w0)
	}
	if w1["kind"] != "seven_day" || w1["used_percent"] != 18.0 || w1["resets_at"] != "2026-11-24T18:00:00Z" {
		t.Fatalf("seven_day %v", w1)
	}
	if u["session_id"] != p.sess.ID || u["session_name"] != p.sess.Name || u["reported_at"] == "" {
		t.Fatalf("reporter %v", u)
	}

	// An empty report (an agent off a subscription) keeps the figures.
	p.event(map[string]any{"type": "usage", "rate_limits": []any{}})
	if _, o, _ := p.do("GET", "/api/v3/usage", nil, nil); len(o["usage"].(map[string]any)["windows"].([]any)) != 2 {
		t.Fatalf("emptied: %v", o)
	}

	// Kept on disk (0600) and read back by a fresh server state.
	fi, err := os.Stat(filepath.Join(p.dir, "usage.json"))
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("usage.json: %v %v", err, fi)
	}
	p.srv.usage.mu.Lock()
	p.srv.usage.loaded, p.srv.usage.snap = false, nil
	p.srv.usage.mu.Unlock()
	if _, o, _ := p.do("GET", "/api/v3/usage", nil, nil); o["usage"] == nil || len(o["usage"].(map[string]any)["windows"].([]any)) != 2 {
		t.Fatalf("after reload: %v", o)
	}
}

func TestUsageNeedsThePersonsBrowser(t *testing.T) {
	p := newProto(t)
	// The agent's token is not the person: refused before the handler.
	if code, _, _ := p.do("GET", "/api/v3/usage", nil, map[string]string{"Authorization": "Bearer " + p.sess.Token, "Cookie": ""}); code != 401 {
		t.Fatalf("agent token: %d", code)
	}
	if code, _, _ := p.do("GET", "/api/v3/usage", nil, map[string]string{"Cookie": ""}); code != 401 {
		t.Fatalf("unpaired: %d", code)
	}
}
