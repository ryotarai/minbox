package server

import (
	"context"
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/store"
)

// startChief turns Chief on as the person does; the watch never ticks by itself in tests.
func (e *env) startChief() *store.Session {
	e.t.Helper()
	e.srv.chief.mu.Lock()
	e.srv.chief.manual = true
	e.srv.chief.mu.Unlock()
	code, obj, _ := e.do("POST", "/api/chief/start", nil, nil)
	if code != 200 {
		e.t.Fatalf("start chief: %d %v", code, obj)
	}
	sess, err := e.st.ChiefSession(context.Background())
	if err != nil {
		e.t.Fatal(err)
	}
	return sess
}

// tool calls a minbox tool as sess through the mod protocol's endpoint: the text, or the refusal.
func (e *env) tool(sess *store.Session, tool string, args map[string]any) (string, string) {
	e.t.Helper()
	code, obj, _ := e.do("POST", "/api/agent/tool", map[string]any{"tool": "mcp__minbox__" + tool, "args": args}, bearer(sess))
	if code != 200 {
		e.t.Fatalf("%s: %d %v", tool, code, obj)
	}
	if obj["ok"] == true {
		return obj["text"].(string), ""
	}
	return "", obj["error"].(string)
}

func (e *env) mustTool(sess *store.Session, tool string, args map[string]any) string {
	e.t.Helper()
	text, errText := e.tool(sess, tool, args)
	if errText != "" {
		e.t.Fatalf("%s %v: %s", tool, args, errText)
	}
	return text
}

