package server

import (
	"context"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/question"
	"github.com/ryotarai/minbox/internal/store"
)

func boardTaskOf(t *testing.T, e *env, id any) map[string]any {
	t.Helper()
	_, board, _ := e.do("GET", "/api/v3/board", nil, nil)
	for _, x := range board["tasks"].([]any) {
		if bt := x.(map[string]any); bt["id"] == id {
			return bt
		}
	}
	t.Fatalf("task %v not on the Board", id)
	return nil
}

// askTwo: the agent asks two questions in a task; it answers the task, the message and the keys.
func askTwo(t *testing.T, e *env, sess *store.Session) (taskID any, msgID string, keys []string) {
	t.Helper()
	e.personSays(sess, "rename things")
	_, tk, _ := e.do("POST", "/api/agent/tasks", map[string]any{"title": "Naming"}, bearer(sess))
	q := e.agentSays(sess, map[string]any{"body": "Two things.\n\n:::question\nRename it in the UI?\n- [ ] Yes\n- [ ] No\n:::\n\n:::question-text\nWhat name?\n:::"})
	for _, x := range q["questions"].([]any) {
		keys = append(keys, x.(map[string]any)["key"].(string))
	}
	if bt := boardTaskOf(t, e, tk["task_id"]); bt["status"] != "working" || bt["open_questions"].(float64) != 2 {
		t.Fatalf("before: %v", bt)
	}
	return tk["task_id"], q["message_id"].(string), keys
}

// Skip (the one way to decline a question; Ignore was merged into it): an answer {skipped: true}. The
// question closes at once and the agent is told, in words that let it go on and not re-ask.
func TestV3Skip(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	tid, msgID, keys := askTwo(t, e, sess)
	e.drain(sess)
	code, obj, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "", "answers_for": msgID, "answers": []any{map[string]any{"key": keys[0], "skipped": true, "selected": []string{"Yes"}, "note": "not my call"}}}, nil)
	if code != 201 {
		t.Fatalf("skip: %d %v", code, obj)
	}
	body := obj["body"].(string)
	for _, want := range []string{"Skipped 1 question.", "### Q1. Rename it in the UI?\n" + question.SkippedText, "Note: not my call", "do not ask it again", "You have 1 other question open"} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %q in:\n%s", want, body)
		}
	}
	if strings.Contains(body, "Answer: Yes") {
		t.Errorf("a skip carries no choice:\n%s", body)
	}
	if bt := boardTaskOf(t, e, tid); bt["open_questions"].(float64) != 1 || bt["status"] != "working" {
		t.Fatalf("after skip: %v", bt)
	}
	if p := e.pending(sess); len(p) != 1 {
		t.Fatalf("pending = %v", p)
	}
}

// POST .../ignore, from an older client, is Skip now: the open questions named (none: all) go to the
// agent as skipped, in one reply; answered or already skipped ones are left as they are.
func TestV3IgnoreIsSkip(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	tid, msgID, keys := askTwo(t, e, sess)
	e.drain(sess)

	// One question by key: the other stays open; the agent is told.
	code, obj, _ := e.do("POST", "/api/v3/messages/"+msgID+"/ignore", map[string]any{"key": keys[0]}, nil)
	if code != 201 || !strings.Contains(obj["body"].(string), "Skipped 1 question.") || !strings.Contains(obj["body"].(string), question.SkippedText) {
		t.Fatalf("ignore one: %d %v", code, obj)
	}
	if bt := boardTaskOf(t, e, tid); bt["status"] != "working" || bt["open_questions"].(float64) != 1 {
		t.Fatalf("after one: %v", bt)
	}
	// The whole message: only the one still open is sent.
	code, obj, _ = e.do("POST", "/api/v3/messages/"+msgID+"/ignore", nil, nil)
	if code != 201 {
		t.Fatalf("ignore all: %d %v", code, obj)
	}
	if as := obj["answers"].([]any); len(as) != 1 || as[0].(map[string]any)["key"] != keys[1] || as[0].(map[string]any)["skipped"] != true {
		t.Fatalf("answers = %v", obj["answers"])
	}
	bt := boardTaskOf(t, e, tid)
	if bt["open_questions"].(float64) != 0 || bt["status"] != "working" {
		t.Fatalf("after all: %v", bt)
	}
	ths, _ := e.st.ListThreads(context.Background(), sess.ID)
	for _, th := range ths {
		for _, x := range th.Messages {
			if x.ID == msgID && (!x.AnswerState[keys[0]].Skipped || !x.AnswerState[keys[1]].Skipped) {
				t.Fatalf("answer state = %v", x.AnswerState)
			}
		}
	}
	if p := e.pending(sess); len(p) != 2 {
		t.Fatalf("pending = %v", p)
	}
	// Nothing left open: nothing sent.
	if code, obj, _ := e.do("POST", "/api/v3/messages/"+msgID+"/ignore", nil, nil); code != 200 || obj["sent"] != false {
		t.Fatalf("again: %d %v", code, obj)
	}
	if p := e.pending(sess); len(p) != 2 {
		t.Fatalf("pending after again = %v", p)
	}

	// An unknown key, a message without questions, a missing message.
	if code, _, _ := e.do("POST", "/api/v3/messages/"+msgID+"/ignore", map[string]any{"key": "nope"}, nil); code != 400 {
		t.Fatalf("unknown key: %d", code)
	}
	plain := e.agentSays(sess, map[string]any{"body": "Just a note."})
	if code, _, _ := e.do("POST", "/api/v3/messages/"+plain["message_id"].(string)+"/ignore", nil, nil); code != 400 {
		t.Fatalf("no questions: %d", code)
	}
	if code, _, _ := e.do("POST", "/api/v3/messages/missing/ignore", nil, nil); code != 404 {
		t.Fatalf("missing: %d", code)
	}
}

