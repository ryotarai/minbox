package server

import (
	"context"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/ryotarai/minbox/internal/question"
	"github.com/ryotarai/minbox/internal/store"
)

// minbox v3 (docs/v3/redesign.md, docs/v3/api.md): the Board of tasks and goals, a task's view (its
// tagged messages from every agent's stream), an agent's stream, tags, read state, search. The
// person's messages still go through the reply machinery of the session's stream thread.

const (
	v3DoneWindow   = 7 * 24 * time.Hour
	v3DoneLimit    = 50
	v3StreamLimit  = 200
	v3SearchLimit  = 60
	v3ExcerptChars = 240
)

// V3Message is a message as the v3 views show it: with its agent (session), its tags and, for a
// message of an older thread, that thread (the stream shows a divider where it changes).
type V3Message struct {
	store.Message
	SessionID string          `json:"session_id"`
	Tasks     []store.TaskRef `json:"tasks"`
	Segment   *Segment        `json:"segment,omitempty"`
	// Open: the questions of this (agent) message still waiting on the person.
	Open int `json:"open"`
	// AnswersTo (the person's answers): the agent message they answer and the questions answered,
	// so the answer reads on its own where that message is not shown (another task, not loaded).
	AnswersTo *AnswersTo `json:"answers_to,omitempty"`
	// Requests (an agent message): the requests it made, in any state (the stream shows a short line
	// for them; the tray and the Inbox answer the open ones).
	Requests []store.Request `json:"requests,omitempty"`
}

// AnswersTo is the agent message a person's answers are to.
type AnswersTo struct {
	MessageID string `json:"message_id"`
	// TaskID: the task that message is in ("" when it is in none).
	TaskID string `json:"task_id,omitempty"`
	// Line: the start of that message's prose.
	Line      string              `json:"line,omitempty"`
	Questions []question.Question `json:"questions"`
}

// Segment is the older thread a message belongs to.
type Segment struct {
	ID      string `json:"id"`
	Subject string `json:"subject"`
}

// BoardTask is a task (or goal) with what the Board shows about it.
type BoardTask struct {
	store.Task
	// OpenQuestions: the open questions in its messages (the "? n" mark). They never put it in NEEDS
	// YOU: only its status (needs_you) does.
	OpenQuestions int       `json:"open_questions"`
	Unread        int       `json:"unread"`
	MessageCount  int       `json:"message_count"`
	LastActivity  time.Time `json:"last_activity"`
	// LastAgent: the session of the newest tagged agent message (else the first assigned agent):
	// where a reply from the task goes by default.
	LastAgent string `json:"last_agent"`
	// Goals: how many of its criteria are met; its tasks.
	CriteriaDone int      `json:"criteria_done"`
	TaskIDs      []string `json:"task_ids,omitempty"`
	// LastLine: the start of the newest agent message about it (what the agent said last).
	LastLine string `json:"last_line"`
	// Requests: its open requests; BlockingRequests: the ones that block (they make it needs_you).
	Requests         int `json:"requests"`
	BlockingRequests int `json:"blocking_requests"`
	// The Inbox's cards (docs/v3/api.md):
	// OpenMessages (a needs_you task): its agent messages whose questions, actions or commands still
	// wait on the person, oldest first (the newest few).
	OpenMessages []V3Message `json:"open_messages,omitempty"`
	// ReportMessage (a done task with an unread agent message): its newest agent message, the
	// finished-work report; UnreadIDs: its unread agent messages (marking them read clears it).
	ReportMessage *V3Message `json:"report_message,omitempty"`
	UnreadIDs     []string   `json:"unread_ids,omitempty"`
	// AnsweredAt: when the person last answered (a message, an answer, a command allowed or denied)
	// if the agent has said nothing and the status has not changed since: the ball is with the agent.
	AnsweredAt *time.Time `json:"answered_at,omitempty"`
	// LaterAt (the Inbox's Later column, the person's own): when the person deferred the card, and
	// until when (nil: until something new happens on it). Never in the agents' API.
	LaterAt    *time.Time `json:"later_at,omitempty"`
	LaterUntil *time.Time `json:"later_until,omitempty"`
	// activity: its newest message or status change (what brings it back from Later).
	activity time.Time
}

// inboxOpenMax caps a needs_you task's open messages on its card.
const inboxOpenMax = 4

// lastLine is a line to show for a message in a list: its first line of prose (no markdown marks, no
// question blocks), at most 160 characters.
func lastLine(body string) string {
	inBlock := false
	for _, l := range strings.Split(body, "\n") {
		t := strings.TrimSpace(l)
		if strings.HasPrefix(t, ":::") {
			inBlock = t != ":::" && !inBlock
			continue
		}
		if inBlock || t == "" || strings.HasPrefix(t, "```") || strings.HasPrefix(t, "|") || strings.HasPrefix(t, "---") {
			continue
		}
		t = strings.TrimLeft(t, "#>-*0123456789. ")
		t = strings.NewReplacer("**", "", "`", "", "__", "").Replace(t)
		t = strings.TrimSpace(t)
		if t == "" {
			continue
		}
		return truncRunes(t, 160)
	}
	return ""
}

