package server

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/ryotarai/minbox/internal/agent"
	"github.com/ryotarai/minbox/internal/store"
)

// fakeCustomSecret is a fake secret built at run time: never a real credential.
func fakeCustomSecret(tag string) string { return "fake-" + tag + "-" + strings.Repeat("x", 8) }

func (e *env) createCustomAgent(body map[string]any) string {
	e.t.Helper()
	code, obj, _ := e.do("POST", "/api/custom-agents", body, nil)
	if code != 201 {
		e.t.Fatalf("create custom agent: %d %v", code, obj)
	}
	return obj["id"].(string)
}

func TestCustomAgentAPI(t *testing.T) {
	e := newEnv(t)
	secret := fakeCustomSecret("api")
	code, body := e.rawText("POST", "/api/custom-agents", map[string]any{
		"name": "Opus", "agent": "claude", "env": map[string]string{"API_TOKEN": secret, "MODE": "a=b"}, "args": []string{"--model", "opus 4"},
	}, nil)
	if code != 201 || strings.Contains(body, secret) || !strings.Contains(body, `"env_keys":["API_TOKEN","MODE"]`) || !strings.Contains(body, `"args":["--model","opus 4"]`) {
		t.Fatalf("create: %d %s", code, body)
	}
	code, list := e.rawText("GET", "/api/custom-agents", nil, nil)
	if code != 200 || strings.Contains(list, secret) || !strings.Contains(list, `"name":"Opus"`) || !strings.Contains(list, `"session_count":0`) {
		t.Fatalf("list: %d %s", code, list)
	}
	_, l, _ := e.do("GET", "/api/custom-agents", nil, nil)
	id := l["custom_agents"].([]any)[0].(map[string]any)["id"].(string)

	// Validation: errors name keys, never values.
	for _, bad := range []map[string]any{
		{"name": "", "agent": "claude"},
		{"name": "x", "agent": "codex"},
		{"name": "x", "agent": "claude", "env": map[string]string{"MINBOX_TOKEN": secret}},
		{"name": "x", "agent": "claude", "env": map[string]string{"1BAD": secret}},
		{"name": "x", "agent": "claude", "args": []string{"--session-id", "abc"}},
		{"name": "x", "agent": "claude", "args": []string{"--resume=abc"}},
		{"name": "x", "agent": "opencode", "args": []string{"--session", "abc"}},
		{"name": "x", "agent": "pi", "args": []string{"a\x00b"}},
		{"name": strings.Repeat("n", 61), "agent": "claude"},
	} {
		if code, body := e.rawText("POST", "/api/custom-agents", bad, nil); code != 400 || strings.Contains(body, secret) {
			t.Fatalf("%v: %d %s", bad, code, body)
		}
	}
	if code, _, _ := e.do("POST", "/api/custom-agents", map[string]any{"name": "opus", "agent": "pi"}, nil); code != 409 {
		t.Fatalf("same name: %d", code)
	}

	// PATCH: env by set/unset, args replaced, name.
	newSecret := fakeCustomSecret("new")
	code, body = e.rawText("PATCH", "/api/custom-agents/"+id, map[string]any{
		"name": "Opus 2", "env_set": map[string]string{"API_TOKEN": newSecret, "ADDED": "1"}, "env_unset": []string{"MODE"}, "args": []string{"--verbose"},
	}, nil)
	if code != 200 || strings.Contains(body, newSecret) || !strings.Contains(body, `"env_keys":["ADDED","API_TOKEN"]`) || !strings.Contains(body, `"args":["--verbose"]`) || !strings.Contains(body, `"name":"Opus 2"`) {
		t.Fatalf("patch: %d %s", code, body)
	}
	a, _ := e.st.GetCustomAgent(context.Background(), id)
	if a.Env["API_TOKEN"] != newSecret || a.Env["ADDED"] != "1" || len(a.Env) != 2 {
		t.Fatalf("stored keys %v", a.EnvKeys)
	}
	if code, _, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"env_set": map[string]string{"A": "1"}, "env_unset": []string{"A"}}, nil); code != 400 {
		t.Fatalf("set and unset: %d", code)
	}
	if code, _, _ := e.do("PATCH", "/api/custom-agents/cag_none", map[string]any{"name": "z"}, nil); code != 404 {
		t.Fatalf("unknown: %d", code)
	}
	// The type can change while nothing uses it.
	if code, obj, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"agent": "pi"}, nil); code != 200 || obj["agent"] != "pi" {
		t.Fatalf("change type: %d %v", code, obj)
	}
	if code, _, _ := e.do("DELETE", "/api/custom-agents/"+id, nil, nil); code != 200 {
		t.Fatalf("delete: %d", code)
	}
	if code, _, _ := e.do("DELETE", "/api/custom-agents/"+id, nil, nil); code != 404 {
		t.Fatalf("delete again: %d", code)
	}
}

