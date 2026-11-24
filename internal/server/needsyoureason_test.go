package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// needs_you says what the person is needed for: create_task, update_task and send_message refuse it
// without a reason (or, for send_message, an ask in the message), over the HTTP API and the tool
// protocol alike, and change nothing.
func TestNeedsYouRequiresAReason(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	ctx := context.Background()
	refused := func(what string, code int, obj map[string]any) {
		t.Helper()
		if code != 400 || !strings.Contains(obj["error"].(string), "needs_you needs a reason") {
			t.Fatalf("%s: %d %v", what, code, obj)
		}
	}
	tool := func(name string, args map[string]any) map[string]any {
		t.Helper()
		code, o, _ := e.do("POST", "/api/agent/tool", map[string]any{"tool": name, "args": args}, bearer(sess))
		if code != 200 {
			t.Fatalf("tool %s: %d %v", name, code, o)
		}
		return o
	}
	toolRefused := func(what string, o map[string]any) {
		t.Helper()
		if o["ok"] != false || !strings.Contains(o["error"].(string), "needs_you needs a reason") {
			t.Fatalf("%s: %v", what, o)
		}
	}

	// create_task
	code, obj, _ := e.do("POST", "/api/agent/tasks", map[string]any{"title": "Pick a db", "status": "needs_you"}, bearer(sess))
	refused("create_task", code, obj)
	code, obj, _ = e.do("POST", "/api/agent/tasks", map[string]any{"title": "Pick a db", "status": "needs_you", "reason": "  "}, bearer(sess))
	refused("create_task blank reason", code, obj)
	toolRefused("create_task tool", tool("create_task", map[string]any{"title": "Pick a db", "status": "needs_you"}))
	if ts, _ := e.st.ListTasks(ctx, store.TaskQuery{ProjectID: sess.ProjectID}); len(ts) != 0 {
		t.Fatalf("a refused create_task made a task: %v", ts)
	}
	code, obj, _ = e.do("POST", "/api/agent/tasks", map[string]any{"title": "Pick a db", "status": "needs_you", "reason": "Pick the cache database"}, bearer(sess))
	if code != 200 {
		t.Fatalf("create_task with a reason: %d %v", code, obj)
	}
	created := obj["task_id"].(string)
	if got, _ := e.st.GetTask(ctx, created); got.Status != store.TaskNeedsYou || got.Reason != "Pick the cache database" || got.StatusAt == nil {
		t.Fatalf("created: %+v", got)
	}

	// update_task
	id := e.newTask(sess, "Ship it")
	code, obj, _ = e.do("PATCH", "/api/agent/tasks/"+id, map[string]any{"status": "needs_you"}, bearer(sess))
	refused("update_task", code, obj)
	toolRefused("update_task tool", tool("update_task", map[string]any{"task_id": id, "status": "needs_you"}))
	if got, _ := e.st.GetTask(ctx, id); got.Status != store.TaskWorking {
		t.Fatalf("a refused update_task changed the status: %s", got.Status)
	}
	if o := tool("update_task", map[string]any{"task_id": id, "status": "needs_you", "reason": "Say whether to ship"}); o["ok"] != true {
		t.Fatalf("update_task tool with a reason: %v", o)
	}
	if got, _ := e.st.GetTask(ctx, id); got.Status != store.TaskNeedsYou || got.Reason != "Say whether to ship" {
		t.Fatalf("updated: %+v", got)
	}
	// Already needs_you: other changes (and the same status) need no new reason; the reason stays.
	if code, obj, _ := e.do("PATCH", "/api/agent/tasks/"+id, map[string]any{"status": "needs_you", "summary": "Waiting"}, bearer(sess)); code != 200 {
		t.Fatalf("same status: %d %v", code, obj)
	}
	if got, _ := e.st.GetTask(ctx, id); got.Reason != "Say whether to ship" {
		t.Fatalf("reason after a same-status update: %q", got.Reason)
	}
	// Leaving needs_you clears the reason.
	if code, _, _ := e.do("PATCH", "/api/agent/tasks/"+id, map[string]any{"status": "working"}, bearer(sess)); code != 200 {
		t.Fatal(code)
	}
	if got, _ := e.st.GetTask(ctx, id); got.Reason != "" {
		t.Fatalf("reason after working: %q", got.Reason)
	}

	// send_message
	other := e.newTask(sess, "Gauge")
	before, _ := e.st.TaskMessageIDs(ctx, other)
	code, obj, _ = e.do("POST", "/api/agent/messages", map[string]any{"task_id": other, "task_status": "needs_you", "body": "Please have a look."}, bearer(sess))
	refused("send_message", code, obj)
	o := e.do2tool(sess, map[string]any{"task_id": other, "task_status": "needs_you", "body": "Please have a look."})
	toolRefused("send_message tool", o)
	if after, _ := e.st.TaskMessageIDs(ctx, other); len(after) != len(before) {
		t.Fatalf("a refused send_message was stored: %v", after)
	}
	// A question in the message is the reason.
	e.agentSays(sess, map[string]any{"task_id": other, "task_status": "needs_you", "body": "The gauge.\n\n:::question\nWhich gauge should show first?\nStopped: the dashboard layout\n- [ ] Speed\n- [ ] Fuel\n:::"})
	if got, _ := e.st.GetTask(ctx, other); got.Status != store.TaskNeedsYou || got.Reason != "Which gauge should show first?" {
		t.Fatalf("question reason: %+v", got)
	}
	// Now needs_you with a reason: a follow-up without an ask is accepted, and the reason stays.
	e.agentSays(sess, map[string]any{"task_id": other, "task_status": "needs_you", "body": "Still waiting on that."})
	if got, _ := e.st.GetTask(ctx, other); got.Reason != "Which gauge should show first?" {
		t.Fatalf("follow-up reason: %q", got.Reason)
	}
	// An :::actions block, commands, an explicit reason (also through the tool).
	third := e.newTask(sess, "Device")
	e.agentSays(sess, map[string]any{"task_id": third, "task_status": "needs_you", "body": ":::actions\nOn your iPad:\n- [ ] Tap a card once\n- [ ] Tap the menu once\n:::"})
	if got, _ := e.st.GetTask(ctx, third); got.Reason != "Do: Tap a card once (+1 more)" {
		t.Fatalf("actions reason: %q", got.Reason)
	}
	fourth := e.newTask(sess, "Dump")
	e.agentSays(sess, map[string]any{"task_id": fourth, "task_status": "needs_you", "body": "The dump needs your credentials.", "commands": []any{map[string]any{"command": "echo dump", "description": "Dump staging"}}})
	if got, _ := e.st.GetTask(ctx, fourth); got.Reason != "Approve: Dump staging" {
		t.Fatalf("commands reason: %q", got.Reason)
	}
	fifth := e.newTask(sess, "Review")
	if o := e.do2tool(sess, map[string]any{"task_id": fifth, "task_status": "needs_you", "body": "The PR is up.", "reason": "Review PR #12"}); o["ok"] != true {
		t.Fatalf("tool with a reason: %v", o)
	}
	if got, _ := e.st.GetTask(ctx, fifth); got.Status != store.TaskNeedsYou || got.Reason != "Review PR #12" {
		t.Fatalf("tool reason: %+v", got)
	}
	// blocked takes an optional reason (what it waits on).
	e.agentSays(sess, map[string]any{"task_id": fifth, "task_status": "blocked", "body": "Waiting on CI.", "reason": "CI run #8812"})
	if got, _ := e.st.GetTask(ctx, fifth); got.Status != store.TaskBlocked || got.Reason != "CI run #8812" {
		t.Fatalf("blocked reason: %+v", got)
	}

	// The Board (the Inbox's data) returns the reason, and a needs_you task's open question message.
	bt := boardTaskOf(t, e, other)
	if bt["reason"] != "Which gauge should show first?" || bt["status_at"] == nil {
		t.Fatalf("board task: %v", bt)
	}
	om, _ := bt["open_messages"].([]any)
	if len(om) != 1 || om[0].(map[string]any)["open"].(float64) != 1 {
		t.Fatalf("open_messages: %v", bt["open_messages"])
	}
}