// openOf counts the open questions of a message as derive left it (answered and closed ones out).
func openOf(m *store.Message) int {
	if m.Author != store.AuthorAgent {
		return 0
	}
	n := 0
	for _, q := range m.Questions {
		if q.Kind != question.Text && q.Kind != question.Action && settled(q) {
			continue
		}
		if a, ok := m.AnswerState[q.Key]; ok && !a.Empty() {
			continue
		}
		if _, closed := m.Closed[q.Key]; closed {
			continue
		}
		n++
	}
	return n
}

func settled(q question.Question) bool {
	for _, c := range q.Choices {
		if c.Settled {
			return true
		}
	}
	return false
}

// v3View is what the Board and the task view are computed from: the messages of the live sessions
// (of a project), with their tags.
type v3View struct {
	msgs    []V3Message
	byID    map[string]int
	threads map[string]*store.Thread
	// byTask: the indexes in msgs of each task's messages, oldest first.
	byTask map[string][]int
	// openReqs: each task's open requests and how many of them block.
	openReqs map[string][2]int
}

func (s *Server) loadView(ctx context.Context, ths []store.Thread) (*v3View, error) {
	all, byThread, _ := flattenThreads(ths)
	ids := make([]string, len(all))
	for i := range all {
		ids[i] = all[i].ID
	}
	tags, err := s.store.TasksOf(ctx, ids)
	if err != nil {
		return nil, err
	}
	v := &v3View{byID: map[string]int{}, threads: byThread, byTask: map[string][]int{}}
	reqsOf := map[string][]store.Request{}
	if len(byThread) > 0 {
		tids := make([]string, 0, len(byThread))
		for id := range byThread {
			tids = append(tids, id)
		}
		if rs, err := s.store.ListRequests(ctx, store.RequestQuery{ThreadIDs: tids}); err == nil {
			for _, r := range rs {
				reqsOf[r.MessageID] = append(reqsOf[r.MessageID], r)
				if r.Status == store.RequestOpen && r.TaskID != "" {
					if v.openReqs == nil {
						v.openReqs = map[string][2]int{}
					}
					c := v.openReqs[r.TaskID]
					c[0]++
					if r.Blocking {
						c[1]++
					}
					v.openReqs[r.TaskID] = c
				}
			}
		}
	}
	for _, m := range all {
		// minbox's older requests to place messages in tasks (no longer sent) are not shown.
		if m.Kind == store.KindPlace {
			continue
		}
		th := byThread[m.ThreadID]
		vm := V3Message{Message: m, SessionID: th.SessionID, Tasks: tags[m.ID], Requests: reqsOf[m.ID]}
		if vm.Tasks == nil {
			vm.Tasks = []store.TaskRef{}
		}
		if th.Kind != store.ThreadStream {
			vm.Segment = &Segment{ID: th.ID, Subject: firstNonEmpty(th.Name, th.Subject)}
		}
		// An older thread's question counts while that thread still waits on the person.
		if th.Kind == store.ThreadStream || th.Section == store.SectionStopped || th.Section == store.SectionHolding || th.Section == store.SectionWaiting {
			vm.Open = openOf(&m)
		}
		// Commands waiting for the person's Allow or Deny wait on them like questions.
		for _, c := range m.RunCommands {
			if c.State == store.RunPending {
				vm.Open++
			}
		}
		if m.Author == store.AuthorUser && m.AnswersFor != "" && len(m.Answers) > 0 {
			if qi, ok := v.byID[m.AnswersFor]; ok {
				vm.AnswersTo = answersTo(&v.msgs[qi], m.Answers)
			}
		}
		v.byID[m.ID] = len(v.msgs)
		for _, tg := range vm.Tasks {
			v.byTask[tg.TaskID] = append(v.byTask[tg.TaskID], len(v.msgs))
		}
		v.msgs = append(v.msgs, vm)
	}
	return v, nil
}

// answersTo names the agent message q that answers are to, with the questions they answer (prompts
// only: no choices or context), in q's order.
func answersTo(q *V3Message, answers []question.Answer) *AnswersTo {
	keys := map[string]bool{}
	for _, a := range answers {
		keys[a.Key] = true
	}
	out := &AnswersTo{MessageID: q.ID, Line: lastLine(q.Body), Questions: []question.Question{}}
	if len(q.Tasks) > 0 {
		out.TaskID = q.Tasks[0].TaskID
	}
	for _, x := range q.Questions {
		if keys[x.Key] {
			out.Questions = append(out.Questions, question.Question{Key: x.Key, Kind: x.Kind, Prompt: x.Prompt, Group: x.Group})
		}
	}
	return out
}