// A new agent from a custom agent: its variables (under the agent's own) and its arguments (after
// minbox's) at the start, at a restart after an edit (stale until then), and after its deletion.
func TestCustomAgentLaunchRestartAndDelete(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	secret := fakeCustomSecret("launch")
	id := e.createCustomAgent(map[string]any{
		"name": "Big", "agent": "claude",
		"env":  map[string]string{"API_TOKEN": secret, "SHARED": "from-custom", "ONLY_CUSTOM": "c"},
		"args": []string{"--model", "opus with space", "$(touch /tmp/never)"},
	})
	code, obj, _ := e.do("POST", "/api/sessions", map[string]any{"cwd": e.dir, "custom_agent": id, "env": map[string]string{"SHARED": "from-agent"}}, nil)
	if code != 201 {
		t.Fatalf("create: %d %v", code, obj)
	}
	sid := obj["id"].(string)
	if obj["custom_agent_id"] != id || obj["agent"] != "claude" {
		t.Fatalf("session: %v", obj)
	}
	req := e.host.spawned[len(e.host.spawned)-1]
	for k, want := range map[string]string{"API_TOKEN": secret, "SHARED": "from-agent", "ONLY_CUSTOM": "c"} {
		if v, ok := envVal(req.Env, k); !ok || v != want {
			t.Fatalf("env %s = %q (%v)", k, v, ok)
		}
	}
	n := 0
	for _, kv := range req.Env {
		if strings.HasPrefix(kv, "SHARED=") {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("SHARED appears %d times", n)
	}
	// The arguments come last, one argv element each, after minbox's own flags.
	argv := req.Argv
	if len(argv) < 4 || !slices.Equal(argv[len(argv)-3:], []string{"--model", "opus with space", "$(touch /tmp/never)"}) {
		t.Fatalf("argv = %q", argv)
	}
	if i := slices.Index(argv, "--plugin-dir"); i < 0 || i > len(argv)-4 || argv[i+1] != "/plugin" {
		t.Fatalf("plugin dir not before the custom args: %q", argv)
	}
	if !slices.Contains(argv, "--session-id") {
		t.Fatalf("no --session-id: %q", argv)
	}
	e.wantStale(sid)
	listed := e.listed(sid)
	if listed["custom_agent_name"] != "Big" {
		t.Fatalf("listed: %v", listed)
	}
	if code, list := e.rawText("GET", "/api/sessions", nil, nil); code != 200 || strings.Contains(list, secret) {
		t.Fatalf("list shows the value: %s", list)
	}
	got, _ := e.st.GetSession(ctx, sid)
	if got.RunAgent == "" || strings.Contains(got.RunAgent, secret) {
		t.Fatalf("run_agent = %q", got.RunAgent)
	}

	// The companion shell gets the variables too.
	if err := e.srv.sessions.ensureShell(ctx, got); err != nil {
		t.Fatal(err)
	}
	if v, _ := envVal(e.host.spawned[len(e.host.spawned)-1].Env, "ONLY_CUSTOM"); v != "c" {
		t.Fatalf("shell env ONLY_CUSTOM = %q", v)
	}

	// Renaming changes nothing for the running agent; another definition makes it stale.
	if code, _, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"name": "Bigger"}, nil); code != 200 {
		t.Fatal("rename")
	}
	e.wantStale(sid)
	if code, _, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"args": []string{"--effort", "high"}, "env_set": map[string]string{"ONLY_CUSTOM": "c2"}}, nil); code != 200 {
		t.Fatal("edit")
	}
	e.wantStale(sid, "custom_agent")
	// The type cannot change now that an agent uses it.
	if code, obj, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"agent": "pi"}, nil); code != 409 {
		t.Fatalf("change type in use: %d %v", code, obj)
	}
	// The restart picks up the edit and clears the mark.
	if code, _, _ := e.do("POST", "/api/sessions/"+sid+"/restart", nil, nil); code != 200 {
		t.Fatalf("restart: %d", code)
	}
	req = e.host.spawned[len(e.host.spawned)-1]
	if v, _ := envVal(req.Env, "ONLY_CUSTOM"); v != "c2" || !slices.Equal(req.Argv[len(req.Argv)-2:], []string{"--effort", "high"}) || slices.Contains(req.Argv, "opus with space") {
		t.Fatalf("after restart: %q %q", v, req.Argv)
	}
	e.wantStale(sid)

	// Deleting it: the agent keeps a frozen copy, starts the same way, and is not stale.
	_, del, _ := e.do("DELETE", "/api/custom-agents/"+id, nil, nil)
	if del["kept"] != float64(1) {
		t.Fatalf("delete: %v", del)
	}
	e.wantStale(sid)
	listed = e.listed(sid)
	if listed["custom_agent_name"] != "Bigger" || listed["custom_agent_deleted"] != true {
		t.Fatalf("listed after delete: %v", listed)
	}
	_ = e.st.SetSessionEnded(ctx, sid, 0)
	if err := e.srv.sessions.Restart(ctx, sid); err != nil {
		t.Fatal(err)
	}
	req = e.host.spawned[len(e.host.spawned)-1]
	if v, _ := envVal(req.Env, "API_TOKEN"); v != secret || !slices.Equal(req.Argv[len(req.Argv)-2:], []string{"--effort", "high"}) {
		t.Fatalf("after delete: %q", req.Argv)
	}

	// An unknown custom agent, or one of another kind than asked, is refused.
	if code, _, _ := e.do("POST", "/api/sessions", map[string]any{"cwd": e.dir, "custom_agent": "cag_none"}, nil); code != 400 {
		t.Fatalf("unknown custom agent: %d", code)
	}
	other := e.createCustomAgent(map[string]any{"name": "Other", "agent": "claude"})
	if code, _, _ := e.do("POST", "/api/sessions", map[string]any{"cwd": e.dir, "custom_agent": other, "agent": "pi"}, nil); code != 400 {
		t.Fatalf("mismatched kind: %d", code)
	}
	// Through the composer's "new agent" too.
	p, _, _ := e.st.EnsureProject(ctx, store.LocalHostID, e.dir)
	if code, obj, _ := e.do("POST", "/api/v3/new", map[string]any{"to": "new", "project_id": p.ID, "words": "hi", "custom_agent": other}, nil); code != 200 && code != 201 {
		t.Fatalf("v3 new: %d %v", code, obj)
	}
	if n, _ := e.st.CountCustomAgentSessions(ctx, other); n != 1 {
		t.Fatalf("v3 new did not use it: %d", n)
	}
}

