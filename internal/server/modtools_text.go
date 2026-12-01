package server

import (
	"math"
	"net/url"
	"strconv"
	"strings"
)

// The task tools (create_task, update_task, list_tasks) and the read-only navigation tools
// (list_projects, get_project, list_sessions, search): their descriptions and schemas,
// the API request a call becomes and the text an answer becomes. Ported from the integrations'
// tasks.ts and nav.ts (mod protocol 1, docs/mod-protocol.md).

var navTools = []string{"list_projects", "get_project", "list_sessions", "search"}

// toolListThreadsOld is a navigation tool of before v3 (threads across sessions): a hidden alias of
// list_sessions now (every agent's conversation is its stream); no manifest lists it.
const toolListThreadsOld = "list_threads"

var taskTools = []string{"create_task", "update_task", "list_tasks", "list_requests"}

var navDescription = map[string]string{
	"list_projects": "List the person's minbox projects (a project is a folder on a host): id, name, folder, host, default agent, session count, open tasks and how many of them need the person (needs_you), unread messages, last activity. Read-only. Archived projects only with `archived`.",
	"get_project":   "One minbox project by `project_id` (from list_projects): its folder, host, default agent, counts and its sessions (id, name, title, agent, status). Its tasks: list_tasks with project_id. Read-only.",
	"list_sessions": "List minbox sessions (agents: one coding-agent session each, Claude Code, Pi or OpenCode): id, name, title, folder, agent, status, project, unread and waiting counts. Newest activity first. Filter by `project_id`, `status` or `agent`; archived sessions with `archived`. Read an agent's conversation with read_stream (session_id). Read-only; returns at most `limit` rows and says how many exist.",
	"search":        "Full-text search of minbox for the words in `query`: tasks (title, summary, detail, report, steps), message bodies of the agents and of the person, and attachment names/text. Returns tasks with their id, status and project, and messages and files with the agent (session) they are in, a snippet and the date; read a task's agent with read_stream (session_id) or list its tasks with list_tasks. Narrow it with `project_id`, `session_id` (\"self\" = this session) or `from` (agent | person: messages only); at most `limit` hits per kind. Read-only.",
}

func navSchema(tool string) jobj {
	switch tool {
	case "list_projects":
		return jobj{"type": "object", "properties": jobj{"archived": jobj{"type": "boolean", "description": "List archived projects instead of live ones."}}, "additionalProperties": true}
	case "get_project":
		return jobj{"type": "object", "properties": jobj{"project_id": jobj{"type": "string", "description": "A project id from list_projects."}}, "required": []string{"project_id"}, "additionalProperties": true}
	case "list_sessions":
		return jobj{"type": "object", "properties": jobj{
			"project_id": jobj{"type": "string"},
			"status":     jobj{"type": "string", "enum": []string{"starting", "working", "idle", "ended"}, "description": "The session's state."},
			"agent":      jobj{"type": "string", "enum": []string{"claude", "pi", "opencode"}},
			"archived":   jobj{"type": "boolean", "description": "List archived sessions instead of live ones."},
			"limit":      jobj{"type": "number", "description": "Most rows (default 50, at most 200)."},
		}, "additionalProperties": true}
	case "search":
		return jobj{"type": "object", "properties": jobj{
			"query":      jobj{"type": "string", "description": "Words that must all appear (case-insensitive)."},
			"project_id": jobj{"type": "string"},
			"session_id": jobj{"type": "string", "description": "A session id, or \"self\" for this session."},
			"from":       jobj{"type": "string", "enum": []string{"agent", "person"}, "description": "Only messages written by an agent or by the person (tasks are left out)."},
			"limit":      jobj{"type": "number", "description": "Most hits per kind (default 20, at most 50)."},
		}, "required": []string{"query"}, "additionalProperties": true}
	}
	return nil
}

// apiCall is the API request a tool call becomes.
type apiCall struct {
	Method, Path string
	Query        url.Values
	Body         jobj
}

