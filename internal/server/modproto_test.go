package server

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/store"
)

// The mod protocol (modproto.go, docs/mod-protocol.md): the tool set, tool calls, events and the
// pending poll's text, as the thin integrations use them; and that protocol 0 keeps working.

// TestManifestFixtures keeps plugin/testdata/manifest-<agent>.json equal to what the server serves:
// the integrations' node tests run against these files (their guards' JavaScript patterns
// included). MINBOX_UPDATE_FIXTURES=1 rewrites them.
func TestManifestFixtures(t *testing.T) {
	// "chief-claude": the Chief's (a Claude Code session with role chief, chief.go).
	for _, kind := range []string{"claude", "pi", "opencode", "chief-claude"} {
		var m modManifest
		if kind == "chief-claude" {
			m = manifestForRole("claude", store.RoleChief)
		} else {
			m = manifestFor(kind)
		}
		b, _ := json.MarshalIndent(m, "", "  ")
		b = append(b, '\n')
		p := filepath.Join("..", "..", "plugin", "testdata", "manifest-"+kind+".json")
		if os.Getenv("MINBOX_UPDATE_FIXTURES") == "1" {
			if err := os.WriteFile(p, b, 0o644); err != nil {
				t.Fatal(err)
			}
			continue
		}
		have, err := os.ReadFile(p)
		if err != nil || !bytes.Equal(have, b) {
			t.Errorf("%s is out of date: run MINBOX_UPDATE_FIXTURES=1 go test ./internal/server -run TestManifestFixtures", p)
		}
	}
}

func TestManifestPerAgent(t *testing.T) {
	names := func(kind string) []string {
		var out []string
		for _, tl := range manifestFor(kind).Tools {
			out = append(out, tl.Name)
		}
		return out
	}
	if got := strings.Join(names("claude"), ","); got != "send_message,read_stream,set_session_title,open_url,create_task,update_task,list_tasks,list_requests,list_projects,get_project,list_sessions,search" {
		t.Fatal(got)
	}
	if got := strings.Join(names("pi"), ","); got != "minbox_send_message,minbox_read_stream,minbox_list_projects,minbox_get_project,minbox_list_sessions,minbox_search,minbox_create_task,minbox_update_task,minbox_list_tasks,minbox_list_requests,minbox_set_session_title,minbox_open_url" {
		t.Fatal(got)
	}
	if got := strings.Join(names("opencode"), ","); got != "minbox_send_message,minbox_read_stream,minbox_create_task,minbox_update_task,minbox_list_tasks,minbox_list_requests,minbox_list_projects,minbox_get_project,minbox_list_sessions,minbox_search,minbox_set_session_title,minbox_open_url" {
		t.Fatal(got)
	}
	for _, tl := range manifestFor("claude").Tools {
		if tl.Deferred != (tl.Name == "list_projects" || tl.Name == "get_project" || tl.Name == "list_sessions" || tl.Name == "search") {
			t.Errorf("%s deferred=%v", tl.Name, tl.Deferred)
		}
	}
	pi := manifestFor("pi")
	if pi.Tools[1].Label != "minbox: read stream" || pi.Tools[2].Label != "minbox: list projects" || !strings.Contains(pi.Tools[1].Description, "minbox_list_sessions") || strings.Contains(pi.Tools[10].Description, "Claude runs on") {
		t.Fatalf("pi: %+v", pi.Tools[1])
	}
	// No tool the agent sees speaks of threads: the stream and tasks replaced them (v3).
	for _, kind := range []string{"claude", "pi", "opencode"} {
		for _, tl := range manifestFor(kind).Tools {
			b, _ := json.Marshal(tl)
			if strings.Contains(strings.ToLower(string(b)), "thread") {
				t.Errorf("%s %s mentions threads: %s", kind, tl.Name, b)
			}
		}
	}
	if manifestFor("claude").Version == manifestFor("pi").Version || len(manifestFor("opencode").Guards) != 3 || manifestFor("claude").Guards[0].Deny != openDeny("mcp__minbox__open_url") {
		t.Fatal("versions or guards")
	}
}

