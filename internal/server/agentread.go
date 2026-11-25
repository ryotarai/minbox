package server

import (
	"context"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/ryotarai/minbox/internal/store"
)

// The mod's read-only navigation API: projects, sessions, search and paged reads of an agent's
// stream (and the older thread lists and reads, for integrations of before v3). Every answer is bounded and a projection of the stored rows: no tokens,
// notification destinations, Slack settings or device data ever pass through here.

const (
	agentListMax      = 200 // most rows of a list
	agentListDefault  = 50
	agentSnippetBytes = 300 // a thread's last_body in a list
	agentMsgBytes     = 8000
	agentReadBytes    = 60000 // a thread read's bodies together
	agentReadDefault  = 30
	agentReadMax      = 100
)

// cutBytes cuts s to at most n bytes on a rune boundary; cut reports whether it was shortened.
func cutBytes(s string, n int) (out string, cut bool) {
	if len(s) <= n {
		return s, false
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n], true
}

func queryLimit(r *http.Request, def, max int) int {
	n, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if n <= 0 {
		return def
	}
	return min(n, max)
}

func queryFlag(r *http.Request, key string) bool {
	v := r.URL.Query().Get(key)
	return v == "1" || v == "true"
}

// ---- projects ----

type agentProject struct {
	ID           string     `json:"id"`
	Name         string     `json:"name"`
	Dir          string     `json:"dir"`
	HostID       string     `json:"host_id"`
	HostName     string     `json:"host_name,omitempty"`
	DefaultAgent string     `json:"default_agent"`
	Pinned       bool       `json:"pinned"`
	Archived     bool       `json:"archived"`
	SessionCount int        `json:"session_count"`
	LiveSessions int        `json:"live_sessions"`
	OpenTasks    int        `json:"open_tasks"` // tasks not done
	NeedsYou     int        `json:"needs_you"`  // open tasks waiting on the person (needs_you)
	Unread       int        `json:"unread"`     // unread agent messages
	LastActivity time.Time  `json:"last_activity"`
	Sessions     []agentSes `json:"sessions,omitempty"`
}

type agentSes struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	Title        string    `json:"title"`
	Cwd          string    `json:"cwd"`
	Status       string    `json:"status"`
	Agent        string    `json:"agent"`
	Kind         string    `json:"kind"`
	ProjectID    string    `json:"project_id"`
	HostID       string    `json:"host_id"`
	HostName     string    `json:"host_name,omitempty"`
	Archived     bool      `json:"archived"`
	Unread       int       `json:"unread"`
	Waiting      int       `json:"waiting"`
	LastActivity time.Time `json:"last_activity"`
	Self         bool      `json:"self,omitempty"`
}

func agentSessionOf(sess store.Session, names map[string]string, self string) agentSes {
	return agentSes{ID: sess.ID, Name: sess.Name, Title: sess.Title, Cwd: sess.Cwd, Status: sess.Status, Agent: sess.Agent, Kind: sess.Kind,
		ProjectID: sess.ProjectID, HostID: sess.HostID, HostName: names[sess.HostID], Archived: sess.ArchivedAt != nil,
		Unread: sess.Unread, Waiting: sess.Waiting, LastActivity: sess.LastActivity, Self: sess.ID == self}
}

// projectCounts: per project, its open tasks, how many of them need the person, and the unread
// agent messages of its agents' conversations.
type projectCounts struct{ openTasks, needsYou, unread int }

func (s *Server) projectCounts(r *http.Request) (map[string]*projectCounts, error) {
	out := map[string]*projectCounts{}
	of := func(id string) *projectCounts {
		c := out[id]
		if c == nil {
			c = &projectCounts{}
			out[id] = c
		}
		return c
	}
	tasks, err := s.store.ListTasks(r.Context(), store.TaskQuery{DoneLimit: 1})
	if err != nil {
		return nil, err
	}
	for _, t := range tasks {
		if t.Status == store.TaskDone {
			continue
		}
		c := of(t.ProjectID)
		c.openTasks++
		if t.Status == store.TaskNeedsYou {
			c.needsYou++
		}
	}
	threads, err := s.store.ListAllThreads(r.Context())
	if err != nil {
		return nil, err
	}
	for _, t := range threads {
		if t.ArchivedAt == nil && t.Unread > 0 {
			of(t.ProjectID).unread += t.Unread
		}
	}
	return out, nil
}

