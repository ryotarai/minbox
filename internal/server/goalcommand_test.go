package server

import (
	"context"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/store"
)

func TestSplitGoal(t *testing.T) {
	for _, tc := range []struct{ in, kind, rest string }{
		{"/goal Ship v2", "goal", " Ship v2"},
		{"/GOAL Ship", "goal", " Ship"},
		{"/Goal\nShip", "goal", "\nShip"},
		{"/goal", "goal", ""},
		{"/goals are nice", "", "/goals are nice"},
		{" /goal x", "", " /goal x"},
		{"say /goal x", "", "say /goal x"},
		{`\/goal x`, "escaped", "/goal x"},
		{"/go", "", "/go"},
	} {
		k, r := splitGoal(tc.in)
		if k != tc.kind || r != tc.rest {
			t.Errorf("splitGoal(%q) = %q %q, want %q %q", tc.in, k, r, tc.kind, tc.rest)
		}
	}
}

func TestParseGoalCommand(t *testing.T) {
	long := strings.Repeat("word ", 30) + "end"
	for _, tc := range []struct{ in, title, text string }{
		{" CI is green on main", "CI is green on main", "CI is green on main"},
		{" Ship v2\n- CI passes\n* Docs   updated", "Ship v2", "Ship v2\n- CI passes\n* Docs   updated"},
		{"\n\n  Release  2.0 \nwhy: the users wait\n", "Release 2.0", "Release  2.0 \nwhy: the users wait"},
		{"   \n ", "", ""},
		{" x\r\n- a\r\n", "x", "x\n- a"},
		{" " + long, strings.TrimSpace(strings.Repeat("word ", 15)) + "…", long},
	} {
		g := parseGoalCommand(tc.in)
		if g.Title != tc.title || g.Text != tc.text {
			t.Errorf("parseGoalCommand(%q) = %+v, want %q %q", tc.in, g, tc.title, tc.text)
		}
	}
	if n := len([]rune(parseGoalCommand(long).Title)); n > goalTitleMax {
		t.Errorf("title is %d long", n)
	}
}

// The person writes "/goal …" in an agent's stream: a goal is set for that agent from the free text
// (no criteria: "- " lines are part of the text) and the agent reads the whole text, that the goal is
// done when it is satisfied, and how to end it.
func TestGoalCommandInStream(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	words := "/goal Checkout is fast\n- p95 under 200ms\n* no regressions"
	code, m, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": words}, nil)
	if code != 201 {
		t.Fatalf("send: %d %v", code, m)
	}
	ctx := context.Background()
	tid, _ := e.srv.store.TaskOfMessage(ctx, m["id"].(string))
	if tid == "" {
		t.Fatal("the /goal message is in no task")
	}
	g, err := e.srv.store.GetTask(ctx, tid)
	if err != nil {
		t.Fatal(err)
	}
	if g.Kind != store.KindGoal || g.Title != "Checkout is fast" || g.Detail != "Checkout is fast\n- p95 under 200ms\n* no regressions" || g.ProjectID != sess.ProjectID || len(g.Criteria) != 0 || g.Auto.State != "" {
		t.Fatalf("goal = %+v", g)
	}
	if len(g.Agents) != 1 || g.Agents[0].SessionID != sess.ID {
		t.Fatalf("agents = %+v", g.Agents)
	}
	p := e.pending(sess)
	if len(p) != 1 {
		t.Fatalf("pending %v", p)
	}
	body := p[0]["body"].(string)
	for _, want := range []string{"I set you a goal (minbox goal " + g.ID + "):\n\nCheckout is fast\n- p95 under 200ms\n* no regressions\n", "Pursue it now.", "done when what it says is satisfied", "task_status done"} {
		if !strings.Contains(body, want) {
			t.Errorf("body lacks %q:\n%s", want, body)
		}
	}
	if strings.Contains(body, "criteria") {
		t.Errorf("body asks for criteria:\n%s", body)
	}
	if m["words"] != words {
		t.Errorf("words shown = %q", m["words"])
	}

	// One line: the title says it all, so there is no detail.
	code, m, _ = e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "/GOAL Docs complete"}, nil)
	if code != 201 {
		t.Fatalf("send: %d %v", code, m)
	}
	tid, _ = e.srv.store.TaskOfMessage(ctx, m["id"].(string))
	if g2, _ := e.srv.store.GetTask(ctx, tid); g2 == nil || g2.Title != "Docs complete" || g2.Detail != "" {
		t.Errorf("one-line goal = %+v", g2)
	}

	// The agent says it is satisfied: send_message task_status done sets the goal done.
	if _, err := e.srv.setReplyTaskStatus(ctx, sess, g.ID, store.TaskDone, ""); err != nil {
		t.Fatal(err)
	}
	if gg, _ := e.srv.store.GetTask(ctx, g.ID); gg.Status != store.TaskDone {
		t.Errorf("status = %s", gg.Status)
	}

	// An empty goal, or one with files, is refused; "\/goal" is plain text.
	if code, _, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "/goal   \n  "}, nil); code != 422 {
		t.Errorf("empty goal: %d", code)
	}
	if code, _, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "/goal x", "uploads": []string{"up_x"}}, nil); code != 422 {
		t.Errorf("goal with files: %d", code)
	}
	code, m, _ = e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": `\/goal is a command`}, nil)
	if code != 201 || m["body"] != "/goal is a command" {
		t.Errorf("escaped: %d %v", code, m["body"])
	}
	if tid, _ := e.srv.store.TaskOfMessage(ctx, m["id"].(string)); tid != "" {
		if tt, _ := e.srv.store.GetTask(ctx, tid); tt != nil && tt.Kind == store.KindGoal {
			t.Errorf("escaped text set a goal")
		}
	}
}