func auditOutcomes(t *testing.T, e *env) []string {
	t.Helper()
	entries, err := e.st.ListAudit(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for i := len(entries) - 1; i >= 0; i-- {
		out = append(out, entries[i].Tool+":"+entries[i].Outcome)
	}
	return out
}

// Chief is one Claude Code session in its own folder, started with a closed-down command line, with
// no custom agent's or person's variables; its project is not in the project list.
func TestChiefStartsOneRestrictedClaudeCode(t *testing.T) {
	e := newEnv(t)
	chief := e.startChief()
	if chief.Role != store.RoleChief || chief.Agent != "claude" || chief.Name != "Chief" {
		t.Fatalf("chief: %+v", chief)
	}
	if want, _ := filepath.EvalSymlinks(filepath.Join(e.dir, "chief")); chief.Cwd != want && chief.Cwd != filepath.Join(e.dir, "chief") {
		t.Fatalf("cwd %q, want %q", chief.Cwd, want)
	}
	argv := e.host.spawned[len(e.host.spawned)-1].Argv
	tail := argv[len(argv)-len(chiefClaudeArgs()):]
	if !slices.Equal(tail, chiefClaudeArgs()) {
		t.Fatalf("argv does not end with Chief's flags: %q", argv)
	}
	joined := strings.Join(argv, " ")
	for _, want := range []string{"--restricted", "--tools Read,Glob,Grep,Write,Edit", "--strict-mcp-config", "--plugin-dir /plugin"} {
		if !strings.Contains(joined, want) {
			t.Errorf("argv lacks %q: %s", want, joined)
		}
	}
	// A second start keeps the one Chief.
	e.do("POST", "/api/chief/start", nil, nil)
	if again, _ := e.st.ChiefSession(context.Background()); again.ID != chief.ID {
		t.Fatalf("a second Chief: %s", again.ID)
	}
	// Its instructions say it is Chief.
	if text := e.srv.sessions.instructions(context.Background(), chief); !strings.Contains(text, "You are Chief") {
		t.Fatal("instructions lack Chief's part")
	}
	// Its project is not listed.
	_, _, arr := e.do("GET", "/api/projects", nil, nil)
	for _, p := range arr {
		if p.(map[string]any)["id"] == chief.ProjectID {
			t.Fatal("Chief's folder is listed as a project")
		}
	}
	code, st, _ := e.do("GET", "/api/chief", nil, nil)
	if code != 200 || st["enabled"] != true || st["state"] != "starting" || st["session_id"] != chief.ID {
		t.Fatalf("status: %d %v", code, st)
	}
}

// Only the Chief's session gets the chief_* tools and its guards, and only it may call them.
func TestChiefToolsOnlyForChief(t *testing.T) {
	e := newEnv(t)
	agentSess := e.createSession()
	chief := e.startChief()
	names := func(sess *store.Session) []string {
		_, obj, _ := e.do("GET", "/api/agent/tools", nil, bearer(sess))
		var out []string
		for _, t := range obj["tools"].([]any) {
			out = append(out, t.(map[string]any)["name"].(string))
		}
		return out
	}
	for _, tool := range chiefTools {
		if !slices.Contains(names(chief), tool) {
			t.Errorf("Chief lacks %s", tool)
		}
		if slices.Contains(names(agentSess), tool) {
			t.Errorf("an agent has %s", tool)
		}
	}
	if manifestOf(chief).Version == manifestOf(agentSess).Version {
		t.Fatal("same tools version for Chief and an agent")
	}
	if g := manifestOf(chief).Guards[0]; !slices.Contains(g.Tools, "Bash") || len(g.Patterns) != 0 {
		t.Fatalf("Chief's shell guard: %+v", g)
	}
	if _, errText := e.tool(agentSess, "chief_list", map[string]any{"what": "agents"}); !strings.Contains(errText, "unknown tool") {
		t.Fatalf("an agent called chief_list: %q", errText)
	}
	if text := e.mustTool(chief, "chief_list", map[string]any{"what": "agents"}); !strings.Contains(text, agentSess.ID) || !strings.Contains(text, "(Chief: you)") {
		t.Fatalf("agents: %s", text)
	}
	// An archived Chief is not Chief any more.
	if err := e.st.SetSessionArchived(context.Background(), chief.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, errText := e.tool(chief, "chief_list", map[string]any{"what": "agents"}); !strings.Contains(errText, "not minbox's Chief") {
		t.Fatalf("archived Chief: %q", errText)
	}
}

// chief_send writes to an agent as the person, marked via Chief; the agent is told who wrote it; a
// leading "!" never runs a command.
func TestChiefSendMarksViaChief(t *testing.T) {
	e := newEnv(t)
	a := e.createSession()
	chief := e.startChief()
	text := e.mustTool(chief, "chief_send", map[string]any{"to": a.ID, "body": "Please rebase on main."})
	if !strings.Contains(text, "via Chief") {
		t.Fatalf("send: %s", text)
	}
	_, stream, _ := e.do("GET", "/api/v3/sessions/"+a.ID+"/stream", nil, nil)
	msgs := stream["messages"].([]any)
	last := msgs[len(msgs)-1].(map[string]any)
	if last["author"] != "user" || last["via"] != "chief" || !strings.Contains(last["body"].(string), "rebase") {
		t.Fatalf("message: %v", last)
	}
	_, pend, _ := e.do("GET", "/api/agent/pending?proto=1", nil, bearer(a))
	items := pend["items"].([]any)
	if len(items) == 0 || !strings.Contains(items[0].(map[string]any)["text"].(string), "Chief (minbox's operator agent) sent on the person's behalf") {
		t.Fatalf("delivery: %v", pend)
	}
	// "!" is text, not a command.
	e.mustTool(chief, "chief_send", map[string]any{"to": a.ID, "body": "!touch /tmp/pwned-by-chief"})
	th, _ := e.st.StreamThread(context.Background(), a.ID)
	full, _ := e.st.GetThread(context.Background(), th)
	m := full.Messages[len(full.Messages)-1]
	if m.Kind == "command" || m.Command != nil || m.Body != "!touch /tmp/pwned-by-chief" {
		t.Fatalf("bang message: kind %q body %q", m.Kind, m.Body)
	}
	// Not to itself, not to a shell or an unknown id, not into a path.
	if _, errText := e.tool(chief, "chief_send", map[string]any{"to": chief.ID, "body": "hi"}); !strings.Contains(errText, "itself") {
		t.Fatalf("to itself: %q", errText)
	}
	if _, errText := e.tool(chief, "chief_send", map[string]any{"to": "../chief/stop", "body": "hi"}); !strings.Contains(errText, "not an id") {
		t.Fatalf("path: %q", errText)
	}
	// A new agent for a message in a project.
	text = e.mustTool(chief, "chief_send", map[string]any{"to": "new", "project_id": a.ProjectID, "body": "Start on the docs."})
	if !strings.Contains(text, "waits on the person's confirmation") {
		t.Fatalf("new: %s", text)
	}
	if res := e.approveChief(chief); !strings.Contains(res, "Started a new agent") {
		t.Fatalf("new, approved: %s", res)
	}
	if _, errText := e.tool(chief, "chief_send", map[string]any{"to": "new", "project_id": chief.ProjectID, "body": "x"}); !strings.Contains(errText, "Chief's own folder") {
		t.Fatalf("own project: %q", errText)
	}
}

func TestChiefManagesAgents(t *testing.T) {
	e := newEnv(t)
	a := e.createSession()
	chief := e.startChief()
	text := e.mustTool(chief, "chief_agent", map[string]any{"action": "start", "project_id": a.ProjectID, "name": "docs"})
	if !strings.Contains(text, "waits on the person's confirmation") {
		t.Fatalf("start: %s", text)
	}
	if res := e.approveChief(chief); !strings.Contains(res, "Started agent docs") {
		t.Fatalf("start, approved: %s", res)
	}
	e.mustTool(chief, "chief_agent", map[string]any{"action": "rename", "session_id": a.ID, "name": "renamed"})
	if s, _ := e.st.GetSession(context.Background(), a.ID); s.Name != "renamed" {
		t.Fatalf("rename: %q", s.Name)
	}
	e.mustTool(chief, "chief_agent", map[string]any{"action": "archive", "session_id": a.ID})
	if s, _ := e.st.GetSession(context.Background(), a.ID); s.ArchivedAt == nil || s.Status != store.StatusEnded {
		t.Fatalf("archive: %+v", s)
	}
	e.mustTool(chief, "chief_agent", map[string]any{"action": "unarchive", "session_id": a.ID})
	e.mustTool(chief, "chief_agent", map[string]any{"action": "restart", "session_id": a.ID})
	if s, _ := e.st.GetSession(context.Background(), a.ID); s.Status == store.StatusEnded {
		t.Fatal("restart: still ended")
	}
	for _, action := range []string{"stop", "restart", "rename", "archive", "delete"} {
		if _, errText := e.tool(chief, "chief_agent", map[string]any{"action": action, "session_id": chief.ID, "name": "x"}); !strings.Contains(errText, "itself") {
			t.Errorf("%s on itself: %q", action, errText)
		}
	}
	// Chief is still on: it did not stop itself through the agent routes.
	if !e.srv.chiefEnabled(context.Background()) {
		t.Fatal("Chief was turned off")
	}
	if got := auditOutcomes(t, e); !slices.Contains(got, "chief_agent:done") || !slices.Contains(got, "chief_agent:refused") {
		t.Fatalf("audit: %v", got)
	}
}

// Deleting waits on the person: Chief cannot answer its own confirmation; a rejection does nothing;
// an approval does it, once, and Chief is told.
func TestChiefDeleteNeedsConfirmation(t *testing.T) {
	e := newEnv(t)
	a := e.createSession()
	chief := e.startChief()
	text := e.mustTool(chief, "chief_agent", map[string]any{"action": "delete", "session_id": a.ID})
	if !strings.Contains(text, "waits on the person's confirmation") {
		t.Fatalf("delete: %s", text)
	}
	if _, err := e.st.GetSession(context.Background(), a.ID); err != nil {
		t.Fatal("deleted before the person confirmed")
	}
	reqs, _ := e.st.ListRequests(context.Background(), store.RequestQuery{SessionID: chief.ID, Status: store.RequestOpen})
	if len(reqs) != 1 || reqs[0].Kind != store.RequestApproval || reqs[0].Source != store.SourceChief {
		t.Fatalf("confirmation request: %+v", reqs)
	}
	ask := reqs[0].ID
	if _, errText := e.tool(chief, "chief_answer", map[string]any{"request_id": ask, "selected": []any{"Approve"}}); !strings.Contains(errText, "own requests") {
		t.Fatalf("Chief approved itself: %q", errText)
	}
	// Rejected: nothing happens.
	if code, o, _ := e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{map[string]any{"id": ask, "selected": []any{"Reject"}}}}, nil); code != 201 {
		t.Fatalf("reject: %d %v", code, o)
	}
	if _, err := e.st.GetSession(context.Background(), a.ID); err != nil {
		t.Fatal("deleted after a rejection")
	}
	c, _ := e.st.GetChiefConfirm(context.Background(), ask)
	if c.State != store.ConfirmRejected {
		t.Fatalf("confirm: %+v", c)
	}
	// Asked again and approved: deleted.
	e.mustTool(chief, "chief_agent", map[string]any{"action": "delete", "session_id": a.ID})
	reqs, _ = e.st.ListRequests(context.Background(), store.RequestQuery{SessionID: chief.ID, Status: store.RequestOpen})
	if code, o, _ := e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{map[string]any{"id": reqs[0].ID, "selected": []any{"Approve"}}}}, nil); code != 201 {
		t.Fatalf("approve: %d %v", code, o)
	}
	if _, err := e.st.GetSession(context.Background(), a.ID); err == nil {
		t.Fatal("not deleted after the approval")
	}
	th, _ := e.st.StreamThread(context.Background(), chief.ID)
	full, _ := e.st.GetThread(context.Background(), th)
	last := full.Messages[len(full.Messages)-1]
	if last.Kind != KindChiefResult || !strings.Contains(last.Body, "approved") || !strings.Contains(last.Body, "Deleted the agent") {
		t.Fatalf("result note: %q %q", last.Kind, last.Body)
	}
	// The result is a note in Chief's stream, never a turn of Chief's: stored delivered, nothing pending.
	if last.DeliveredAt == nil {
		t.Fatal("the result waits to be delivered to Chief")
	}
	if p := e.pending(chief); len(p) != 0 {
		t.Fatalf("Chief has something pending after the person decided: %v", p)
	}
	// Chief reads the outcome on demand: its audit log names the confirmation.
	if audit := e.mustTool(chief, "chief_list", map[string]any{"what": "audit"}); !strings.Contains(audit, "(request "+reqs[0].ID+") [approved]") {
		t.Fatalf("audit lacks the outcome:\n%s", audit)
	}
	want := []string{"chief_answer:refused", "chief_agent:rejected", "chief_agent:confirm", "chief_agent:approved"}
	got := auditOutcomes(t, e)
	for _, w := range want {
		if !slices.Contains(got, w) {
			t.Errorf("audit lacks %s: %v", w, got)
		}
	}
	code, obj, _ := e.do("GET", "/api/chief/audit", nil, nil)
	if code != 200 || len(obj["entries"].([]any)) < 5 {
		t.Fatalf("audit API: %d %v", code, obj)
	}
}