func agentProjectOf(p store.Project, names map[string]string, counts map[string]*projectCounts) agentProject {
	out := agentProject{ID: p.ID, Name: p.Name, Dir: p.Dir, HostID: p.HostID, HostName: names[p.HostID], DefaultAgent: p.DefaultAgent,
		Pinned: p.PinnedAt != nil, Archived: p.ArchivedAt != nil, SessionCount: p.SessionCount,
		LiveSessions: p.LiveSessions, LastActivity: p.LastActivity}
	if c := counts[p.ID]; c != nil {
		out.OpenTasks, out.NeedsYou, out.Unread = c.openTasks, c.needsYou, c.unread
	}
	return out
}

func (s *Server) agentListProjects(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	ps, err := s.store.ListProjects(r.Context(), queryFlag(r, "archived"))
	if err != nil {
		storeError(w, err)
		return
	}
	counts, err := s.projectCounts(r)
	if err != nil {
		storeError(w, err)
		return
	}
	names := s.hostNames(r.Context())
	out := []agentProject{}
	for _, p := range ps {
		out = append(out, agentProjectOf(p, names, counts))
	}
	if len(out) > agentListMax {
		out = out[:agentListMax]
	}
	writeJSON(w, 200, out)
}

func (s *Server) agentGetProject(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	p, err := s.store.GetProject(r.Context(), r.PathValue("id"))
	if err != nil {
		httpError(w, 404, "no such project")
		return
	}
	counts, err := s.projectCounts(r)
	if err != nil {
		storeError(w, err)
		return
	}
	names := s.hostNames(r.Context())
	out := agentProjectOf(*p, names, counts)
	all, err := s.store.ListSessions(r.Context())
	if err != nil {
		storeError(w, err)
		return
	}
	out.Sessions = []agentSes{}
	for _, x := range all {
		if x.ProjectID == p.ID && x.Kind == store.KindClaude {
			out.Sessions = append(out.Sessions, agentSessionOf(x, names, sess.ID))
		}
	}
	sort.SliceStable(out.Sessions, func(i, j int) bool { return out.Sessions[i].LastActivity.After(out.Sessions[j].LastActivity) })
	if len(out.Sessions) > agentListDefault {
		out.Sessions = out.Sessions[:agentListDefault]
	}
	writeJSON(w, 200, out)
}

// ---- sessions ----

// agentListSessions: agent sessions (not shells), newest activity first. Filters: project_id,
// status, agent, archived=1 (archived ones instead of live ones), limit.
func (s *Server) agentListSessions(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	q := r.URL.Query()
	all, err := s.store.ListSessions(r.Context())
	if err != nil {
		storeError(w, err)
		return
	}
	names := s.hostNames(r.Context())
	archived := queryFlag(r, "archived")
	out := []agentSes{}
	for _, x := range all {
		if x.Kind != store.KindClaude || (x.ArchivedAt != nil) != archived {
			continue
		}
		if v := q.Get("project_id"); v != "" && x.ProjectID != v {
			continue
		}
		if v := q.Get("status"); v != "" && x.Status != v {
			continue
		}
		if v := q.Get("agent"); v != "" && x.Agent != v {
			continue
		}
		out = append(out, agentSessionOf(x, names, sess.ID))
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].LastActivity.After(out[j].LastActivity) })
	total := len(out)
	if lim := queryLimit(r, agentListDefault, agentListMax); len(out) > lim {
		out = out[:lim]
	}
	writeJSON(w, 200, map[string]any{"sessions": out, "total": total, "has_more": total > len(out)})
}

// ---- threads ----

