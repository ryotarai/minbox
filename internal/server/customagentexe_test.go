package server

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/ryotarai/minbox/internal/agent"
	"github.com/ryotarai/minbox/internal/store"
)

// fakeExecutable writes a fake agent executable (a shell script, never a real agent) into a new
// folder and returns its path.
func fakeExecutable(t *testing.T, name, script string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(p, []byte("#!/bin/sh\n"+script+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestCustomAgentExecutableAPI(t *testing.T) {
	e := newEnv(t)
	for _, bad := range []string{
		"-claude", "~/bin/claude", "~", "bin/claude", "./claude", "/opt/bin/",
		"a\nb", "a\rb", "a\x00b", "a\tb", "/" + strings.Repeat("x", 1024),
	} {
		code, body := e.rawText("POST", "/api/custom-agents", map[string]any{"name": "x", "agent": "claude", "executable": bad}, nil)
		if code != 400 || !strings.Contains(body, "executable") {
			t.Fatalf("%q: %d %s", bad, code, body)
		}
	}
	// Names (PATH) and absolute paths, spaces included (no shell sees it); trimmed; nothing checked on
	// the server's disk (the agent may run on another machine).
	n := 0
	for in, want := range map[string]string{" claude-beta ": "claude-beta", "/opt/homebrew/bin/claude": "/opt/homebrew/bin/claude", "/Applications/My App/claude $(x)": "/Applications/My App/claude $(x)", "": ""} {
		n++
		code, obj, _ := e.do("POST", "/api/custom-agents", map[string]any{"name": "ok " + strings.Repeat("i", n), "agent": "claude", "executable": in}, nil)
		if code != 201 || obj["executable"] != want {
			t.Fatalf("%q: %d %v", in, code, obj)
		}
	}
	id := e.createCustomAgent(map[string]any{"name": "Beta", "agent": "pi", "executable": "pi-beta"})
	// PATCH: absent keeps it, a value replaces it, "" clears it; a bad one is refused.
	if code, obj, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"name": "Beta 2"}, nil); code != 200 || obj["executable"] != "pi-beta" {
		t.Fatalf("keep: %d %v", code, obj)
	}
	if code, obj, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"executable": "/usr/local/bin/pi"}, nil); code != 200 || obj["executable"] != "/usr/local/bin/pi" {
		t.Fatalf("replace: %d %v", code, obj)
	}
	if code, _, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"executable": "rel/pi"}, nil); code != 400 {
		t.Fatalf("bad patch: %d", code)
	}
	if code, obj, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"executable": "  "}, nil); code != 200 || obj["executable"] != "" {
		t.Fatalf("clear: %d %v", code, obj)
	}
}

