package server

import (
	"context"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/notify"
	"github.com/ryotarai/minbox/internal/store"
)

// A DM that starts a request goes to the agent's stream (no thread of its own), about a new task
// named for it; the replies in its Slack thread come back about that task.
func TestSlackInboundNewRequestGoesToTheStreamAboutATask(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	ctx := context.Background()
	proj, err := e.st.GetProject(ctx, sess.ProjectID)
	if err != nil {
		t.Fatal(err)
	}
	before, _ := e.st.ListThreads(ctx, sess.ID)
	in := slackInbound{e.srv}

	id, taskID, err := in.NewThread(ctx, "", proj.Name, "Please look at the build\nmore", nil)
	if err != nil {
		t.Fatal(err)
	}
	stream, _ := e.st.StreamThread(ctx, sess.ID)
	th, err := e.st.GetThread(ctx, id)
	if err != nil || id != stream || th.Kind != store.ThreadStream || len(th.Messages) != 1 || th.Messages[0].Author != store.AuthorUser || th.Messages[0].Body != "Please look at the build\nmore" {
		t.Fatalf("stream = %+v %v", th, err)
	}
	if after, _ := e.st.ListThreads(ctx, sess.ID); len(after) != max(len(before), 1) {
		t.Fatalf("a thread of its own: %d threads, %d before", len(after), len(before))
	}
	task, err := e.st.GetTask(ctx, taskID)
	if err != nil || task.Title != "Please look at the build" || task.ProjectID != sess.ProjectID || len(task.Agents) != 1 || task.Agents[0].SessionID != sess.ID {
		t.Fatalf("task = %+v %v", task, err)
	}
	if tid, _ := e.st.TaskOfMessage(ctx, th.Messages[0].ID); tid != taskID {
		t.Fatalf("message's task = %q", tid)
	}
	// The agent is woken with it, about the task.
	code, obj, _ := e.do("GET", "/api/agent/pending?owner=o&proto=1", nil, bearer(sess))
	items, _ := obj["items"].([]any)
	if code != 200 || len(items) != 1 || !strings.Contains(items[0].(map[string]any)["text"].(string), "Task: "+taskID+" \"Please look at the build\"") {
		t.Fatalf("pending: %d %v", code, obj)
	}
	if _, _, err := in.NewThread(ctx, "", "", "x", nil); err != notify.ErrNoTarget {
		t.Fatalf("no default: %v", err)
	}
	if _, _, err := in.NewThread(ctx, "nope", proj.Name, "x", nil); err != notify.ErrUnknownProject {
		t.Fatalf("unknown project: %v", err)
	}
	// A reply in the request's Slack thread (the task's): in the stream, about the task.
	if err := in.DeliverReply(ctx, id, taskID, "and a reply", nil); err != nil {
		t.Fatal(err)
	}
	th, _ = e.st.GetThread(ctx, id)
	if len(th.Messages) != 2 || th.Messages[1].Body != "and a reply" || th.Messages[1].Author != store.AuthorUser {
		t.Fatalf("messages = %+v", th.Messages)
	}
	if tid, _ := e.st.TaskOfMessage(ctx, th.Messages[1].ID); tid != taskID {
		t.Fatalf("reply's task = %q", tid)
	}
	if err := in.DeliverReply(ctx, "thr_missing", "", "x", nil); err != notify.ErrGone {
		t.Fatalf("gone: %v", err)
	}
}

func TestSlackInboundFilesBecomeAttachments(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	ctx := context.Background()
	proj, err := e.st.GetProject(ctx, sess.ProjectID)
	if err != nil {
		t.Fatal(err)
	}
	in := slackInbound{e.srv}
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\xff\xff?\x00\x05\xfe\x02\xfe\xa7\x9a\x9c\x9f\x00\x00\x00\x00IEND\xaeB`\x82")
	files := []notify.InFile{{Name: "shot.png", Mime: "image/png", Data: png}, {Name: ".env", Mime: "text/plain", Data: []byte("A=1")}, {Name: "../x/note.txt", Mime: "text/plain", Data: []byte("hi")}}
	id, taskID, err := in.NewThread(ctx, "", proj.Name, "", files)
	if err != nil {
		t.Fatal(err)
	}
	if task, err := e.st.GetTask(ctx, taskID); err != nil || task.Title != "shot.png" {
		t.Fatalf("task = %+v %v", task, err)
	}
	atts, err := e.st.ListAttachments(ctx, id)
	if err != nil || len(atts) != 2 || atts[0].Author != store.AuthorUser || atts[0].Type != "image" || atts[1].Name != "note.txt" {
		t.Fatalf("attachments = %+v %v", atts, err)
	}
	if err := in.DeliverReply(ctx, id, "", "more", files[:1]); err != nil {
		t.Fatal(err)
	}
	atts, _ = e.st.ListAttachments(ctx, id)
	if len(atts) != 3 {
		t.Fatalf("after reply: %d attachments", len(atts))
	}
}

// A reply in a task's Slack thread reaches the agent's stream about that task, as a reply written
// in the task's view does.
func TestSlackInboundReplyInTaskThreadIsAboutTheTask(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	ctx := context.Background()
	task := e.newTask(sess, "Fix the login")
	stream, err := e.st.StreamThread(ctx, sess.ID)
	if err != nil {
		t.Fatal(err)
	}
	in := slackInbound{e.srv}
	if err := in.DeliverReply(ctx, stream, task, "from the task's Slack thread", nil); err != nil {
		t.Fatal(err)
	}
	if err := in.DeliverReply(ctx, stream, "", "from the agent's Slack thread", nil); err != nil {
		t.Fatal(err)
	}
	th, _ := e.st.GetThread(ctx, stream)
	var inTask, plain string
	for _, m := range th.Messages {
		switch m.Body {
		case "from the task's Slack thread":
			inTask = m.ID
		case "from the agent's Slack thread":
			plain = m.ID
		}
	}
	if inTask == "" || plain == "" {
		t.Fatalf("messages = %+v", th.Messages)
	}
	if got, _ := e.st.TaskOfMessage(ctx, inTask); got != task {
		t.Fatalf("the reply is in %q, want %q", got, task)
	}
	if got, _ := e.st.TaskOfMessage(ctx, plain); got != "" {
		t.Fatalf("the reply without a task is in %q", got)
	}
	// It is delivered to the agent like any message of the person.
	if p := e.takePending(sess); len(p) == 0 {
		t.Fatal("nothing pending for the agent")
	}
	// A task that is gone: the reply still arrives, about no task.
	if err := in.DeliverReply(ctx, stream, "tsk_gone", "late", nil); err != nil {
		t.Fatal(err)
	}
}