func flattenThreads(ths []store.Thread) ([]store.Message, map[string]*store.Thread, error) {
	byID := map[string]*store.Thread{}
	var out []store.Message
	for i := range ths {
		byID[ths[i].ID] = &ths[i]
		out = append(out, ths[i].Messages...)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CreatedAt.Before(out[j].CreatedAt) })
	return out, byID, nil
}

// boardTask derives a task's Board fields from the view.
func (v *v3View) boardTask(t store.Task, tasks []store.Task) BoardTask {
	b := BoardTask{Task: t, LastActivity: t.UpdatedAt}
	b.Requests, b.BlockingRequests = v.openReqs[t.ID][0], v.openReqs[t.ID][1]
	var lastAgentAt, lastPersonAt time.Time
	var open []int
	lastAgentMsg := -1
	for _, i := range v.byTask[t.ID] {
		m := &v.msgs[i]
		if m.Kind == store.KindPlace || m.Kind == store.KindRunResult || m.Kind == KindIdleNudge || m.Kind == KindChiefResult || m.Kind == KindChiefDigest || m.Kind == KindPromptUpdate {
			continue
		}
		b.MessageCount++
		b.OpenQuestions += m.Open
		if m.Author == store.AuthorAgent {
			if m.ReadAt == nil {
				b.Unread++
				b.UnreadIDs = append(b.UnreadIDs, m.ID)
			}
			b.LastAgent = m.SessionID
			if l := lastLine(m.Body); l != "" {
				b.LastLine = l
			}
			lastAgentAt, lastAgentMsg = m.CreatedAt, i
			if m.Open > 0 {
				open = append(open, i)
			}
			// A command allowed or denied is the person's answer too.
			for _, c := range m.RunCommands {
				if c.DecidedAt != nil && c.DecidedAt.After(lastPersonAt) {
					lastPersonAt = *c.DecidedAt
				}
			}
		} else if m.CreatedAt.After(lastPersonAt) {
			lastPersonAt = m.CreatedAt
		}
		if m.CreatedAt.After(b.LastActivity) {
			b.LastActivity = m.CreatedAt
		}
		if m.CreatedAt.After(b.activity) {
			b.activity = m.CreatedAt
		}
	}
	if t.StatusAt != nil && t.StatusAt.After(b.activity) {
		b.activity = *t.StatusAt
	}
	if !lastPersonAt.IsZero() && lastPersonAt.After(lastAgentAt) && (t.StatusAt == nil || lastPersonAt.After(*t.StatusAt)) {
		at := lastPersonAt
		b.AnsweredAt = &at
	}
	if t.Status == store.TaskNeedsYou {
		if len(open) > inboxOpenMax {
			open = open[len(open)-inboxOpenMax:]
		}
		for _, i := range open {
			b.OpenMessages = append(b.OpenMessages, v.msgs[i])
		}
	}
	// A task the person closed themselves has no report for them to read.
	if t.Status == store.TaskDone && t.ManualStatus != store.TaskDone && b.Unread > 0 && lastAgentMsg >= 0 {
		m := v.msgs[lastAgentMsg]
		b.ReportMessage = &m
	} else {
		b.UnreadIDs = nil
	}
	if b.LastAgent == "" && len(t.Agents) > 0 {
		b.LastAgent = t.Agents[0].SessionID
	}
	if t.Kind == store.KindGoal && t.Auto.SessionID != "" {
		b.LastAgent = t.Auto.SessionID
	}
	for _, c := range t.Criteria {
		if c.Done {
			b.CriteriaDone++
		}
	}
	for _, x := range tasks {
		if x.ParentID == t.ID {
			b.TaskIDs = append(b.TaskIDs, x.ID)
		}
	}
	return b
}

