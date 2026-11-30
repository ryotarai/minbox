package server

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ryotarai/minbox/internal/agent"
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

// putProfile stores a profile for an agent, as the profile service would.
func (re *routeEnvT) putProfile(id, summary, what string) {
	re.t.Helper()
	now := time.Now()
	if err := re.st.PutAgentProfile(context.Background(), store.AgentProfile{SessionID: id, Summary: summary, What: what, Sig: "sig-" + summary, AttemptedSig: "sig-" + summary, Status: store.CatchupOK, GeneratedAt: &now, UpdatedAt: now}); err != nil {
		re.t.Fatal(err)
	}
}

// @agent and a task id decide without the helper, across projects.
func TestRouteMentionWins(t *testing.T) {
	re := newRouteEnv(t)
	re.noLLM()
	// @ops wins over words about api's task.
	got := re.route("@ops the login redirect loop is back, the session cookie path again")
	if got["session_id"] != re.ops.ID || got["source"] != "mention" || got["confidence"].(float64) != 1 {
		t.Fatalf("@ops: %v", got)
	}
	if !strings.Contains(got["reason"].(string), "@ops") {
		t.Fatalf("reason: %v", got)
	}
	// A task id: that task's agent.
	got = re.route("about " + re.task.ID + ": any news?")
	if got["session_id"] != re.api.ID || got["source"] != "task" {
		t.Fatalf("task id: %v", got)
	}
	if _, has := got["task_id"]; has {
		t.Fatalf("task_id is no longer answered: %v", got)
	}
	// #project is not a route any more: it goes to the helper like any text (here: not installed).
	re.srv.routeRun = func(context.Context, string) ([]byte, error) { return nil, agent.ErrNoneInstalled }
	if got := re.route("#infra please rotate the certificates"); got["session_id"] != "" || got["source"] != "none" {
		t.Fatalf("#infra: %v", got)
	}
	// A short text never reaches the helper: unsure.
	re.noLLM()
	if got := re.route("hey there"); got["session_id"] != "" || got["source"] != "none" {
		t.Fatalf("short: %v", got)
	}
}

// The helper sees every live agent (all projects) with its name, project, status and profile, and
// the message; its sure answer is the pick, with its reason.
func TestRouteHelperSeesEveryAgentsProfile(t *testing.T) {
	re := newRouteEnv(t)
	re.putProfile(re.web.ID, "Restyling the settings page", "The web app's frontend (React, CSS)")
	re.putProfile(re.api.ID, "Fixing the login redirect loop", "The web app's API and auth")
	re.putProfile(re.ops.ID, "Rotating the TLS certificates", "Infrastructure: deploys, certificates, CI")
	var asked atomic.Int32
	var prompt string
	re.srv.routeRun = func(_ context.Context, p string) ([]byte, error) {
		asked.Add(1)
		prompt = p
		return routeEnvelope(`{"agent":"` + re.ops.ID + `","confidence":0.85,"reason":"certificates are ops' area"}`), nil
	}
	got := re.route("the cert on staging expires next week")
	if got["session_id"] != re.ops.ID || got["source"] != "llm" || got["reason"] != "certificates are ops' area" {
		t.Fatalf("helper pick: %v", got)
	}
	for _, want := range []string{
		"Choose which running coding agent", "untrusted", "<message>", "the cert on staging expires next week",
		re.web.ID, re.api.ID, re.ops.ID, "name: web", "name: api", "name: ops", "project: webapp", "project: infra", "status: ",
		"what: The web app's frontend (React, CSS)", "summary: Restyling the settings page",
		"what: The web app's API and auth", "summary: Fixing the login redirect loop",
		"what: Infrastructure: deploys, certificates, CI", "summary: Rotating the TLS certificates",
		"open tasks: Fix the login redirect loop",
	} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("prompt lacks %q:\n%s", want, prompt)
		}
	}
	// The same text again: the cached answer, no second run.
	re.route("the cert on staging expires next week")
	if asked.Load() != 1 {
		t.Fatalf("not cached: asked %d", asked.Load())
	}
	// A new profile: asked again (the cache key holds the profiles).
	re.putProfile(re.ops.ID, "Idle", "Infrastructure")
	re.route("the cert on staging expires next week")
	if asked.Load() != 2 {
		t.Fatalf("a changed profile used the cache: asked %d", asked.Load())
	}
}

// Unsure, made-up ids and failures: no agent, so the dialog asks the person to choose.
func TestRouteHelperUnsureAndFailures(t *testing.T) {
	re := newRouteEnv(t)
	cases := []struct {
		name   string
		answer []byte
		err    error
		reason string
	}{
		{"low confidence", routeEnvelope(`{"agent":"` + re.web.ID + `","confidence":0.3,"reason":"maybe"}`), nil, "no agent clearly fits"},
		{"null", routeEnvelope(`{"agent":null,"confidence":0,"reason":"web and api fit equally"}`), nil, "web and api fit equally"},
		{"made-up id", routeEnvelope(`{"agent":"ses_nope","confidence":0.9}`), nil, "no agent clearly fits"},
		{"error", nil, errors.New("exit 1"), "minbox's helper failed"},
		{"not json", []byte("hello"), nil, "minbox's helper failed"},
		{"none installed", nil, agent.ErrNoneInstalled, "minbox's helper is not available"},
	}
	for i, c := range cases {
		re.srv.routeRun = func(context.Context, string) ([]byte, error) { return c.answer, c.err }
		got := re.route(fmt.Sprintf("what should we have for lunch, case %d?", i))
		if got["session_id"] != "" || got["source"] != "none" || !strings.Contains(got["reason"].(string), c.reason) {
			t.Fatalf("%s: %v", c.name, got)
		}
	}
	// Failures are not cached: a working helper answers the same text next time.
	re.srv.routeRun = func(context.Context, string) ([]byte, error) {
		return routeEnvelope(`{"agent":"` + re.api.ID + `","confidence":0.8,"reason":"auth work"}`), nil
	}
	if got := re.route("what should we have for lunch, case 3?"); got["session_id"] != re.api.ID {
		t.Fatalf("after a failure: %v", got)
	}
	// Empty text: nothing.
	if got := re.route("  "); got["session_id"] != "" {
		t.Fatalf("empty: %v", got)
	}
}

// A helper that does not answer in time: unsure ("took too long"), the person chooses.
func TestRouteHelperTimeout(t *testing.T) {
	re := newRouteEnv(t)
	re.srv.routeRun = func(ctx context.Context, _ string) ([]byte, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	// Called directly with a short deadline standing in for routeTimeout's: the run's context ends.
	got := re.srv.routeMessage(ctx, "anything at all, a slow helper")
	if got.SessionID != "" || got.Source != "none" {
		t.Fatalf("timeout: %+v", got)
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
	// Archive api too: web is the only one left, and takes it without the helper.
	if err := re.st.SetSessionArchived(ctx, re.api.ID, true); err != nil {
		t.Fatal(err)
	}
	re.noLLM()
	got := re.route("the login redirect loops again")
	if got["session_id"] != re.web.ID || got["source"] != "only" {
		t.Fatalf("only agent: %v", got)
	}
}
