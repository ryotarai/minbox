package server

import (
	"context"
	"reflect"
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
	for _, tc := range []struct {
		in    string
		title string
		crit  []string
		notes string
	}{
		{" CI is green on main", "CI is green on main", nil, ""},
		{" Ship v2\n- CI passes\n* Docs   updated\n-  \n- [ ] Tagged", "Ship v2", []string{"CI passes", "Docs updated", "Tagged"}, ""},
		{"\n\n  Release  2.0 \nwhy: the users wait\n- changelog\nmore notes", "Release 2.0", []string{"changelog"}, "why: the users wait\nmore notes"},
		{"   \n ", "", nil, ""},
		{" x\r\n- a\r\n", "x", []string{"a"}, ""},
	} {
		g := parseGoalCommand(tc.in)
		if g.Title != tc.title || !reflect.DeepEqual(g.Criteria, tc.crit) || g.Notes != tc.notes {
			t.Errorf("parseGoalCommand(%q) = %+v, want %q %v %q", tc.in, g, tc.title, tc.crit, tc.notes)
		}
	}
}

// The person writes "/goal …" in an agent's stream: a goal is set for that agent (its criteria from
// the "- " lines) and the agent reads a message that names it and asks it to pursue it.
func TestGoalCommandInStream(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	code, m, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "/goal Checkout is fast\n- p95 under 200ms\n* no regressions"}, nil)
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
	if g.Kind != store.KindGoal || g.Title != "Checkout is fast" || g.ProjectID != sess.ProjectID || len(g.Criteria) != 2 || g.Criteria[1].Text != "no regressions" || g.Auto.State != "" {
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
	for _, want := range []string{"I set you a goal (minbox goal " + g.ID + "): Checkout is fast", "1. [ ] p95 under 200ms", "2. [ ] no regressions", "Pursue it now.", "check_criteria"} {
		if !strings.Contains(body, want) {
			t.Errorf("body lacks %q:\n%s", want, body)
		}
	}
	if m["words"] != "/goal Checkout is fast\n- p95 under 200ms\n* no regressions" {
		t.Errorf("words shown = %q", m["words"])
	}

	// No criteria: the agent is asked to propose them.
	code, m, _ = e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "/GOAL Docs complete"}, nil)
	if code != 201 {
		t.Fatalf("send: %d %v", code, m)
	}
	p = e.pending(sess)
	last := p[len(p)-1]["body"].(string)
	if !strings.Contains(last, "no \"done when\" criteria yet: first propose") {
		t.Errorf("no-criteria body:\n%s", last)
	}

	// An empty goal, or one with files, is refused; "\/goal" is plain text.
	if code, _, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "/goal   \n- a"}, nil); code != 422 {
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
	code, m, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "/goal Login works on Safari\n- e2e passes", "task_id": task.ID}, nil)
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