// GET /api/v3/board?project=<id>: the Board: tasks and goals with their derived fields (open ones,
// then the done ones of the last week), and per-agent counts: unread agent messages, and needs_you, the
// open tasks set to needs_you whose replies go to the agent (last_agent). NEEDS YOU is the tasks whose
// status is needs_you; an open question alone never puts anything there.
func (s *Server) v3Board(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	project := r.URL.Query().Get("project")
	ths, err := s.store.ProjectThreads(ctx, project)
	if err != nil {
		storeError(w, err)
		return
	}
	v, err := s.loadView(ctx, ths)
	if err != nil {
		storeError(w, err)
		return
	}
	tasks, err := s.store.ListTasks(ctx, store.TaskQuery{ProjectID: project, DoneSince: time.Now().Add(-v3DoneWindow), DoneLimit: v3DoneLimit})
	if err != nil {
		storeError(w, err)
		return
	}
	// A done task's unread report stays until it is read (the Inbox's To read): done tasks older
	// than the window with an unread agent message come along (the newest few).
	listed := map[string]bool{}
	for _, t := range tasks {
		listed[t.ID] = true
	}
	var unreadDone []string
	for i := len(v.msgs) - 1; i >= 0 && len(unreadDone) < v3DoneLimit; i-- {
		m := &v.msgs[i]
		if m.Author != store.AuthorAgent || m.ReadAt != nil {
			continue
		}
		for _, tg := range m.Tasks {
			if !listed[tg.TaskID] && tg.Status == store.TaskDone {
				listed[tg.TaskID] = true
				unreadDone = append(unreadDone, tg.TaskID)
			}
		}
	}
	if more, err := s.store.TasksByID(ctx, unreadDone); err == nil {
		for _, t := range more {
			if t.Status == store.TaskDone && (project == "" || t.ProjectID == project) {
				tasks = append(tasks, t)
			}
		}
	}
	type agentCount struct {
		Unread   int `json:"unread"`
		NeedsYou int `json:"needs_you"`
		// Requests: the agent's open requests (the badge on the agent).
		Requests int `json:"requests"`
	}
	agents := map[string]*agentCount{}
	agent := func(id string) *agentCount {
		a := agents[id]
		if a == nil {
			a = &agentCount{}
			agents[id] = a
		}
		return a
	}
	out := make([]BoardTask, 0, len(tasks))
	for _, t := range tasks {
		out = append(out, v.boardTask(t, tasks))
	}
	// The open requests (the Inbox's request cards): of the project's live agents.
	reqs, err := s.v3Requests(ctx, store.RequestQuery{ProjectID: project, Status: store.RequestOpen})
	if err != nil {
		storeError(w, err)
		return
	}
	later, err := s.inboxLater(ctx, out, reqs)
	if err != nil {
		storeError(w, err)
		return
	}
	// A task in needs you for its blocking requests, all of them in Later, is not counted either.
	asking := map[string]bool{}
	for _, r := range reqs {
		if r.Blocking {
			_, aside := later[r.ID]
			asking[r.TaskID] = asking[r.TaskID] || !aside
		}
	}
	for i := range out {
		b := &out[i]
		if l, ok := later[b.ID]; ok && l.Kind == store.LaterTask {
			b.LaterAt, b.LaterUntil = &l.At, l.Until
			continue // Later: not counted on its agent
		}
		if ask, ok := asking[b.ID]; ok && !ask {
			continue
		}
		if b.Status == store.TaskNeedsYou && b.LastAgent != "" {
			agent(b.LastAgent).NeedsYou++
		}
	}
	for _, m := range v.msgs {
		a := agent(m.SessionID)
		if m.Author == store.AuthorAgent && m.ReadAt == nil {
			a.Unread++
		}
	}
	for i := range reqs {
		r := &reqs[i]
		r.LaterAt, r.LaterUntil = nil, nil // the rules applied (inboxLater) say, not the stored copy
		if l, ok := later[r.ID]; ok && l.Kind == store.LaterRequest {
			r.LaterAt, r.LaterUntil = &l.At, l.Until
			continue
		}
		agent(r.SessionID).Requests++
	}
	writeJSON(w, 200, map[string]any{"tasks": out, "agents": agents, "requests": reqs})
}

// GET /api/v3/tasks/{id}: a task (or goal) with its tagged messages from every stream (oldest first),
// each with how many untagged messages of the same stream lie between it and the previous tagged one
// (the "show context" gap), its timeline, and its tasks when it is a goal.
func (s *Server) v3Task(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	t, err := s.store.GetTask(ctx, r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	ids, err := s.store.TaskMessageIDs(ctx, t.ID)
	if err != nil {
		storeError(w, err)
		return
	}
	// The sessions the tagged messages are in: their whole streams (for the gaps).
	sessions := map[string]bool{}
	for _, id := range ids {
		if sid, _, err := s.store.MessageSession(ctx, id); err == nil {
			sessions[sid] = true
		}
	}
	var ths []store.Thread
	for sid := range sessions {
		more, err := s.store.ListThreads(ctx, sid)
		if err != nil {
			storeError(w, err)
			return
		}
		ths = append(ths, more...)
	}
	v, err := s.loadView(ctx, ths)
	if err != nil {
		storeError(w, err)
		return
	}
	tagged := map[string]bool{}
	for _, id := range ids {
		tagged[id] = true
	}
	type item struct {
		V3Message
		Gap int `json:"gap"` // untagged messages of its stream since the previous tagged one there
	}
	items := []item{}
	lastIdx := map[string]int{} // session → index in v.msgs of its previous tagged message
	for i, m := range v.msgs {
		if !tagged[m.ID] {
			continue
		}
		gap := 0
		if prev, ok := lastIdx[m.SessionID]; ok {
			for j := prev + 1; j < i; j++ {
				if v.msgs[j].SessionID == m.SessionID {
					gap++
				}
			}
		}
		lastIdx[m.SessionID] = i
		items = append(items, item{V3Message: m, Gap: gap})
	}
	evs, err := s.store.TaskEvents(ctx, t.ID)
	if err != nil {
		storeError(w, err)
		return
	}
	all, err := s.store.ListTasks(ctx, store.TaskQuery{ProjectID: t.ProjectID})
	if err != nil {
		storeError(w, err)
		return
	}
	bt := v.boardTask(*t, all)
	children := []BoardTask{}
	for _, x := range all {
		if x.ParentID == t.ID {
			children = append(children, v.boardTask(x, all))
		}
	}
	var parent *store.Task
	if t.ParentID != "" {
		parent, _ = s.store.GetTask(ctx, t.ParentID)
	}
	// The task's open requests: the tray above its composer.
	reqs, err := s.v3Requests(ctx, store.RequestQuery{TaskID: t.ID, Status: store.RequestOpen, Running: true})
	if err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"task": bt, "messages": items, "events": evs, "tasks": children, "goal": parent, "requests": reqs})
}

