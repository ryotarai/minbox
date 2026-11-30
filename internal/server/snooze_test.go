package server

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// listedLaterUntil: the later_until GET /api/v3/requests gives a request ("" when not snoozed, absent
// when not listed: ok false).
func listedLaterUntil(t *testing.T, e *env, sess *store.Session, id string) (string, bool) {
	t.Helper()
	_, list, _ := e.do("GET", "/api/v3/requests?session="+sess.ID+"&status=open", nil, nil)
	for _, x := range list["requests"].([]any) {
		if m := x.(map[string]any); m["id"] == id {
			s, _ := m["later_until"].(string)
			return s, true
		}
	}
	return "", false
}

// The person snoozes a request from the Actions: it leaves every count (the agent's badge, the board,
// the project) and says so in the lists, its version unchanged; the agent working on its task does not
// bring it back; it comes back when its time passes (the watch's pass), with an SSE "requests".
func TestSnoozeRequestHidesAndWakesAtItsTime(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Pick a database")
	o := e.agentSays(sess, map[string]any{"task_id": task, "task_status": "needs_you", "body": "One thing.", "requests": []any{
		map[string]any{"kind": "question", "title": "Which database?", "choices": []any{"SQLite", "Postgres"}},
	}})
	req := o["requests"].(map[string]any)["created"].([]any)[0].(string)
	_, v0 := reqVersion(t, e, req)
	time.Sleep(5 * time.Millisecond)

	until := time.Now().Add(time.Hour).UTC().Truncate(time.Millisecond)
	code, obj, _ := e.do("POST", "/api/v3/requests/"+req+"/snooze", map[string]any{"until": until}, nil)
	if code != 200 {
		t.Fatalf("snooze: %d %v", code, obj)
	}
	if r, _ := obj["request"].(map[string]any); r == nil || r["later_until"] == nil || r["later_at"] == nil {
		t.Fatalf("snooze answer: %v", obj)
	}
	if _, v := reqVersion(t, e, req); v != v0 {
		t.Fatalf("version %d after snooze, was %d", v, v0)
	}
	_, reqs, agents := boardLater(t, e)
	if reqs[req] == "" {
		t.Fatalf("board: not snoozed: %v", reqs)
	}
	if a := agents[sess.ID].(map[string]any); a["needs_you"].(float64) != 0 || a["requests"].(float64) != 0 {
		t.Fatalf("counts while snoozed: %v", a)
	}
	if n := projectNeedsYou(t, e, sess.ProjectID); n != 0 {
		t.Fatalf("project needs_you while snoozed: %v", n)
	}
	got, ok := listedLaterUntil(t, e, sess, req)
	if !ok {
		t.Fatal("snoozed request not listed (the Actions list it in Snoozed)")
	}
	if at, _ := time.Parse(time.RFC3339Nano, got); !at.Equal(until) {
		t.Fatalf("later_until = %q, want %v", got, until)
	}

	// The agent goes on working on the task: still snoozed (unlike a Later without a time).
	e.agentSays(sess, map[string]any{"task_id": task, "body": "Working on the rest meanwhile."})
	if _, reqs, _ := boardLater(t, e); reqs[req] == "" {
		t.Fatal("woken by the task's activity")
	}

	// Not before its time; at its time it comes back and counts again.
	if n := e.srv.wakeSnoozedPass(time.Now()); n != 0 {
		t.Fatalf("woke %d early", n)
	}
	events := make(chan Event, 256)
	e.srv.hub.mu.Lock()
	e.srv.hub.subs[events] = struct{}{}
	e.srv.hub.mu.Unlock()
	if n := e.srv.wakeSnoozedPass(until.Add(time.Second)); n != 1 {
		t.Fatalf("woke %d, want 1", n)
	}
	sawReq, sawTasks := false, false
	for len(events) > 0 {
		ev := <-events
		sawReq = sawReq || (ev.Type == "requests" && ev.SessionID == sess.ID)
		sawTasks = sawTasks || ev.Type == "tasks"
	}
	if !sawReq || !sawTasks {
		t.Fatalf("events on wake: requests %v tasks %v", sawReq, sawTasks)
	}
	_, reqs, agents = boardLater(t, e)
	if reqs[req] != "" {
		t.Fatalf("still snoozed after its time: %v", reqs)
	}
	if a := agents[sess.ID].(map[string]any); a["needs_you"].(float64) != 1 || a["requests"].(float64) != 1 {
		t.Fatalf("counts after wake: %v", a)
	}
	if got, _ := listedLaterUntil(t, e, sess, req); got != "" {
		t.Fatalf("listed as snoozed after wake: %q", got)
	}
	if n := e.srv.wakeSnoozedPass(until.Add(time.Hour)); n != 0 {
		t.Fatalf("woke again: %d", n)
	}
}