func argStr(e jobj, k string) string {
	s, _ := e[k].(string)
	return strings.TrimSpace(s)
}

func argLimit(e jobj, q url.Values) {
	if f, ok := e["limit"].(float64); ok && f > 0 {
		q.Set("limit", strconv.Itoa(int(math.Floor(f))))
	}
}

// navCall is the API request of a navigation tool's call, or an error for the agent.
func navCall(tool string, e jobj) (apiCall, string) {
	q := url.Values{}
	str := func(k, as string) {
		if v := argStr(e, k); v != "" {
			q.Set(as, v)
		}
	}
	flag := func(k string) {
		if e[k] == true {
			q.Set(k, "1")
		}
	}
	switch tool {
	case "list_projects":
		flag("archived")
		return apiCall{Method: "GET", Path: "/api/agent/projects", Query: q}, ""
	case "get_project":
		id := argStr(e, "project_id")
		if id == "" {
			return apiCall{}, "project_id is required."
		}
		return apiCall{Method: "GET", Path: "/api/agent/projects/" + id}, ""
	case "list_sessions":
		str("project_id", "project_id")
		str("status", "status")
		str("agent", "agent")
		flag("archived")
		argLimit(e, q)
		return apiCall{Method: "GET", Path: "/api/agent/sessions", Query: q}, ""
	case "search":
		if argStr(e, "query") == "" {
			return apiCall{}, "query is required."
		}
		str("query", "q")
		str("project_id", "project_id")
		str("session_id", "session_id")
		switch e["from"] {
		case "agent":
			q.Set("from", "agent")
		case "person", "user":
			q.Set("from", "user")
		}
		argLimit(e, q)
		return apiCall{Method: "GET", Path: "/api/agent/search", Query: q}, ""
	}
	return apiCall{}, "unknown tool " + tool
}

func more(shown int, total any, what string) []string {
	if t, ok := total.(float64); ok && t > float64(shown) {
		return []string{"", "(" + strconv.Itoa(shown) + " of " + fmtNum(t) + " " + what + " shown; narrow the filters or raise limit.)"}
	}
	return nil
}

func joinNonEmpty(parts []string, sep string) string {
	var out []string
	for _, p := range parts {
		if p != "" {
			out = append(out, p)
		}
	}
	return strings.Join(out, sep)
}