// GET /api/v3/sessions/{id}/stream?limit=&before=<msg>&after=<msg>: the agent's stream, oldest first:
// the newest `limit` messages (before a message, when given), or the messages between after and
// before (the context of a task's gap). has_more says older ones exist.
func (s *Server) v3Stream(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	sid := r.PathValue("id")
	if _, err := s.store.GetSession(ctx, sid); err != nil {
		storeError(w, err)
		return
	}
	ths, err := s.store.ListThreads(ctx, sid)
	if err != nil {
		storeError(w, err)
		return
	}
	v, err := s.loadView(ctx, ths)
	if err != nil {
		storeError(w, err)
		return
	}
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 || limit > 1000 {
		limit = v3StreamLimit
	}
	end := len(v.msgs)
	if b := q.Get("before"); b != "" {
		if i, ok := v.byID[b]; ok {
			end = i
		}
	}
	start := max(0, end-limit)
	if a := q.Get("after"); a != "" {
		if i, ok := v.byID[a]; ok {
			start = i + 1
		}
	}
	if start > end {
		start = end
	}
	msgs := v.msgs[start:end]
	if msgs == nil {
		msgs = []V3Message{}
	}
	tasks, err := s.store.ListTasks(ctx, store.TaskQuery{SessionID: sid, DoneSince: time.Now().Add(-v3DoneWindow), DoneLimit: 20})
	if err != nil {
		storeError(w, err)
		return
	}
	stream, _ := s.store.StreamThread(ctx, sid)
	evs := s.v3StreamTaskEvents(ctx, sid, v.msgs, start, end, q.Get("after") != "")
	// The agent's open requests (and its commands still running): the tray above the composer.
	reqs, err := s.v3Requests(ctx, store.RequestQuery{SessionID: sid, Status: store.RequestOpen, Running: true})
	if err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"messages": msgs, "has_more": start > 0 && q.Get("after") == "", "tasks": tasks, "stream_thread_id": stream, "task_events": evs, "requests": reqs})
}

// POST /api/v3/sessions/{id}/messages: the person writes to the agent (in its stream). The body is
// the reply's ({words, answers_for?, answers?, uploads?, annotations?, urgent?, resume?}) plus
// task_id: the task the message is about (a message from a task view; task_ids, the older name, takes
// one). A message answering a question of
// an older thread goes to that thread.
func (s *Server) v3Send(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	sid := r.PathValue("id")
	sess, err := s.store.GetSession(ctx, sid)
	if err != nil {
		storeError(w, err)
		return
	}
	if sess.Kind == store.KindShell {
		httpError(w, 400, "a shell has no stream")
		return
	}
	thread, err := s.store.StreamThread(ctx, sid)
	if err != nil {
		storeError(w, err)
		return
	}
	if th := r.URL.Query().Get("thread"); th != "" {
		// Answers to a question of an older thread go to that thread.
		if t, err := s.store.GetThread(ctx, th); err == nil && t.SessionID == sid {
			thread = th
		}
	}
	r.SetPathValue("id", thread)
	s.reply(w, r)
}

// POST /api/v3/new {to: <session id> | "new" | "", project_id, agent?, name?, env?, words, task_id?, uploads?}:
// the composer's message: to an agent's stream, or to a new agent (session) started for it. Without
// to, the helper picks one of the project's live agents for the words, else a new agent starts.
func (s *Server) v3New(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var req struct {
		To        string   `json:"to"`
		ProjectID string   `json:"project_id"`
		Agent     string   `json:"agent"`
		Name      string   `json:"name"`
		Words     string   `json:"words"`
		Env       agentEnv `json:"env"` // to "new": the new agent's environment variables (see agentEnv)
		// to "new": start it from this custom agent (customagents.go).
		CustomAgent string `json:"custom_agent"`
	}
	body, ok := peekJSON(w, r, &req)
	if !ok {
		return
	}
	to := req.To
	switch to {
	case "":
		pid := strings.TrimSpace(req.ProjectID)
		if _, err := s.store.GetProject(ctx, pid); err != nil {
			httpError(w, 400, "pick an agent, or a project for the message")
			return
		}
		sess, _, err := s.agentFor(ctx, pid, strings.TrimSpace(req.Agent), strings.TrimSpace(req.Name), req.Words, "new message")
		if errors.Is(err, errChiefNeedsNewAgent) {
			httpError(w, 409, err.Error())
			return
		}
		if err != nil {
			httpError(w, 400, err.Error())
			return
		}
		to = sess.ID
	case "new":
		if chiefCreateBlocked(ctx) {
			httpError(w, 409, errChiefNeedsNewAgent.Error())
			return
		}
		if store.ViaOf(ctx) == store.ViaChief {
			req.Env, req.CustomAgent = nil, "" // never Chief's: variables or a custom executable
		}
		sess, err := s.sessions.CreateAgentFrom(ctx, store.KindClaude, strings.TrimSpace(req.Agent), strings.TrimSpace(req.Name), "", "", strings.TrimSpace(req.ProjectID), req.Env, strings.TrimSpace(req.CustomAgent))
		if err != nil {
			httpError(w, 400, err.Error())
			return
		}
		to = sess.ID
		s.hub.publish(Event{Type: "sessions"})
	}
	r.Body = body
	r.SetPathValue("id", to)
	s.v3Send(w, r)
}