type protoEnv struct {
	*env
	sess *store.Session
}

func (p protoEnv) tool(name string, args map[string]any) map[string]any {
	p.t.Helper()
	code, o, _ := p.do("POST", "/api/agent/tool", map[string]any{"tool": name, "args": args}, bearer(p.sess))
	if code != 200 {
		p.t.Fatalf("tool %s: %d %v", name, code, o)
	}
	return o
}

func (p protoEnv) event(body map[string]any) map[string]any {
	p.t.Helper()
	code, o, _ := p.do("POST", "/api/agent/event", body, bearer(p.sess))
	if code != 200 {
		p.t.Fatalf("event %v: %d %v", body, code, o)
	}
	return o
}

func newProto(t *testing.T) protoEnv {
	e := newEnv(t)
	sess := e.createSession()
	p := protoEnv{e, sess}
	if code, o, _ := e.do("POST", "/api/agent/hello", map[string]any{"claude_session_id": "c1", "protocol": 1}, bearer(sess)); code != 200 || o["protocol"] != float64(ModProtocol) || o["tools_version"] != manifestFor("claude").Version {
		t.Fatalf("hello: %d %v", code, o)
	}
	return p
}

func TestToolCallsGoThroughTheAgentAPI(t *testing.T) {
	p := newProto(t)
	if code, o, _ := p.do("GET", "/api/agent/tools", nil, bearer(p.sess)); code != 200 || o["version"] != manifestFor("claude").Version || len(o["tools"].([]any)) != 12 {
		t.Fatalf("tools: %d %v", code, o)
	}
	if o := p.tool("mcp__minbox__send_message", map[string]any{"body": "  "}); o["ok"] != false || o["error"] != "body is required." {
		t.Fatal(o)
	}
	o := p.tool("send_message", map[string]any{"task_status": "working", "body": "Pick one\n\n:::question\nA or B?\n- [ ] A\n- [ ] B\n:::", "subject": "Old"})
	if o["ok"] != true || !strings.HasPrefix(o["text"].(string), "Sent to the person in minbox asking 1 question.") || !strings.Contains(o["text"].(string), `Questions the inbox shows: "A or B?".`) {
		t.Fatal(o)
	}
	if o := p.tool("send_message", map[string]any{"task_status": "working", "body": "x", "task_ids": []any{"tsk_nope"}}); o["ok"] != false || !strings.HasPrefix(o["error"].(string), "minbox: ") {
		t.Fatalf("unknown task: %v", o)
	}
	if o := p.tool("set_session_title", map[string]any{"title": "  Fix   login "}); o["text"] != "Session title set: Fix login" || o["effects"].(map[string]any)["session_title"] != "Fix   login" {
		t.Fatal(o)
	}
	if o := p.tool("open_url", map[string]any{"url": "https://x.dev"}); o["ok"] != false || !strings.Contains(o["error"].(string), "minbox: no browser has minbox open") {
		t.Fatal(o)
	}
	if o := p.tool("open_url", map[string]any{}); o["error"] != "url is required." {
		t.Fatal(o)
	}
	o = p.tool("create_task", map[string]any{"title": "Search UI", "steps": []any{map[string]any{"text": "Add the field"}}})
	text := o["text"].(string)
	if !strings.HasPrefix(text, "Task created (task_id ") || !strings.Contains(text, "  1. [ ] Add the field") {
		t.Fatal(o)
	}
	id := strings.TrimSuffix(strings.Fields(strings.TrimPrefix(text, "Task created (task_id "))[0], ").")
	if o := p.tool("update_task", map[string]any{"task_id": id, "check_steps": []any{1}}); !strings.Contains(o["text"].(string), "Task updated.\n- "+id+" [working] Search UI\n  1. [x] Add the field") {
		t.Fatal(o)
	}
	if o := p.tool("list_tasks", nil); !strings.Contains(o["text"].(string), id) {
		t.Fatal(o)
	}
	if o := p.tool("read_stream", nil); !strings.HasPrefix(o["text"].(string), "Your stream (session "+p.sess.ID+")") || !strings.Contains(o["text"].(string), "Pick one") {
		t.Fatal(o)
	}
	// read_thread and list_threads (before v3) still answer, though no manifest lists them.
	if o := p.tool("read_thread", nil); !strings.HasPrefix(o["text"].(string), "Your stream (session "+p.sess.ID+")") {
		t.Fatal(o)
	}
	if o := p.tool("list_threads", map[string]any{"session_id": "self", "status": "need_action"}); !strings.Contains(o["text"].(string), "(this session)") || !strings.Contains(o["text"].(string), "read_stream session_id") {
		t.Fatal(o)
	}
	if o := p.tool("search", map[string]any{"query": ""}); o["error"] != "query is required." {
		t.Fatal(o)
	}
	if o := p.tool("get_project", map[string]any{"project_id": "a/b"}); o["ok"] != false {
		t.Fatal(o)
	}
	if o := p.tool("nope", nil); o["error"] != "minbox: unknown tool nope" {
		t.Fatal(o)
	}
}