// A custom agent's executable replaces the configured command at the start, at a restart after an
// edit (stale until then), after its deletion (frozen), and a missing one fails clearly.
func TestCustomAgentExecutableLaunch(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	exe := fakeExecutable(t, "claude-beta", "exit 1")
	id := e.createCustomAgent(map[string]any{"name": "Beta", "agent": "claude", "executable": exe, "args": []string{"--model", "x"}})
	code, obj, _ := e.do("POST", "/api/sessions", map[string]any{"cwd": e.dir, "custom_agent": id}, nil)
	if code != 201 {
		t.Fatalf("create: %d %v", code, obj)
	}
	sid := obj["id"].(string)
	argv := e.host.spawned[len(e.host.spawned)-1].Argv
	if argv[0] != exe || slices.Contains(argv, "claude") {
		t.Fatalf("argv = %q", argv)
	}
	if i := slices.Index(argv, "--plugin-dir"); i != 1 || argv[2] != "/plugin" || !slices.Contains(argv, "--session-id") || !slices.Equal(argv[len(argv)-2:], []string{"--model", "x"}) {
		t.Fatalf("minbox's flags around the executable: %q", argv)
	}
	e.wantStale(sid)

	// A name is looked up on PATH.
	other := fakeExecutable(t, "claude-next", "exit 1")
	t.Setenv("PATH", filepath.Dir(other)+string(os.PathListSeparator)+os.Getenv("PATH"))
	if code, _, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"executable": "claude-next"}, nil); code != 200 {
		t.Fatal("edit")
	}
	e.wantStale(sid, "custom_agent")
	if code, _, _ := e.do("POST", "/api/sessions/"+sid+"/restart", nil, nil); code != 200 {
		t.Fatalf("restart: %d", code)
	}
	if argv := e.host.spawned[len(e.host.spawned)-1].Argv; argv[0] != "claude-next" {
		t.Fatalf("after restart: %q", argv)
	}
	e.wantStale(sid)
	// Back to the configured command: stale again, then the default.
	if code, _, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"executable": ""}, nil); code != 200 {
		t.Fatal("clear")
	}
	e.wantStale(sid, "custom_agent")
	if code, _, _ := e.do("POST", "/api/sessions/"+sid+"/restart", nil, nil); code != 200 {
		t.Fatalf("restart: %d", code)
	}
	if argv := e.host.spawned[len(e.host.spawned)-1].Argv; argv[0] != "claude" {
		t.Fatalf("cleared: %q", argv)
	}
	if code, _, _ := e.do("PATCH", "/api/custom-agents/"+id, map[string]any{"executable": exe}, nil); code != 200 {
		t.Fatal("set again")
	}
	if code, _, _ := e.do("POST", "/api/sessions/"+sid+"/restart", nil, nil); code != 200 {
		t.Fatalf("restart: %d", code)
	}

	// Deleted: the frozen copy keeps the executable, and the agent is not stale.
	if _, del, _ := e.do("DELETE", "/api/custom-agents/"+id, nil, nil); del["kept"] != float64(1) {
		t.Fatalf("delete: %v", del)
	}
	e.wantStale(sid)
	_ = e.st.SetSessionEnded(ctx, sid, 0)
	if err := e.srv.sessions.Restart(ctx, sid); err != nil {
		t.Fatal(err)
	}
	if argv := e.host.spawned[len(e.host.spawned)-1].Argv; argv[0] != exe {
		t.Fatalf("frozen: %q", argv)
	}

	// Missing here: a new agent is refused before anything is created, naming the executable.
	before := len(e.host.spawned)
	sessions, _ := e.st.ListSessions(ctx)
	gone := e.createCustomAgent(map[string]any{"name": "Gone", "agent": "claude", "executable": "minbox-test-no-such-agent"})
	code, body := e.rawText("POST", "/api/sessions", map[string]any{"cwd": e.dir, "custom_agent": gone}, nil)
	if code != 400 || !strings.Contains(body, `executable \"minbox-test-no-such-agent\" was not found on the PATH of this machine`) || !strings.Contains(body, "Gone") {
		t.Fatalf("missing: %d %s", code, body)
	}
	abs := e.createCustomAgent(map[string]any{"name": "Abs", "agent": "claude", "executable": "/nonexistent/claude"})
	if code, body := e.rawText("POST", "/api/sessions", map[string]any{"cwd": e.dir, "custom_agent": abs}, nil); code != 400 || !strings.Contains(body, "is not an executable file on this machine") {
		t.Fatalf("missing abs: %d %s", code, body)
	}
	if after, _ := e.st.ListSessions(ctx); len(after) != len(sessions) || len(e.host.spawned) != before {
		t.Fatalf("a failed create left %d sessions (was %d), %d spawns", len(after), len(sessions), len(e.host.spawned)-before)
	}
	// Removed after the start: the restart fails with the message (the agent shows as ended).
	vanish := fakeExecutable(t, "claude-vanish", "exit 1")
	vid := e.createCustomAgent(map[string]any{"name": "Vanish", "agent": "claude", "executable": vanish})
	code, obj, _ = e.do("POST", "/api/sessions", map[string]any{"cwd": e.dir, "custom_agent": vid}, nil)
	if code != 201 {
		t.Fatalf("create: %d %v", code, obj)
	}
	vsid := obj["id"].(string)
	if err := os.Remove(vanish); err != nil {
		t.Fatal(err)
	}
	before = len(e.host.spawned)
	if code, body := e.rawText("POST", "/api/sessions/"+vsid+"/restart", nil, nil); code != 400 || !strings.Contains(body, "is not an executable file on this machine") {
		t.Fatalf("restart without it: %d %s", code, body)
	}
	if got, _ := e.st.GetSession(ctx, vsid); got.Status != store.StatusEnded || len(e.host.spawned) != before {
		t.Fatalf("after the failed restart: %s, %d spawns", got.Status, len(e.host.spawned)-before)
	}
}

