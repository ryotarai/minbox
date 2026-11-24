package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/ryotarai/minbox/internal/devices"
	"github.com/ryotarai/minbox/internal/question"
	"github.com/ryotarai/minbox/internal/store"
)

// Chief's tools (chief.go). Only the Chief's session gets them (manifestOf) and only it may call
// them (runTool). Each call runs one of the web app's own handlers in-process (chiefDo) through a
// mux that holds only the routes listed in chiefRoutes, with the context marked via=chief (the
// person's messages it writes say "via Chief") and with no paired-device trust (so the routes that
// need the person's own browser refuse it). Deleting, restarting the terminal host, approving an
// agent's approval and allowing an agent's command wait on the person's confirmation (chiefAsk).
// Every call is written to the audit log.

var chiefTools = []string{"chief_list", "chief_read", "chief_send", "chief_agent", "chief_task", "chief_answer", "chief_search", "chief_project", "chief_host", "chief_settings"}

func isChiefTool(name string) bool { return slices.Contains(chiefTools, name) }

func sp(desc string) jobj { return jobj{"type": "string", "description": desc} }

func enumProp(desc string, values ...string) jobj {
	return jobj{"type": "string", "enum": values, "description": desc}
}

func chiefSchema(props jobj, required ...string) jobj {
	s := jobj{"type": "object", "properties": props, "additionalProperties": true}
	if len(required) > 0 {
		s["required"] = required
	}
	return s
}

var chiefDescription = map[string]string{
	"chief_list":     "Chief: list what minbox has, as the person sees it in the web app. what: projects, agents (every agent, its status, project and title), tasks (every project's open tasks; include_done for the recently done), requests (the open asks of agents to the person), hosts (the terminal hosts), audit (your own audit log). Filters: project_id, session_id (requests), status (tasks), archived (projects, agents), limit.",
	"chief_read":     "Chief: read one agent's stream (session_id; limit, before for older messages) or one task with its messages and timeline (task_id).",
	"chief_send":     "Chief: write to an agent for the person. to: an agent's session_id; \"new\" starts a new agent in project_id for the message (agent, name optional); \"auto\" lets minbox pick one of project_id's agents. body: the message; task_id: the task it is about (optional). The message is marked \"via Chief\" in the agent's stream and the agent is told it comes from you. action cancel with message_id takes back a message not delivered yet.",
	"chief_agent":    "Chief: manage an agent. action: start (a new agent in project_id; agent claude|pi|opencode and name optional), stop, restart (resumes its conversation), rename (name), archive (stops it first), unarchive, delete (waits on the person's confirmation). Not on yourself.",
	"chief_task":     "Chief: manage a task. action: create (project_id, title; kind task|goal, criteria, session_id to give it to an agent, autonomous), status (task_id, status working|needs_you|blocked|done), rename (task_id, title), update (task_id; summary, kind, criteria, parent_id), got_it (task_id: mark its unread finished-work report read, the Inbox's Got it), unread (message_ids: mark agent messages unread again), move_message (message_id to task_id), move_reply (an agent reply message_id and the messages it answered, to task_id or to a new task named title), auto (task_id; run start|pause|resume|stop: a goal's autonomous run).",
	"chief_answer":   "Chief: answer an agent's open request for the person (chief_list what=requests lists them). request_id, and: a question: selected (labels), other, text (a text question), note; an action: selected [\"Done\"] or [\"Can't do it\"]; skip: true to skip it. An approval: selected [\"Approve\"] or [\"Reject\"]; a command: allow true or false. Approving an approval and allowing a command wait on the person's confirmation (minbox asks them; you get the outcome in a later message); rejecting, denying and every other answer go at once.",
	"chief_search":   "Chief: search every project's tasks and messages (query; project_id to narrow it).",
	"chief_project":  "Chief: manage a project. action: create (dir; name, host_id optional), update (project_id; name, pinned, default_agent claude|pi|opencode|\"\", emoji for its icon), archive, unarchive, delete (waits on the person's confirmation; deletes its agents and their conversations).",
	"chief_host":     "Chief: a terminal host. action: retry (connect again now), restart (this machine's host: every agent on it stops and resumes; waits on the person's confirmation). host_id from chief_list what=hosts.",
	"chief_settings": "Chief: the person's minbox settings. action get reads them; action set with key and value changes one of: " + strings.Join(chiefSettingKeys, ", ") + ". Security settings, the agents' extra instructions, integrations, notifications, devices and passkeys are not yours to change: tell the person where to change them.",
}