// pendingV1 answers the delivered text; delivering it makes the next turn answer its thread, and a
// turn that answered without send_message is reminded once (Claude Code).
func TestPendingTextAndTurnReminders(t *testing.T) {
	p := newProto(t)
	ctx := context.Background()
	stream, _ := p.st.StreamThread(ctx, p.sess.ID)
	if code, o, _ := p.do("POST", "/api/threads/"+stream+"/reply", map[string]any{"words": "fix the gauge"}, nil); code != 201 {
		t.Fatalf("reply: %d %v", code, o)
	}
	_, o, _ := p.do("GET", "/api/agent/pending?owner=o&proto=1", nil, bearer(p.sess))
	items := o["items"].([]any)
	if len(items) != 1 || o["joiner"] != "\n\n---\n\n" || o["protocol"] != float64(1) {
		t.Fatalf("pending: %v", o)
	}
	it := items[0].(map[string]any)
	if !strings.Contains(it["text"].(string), "a message from the person (message "+it["id"].(string)+")") || !strings.Contains(it["text"].(string), "Answer it with mcp__minbox__send_message") || !strings.HasSuffix(it["text"].(string), "fix the gauge") {
		t.Fatalf("text: %q", it["text"])
	}
	// Protocol 0 still gets the plain list.
	if _, _, arr := p.do("GET", "/api/agent/pending?owner=o", nil, bearer(p.sess)); len(arr) != 1 {
		t.Fatal("protocol 0 list")
	}
	p.do("POST", "/api/agent/pending/"+it["id"].(string)+"/claim?owner=o", nil, bearer(p.sess))
	p.do("POST", "/api/agent/pending/"+it["id"].(string)+"/delivered?owner=o", nil, bearer(p.sess))

	p.event(map[string]any{"type": "turn.start"})
	if s, _ := p.st.GetSession(ctx, p.sess.ID); s.Status != store.StatusWorking {
		t.Fatalf("status %s", s.Status)
	}
	o = p.event(map[string]any{"type": "turn.complete", "reason": "answer", "answer": "Done."})
	if o["submit_when_idle"] != replyNudgeText("mcp__minbox__send_message") {
		t.Fatalf("reply nudge: %v", o)
	}
	if s, _ := p.st.GetSession(ctx, p.sess.ID); s.Status != store.StatusIdle {
		t.Fatalf("status %s", s.Status)
	}
	// The reminder's own turn does not remind again, even when it asks.
	p.event(map[string]any{"type": "turn.start"})
	if o := p.event(map[string]any{"type": "turn.complete", "reason": "answer", "answer": "Should I merge?"}); o["submit_when_idle"] != nil {
		t.Fatal(o)
	}
	// Asking in the chat only: one reminder; with send_message: none; aborted: none.
	p.event(map[string]any{"type": "turn.start"})
	if o := p.event(map[string]any{"type": "turn.complete", "reason": "answer", "answer": "Done. マージしてもよろしいですか？"}); o["submit_when_idle"] != nudgeText("mcp__minbox__send_message") {
		t.Fatal(o)
	}
	// The person typed before it went in: the reminder is dropped (the next turn is theirs).
	p.event(map[string]any{"type": "prompt", "origin": "composer"})
	p.event(map[string]any{"type": "turn.start"})
	p.tool("send_message", map[string]any{"task_status": "working", "body": "Which one?"})
	if o := p.event(map[string]any{"type": "turn.complete", "reason": "answer", "answer": "Which one?"}); o["submit_when_idle"] != nil {
		t.Fatal(o)
	}
	p.event(map[string]any{"type": "turn.start"})
	if o := p.event(map[string]any{"type": "turn.complete", "reason": "answer", "aborted": true, "answer": "Which?"}); o["submit_when_idle"] != nil {
		t.Fatal(o)
	}
	// Pi and OpenCode report no reason: never reminded.
	p.event(map[string]any{"type": "turn.start"})
	if o := p.event(map[string]any{"type": "turn.complete"}); o["submit_when_idle"] != nil {
		t.Fatal(o)
	}
	if code, _, _ := p.do("POST", "/api/agent/event", map[string]any{"type": "bogus"}, bearer(p.sess)); code != 400 {
		t.Fatal("unknown event")
	}
}

