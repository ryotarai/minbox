package server

import (
	"context"
	"sync"
	"testing"

	"github.com/ryotarai/minbox/internal/store"
)

func reqVersion(t *testing.T, e *env, id string) (string, int) {
	t.Helper()
	r, err := e.st.GetRequest(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return r.Status, r.Version
}

func openIDs(t *testing.T, e *env, sess *store.Session) map[string]bool {
	t.Helper()
	_, list, _ := e.do("GET", "/api/v3/requests?session="+sess.ID+"&status=open", nil, nil)
	out := map[string]bool{}
	for _, r := range list["requests"].([]any) {
		out[r.(map[string]any)["id"].(string)] = true
	}
	return out
}

func answerVersioned(e *env, id string, version int, selected ...string) (int, map[string]any) {
	a := map[string]any{"id": id, "selected": selected}
	if version != 0 {
		a["version"] = version
	}
	code, o, _ := e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{a}}, nil)
	return code, o
}

func wantConflict(t *testing.T, code int, o map[string]any, id, status string, version int) {
	t.Helper()
	if code != 409 || o["code"] != "request_conflict" || o["request_id"] != id || o["status"] != status || o["version"] != float64(version) {
		t.Fatalf("want 409 %s v%d, got %d %v", status, version, code, o)
	}
}

// A request's version starts at 1, is in the API's JSON, and goes up on every change: content the
// agent restated, answered (by the person, or skipped), withdrawn.
func TestRequestVersionBumps(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Versions")
	o := e.agentSays(sess, map[string]any{"task_id": task, "body": "Ask.", "requests": []any{
		map[string]any{"title": "A or B?", "body": "Context.", "choices": []any{"A", "B"}},
		map[string]any{"kind": "action", "title": "Rotate the key"},
		map[string]any{"style": "text", "title": "Name?"},
	}})
	created := o["requests"].(map[string]any)["created"].([]any)
	q, act, name := created[0].(string), created[1].(string), created[2].(string)
	_, list, _ := e.do("GET", "/api/v3/requests?session="+sess.ID, nil, nil)
	for _, r := range list["requests"].([]any) {
		if r.(map[string]any)["version"] != float64(1) {
			t.Fatalf("new request: %v", r)
		}
	}

	// Kept as it is (the same content echoed): no change.
	code, up, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{
		map[string]any{"id": q, "title": "A or B?"}, map[string]any{"id": act}, map[string]any{"id": name},
	}}, bearer(sess))
	if code != 200 {
		t.Fatalf("keep: %d %v", code, up)
	}
	if _, v := reqVersion(t, e, q); v != 1 {
		t.Fatalf("echo bumped: %d", v)
	}
	// Restated: new choices and blocking, in place (same id, open, version 2); the message's question
	// follows, so the new choice can be answered.
	code, up, _ = e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{
		map[string]any{"id": q, "choices": []any{"A", "B", "C"}, "blocking": false}, map[string]any{"id": act}, map[string]any{"id": name},
	}}, bearer(sess))
	if code != 200 {
		t.Fatalf("restate: %d %v", code, up)
	}
	if u := up["requests"].(map[string]any)["updated"].([]any); len(u) != 1 || u[0] != q {
		t.Fatalf("updated: %v", up["requests"])
	}
	r, _ := e.st.GetRequest(context.Background(), q)
	if r.Version != 2 || r.Status != store.RequestOpen || len(r.Choices) != 3 || r.Blocking || r.Title != "A or B?" || r.Body != "Context." {
		t.Fatalf("restated: %+v", r)
	}
	msg, _ := e.st.GetMessage(context.Background(), r.MessageID)
	for _, mq := range msg.Questions {
		if mq.Key == r.Key && len(mq.Choices) != 3 {
			t.Fatalf("message question: %+v", mq)
		}
	}
	// Its kind does not change.
	if code, o, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{map[string]any{"id": act, "kind": "question", "title": "x", "choices": []any{"a", "b"}}}}, bearer(sess)); code != 400 {
		t.Fatalf("kind change: %d %v", code, o)
	}

	// Answered (versioned): +1 again.
	if code, o := answerVersioned(e, q, 2, "C"); code != 201 {
		t.Fatalf("answer: %d %v", code, o)
	}
	if st, v := reqVersion(t, e, q); st != store.RequestAnswered || v < 3 {
		t.Fatalf("answered: %s %d", st, v)
	}
	// Skipped: +1.
	if code, o, _ := e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{map[string]any{"id": name, "skipped": true, "version": 1}}}, nil); code != 201 {
		t.Fatalf("skip: %d %v", code, o)
	}
	if st, v := reqVersion(t, e, name); st != store.RequestSkipped || v < 2 {
		t.Fatalf("skipped: %s %d", st, v)
	}
	// Withdrawn: +1.
	if code, o, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{}}, bearer(sess)); code != 200 {
		t.Fatalf("withdraw: %d %v", code, o)
	}
	if st, v := reqVersion(t, e, act); st != store.RequestWithdrawn || v != 2 {
		t.Fatalf("withdrawn: %s %d", st, v)
	}
	// Expired (the task set done): +1.
	o = e.agentSays(sess, map[string]any{"task_id": task, "body": "One more.", "requests": []any{map[string]any{"kind": "approval", "title": "Ship?"}}})
	ship := o["requests"].(map[string]any)["created"].([]any)[0].(string)
	if code, o, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"status": "done"}, bearer(sess)); code != 200 {
		t.Fatalf("done: %d %v", code, o)
	}
	if st, v := reqVersion(t, e, ship); st != store.RequestExpired || v != 2 {
		t.Fatalf("expired: %s %d", st, v)
	}
}