// Every agent type: the arguments go after minbox's command line, the variables under minbox's.
func TestCustomAgentArgvPerType(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	m := e.srv.sessions
	m.cfg.PiCommand = []string{"pi"}
	m.cfg.PiExtension = "/ext/pi.ts"
	m.cfg.OpenCodeCommand = []string{"opencode"}
	m.cfg.OpenCodePlugin = "/ext/opencode"
	for _, kind := range agent.Kinds {
		sess := &store.Session{ID: "s_" + kind, Name: kind, Cwd: e.dir, Kind: store.KindClaude, Agent: kind, ClaudeSessionID: "conv-1", Token: "tok", Env: map[string]string{"B": "agent"}}
		ca := &store.CustomAgent{Agent: kind, Env: map[string]string{"A": "custom", "B": "custom"}, Args: []string{"--x", "two words"}}
		argv := m.argvWith(ctx, sess, false, ca)
		if !slices.Equal(argv[len(argv)-2:], []string{"--x", "two words"}) {
			t.Fatalf("%s argv = %q", kind, argv)
		}
		base := m.argvWith(ctx, sess, false, nil)
		if !slices.Equal(argv[:len(base)], base) {
			t.Fatalf("%s: minbox's argv changed: %q vs %q", kind, argv, base)
		}
		env := m.sessionEnvWith(sess, ca)
		if a, _ := envVal(env, "A"); a != "custom" {
			t.Fatalf("%s A = %q", kind, a)
		}
		if b, _ := envVal(env, "B"); b != "agent" {
			t.Fatalf("%s B = %q", kind, b)
		}
		if v, _ := envVal(env, "MINBOX_SESSION_ID"); v != sess.ID {
			t.Fatalf("%s MINBOX_SESSION_ID = %q", kind, v)
		}
	}
}

// On another machine the host gets the arguments and the variables, and the agent's process sees them.
func TestCustomAgentOnRemoteHost(t *testing.T) {
	e := newEnv(t)
	e.srv.pairPoll = 50 * time.Millisecond
	hostURL, hostDir, _ := remoteHost(t, "", "")
	hostID := pairHost(t, e, hostURL, hostDir)
	work := t.TempDir()
	secret := fakeCustomSecret("remote")
	// "$@" is everything after the script: minbox's flags, then the custom arguments.
	e.srv.sessions.cfg.ClaudeCommand = []string{"/bin/sh", "-c", `last=""; for a in "$@"; do last="$last<$a>"; done; echo "got=[$API_TOKEN] own=[$OWN] args=$last end."; sleep 30`, "sh"}
	id := e.createCustomAgent(map[string]any{"name": "Remote", "agent": "claude", "env": map[string]string{"API_TOKEN": secret}, "args": []string{"--model", "two words", "$HOME"}})
	code, sessJSON, _ := e.do("POST", "/api/sessions", map[string]any{"cwd": work, "host_id": hostID, "custom_agent": id, "env": map[string]string{"OWN": "mine"}}, nil)
	if code != 201 {
		t.Fatalf("create: %d %v", code, sessJSON)
	}
	sessID := sessJSON["id"].(string)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, strings.Replace(e.ts.URL, "http", "ws", 1)+"/api/sessions/"+sessID+"/terminal", &websocket.DialOptions{HTTPHeader: e.authHeader()})
	if err != nil {
		t.Fatal(err)
	}
	defer ws.CloseNow()
	var out strings.Builder
	for !strings.Contains(out.String(), "end.") {
		typ, data, err := ws.Read(ctx)
		if err != nil {
			t.Fatalf("terminal: %v (got %q)", err, out.String())
		}
		if typ == websocket.MessageBinary {
			out.Write(data)
		}
	}
	s := out.String()
	if !strings.Contains(s, "got=["+secret+"]") || !strings.Contains(s, "own=[mine]") || !strings.Contains(s, "<--model><two words><$HOME> end.") || !strings.Contains(s, "<--plugin-dir>") {
		t.Fatalf("terminal said %q", s)
	}
}