func TestPromptContextFollowsTheConversation(t *testing.T) {
	t.Setenv("MINBOX_ORCHESTRATOR_EVERY", "3")
	p := newProto(t)
	ctx := func(origin string) []any {
		return p.event(map[string]any{"type": "prompt", "origin": origin})["context"].([]any)
	}
	first := ctx("composer")
	if len(first) != 1 || !strings.HasPrefix(first[0].(string), "minbox: standing instructions (still in force):\n\n# minbox: talking with the person") || !strings.Contains(first[0].(string), "# minbox: orchestration") {
		t.Fatalf("first: %v", first)
	}
	if got := [][]any{ctx(""), ctx(""), ctx(""), ctx("")}; len(got[0]) != 0 || len(got[1]) != 1 || len(got[2]) != 0 || len(got[3]) != 0 {
		t.Fatalf("every 3rd: %v", got)
	}
	// After a compaction: the instructions and the session's open tasks, once.
	p.tool("create_task", map[string]any{"title": "Pick a database", "status": "needs_you", "reason": "Pick the database"})
	p.event(map[string]any{"type": "session.compact"})
	got := ctx("")
	if len(got) != 2 || !strings.Contains(got[1].(string), "Your open minbox tasks (1); reply about one with its task_id:\n- tsk_") || !strings.Contains(got[1].(string), "[needs_you] Pick a database") {
		t.Fatalf("after compaction: %v", got)
	}
	// A /clear (session.end) and a new hello: the instructions again.
	p.event(map[string]any{"type": "session.end"})
	if got := ctx(""); len(got) != 1 {
		t.Fatalf("after session.end: %v", got)
	}
	p.do("POST", "/api/agent/hello", map[string]any{"claude_session_id": "c2", "protocol": 1}, bearer(p.sess))
	if got := ctx(""); len(got) != 1 {
		t.Fatalf("after hello: %v", got)
	}
}