// A free-text goal's autonomous continuation carries its whole text and how it ends.
func TestGoalPromptFreeText(t *testing.T) {
	g := &store.Task{ID: "tsk_g", Title: "Checkout is fast", Detail: "Checkout is fast\n- p95 under 200ms", Kind: store.KindGoal}
	p := goalPrompt(g, 2, 20)
	for _, want := range []string{"Goal tsk_g: Checkout is fast\n\nCheckout is fast\n- p95 under 200ms\n", goalDoneWhen} {
		if !strings.Contains(p, want) {
			t.Errorf("prompt lacks %q:\n%s", want, p)
		}
	}
	if strings.Contains(p, "check_criteria") {
		t.Errorf("prompt names criteria:\n%s", p)
	}
}

// Written from a task's view: the new goal is the agent's, the message goes in the goal, and the
// task serves it; a task that already serves a goal, or a goal, keeps its place.
func TestGoalCommandFromTask(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	ctx := context.Background()
	title := "Fix the login bug"
	task, err := e.srv.store.CreateTask(ctx, sess.ProjectID, sess.ID, store.TaskFields{Title: &title})
	if err != nil {
		t.Fatal(err)
	}
	code, m, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "/goal Login works on Safari\nThe e2e passes on WebKit", "task_id": task.ID}, nil)
	if code != 201 {
		t.Fatalf("send: %d %v", code, m)
	}
	gid, _ := e.srv.store.TaskOfMessage(ctx, m["id"].(string))
	g, _ := e.srv.store.GetTask(ctx, gid)
	if g == nil || g.Kind != store.KindGoal || g.Title != "Login works on Safari" {
		t.Fatalf("goal = %+v", g)
	}
	tk, _ := e.srv.store.GetTask(ctx, task.ID)
	if tk.ParentID != g.ID {
		t.Errorf("task parent = %q, want %q", tk.ParentID, g.ID)
	}
	p := e.pending(sess)
	if body := p[len(p)-1]["body"].(string); !strings.Contains(body, "The task "+task.ID+" (Fix the login bug) serves it.") {
		t.Errorf("body:\n%s", body)
	}
	// Again from the same task: it already serves a goal, so it stays with the first.
	code, m, _ = e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "/goal Another outcome", "task_id": task.ID}, nil)
	if code != 201 {
		t.Fatalf("send: %d", code)
	}
	g2id, _ := e.srv.store.TaskOfMessage(ctx, m["id"].(string))
	if tk, _ := e.srv.store.GetTask(ctx, task.ID); tk.ParentID != g.ID || g2id == g.ID || g2id == task.ID {
		t.Errorf("parent %q (want %q), second goal %q", tk.ParentID, g.ID, g2id)
	}
}

// Chief's messages are always text: "/goal" from Chief is escaped.
func TestGoalCommandRegexForChief(t *testing.T) {
	if !goalCommandRe.MatchString("/goal x") || goalCommandRe.MatchString(`\/goal x`) || goalCommandRe.MatchString("/goals") {
		t.Fatal("goalCommandRe")
	}
}