func chiefToolSchema(tool string) jobj {
	switch tool {
	case "chief_list":
		return chiefSchema(jobj{
			"what":         enumProp("What to list.", "projects", "agents", "tasks", "requests", "hosts", "audit"),
			"project_id":   sp("Only this project (agents, tasks, requests)."),
			"session_id":   sp("Only this agent's (requests)."),
			"status":       enumProp("Tasks of this status only.", "working", "needs_you", "blocked", "done"),
			"include_done": jobj{"type": "boolean", "description": "Tasks: the recently done too."},
			"archived":     jobj{"type": "boolean", "description": "Projects, agents: the archived ones too."},
			"limit":        jobj{"type": "number", "description": "At most this many (default 100)."},
		}, "what")
	case "chief_read":
		return chiefSchema(jobj{
			"session_id": sp("The agent whose stream to read."),
			"task_id":    sp("The task to read."),
			"limit":      jobj{"type": "number", "description": "Stream: the newest this many messages (default 30, at most 200)."},
			"before":     sp("Stream: messages before this message id (older ones)."),
		})
	case "chief_send":
		return chiefSchema(jobj{
			"to":         sp("An agent's session_id, \"new\" (a new agent in project_id) or \"auto\" (minbox picks one of project_id's agents)."),
			"body":       sp("The message (Markdown)."),
			"task_id":    sp("The task it is about (optional)."),
			"project_id": sp("With to new or auto: the project."),
			"agent":      enumProp("With to new: the coding agent (default: the project's).", "claude", "pi", "opencode"),
			"name":       sp("With to new: the new agent's name."),
			"action":     enumProp("send (default) or cancel.", "send", "cancel"),
			"message_id": sp("With action cancel: the message to take back."),
		})
	case "chief_agent":
		return chiefSchema(jobj{
			"action":     enumProp("What to do.", "start", "stop", "restart", "rename", "archive", "unarchive", "delete"),
			"session_id": sp("The agent (every action but start)."),
			"project_id": sp("start: the project."),
			"agent":      enumProp("start: the coding agent (default: the project's).", "claude", "pi", "opencode"),
			"name":       sp("start, rename: the name."),
		}, "action")
	case "chief_task":
		return chiefSchema(jobj{
			"action":      enumProp("What to do.", "create", "status", "rename", "update", "got_it", "unread", "move_message", "move_reply", "auto"),
			"task_id":     sp("The task (most actions); move_message, move_reply: the task to move to."),
			"project_id":  sp("create: the project."),
			"title":       sp("create, rename: the title; move_reply: a new task's title."),
			"status":      enumProp("status: the new status.", "working", "needs_you", "blocked", "done"),
			"summary":     sp("update: one line on what is being done now."),
			"kind":        enumProp("create, update: task or goal.", "task", "goal"),
			"criteria":    criteriaSchema(),
			"parent_id":   sp("update: the goal it serves (\"\" for none)."),
			"session_id":  sp("create: the agent to give it to."),
			"autonomous":  jobj{"type": "boolean", "description": "create a goal: start its autonomous run."},
			"message_id":  sp("move_message, move_reply: the message."),
			"message_ids": jobj{"type": "array", "items": jobj{"type": "string"}, "description": "unread: the agent messages."},
			"run":         enumProp("auto: what to do with the goal's run.", "start", "pause", "resume", "stop"),
		}, "action")
	case "chief_answer":
		return chiefSchema(jobj{
			"request_id": sp("The request (chief_list what=requests)."),
			"selected":   jobj{"type": "array", "items": jobj{"type": "string"}, "description": "The chosen labels."},
			"other":      sp("A question: an answer of your own instead of the choices."),
			"text":       sp("A text question: the answer."),
			"note":       sp("A note with the answer."),
			"skip":       jobj{"type": "boolean", "description": "Skip it: the agent goes on with its own judgment."},
			"allow":      jobj{"type": "boolean", "description": "A command: allow (true, waits on the person) or deny (false)."},
		}, "request_id")
	case "chief_search":
		return chiefSchema(jobj{"query": sp("Words to find."), "project_id": sp("Only this project.")}, "query")
	case "chief_project":
		return chiefSchema(jobj{
			"action":        enumProp("What to do.", "create", "update", "archive", "unarchive", "delete"),
			"project_id":    sp("The project (every action but create)."),
			"dir":           sp("create: the folder (absolute, or ~/...)."),
			"name":          sp("create, update: the name."),
			"host_id":       sp("create: the host (default this machine)."),
			"pinned":        jobj{"type": "boolean", "description": "update: pin it."},
			"default_agent": jobj{"type": "string", "description": "update: claude, pi, opencode, or \"\" for the setting's."},
			"emoji":         sp("update: an emoji for its icon."),
		}, "action")
	case "chief_host":
		return chiefSchema(jobj{"action": enumProp("What to do.", "retry", "restart"), "host_id": sp("The host.")}, "action", "host_id")
	case "chief_settings":
		return chiefSchema(jobj{"action": enumProp("get or set.", "get", "set"), "key": enumProp("set: the setting.", chiefSettingKeys...), "value": jobj{"description": "set: its new value (string, number, boolean or object, as the setting takes)."}}, "action")
	}
	return chiefSchema(jobj{})
}

// chiefSettingKeys are the settings Chief may change: how the app looks and behaves for the person.
// Not: prompt_extra (every agent's instructions, its own included), claude_trust_folders, public_url,
// linear (who may reach agents), onboarded, and Chief's own (not a setting at all).
var chiefSettingKeys = []string{"theme", "text_size", "notifications", "sound", "tab_count", "single_key", "decision_mode", "reply_suggestions", "default_agent", "orchestrator_prompt", "list"}

// chiefManifestTools are Chief's tools as a host registers them (prefix: Pi's and OpenCode's names).
func chiefManifestTools(prefix string) []modTool {
	out := make([]modTool, 0, len(chiefTools))
	for _, t := range chiefTools {
		out = append(out, modTool{Name: prefix + t, Description: chiefDescription[t], InputSchema: chiefToolSchema(t)})
	}
	return out
}

// ---- calling the web app's handlers ----

// chiefRoutes is the mux of the web app's routes Chief's tools call: nothing else is reachable.
func (s *Server) chiefRoutes() *http.ServeMux {
	s.chief.muxOnce.Do(func() {
		mux := http.NewServeMux()
		for _, rt := range []struct {
			pattern string
			h       http.HandlerFunc
		}{
			{"GET /api/projects", s.listProjects},
			{"POST /api/projects", s.createProject},
			{"PATCH /api/projects/{id}", s.patchProject},
			{"DELETE /api/projects/{id}", s.deleteProject},
			{"POST /api/projects/{id}/archive", s.archiveProject(true)},
			{"POST /api/projects/{id}/unarchive", s.archiveProject(false)},
			{"PUT /api/projects/{id}/icon", s.putProjectIcon},
			{"GET /api/hosts", s.listHosts},
			{"POST /api/hosts/{id}/retry", s.retryHost},
			{"POST /api/hosts/{id}/restart", s.restartHost},
			{"GET /api/sessions", s.listSessions},
			{"POST /api/sessions", s.createSession},
			{"PATCH /api/sessions/{id}", s.updateSession},
			{"DELETE /api/sessions/{id}", s.deleteSession},
			{"POST /api/sessions/{id}/restart", s.restartSession},
			{"POST /api/sessions/{id}/stop", s.stopSession},
			{"POST /api/sessions/{id}/archive", s.archiveSession},
			{"POST /api/sessions/{id}/unarchive", s.unarchiveSession},
			{"POST /api/messages/{id}/cancel", s.cancelMessage},
			{"GET /api/v3/board", s.v3Board},
			{"GET /api/v3/tasks/{id}", s.v3Task},
			{"PATCH /api/v3/tasks/{id}", s.v3PatchTask},
			{"POST /api/v3/tasks", s.v3CreateTask},
			{"POST /api/v3/tasks/{id}/auto", s.v3Auto},
			{"GET /api/v3/sessions/{id}/stream", s.v3Stream},
			{"POST /api/v3/sessions/{id}/messages", s.v3Send},
			{"POST /api/v3/new", s.v3New},
			{"PUT /api/v3/messages/{id}/task", s.v3SetTask},
			{"POST /api/v3/messages/{id}/move", s.v3Move},
			{"POST /api/v3/messages/{id}/commands", s.decideRunCommands},
			{"GET /api/v3/requests", s.v3ListRequests},
			{"POST /api/v3/requests/answer", s.v3AnswerRequests},
			{"POST /api/v3/read", s.v3Read},
			{"POST /api/v3/unread", s.v3Unread},
			{"GET /api/v3/search", s.v3Search},
			{"GET /api/settings", s.getSettings},
			{"PUT /api/settings", s.putSettings},
		} {
			mux.HandleFunc(rt.pattern, rt.h)
		}
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { httpError(w, 404, "not a route Chief may call") })
		s.chief.mux = mux
	})
	return s.chief.mux
}