type agentThreadRow struct {
	ID            string    `json:"id"`
	Subject       string    `json:"subject"`
	Name          string    `json:"name,omitempty"`
	SessionID     string    `json:"session_id"`
	SessionName   string    `json:"session_name"`
	ProjectID     string    `json:"project_id"`
	ProjectName   string    `json:"project_name"`
	Status        string    `json:"status"`
	Section       string    `json:"section"`
	UpdatedAt     time.Time `json:"updated_at"`
	Unread        int       `json:"unread"`
	OpenQuestions int       `json:"open_questions"`
	MessageCount  int       `json:"message_count"`
	LastAuthor    string    `json:"last_author"`
	LastBody      string    `json:"last_body"`
	Archived      bool      `json:"archived"`
	Self          bool      `json:"self,omitempty"` // a thread of the calling session
}

// agentInbox lists threads across sessions, newest first. Filters: project_id, session_id (or
// "self"), status, awaiting=person|agent, unread=1, q (words in subject, name, last message),
// archived=1 (archived threads instead of live ones), limit.
func (s *Server) agentInbox(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	q := r.URL.Query()
	status := q.Get("status")
	if status != "" {
		v, ok := store.NormalizeThreadStatus(status)
		if !ok && status != "blocked" {
			httpError(w, 400, "status must be working, need_action, blocked or finished")
			return
		}
		if ok {
			status = v
		}
	}
	awaiting := q.Get("awaiting")
	if awaiting != "" && awaiting != "person" && awaiting != "agent" {
		httpError(w, 400, "awaiting must be person or agent")
		return
	}
	sessionID := q.Get("session_id")
	if sessionID == "self" {
		sessionID = sess.ID
	}
	archived := queryFlag(r, "archived")
	words := strings.Fields(strings.ToLower(q.Get("q")))
	var threads []store.Thread
	var err error
	if sessionID != "" {
		threads, err = s.store.ListThreads(r.Context(), sessionID)
	} else {
		threads, err = s.store.ListAllThreads(r.Context())
	}
	if err != nil {
		storeError(w, err)
		return
	}
	sessNames := map[string]string{}
	if all, err := s.store.ListSessions(r.Context()); err == nil {
		for _, x := range all {
			sessNames[x.ID] = x.Name
		}
	}
	rows := []agentThreadRow{}
	for _, t := range threads {
		if (t.ArchivedAt != nil) != archived {
			continue
		}
		if v := q.Get("project_id"); v != "" && t.ProjectID != v {
			continue
		}
		if status != "" && t.Status != status {
			continue
		}
		if awaiting == "person" && t.Status != store.ThreadNeedAction && t.OpenQuestions == 0 {
			continue
		}
		if awaiting == "agent" && t.LastAuthor != store.AuthorUser {
			continue
		}
		if queryFlag(r, "unread") && t.Unread == 0 {
			continue
		}
		if len(words) > 0 {
			hay := strings.ToLower(t.Subject + " " + t.Name + " " + t.LastBody)
			ok := true
			for _, w := range words {
				ok = ok && strings.Contains(hay, w)
			}
			if !ok {
				continue
			}
		}
		last, _ := cutBytes(strings.Join(strings.Fields(t.LastBody), " "), agentSnippetBytes)
		rows = append(rows, agentThreadRow{ID: t.ID, Subject: t.Subject, Name: t.Name, SessionID: t.SessionID, SessionName: sessNames[t.SessionID],
			ProjectID: t.ProjectID, ProjectName: t.ProjectName, Status: t.Status, Section: t.Section, UpdatedAt: t.UpdatedAt, Unread: t.Unread,
			OpenQuestions: t.OpenQuestions, MessageCount: t.MessageCount, LastAuthor: t.LastAuthor, LastBody: last, Archived: t.ArchivedAt != nil,
			Self: t.SessionID == sess.ID})
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].UpdatedAt.After(rows[j].UpdatedAt) })
	total := len(rows)
	if lim := queryLimit(r, agentListDefault, agentListMax); len(rows) > lim {
		rows = rows[:lim]
	}
	writeJSON(w, 200, map[string]any{"threads": rows, "total": total, "has_more": total > len(rows)})
}

// ---- reading one thread ----

type agentAtt struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
	Type string `json:"type,omitempty"`
	Path string `json:"path"`
	Ref  string `json:"ref,omitempty"`
}