// navText is what a navigation tool returns.
func navText(tool string, v any) string {
	switch tool {
	case "list_projects":
		ps := jarr(v)
		if len(ps) == 0 {
			return "No projects."
		}
		out := make([]string, len(ps))
		for i, p := range ps {
			out[i] = projectLine(p)
		}
		return strings.Join(out, "\n")
	case "get_project":
		lines := []string{projectLine(v)}
		if ses := jarr(jget(v, "sessions")); len(ses) > 0 {
			lines = append(lines, "Sessions:")
			for _, s := range ses {
				lines = append(lines, sessionLine(s))
			}
		}
		return strings.Join(lines, "\n")
	case "list_sessions":
		ss := jarr(jget(v, "sessions"))
		if len(ss) == 0 {
			return "No sessions match."
		}
		var out []string
		for _, s := range ss {
			out = append(out, sessionLine(s))
		}
		return strings.Join(append(out, more(len(ss), jget(v, "total"), "sessions")...), "\n")
	case "search":
		tasks := jarr(jget(v, "tasks"))
		kinds := []struct {
			label string
			hits  []any
		}{{"Messages", jarr(jget(v, "messages"))}, {"Files", jarr(jget(v, "files"))}}
		empty := len(tasks) == 0
		for _, k := range kinds {
			if len(k.hits) > 0 {
				empty = false
			}
		}
		if empty {
			return "No matches."
		}
		var out []string
		if len(tasks) > 0 {
			out = append(out, "Tasks:")
			for _, t := range tasks {
				line := "- " + jtext(jget(t, "id")) + " [" + jtext(jget(t, "status")) + "] " + squash(jstr(jget(t, "title")))
				if p := jstr(jget(t, "project_name")); p != "" {
					line += " (project " + p + ")"
				}
				line += " · " + day(jget(t, "updated_at"))
				if sn := squash(jstr(jget(t, "snippet"))); sn != "" {
					line += ": " + cut(sn, 200)
				}
				out = append(out, line)
			}
		}
		for _, k := range kinds {
			if len(k.hits) == 0 {
				continue
			}
			out = append(out, k.label+":")
			for _, h := range k.hits {
				who := ""
				if a := jget(h, "author"); truthy(a) {
					if jstr(a) == "user" {
						who = " person"
					} else {
						who = " agent"
					}
				}
				file := ""
				if k.label == "Files" {
					name := jget(h, "name")
					if name == nil {
						name = ""
					}
					file = " file " + jtext(name)
				}
				sess := jstr(jget(h, "session_name"))
				if sess == "" {
					sess = jtext(jget(h, "session_id"))
				}
				arch := ""
				if truthy(jget(h, "archived")) {
					arch = ", archived"
				}
				where := sess + " (session_id " + jtext(jget(h, "session_id")) + arch + ")"
				if mid := jstr(jget(h, "message_id")); mid != "" {
					where += " message " + mid
				}
				if task := jstr(jget(h, "task_id")); task != "" {
					where += " · task " + task
				}
				out = append(out, "- "+where+file+" ·"+who+" "+day(jget(h, "created_at"))+": "+cut(squash(jstr(jget(h, "snippet"))), 200))
			}
		}
		return strings.Join(out, "\n")
	}
	return ""
}

func projectLine(p any) string {
	dir := jstr(jget(p, "dir"))
	if dir == "" {
		dir = "(no folder)"
	}
	if h := jstr(jget(p, "host_name")); h != "" {
		dir += " on " + h
	}
	agentPart := ""
	if a := jget(p, "default_agent"); truthy(a) {
		agentPart = "default agent " + jtext(a)
	}
	archived := ""
	if truthy(jget(p, "archived")) {
		archived = "archived"
	}
	last := ""
	if l := jget(p, "last_activity"); truthy(l) {
		last = "last " + day(l)
	}
	return joinNonEmpty([]string{
		"- " + jtext(jget(p, "id")) + " \"" + jtext(jget(p, "name")) + "\"",
		dir,
		agentPart,
		plural(numOr(jget(p, "session_count"), 0), "session") + " (" + fmtNum(numOr(jget(p, "live_sessions"), 0)) + " live)",
		plural(numOr(jget(p, "open_tasks"), 0), "open task") + ", " + fmtNum(numOr(jget(p, "needs_you"), 0)) + " needs_you, " + fmtNum(numOr(jget(p, "unread"), 0)) + " unread",
		archived,
		last,
	}, " · ")
}

func sessionLine(s any) string {
	head := "- " + jtext(jget(s, "id")) + " \"" + jtext(jget(s, "name")) + "\""
	if t := jget(s, "title"); truthy(t) {
		head += " (" + squash(jstr(t)) + ")"
	}
	state := jtext(jget(s, "agent")) + " " + jtext(jget(s, "status"))
	if truthy(jget(s, "archived")) {
		state += " archived"
	}
	if truthy(jget(s, "self")) {
		state += " (this session)"
	}
	cwd := jstr(jget(s, "cwd"))
	project, waiting, unread, last := "", "", "", ""
	if p := jget(s, "project_id"); truthy(p) {
		project = "project " + jtext(p)
	}
	if w := jget(s, "waiting"); truthy(w) {
		waiting = jtext(w) + " waiting"
	}
	if u := jget(s, "unread"); truthy(u) {
		unread = jtext(u) + " unread"
	}
	if l := jget(s, "last_activity"); truthy(l) {
		last = "last " + day(l)
	}
	return joinNonEmpty([]string{head, state, cwd, project, waiting, unread, last}, " · ")
}

