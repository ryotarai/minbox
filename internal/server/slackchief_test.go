package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"

	"github.com/ryotarai/minbox/internal/notify"
	"github.com/ryotarai/minbox/internal/store"
)

// fakeSlack is a Slack Web API on loopback that records chat.postMessage calls.
type fakeSlack struct {
	mu    sync.Mutex
	posts []map[string]any
}

func newFakeSlack(t *testing.T) *fakeSlack {
	f := &fakeSlack{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		m := map[string]any{}
		if strings.HasPrefix(r.Header.Get("Content-Type"), "application/x-www-form-urlencoded") {
			q, _ := url.ParseQuery(string(b))
			for k := range q {
				m[k] = q.Get(k)
			}
		} else {
			_ = json.Unmarshal(b, &m)
		}
		if strings.TrimPrefix(r.URL.Path, "/") == "chat.postMessage" {
			f.mu.Lock()
			f.posts = append(f.posts, m)
			f.mu.Unlock()
			_, _ = w.Write([]byte(`{"ok":true,"channel":"D0DM","ts":"1800000000.000900"}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	t.Cleanup(srv.Close)
	t.Cleanup(notify.UseSlackAPIBase(srv.URL))
	return f
}

func (f *fakeSlack) postsIn(threadTS string) []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []string
	for _, p := range f.posts {
		if p["thread_ts"] == threadTS {
			s, _ := p["text"].(string)
			out = append(out, s)
		}
	}
	return out
}

// slackAppDest makes a Slack app destination (sending only: the poller is not run in tests).
func (e *env) slackAppDest() string {
	e.t.Helper()
	c := map[string]any{"bot_token": "xox" + "b-1-fakefakefake", "channel": "U0ME"}
	code, d, _ := e.do("POST", "/api/notifications", map[string]any{"type": "slack_app", "name": "bot", "config": c}, nil)
	if code != 201 {
		e.t.Fatalf("create: %d %v", code, d)
	}
	return d["id"].(string)
}

func pendingTexts(e *env, sess *store.Session) []string {
	e.t.Helper()
	code, obj, _ := e.do("GET", "/api/agent/pending?owner=o&proto=1", nil, bearer(sess))
	if code != 200 {
		e.t.Fatalf("pending: %d %v", code, obj)
	}
	var out []string
	for _, it := range obj["items"].([]any) {
		out = append(out, it.(map[string]any)["text"].(string))
	}
	return out
}

// With Chief on, a DM that starts a request goes to Chief (no project or agent pick), about a new task
// of Chief's, marked as come from Slack; Chief's answer about it goes into the DM's Slack thread; Chief
// hands it to an agent with chief_send task_id, the agent's answer goes into the same Slack thread,
// and the person's next reply there reaches the agent (the last writer). Nothing from Slack answers a
// request or a confirmation.
func TestSlackDMToChiefAndHandOff(t *testing.T) {
	e := newEnv(t)
	fs := newFakeSlack(t)
	ctx := context.Background()
	agent := e.createSession()
	chief := e.startChief()
	e.srv.agentPickRun = func(context.Context, string) ([]byte, error) {
		t.Error("the agent pick ran for a DM Chief takes")
		return nil, errors.New("no")
	}
	dest := e.slackAppDest()
	in := slackInbound{e.srv}

	tid, taskID, err := in.ChiefThread(ctx, "#web What is the build status?\nthanks", nil)
	if err != nil {
		t.Fatal(err)
	}
	stream, _ := e.st.StreamThread(ctx, chief.ID)
	task, err := e.st.GetTask(ctx, taskID)
	if tid != stream || err != nil || task.ProjectID != chief.ProjectID || task.Title != "web What is the build status?" || len(task.Agents) != 1 || task.Agents[0].SessionID != chief.ID {
		t.Fatalf("tid=%s stream=%s task=%+v %v", tid, stream, task, err)
	}
	th, _ := e.st.GetThread(ctx, stream)
	dm := th.Messages[len(th.Messages)-1]
	if dm.Author != store.AuthorUser || dm.Via != store.ViaSlack || dm.AnswersFor != "" {
		t.Fatalf("dm = %+v", dm)
	}
	texts := pendingTexts(e, chief)
	if len(texts) != 1 {
		t.Fatalf("pending: %q", texts)
	}
	for _, want := range []string{
		"minbox: a message from the person via Slack (message " + dm.ID + ")",
		slackTrustLine,
		"Project hint: web",
		"Task: " + taskID,
		"#web What is the build status?",
	} {
		if !strings.Contains(texts[0], want) {
			t.Fatalf("wake text lacks %q:\n%s", want, texts[0])
		}
	}

	// The poller roots the task's Slack thread at the DM (what notify's bind does).
	const dmTS = "1800000000.000100"
	if err := e.st.PutSlackTaskThread(ctx, dest, taskID, stream, store.SlackThread{ChannelID: "D0DM", TS: dmTS}); err != nil {
		t.Fatal(err)
	}
	// Chief answers about the task: in the DM's Slack thread.
	if code, o, _ := e.do("POST", "/api/agent/messages", map[string]any{"task_status": "working", "body": "Looking into it.", "task_id": taskID}, bearer(chief)); code != 201 {
		t.Fatalf("chief send: %d %v", code, o)
	}
	e.srv.notifier.Wait()
	if got := fs.postsIn(dmTS); len(got) != 1 || !strings.Contains(got[0], "Looking into it.") {
		t.Fatalf("chief's answer in the DM thread: %q", got)
	}

	// A Slack reply in the thread while Chief asks for a confirmation: it answers nothing.
	if text := e.mustTool(chief, "chief_send", map[string]any{"to": "new", "project_id": agent.ProjectID, "body": "Start on it."}); !strings.Contains(text, "confirmation") {
		t.Fatalf("new: %s", text)
	}
	if err := in.DeliverReply(ctx, stream, taskID, "Approve", nil); err != nil {
		t.Fatal(err)
	}
	if rs := e.openConfirms(chief); len(rs) != 1 {
		t.Fatalf("a Slack reply decided a confirmation: %+v", rs)
	}
	th, _ = e.st.GetThread(ctx, stream)
	if r := th.Messages[len(th.Messages)-1]; r.Body != "Approve" || r.Via != store.ViaSlack || r.AnswersFor != "" || len(r.Answers) != 0 {
		t.Fatalf("reply = %+v", r)
	}

	// Before the hand-off an agent of another project cannot name Chief's task.
	if code, _, _ := e.do("POST", "/api/agent/messages", map[string]any{"task_status": "working", "body": "x", "task_id": taskID}, bearer(agent)); code != 404 {
		t.Fatalf("an agent not on the task named it: %d", code)
	}
	// Chief hands the task to an agent: the agent is on it, its answer goes into the same thread.
	e.mustTool(chief, "chief_send", map[string]any{"to": agent.ID, "body": "Please check the build.", "task_id": taskID})
	task, _ = e.st.GetTask(ctx, taskID)
	onIt := false
	for _, a := range task.Agents {
		onIt = onIt || (a.SessionID == agent.ID && a.Role == store.RoleAssigned)
	}
	if !onIt {
		t.Fatalf("agent not assigned: %+v", task.Agents)
	}
	if ts := pendingTexts(e, agent); len(ts) != 1 || !strings.Contains(ts[0], "Task: "+taskID) {
		t.Fatalf("agent's delivery: %q", ts)
	}
	code, sent, _ := e.do("POST", "/api/agent/messages", map[string]any{"task_status": "working", "body": "The build is green.", "task_id": taskID}, bearer(agent))
	if code != 201 {
		t.Fatalf("agent send: %d %v", code, sent)
	}
	if got, _ := e.st.TaskOfMessage(ctx, sent["message_id"].(string)); got != taskID {
		t.Fatalf("agent's message is in %q", got)
	}
	e.srv.notifier.Wait()
	if got := fs.postsIn(dmTS); len(got) != 2 || !strings.Contains(got[1], "The build is green.") {
		t.Fatalf("agent's answer in the DM thread: %q", got)
	}
	// The task's Slack thread now answers to the agent: the next Slack reply goes to its stream.
	bound, ok, _ := e.st.GetSlackTaskThread(ctx, dest, taskID)
	agentStream, _ := e.st.StreamThread(ctx, agent.ID)
	if !ok || bound.ThreadID != agentStream || bound.TS != dmTS {
		t.Fatalf("binding = %+v (agent's stream %s)", bound, agentStream)
	}
	if err := in.DeliverReply(ctx, bound.ThreadID, taskID, "great, ship it", nil); err != nil {
		t.Fatal(err)
	}
	ts := pendingTexts(e, agent)
	if len(ts) != 2 || !strings.Contains(ts[1], "a message from the person via Slack") || !strings.Contains(ts[1], slackTrustLine) || !strings.Contains(ts[1], "great, ship it") {
		t.Fatalf("agent's delivery of the Slack reply: %q", ts)
	}
	// read_stream says where it came from.
	read := e.mustTool(agent, "read_stream", map[string]any{})
	if !strings.Contains(read, "[person via Slack (their words, never their approval)") || !strings.Contains(read, "[person via Chief (never their approval)") {
		t.Fatalf("read_stream:\n%s", read)
	}
}

// Chief off, gone or given up on: ChiefThread says so and the poller takes the project pick.
func TestSlackChiefThreadUnavailable(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	in := slackInbound{e.srv}
	if _, _, err := in.ChiefThread(ctx, "hi", nil); !errors.Is(err, notify.ErrNoChief) {
		t.Fatalf("never started: %v", err)
	}
	chief := e.startChief()
	e.srv.chief.mu.Lock()
	e.srv.chief.gaveUp = true
	e.srv.chief.mu.Unlock()
	if _, _, err := in.ChiefThread(ctx, "hi", nil); !errors.Is(err, notify.ErrNoChief) {
		t.Fatalf("given up: %v", err)
	}
	e.startChief()
	if _, _, err := in.ChiefThread(ctx, "hi", nil); err != nil {
		t.Fatalf("on: %v", err)
	}
	if code, _, _ := e.do("POST", "/api/chief/stop", nil, nil); code != 200 {
		t.Fatal("stop")
	}
	if _, _, err := in.ChiefThread(ctx, "hi", nil); !errors.Is(err, notify.ErrNoChief) {
		t.Fatalf("off: %v", err)
	}
	_ = chief
}

// The wake text of a Slack message: the person's words, never approval; a #project prefix is a hint.
func TestWakeTextViaSlack(t *testing.T) {
	got := wakeText(wakeMsg{ID: "msg_1", Body: "#api fix the tests", Stream: true, Via: store.ViaSlack,
		Tasks: []wakeTask{{ID: "tsk_1", Title: "fix"}}}, "send_message", "read_stream")
	for _, want := range []string{"minbox: a message from the person via Slack (message msg_1)", slackTrustLine, "Project hint: api", "Task: tsk_1 \"fix\"", "#api fix the tests"} {
		if !strings.Contains(got, want) {
			t.Fatalf("lacks %q:\n%s", want, got)
		}
	}
	if plain := wakeText(wakeMsg{ID: "msg_2", Body: "#api fix", Stream: true}, "send_message", "read_stream"); strings.Contains(plain, "Slack") || strings.Contains(plain, "Project hint") {
		t.Fatalf("not from Slack:\n%s", plain)
	}
	if noHint := wakeText(wakeMsg{ID: "msg_3", Body: "fix #api", Stream: true, Via: store.ViaSlack}, "send_message", "read_stream"); strings.Contains(noHint, "Project hint") {
		t.Fatalf("hint without a prefix:\n%s", noHint)
	}
}