// chiefDo calls one of chiefRoutes in-process as Chief: the person's messages it stores are marked
// via Chief. dev is the person's paired device when they confirmed the call (nil: Chief alone).
func (s *Server) chiefDo(ctx context.Context, dev *devices.Device, method, path string, q url.Values, body any) (int, any) {
	ctx = store.WithVia(ctx, store.ViaChief)
	t := trust{}
	if dev != nil {
		t = trust{via: "device", device: dev}
	}
	ctx = context.WithValue(ctx, deviceKey, t)
	var rd *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	} else {
		rd = bytes.NewReader(nil)
	}
	u := &url.URL{Path: path, RawQuery: q.Encode()}
	req, err := http.NewRequestWithContext(ctx, method, u.String(), rd)
	if err != nil {
		return 500, jobj{"error": err.Error()}
	}
	req.Host = "localhost"
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	s.chiefRoutes().ServeHTTP(rec, req)
	var out any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

var chiefIDRe = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,128}$`)

// chiefID checks an id Chief passed before it goes into a path.
func chiefID(e jobj, key string) (string, string) {
	v := argStr(e, key)
	if v == "" {
		return "", key + " is required."
	}
	if !chiefIDRe.MatchString(v) {
		return "", key + " is not an id: " + cut(v, 60)
	}
	return v, ""
}

// ---- running a call ----

// chiefResult is a call's outcome: the text Chief reads (or the refusal), and the audit outcome.
type chiefResult struct {
	text, err, outcome, confirm string
}

func done(text string) chiefResult { return chiefResult{text: text, outcome: store.AuditDone} }

func refused(why string) chiefResult {
	return chiefResult{err: "minbox: " + why, outcome: store.AuditRefused}
}

func bad(why string) chiefResult { return chiefResult{err: why, outcome: store.AuditFailed} }

// chiefTool runs one of Chief's tools as sess (the Chief) and writes it to the audit log.
func (s *Server) chiefTool(ctx context.Context, sess *store.Session, tool string, e jobj) (string, string) {
	var res chiefResult
	if sess.Role != store.RoleChief {
		return "", "minbox: unknown tool " + tool
	}
	if live, err := s.store.ChiefSession(ctx); err != nil || live.ID != sess.ID {
		res = refused("this session is not minbox's Chief any more.")
	} else {
		res = s.chiefRun(ctx, sess, tool, e)
	}
	detail := res.text
	if res.err != "" {
		detail = res.err
	}
	_ = s.store.AddAudit(ctx, store.AuditEntry{SessionID: sess.ID, Tool: tool, Args: auditArgs(e), Outcome: res.outcome, Detail: cut(squash(detail), 500), ConfirmID: res.confirm})
	s.hub.publish(Event{Type: "chief_audit"})
	return res.text, res.err
}

// auditArgs is a call's arguments for the audit log (long strings cut).
func auditArgs(e jobj) json.RawMessage {
	c := jobj{}
	for k, v := range e {
		if str, ok := v.(string); ok && len(str) > 400 {
			v = cut(str, 400) + "…"
		}
		c[k] = v
	}
	b, err := json.Marshal(c)
	if err != nil {
		return json.RawMessage("{}")
	}
	return b
}

func (s *Server) chiefRun(ctx context.Context, chief *store.Session, tool string, e jobj) chiefResult {
	call := func(method, path string, q url.Values, body any) (any, string) {
		status, v := s.chiefDo(ctx, nil, method, path, q, body)
		if status < 200 || status > 299 {
			return nil, failText(status, v)
		}
		return v, ""
	}
	run := func(method, path string, q url.Values, body any, ok func(v any) string) chiefResult {
		v, fail := call(method, path, q, body)
		if fail != "" {
			return bad(fail)
		}
		return done(ok(v))
	}
	switch tool {
	case "chief_list":
		return s.chiefList(ctx, chief, e, call)
	case "chief_read":
		if id := argStr(e, "task_id"); id != "" {
			id, msg := chiefID(e, "task_id")
			if msg != "" {
				return bad(msg)
			}
			return run("GET", "/api/v3/tasks/"+id, nil, nil, chiefTaskText)
		}
		id, msg := chiefID(e, "session_id")
		if msg != "" {
			return bad("session_id or task_id is required.")
		}
		q := url.Values{}
		n := int(numOr(e["limit"], 30))
		q.Set("limit", strconv.Itoa(max(1, min(n, 200))))
		if b := argStr(e, "before"); b != "" {
			q.Set("before", b)
		}
		return run("GET", "/api/v3/sessions/"+id+"/stream", q, nil, chiefStreamText)
	case "chief_send":
		return s.chiefSend(ctx, chief, e, run)
	case "chief_agent":
		return s.chiefAgent(ctx, chief, e, call, run)
	case "chief_task":
		return s.chiefTask(ctx, chief, e, call, run)
	case "chief_answer":
		return s.chiefAnswer(ctx, chief, e, run)
	case "chief_search":
		q := argStr(e, "query")
		if q == "" {
			return bad("query is required.")
		}
		vals := url.Values{"q": {q}}
		if p := argStr(e, "project_id"); p != "" {
			vals.Set("project", p)
		}
		return run("GET", "/api/v3/search", vals, nil, chiefSearchText)
	case "chief_project":
		return s.chiefProject(ctx, chief, e, run)
	case "chief_host":
		id, msg := chiefID(e, "host_id")
		if msg != "" {
			return bad(msg)
		}
		switch argStr(e, "action") {
		case "retry":
			return run("POST", "/api/hosts/"+id+"/retry", nil, jobj{}, func(any) string { return "Connecting to host " + id + " again." })
		case "restart":
			return s.chiefAsk(ctx, chief, "chief_host", e, "restart the terminal host "+id+" (every agent on it stops and resumes)")
		}
		return bad("action must be retry or restart.")
	case "chief_settings":
		switch argStr(e, "action") {
		case "get", "":
			return run("GET", "/api/settings", nil, nil, func(v any) string {
				out := jobj{}
				for _, k := range chiefSettingKeys {
					out[k] = jget(v, k)
				}
				b, _ := json.Marshal(out)
				return "Settings you may change: " + string(b)
			})
		case "set":
			key := argStr(e, "key")
			if !slices.Contains(chiefSettingKeys, key) {
				return refused("Chief may not change the setting " + strconv.Quote(key) + " (only " + strings.Join(chiefSettingKeys, ", ") + ").")
			}
			val, ok := e["value"]
			if !ok {
				return bad("value is required.")
			}
			return run("PUT", "/api/settings", nil, jobj{key: val}, func(v any) string {
				b, _ := json.Marshal(jget(v, key))
				return "Set " + key + " to " + string(b) + "."
			})
		}
		return bad("action must be get or set.")
	}
	return bad("minbox: unknown tool " + tool)
}

// chiefTarget reads an agent Chief may act on: an agent session that is not Chief.
func (s *Server) chiefTarget(ctx context.Context, e jobj) (*store.Session, chiefResult, bool) {
	id, msg := chiefID(e, "session_id")
	if msg != "" {
		return nil, bad(msg), false
	}
	sess, err := s.store.GetSession(ctx, id)
	if err != nil {
		return nil, bad("minbox: no agent " + id), false
	}
	if sess.Role == store.RoleChief {
		return nil, refused("Chief does not act on itself; the person starts and stops Chief."), false
	}
	if sess.Kind == store.KindShell {
		return nil, bad("minbox: " + id + " is a shell, not an agent."), false
	}
	return sess, chiefResult{}, true
}

// chiefOwnProject refuses Chief's own folder as a project to act on.
func (s *Server) chiefOwnProject(ctx context.Context, chief *store.Session, id string) bool {
	return id != "" && id == chief.ProjectID
}

func (s *Server) chiefSend(ctx context.Context, chief *store.Session, e jobj, run func(string, string, url.Values, any, func(any) string) chiefResult) chiefResult {
	if argStr(e, "action") == "cancel" {
		id, msg := chiefID(e, "message_id")
		if msg != "" {
			return bad(msg)
		}
		if m, err := s.store.GetMessage(ctx, id); err != nil || m.Via != store.ViaChief {
			return refused("Chief takes back only its own messages.")
		}
		return run("POST", "/api/messages/"+id+"/cancel", nil, jobj{}, func(any) string { return "Took back message " + id + "." })
	}
	body, _ := e["body"].(string)
	if strings.TrimSpace(body) == "" {
		return bad("body is required.")
	}
	// A message that starts with "!" would run as a shell command on the agent's machine: Chief's is
	// always text.
	if strings.HasPrefix(body, "!") {
		body = `\` + body
	}
	req := jobj{"words": body}
	if t := argStr(e, "task_id"); t != "" {
		req["task_id"] = t
	}
	to := argStr(e, "to")
	if to == "" {
		to = argStr(e, "session_id")
	}
	sent := func(v any) string {
		m := jget(v, "message")
		if m == nil {
			m = v
		}
		return "Sent (via Chief) as message " + jtext(jget(m, "id")) + "."
	}
	switch to {
	case "":
		return bad("to is required: a session_id, new or auto.")
	case "new", "auto":
		pid := argStr(e, "project_id")
		if pid == "" {
			return bad("project_id is required with to " + to + ".")
		}
		if s.chiefOwnProject(ctx, chief, pid) {
			return refused("that is Chief's own folder, not a project.")
		}
		req["project_id"] = pid
		if to == "new" {
			req["to"] = "new"
			req["agent"], req["name"] = argStr(e, "agent"), argStr(e, "name")
		}
		return run("POST", "/api/v3/new", nil, req, func(v any) string {
			if sid := jstr(jget(v, "session_id")); sid != "" {
				return "Sent (via Chief) to agent " + sid + "."
			}
			return sent(v)
		})
	}
	target, res, ok := s.chiefTarget(ctx, jobj{"session_id": to})
	if !ok {
		return res
	}
	if target.ArchivedAt != nil {
		return bad("minbox: that agent is archived (chief_agent unarchive brings it back).")
	}
	return run("POST", "/api/v3/sessions/"+target.ID+"/messages", nil, req, func(v any) string {
		return "Sent to " + target.Name + " (" + target.ID + ") via Chief as message " + jtext(jget(v, "id")) + "."
	})
}

func (s *Server) chiefAgent(ctx context.Context, chief *store.Session, e jobj, call func(string, string, url.Values, any) (any, string), run func(string, string, url.Values, any, func(any) string) chiefResult) chiefResult {
	action := argStr(e, "action")
	if action == "start" {
		pid, msg := chiefID(e, "project_id")
		if msg != "" {
			return bad(msg)
		}
		if s.chiefOwnProject(ctx, chief, pid) {
			return refused("that is Chief's own folder, not a project.")
		}
		return run("POST", "/api/sessions", nil, jobj{"project_id": pid, "agent": argStr(e, "agent"), "name": argStr(e, "name")}, func(v any) string {
			return "Started agent " + jtext(jget(v, "name")) + " (" + jtext(jget(v, "id")) + ", " + jtext(jget(v, "agent")) + ")."
		})
	}
	target, res, ok := s.chiefTarget(ctx, e)
	if !ok {
		return res
	}
	id, name := target.ID, target.Name
	ok2 := func(what string) func(any) string {
		return func(any) string { return what + " " + name + " (" + id + ")." }
	}
	switch action {
	case "stop":
		return run("POST", "/api/sessions/"+id+"/stop", nil, jobj{}, ok2("Stopped"))
	case "restart":
		return run("POST", "/api/sessions/"+id+"/restart", nil, jobj{}, ok2("Restarted"))
	case "rename":
		n := argStr(e, "name")
		if n == "" {
			return bad("name is required.")
		}
		return run("PATCH", "/api/sessions/"+id, nil, jobj{"name": n}, func(any) string { return "Renamed " + id + " to " + strconv.Quote(n) + "." })
	case "archive":
		if target.Status != store.StatusEnded {
			if _, fail := call("POST", "/api/sessions/"+id+"/stop", nil, jobj{}); fail != "" {
				return bad(fail)
			}
		}
		return run("POST", "/api/sessions/"+id+"/archive", nil, jobj{}, ok2("Archived"))
	case "unarchive":
		return run("POST", "/api/sessions/"+id+"/unarchive", nil, jobj{}, ok2("Unarchived"))
	case "delete":
		return s.chiefAsk(ctx, chief, "chief_agent", e, "delete the agent "+name+" ("+id+") and its conversation for good")
	}
	return bad("action must be start, stop, restart, rename, archive, unarchive or delete.")
}

func (s *Server) chiefTask(ctx context.Context, chief *store.Session, e jobj, call func(string, string, url.Values, any) (any, string), run func(string, string, url.Values, any, func(any) string) chiefResult) chiefResult {
	action := argStr(e, "action")
	taskOK := func(v any) string {
		return "Task " + jtext(jget(v, "id")) + " [" + jtext(jget(v, "status")) + "] " + strconv.Quote(jtext(jget(v, "title"))) + "."
	}
	if action == "create" {
		req := jobj{"project_id": argStr(e, "project_id"), "title": argStr(e, "title")}
		if req["title"] == "" {
			return bad("title is required.")
		}
		if s.chiefOwnProject(ctx, chief, argStr(e, "project_id")) {
			return refused("that is Chief's own folder, not a project.")
		}
		for _, k := range []string{"kind", "session_id"} {
			if v := argStr(e, k); v != "" {
				req[k] = v
			}
		}
		if c := argSteps(e["criteria"]); c != nil {
			req["criteria"] = c
		}
		if e["autonomous"] == true {
			req["autonomous"] = true
		}
		return run("POST", "/api/v3/tasks", nil, req, func(v any) string {
			t := jget(v, "task")
			if t == nil {
				t = v
			}
			return "Created " + taskOK(t)
		})
	}
	if action == "unread" {
		ids := argStrs(e["message_ids"])
		if len(ids) == 0 {
			return bad("message_ids is required.")
		}
		return run("POST", "/api/v3/unread", nil, jobj{"message_ids": ids}, func(v any) string { return "Marked " + jtext(jget(v, "marked")) + " messages unread." })
	}
	if action == "move_message" || action == "move_reply" {
		mid, msg := chiefID(e, "message_id")
		if msg != "" {
			return bad(msg)
		}
		if action == "move_message" {
			tid, msg := chiefID(e, "task_id")
			if msg != "" {
				return bad(msg)
			}
			return run("PUT", "/api/v3/messages/"+mid+"/task", nil, jobj{"task_id": tid}, func(any) string { return "Moved message " + mid + " to task " + tid + "." })
		}
		req := jobj{"to": argStr(e, "task_id"), "title": argStr(e, "title")}
		if req["to"] == "" && req["title"] == "" {
			return bad("task_id or title is required.")
		}
		return run("POST", "/api/v3/messages/"+mid+"/move", nil, req, func(v any) string { return "Moved the reply " + mid + " to task " + jtext(jget(v, "task_id")) + "." })
	}
	tid, msg := chiefID(e, "task_id")
	if msg != "" {
		return bad(msg)
	}
	switch action {
	case "status":
		st := argStr(e, "status")
		if !slices.Contains(taskStatuses, st) {
			return bad("status must be one of " + strings.Join(taskStatuses, ", ") + ".")
		}
		return run("PATCH", "/api/v3/tasks/"+tid, nil, jobj{"status": st}, taskOK)
	case "rename":
		t := argStr(e, "title")
		if t == "" {
			return bad("title is required.")
		}
		return run("PATCH", "/api/v3/tasks/"+tid, nil, jobj{"title": t}, taskOK)
	case "update":
		req := jobj{}
		for _, k := range []string{"summary", "kind"} {
			if v := argStr(e, k); v != "" {
				req[k] = v
			}
		}
		if v, ok := e["parent_id"].(string); ok {
			req["parent_id"] = strings.TrimSpace(v)
		}
		if c := argSteps(e["criteria"]); c != nil {
			req["criteria"] = c
		}
		if len(req) == 0 {
			return bad("nothing to update: summary, kind, criteria or parent_id.")
		}
		return run("PATCH", "/api/v3/tasks/"+tid, nil, req, taskOK)
	case "got_it":
		board, fail := call("GET", "/api/v3/board", nil, nil)
		if fail != "" {
			return bad(fail)
		}
		var ids []any
		for _, t := range jarr(jget(board, "tasks")) {
			if jstr(jget(t, "id")) == tid {
				ids = jarr(jget(t, "unread_ids"))
				if len(ids) == 0 {
					if rm := jget(t, "report_message"); rm != nil {
						ids = []any{jget(rm, "id")}
					}
				}
			}
		}
		if len(ids) == 0 {
			return done("Task " + tid + " has no unread report: nothing to mark.")
		}
		return run("POST", "/api/v3/read", nil, jobj{"message_ids": ids}, func(any) string { return "Got it: task " + tid + "'s report is read." })
	case "auto":
		r := argStr(e, "run")
		if r == "" {
			return bad("run is required: start, pause, resume or stop.")
		}
		return run("POST", "/api/v3/tasks/"+tid+"/auto", nil, jobj{"action": r}, func(v any) string {
			return "Goal " + tid + ": autonomous run " + firstNonEmpty(jstr(jget(jget(v, "auto"), "state")), r) + "."
		})
	}
	return bad("action must be create, status, rename, update, got_it, unread, move_message, move_reply or auto.")
}

func (s *Server) chiefProject(ctx context.Context, chief *store.Session, e jobj, run func(string, string, url.Values, any, func(any) string) chiefResult) chiefResult {
	action := argStr(e, "action")
	projOK := func(what string) func(any) string {
		return func(v any) string {
			if id := jstr(jget(v, "id")); id != "" {
				return what + " project " + jtext(jget(v, "name")) + " (" + id + ")."
			}
			return what + " the project."
		}
	}
	if action == "create" {
		dir := argStr(e, "dir")
		if dir == "" {
			return bad("dir is required.")
		}
		return run("POST", "/api/projects", nil, jobj{"dir": dir, "name": argStr(e, "name"), "host_id": argStr(e, "host_id")}, projOK("Created"))
	}
	pid, msg := chiefID(e, "project_id")
	if msg != "" {
		return bad(msg)
	}
	if s.chiefOwnProject(ctx, chief, pid) {
		return refused("that is Chief's own folder, not a project.")
	}
	switch action {
	case "update":
		req := jobj{}
		if v := argStr(e, "name"); v != "" {
			req["name"] = v
		}
		if v, ok := e["pinned"].(bool); ok {
			req["pinned"] = v
		}
		if v, ok := e["default_agent"].(string); ok {
			req["default_agent"] = strings.TrimSpace(v)
		}
		emoji := argStr(e, "emoji")
		if len(req) == 0 && emoji == "" {
			return bad("nothing to update: name, pinned, default_agent or emoji.")
		}
		res := done("Updated project " + pid + ".")
		if len(req) > 0 {
			res = run("PATCH", "/api/projects/"+pid, nil, req, projOK("Updated"))
			if res.err != "" {
				return res
			}
		}
		if emoji != "" {
			return run("PUT", "/api/projects/"+pid+"/icon", nil, jobj{"emoji": emoji}, projOK("Updated"))
		}
		return res
	case "archive":
		return run("POST", "/api/projects/"+pid+"/archive", nil, jobj{}, func(any) string { return "Archived project " + pid + "." })
	case "unarchive":
		return run("POST", "/api/projects/"+pid+"/unarchive", nil, jobj{}, func(any) string { return "Unarchived project " + pid + "." })
	case "delete":
		name := pid
		if p, err := s.store.GetProject(ctx, pid); err == nil {
			name = p.Name + " (" + pid + ")"
		} else {
			return bad("minbox: no project " + pid)
		}
		return s.chiefAsk(ctx, chief, "chief_project", e, "delete the project "+name+" with all its agents and their conversations")
	}
	return bad("action must be create, update, archive, unarchive or delete.")
}

func (s *Server) chiefAnswer(ctx context.Context, chief *store.Session, e jobj, run func(string, string, url.Values, any, func(any) string) chiefResult) chiefResult {
	id, msg := chiefID(e, "request_id")
	if msg != "" {
		return bad(msg)
	}
	rq, err := s.store.GetRequest(ctx, id)
	if err != nil {
		return bad("minbox: no request " + id)
	}
	if rq.SessionID == chief.ID || rq.Source == store.SourceChief {
		return refused("Chief does not answer its own requests: the person does.")
	}
	if rq.Status != store.RequestOpen {
		return bad("minbox: request " + id + " is already " + rq.Status + ".")
	}
	selected := argStrs(e["selected"])
	switch rq.Kind {
	case store.RequestCommand:
		allow, ok := e["allow"].(bool)
		if !ok {
			return bad("a command: allow true or false.")
		}
		if allow {
			return s.chiefAsk(ctx, chief, "chief_answer", e, "allow the command `"+cut(rq.Command, 300)+"` (in "+rq.Cwd+") that agent "+rq.SessionID+" asked to run")
		}
		// Denying runs nothing: Chief may, as "Chief" (the route wants a named decider).
		status, v := s.chiefDo(ctx, &devices.Device{Name: "Chief"}, "POST", "/api/v3/messages/"+rq.MessageID+"/commands", nil, jobj{"deny": []string{rq.CommandID}})
		if status < 200 || status > 299 {
			return bad(failText(status, v))
		}
		return done("Denied the command of request " + id + ".")
	case store.RequestApproval:
		if slices.Contains(selected, any(store.ApprovalApprove)) {
			return s.chiefAsk(ctx, chief, "chief_answer", e, "approve "+strconv.Quote(cut(rq.Title, 200))+" that agent "+rq.SessionID+" asked the person to approve")
		}
	}
	a := jobj{"id": id}
	if e["skip"] == true {
		a["skipped"] = true
	} else {
		if len(selected) > 0 {
			a["selected"] = selected
		}
		for _, k := range []string{"other", "text", "note"} {
			if v := argStr(e, k); v != "" {
				a[k] = v
			}
		}
		if len(a) == 1 {
			return bad("nothing to answer: selected, other, text, or skip.")
		}
	}
	return run("POST", "/api/v3/requests/answer", nil, jobj{"answers": []any{a}}, func(any) string { return "Answered request " + id + " (via Chief)." })
}

func (s *Server) chiefList(ctx context.Context, chief *store.Session, e jobj, call func(string, string, url.Values, any) (any, string)) chiefResult {
	limit := max(1, min(int(numOr(e["limit"], 100)), 500))
	pid := argStr(e, "project_id")
	archived := e["archived"] == true
	var lines []string
	add := func(l string) bool {
		if len(lines) >= limit {
			return false
		}
		lines = append(lines, l)
		return true
	}
	switch argStr(e, "what") {
	case "projects":
		q := url.Values{}
		if archived {
			q.Set("archived", "1")
		}
		v, fail := call("GET", "/api/projects", q, nil)
		if fail != "" {
			return bad(fail)
		}
		for _, p := range jarr(v) {
			l := "- " + jtext(jget(p, "id")) + " " + strconv.Quote(jtext(jget(p, "name"))) + " · " + jtext(jget(p, "dir"))
			if h := jstr(jget(p, "host_id")); h != "" && h != store.LocalHostID {
				l += " · host " + h
			}
			if jget(p, "archived_at") != nil {
				l += " · archived"
			}
			if !add(l) {
				break
			}
		}
	case "agents":
		v, fail := call("GET", "/api/sessions", nil, nil)
		if fail != "" {
			return bad(fail)
		}
		for _, x := range jarr(v) {
			if jstr(jget(x, "kind")) == store.KindShell || (pid != "" && jstr(jget(x, "project_id")) != pid) || (!archived && jget(x, "archived_at") != nil) {
				continue
			}
			l := "- " + jtext(jget(x, "id")) + " " + strconv.Quote(jtext(jget(x, "name"))) + " · " + jtext(jget(x, "agent")) + " " + jtext(jget(x, "status")) + " · project " + jtext(jget(x, "project_id"))
			if jstr(jget(x, "role")) == store.RoleChief {
				l += " (Chief: you)"
			}
			if t := jstr(jget(x, "title")); t != "" {
				l += " — " + cut(squash(t), 80)
			}
			if jget(x, "archived_at") != nil {
				l += " · archived"
			}
			if !add(l) {
				break
			}
		}
	case "tasks":
		q := url.Values{}
		if pid != "" {
			q.Set("project", pid)
		}
		v, fail := call("GET", "/api/v3/board", q, nil)
		if fail != "" {
			return bad(fail)
		}
		st := argStr(e, "status")
		for _, t := range jarr(jget(v, "tasks")) {
			status := jstr(jget(t, "status"))
			if (st != "" && status != st) || (st == "" && status == store.TaskDone && e["include_done"] != true) {
				continue
			}
			l := "- " + jtext(jget(t, "id")) + " [" + status + "] " + cut(squash(jtext(jget(t, "title"))), 100) + " · project " + jtext(jget(t, "project_id"))
			if a := jstr(jget(t, "last_agent")); a != "" {
				l += " · agent " + a
			}
			if n, _ := jnum(jget(t, "unread")); n > 0 {
				l += " · " + plural(n, "unread message")
			}
			if n, _ := jnum(jget(t, "requests")); n > 0 {
				l += " · " + plural(n, "open request")
			}
			if r := jstr(jget(t, "reason")); r != "" {
				l += " · " + cut(squash(r), 100)
			}
			if !add(l) {
				break
			}
		}
	case "requests":
		q := url.Values{"status": {"open"}}
		if pid != "" {
			q.Set("project", pid)
		}
		if sid := argStr(e, "session_id"); sid != "" {
			q.Set("session", sid)
		}
		v, fail := call("GET", "/api/v3/requests", q, nil)
		if fail != "" {
			return bad(fail)
		}
		for _, r := range jarr(jget(v, "requests")) {
			l := "- " + jtext(jget(r, "id")) + " [" + jtext(jget(r, "kind")) + "] " + strconv.Quote(cut(squash(jtext(jget(r, "title"))), 120)) + " · agent " + jtext(jget(r, "session_id"))
			if jstr(jget(r, "session_id")) == chief.ID {
				l += " (yours: the person answers it)"
			}
			if t := jstr(jget(r, "task_id")); t != "" {
				l += " · task " + t
			}
			if c := jstr(jget(r, "command")); c != "" {
				l += " · command `" + cut(c, 120) + "`"
			}
			var labels []string
			for _, c := range jarr(jget(r, "choices")) {
				labels = append(labels, jtext(jget(c, "label")))
			}
			if len(labels) > 0 {
				l += " · choices " + strings.Join(labels, " / ")
			}
			if !add(l) {
				break
			}
		}
	case "hosts":
		v, fail := call("GET", "/api/hosts", nil, nil)
		if fail != "" {
			return bad(fail)
		}
		for _, h := range jarr(v) {
			if !add("- " + jtext(jget(h, "id")) + " " + strconv.Quote(jtext(jget(h, "name"))) + " · " + jtext(jget(h, "status")) + " · " + plural(numOr(jget(h, "sessions"), 0), "session")) {
				break
			}
		}
	case "audit":
		entries, err := s.store.ListAudit(ctx, limit)
		if err != nil {
			return bad("minbox: " + err.Error())
		}
		for _, a := range entries {
			add("- " + a.At.Local().Format("2006-01-02 15:04:05") + " " + a.Tool + " [" + a.Outcome + "] " + cut(string(a.Args), 200) + " → " + cut(a.Detail, 200))
		}
	default:
		return bad("what must be projects, agents, tasks, requests, hosts or audit.")
	}
	if len(lines) == 0 {
		return done("None.")
	}
	return done(strings.Join(lines, "\n"))
}

// ---- texts ----

func chiefMessageLine(m any) string {
	who := "agent"
	if jstr(jget(m, "author")) == store.AuthorUser {
		who = "person"
		if jstr(jget(m, "via")) == store.ViaChief {
			who = "person (via Chief)"
		}
	}
	l := "[" + day(jget(m, "created_at")) + "] " + who + " · message " + jtext(jget(m, "id"))
	var tasks []string
	for _, t := range jarr(jget(m, "tasks")) {
		tasks = append(tasks, jtext(jget(t, "task_id")))
	}
	if len(tasks) > 0 {
		l += " · task " + strings.Join(tasks, ", ")
	}
	if k := jstr(jget(m, "kind")); k != "" && k != "message" {
		l += " · " + k
	}
	body := jstr(jget(m, "words"))
	if body == "" {
		body = jstr(jget(m, "body"))
	}
	return l + "\n" + cut(strings.TrimSpace(body), 2000)
}

func chiefStreamText(v any) string {
	msgs := jarr(jget(v, "messages"))
	if len(msgs) == 0 {
		return "No messages."
	}
	parts := make([]string, 0, len(msgs)+1)
	for _, m := range msgs {
		parts = append(parts, chiefMessageLine(m))
	}
	if jget(v, "has_more") == true || len(msgs) > 0 {
		parts = append(parts, "(older: before "+jtext(jget(msgs[0], "id"))+")")
	}
	return strings.Join(parts, "\n\n")
}

func chiefTaskText(v any) string {
	t := jget(v, "task")
	if t == nil {
		t = v
	}
	lines := taskLines(t)
	for _, m := range jarr(jget(v, "messages")) {
		lines = append(lines, "", chiefMessageLine(m))
	}
	return strings.Join(lines, "\n")
}

func chiefSearchText(v any) string {
	var lines []string
	for _, t := range jarr(jget(v, "tasks")) {
		lines = append(lines, "- task "+jtext(jget(t, "id"))+" ["+jtext(jget(t, "status"))+"] "+cut(squash(jtext(jget(t, "title"))), 100)+" · project "+jtext(jget(t, "project_id")))
	}
	for _, m := range jarr(jget(v, "messages")) {
		lines = append(lines, "- message "+jtext(jget(m, "id"))+" · agent "+jtext(jget(m, "session_id"))+" · "+jtext(jget(m, "author"))+" "+day(jget(m, "created_at"))+": "+cut(squash(jtext(jget(m, "text"))), 160))
	}
	if len(lines) == 0 {
		return "No matches."
	}
	return strings.Join(lines, "\n")
}

// ---- confirmations ----

// chiefAsk puts a gated call before the person: an approval request in Chief's stream (minbox's
// message, source chief). The call runs when they approve it (chiefDecided).
func (s *Server) chiefAsk(ctx context.Context, chief *store.Session, tool string, e jobj, summary string) chiefResult {
	stream, err := s.store.StreamThread(ctx, chief.ID)
	if err != nil {
		return bad("minbox: " + err.Error())
	}
	id := store.NewID("req")
	q := question.Question{Key: id, Kind: question.Single, Prompt: "Let Chief " + summary + "?",
		Context: "Chief asked to do this; it runs only if you approve. It is recorded in Chief's audit log.",
		Choices: []question.Choice{{Label: store.ApprovalApprove}, {Label: store.ApprovalReject}}}
	msg, err := s.store.AddMessage(ctx, stream, store.NewMessage{Author: store.AuthorAgent, Body: "Chief asks for your confirmation: " + summary + ".", Questions: []question.Question{q}})
	if err != nil {
		return bad("minbox: " + err.Error())
	}
	r := store.RequestFromQuestion(id, q)
	r.Kind, r.Style, r.Source = store.RequestApproval, question.Single, store.SourceChief
	r.SessionID, r.ProjectID, r.ThreadID, r.MessageID, r.CreatedAt = chief.ID, chief.ProjectID, stream, msg.ID, msg.CreatedAt
	if err := s.store.AddRequests(ctx, []store.Request{r}); err != nil {
		return bad("minbox: " + err.Error())
	}
	args, _ := json.Marshal(e)
	if err := s.store.AddChiefConfirm(ctx, &store.ChiefConfirm{ID: id, Tool: tool, Args: args, Summary: summary}); err != nil {
		return bad("minbox: " + err.Error())
	}
	s.publishThread(chief.ID, stream)
	s.publishTasks()
	return chiefResult{text: "This waits on the person's confirmation: minbox asked them (request " + id + ") to let you " + summary + ". Nothing is done until they approve; minbox tells you the outcome in a later message. Do not ask them again.", outcome: store.AuditConfirm, confirm: id}
}

// chiefDecided runs after the person answered requests (reply): Chief's confirmations among them are
// carried out (approved) or dropped (rejected), once, and Chief is told the outcome. Answers Chief
// itself made never count.
func (s *Server) chiefDecided(r *http.Request, rs []store.Request) {
	ctx := r.Context()
	if store.ViaOf(ctx) != "" {
		return
	}
	dev := trustOf(r).device
	by := "the person"
	if dev != nil {
		by = dev.Name
	}
	for _, rq := range rs {
		if rq.Source != store.SourceChief {
			continue
		}
		c, err := s.store.GetChiefConfirm(ctx, rq.ID)
		if err != nil {
			continue
		}
		approve := rq.Status == store.RequestAnswered && rq.Answer != nil && slices.Contains(rq.Answer.Selected, store.ApprovalApprove)
		state := store.ConfirmRejected
		if approve {
			state = store.ConfirmApproved
		}
		changed, err := s.store.DecideChiefConfirm(ctx, c.ID, state, by)
		if err != nil || !changed {
			continue
		}
		outcome, result := store.AuditRejected, "The person rejected it: nothing was done."
		if approve {
			var failed bool
			result, failed = s.chiefExecute(context.WithoutCancel(ctx), c, dev)
			outcome = store.AuditApproved
			if failed {
				outcome = store.AuditFailed
			}
		}
		_ = s.store.SetChiefConfirmResult(ctx, c.ID, result)
		chief, _ := s.store.ChiefSession(ctx)
		sid := ""
		if chief != nil {
			sid = chief.ID
		}
		_ = s.store.AddAudit(ctx, store.AuditEntry{SessionID: sid, Tool: c.Tool, Args: c.Args, Outcome: outcome, Detail: cut(squash(result), 500), ConfirmID: c.ID})
		s.hub.publish(Event{Type: "chief_audit"})
		if chief != nil {
			body := fmt.Sprintf("minbox: your request %s (%s) was %s by the person. %s", c.ID, c.Summary, state, result)
			_, _, _ = s.postToStream(context.WithoutCancel(ctx), chief.ID, store.NewMessage{Body: body, Kind: KindChiefResult}, nil, "", nil)
		}
	}
}

// chiefExecute runs a confirmed call, with the confirming person's device (dev) as the decider.
func (s *Server) chiefExecute(ctx context.Context, c *store.ChiefConfirm, dev *devices.Device) (string, bool) {
	var e jobj
	_ = json.Unmarshal(c.Args, &e)
	if dev != nil {
		d := *dev
		d.Name += " via Chief"
		dev = &d
	} else {
		dev = &devices.Device{Name: "the person via Chief"}
	}
	do := func(method, path string, body any, ok string) (string, bool) {
		status, v := s.chiefDo(ctx, dev, method, path, nil, body)
		if status < 200 || status > 299 {
			return "It failed: " + failText(status, v), true
		}
		return ok, false
	}
	switch c.Tool {
	case "chief_agent":
		id := argStr(e, "session_id")
		if sess, err := s.store.GetSession(ctx, id); err != nil || sess.Role == store.RoleChief || !chiefIDRe.MatchString(id) {
			return "It failed: no such agent.", true
		}
		return do("DELETE", "/api/sessions/"+id, nil, "Deleted the agent "+id+".")
	case "chief_project":
		id := argStr(e, "project_id")
		if !chiefIDRe.MatchString(id) {
			return "It failed: no such project.", true
		}
		return do("DELETE", "/api/projects/"+id, nil, "Deleted the project "+id+".")
	case "chief_host":
		id := argStr(e, "host_id")
		if !chiefIDRe.MatchString(id) {
			return "It failed: no such host.", true
		}
		return do("POST", "/api/hosts/"+id+"/restart", jobj{"resume": true}, "Restarted the terminal host "+id+".")
	case "chief_answer":
		rq, err := s.store.GetRequest(ctx, argStr(e, "request_id"))
		if err != nil {
			return "It failed: the request is gone.", true
		}
		if rq.Status != store.RequestOpen {
			return "Nothing was done: the request is already " + rq.Status + ".", true
		}
		if rq.Kind == store.RequestCommand {
			return do("POST", "/api/v3/messages/"+rq.MessageID+"/commands", jobj{"allow": []string{rq.CommandID}}, "Allowed the command of request "+rq.ID+"; it runs now.")
		}
		a := jobj{"id": rq.ID, "selected": []string{store.ApprovalApprove}}
		if n := argStr(e, "note"); n != "" {
			a["note"] = n
		}
		return do("POST", "/api/v3/requests/answer", jobj{"answers": []any{a}}, "Approved request "+rq.ID+".")
	}
	return "It failed: minbox does not know the call " + c.Tool + ".", true
}