// ---- tasks ----

var taskStatuses = []string{"working", "needs_you", "blocked", "done"}

const taskStatusGuide = "working: you are on it (the default). needs_you: you are blocked on the person (a decision, an answer, an action only they can take); it requires `reason`, unless the task has open blocking requests (then it is needs_you by itself, and back to working when they are answered or withdrawn). blocked: you wait on something outside them (CI, another session); `reason` says what. done: finished, delivered, or dropped."

// reasonGuide: what a needs_you task needs from the person, or what a blocked one waits on.
const reasonGuide = "One line: with status needs_you (required to set it), what you need from the person (\"Pick the cache database\", \"Approve the staging dump\"); with blocked, what you wait on (\"CI run #8812\"). Shown on the task's card in the person's Inbox."

func stepsSchema() jobj {
	return jobj{
		"type":        "array",
		"description": "The checklist: short imperative steps of the current plan, in order, each with done (sub-steps nest one level). Replaces the current steps: when the plan changes, send the revised list (steps actually done stay done; drop the ones that will not happen).",
		"items": jobj{
			"type": "object",
			"properties": jobj{
				"text":  jobj{"type": "string"},
				"done":  jobj{"type": "boolean"},
				"steps": jobj{"type": "array", "description": "Sub-steps (one level).", "items": jobj{"type": "object", "properties": jobj{"text": jobj{"type": "string"}, "done": jobj{"type": "boolean"}}, "required": []string{"text"}}},
			},
			"required":             []string{"text"},
			"additionalProperties": false,
		},
	}
}

func criteriaSchema() jobj {
	return jobj{
		"type":        "array",
		"description": "A goal's \"done when\" criteria: checkable outcomes (e.g. \"CI is green on the PR\"). Optional: a goal without them is done when what it says is satisfied. Replaces the current ones.",
		"items":       jobj{"type": "object", "properties": jobj{"text": jobj{"type": "string"}, "done": jobj{"type": "boolean"}}, "required": []string{"text"}, "additionalProperties": false},
	}
}

// summaryGuide: a task's summary is the line the person reads under its title in their lists.
const summaryGuide = "One line on what is being done now, concretely (the step, the finding), never only who does it or how (\"a subagent is on it\", \"investigating\"): the task's card in the person's Inbox shows it. Update it as the work moves."

