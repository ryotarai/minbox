package server

import (
	"testing"
)

// PUT /api/v3/agents/order: validation, the order in GET /api/sessions (sidebar_pos), a new agent on
// top, and the sessions event for the other clients.
func TestAgentOrderAPI(t *testing.T) {
	e := newEnv(t)
	var ids []string
	for _, n := range []string{"a", "b", "c"} {
		code, obj, _ := e.do("POST", "/api/sessions", map[string]any{"cwd": e.dir, "name": n}, nil)
		if code != 201 && code != 200 {
			t.Fatalf("create %s: %d %v", n, code, obj)
		}
		ids = append(ids, obj["id"].(string))
	}
	for name, body := range map[string]any{
		"empty":     map[string]any{"ids": []string{}},
		"missing":   map[string]any{},
		"duplicate": map[string]any{"ids": []string{ids[0], ids[0]}},
		"blank":     map[string]any{"ids": []string{ids[0], ""}},
		"unknown":   map[string]any{"ids": []string{ids[0], "ses_nope"}},
		"not ids":   map[string]any{"ids": "x"},
	} {
		if code, obj, _ := e.do("PUT", "/api/v3/agents/order", body, nil); code != 400 {
			t.Fatalf("%s: %d %v", name, code, obj)
		}
	}
	events := make(chan Event, 64)
	e.srv.hub.mu.Lock()
	e.srv.hub.subs[events] = struct{}{}
	e.srv.hub.mu.Unlock()
	if code, obj, _ := e.do("PUT", "/api/v3/agents/order", map[string]any{"ids": []string{ids[2], ids[0], ids[1]}}, nil); code != 200 {
		t.Fatalf("order: %d %v", code, obj)
	}
	got := false
	for len(events) > 0 {
		if ev := <-events; ev.Type == "sessions" {
			got = true
		}
	}
	if !got {
		t.Fatal("no sessions event")
	}
	pos := func() map[string]float64 {
		_, _, list := e.do("GET", "/api/sessions", nil, nil)
		out := map[string]float64{}
		for _, x := range list {
			m := x.(map[string]any)
			if p, ok := m["sidebar_pos"].(float64); ok {
				out[m["id"].(string)] = p
			}
		}
		return out
	}
	p := pos()
	if !(p[ids[2]] < p[ids[0]] && p[ids[0]] < p[ids[1]]) {
		t.Fatalf("positions: %v", p)
	}
	code, obj, _ := e.do("POST", "/api/sessions", map[string]any{"cwd": e.dir, "name": "d"}, nil)
	if code != 201 && code != 200 {
		t.Fatalf("create d: %d", code)
	}
	p = pos()
	if d, ok := p[obj["id"].(string)]; !ok || d >= p[ids[2]] {
		t.Fatalf("new agent not on top: %v", p)
	}
}