// PATCH /api/v3/tasks/{id} {title?, status?, steps?, criteria?, parent_id?, summary?, kind?}: the person
// edits a task. kind "goal" makes a task a goal ("" or "task" makes a goal a task again, ending its run).
// A goal whose criteria the person sets all met is done and its run stops, as when the agent ticks them.
func (s *Server) v3PatchTask(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Title    *string           `json:"title"`
		Status   *string           `json:"status"`
		Summary  *string           `json:"summary"`
		Steps    *[]store.TaskStep `json:"steps"`
		Criteria *[]store.TaskStep `json:"criteria"`
		ParentID *string           `json:"parent_id"`
		Kind     *string           `json:"kind"`
	}
	if !decode(w, r, &body) {
		return
	}
	ctx := r.Context()
	f := store.TaskFields{Title: body.Title, Status: body.Status, Summary: body.Summary, Steps: body.Steps, Criteria: body.Criteria, ParentID: body.ParentID}
	if body.Kind != nil {
		k := strings.TrimSpace(*body.Kind)
		switch k {
		case store.KindGoal:
		case "", "task":
			k = ""
		default:
			httpError(w, 400, "kind must be goal or task")
			return
		}
		f.Kind = &k
	}
	cur, err := s.store.GetTask(ctx, r.PathValue("id"))
	if err != nil {
		v3TaskError(w, err)
		return
	}
	t, err := s.store.UpdateTask(ctx, cur.ID, "", f)
	if err != nil {
		v3TaskError(w, err)
		return
	}
	switch {
	case t.Kind == store.KindGoal && cur.Kind != store.KindGoal:
		_ = s.store.AddTaskEvent(ctx, t.ID, "goal", "Made a goal (you)", "", "")
	case t.Kind != store.KindGoal && cur.Kind == store.KindGoal:
		_ = s.store.AddTaskEvent(ctx, t.ID, "goal", "Made a task (you)", "", "")
		if t.Auto.State == store.AutoRunning || t.Auto.State == store.AutoPaused {
			s.stopAuto(ctx, t, store.AutoReasonByYou, "it is a task now")
		}
	}
	if t.Kind == store.KindGoal && body.Criteria != nil && body.Status == nil && criteriaMet(t.Criteria) && t.Status != store.TaskDone {
		d := store.TaskDone
		if nt, err := s.store.UpdateTask(ctx, t.ID, "", store.TaskFields{Status: &d}); err == nil {
			t = nt
		}
	}
	if t.Status == store.TaskDone && cur.Status != store.TaskDone {
		// Done by the person: what it still asked expires.
		s.closeTaskRequests(ctx, t.ID)
	}
	if t.Kind == store.KindGoal && t.Status == store.TaskDone && t.Auto.State == store.AutoRunning {
		why := "done"
		if criteriaMet(t.Criteria) {
			why = "met"
		}
		s.stopAuto(ctx, t, store.AutoReasonMet, why)
		t, _ = s.store.GetTask(ctx, t.ID)
	}
	s.publishTasks()
	writeJSON(w, 200, t)
}

// criteriaMet: a goal has criteria and every one is ticked.
func criteriaMet(cs []store.TaskStep) bool {
	met := len(cs) > 0
	for _, c := range cs {
		met = met && c.Done
	}
	return met
}