var taskDescription = map[string]string{
	"create_task": strings.Join([]string{
		"Add a task to the person's minbox Inbox: the Inbox is how they follow your work, and only you fill it in.",
		"A task is one distinct piece of work the person asked for (a feature, a bug, an investigation). Create one only for new work: first check the tasks shown with their message (or list_tasks) and keep using an open one that fits. Not for steps inside one piece of work (put those in its `steps`), not for a sub-question or a status check (they go in the task they are about). Every message must be about a task: a quick exchange that fits no task gets a small one, with status done once answered; message_ids moves earlier messages to it (a message belongs to exactly one task).",
		"The person's message that asked for it goes in it by itself, and so does your reply in this turn when it names no other task (send_message task_id).",
		"If the result lists similar_tasks that are the same work, use that task (send_message task_id) and do not create more.",
		"kind \"goal\": an outcome to keep pursuing until it is reached (\"keep going until CI is green\"): until its `criteria` are all met, or, without criteria, until what it says is satisfied (you judge; then send_message task_status done sets it done); tasks can serve it (goal_id). Set autonomous: true only when the person asked you to keep going on your own: minbox then continues you until the goal is done.",
		"It returns the task id; keep the task current with update_task. A reply that needs the id waits for this result: do not call send_message in the same parallel batch.",
		"Parameters: title (required), kind, goal_id, summary, detail, status, reason, steps, criteria, autonomous, message_ids.",
	}, " "),
	"update_task": strings.Join([]string{
		"Update a task or goal of your project by its task_id (from create_task or list_tasks). Pass only what changed.",
		"Tick steps as you finish them (check_steps: their numbers from 1, in reading order); when the plan changes, replace the checklist with steps instead of leaving stale ones (never tick undone work). A goal: tick its criteria with check_criteria; when all are met it is done. A goal without criteria (one the person set with /goal) is done when what it says is satisfied: you judge that, then set status done.",
		"Each send_message sets its task's status (task_status); set status here when it changes between messages: needs_you only while you are truly blocked on the person (with `reason`: what you need from them; better, ask them with `requests`), done when finished or dropped; a done task the person writes about stays done until you set it back to working (only when they ask for more work). Keep summary current: one line on what is being done now, concretely (not who does it or how), updated as the work moves (the person reads it under the task's title). report: a short \"where it stands\" the person reads with the task, as concrete.",
		"requests: the task's whole set of open asks, as in send_message: {id} keeps one, an entry without id is new, an open one of yours left out is withdrawn (e.g. requests: [] withdraws all of them when they are no longer needed). Use it to add or withdraw asks without a message.",
		"message_ids: earlier messages that are about this task (they move to it: a message belongs to exactly one task).",
		"title: rename it when the work's scope becomes clear or changes, not on every step.",
		"A subagent briefed with a task_id calls it too, as each of its steps finishes: check_steps and summary only (the main agent revises the steps).",
		"Parameters: task_id (required), title, summary, detail, report, status, reason, steps, check_steps, uncheck_steps, criteria, check_criteria, goal_id, message_ids, requests.",
	}, " "),
	"list_requests": strings.Join([]string{
		"List your requests (asks of the person made with send_message or update_task `requests`) with their ids, kind, whether they block, status (open, answered, skipped, withdrawn, expired) and the answer.",
		"Open ones by default; status \"all\" lists the answered and closed ones too. task_id: the requests of one task (every agent's). Use it before stating a task's set of requests, to keep the ones still needed by id.",
	}, " "),
	"list_tasks": strings.Join([]string{
		"List your tasks and goals in the person's minbox Inbox (open ones and the ones done this week) with their ids, status, steps and criteria; all: true lists every open task of the project. Use it to find a task's id (e.g. after a compaction) before update_task or send_message task_id.",
		"Other projects can be read too: `project_id` (from list_projects) lists that project's tasks, `all_projects: true` the tasks of every project, and `session_id` (from list_sessions; \"self\" = this session) only the tasks that agent works on, in any project. Tasks of another project are read-only: update_task and send_message task_id take only your project's tasks.",
	}, " "),
}

