package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/ryotarai/minbox/internal/devices"
	"github.com/ryotarai/minbox/internal/hostfs"
	"github.com/ryotarai/minbox/internal/question"
	"github.com/ryotarai/minbox/internal/store"
)

// Chief's limits: which of every agent's tools it has, the files it may attach, the folders a
// project may be in, and the confirmations the person gives before a gated call runs.

// chiefAgentTools are every agent's tools Chief keeps (the rest, open_url above all, it does not get).
var chiefAgentTools = []string{toolSend, toolRead, toolTitle, "create_task", "update_task", "list_tasks", "list_requests", "list_projects", "get_project", "list_sessions", "search"}

// chiefConfirmTTL: how long a confirmation waits on the person before it expires.
const chiefConfirmTTL = 24 * time.Hour

// chiefRunTool runs a tool call of the Chief's session: its own tools, or the agent tools it keeps
// (audited too); any other is refused. A non-Chief session calling a chief_* tool is refused.
func (s *Server) chiefRunTool(ctx context.Context, sess *store.Session, names toolNames, tool string, e jobj) (string, jobj, string) {
	if isChiefTool(tool) {
		text, errText := s.chiefTool(ctx, sess, tool, e)
		return text, nil, errText
	}
	if !slices.Contains(chiefAgentTools, tool) {
		_ = s.store.AddAudit(ctx, store.AuditEntry{SessionID: sess.ID, Tool: tool, Args: auditArgs(e), Outcome: store.AuditRefused, Detail: "not one of Chief's tools"})
		return "", nil, "minbox: Chief does not have the tool " + tool + "."
	}
	// Nothing Chief writes is drawn live in the person's browser (html, svg, diagrams).
	e, _ = noEmbedsIn(e).(map[string]any)
	text, effects, errText := s.runToolPlain(ctx, sess, names, tool, e)
	outcome, detail := store.AuditDone, text
	if errText != "" {
		outcome, detail = store.AuditFailed, errText
	}
	_ = s.store.AddAudit(ctx, store.AuditEntry{SessionID: sess.ID, Tool: tool, Args: auditArgs(e), Outcome: outcome, Detail: cut(squash(detail), 500)})
	s.hub.publish(Event{Type: "chief_audit"})
	return text, effects, errText
}

// chiefOwnFile: p (as Chief named it) is a file in Chief's own folder, links resolved.
func (s *Server) chiefOwnFile(ctx context.Context, fsys hostfs.FS, home, cwd, p string) error {
	if fsys == nil {
		return fmt.Errorf("no file system")
	}
	named := hostfs.ResolveIn(home, cwd, p)
	real, err := fsys.EvalSymlinks(ctx, named)
	if err != nil {
		return fmt.Errorf("%s: no such file", named)
	}
	if sameDir(real, s.chiefDir()) || !sameOrUnder(real, s.chiefDir()) {
		return fmt.Errorf("%s: Chief attaches only files of its own folder (%s)", named, s.chiefDir())
	}
	// No page or image the person's browser would run (an HTML attachment is drawn live).
	switch strings.ToLower(filepath.Ext(real)) {
	case ".html", ".htm", ".xhtml", ".svg", ".svgz", ".xml", ".mhtml":
		return fmt.Errorf("%s: Chief does not attach HTML or SVG files (they would run in the person's browser)", named)
	}
	return nil
}

// chiefBadProjectDir is why a project may not be made in dir ("" when it may): not the file system's
// root, a home folder itself, minbox's data directory or anything in it (Chief's folder included).
func (s *Server) chiefBadProjectDir(ctx context.Context, dir string) string {
	fsys, err := s.sessions.fsOf(store.LocalHostID)
	if err != nil {
		return "no file system"
	}
	env, _ := fsys.Env(ctx)
	real := realPath(ctx, fsys, hostfs.ResolveIn(env.Home, "/", strings.TrimSpace(dir)))
	// By identity: a link, or another spelling on a case-insensitive volume, is the same folder.
	switch {
	case real == "/" || filepath.Dir(real) == real || sameDir(real, "/"):
		return "a project is never the whole file system."
	case env.Home != "" && (real == env.Home || sameDir(real, env.Home)):
		return "a project is never the whole home folder."
	case sameOrUnder(real, s.cfg.DataDir):
		return "minbox's own data folder (Chief's included) is never a project."
	}
	return ""
}