// A request answered elsewhere (the chat's reply with answers_for) leaves the open list, and an
// answer that names its version is refused with its state, as is one to a request the agent withdrew
// or restated since.
func TestRequestVersionedAnswerConflicts(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Conflicts")
	o := e.agentSays(sess, map[string]any{"task_id": task, "body": "Ask.", "requests": []any{
		map[string]any{"title": "A or B?", "choices": []any{"A", "B"}},
		map[string]any{"title": "C or D?", "choices": []any{"C", "D"}},
		map[string]any{"title": "E or F?", "choices": []any{"E", "F"}},
	}})
	created := o["requests"].(map[string]any)["created"].([]any)
	ab, cd, ef := created[0].(string), created[1].(string), created[2].(string)
	r, _ := e.st.GetRequest(context.Background(), ab)

	// Answered in the chat (reply with answers_for): gone from the open list; a versioned answer: 409.
	code, rep, _ := e.do("POST", "/api/threads/"+r.ThreadID+"/reply", map[string]any{"answers_for": r.MessageID, "answers": []any{map[string]any{"key": r.Key, "selected": []any{"A"}}}}, nil)
	if code != 201 {
		t.Fatalf("reply: %d %v", code, rep)
	}
	if open := openIDs(t, e, sess); open[ab] || !open[cd] {
		t.Fatalf("open after the chat answer: %v", open)
	}
	_, v := reqVersion(t, e, ab)
	code, out := answerVersioned(e, ab, 1, "B")
	wantConflict(t, code, out, ab, store.RequestAnswered, v)
	// Without a version, as before: 409 too (it is not open), with the same body.
	code, out = answerVersioned(e, ab, 0, "B")
	wantConflict(t, code, out, ab, store.RequestAnswered, v)

	// Restated by the agent: the version the person saw (1) is stale.
	if code, up, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{
		map[string]any{"id": cd, "title": "C or D, now with numbers?"}, map[string]any{"id": ef},
	}}, bearer(sess)); code != 200 {
		t.Fatalf("restate: %d %v", code, up)
	}
	code, out = answerVersioned(e, cd, 1, "C")
	wantConflict(t, code, out, cd, store.RequestOpen, 2)
	// Several answers in one call: all or none (the good one stays open).
	code, out, _ = e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{
		map[string]any{"id": ef, "selected": []any{"E"}, "version": 1},
		map[string]any{"id": cd, "selected": []any{"C"}, "version": 1},
	}}, nil)
	wantConflict(t, code, out, cd, store.RequestOpen, 2)
	if st, v := reqVersion(t, e, ef); st != store.RequestOpen || v != 1 {
		t.Fatalf("all or none: %s %d", st, v)
	}
	// At its version it goes.
	if code, out = answerVersioned(e, cd, 2, "C"); code != 201 {
		t.Fatalf("current version: %d %v", code, out)
	}

	// Withdrawn by the agent (left out of its set): 409 withdrawn.
	if code, up, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{}}, bearer(sess)); code != 200 {
		t.Fatalf("withdraw: %d %v", code, up)
	}
	code, out = answerVersioned(e, ef, 1, "E")
	wantConflict(t, code, out, ef, store.RequestWithdrawn, 2)
	if open := openIDs(t, e, sess); len(open) != 0 {
		t.Fatalf("open at the end: %v", open)
	}
}

// Two answers to one request at once: exactly one goes to the agent.
func TestRequestConcurrentAnswersOneWins(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Race")
	for round := 0; round < 5; round++ {
		o := e.agentSays(sess, map[string]any{"task_id": task, "body": "Ask.", "requests": []any{map[string]any{"title": "A or B?", "choices": []any{"A", "B"}}}})
		id := o["requests"].(map[string]any)["created"].([]any)[0].(string)
		const n = 6
		codes := make([]int, n)
		var wg sync.WaitGroup
		for i := 0; i < n; i++ {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				version := 1
				if i%2 == 1 {
					version = 0 // unversioned answers race too
				}
				codes[i], _ = answerVersioned(e, id, version, "A")
			}(i)
		}
		wg.Wait()
		ok := 0
		for _, c := range codes {
			switch c {
			case 201:
				ok++
			case 409:
			default:
				t.Fatalf("round %d: codes %v", round, codes)
			}
		}
		if ok != 1 {
			t.Fatalf("round %d: %d answers won: %v", round, ok, codes)
		}
		r, _ := e.st.GetRequest(context.Background(), id)
		if r.Status != store.RequestAnswered || r.AnswerMsgID == "" {
			t.Fatalf("round %d: %+v", round, r)
		}
		// One answer message for the request in the agent's stream.
		th, _ := e.st.GetThread(context.Background(), r.ThreadID)
		count := 0
		for _, m := range th.Messages {
			if m.AnswersFor == r.MessageID {
				count++
			}
		}
		if count != 1 {
			t.Fatalf("round %d: %d answer messages", round, count)
		}
	}
}