func taskSchema(tool string) jobj {
	switch tool {
	case "create_task":
		return jobj{"type": "object", "properties": jobj{
			"title":       jobj{"type": "string", "description": "A short name for the work (2 to 8 words), in the person's language."},
			"kind":        jobj{"type": "string", "enum": []string{"task", "goal"}, "description": "task (default) or goal (an outcome pursued until its criteria are met, or without criteria until what it says is satisfied)."},
			"goal_id":     jobj{"type": "string", "description": "The goal this task serves."},
			"summary":     jobj{"type": "string", "description": summaryGuide},
			"detail":      jobj{"type": "string", "description": "Optional: a few sentences (Markdown) on what it is about, what was decided, what is left."},
			"status":      jobj{"type": "string", "enum": taskStatuses, "description": taskStatusGuide},
			"reason":      jobj{"type": "string", "description": reasonGuide},
			"steps":       stepsSchema(),
			"criteria":    criteriaSchema(),
			"autonomous":  jobj{"type": "boolean", "description": "Goals only: minbox keeps continuing you until the goal is done (its criteria met, or you set it done). Only when the person asked for it."},
			"message_ids": jobj{"type": "array", "items": jobj{"type": "string"}, "description": "Ids of earlier messages about it (the ones of this turn belong to it anyway)."},
		}, "required": []string{"title"}, "additionalProperties": true}
	case "update_task":
		return jobj{"type": "object", "properties": jobj{
			"task_id":        jobj{"type": "string", "description": "The task or goal to update (from create_task or list_tasks)."},
			"title":          jobj{"type": "string", "description": "A new name, when the work's scope has become clear or changed (2 to 8 words, in the person's language). A name the person gave the task is kept."},
			"summary":        jobj{"type": "string", "description": summaryGuide},
			"detail":         jobj{"type": "string", "description": "The fuller summary (Markdown); replaces the current one."},
			"report":         jobj{"type": "string", "description": "The latest report the person reads with the task: what is done and what is being done, concretely (not who does it or how)."},
			"status":         jobj{"type": "string", "enum": taskStatuses, "description": taskStatusGuide},
			"reason":         jobj{"type": "string", "description": reasonGuide},
			"steps":          stepsSchema(),
			"check_steps":    jobj{"type": "array", "items": jobj{"type": "number"}, "description": "Numbers (from 1, in reading order) of steps that are now done."},
			"uncheck_steps":  jobj{"type": "array", "items": jobj{"type": "number"}, "description": "Numbers (from 1) of steps that are not done after all."},
			"criteria":       criteriaSchema(),
			"check_criteria": jobj{"type": "array", "items": jobj{"type": "number"}, "description": "Numbers (from 1) of a goal's criteria that are now met."},
			"goal_id":        jobj{"type": "string", "description": "The goal this task serves."},
			"message_ids":    jobj{"type": "array", "items": jobj{"type": "string"}, "description": "Ids of more messages that are about this task."},
			"requests":       requestsSchema(),
		}, "required": []string{"task_id"}, "additionalProperties": true}
	case "list_requests":
		return jobj{"type": "object", "properties": jobj{
			"task_id": jobj{"type": "string", "description": "Only this task's requests (any agent's)."},
			"status":  jobj{"type": "string", "enum": []string{"open", "answered", "skipped", "withdrawn", "expired", "all"}, "description": "Which ones (default open)."},
		}, "additionalProperties": true}
	case "list_tasks":
		return jobj{"type": "object", "properties": jobj{
			"all":          jobj{"type": "boolean", "description": "Every open task of the project, not only yours."},
			"project_id":   jobj{"type": "string", "description": "List the tasks of this project (any project; ids from list_projects). Read-only for another project."},
			"all_projects": jobj{"type": "boolean", "description": "The open tasks of every project."},
			"session_id":   jobj{"type": "string", "description": "Only the tasks this agent session works on (ids from list_sessions; \"self\" = this session), in any project unless project_id is set."},
		}, "additionalProperties": true}
	}
	return nil
}

func argStrs(v any) []any {
	a, ok := v.([]any)
	if !ok {
		return nil
	}
	out := []any{}
	for _, x := range a {
		if s, ok := x.(string); ok && strings.TrimSpace(s) != "" {
			out = append(out, s)
		}
	}
	return out
}

func argNums(v any) []any {
	a, ok := v.([]any)
	if !ok {
		return nil
	}
	out := []any{}
	for _, x := range a {
		if f, ok := x.(float64); ok && !math.IsInf(f, 0) && !math.IsNaN(f) {
			out = append(out, math.Floor(f))
		}
	}
	return out
}

func argSteps(v any) []any {
	a, ok := v.([]any)
	if !ok {
		return nil
	}
	out := []any{}
	for _, s := range a {
		m, ok := s.(map[string]any)
		if !ok {
			continue
		}
		text, ok := m["text"].(string)
		if !ok {
			continue
		}
		step := jobj{"text": text, "done": m["done"] == true}
		if subs, ok := m["steps"].([]any); ok && len(subs) > 0 {
			kids := []any{}
			for _, c := range subs {
				cm, ok := c.(map[string]any)
				if !ok {
					continue
				}
				if ct, ok := cm["text"].(string); ok {
					kids = append(kids, jobj{"text": ct, "done": cm["done"] == true})
				}
			}
			step["steps"] = kids
		}
		out = append(out, step)
	}
	return out
}