// chiefLaterBlocked is why Chief may not set this card aside in Later ("" when it may).
func (s *Server) chiefLaterBlocked(ctx context.Context, chief *store.Session, kind, id string) string {
	risky := func(rq store.Request) bool {
		return rq.Kind != store.RequestQuestion || rq.SessionID == chief.ID || rq.Source == store.SourceChief
	}
	if kind == store.LaterRequest {
		rq, err := s.store.GetRequest(ctx, id)
		if err != nil {
			return "no request " + id
		}
		if risky(*rq) {
			return "Chief sets aside only question cards: commands, approvals, actions and its own confirmations stay before the person."
		}
		return ""
	}
	open, err := s.store.ListRequests(ctx, store.RequestQuery{TaskID: id, Status: store.RequestOpen})
	if err != nil {
		return err.Error()
	}
	for _, rq := range open {
		if risky(rq) {
			return "that task has an open " + rq.Kind + " request; it stays before the person."
		}
	}
	return ""
}

// realPath is p with its links resolved, as far as it exists (a folder not made yet: its nearest
// existing parent's real path, then the rest).
func realPath(ctx context.Context, fsys hostfs.FS, p string) string {
	p = filepath.Clean(p)
	rest := ""
	for {
		if r, err := fsys.EvalSymlinks(ctx, p); err == nil {
			return filepath.Join(r, rest)
		}
		parent := filepath.Dir(p)
		if parent == p {
			return filepath.Join(p, rest)
		}
		rest = filepath.Join(filepath.Base(p), rest)
		p = parent
	}
}

// agentLabel names the coding agent a new agent of project p runs.
func agentLabel(kind string, p *store.Project) string {
	switch {
	case kind != "":
		return kind
	case p != nil && p.DefaultAgent != "":
		return p.DefaultAgent
	}
	return "default"
}

// block is text in a fenced code block its own backticks cannot close (fenced: the fence is longer
// than any run of backticks in it), whole: never cut.
func block(text string) string { return "\n" + fenced("text", text) + "\n" }

// ---- confirmations ----

// chiefAsk puts a gated call before the person: an approval request in Chief's stream (minbox's
// message, source chief) saying what would happen (title, and detail in Markdown). The call runs
// when they approve it (chiefDecided), within chiefConfirmTTL.
func (s *Server) chiefAsk(ctx context.Context, chief *store.Session, tool string, e jobj, title, detail string) chiefResult {
	args, _ := json.Marshal(e)
	// The same call asked again while it still waits: the one card stands (no second one).
	if c := s.chiefWaiting(ctx, tool, args); c != nil {
		return chiefResult{text: "This already waits on the person's confirmation (request " + c.ID + ", asked " + c.CreatedAt.Format(time.RFC3339) + "): nothing new was asked. minbox does not message you about the outcome: when you need it, read your audit log (chief_list what=audit). Do not ask again.", outcome: store.AuditConfirm, confirm: c.ID}
	}
	stream, err := s.store.StreamThread(ctx, chief.ID)
	if err != nil {
		return bad("minbox: " + err.Error())
	}
	id := store.NewID("req")
	// Every character the person would not see (runs of spaces, tabs, controls, bidi and zero-width
	// characters) is shown as a mark, with a warning.
	title, oddTitle := visible(title)
	detail, oddDetail := visible(strings.TrimSpace(detail))
	if oddTitle || oddDetail {
		detail = "⚠️ **This contains hidden or unusual characters**, shown as ⟦U+XXXX⟧ and ␠×N (N spaces). Read it closely.\n\n" + detail
	}
	q := question.Question{Key: id, Kind: question.Single, Prompt: "Chief wants to " + title,
		Context: detail + "\n\nIt runs only if you approve (within 24 hours). Chief's audit log records it.",
		Choices: []question.Choice{{Label: store.ApprovalApprove}, {Label: store.ApprovalReject}}}
	msg, err := s.store.AddMessage(ctx, stream, store.NewMessage{Author: store.AuthorAgent, Body: "**Chief wants to " + title + ".** minbox asks you to confirm it.", Questions: []question.Question{q}})
	if err != nil {
		return bad("minbox: " + err.Error())
	}
	r := store.RequestFromQuestion(id, q)
	r.Kind, r.Style, r.Source = store.RequestApproval, question.Single, store.SourceChief
	r.SessionID, r.ProjectID, r.ThreadID, r.MessageID, r.CreatedAt = chief.ID, chief.ProjectID, stream, msg.ID, msg.CreatedAt
	if err := s.store.AddRequests(ctx, []store.Request{r}); err != nil {
		return bad("minbox: " + err.Error())
	}
	if err := s.store.AddChiefConfirm(ctx, &store.ChiefConfirm{ID: id, Tool: tool, Args: args, Summary: title}); err != nil {
		return bad("minbox: " + err.Error())
	}
	s.publishThread(chief.ID, stream)
	s.publishTasks()
	return chiefResult{text: "This waits on the person's confirmation: minbox asked them (request " + id + ") to let you " + title + ". Nothing is done until they approve; minbox does not message you about the outcome: when you need it, read your audit log (chief_list what=audit). Do not ask them again.", outcome: store.AuditConfirm, confirm: id}
}