// Unsnooze brings it back now; snoozing again replaces the time; a restated request comes back; a
// closed one cannot be snoozed; bad input is refused; only the person may.
func TestSnoozeUnsnoozeAndRules(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Ship")
	o := e.agentSays(sess, map[string]any{"task_id": task, "body": "Two things.", "requests": []any{
		map[string]any{"kind": "question", "title": "Which region?", "choices": []any{"us", "eu"}},
		map[string]any{"kind": "question", "title": "Which name?", "choices": []any{"a", "b"}},
	}})
	ids := o["requests"].(map[string]any)["created"].([]any)
	q1, q2 := ids[0].(string), ids[1].(string)
	in := func(d time.Duration) string { return time.Now().Add(d).UTC().Format(time.RFC3339Nano) }

	for _, b := range []map[string]any{{}, {"until": in(-time.Minute)}, {"until": in(400 * 24 * time.Hour)}} {
		if code, _, _ := e.do("POST", "/api/v3/requests/"+q1+"/snooze", b, nil); code != 400 {
			t.Fatalf("%v: %d", b, code)
		}
	}
	if code, _, _ := e.do("POST", "/api/v3/requests/req_nope/snooze", map[string]any{"until": in(time.Hour)}, nil); code != 404 {
		t.Fatalf("unknown: %d", code)
	}
	if code, _, _ := e.do("POST", "/api/v3/requests/"+q1+"/snooze", map[string]any{"until": in(time.Hour)}, map[string]string{"Authorization": "Bearer " + sess.Token, "Cookie": ""}); code != 401 {
		t.Fatalf("agent token: %d", code)
	}
	rec := httptest.NewRecorder()
	hr := httptest.NewRequest("POST", "/api/v3/requests/"+q1+"/snooze", strings.NewReader(`{"until":"`+in(time.Hour)+`"}`))
	hr.SetPathValue("id", q1)
	e.srv.v3SnoozeRequest(rec, hr)
	if rec.Code != 403 {
		t.Fatalf("handler without a device: %d", rec.Code)
	}

	// Snooze both; again with a later time: the newer time stands.
	for _, id := range []string{q1, q2} {
		if code, obj, _ := e.do("POST", "/api/v3/requests/"+id+"/snooze", map[string]any{"until": in(time.Hour)}, nil); code != 200 {
			t.Fatalf("snooze %s: %d %v", id, code, obj)
		}
	}
	far := time.Now().Add(3 * time.Hour).UTC().Truncate(time.Millisecond)
	if code, _, _ := e.do("POST", "/api/v3/requests/"+q1+"/snooze", map[string]any{"until": far}, nil); code != 200 {
		t.Fatal("snooze again")
	}
	if got, _ := listedLaterUntil(t, e, sess, q1); got == "" {
		t.Fatal("not snoozed")
	} else if at, _ := time.Parse(time.RFC3339Nano, got); !at.Equal(far) {
		t.Fatalf("later_until %s, want %v", got, far)
	}

	// Unsnooze.
	if code, obj, _ := e.do("DELETE", "/api/v3/requests/"+q1+"/snooze", nil, nil); code != 200 || obj["cleared"] != true {
		t.Fatalf("unsnooze: %d %v", code, obj)
	}
	if code, obj, _ := e.do("DELETE", "/api/v3/requests/"+q1+"/snooze", nil, nil); code != 200 || obj["cleared"] != false {
		t.Fatalf("unsnooze again: %d %v", code, obj)
	}
	if got, _ := listedLaterUntil(t, e, sess, q1); got != "" {
		t.Fatalf("still snoozed: %s", got)
	}

	// The agent restates q2: something new, it comes back.
	if code, up, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{
		map[string]any{"id": q1}, map[string]any{"id": q2, "choices": []any{"a", "b", "c"}},
	}}, bearer(sess)); code != 200 {
		t.Fatalf("restate: %d %v", code, up)
	}
	if got, _ := listedLaterUntil(t, e, sess, q2); got != "" {
		t.Fatalf("restated but still snoozed: %s", got)
	}

	// Answered: no longer open, no snooze.
	if code, _ := answerVersioned(e, q1, 0, "us"); code >= 300 {
		t.Fatalf("answer: %d", code)
	}
	if code, _, _ := e.do("POST", "/api/v3/requests/"+q1+"/snooze", map[string]any{"until": in(time.Hour)}, nil); code != 409 {
		t.Fatalf("closed: %d", code)
	}
	// The agent never sees it.
	_, ag, _ := e.do("GET", "/api/agent/requests?status=all", nil, bearer(sess))
	if txt := listRequestsText(ag); strings.Contains(strings.ToLower(txt), "snooze") || strings.Contains(txt, "later_") {
		t.Fatalf("agent's list mentions it: %s", txt)
	}
}

