package server

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// autoAsk has the agent ask one auto question (recommended "Cache") and answers its id.
func autoAsk(t *testing.T, e *env, sess *store.Session, task string, extra map[string]any) string {
	t.Helper()
	q := map[string]any{"title": "Cache the index?", "body": "Context.", "choices": []any{"Cache", "No cache"}, "recommended": "Cache",
		"recommended_reason": "Builds are 3x faster; easy to turn off.", "auto": true}
	for k, v := range extra {
		q[k] = v
	}
	o := e.agentSays(sess, map[string]any{"task_id": task, "body": "Ask.", "requests": []any{q}})
	return o["requests"].(map[string]any)["created"].([]any)[0].(string)
}

func getReq(t *testing.T, e *env, id string) *store.Request {
	t.Helper()
	r, err := e.st.GetRequest(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// answerMessages are the person's messages answering a request's message.
func answerMessages(t *testing.T, e *env, r *store.Request) []store.Message {
	t.Helper()
	th, err := e.st.GetThread(context.Background(), r.ThreadID)
	if err != nil {
		t.Fatal(err)
	}
	var out []store.Message
	for _, m := range th.Messages {
		if m.AnswersFor == r.MessageID {
			out = append(out, m)
		}
	}
	return out
}

// An auto question is answered by minbox with its recommended choice once its countdown (5 minutes
// from when it was made) runs out: not before, exactly once with several watches racing, the agent
// told it was minbox, the request marked auto_answered and its version bumped, an SSE "requests" sent.
func TestAutoAnswerFiresAfterCountdownOnce(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Auto")
	before := time.Now()
	id := autoAsk(t, e, sess, task, nil)
	r := getReq(t, e, id)
	if !r.Auto || r.AutoStopped || r.AutoAt == nil || r.RecommendedReason != "Builds are 3x faster; easy to turn off." {
		t.Fatalf("made: %+v", r)
	}
	if d := r.AutoAt.Sub(before); d < store.RequestAutoAfter-time.Second || d > store.RequestAutoAfter+5*time.Second {
		t.Fatalf("auto_at %v is %v after the ask", r.AutoAt, d)
	}
	// In the API's JSON.
	_, list, _ := e.do("GET", "/api/v3/requests?session="+sess.ID, nil, nil)
	j := list["requests"].([]any)[0].(map[string]any)
	if j["auto"] != true || j["auto_at"] == nil || j["auto_stopped"] != false || j["recommended_reason"] == nil {
		t.Fatalf("json: %v", j)
	}

	// Not before the deadline.
	if n := e.srv.autoAnswerPass(r.AutoAt.Add(-time.Second)); n != 0 {
		t.Fatalf("answered %d before the deadline", n)
	}
	if st, _ := reqVersion(t, e, id); st != store.RequestOpen {
		t.Fatalf("before: %s", st)
	}

	events := make(chan Event, 256)
	e.srv.hub.mu.Lock()
	e.srv.hub.subs[events] = struct{}{}
	e.srv.hub.mu.Unlock()

	// Several watches (instances) at once: exactly one answer.
	due := r.AutoAt.Add(time.Second)
	const n = 6
	counts := make([]int, n)
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			counts[i] = e.srv.autoAnswerPass(due)
		}(i)
	}
	wg.Wait()
	total := 0
	for _, c := range counts {
		total += c
	}
	if total != 1 {
		t.Fatalf("answers: %v", counts)
	}
	got := getReq(t, e, id)
	if got.Status != store.RequestAnswered || !got.AutoAnswered || got.Answer == nil || len(got.Answer.Selected) != 1 || got.Answer.Selected[0] != "Cache" ||
		got.AnswerMsgID == "" || got.Version <= r.Version {
		t.Fatalf("answered: %+v", got)
	}
	msgs := answerMessages(t, e, got)
	if len(msgs) != 1 {
		t.Fatalf("%d answer messages", len(msgs))
	}
	if b := msgs[0].Body; !strings.Contains(b, "minbox answered for the person") || !strings.Contains(b, "within 5 minutes") || !strings.Contains(b, "Answer: Cache (your recommendation)") {
		t.Fatalf("body: %s", b)
	}
	sawEvent := false
	for len(events) > 0 {
		ev := <-events
		sawEvent = sawEvent || (ev.Type == "requests" && ev.SessionID == sess.ID && ev.TaskID == task)
	}
	if !sawEvent {
		t.Fatal("no requests event")
	}
	// Gone from the open list; later passes do nothing.
	if open := openIDs(t, e, sess); open[id] {
		t.Fatalf("still open: %v", open)
	}
	if n := e.srv.autoAnswerPass(due.Add(time.Hour)); n != 0 {
		t.Fatalf("answered again: %d", n)
	}
	// The agent's list says minbox answered it.
	_, ag, _ := e.do("GET", "/api/agent/requests?status=all", nil, bearer(sess))
	if txt := listRequestsText(ag); !strings.Contains(txt, "minbox answered it with your recommendation") {
		t.Fatalf("list text: %s", txt)
	}
	// The task no longer waits on the person.
	if tk, _ := e.st.GetTask(context.Background(), task); tk.Status == store.TaskNeedsYou {
		t.Fatalf("task still needs_you")
	}
}