// Questions an older minbox closed as ignored (the messages.ignored column) read as skipped: closed,
// not counted open. The legacy unignore still reopens them.
func TestV3LegacyIgnoredReadsSkipped(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	tid, msgID, keys := askTwo(t, e, sess)
	if _, err := e.st.IgnoreQuestions(context.Background(), msgID, nil, true); err != nil {
		t.Fatal(err)
	}
	if bt := boardTaskOf(t, e, tid); bt["open_questions"].(float64) != 0 {
		t.Fatalf("after legacy ignore: %v", bt)
	}
	_, s, _ := e.do("GET", "/api/v3/sessions/"+sess.ID+"/stream", nil, nil)
	found := false
	for _, x := range s["messages"].([]any) {
		m := x.(map[string]any)
		if m["id"] != msgID {
			continue
		}
		found = true
		c, _ := m["closed"].(map[string]any)
		if c[keys[0]] != store.ClosedSkipped || c[keys[1]] != store.ClosedSkipped {
			t.Fatalf("closed = %v", m["closed"])
		}
		if _, ok := m["ignored"]; ok {
			t.Fatalf("ignored is not served: %v", m["ignored"])
		}
	}
	if !found {
		t.Fatal("message not in the stream")
	}
	// Ignore on them now sends nothing (they are closed).
	if code, obj, _ := e.do("POST", "/api/v3/messages/"+msgID+"/ignore", nil, nil); code != 200 || obj["sent"] != false {
		t.Fatalf("ignore closed: %d %v", code, obj)
	}
	if code, _, _ := e.do("POST", "/api/v3/messages/"+msgID+"/unignore", map[string]any{"key": keys[1]}, nil); code != 200 {
		t.Fatalf("unignore: %d", code)
	}
	if bt := boardTaskOf(t, e, tid); bt["open_questions"].(float64) != 1 {
		t.Fatalf("after unignore: %v", bt)
	}
}

// A skip closes the question's request: a task that was needs_you because of it (the agent's
// needs_you came from the ask, with no reason of its own) is back to working.
func TestV3SkipSetsDerivedNeedsYouBack(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	e.personSays(sess, "ship it")
	_, tk, _ := e.do("POST", "/api/agent/tasks", map[string]any{"title": "Ship", "status": "needs_you", "reason": "Say whether to ship"}, bearer(sess))
	q := e.agentSays(sess, map[string]any{"task_status": "needs_you", "body": ":::question\nShip now?\n- [ ] Yes\n- [ ] No\n:::"})
	if code, _, _ := e.do("POST", "/api/v3/messages/"+q["message_id"].(string)+"/ignore", nil, nil); code != 201 {
		t.Fatalf("ignore: %d", code)
	}
	bt := boardTaskOf(t, e, tk["task_id"])
	if bt["status"] != "working" || bt["open_questions"].(float64) != 0 {
		t.Fatalf("task = %v", bt)
	}
}

// NEEDS YOU is the tasks set to needs_you: an open question (however old) never puts a task or a
// question there, and the per-agent count is the agent's needs_you tasks, not its open questions.
func TestBoardNeedsYouIsTaskStatusOnly(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	e.personSays(sess, "two things")
	asked := e.newTask(sess, "Asked")
	waits := e.newTask(sess, "Waits")
	e.agentSays(sess, map[string]any{"task_id": asked, "body": ":::question\nShip now?\n- [ ] Yes\n- [ ] No\n:::"})
	// A question with no task at all.
	e.agentSays(sess, map[string]any{"body": ":::question\nAnything else?\n- [ ] Yes\n- [ ] No\n:::"})
	if code, obj, _ := e.do("PATCH", "/api/agent/tasks/"+waits, map[string]any{"status": "needs_you", "reason": "Check the gauge"}, bearer(sess)); code != 200 {
		t.Fatalf("needs_you: %d %v", code, obj)
	}
	e.agentSays(sess, map[string]any{"task_id": waits, "task_status": "needs_you", "body": "Please check the gauge."})

	_, board, _ := e.do("GET", "/api/v3/board", nil, nil)
	if _, ok := board["questions"]; ok {
		t.Fatalf("per-question entries on the Board: %v", board["questions"])
	}
	needs := []string{}
	for _, x := range board["tasks"].([]any) {
		bt := x.(map[string]any)
		if _, ok := bt["needs_you"]; ok {
			t.Fatalf("a derived needs_you on %v", bt)
		}
		if bt["status"] == "needs_you" {
			needs = append(needs, bt["id"].(string))
		}
	}
	if len(needs) != 1 || needs[0] != waits {
		t.Fatalf("needs you = %v, want [%s]", needs, waits)
	}
	if bt := boardTaskOf(t, e, asked); bt["status"] != "working" || bt["open_questions"].(float64) != 1 {
		t.Fatalf("asked = %v", bt)
	}
	a := board["agents"].(map[string]any)[sess.ID].(map[string]any)
	if a["needs_you"].(float64) != 1 {
		t.Fatalf("agent counts = %v", a)
	}
	if _, ok := a["open_questions"]; ok {
		t.Fatalf("agent counts open questions: %v", a)
	}
}