// TestInstructionsCarryTheOrchestration: the instructions the server serves (system prompt and the
// per-prompt standing instructions) keep the orchestration / subagent block for each agent.
func TestInstructionsCarryTheOrchestration(t *testing.T) {
	e := newEnv(t)
	withPi(e, "sleep 1")
	withOpenCode(e, "opencode v2.1.4")
	for kind, want := range map[string]string{"claude": "# minbox: orchestration\nYou are the main agent of this session and only orchestrate.", "pi": "# minbox: orchestration\nYou are the main agent of this session and only orchestrate. ALWAYS start one subagent per task with minbox_subagent", "opencode": "# minbox: subagents in OpenCode\n"} {
		var sess *store.Session
		if kind == "claude" {
			sess = e.createSession()
		} else {
			s, code, o := e.createAgentSession(kind)
			if s == nil {
				t.Fatalf("%s: %d %v", kind, code, o)
			}
			sess = s
		}
		_, hello, _ := e.do("POST", "/api/agent/hello", map[string]any{"agent": kind, "protocol": 1}, bearer(sess))
		if !strings.Contains(hello["instructions"].(string), want) {
			t.Errorf("%s hello: missing %q", kind, want)
		}
		// v3 terms in the finding-things section (agents, tasks, conversations), and no "no task" option.
		for _, want := range []string{"an agent, a task or an earlier conversation the person mentions", "Every message, theirs and yours, belongs to exactly one task"} {
			if !strings.Contains(hello["instructions"].(string), want) {
				t.Errorf("%s: missing %q", kind, want)
			}
		}
		if strings.Contains(hello["instructions"].(string), "nothing that needs a task") {
			t.Errorf("%s: the instructions still offer no task", kind)
		}
		_, o, _ := e.do("POST", "/api/agent/event", map[string]any{"type": "prompt"}, bearer(sess))
		if c := o["context"].([]any); len(c) != 1 || !strings.Contains(c[0].(string), want) {
			t.Errorf("%s prompt: %v", kind, o)
		}
	}
}

// TestNoPlaceholderSends: every agent is told, in the system prompt, the per-prompt standing
// instructions and the send_message / create_task descriptions, that a send reaches the person at
// once (no placeholder text) and must wait for the result it needs (no batching with create_task).
func TestNoPlaceholderSends(t *testing.T) {
	e := newEnv(t)
	withPi(e, "sleep 1")
	withOpenCode(e, "opencode v2.1.4")
	prefixes := map[string]string{"claude": "mcp__minbox__", "pi": "minbox_", "opencode": "minbox_"}
	for kind, prefix := range prefixes {
		var sess *store.Session
		if kind == "claude" {
			sess = e.createSession()
		} else {
			s, code, o := e.createAgentSession(kind)
			if s == nil {
				t.Fatalf("%s: %d %v", kind, code, o)
			}
			sess = s
		}
		instr := []string{
			"never send placeholder, test or draft text, only the final message",
			"Do not put " + prefix + "send_message in the same parallel batch as a call whose result it needs (e.g. " + prefix + "create_task's task id): wait for that result, then send; never guess ids.",
		}
		_, hello, _ := e.do("POST", "/api/agent/hello", map[string]any{"agent": kind, "protocol": 1}, bearer(sess))
		_, o, _ := e.do("POST", "/api/agent/event", map[string]any{"type": "prompt"}, bearer(sess))
		c, _ := o["context"].([]any)
		if len(c) != 1 {
			t.Fatalf("%s prompt: %v", kind, o)
		}
		for _, want := range instr {
			if !strings.Contains(hello["instructions"].(string), want) {
				t.Errorf("%s hello: missing %q", kind, want)
			}
			if !strings.Contains(c[0].(string), want) {
				t.Errorf("%s standing instructions: missing %q", kind, want)
			}
		}
		descs := map[string]string{}
		for _, tl := range manifestFor(kind).Tools {
			descs[strings.TrimPrefix(tl.Name, prefix)] = tl.Description
		}
		if d := descs["send_message"]; !strings.Contains(d, "never send placeholder, test or draft text") || !strings.Contains(d, "Do not call it in the same parallel batch as a call whose result it needs") {
			t.Errorf("%s send_message description: %q", kind, d)
		}
		if d := descs["create_task"]; !strings.Contains(d, "do not call "+map[bool]string{true: "", false: prefix}[kind == "claude"]+"send_message in the same parallel batch") {
			t.Errorf("%s create_task description: %q", kind, d)
		}
	}
	if got := fallbackReminderText("S"); !strings.Contains(got, "never send placeholder, test or draft text") || !strings.Contains(got, "never guess ids") {
		t.Errorf("fallback reminder: %q", got)
	}
}