// Without auto, a question is never answered by minbox; auto is refused where minbox cannot do it.
func TestAutoAnswerOnlyWhenMarked(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Plain")
	id := autoAsk(t, e, sess, task, map[string]any{"auto": false})
	if r := getReq(t, e, id); r.Auto || r.AutoAt != nil {
		t.Fatalf("plain: %+v", r)
	}
	if n := e.srv.autoAnswerPass(time.Now().Add(time.Hour)); n != 0 {
		t.Fatalf("answered a plain question: %d", n)
	}
	refused := func(what string, q map[string]any) {
		t.Helper()
		q["auto"] = true
		code, o, _ := e.do("POST", "/api/agent/messages", map[string]any{"task_id": task, "task_status": "working", "body": "Ask.", "requests": []any{q}}, bearer(sess))
		if code != 400 || !strings.Contains(o["error"].(string), "auto needs") {
			t.Fatalf("%s: %d %v", what, code, o)
		}
	}
	refused("no recommendation", map[string]any{"title": "A or B?", "choices": []any{"A", "B"}})
	refused("two recommendations", map[string]any{"title": "A or B?", "choices": []any{map[string]any{"label": "A", "recommended": true}, map[string]any{"label": "B", "recommended": true}}})
	refused("multi", map[string]any{"title": "Which?", "style": "multi", "choices": []any{"A", "B"}, "recommended": "A"})
	refused("text", map[string]any{"title": "Name?", "style": "text", "recommended": "x"})
	refused("action", map[string]any{"kind": "action", "title": "Rotate the key"})
	refused("approval", map[string]any{"kind": "approval", "title": "Ship?"})
	refused("command", map[string]any{"kind": "command", "command": "echo hi"})
	// A recommendation that names no choice is not a recommended choice.
	refused("suggested answer", map[string]any{"title": "A or B?", "choices": []any{"A", "B"}, "recommended": "Something else"})
}

// "Wait for me" stops the countdown for good (persisted, version + 1, SSE); a stale version is 409.
func TestAutoAnswerWaitForMe(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Wait")
	id := autoAsk(t, e, sess, task, nil)
	r := getReq(t, e, id)

	// A stale version: 409, nothing changes.
	code, o, _ := e.do("POST", "/api/v3/requests/"+id+"/wait", map[string]any{"version": r.Version + 3}, nil)
	wantConflict(t, code, o, id, store.RequestOpen, r.Version)
	if cur := getReq(t, e, id); cur.AutoStopped || cur.AutoAt == nil || cur.Version != r.Version {
		t.Fatalf("after 409: %+v", cur)
	}

	events := make(chan Event, 64)
	e.srv.hub.mu.Lock()
	e.srv.hub.subs[events] = struct{}{}
	e.srv.hub.mu.Unlock()
	code, o, _ = e.do("POST", "/api/v3/requests/"+id+"/wait", map[string]any{"version": r.Version}, nil)
	if code != 200 {
		t.Fatalf("wait: %d %v", code, o)
	}
	jr := o["request"].(map[string]any)
	if jr["auto_stopped"] != true || jr["auto_at"] != nil || jr["version"] != float64(r.Version+1) {
		t.Fatalf("wait result: %v", jr)
	}
	saw := false
	for len(events) > 0 {
		ev := <-events
		saw = saw || ev.Type == "requests" && ev.TaskID == task
	}
	if !saw {
		t.Fatal("no requests event")
	}
	if n := e.srv.autoAnswerPass(time.Now().Add(time.Hour)); n != 0 {
		t.Fatalf("answered after wait: %d", n)
	}
	// Restated by the agent: still stopped (the person asked to wait).
	if code, up, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{map[string]any{"id": id, "title": "Cache the index, v2?"}}}, bearer(sess)); code != 200 {
		t.Fatalf("restate: %d %v", code, up)
	}
	if cur := getReq(t, e, id); !cur.AutoStopped || cur.AutoAt != nil || !cur.Auto {
		t.Fatalf("restated after wait: %+v", cur)
	}
	if n := e.srv.autoAnswerPass(time.Now().Add(time.Hour)); n != 0 {
		t.Fatalf("answered after restate: %d", n)
	}
	// The person still answers it as any other.
	if code, o := answerVersioned(e, id, 0, "No cache"); code != 201 {
		t.Fatalf("answer: %d %v", code, o)
	}
	if cur := getReq(t, e, id); cur.AutoAnswered || cur.Answer.Selected[0] != "No cache" {
		t.Fatalf("answered: %+v", cur)
	}
	// Wait on a closed request: 409; on a request that is not auto: 400; unknown: 404.
	code, o, _ = e.do("POST", "/api/v3/requests/"+id+"/wait", nil, nil)
	if code != 409 {
		t.Fatalf("wait on answered: %d %v", code, o)
	}
	plain := autoAsk(t, e, sess, task, map[string]any{"auto": false})
	if code, o, _ = e.do("POST", "/api/v3/requests/"+plain+"/wait", nil, nil); code != 400 {
		t.Fatalf("wait on plain: %d %v", code, o)
	}
	if code, o, _ = e.do("POST", "/api/v3/requests/req_nope/wait", nil, nil); code != 404 {
		t.Fatalf("wait on unknown: %d %v", code, o)
	}
}

