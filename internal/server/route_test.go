package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/ryotarai/minbox/internal/store"
)

// routeEnv: three live agents in two projects ("webapp": web and api; "infra": ops) and a task on api.
type routeEnvT struct {
	*env
	web, api, ops *store.Session
	task          *store.Task
}

func newRouteEnv(t *testing.T) *routeEnvT {
	t.Helper()
	e := newEnv(t)
	ctx := context.Background()
	mk := func(dir, name string) *store.Session {
		d := filepath.Join(e.dir, dir)
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
		code, obj, _ := e.do("POST", "/api/sessions", map[string]string{"cwd": d, "name": name}, nil)
		if code != 201 {
			t.Fatalf("create session: %d %v", code, obj)
		}
		sess, err := e.st.GetSession(ctx, obj["id"].(string))
		if err != nil {
			t.Fatal(err)
		}
		return sess
	}
	re := &routeEnvT{env: e}
	re.web = mk("webapp", "web")
	re.api = mk("webapp", "api")
	re.ops = mk("infra", "ops")
	title, summary := "Fix the login redirect loop", "the session cookie path is wrong"
	task, err := e.st.CreateTask(ctx, re.api.ProjectID, "", store.TaskFields{Title: &title, Summary: &summary})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.AddTaskAgent(ctx, task.ID, re.api.ID, store.RoleAssigned); err != nil {
		t.Fatal(err)
	}
	re.task = task
	return re
}

func (re *routeEnvT) route(text string) map[string]any {
	re.t.Helper()
	code, obj, _ := re.do("POST", "/api/v3/route", map[string]string{"text": text}, nil)
	if code != 200 {
		re.t.Fatalf("route: %d %v", code, obj)
	}
	return obj
}

// noLLM fails the test if the helper model is asked.
func (re *routeEnvT) noLLM() {
	re.srv.routeRun = func(context.Context, string) ([]byte, error) {
		re.t.Error("the helper model was asked")
		return nil, errors.New("no")
	}
}

func routeEnvelope(answer string) []byte {
	return []byte(`{"is_error":false,"structured_output":` + answer + `}`)
}

func TestRouteMentionWins(t *testing.T) {
	re := newRouteEnv(t)
	re.noLLM()
	// @ops wins over the words about api's task.
	got := re.route("@ops the login redirect loop is back, the session cookie path again")
	if got["session_id"] != re.ops.ID || got["source"] != "mention" || got["confidence"].(float64) != 1 {
		t.Fatalf("@ops: %v", got)
	}
	if !strings.Contains(got["reason"].(string), "@ops") {
		t.Fatalf("reason: %v", got)
	}
	// #project: its best fitting agent.
	got = re.route("#infra please rotate the certificates")
	if got["session_id"] != re.ops.ID || got["source"] != "mention" {
		t.Fatalf("#infra: %v", got)
	}
	// A task id: that task and its agent.
	got = re.route("about " + re.task.ID + ": any news?")
	if got["session_id"] != re.api.ID || got["task_id"] != re.task.ID || got["source"] != "task" {
		t.Fatalf("task id: %v", got)
	}
}

func TestRouteKeywordMatch(t *testing.T) {
	re := newRouteEnv(t)
	re.noLLM()
	got := re.route("the login redirect loops again on Safari")
	if got["session_id"] != re.api.ID || got["task_id"] != re.task.ID || got["source"] != "keywords" {
		t.Fatalf("keywords: %v", got)
	}
	if !strings.Contains(got["reason"].(string), "Fix the login redirect loop") {
		t.Fatalf("reason: %v", got)
	}
	if c := got["confidence"].(float64); c < 0.5 || c > 1 {
		t.Fatalf("confidence: %v", c)
	}
	// The project's folder name.
	got = re.route("deploy the infra changes tonight")
	if got["session_id"] != re.ops.ID || got["source"] != "keywords" {
		t.Fatalf("folder: %v", got)
	}
	// Japanese: two-character pieces of a task title.
	ctx := context.Background()
	title := "ログイン画面の修正"
	jt, err := re.st.CreateTask(ctx, re.web.ProjectID, "", store.TaskFields{Title: &title})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := re.st.AddTaskAgent(ctx, jt.ID, re.web.ID, store.RoleAssigned); err != nil {
		t.Fatal(err)
	}
	got = re.route("ログイン画面がまだ崩れています")
	if got["session_id"] != re.web.ID || got["task_id"] != jt.ID {
		t.Fatalf("japanese: %v", got)
	}
}