type agentMsg struct {
	ID           string     `json:"id"`
	Author       string     `json:"author"`
	Body         string     `json:"body"`
	Truncated    bool       `json:"truncated,omitempty"`
	BodyBytes    int        `json:"body_bytes,omitempty"` // the full body's size when cut
	CreatedAt    time.Time  `json:"created_at"`
	Kind         string     `json:"kind,omitempty"` // minbox's own message (minboxOwnKind), else ""
	Via          string     `json:"via,omitempty"`  // the person's message: store.ViaChief or store.ViaSlack
	Questions    []string   `json:"questions,omitempty"`
	Attachments  []agentAtt `json:"attachments,omitempty"`
	InlineImages []agentAtt `json:"inline_images,omitempty"`
	// The task the message is about, and (in a stream) the earlier conversation it was written in.
	TaskID    string `json:"task_id,omitempty"`
	TaskTitle string `json:"task_title,omitempty"`
	Segment   string `json:"segment,omitempty"`
}

func attsOf(in []store.Attachment) []agentAtt {
	var out []agentAtt
	for _, a := range in {
		out = append(out, agentAtt{ID: a.ID, Name: a.Name, Kind: a.Kind, Type: a.Type, Path: a.Path, Ref: a.Ref})
	}
	return out
}

// agentReadThread answers any thread by id (read-only, also another session's): the newest
// `limit` messages (default 30, at most 100), older ones with `before` (a message id from
// next_before). Each body is cut at 8000 bytes and the bodies together at 60000 (the oldest of
// the page drop first, so the newest stay); has_more and next_before say how to go on. The API of
// read_thread before v3 (integrations of before protocol 1); read_stream is GET /api/agent/stream.
func (s *Server) agentReadThread(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	th, err := s.store.GetThread(r.Context(), r.PathValue("id"))
	if err != nil {
		httpError(w, 404, "no such thread")
		return
	}
	s.agentReadMessages(w, r, sess, []store.Thread{*th}, th)
}

// agentReadStream answers an agent's stream (read_stream), read-only when it is another agent's:
// session_id (a session id; "" or "self" = the caller's), or thread_id (the older read_thread's
// argument): a stream's id reads that stream, an earlier conversation's id just that conversation.
// The stream is the session's conversations together, oldest first (as the person's view shows
// it); paging as agentReadThread.
func (s *Server) agentReadStream(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	ctx := r.Context()
	q := r.URL.Query()
	sid := strings.TrimSpace(q.Get("session_id"))
	if sid == "" || sid == "self" {
		sid = sess.ID
	}
	if tid := strings.TrimSpace(q.Get("thread_id")); tid != "" {
		th, err := s.store.GetThread(ctx, tid)
		if err != nil {
			httpError(w, 404, "no conversation "+tid)
			return
		}
		if th.Kind != store.ThreadStream {
			s.agentReadMessages(w, r, sess, []store.Thread{*th}, th)
			return
		}
		sid = th.SessionID
	}
	owner, err := s.store.GetSession(ctx, sid)
	if err != nil || owner.Kind == store.KindShell {
		httpError(w, 404, "no agent session "+sid+" (list_sessions lists them)")
		return
	}
	ths, err := s.store.ListThreads(ctx, sid)
	if err != nil {
		storeError(w, err)
		return
	}
	stream, err := s.store.StreamThread(ctx, sid)
	if err != nil {
		storeError(w, err)
		return
	}
	var head *store.Thread
	for i := range ths {
		if ths[i].ID == stream {
			head = &ths[i]
		}
	}
	if head == nil {
		head = &store.Thread{ID: stream, SessionID: sid, Kind: store.ThreadStream}
	}
	s.agentReadMessages(w, r, sess, ths, head)
}

