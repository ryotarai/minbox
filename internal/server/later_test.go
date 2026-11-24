package server

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// boardLater: the board's later_at of a task (or request) by id, "" when not in Later; and the
// agent's counts.
func boardLater(t *testing.T, e *env) (tasks, reqs map[string]string, agents map[string]any) {
	t.Helper()
	code, b, _ := e.do("GET", "/api/v3/board", nil, nil)
	if code != 200 {
		t.Fatalf("board: %d", code)
	}
	tasks, reqs = map[string]string{}, map[string]string{}
	for _, x := range b["tasks"].([]any) {
		m := x.(map[string]any)
		s, _ := m["later_at"].(string)
		tasks[m["id"].(string)] = s
	}
	rs, _ := b["requests"].([]any)
	for _, x := range rs {
		m := x.(map[string]any)
		s, _ := m["later_at"].(string)
		reqs[m["id"].(string)] = s
	}
	return tasks, reqs, b["agents"].(map[string]any)
}

// The person defers a task and a request to Later from the browser: the board says so and the agent's
// counts leave them out; Move back returns one; a new agent message on the task brings the rest back.
func TestLaterSetClearAndComeBack(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Pick a database")
	o := e.agentSays(sess, map[string]any{"task_id": task, "task_status": "needs_you", "body": "One thing.", "requests": []any{
		map[string]any{"kind": "question", "title": "Which database?", "choices": []any{"SQLite", "Postgres"}},
	}})
	req := o["requests"].(map[string]any)["created"].([]any)[0].(string)
	other := e.newTask(sess, "Other")
	if code, obj, _ := e.do("PATCH", "/api/agent/tasks/"+other, map[string]any{"status": "needs_you", "reason": "Look"}, bearer(sess)); code != 200 {
		t.Fatalf("needs_you: %d %v", code, obj)
	}
	time.Sleep(5 * time.Millisecond) // the deferral comes after the activity (ms clock)

	_, _, agents := boardLater(t, e)
	a := agents[sess.ID].(map[string]any)
	if a["needs_you"].(float64) != 2 || a["requests"].(float64) != 1 {
		t.Fatalf("counts before: %v", a)
	}
	// Its only blocking request in Later: the task (needs you for it) counts no more either.
	if code, obj, _ := e.do("POST", "/api/v3/later", map[string]any{"kind": "request", "id": req}, nil); code != 200 {
		t.Fatalf("later request: %d %v", code, obj)
	}
	_, _, agents = boardLater(t, e)
	if a = agents[sess.ID].(map[string]any); a["needs_you"].(float64) != 1 || a["requests"].(float64) != 0 {
		t.Fatalf("counts with the request in Later: %v", a)
	}
	if n := projectNeedsYou(t, e, sess.ProjectID); n != 1 {
		t.Fatalf("project needs_you with the request in Later: %v", n)
	}
	for _, c := range []struct{ kind, id string }{{"task", other}, {"request", req}, {"task", task}} {
		if code, obj, _ := e.do("POST", "/api/v3/later", map[string]any{"kind": c.kind, "id": c.id}, nil); code != 200 {
			t.Fatalf("later %s: %d %v", c.id, code, obj)
		}
	}
	tasks, reqs, agents := boardLater(t, e)
	if tasks[task] == "" || tasks[other] == "" || reqs[req] == "" {
		t.Fatalf("in Later: %v %v", tasks, reqs)
	}
	a = agents[sess.ID].(map[string]any)
	if a["needs_you"].(float64) != 0 || a["requests"].(float64) != 0 {
		t.Fatalf("counts in Later: %v", a)
	}
	if n := projectNeedsYou(t, e, sess.ProjectID); n != 0 {
		t.Fatalf("project needs_you in Later: %v", n)
	}

	// Bad input.
	for _, b := range []map[string]any{
		{"kind": "thread", "id": task},
		{"kind": "task", "id": "tsk_nope"},
		{"kind": "request", "id": "req_nope"},
		{"kind": "task", "id": task, "until": time.Now().Add(-time.Hour)},
	} {
		if code, _, _ := e.do("POST", "/api/v3/later", b, nil); code < 400 {
			t.Fatalf("%v: %d", b, code)
		}
	}

	// Move back.
	if code, obj, _ := e.do("DELETE", "/api/v3/later/"+other, nil, nil); code != 200 || obj["cleared"] != true {
		t.Fatalf("move back: %d %v", code, obj)
	}
	if tasks, _, _ := boardLater(t, e); tasks[other] != "" || tasks[task] == "" {
		t.Fatalf("after move back: %v", tasks)
	}

	// A new agent message on the task: it and its request come back.
	time.Sleep(5 * time.Millisecond)
	e.agentSays(sess, map[string]any{"task_id": task, "task_status": "needs_you", "body": "Still need this."})
	tasks, reqs, _ = boardLater(t, e)
	if tasks[task] != "" || reqs[req] != "" {
		t.Fatalf("after new activity: %v %v", tasks, reqs)
	}
	// The status changing brings a card back too.
	if code, _, _ := e.do("POST", "/api/v3/later", map[string]any{"kind": "task", "id": other}, nil); code != 200 {
		t.Fatal("later again")
	}
	time.Sleep(5 * time.Millisecond)
	if code, _, _ := e.do("PATCH", "/api/agent/tasks/"+other, map[string]any{"status": "blocked", "reason": "CI"}, bearer(sess)); code != 200 {
		t.Fatal("status")
	}
	if tasks, _, _ := boardLater(t, e); tasks[other] != "" {
		t.Fatalf("after status change: %v", tasks)
	}
	// Later until a time: the board carries it.
	until := time.Now().Add(time.Hour).UTC().Truncate(time.Millisecond)
	if code, obj, _ := e.do("POST", "/api/v3/later", map[string]any{"kind": "task", "id": other, "until": until}, nil); code != 200 || obj["later_until"] == nil {
		t.Fatalf("until: %d %v", code, obj)
	}
	code, b, _ := e.do("GET", "/api/v3/board", nil, nil)
	if code != 200 {
		t.Fatal("board")
	}
	for _, x := range b["tasks"].([]any) {
		if m := x.(map[string]any); m["id"] == other {
			got, _ := time.Parse(time.RFC3339Nano, m["later_until"].(string))
			if !got.Equal(until) {
				t.Fatalf("later_until = %v, want %v", m["later_until"], until)
			}
		}
	}
}