// A snoozed auto question does not answer itself: its countdown pauses (auto_at null, the version
// unchanged, so an answer sent before still lands), and resumes with what was left when it comes back;
// "Wait for me" meanwhile keeps it stopped.
func TestSnoozePausesAutoAnswer(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Auto")
	id := autoAsk(t, e, sess, task, nil)
	r0 := getReq(t, e, id)
	if r0.AutoAt == nil {
		t.Fatal("no countdown")
	}
	if code, obj, _ := e.do("POST", "/api/v3/requests/"+id+"/snooze", map[string]any{"until": time.Now().Add(time.Hour)}, nil); code != 200 {
		t.Fatalf("snooze: %d %v", code, obj)
	}
	r := getReq(t, e, id)
	if r.AutoAt != nil || r.AutoStopped || r.Version != r0.Version || r.Status != store.RequestOpen {
		t.Fatalf("snoozed: %+v", r)
	}
	// Long past the old deadline: minbox does not answer it.
	if n := e.srv.autoAnswerPass(r0.AutoAt.Add(time.Hour)); n != 0 {
		t.Fatalf("answered while snoozed: %d", n)
	}
	// Snoozed again: the paused countdown is kept (not lost because auto_at is null now).
	if code, _, _ := e.do("POST", "/api/v3/requests/"+id+"/snooze", map[string]any{"until": time.Now().Add(2 * time.Hour)}, nil); code != 200 {
		t.Fatal("snooze again")
	}
	// It comes back: the countdown resumes with about what was left (5 minutes), not at once.
	before := time.Now()
	if n := e.srv.wakeSnoozedPass(time.Now().Add(3 * time.Hour)); n != 1 {
		t.Fatalf("woke %d", n)
	}
	r = getReq(t, e, id)
	if r.AutoAt == nil || r.AutoAt.Sub(before) < store.SnoozeAutoMin || r.AutoAt.Sub(before) > store.RequestAutoAfter+5*time.Second || r.Version != r0.Version {
		t.Fatalf("resumed: %+v (auto_at in %v)", r, r.AutoAt.Sub(before))
	}
	if n := e.srv.autoAnswerPass(time.Now()); n != 0 {
		t.Fatalf("answered at once on wake: %d", n)
	}
	if n := e.srv.autoAnswerPass(r.AutoAt.Add(time.Second)); n != 1 {
		t.Fatalf("not answered after the resumed countdown: %d", n)
	}

	// Another: snoozed, then "Wait for me", then back: stays stopped.
	id2 := autoAsk(t, e, sess, task, map[string]any{"title": "Second?"})
	if code, _, _ := e.do("POST", "/api/v3/requests/"+id2+"/snooze", map[string]any{"until": time.Now().Add(time.Hour)}, nil); code != 200 {
		t.Fatal("snooze 2")
	}
	if code, obj, _ := e.do("POST", "/api/v3/requests/"+id2+"/wait", map[string]any{}, nil); code != 200 {
		t.Fatalf("wait: %d %v", code, obj)
	}
	if code, _, _ := e.do("DELETE", "/api/v3/requests/"+id2+"/snooze", nil, nil); code != 200 {
		t.Fatal("unsnooze 2")
	}
	if r := getReq(t, e, id2); r.AutoAt != nil || !r.AutoStopped {
		t.Fatalf("after wait + unsnooze: %+v", r)
	}

	// A third: the person's answer in flight (the version they saw) lands although they snoozed meanwhile.
	id3 := autoAsk(t, e, sess, task, map[string]any{"title": "Third?"})
	v := getReq(t, e, id3).Version
	if code, _, _ := e.do("POST", "/api/v3/requests/"+id3+"/snooze", map[string]any{"until": time.Now().Add(time.Hour)}, nil); code != 200 {
		t.Fatal("snooze 3")
	}
	if code, obj := answerVersioned(e, id3, v, "Cache"); code >= 300 {
		t.Fatalf("answer in flight: %d %v", code, obj)
	}
	// Answered: its snooze is dropped quietly (nothing comes back).
	if n := e.srv.wakeSnoozedPass(time.Now().Add(2 * time.Hour)); n != 0 {
		t.Fatalf("an answered request came back: %d", n)
	}
}