// agentReadMessages pages the messages of the threads (one conversation, or a session's stream with
// its earlier conversations) as agentReadThread describes; head is what the answer says it is.
func (s *Server) agentReadMessages(w http.ResponseWriter, r *http.Request, sess *store.Session, ths []store.Thread, head *store.Thread) {
	ctx := r.Context()
	v, err := s.loadView(ctx, ths)
	if err != nil {
		storeError(w, err)
		return
	}
	msgs := v.msgs
	total := len(msgs)
	end := total
	if before := r.URL.Query().Get("before"); before != "" {
		end = -1
		for i, m := range msgs {
			if m.ID == before {
				end = i
				break
			}
		}
		if end < 0 {
			httpError(w, 400, "before is not a message of this conversation")
			return
		}
	}
	limit := queryLimit(r, agentReadDefault, agentReadMax)
	start := max(0, end-limit)
	page := []agentMsg{}
	size := 0
	openQuestions := 0
	for _, m := range msgs {
		openQuestions += m.Open
	}
	// Newest first until the byte budget is spent, then back to chronological order.
	i := end - 1
	for ; i >= start; i-- {
		m := msgs[i]
		body, cut := cutBytes(m.Body, agentMsgBytes)
		if cut {
			body += "\n… [message cut: " + strconv.Itoa(len(m.Body)-len(body)) + " more bytes]"
		}
		if size+len(body) > agentReadBytes && len(page) > 0 {
			break
		}
		size += len(body)
		am := agentMsg{ID: m.ID, Author: m.Author, Body: body, Truncated: cut, CreatedAt: m.CreatedAt, Via: m.Via,
			Attachments: attsOf(m.Attachments), InlineImages: attsOf(m.InlineImages)}
		if cut {
			am.BodyBytes = len(m.Body)
		}
		if minboxOwnKind(m.Kind) {
			am.Kind = m.Kind
		}
		for _, q := range m.Questions {
			am.Questions = append(am.Questions, q.Prompt)
		}
		if len(m.Tasks) > 0 {
			am.TaskID, am.TaskTitle = m.Tasks[0].TaskID, m.Tasks[0].Title
		}
		if m.Segment != nil && head.Kind == store.ThreadStream {
			am.Segment = m.Segment.Subject
		}
		page = append(page, am)
	}
	for a, b := 0, len(page)-1; a < b; a, b = a+1, b-1 {
		page[a], page[b] = page[b], page[a]
	}
	older := i + 1 // messages before the page's first
	out := map[string]any{
		"id": head.ID, "kind": head.Kind, "subject": head.Subject, "session_id": head.SessionID, "project_id": head.ProjectID, "project_name": head.ProjectName,
		"status": head.Status, "section": head.Section, "updated_at": head.UpdatedAt, "unread": head.Unread, "open_questions": openQuestions,
		"message_count": total, "messages": page, "has_more": older > 0, "older": older,
		"own": head.SessionID == sess.ID,
	}
	if older > 0 && len(page) > 0 {
		out["next_before"] = page[0].ID
	}
	if owner, err := s.store.GetSession(ctx, head.SessionID); err == nil {
		out["session_name"] = owner.Name
		if head.ProjectID == "" {
			out["project_id"] = owner.ProjectID
			if p, err := s.store.GetProject(ctx, owner.ProjectID); err == nil {
				out["project_name"] = p.Name
			}
		}
	}
	writeJSON(w, 200, out)
}

// ---- search ----

// agentTaskHit is a task search finds.
type agentTaskHit struct {
	ID          string    `json:"id"`
	Title       string    `json:"title"`
	Status      string    `json:"status"`
	Kind        string    `json:"kind,omitempty"`
	ProjectID   string    `json:"project_id"`
	ProjectName string    `json:"project_name,omitempty"`
	Snippet     string    `json:"snippet,omitempty"`
	UpdatedAt   time.Time `json:"updated_at"`
}

// agentHit is a message or file hit, with the task its message is about.
type agentHit struct {
	store.Hit
	TaskID string `json:"task_id,omitempty"`
}