// POST /api/v3/tasks {project_id, title, kind?, criteria?, session_id?, autonomous?, max_turns?,
// message_ids?}: the person makes a task (the tag picker's "New task") or a goal (New goal: its
// criteria, its agent, its autonomous run started at once when asked) and tags messages with it.
func (s *Server) v3CreateTask(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ProjectID  string           `json:"project_id"`
		Title      string           `json:"title"`
		Kind       string           `json:"kind"`
		Criteria   []store.TaskStep `json:"criteria"`
		SessionID  string           `json:"session_id"`
		Autonomous bool             `json:"autonomous"`
		MaxTurns   int              `json:"max_turns"`
		MessageIDs []string         `json:"message_ids"`
	}
	if !decode(w, r, &body) {
		return
	}
	ctx := r.Context()
	project := body.ProjectID
	if project == "" && len(body.MessageIDs) > 0 {
		if sid, _, err := s.store.MessageSession(ctx, body.MessageIDs[0]); err == nil {
			if sess, err := s.store.GetSession(ctx, sid); err == nil {
				project = sess.ProjectID
			}
		}
	}
	if project == "" && body.SessionID != "" {
		if sess, err := s.store.GetSession(ctx, body.SessionID); err == nil {
			project = sess.ProjectID
		}
	}
	kind := ""
	f := store.TaskFields{Title: &body.Title, Kind: &kind}
	if body.Kind == store.KindGoal {
		kind = store.KindGoal
		if len(body.Criteria) > 0 {
			f.Criteria = &body.Criteria
		}
	}
	if body.Autonomous {
		if kind != store.KindGoal || body.SessionID == "" {
			httpError(w, 400, "an autonomous run needs a goal with an agent (session_id)")
			return
		}
		if sess, err := s.store.GetSession(ctx, body.SessionID); err != nil || sess.ArchivedAt != nil {
			httpError(w, 400, "no such agent")
			return
		}
	}
	t, err := s.store.CreateTask(ctx, project, "", f)
	if err != nil {
		v3TaskError(w, err)
		return
	}
	if body.SessionID != "" {
		_, _ = s.store.AddTaskAgent(ctx, t.ID, body.SessionID, store.RoleAssigned)
	}
	if _, err := s.store.LinkMessages(ctx, t.ID, body.MessageIDs, store.LinkPerson); err != nil {
		storeError(w, err)
		return
	}
	t, _ = s.store.GetTask(ctx, t.ID)
	if body.Autonomous {
		s.startAuto(ctx, t, body.SessionID, body.MaxTurns, "you")
		t, _ = s.store.GetTask(ctx, t.ID)
	}
	s.publishTasks()
	writeJSON(w, 201, t)
}

func v3TaskError(w http.ResponseWriter, err error) {
	if errors.Is(err, store.ErrTaskTitle) || errors.Is(err, store.ErrInvalidTaskStatus) {
		httpError(w, 400, err.Error())
		return
	}
	storeError(w, err)
}

// PUT /api/v3/messages/{id}/task {task_id} (POST /api/v3/messages/{id}/tasks, the older name, is the
// same): the person moves a message to a task. A message belongs to exactly one task, so it leaves the
// one it was in; both tasks' timelines say so.
func (s *Server) v3SetTask(w http.ResponseWriter, r *http.Request) {
	var body struct {
		TaskID string `json:"task_id"`
	}
	if !decode(w, r, &body) {
		return
	}
	ctx := r.Context()
	mid := r.PathValue("id")
	to, err := s.store.GetTask(ctx, body.TaskID)
	if err != nil {
		storeError(w, err)
		return
	}
	if _, _, err := s.store.MessageSession(ctx, mid); err != nil {
		storeError(w, err)
		return
	}
	from, _ := s.store.TaskOfMessage(ctx, mid)
	added, err := s.store.LinkMessages(ctx, to.ID, []string{mid}, store.LinkPerson)
	if err != nil {
		storeError(w, err)
		return
	}
	if len(added) > 0 {
		s.syncMessagesTasks(ctx, added, []string{from})
		if from != "" {
			_ = s.store.AddTaskEvent(ctx, from, "unlink", "A message moved by you to “"+to.Title+"”", "", mid)
			_ = s.store.AddTaskEvent(ctx, to.ID, "link", "A message moved here by you", "", mid)
		} else {
			_ = s.store.AddTaskEvent(ctx, to.ID, "link", "A message added by you", "", mid)
		}
		s.publishTasks()
	}
	s.publishMessage(ctx, mid)
	writeJSON(w, 200, map[string]any{"ok": true, "added": len(added) > 0, "task_id": to.ID, "from": from})
}

// DELETE /api/v3/messages/{id}/tasks/{task}: kept for older clients. A message is always in exactly
// one task: it is moved to another (PUT …/task), never taken out, so its task answers 409.
func (s *Server) v3UnlinkTask(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	mid, tid := r.PathValue("id"), r.PathValue("task")
	cur, err := s.store.TaskOfMessage(ctx, mid)
	if err != nil {
		storeError(w, err)
		return
	}
	if cur == tid {
		httpError(w, 409, "a message is always about exactly one task: move it to another task instead")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "removed": false})
}