// The Inbox's fields: answered_at once the person answers a needs_you task (and not after the agent
// speaks again), and a done task's unread report until it is read.
func TestInboxBoardFields(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	id := e.newTask(sess, "Pick")
	q := e.agentSays(sess, map[string]any{"task_id": id, "task_status": "needs_you", "body": ":::question\nWhich one?\n- [ ] A\n- [ ] B\n:::"})
	bt := boardTaskOf(t, e, id)
	if bt["answered_at"] != nil || len(bt["open_messages"].([]any)) != 1 {
		t.Fatalf("before the answer: %v", bt)
	}
	key := bt["open_messages"].([]any)[0].(map[string]any)["questions"].([]any)[0].(map[string]any)["key"].(string)
	time.Sleep(5 * time.Millisecond)
	code, obj, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "", "answers_for": q["message_id"], "answers": []any{map[string]any{"key": key, "selected": []any{"A"}}}}, nil)
	if code != 201 && code != 200 {
		t.Fatalf("answer: %d %v", code, obj)
	}
	// The answer closed the task's only blocking request: it is back to working by itself.
	bt = boardTaskOf(t, e, id)
	if bt["status"] != "working" || bt["open_messages"] != nil {
		t.Fatalf("after the answer: %v", bt)
	}
	time.Sleep(5 * time.Millisecond)
	rep := e.agentSays(sess, map[string]any{"task_id": id, "task_status": "done", "body": "**Changed** A is in.\n**Where** main\n**Check** open it"})
	bt = boardTaskOf(t, e, id)
	if bt["answered_at"] != nil || bt["reason"] != "" {
		t.Fatalf("after the report: %v", bt)
	}
	rm, _ := bt["report_message"].(map[string]any)
	if rm == nil || rm["id"] != rep["message_id"] || len(bt["unread_ids"].([]any)) == 0 {
		t.Fatalf("report: %v", bt)
	}
	ids := bt["unread_ids"].([]any)
	if code, _, _ := e.do("POST", "/api/v3/read", map[string]any{"message_ids": ids}, nil); code != 200 {
		t.Fatal(code)
	}
	bt = boardTaskOf(t, e, id)
	if bt["report_message"] != nil || bt["unread_ids"] != nil {
		t.Fatalf("after read: %v", bt)
	}
}