// Pi and OpenCode: the executable replaces the command; the extension (-e), OpenCode's plugin
// (OPENCODE_CONFIG_CONTENT), its CLI calls and its version check use it too.
func TestCustomAgentExecutablePiOpenCode(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	m := e.srv.sessions
	m.cfg.PiCommand = []string{"pi", "--flag-of-the-configured-command"}
	m.cfg.PiExtension = "/ext/pi.ts"
	m.cfg.OpenCodeCommand = []string{"opencode"}
	m.cfg.OpenCodePlugin = "/ext/opencode"
	piExe := fakeExecutable(t, "pi-beta", "exit 1")
	sess := &store.Session{ID: "s_pi", Cwd: e.dir, Kind: store.KindClaude, Agent: agent.Pi, ClaudeSessionID: "conv-1", Token: "tok"}
	argv := m.argvWith(ctx, sess, false, &store.CustomAgent{Agent: agent.Pi, Executable: piExe})
	if argv[0] != piExe || slices.Contains(argv, "--flag-of-the-configured-command") || argv[1] != "-e" || argv[2] != "/ext/pi.ts" {
		t.Fatalf("pi argv = %q", argv)
	}

	agent.ResetOpenCodeVersionCache()
	t.Cleanup(agent.ResetOpenCodeVersionCache)
	ocExe := fakeExecutable(t, "opencode-beta", `[ "$1" = --version ] && echo "opencode v2.1.4"; exit 0`)
	var ran [][]string
	m.cfg.OpenCodeRunner = func(ctx context.Context, argv []string, dir string, env []string, stdin string) ([]byte, error) {
		ran = append(ran, argv)
		return nil, &agent.ExitError{Code: 1, Stderr: "NotFound"}
	}
	ca := &store.CustomAgent{Name: "OC", Agent: agent.OpenCode, Executable: ocExe}
	oc := &store.Session{ID: "s_oc", Cwd: e.dir, Kind: store.KindClaude, Agent: agent.OpenCode, ClaudeSessionID: agent.NewOpenCodeSessionID(time.Now()), Token: "tok"}
	if err := m.checkCustomExecutable(ctx, oc, ca); err != nil {
		t.Fatal(err)
	}
	argv = m.argvWith(ctx, oc, false, ca)
	if argv[0] != ocExe || !slices.Contains(argv, "--standalone") || !slices.Contains(argv, "--session") {
		t.Fatalf("opencode argv = %q", argv)
	}
	if v, _ := envVal(m.sessionEnvWith(oc, ca), "OPENCODE_CONFIG_CONTENT"); !strings.Contains(v, "/ext/opencode") {
		t.Fatalf("plugin config = %q", v)
	}
	m.prepareOpenCode(ctx, oc, ca)
	if len(ran) == 0 || ran[0][0] != ocExe || ran[0][1] != "api" {
		t.Fatalf("opencode CLI calls = %q", ran)
	}
	// An OpenCode 1.x executable is refused, with the reason.
	old := fakeExecutable(t, "opencode-old", `echo "1.0.0"`)
	if err := m.checkCustomExecutable(ctx, oc, &store.CustomAgent{Name: "Old", Agent: agent.OpenCode, Executable: old}); err == nil || !strings.Contains(err.Error(), "OpenCode 2") {
		t.Fatalf("old opencode: %v", err)
	}
}

// On another machine the host runs the executable from its own PATH or path, and a missing one is
// reported for that host.
func TestCustomAgentExecutableOnRemoteHost(t *testing.T) {
	e := newEnv(t)
	e.srv.pairPoll = 50 * time.Millisecond
	hostURL, hostDir, _ := remoteHost(t, "", "")
	hostID := pairHost(t, e, hostURL, hostDir)
	work := t.TempDir()
	exe := fakeExecutable(t, "remote claude", `last=""; for a in "$@"; do last="$last<$a>"; done; echo "exe=[$0] args=$last end."; sleep 30`)
	id := e.createCustomAgent(map[string]any{"name": "Remote", "agent": "claude", "executable": exe, "args": []string{"--x"}})
	code, sessJSON, _ := e.do("POST", "/api/sessions", map[string]any{"cwd": work, "host_id": hostID, "custom_agent": id}, nil)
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
	if s := out.String(); !strings.Contains(s, "exe=["+exe+"]") || !strings.Contains(s, "<--plugin-dir>") || !strings.Contains(s, "<--x> end.") {
		t.Fatalf("terminal said %q", s)
	}
	gone := e.createCustomAgent(map[string]any{"name": "Gone", "agent": "claude", "executable": "minbox-test-no-such-agent"})
	if code, body := e.rawText("POST", "/api/sessions", map[string]any{"cwd": work, "host_id": hostID, "custom_agent": gone}, nil); code != 400 || !strings.Contains(body, `was not found on the PATH of host devbox`) {
		t.Fatalf("missing on the host: %d %s", code, body)
	}
}