// agentSearch is the search for the mod: tasks (title, summary, detail, report, steps), messages
// and files (names), with snippets, optionally within a project or a session (an agent: its tasks
// and its stream).
func (s *Server) agentSearch(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	ctx := r.Context()
	q := r.URL.Query()
	if strings.TrimSpace(q.Get("q")) == "" {
		httpError(w, 400, "q is required")
		return
	}
	sessionID := q.Get("session_id")
	if sessionID == "self" {
		sessionID = sess.ID
	}
	from := q.Get("from")
	if from != "" && from != "agent" && from != "user" {
		httpError(w, 400, "from must be agent or user")
		return
	}
	lim := queryLimit(r, 20, 50)
	projectID := q.Get("project_id")
	res, err := s.store.Search(ctx, store.SearchQuery{Q: q.Get("q"), SessionID: sessionID, From: from, Limit: lim})
	if err != nil {
		storeError(w, err)
		return
	}
	projectOf := map[string]string{}
	if projectID != "" {
		all, err := s.store.ListSessions(ctx)
		if err != nil {
			storeError(w, err)
			return
		}
		for _, x := range all {
			projectOf[x.ID] = x.ProjectID
		}
	}
	keep := func(hs []store.Hit) []agentHit {
		out := []agentHit{}
		for _, h := range hs {
			if projectID != "" && projectOf[h.SessionID] != projectID {
				continue
			}
			h.Snippet, _ = cutBytes(h.Snippet, 400)
			out = append(out, agentHit{Hit: h})
			if len(out) >= lim {
				break
			}
		}
		return out
	}
	msgs, files := keep(res.Messages), keep(res.Files)
	var ids []string
	for _, h := range append(append([]agentHit{}, msgs...), files...) {
		if h.MessageID != "" {
			ids = append(ids, h.MessageID)
		}
	}
	if tags, err := s.store.TasksOf(ctx, ids); err == nil {
		for _, hs := range [][]agentHit{msgs, files} {
			for i := range hs {
				if ts := tags[hs[i].MessageID]; len(ts) > 0 {
					hs[i].TaskID = ts[0].TaskID
				}
			}
		}
	}
	tasks := []agentTaskHit{}
	if from == "" {
		tasks, err = s.searchTasks(ctx, q.Get("q"), projectID, sessionID, lim)
		if err != nil {
			storeError(w, err)
			return
		}
	}
	writeJSON(w, 200, map[string]any{"tasks": tasks, "messages": msgs, "files": files})
}

// searchTasks finds the tasks whose title, summary, detail, report or steps hold every word of q
// (case-insensitive): open ones first, newest change first.
func (s *Server) searchTasks(ctx context.Context, q, projectID, sessionID string, lim int) ([]agentTaskHit, error) {
	words := strings.Fields(strings.ToLower(q))
	ts, err := s.store.ListTasks(ctx, store.TaskQuery{ProjectID: projectID, SessionID: sessionID})
	if err != nil {
		return nil, err
	}
	names := map[string]string{}
	if ps, err := s.store.ListProjects(ctx, false); err == nil {
		for _, p := range ps {
			names[p.ID] = p.Name
		}
	}
	out := []agentTaskHit{}
	for _, t := range ts {
		parts := []string{t.Title, t.Summary, t.Detail, t.Report}
		for _, st := range store.FlatSteps(t.Steps) {
			parts = append(parts, st.Text)
		}
		for _, c := range t.Criteria {
			parts = append(parts, c.Text)
		}
		hay := strings.ToLower(strings.Join(parts, "\n"))
		ok := len(words) > 0
		for _, w := range words {
			ok = ok && strings.Contains(hay, w)
		}
		if !ok {
			continue
		}
		snip := ""
		if !strings.Contains(strings.ToLower(t.Title), words[0]) {
			// Where the first word is, when the title does not show it.
			for _, part := range parts[1:] {
				if i := strings.Index(strings.ToLower(part), words[0]); i >= 0 {
					from := max(0, i-80)
					for from > 0 && !utf8.RuneStart(part[from]) {
						from--
					}
					snip, _ = cutBytes(strings.Join(strings.Fields(part[from:]), " "), 240)
					break
				}
			}
		}
		out = append(out, agentTaskHit{ID: t.ID, Title: t.Title, Status: t.Status, Kind: t.Kind, ProjectID: t.ProjectID,
			ProjectName: names[t.ProjectID], Snippet: snip, UpdatedAt: t.UpdatedAt})
		if len(out) >= lim {
			break
		}
	}
	return out, nil
}