// A command's Allow or Deny may name its request's version: a stale one, or a request no longer
// open, refuses the call before anything is decided.
func TestRequestVersionedCommandDecision(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	msg, ids := sendCommands(t, e, sess, map[string]any{"command": "echo one"}, map[string]any{"command": "echo two"})
	rs, _ := e.st.ListRequests(context.Background(), store.RequestQuery{MessageIDs: []string{msg}})
	if len(rs) != 2 || rs[0].Version != 1 {
		t.Fatalf("requests: %+v", rs)
	}
	// Withdrawn under the person: deny names version 1, but it is withdrawn now.
	if _, err := e.st.CloseRequests(context.Background(), []string{rs[1].ID}, store.RequestWithdrawn); err != nil {
		t.Fatal(err)
	}
	code, o, _ := e.do("POST", "/api/v3/messages/"+msg+"/commands", map[string]any{"deny": []string{ids[0], ids[1]}, "versions": map[string]any{ids[0]: 1, ids[1]: 1}}, nil)
	wantConflict(t, code, o, rs[1].ID, store.RequestWithdrawn, 2)
	if st, v := reqVersion(t, e, rs[0].ID); st != store.RequestOpen || v != 1 {
		t.Fatalf("all or none: %s %d", st, v)
	}
	// A wrong version: 409 open.
	code, o, _ = e.do("POST", "/api/v3/messages/"+msg+"/commands", map[string]any{"deny": []string{ids[0]}, "versions": map[string]any{ids[0]: 7}}, nil)
	wantConflict(t, code, o, rs[0].ID, store.RequestOpen, 1)
	// The right one: decided, +1.
	if code, o, _ = e.do("POST", "/api/v3/messages/"+msg+"/commands", map[string]any{"deny": []string{ids[0]}, "versions": map[string]any{ids[0]: 1}}, nil); code != 200 {
		t.Fatalf("deny: %d %v", code, o)
	}
	if st, v := reqVersion(t, e, rs[0].ID); st != store.RequestAnswered || v != 2 {
		t.Fatalf("denied: %s %d", st, v)
	}
	// Without versions, as before: a second decision changes nothing (200).
	if code, o, _ = e.do("POST", "/api/v3/messages/"+msg+"/commands", map[string]any{"deny": []string{ids[0]}}, nil); code != 200 {
		t.Fatalf("again: %d %v", code, o)
	}
}

// Every change of a request is told to the browsers as an SSE "requests" event, with its session,
// task and project.
func TestRequestEventsPublished(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Events")
	events := make(chan Event, 256)
	e.srv.hub.mu.Lock()
	e.srv.hub.subs[events] = struct{}{}
	e.srv.hub.mu.Unlock()
	drain := func() []Event {
		var out []Event
		for {
			select {
			case ev := <-events:
				if ev.Type == "requests" {
					out = append(out, ev)
				}
			default:
				return out
			}
		}
	}
	want := func(what string) {
		t.Helper()
		evs := drain()
		if len(evs) == 0 {
			t.Fatalf("%s: no requests event", what)
		}
		for _, ev := range evs {
			if ev.SessionID == sess.ID && ev.TaskID == task && ev.ProjectID == sess.ProjectID {
				return
			}
		}
		t.Fatalf("%s: %+v", what, evs)
	}
	o := e.agentSays(sess, map[string]any{"task_id": task, "body": "Ask.", "requests": []any{
		map[string]any{"title": "A or B?", "choices": []any{"A", "B"}},
		map[string]any{"title": "C or D?", "choices": []any{"C", "D"}},
	}})
	want("create")
	created := o["requests"].(map[string]any)["created"].([]any)
	ab, cd := created[0].(string), created[1].(string)
	e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{map[string]any{"id": ab, "title": "A or B, again?"}, map[string]any{"id": cd}}}, bearer(sess))
	want("update")
	answerVersioned(e, ab, 0, "A")
	want("answer")
	e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{}}, bearer(sess))
	want("withdraw")
	e.agentSays(sess, map[string]any{"task_id": task, "body": "Again.", "requests": []any{map[string]any{"kind": "action", "title": "Do it"}}})
	drain()
	e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"status": "done"}, bearer(sess))
	want("expire")
	if _, err := e.st.GetRequest(context.Background(), cd); err != nil {
		t.Fatal(err)
	}
}