// Only the person, from a paired browser: an agent's token (or no pairing) is refused, and the agent
// API has no such route.
func TestLaterOnlyThePerson(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Mine")
	for _, hdr := range []map[string]string{
		{"Authorization": "Bearer " + sess.Token, "Cookie": ""},
		{"Authorization": "Bearer " + sess.Token, "Cookie": "minbox_device=" + sess.Token},
		{"Cookie": ""},
	} {
		if code, _, _ := e.do("POST", "/api/v3/later", map[string]any{"kind": "task", "id": task}, hdr); code != 401 {
			t.Fatalf("set with %v: %d", hdr, code)
		}
		if code, _, _ := e.do("DELETE", "/api/v3/later/"+task, nil, hdr); code != 401 {
			t.Fatalf("clear with %v: %d", hdr, code)
		}
	}
	for _, p := range []string{"/api/agent/later", "/api/agent/tasks/" + task + "/later"} {
		if code, _, _ := e.do("POST", p, map[string]any{"kind": "task", "id": task}, map[string]string{"Authorization": "Bearer " + sess.Token, "Cookie": ""}); code != 404 && code != 405 {
			t.Fatalf("%s: %d", p, code)
		}
	}
	// The handlers themselves require the device too.
	rec := httptest.NewRecorder()
	e.srv.v3SetLater(rec, httptest.NewRequest("POST", "/api/v3/later", strings.NewReader(`{"kind":"task","id":"`+task+`"}`)))
	if rec.Code != 403 {
		t.Fatalf("handler without a device: %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	r := httptest.NewRequest("DELETE", "/api/v3/later/"+task, nil)
	r.SetPathValue("id", task)
	e.srv.v3ClearLater(rec, r)
	if rec.Code != 403 {
		t.Fatalf("clear handler without a device: %d", rec.Code)
	}
	// Nothing was deferred, and the agent's task view never mentions Later.
	if tasks, _, _ := boardLater(t, e); tasks[task] != "" {
		t.Fatalf("deferred: %v", tasks)
	}
	if code, _, _ := e.do("POST", "/api/v3/later", map[string]any{"kind": "task", "id": task}, nil); code != 200 {
		t.Fatal("person later")
	}
	_, obj, _ := e.do("GET", "/api/agent/tasks", nil, bearer(sess))
	if raw, _ := json.Marshal(obj); strings.Contains(string(raw), "later") || !strings.Contains(string(raw), task) {
		t.Fatalf("agent's tasks: %s", raw)
	}
}