func TestRouteLowConfidenceIsNone(t *testing.T) {
	re := newRouteEnv(t)
	var asked atomic.Int32
	var prompt string
	re.srv.routeRun = func(_ context.Context, p string) ([]byte, error) {
		asked.Add(1)
		prompt = p
		return routeEnvelope(`{"agent":"` + re.web.ID + `","confidence":0.3,"reason":"maybe"}`), nil
	}
	// Nothing fits, and the helper is unsure: no agent.
	got := re.route("what should we have for lunch today?")
	if got["session_id"] != "" || got["source"] != "none" {
		t.Fatalf("unsure: %v", got)
	}
	if asked.Load() != 1 {
		t.Fatalf("asked %d", asked.Load())
	}
	for _, want := range []string{re.web.ID, re.api.ID, re.ops.ID, "Fix the login redirect loop", "untrusted", "<message>"} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("prompt lacks %q:\n%s", want, prompt)
		}
	}
	// The same text again: the cached answer, no second run.
	re.route("what should we have for lunch today?")
	if asked.Load() != 1 {
		t.Fatalf("not cached: asked %d", asked.Load())
	}
	// Two agents fit the words equally: unsure (web and api share the project's name).
	re.noLLM()
	re.srv.routeRun = nil
	got = re.route("webapp")
	if got["session_id"] != "" {
		t.Fatalf("tie: %v", got)
	}
	// An id the helper made up: unsure.
	re.srv.routeRun = func(context.Context, string) ([]byte, error) {
		return routeEnvelope(`{"agent":"ses_nope","confidence":0.9}`), nil
	}
	if got := re.route("something else entirely, nothing matches"); got["session_id"] != "" {
		t.Fatalf("made-up id: %v", got)
	}
	// A sure helper answer counts, with its task.
	re.srv.routeRun = func(context.Context, string) ([]byte, error) {
		return routeEnvelope(`{"agent":"` + re.api.ID + `","task":"` + re.task.ID + `","confidence":0.8,"reason":"auth work"}`), nil
	}
	got = re.route("users get bounced back to sign in forever")
	if got["session_id"] != re.api.ID || got["task_id"] != re.task.ID || got["source"] != "llm" || got["reason"] != "auth work" {
		t.Fatalf("helper: %v", got)
	}
	// Empty text: nothing.
	if got := re.route("  "); got["session_id"] != "" {
		t.Fatalf("empty: %v", got)
	}
}

func TestRouteExcludesArchivedAgents(t *testing.T) {
	re := newRouteEnv(t)
	// A helper that names the archived agent: still not picked.
	re.srv.routeRun = func(context.Context, string) ([]byte, error) {
		return routeEnvelope(`{"agent":"` + re.ops.ID + `","confidence":0.9}`), nil
	}
	ctx := context.Background()
	if err := re.st.SetSessionArchived(ctx, re.ops.ID, true); err != nil {
		t.Fatal(err)
	}
	if got := re.route("@ops rotate the certificates"); got["session_id"] == re.ops.ID {
		t.Fatalf("archived agent picked: %v", got)
	}
	if got := re.route("deploy the infra changes tonight"); got["session_id"] == re.ops.ID {
		t.Fatalf("archived agent picked: %v", got)
	}
	// Archive api too: web is the only one left, and takes what nothing else claims.
	if err := re.st.SetSessionArchived(ctx, re.api.ID, true); err != nil {
		t.Fatal(err)
	}
	got := re.route("the login redirect loops again")
	if got["session_id"] != re.web.ID || got["source"] != "only" {
		t.Fatalf("only agent: %v", got)
	}
}

func TestRouteWithoutHelperNeverRunsAModel(t *testing.T) {
	// The real helper path with no coding agent installed: the deterministic pass only. newEnv puts a
	// fake failing `claude` on PATH; MINBOX_SUGGEST_COMMAND is unset, so nothing real can run.
	re := newRouteEnv(t)
	t.Setenv("MINBOX_SUGGEST_COMMAND", "")
	var ran atomic.Int32
	re.srv.routeRun = func(ctx context.Context, p string) ([]byte, error) {
		ran.Add(1)
		return nil, errors.New("helper unavailable")
	}
	if got := re.route("the login redirect loops again"); got["session_id"] != re.api.ID {
		t.Fatalf("deterministic: %v", got)
	}
	if ran.Load() != 0 {
		t.Fatalf("a sure deterministic pick asked the helper")
	}
	if got := re.route("what should we have for lunch today?"); got["session_id"] != "" || got["source"] != "none" {
		t.Fatalf("helper failure: %v", got)
	}
}