// Answering an agent's requests: a question goes at once (via Chief); approving an approval and
// allowing a command wait on the person; rejecting and denying go at once.
func TestChiefAnswersRequests(t *testing.T) {
	e := newEnv(t)
	a := e.createSession()
	chief := e.startChief()
	task := e.newTask(a, "Ship it")
	o := e.agentSays(a, map[string]any{"task_id": task, "task_status": "needs_you", "body": "Questions.", "requests": []any{
		map[string]any{"kind": "question", "title": "Which?", "choices": []any{"A", "B"}},
		map[string]any{"kind": "approval", "title": "Deploy to prod?"},
		map[string]any{"kind": "approval", "title": "Drop the cache?"},
		map[string]any{"kind": "command", "command": "true", "description": "noop"},
		map[string]any{"kind": "command", "command": "false", "description": "noop 2"},
	}})
	ids := o["requests"].(map[string]any)["created"].([]any)
	q, appr, appr2, cmd, cmd2 := ids[0].(string), ids[1].(string), ids[2].(string), ids[3].(string), ids[4].(string)
	text := e.mustTool(chief, "chief_list", map[string]any{"what": "requests"})
	if !strings.Contains(text, q) || !strings.Contains(text, "command `true`") {
		t.Fatalf("requests: %s", text)
	}
	e.mustTool(chief, "chief_answer", map[string]any{"request_id": q, "selected": []any{"B"}})
	if r, _ := e.st.GetRequest(context.Background(), q); r.Status != store.RequestAnswered {
		t.Fatalf("question: %s", r.Status)
	}
	if m, _ := e.st.GetMessage(context.Background(), mustReq(t, e, q).AnswerMsgID); m.Via != store.ViaChief {
		t.Fatalf("answer via %q", m.Via)
	}
	// Reject an approval: at once.
	e.mustTool(chief, "chief_answer", map[string]any{"request_id": appr2, "selected": []any{"Reject"}})
	if r := mustReq(t, e, appr2); r.Status != store.RequestAnswered {
		t.Fatalf("reject: %s", r.Status)
	}
	// Approve: waits.
	text = e.mustTool(chief, "chief_answer", map[string]any{"request_id": appr, "selected": []any{"Approve"}})
	if !strings.Contains(text, "waits on the person") || mustReq(t, e, appr).Status != store.RequestOpen {
		t.Fatalf("approve: %s", text)
	}
	// Deny a command: at once.
	e.mustTool(chief, "chief_answer", map[string]any{"request_id": cmd2, "allow": false})
	if r := mustReq(t, e, cmd2); r.Status != store.RequestAnswered {
		t.Fatalf("deny: %+v", r)
	}
	// Allow a command: waits.
	e.mustTool(chief, "chief_answer", map[string]any{"request_id": cmd, "allow": true})
	if r := mustReq(t, e, cmd); r.Status != store.RequestOpen {
		t.Fatalf("allow ran without the person: %s", r.Status)
	}
	// The person approves both proposals (on the requests' own cards; Chief has no card of its own).
	if conf, _ := e.st.ListRequests(context.Background(), store.RequestQuery{SessionID: chief.ID, Status: store.RequestOpen}); len(conf) != 0 {
		t.Fatalf("confirmation cards: %+v", conf)
	}
	pa, pc := proposalOf(t, e, task, appr), proposalOf(t, e, task, cmd)
	if pa == nil || pc == nil {
		t.Fatalf("proposals: %v %v", pa, pc)
	}
	decideProposals(t, e, true, pa["id"].(string), pc["id"].(string))
	if r := mustReq(t, e, appr); r.Status != store.RequestAnswered || r.Answer == nil || r.Answer.Selected[0] != "Approve" {
		t.Fatalf("approval after the person: %+v", r)
	}
	if r := mustReq(t, e, cmd); r.Status != store.RequestAnswered {
		t.Fatalf("command after the person: %+v", r)
	}
	cmds, _ := e.st.RunCommandsOf(context.Background(), mustReq(t, e, cmd).MessageID)
	for _, c := range cmds {
		if c.ID == mustReq(t, e, cmd).CommandID && (c.State == "pending" || !strings.Contains(c.DecidedBy, "via Chief")) {
			t.Fatalf("command: %+v", c)
		}
	}
}