// TestBashOutcomesAreIgnored: integrations of before the "Run yourself" offer was retired still report
// shell call outcomes; the event is accepted and changes nothing.
func TestBashOutcomesAreIgnored(t *testing.T) {
	p := newProto(t)
	if code, o, _ := p.do("POST", "/api/agent/event", map[string]any{"type": "bash", "phase": "result", "id": "t1", "command": "go test", "is_error": true, "text": "The user doesn't want to proceed with this tool use."}, bearer(p.sess)); code != 200 || o["ok"] != true {
		t.Fatalf("bash event: %d %v", code, o)
	}
	if code, _, _ := p.do("POST", "/api/agent/denied-commands", map[string]any{"command": "go test"}, bearer(p.sess)); code != 404 {
		t.Fatalf("the denied-commands report is gone: %d", code)
	}
}

// TestOldProtocolIsFlagged: an integration of protocol 0 keeps working and the session says it runs
// an old mod; protocol 1 clears it.
func TestOldProtocolIsFlagged(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	outdated := func() any {
		_, _, arr := e.do("GET", "/api/sessions", nil, nil)
		for _, s := range arr {
			if m := s.(map[string]any); m["id"] == sess.ID {
				return m["mod_outdated"]
			}
		}
		return "missing"
	}
	if got := outdated(); got != nil {
		t.Fatalf("before any hello: %v", got)
	}
	e.do("POST", "/api/agent/hello", map[string]any{"claude_session_id": "c"}, bearer(sess))
	if got := outdated(); got != true {
		t.Fatalf("protocol 0: %v", got)
	}
	_, o, _ := e.do("POST", "/api/agent/heartbeat", map[string]any{"seq": 1, "agent": "claude", "state": "idle", "protocol": 1}, bearer(sess))
	if o["tools_version"] != manifestFor("claude").Version || outdated() != nil {
		t.Fatalf("protocol 1: %v %v", o, outdated())
	}
	_, conn, _ := e.do("GET", "/api/sessions/"+sess.ID+"/connection", nil, nil)
	if conn["mod_protocol"] != float64(1) || conn["server_protocol"] != float64(ModProtocol) {
		t.Fatal(conn)
	}
}

// Over protocol 1, the send_message result names what is still in no task, and the turn that leaves
// it there brings no request to place it afterwards (nothing pending for the integration).
func TestNoPlaceRequestOverProtocol1(t *testing.T) {
	p := newProto(t)
	u := p.personSays(p.sess, "thanks!")
	p.event(map[string]any{"type": "turn.start"})
	o := p.tool("send_message", map[string]any{"task_status": "working", "body": "You're welcome."})
	p.event(map[string]any{"type": "turn.complete", "reason": "answer", "answer": "Done."})
	if text := o["text"].(string); !strings.Contains(text, "in no task") || !strings.Contains(text, u) {
		t.Fatalf("send_message text = %q", text)
	}
	p.idle(p.sess)
	_, pend, _ := p.do("GET", "/api/agent/pending?owner=o&proto=1", nil, bearer(p.sess))
	if items, _ := pend["items"].([]any); len(items) != 0 {
		t.Fatalf("items = %v", items)
	}
}

// An update_task with only a status puts a line with a subject in the timeline ("Status → needs
// you", not a bare "→ needs you"), and a line stored the old way reads the same.
func TestStatusOnlyUpdateHasASubject(t *testing.T) {
	p := newProto(t)
	o := p.tool("create_task", map[string]any{"title": "Check the plan", "steps": []any{map[string]any{"text": "Read it"}}})
	text := o["text"].(string)
	id := strings.TrimSuffix(strings.Fields(strings.TrimPrefix(text, "Task created (task_id "))[0], ").")
	p.tool("update_task", map[string]any{"task_id": id, "check_steps": []any{1}})
	p.tool("update_task", map[string]any{"task_id": id, "status": "needs_you", "reason": "Check the gauge"})
	if err := p.st.AddTaskEvent(context.Background(), id, "status", "→ blocked", p.sess.ID, ""); err != nil {
		t.Fatal(err)
	}
	code, d, _ := p.do("GET", "/api/v3/tasks/"+id, nil, nil)
	if code != 200 {
		t.Fatalf("task: %d %v", code, d)
	}
	var lines []string
	for _, e := range d["events"].([]any) {
		ev := e.(map[string]any)
		if ev["text"] == "" || strings.HasPrefix(ev["text"].(string), "→") {
			t.Fatalf("event without a subject: %v", ev)
		}
		lines = append(lines, ev["text"].(string))
	}
	if got := strings.Join(lines, " | "); !strings.Contains(got, "Read it → done | Status → needs you | Status → blocked") {
		t.Fatalf("events: %s", got)
	}
}

