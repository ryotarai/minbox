package server

import (
	"context"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/store"
)

// send_message's thread_id and thread_title (before v3) are not in its schema any more, and a call
// that still sends them stores the message in the stream as if they were not there: the task is
// task_id only (the older HTTP contract, POST /api/agent/messages, keeps its own aliases).
func TestSendMessageIgnoresThreadArguments(t *testing.T) {
	p := newProto(t)
	ctx := context.Background()
	// A task of this agent that the person made (the agent's own new task would take the message
	// as the turn's task anyway).
	title := "Pick a database"
	tk, err := p.st.CreateTask(ctx, p.sess.ProjectID, "", store.TaskFields{Title: &title})
	if err != nil {
		t.Fatal(err)
	}
	_, _ = p.st.AddTaskAgent(ctx, tk.ID, p.sess.ID, store.RoleAssigned)
	task := tk.ID
	old := p.send(p.sess, "", "Pick a database", "earlier", "working")
	o := p.tool("send_message", map[string]any{"body": "SQLite it is", "task_status": "working", "thread_id": old, "thread_title": "Pick a database", "subject": "Pick a database"})
	if o["ok"] != true {
		t.Fatal(o)
	}
	text := o["text"].(string)
	if strings.Contains(text, "About task") || !strings.Contains(text, "was not applied") {
		t.Fatalf("a thread argument chose a task: %s", text)
	}
	stream, _ := p.st.StreamThread(ctx, p.sess.ID)
	th, _ := p.st.GetThread(ctx, stream)
	last := th.Messages[len(th.Messages)-1]
	if last.Body != "SQLite it is" {
		t.Fatalf("not in the stream: %+v", last)
	}
	if tk, _ := p.st.TaskOfMessage(ctx, last.ID); tk == task {
		t.Fatalf("the message went in %s by its thread arguments", tk)
	}
	// The older HTTP contract still reads thread_title as an open task's name.
	if code, obj, _ := p.do("POST", "/api/agent/messages", map[string]any{"body": "x", "task_status": "working", "thread_title": "Pick a database"}, bearer(p.sess)); code != 201 || obj["task_id"] != task {
		t.Fatalf("legacy contract: %d %v", code, obj)
	}
	if strings.Contains(sendDescription, "thread_id") || strings.Contains(sendDescription, "thread_title") {
		t.Fatal("send_message's description names the thread arguments")
	}
	for _, k := range []string{"thread_id", "thread_title"} {
		if _, ok := sendSchema()["properties"].(jobj)[k]; ok {
			t.Fatalf("send_message's schema has %s", k)
		}
	}
}

// The older "new thread" endpoint and a reply forwarded to another agent go to that agent's stream:
// no thread of their own; a forwarded reply keeps its task, handed to the other agent.
func TestNewThreadAndForwardGoToTheStream(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	a := e.createSession()
	b := e.sessionIn("other", "b")
	code, obj, _ := e.do("POST", "/api/sessions/"+a.ID+"/threads", map[string]any{"subject": "Hi", "name": "n", "body": "hello there"}, nil)
	stream, _ := e.st.StreamThread(ctx, a.ID)
	if code != 201 || obj["thread_id"] != stream || obj["id"] != stream || obj["message"].(map[string]any)["body"] != "hello there" {
		t.Fatalf("new thread: %d %v", code, obj)
	}
	if ths, _ := e.st.ListThreads(ctx, a.ID); len(ths) != 1 {
		t.Fatalf("a's threads: %d", len(ths))
	}
	if p := e.pending(a); len(p) != 1 || p[0]["stream"] != true || p[0]["body"] != "hello there" {
		t.Fatalf("pending: %v", p)
	}
	// Forward: a reply written to a (about a task) goes to b's stream, about that task.
	task := e.newTask(a, "Deploy")
	code, obj, _ = e.do("POST", "/api/threads/"+stream+"/reply", map[string]any{"words": "please take over", "forward_to": b.ID, "task_id": task}, nil)
	bStream, _ := e.st.StreamThread(ctx, b.ID)
	if code != 201 || obj["thread_id"] != bStream || obj["session_id"] != b.ID {
		t.Fatalf("forward: %d %v", code, obj)
	}
	if ths, _ := e.st.ListThreads(ctx, b.ID); len(ths) != 1 || ths[0].ID != bStream {
		t.Fatalf("b's threads: %+v", ths)
	}
	mid := obj["message"].(map[string]any)["id"].(string)
	if tk, _ := e.st.TaskOfMessage(ctx, mid); tk != task {
		t.Fatalf("forwarded message's task = %q", tk)
	}
	if tk, _ := e.st.GetTask(ctx, task); !hasAgent(tk, b.ID) {
		t.Fatalf("b is not on the task: %+v", tk.Agents)
	}
	if p := e.pending(b); len(p) != 1 || !strings.HasSuffix(p[0]["body"].(string), "please take over") {
		t.Fatalf("b's pending: %v", p)
	}
	// A shell has no stream.
	code, _, _ = e.do("POST", "/api/sessions/ses_nope/threads", map[string]any{"body": "x"}, nil)
	if code != 404 {
		t.Fatalf("missing session: %d", code)
	}
}

func hasAgent(t *store.Task, sid string) bool {
	if t == nil {
		return false
	}
	for _, a := range t.Agents {
		if a.SessionID == sid {
			return true
		}
	}
	return false
}