// chiefExpire closes the confirmations nobody answered within chiefConfirmTTL, and the ones that
// became moot (chiefTidy: their request answered elsewhere, replaced, or a repeat of one waiting), so no dead
// card stays in the Inbox (the watch's tick).
func (s *Server) chiefExpire(ctx context.Context) {
	s.chiefTidy(ctx)
	ids, err := s.store.ExpireChiefConfirms(ctx, time.Now().Add(-chiefConfirmTTL))
	if err != nil || len(ids) == 0 {
		return
	}
	if rs, err := s.store.CloseRequests(ctx, ids, store.RequestExpired); err == nil {
		s.syncRequestTasks(ctx, rs)
	}
	for _, id := range ids {
		_ = s.store.AddAudit(ctx, store.AuditEntry{Tool: "confirm", Outcome: store.AuditRejected, Detail: "expired: nobody answered it within 24 hours", ConfirmID: id})
	}
	s.publishTasks()
	s.hub.publish(Event{Type: "chief_audit"})
}

// chiefDecided runs after the person answered requests (reply): Chief's confirmations among them are
// carried out (approved) or dropped (rejected), once; Chief is not woken (it reads the outcome when it
// needs it). Only the person, from a paired browser, decides: answers Chief made, or ones without a
// device, never count.
func (s *Server) chiefDecided(r *http.Request, rs []store.Request) {
	ctx := r.Context()
	if store.ViaOf(ctx) != "" {
		return
	}
	dev := trustOf(r).device
	for _, rq := range rs {
		if rq.Source != store.SourceChief {
			continue
		}
		c, err := s.store.GetChiefConfirm(ctx, rq.ID)
		if err != nil || c.State != store.ConfirmPending {
			continue
		}
		approve := rq.Status == store.RequestAnswered && rq.Answer != nil && slices.Contains(rq.Answer.Selected, store.ApprovalApprove)
		state, by := store.ConfirmRejected, "the person"
		if dev != nil {
			by = dev.Name
		}
		result := "The person rejected it: nothing was done."
		switch {
		case time.Since(c.CreatedAt) > chiefConfirmTTL:
			state, result = store.ConfirmExpired, "It was asked more than 24 hours ago: nothing was done. Ask again if it is still needed."
		case approve && dev == nil:
			result = "It was not approved from the person's paired browser: nothing was done."
		case approve:
			state = store.ConfirmApproved
		}
		s.chiefSettle(ctx, c, state, by, result, dev)
	}
}

// chiefConfirmsOnly: every request in rs is one of Chief's confirmations (its own approval cards).
func (s *Server) chiefConfirmsOnly(ctx context.Context, rs []store.Request) bool {
	if len(rs) == 0 {
		return false
	}
	for _, rq := range rs {
		if rq.Source != store.SourceChief {
			return false
		}
		if _, err := s.store.GetChiefConfirm(ctx, rq.ID); err != nil {
			return false
		}
	}
	return true
}

// chiefSettle decides a pending confirmation (or proposal) once: state approved runs it with dev (the
// confirming person's device), any other state drops it with result. It records the outcome in the
// audit log and notes it in Chief's stream (stored delivered: it never wakes Chief); it answers the
// final state and result, and false when the confirmation was decided already (nothing changed).
func (s *Server) chiefSettle(ctx context.Context, c *store.ChiefConfirm, state, by, result string, dev *devices.Device) (string, string, bool) {
	changed, err := s.store.DecideChiefConfirm(ctx, c.ID, state, by)
	if err != nil || !changed {
		return c.State, c.Result, false
	}
	outcome := store.AuditRejected
	if state == store.ConfirmApproved {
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
		if c.Target != "" {
			body = fmt.Sprintf("minbox: your proposal %s on request %s (%s) was %s by the person. %s", c.ID, c.Target, c.Summary, state, result)
		}
		// A note in Chief's stream for the person's history, stored as delivered: it never starts a
		// turn of Chief's (Chief runs only when the person writes to it). Chief reads the outcome on
		// demand: its audit log (chief_list what=audit) or its stream.
		ctx := context.WithoutCancel(ctx)
		if stream, err := s.store.StreamThread(ctx, chief.ID); err == nil {
			if _, err := s.store.AddMessage(ctx, stream, store.NewMessage{Author: store.AuthorUser, Body: body, Kind: KindChiefResult, Delivered: true}); err == nil {
				s.publishThread(chief.ID, stream)
			}
		}
	}
	return state, result, true
}