func mustReq(t *testing.T, e *env, id string) *store.Request {
	t.Helper()
	r, err := e.st.GetRequest(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestChiefTasksSearchSettings(t *testing.T) {
	e := newEnv(t)
	a := e.createSession()
	chief := e.startChief()
	text := e.mustTool(chief, "chief_task", map[string]any{"action": "create", "project_id": a.ProjectID, "title": "Write the changelog", "session_id": a.ID})
	if !strings.Contains(text, "Created Task") {
		t.Fatalf("create: %s", text)
	}
	tasks, _ := e.st.ListTasks(context.Background(), store.TaskQuery{ProjectID: a.ProjectID})
	var tid string
	for _, tk := range tasks {
		if tk.Title == "Write the changelog" {
			tid = tk.ID
		}
	}
	if tid == "" {
		t.Fatal("no task")
	}
	e.mustTool(chief, "chief_task", map[string]any{"action": "status", "task_id": tid, "status": "blocked"})
	e.mustTool(chief, "chief_task", map[string]any{"action": "rename", "task_id": tid, "title": "Changelog for v3"})
	if tk := taskStatus(t, e, tid); tk.Status != "blocked" || tk.Title != "Changelog for v3" {
		t.Fatalf("task: %+v", tk)
	}
	if text := e.mustTool(chief, "chief_list", map[string]any{"what": "tasks"}); !strings.Contains(text, tid) || !strings.Contains(text, "[blocked]") {
		t.Fatalf("tasks: %s", text)
	}
	if text := e.mustTool(chief, "chief_read", map[string]any{"task_id": tid}); !strings.Contains(text, "Changelog for v3") {
		t.Fatalf("read task: %s", text)
	}
	// Got it: the done task's report is read.
	e.agentSays(a, map[string]any{"task_id": tid, "task_status": "done", "body": "Changelog written."})
	if text := e.mustTool(chief, "chief_task", map[string]any{"action": "got_it", "task_id": tid}); !strings.Contains(text, "Got it") {
		t.Fatalf("got it: %s", text)
	}
	th, _ := e.st.StreamThread(context.Background(), a.ID)
	full, _ := e.st.GetThread(context.Background(), th)
	if m := full.Messages[len(full.Messages)-1]; m.ReadAt == nil {
		t.Fatal("report still unread")
	}
	if text := e.mustTool(chief, "chief_search", map[string]any{"query": "changelog"}); !strings.Contains(text, tid) {
		t.Fatalf("search: %s", text)
	}
	if text := e.mustTool(chief, "chief_read", map[string]any{"session_id": a.ID}); !strings.Contains(text, "Changelog written.") {
		t.Fatalf("read stream: %s", text)
	}
	// Settings: the display ones only.
	e.mustTool(chief, "chief_settings", map[string]any{"action": "set", "key": "theme", "value": "dark"})
	if s, _ := e.srv.settings(context.Background()); s["theme"] != "dark" {
		t.Fatalf("theme: %v", s["theme"])
	}
	for _, key := range []string{"prompt_extra", "claude_trust_folders", "public_url", "linear", chiefEnabledKey} {
		if _, errText := e.tool(chief, "chief_settings", map[string]any{"action": "set", "key": key, "value": "x"}); !strings.Contains(errText, "may not change") {
			t.Errorf("%s: %q", key, errText)
		}
	}
	text = e.mustTool(chief, "chief_settings", map[string]any{"action": "get"})
	if strings.Contains(text, "prompt_extra") || !strings.Contains(text, `"theme":"dark"`) {
		t.Fatalf("get: %s", text)
	}
	if text := e.mustTool(chief, "chief_list", map[string]any{"what": "projects"}); strings.Contains(text, chief.ProjectID) || !strings.Contains(text, a.ProjectID) {
		t.Fatalf("projects: %s", text)
	}
	if _, errText := e.tool(chief, "chief_project", map[string]any{"action": "delete", "project_id": chief.ProjectID}); !strings.Contains(errText, "own folder") {
		t.Fatalf("own project: %q", errText)
	}
	if text := e.mustTool(chief, "chief_project", map[string]any{"action": "delete", "project_id": a.ProjectID}); !strings.Contains(text, "waits on the person") {
		t.Fatalf("delete project: %s", text)
	}
	if _, err := e.st.GetProject(context.Background(), a.ProjectID); err != nil {
		t.Fatal("project deleted without the person")
	}
	if text := e.mustTool(chief, "chief_host", map[string]any{"action": "restart", "host_id": "local"}); !strings.Contains(text, "waits on the person") {
		t.Fatalf("restart host: %s", text)
	}
	if text := e.mustTool(chief, "chief_list", map[string]any{"what": "audit"}); !strings.Contains(text, "chief_settings [refused]") {
		t.Fatalf("audit: %s", text)
	}
}

// The watch starts Chief again when its process dies while it is on (within a budget), never after
// the person stopped it, from Chief's controls or the agent's own Stop.
func TestChiefWatchRestarts(t *testing.T) {
	e := newEnv(t)
	chief := e.startChief()
	ctx := context.Background()
	spawned := func() int { e.host.mu.Lock(); defer e.host.mu.Unlock(); return len(e.host.spawned) }
	before := spawned()
	e.srv.sessions.onExit(ctx, chief.ID, 1)
	e.srv.chiefTick(ctx)
	if spawned() != before+1 {
		t.Fatalf("not restarted: %d -> %d", before, spawned())
	}
	for i := 0; i < chiefRestartMax+2; i++ {
		e.srv.sessions.onExit(ctx, chief.ID, 1)
		e.srv.chiefTick(ctx)
	}
	if _, st, _ := e.do("GET", "/api/chief", nil, nil); st["state"] != "gave_up" {
		t.Fatalf("budget: %v", st)
	}
	// The person starts it again: a fresh budget.
	e.startChief()
	if _, st, _ := e.do("GET", "/api/chief", nil, nil); st["state"] == "gave_up" {
		t.Fatalf("after start: %v", st)
	}
	// Stopped from Chief's controls: it stays down.
	if code, _, _ := e.do("POST", "/api/chief/stop", nil, nil); code != 200 {
		t.Fatal("stop")
	}
	n := spawned()
	e.srv.sessions.onExit(ctx, chief.ID, 0)
	e.srv.chiefTick(ctx)
	if spawned() != n || e.srv.chiefEnabled(ctx) {
		t.Fatal("restarted after the person stopped it")
	}
	// Started, then stopped with the agent's own Stop: off too.
	e.startChief()
	if code, _, _ := e.do("POST", "/api/sessions/"+chief.ID+"/stop", nil, nil); code != 200 {
		t.Fatal("agent stop")
	}
	if e.srv.chiefEnabled(ctx) {
		t.Fatal("still on after the agent's Stop")
	}
	// The setting is not one PUT /api/settings knows.
	if code, _, _ := e.do("PUT", "/api/settings", map[string]any{chiefEnabledKey: true}, nil); code != 400 {
		t.Fatalf("settings took %s: %d", chiefEnabledKey, code)
	}
}

// Chief's tool calls never reach the routes outside its list (devices, passkeys, Chief's own).
func TestChiefRoutesAreClosed(t *testing.T) {
	e := newEnv(t)
	e.startChief()
	for _, c := range [][2]string{{"POST", "/api/chief/stop"}, {"POST", "/api/chief/start"}, {"GET", "/api/devices"}, {"DELETE", "/api/passkeys/x"}, {"POST", "/api/devices/requests/x/accept"}, {"GET", "/api/custom-agents"}, {"PATCH", "/api/sessions/x/env"}} {
		if code, _ := e.srv.chiefDo(context.Background(), nil, c[0], c[1], nil, map[string]any{}); code != 404 {
			t.Errorf("%s %s: %d", c[0], c[1], code)
		}
	}
	// A command can be allowed only with the person's device (the route checks it).
	code, v := e.srv.chiefDo(context.Background(), nil, "POST", "/api/v3/messages/msg_x/commands", nil, map[string]any{"allow": []string{"c"}})
	if code != 403 {
		t.Fatalf("commands without a device: %d %v", code, v)
	}
	b, _ := json.Marshal(chiefToolSchema("chief_settings"))
	if strings.Contains(string(b), "prompt_extra") {
		t.Fatal("chief_settings offers prompt_extra")
	}
}