// taskFields are the fields of a task call the server takes, unset ones left out.
func taskFields(e jobj) jobj {
	out := jobj{}
	for _, k := range []string{"title", "kind", "goal_id", "status", "reason"} {
		if v := argStr(e, k); v != "" {
			out[k] = v
		}
	}
	for _, k := range []string{"summary", "detail", "report"} {
		if v, ok := e[k].(string); ok {
			out[k] = v
		}
	}
	if v := argSteps(e["steps"]); v != nil {
		out["steps"] = v
	}
	if v := argSteps(e["criteria"]); v != nil {
		out["criteria"] = v
	}
	if v, ok := e["autonomous"].(bool); ok {
		out["autonomous"] = v
	}
	if v := argStrs(e["message_ids"]); v != nil {
		out["message_ids"] = v
	}
	if v, ok := argRequests(e["requests"]); ok {
		out["requests"] = v
	}
	return out
}

// taskCall is the API request of a task tool's call, or an error for the agent.
func taskCall(tool string, e jobj) (apiCall, string) {
	switch tool {
	case "create_task":
		if argStr(e, "title") == "" {
			return apiCall{}, "title is required: a short name for the work."
		}
		return apiCall{Method: "POST", Path: "/api/agent/tasks", Body: taskFields(e)}, ""
	case "update_task":
		id := argStr(e, "task_id")
		if id == "" {
			return apiCall{}, "task_id is required (from create_task or list_tasks)."
		}
		body := taskFields(e)
		for _, k := range []string{"check_steps", "uncheck_steps", "check_criteria"} {
			if v := argNums(e[k]); len(v) > 0 {
				body[k] = v
			}
		}
		if len(body) == 0 {
			return apiCall{}, "nothing to update: pass status, report, steps, check_steps, check_criteria, requests, … "
		}
		return apiCall{Method: "PATCH", Path: "/api/agent/tasks/" + id, Body: body}, ""
	case "list_tasks":
		q := url.Values{}
		for _, k := range []string{"all", "all_projects"} {
			if e[k] == true {
				q.Set(k, "1")
			}
		}
		for _, k := range []string{"project_id", "session_id"} {
			if v := argStr(e, k); v != "" {
				q.Set(k, v)
			}
		}
		return apiCall{Method: "GET", Path: "/api/agent/tasks", Query: q}, ""
	case "list_requests":
		q := url.Values{}
		for _, k := range []string{"task_id", "status"} {
			if v := argStr(e, k); v != "" {
				q.Set(k, v)
			}
		}
		return apiCall{Method: "GET", Path: "/api/agent/requests", Query: q}, ""
	}
	return apiCall{}, "unknown tool " + tool
}

func squashAny(v any) string {
	s, _ := v.(string)
	return squash(s)
}