// chiefExecute runs a confirmed call with the confirming person's device (never nil) as the decider.
func (s *Server) chiefExecute(ctx context.Context, c *store.ChiefConfirm, dev *devices.Device) (string, bool) {
	if dev == nil {
		return "It failed: no paired browser approved it.", true
	}
	var e jobj
	_ = json.Unmarshal(c.Args, &e)
	d := *dev
	d.Name += " via Chief"
	do := func(method, path string, body any, ok func(v any) string) (string, bool) {
		status, v := s.chiefDo(ctx, &d, method, path, nil, body)
		if status < 200 || status > 299 {
			return "It failed: " + failText(status, v), true
		}
		return ok(v), false
	}
	fixed := func(text string) func(any) string { return func(any) string { return text } }
	switch c.Tool {
	case "chief_agent":
		switch argStr(e, "action") {
		case "start":
			pid := argStr(e, "project_id")
			return do("POST", "/api/sessions", jobj{"project_id": pid, "agent": argStr(e, "agent"), "name": argStr(e, "name")}, func(v any) string {
				return "Started agent " + jtext(jget(v, "name")) + " (" + jtext(jget(v, "id")) + ", " + jtext(jget(v, "agent")) + ")."
			})
		case "delete":
			id := argStr(e, "session_id")
			if sess, err := s.store.GetSession(ctx, id); err != nil || sess.Role == store.RoleChief || !chiefIDRe.MatchString(id) {
				return "It failed: no such agent.", true
			}
			return do("DELETE", "/api/sessions/"+id, nil, fixed("Deleted the agent "+id+"."))
		}
	case "chief_send":
		body, _ := e["body"].(string)
		if strings.HasPrefix(body, "!") || goalCommandRe.MatchString(body) {
			body = `\` + body
		}
		req := jobj{"words": body, "project_id": argStr(e, "project_id"), "to": "new", "agent": argStr(e, "agent"), "name": argStr(e, "name")}
		if t := argStr(e, "task_id"); t != "" {
			req["task_id"] = t
		}
		return do("POST", "/api/v3/new", req, func(v any) string {
			return "Started a new agent " + jtext(jget(v, "session_id")) + " and sent it the message (via Chief)."
		})
	case "chief_project":
		switch argStr(e, "action") {
		case "create":
			if why := s.chiefBadProjectDir(ctx, argStr(e, "dir")); why != "" {
				return "It failed: " + why, true
			}
			return do("POST", "/api/projects", jobj{"dir": argStr(e, "dir"), "name": argStr(e, "name"), "host_id": argStr(e, "host_id")}, func(v any) string {
				return "Created project " + jtext(jget(v, "name")) + " (" + jtext(jget(v, "id")) + ")."
			})
		case "delete":
			id := argStr(e, "project_id")
			if !chiefIDRe.MatchString(id) {
				return "It failed: no such project.", true
			}
			return do("DELETE", "/api/projects/"+id, nil, fixed("Deleted the project "+id+"."))
		}
	case "chief_host":
		id := argStr(e, "host_id")
		if !chiefIDRe.MatchString(id) {
			return "It failed: no such host.", true
		}
		return do("POST", "/api/hosts/"+id+"/restart", jobj{"resume": true}, fixed("Restarted the terminal host "+id+"."))
	case "chief_answer":
		rq, err := s.store.GetRequest(ctx, argStr(e, "request_id"))
		if err != nil {
			return "It failed: the request is gone.", true
		}
		if rq.Status != store.RequestOpen {
			return "Nothing was done: the request is already " + rq.Status + ".", true
		}
		if rq.Kind == store.RequestCommand {
			return do("POST", "/api/v3/messages/"+rq.MessageID+"/commands", jobj{"allow": []string{rq.CommandID}}, fixed("Allowed the command of request "+rq.ID+"; it runs now."))
		}
		a, what := chiefAnswerOf(e, rq.ID)
		if a == nil {
			return "It failed: no answer.", true
		}
		return do("POST", "/api/v3/requests/answer", jobj{"answers": []any{a}}, fixed("Answered request "+rq.ID+": "+what+"."))
	}
	return "It failed: minbox does not know the call " + c.Tool + ".", true
}