// POST /api/v3/messages/{id}/move {to?, title?, from? (ignored: the reply's own task)}: "Move to
// another task…" on an agent reply: the reply and the person's messages it answered (its turn) that
// were in the reply's task move to `to`, or to a new task named `title`. A task the agent created in
// that turn that is left with no messages is deleted.
func (s *Server) v3Move(w http.ResponseWriter, r *http.Request) {
	var body struct {
		From  string `json:"from"`
		To    string `json:"to"`
		Title string `json:"title"`
	}
	if !decode(w, r, &body) {
		return
	}
	ctx := r.Context()
	m, err := s.store.GetMessage(ctx, r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	sid, _, err := s.store.MessageSession(ctx, m.ID)
	if err != nil {
		storeError(w, err)
		return
	}
	to := body.To
	if to == "" {
		sess, err := s.store.GetSession(ctx, sid)
		if err != nil {
			storeError(w, err)
			return
		}
		t, err := s.store.CreateTask(ctx, sess.ProjectID, "", store.TaskFields{Title: &body.Title})
		if err != nil {
			v3TaskError(w, err)
			return
		}
		_, _ = s.store.AddTaskAgent(ctx, t.ID, sid, store.RoleAssigned)
		to = t.ID
	} else if _, err := s.store.GetTask(ctx, to); err != nil {
		storeError(w, err)
		return
	}
	from, _ := s.store.TaskOfMessage(ctx, m.ID)
	// The turn's messages go along when they were with the reply (or in no task); one the person put
	// in another task stays there.
	ids := []string{m.ID}
	for _, id := range m.TurnOf {
		if cur, _ := s.store.TaskOfMessage(ctx, id); cur == "" || cur == from {
			ids = append(ids, id)
		}
	}
	if _, err := s.store.LinkMessages(ctx, to, ids, store.LinkPerson); err != nil {
		storeError(w, err)
		return
	}
	removed := ""
	if from != "" && from != to {
		if ft, err := s.store.GetTask(ctx, from); err == nil {
			title := ""
			if toTask, _ := s.store.GetTask(ctx, to); toTask != nil {
				title = toTask.Title
			}
			_ = s.store.AddTaskEvent(ctx, ft.ID, "unlink", "Messages moved by you to “"+title+"”", "", m.ID)
			if n, _ := s.store.TaskCount(ctx, ft.ID); n == 0 && m.Decision == store.DecisionCreated && m.DecisionTask == ft.ID {
				_ = s.store.DeleteTask(ctx, ft.ID)
				removed = ft.Title
			}
		}
	}
	_ = s.store.AddTaskEvent(ctx, to, "link", "Messages moved here by you", "", m.ID)
	_ = s.store.SetDecision(ctx, m.ID, store.DecisionMoved, to, m.TurnOf)
	s.syncMessagesTasks(ctx, ids, []string{from})
	s.publishTasks()
	s.publishMessage(ctx, m.ID)
	writeJSON(w, 200, map[string]any{"ok": true, "task_id": to, "removed_task": removed})
}

// POST /api/v3/read {message_ids}: messages shown on screen are read.
func (s *Server) v3Read(w http.ResponseWriter, r *http.Request) {
	var body struct {
		MessageIDs []string `json:"message_ids"`
	}
	if !decode(w, r, &body) {
		return
	}
	n, err := s.store.MarkMessagesRead(r.Context(), body.MessageIDs)
	if err != nil {
		storeError(w, err)
		return
	}
	if n > 0 {
		s.hub.publish(Event{Type: "sessions"})
		s.publishTasks()
	}
	writeJSON(w, 200, map[string]int64{"marked": n})
}

// POST /api/v3/unread {message_ids}: "Mark unread from here": the agent's messages count as new again.
func (s *Server) v3Unread(w http.ResponseWriter, r *http.Request) {
	var body struct {
		MessageIDs []string `json:"message_ids"`
	}
	if !decode(w, r, &body) {
		return
	}
	n, err := s.store.MarkMessagesUnread(r.Context(), body.MessageIDs)
	if err != nil {
		storeError(w, err)
		return
	}
	if n > 0 {
		s.hub.publish(Event{Type: "sessions"})
		s.publishTasks()
	}
	writeJSON(w, 200, map[string]int64{"marked": n})
}

// GET /api/v3/search?q=&project=: tasks and messages that have q.
func (s *Server) v3Search(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q, project := r.URL.Query().Get("q"), r.URL.Query().Get("project")
	tasks, err := s.store.SearchTasks(ctx, project, q)
	if err != nil {
		storeError(w, err)
		return
	}
	msgs, err := s.store.SearchMessages(ctx, project, q, v3SearchLimit)
	if err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"tasks": tasks, "messages": msgs})
}

func (s *Server) publishTasks() { s.hub.publish(Event{Type: "tasks"}) }

// publishMessage tells the browsers a message's thread (and the tasks) changed.
func (s *Server) publishMessage(ctx context.Context, messageID string) {
	sid, _, err := s.store.MessageSession(ctx, messageID)
	if err != nil {
		return
	}
	if th, err := s.store.ThreadOfMessage(ctx, messageID); err == nil {
		s.publishThread(sid, th)
	}
	s.publishTasks()
}