// Answered by the person, or withdrawn by the agent, before the deadline: minbox answers nothing.
func TestAutoAnswerNotAfterAnswerOrWithdraw(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Elsewhere")
	a := autoAsk(t, e, sess, task, nil)
	if code, o := answerVersioned(e, a, 1, "No cache"); code != 201 {
		t.Fatalf("answer: %d %v", code, o)
	}
	if n := e.srv.autoAnswerPass(time.Now().Add(time.Hour)); n != 0 {
		t.Fatalf("answered an answered request: %d", n)
	}
	if r := getReq(t, e, a); r.AutoAnswered || r.Answer.Selected[0] != "No cache" || len(answerMessages(t, e, r)) != 1 {
		t.Fatalf("answered: %+v", r)
	}

	b := autoAsk(t, e, sess, task, nil)
	if code, o, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{}}, bearer(sess)); code != 200 {
		t.Fatalf("withdraw: %d %v", code, o)
	}
	if n := e.srv.autoAnswerPass(time.Now().Add(time.Hour)); n != 0 {
		t.Fatalf("answered a withdrawn request: %d", n)
	}
	if r := getReq(t, e, b); r.Status != store.RequestWithdrawn || len(answerMessages(t, e, r)) != 0 {
		t.Fatalf("withdrawn: %+v", r)
	}
}

// Restated in place: the countdown starts over from the restatement, and a watch that read the
// request before it (older version) answers nothing.
func TestAutoAnswerRestatedResetsDeadline(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Restate")
	id := autoAsk(t, e, sess, task, nil)
	old := getReq(t, e, id)
	time.Sleep(20 * time.Millisecond)
	if code, up, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{map[string]any{"id": id, "body": "New context."}}}, bearer(sess)); code != 200 {
		t.Fatalf("restate: %d %v", code, up)
	}
	cur := getReq(t, e, id)
	if cur.AutoAt == nil || !cur.AutoAt.After(*old.AutoAt) || cur.Version != old.Version+1 {
		t.Fatalf("restated: old %v v%d, now %v v%d", old.AutoAt, old.Version, cur.AutoAt, cur.Version)
	}
	// The old deadline passed, the new one not: nothing.
	if n := e.srv.autoAnswerPass(cur.AutoAt.Add(-time.Millisecond)); n != 0 {
		t.Fatalf("answered before the new deadline: %d", n)
	}
	// A claim at the version read before the restatement is refused (a racing watch's stale read).
	_, conflict, err := e.st.ClaimRequests(context.Background(), []store.RequestClaim{{ID: id, Version: old.Version, Auto: true}})
	if err != nil || conflict == nil || conflict.Version != cur.Version {
		t.Fatalf("stale claim: %v %+v", err, conflict)
	}
	// Dropping auto in a restatement clears the countdown; an edit that leaves no recommended choice
	// while auto stays is refused.
	if code, o, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{map[string]any{"id": id, "choices": []any{"Cache", "No cache"}}}}, bearer(sess)); code != 400 {
		t.Fatalf("auto without a recommendation: %d %v", code, o)
	}
	if code, up, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{map[string]any{"id": id, "auto": false}}}, bearer(sess)); code != 200 {
		t.Fatalf("drop auto: %d %v", code, up)
	}
	if r := getReq(t, e, id); r.Auto || r.AutoAt != nil {
		t.Fatalf("auto dropped: %+v", r)
	}
	// Made auto by a restatement: the countdown starts then.
	if code, up, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{map[string]any{"id": id, "auto": true}}}, bearer(sess)); code != 200 {
		t.Fatalf("auto again: %d %v", code, up)
	}
	r := getReq(t, e, id)
	if !r.Auto || r.AutoAt == nil {
		t.Fatalf("auto again: %+v", r)
	}
	if n := e.srv.autoAnswerPass(r.AutoAt.Add(time.Second)); n != 1 {
		t.Fatalf("answered: %d", n)
	}
	if r := getReq(t, e, id); r.Status != store.RequestAnswered || !r.AutoAnswered {
		t.Fatalf("auto answered: %+v", r)
	}
}