// taskLines is a task as the agent reads it back: id, kind, status, title, summary, steps, criteria.
func taskLines(t any) []string {
	manual := ""
	if m := jget(t, "manual_status"); truthy(m) {
		manual = " (the person set it to " + jtext(m) + " by hand)"
	}
	goal := ""
	if jstr(jget(t, "kind")) == "goal" {
		goal = "goal "
	}
	auto := ""
	if jstr(jget(jget(t, "auto"), "state")) == "running" {
		auto = " [autonomous run on]"
	}
	parent := ""
	if p := jget(t, "parent_id"); truthy(p) {
		parent = " (serves goal " + jtext(p) + ")"
	}
	summary := ""
	if s := jget(t, "summary"); truthy(s) {
		summary = " — " + squashAny(s)
	}
	lines := []string{"- " + goal + jtext(jget(t, "id")) + " [" + jtext(jget(t, "status")) + "]" + manual + auto + " " + squashAny(jget(t, "title")) + parent + summary}
	ks := jarr(jget(t, "steps"))
	if _, ok := jget(t, "steps").([]any); !ok {
		ks = jarr(jget(t, "tasks"))
	}
	box := func(v any) string {
		if truthy(jget(v, "done")) {
			return "x"
		}
		return " "
	}
	n := 0
	for _, k := range ks {
		n++
		lines = append(lines, "  "+strconv.Itoa(n)+". ["+box(k)+"] "+squashAny(jget(k, "text")))
		for _, c := range jarr(jget(k, "steps")) {
			n++
			lines = append(lines, "    "+strconv.Itoa(n)+". ["+box(c)+"] "+squashAny(jget(c, "text")))
		}
	}
	if cs := jarr(jget(t, "criteria")); len(cs) > 0 {
		lines = append(lines, "  Done when:")
		for i, c := range cs {
			lines = append(lines, "  c"+strconv.Itoa(i+1)+". ["+box(c)+"] "+squashAny(jget(c, "text")))
		}
	} else if goal != "" {
		// A free-text goal (/goal): its text, and how it ends.
		if d := squashAny(jget(t, "detail")); d != "" {
			lines = append(lines, "  Goal: "+shortTitle(d, 400))
		}
		lines = append(lines, "  Done when what it says is satisfied (you judge; then set it done).")
	}
	return lines
}

// taskText is what a task tool returns.
func taskText(tool string, v any) string {
	t := jget(v, "task")
	if t == nil {
		t = v
	}
	kind := "Task"
	if jstr(jget(t, "kind")) == "goal" {
		kind = "Goal"
	}
	switch tool {
	case "create_task":
		linked := ""
		if tm := jarr(jget(v, "tagged_messages")); len(tm) > 0 {
			s := ""
			if len(tm) > 1 {
				s = "s"
			}
			linked = " The person's message" + s + " of this turn went in it; your reply goes in it too unless it names another task (task_id)."
		}
		lines := []string{kind + " created (task_id " + jtext(jget(t, "id")) + ")." + linked + " Keep it current with update_task."}
		if sim := jarr(jget(v, "similar_tasks")); len(sim) > 0 {
			note := ""
			if n := jstr(jget(v, "note")); n != "" {
				note = squash(n) + " "
			}
			parts := make([]string, len(sim))
			for i, x := range sim {
				st := ""
				if s := jget(x, "status"); truthy(s) {
					st = " (" + jtext(s) + ")"
				}
				parts[i] = jtext(jget(x, "id")) + " \"" + squashAny(jget(x, "title")) + "\"" + st
			}
			lines = append(lines, note+"Similar open tasks: "+strings.Join(parts, "; ")+". If one is the same work, keep using it (send_message task_id) and do not create more.")
		}
		return strings.Join(append(lines, taskLines(t)...), "\n")
	case "update_task":
		head := []string{kind + " updated."}
		if n := jstr(jget(v, "note")); n != "" {
			head = append(head, squash(n))
		}
		lines := append(head, taskLines(t)...)
		if rt := requestsText(v); rt != "" {
			lines = append(lines, rt)
		}
		return strings.Join(lines, "\n")
	case "list_requests":
		return listRequestsText(v)
	case "list_tasks":
		ts := jarr(jget(v, "tasks"))
		if len(ts) == 0 {
			for _, th := range jarr(jget(v, "threads")) {
				ts = append(ts, jarr(jget(th, "tasks"))...)
			}
		}
		other := truthy(jget(v, "other_projects"))
		if len(ts) == 0 {
			if other {
				return "No tasks match."
			}
			return "No tasks yet."
		}
		var out []string
		for _, x := range ts {
			lines := taskLines(x)
			// Tasks that may be of another project say which one.
			if p := jstr(jget(x, "project_id")); other && p != "" {
				name := squashAny(jget(x, "project_name"))
				if name == "" {
					name = p
				} else {
					name += " (" + p + ")"
				}
				lines[0] += " · project " + name
			}
			out = append(out, lines...)
		}
		return strings.Join(out, "\n")
	}
	return ""
}