// TestToolSchemasStayOpen: Claude Code keeps a conversation's tool schema as first sent, so every
// tool's top-level schema allows undeclared properties and its description names every parameter:
// a conversation started before a parameter was added learns it from the refreshed description and
// can pass it (docs/mod-protocol.md, "Adding a parameter").
func TestToolSchemasStayOpen(t *testing.T) {
	for _, kind := range []string{"claude", "pi", "opencode"} {
		for _, tl := range manifestFor(kind).Tools {
			if tl.InputSchema["type"] != "object" || tl.InputSchema["additionalProperties"] != true {
				t.Errorf("%s %s: the top-level schema must say additionalProperties: true, got %v", kind, tl.Name, tl.InputSchema["additionalProperties"])
			}
			props, _ := tl.InputSchema["properties"].(jobj)
			for name := range props {
				if !regexp.MustCompile(`(^|[^\w])` + regexp.QuoteMeta(name) + `([^\w]|$)`).MatchString(tl.Description) {
					t.Errorf("%s %s: the description does not name the parameter %q", kind, tl.Name, name)
				}
			}
		}
	}
}

// TestUnknownToolArgsAreIgnored: an argument the server does not know is ignored, and one it knows
// works whether or not the conversation's schema lists it (send_message's commands).
func TestUnknownToolArgsAreIgnored(t *testing.T) {
	p := newProto(t)
	o := p.tool("send_message", map[string]any{
		"body":        "Please allow this.",
		"task_status": "working",
		"commands":    []any{map[string]any{"command": "true", "description": "nothing", "later_field": 1}},
		"some_param":  map[string]any{"added": "later"},
	})
	if o["ok"] != true || !strings.Contains(o["text"].(string), "with 1 command for them to approve") {
		t.Fatalf("send with commands and an unknown key: %v", o)
	}
	o = p.tool("create_task", map[string]any{"title": "Open schemas", "priority": "high", "labels": []any{"x"}})
	if o["ok"] != true || !strings.HasPrefix(o["text"].(string), "Task created (task_id ") {
		t.Fatalf("create_task with unknown keys: %v", o)
	}
	id := strings.TrimSuffix(strings.Fields(strings.TrimPrefix(o["text"].(string), "Task created (task_id "))[0], ").")
	if o := p.tool("update_task", map[string]any{"task_id": id, "summary": "now", "eta": 3}); o["ok"] != true {
		t.Fatalf("update_task with an unknown key: %v", o)
	}
	if o := p.tool("set_session_title", map[string]any{"title": "Open", "emoji": "x"}); o["ok"] != true {
		t.Fatal(o)
	}
	for _, c := range []struct {
		tool string
		args map[string]any
	}{
		{"read_stream", map[string]any{"format": "full"}},
		{"read_thread", map[string]any{"format": "full"}},
		{"list_tasks", map[string]any{"sort": "new"}},
		{"list_threads", map[string]any{"session_id": "self", "color": "red"}},
		{"list_projects", map[string]any{"x": true}},
		{"list_sessions", map[string]any{"x": true}},
		{"search", map[string]any{"query": "Open", "fuzzy": true}},
	} {
		if o := p.tool(c.tool, c.args); o["ok"] != true {
			t.Errorf("%s with an unknown key: %v", c.tool, o)
		}
	}
}
