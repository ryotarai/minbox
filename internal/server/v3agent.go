package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ryotarai/minbox/internal/question"
	"github.com/ryotarai/minbox/internal/store"
)

// The v3 agent contract (docs/v3/redesign.md §4.5, §7): the agent talks in its stream, and decides for
// the person's messages of a turn which task they are about: an existing one (send_message task_id)
// or new work (create_task). Every message belongs to exactly one task: what a turn leaves in none,
// minbox asks the agent to place (v3place.go). The server puts the reply in its task, the turn's
// person's messages that are in no task yet with it, and records the decision on the reply (shown
// under it).

// turnState is what the server remembers of a session's current turn: the person's messages it
// answers (Key: the newest one's id), the tasks the agent created in it, the person's messages its
// first create_task put in that task until a reply says which task they are about (Provisional), and
// whether a reply already carried the turn's decision.
type turnState struct {
	Key         string
	Created     []string
	Provisional []string
	Decided     bool
}

type turns struct {
	mu sync.Mutex
	m  map[string]*turnState
}

var v3Turns = &turns{m: map[string]*turnState{}}

// get returns the session's turn state for the turn whose person's messages are cand (a new turn
// when they changed).
func (t *turns) get(sessionID string, cand []string) *turnState {
	t.mu.Lock()
	defer t.mu.Unlock()
	key := ""
	if len(cand) > 0 {
		key = cand[len(cand)-1]
	}
	st := t.m[sessionID]
	if st == nil || (key != "" && st.Key != key) {
		st = &turnState{Key: key}
		t.m[sessionID] = st
	}
	return st
}

func (t *turns) end(sessionID string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	delete(t.m, sessionID)
}

// sendStatusMissing is what send_message answers when it carries no task_status (an agent whose
// tool schema predates it learns it here): nothing is stored or delivered for that call.
const sendStatusMissing = "send_message needs task_status: the status of this message's task once the person reads it. " +
	"needs_you when the message asks the person something (a decision, an answer, an approval, an action) and your work waits on it; " +
	"done when it reports finished work; working when your work goes on; blocked when you wait on something outside the person (CI, another session). " +
	"Nothing was sent: send the same message again with task_status (working | needs_you | blocked | done)."

// sendStatusInvalid is what send_message answers when task_status is not a task status.
const sendStatusInvalid = "task_status must be working, needs_you, blocked or done (the status of this message's task after it). Nothing was sent: send the message again with one of them."

// sendStatusConflict: the older key status (an alias of task_status) disagrees with task_status.
const sendStatusConflict = "task_status and status (its older name) disagree: pass task_status only. Nothing was sent: send the message again."

// replyStatus reads send_message's task_status (status is its older name, kept as an alias) and
// answers the normalized status, or the refusal the agent reads.
func replyStatus(taskStatus, status string) (string, string) {
	a, b := strings.TrimSpace(taskStatus), strings.TrimSpace(status)
	if a == "" && b == "" {
		return "", sendStatusMissing
	}
	var na, nb string
	if a != "" {
		v, ok := store.NormalizeTaskStatus(a)
		if !ok {
			return "", sendStatusInvalid
		}
		na = v
	}
	if b != "" {
		v, ok := store.NormalizeTaskStatus(b)
		if !ok {
			return "", sendStatusInvalid
		}
		nb = v
	}
	switch {
	case na != "" && nb != "" && na != nb:
		return "", sendStatusConflict
	case na != "":
		return na, ""
	}
	return nb, ""
}

// reasonLen caps a task's reason (one line).
const reasonLen = 300

// needsYouReasonMissing is what create_task, update_task and send_message answer when they set a task
// to needs_you without saying what the person is needed for: nothing is changed or sent.
const needsYouReasonMissing = "needs_you needs a reason: say what you need from the person. Pass reason (one line, e.g. \"Pick the database for the cache\"), " +
	"or ask with `requests` (a question, an action, a command to approve, an approval). " +
	"If nothing is needed from the person, use working, or blocked when you wait on something else. Nothing was changed or sent: call again with a reason."

// replyReason is the reason a send_message with task_status needs_you gives: its reason, else what
// the message asks (its first question, action or command; "+N more" for the rest). "" when it asks
// nothing.
func replyReason(reason string, qs []question.Question, cmds []store.RunCommandSpec) string {
	if r := truncRunes(strings.Join(strings.Fields(reason), " "), reasonLen); r != "" {
		return r
	}
	var items []string
	for _, q := range qs {
		if q.Kind == question.Action {
			items = append(items, "Do: "+q.Prompt)
		} else {
			items = append(items, q.Prompt)
		}
	}
	for _, c := range cmds {
		items = append(items, "Approve: "+firstNonEmpty(c.Description, c.Command))
	}
	if len(items) == 0 {
		return ""
	}
	r := strings.Join(strings.Fields(items[0]), " ")
	if len(items) > 1 {
		r += " (+" + strconv.Itoa(len(items)-1) + " more)"
	}
	return truncRunes(r, reasonLen)
}

// oneTaskError is what send_message answers when it names more than one task.
const oneTaskError = "a message belongs to exactly one task: pass task_id with the one task this message is about (task_ids, its older name, takes one id). Pick the task it is mainly about; send another message for another task"

// oneTask merges send_message's task_id and its older alias task_ids (one element) into the one task
// named ("" when none); more than one task is an error (the text tells the agent to pick one).
func oneTask(taskID string, taskIDs []string) ([]string, string) {
	out := []string{}
	for _, id := range append([]string{taskID}, taskIDs...) {
		if id = strings.TrimSpace(id); id != "" {
			out = appendNew(out, id)
		}
	}
	if len(out) > 1 {
		return nil, oneTaskError + " (got " + strings.Join(out, ", ") + ")."
	}
	return out, ""
}

// taskOpenTo: the agent may name the task (send_message, update_task, list_requests): a task of its
// project, or one it is on in another project (Chief handed it a task of Chief's with chief_send
// task_id, e.g. a Slack DM's, so the agent's answers go to that task and its Slack thread).
func taskOpenTo(t *store.Task, sess *store.Session) bool {
	if t.ProjectID == "" || t.ProjectID == sess.ProjectID {
		return true
	}
	for _, a := range t.Agents {
		if a.SessionID == sess.ID {
			return true
		}
	}
	return false
}

// sameProjectTasks checks task ids: each must be a task of the session's project (or one it is on,
// taskOpenTo).
func (s *Server) sameProjectTasks(ctx context.Context, sess *store.Session, ids []string) ([]string, string) {
	out := []string{}
	seen := map[string]bool{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		t, err := s.store.GetTask(ctx, id)
		if err != nil || !taskOpenTo(t, sess) {
			return nil, "no task " + id + " in this project (list_tasks lists them; create_task makes one)"
		}
		out = append(out, id)
	}
	return out, ""
}

// untaggedOf is the messages among ids that have no tag.
func (s *Server) untaggedOf(ctx context.Context, ids []string) ([]string, map[string][]store.TaskRef) {
	tags, _ := s.store.TasksOf(ctx, ids)
	out := []string{}
	for _, id := range ids {
		if len(tags[id]) == 0 {
			out = append(out, id)
		}
	}
	return out, tags
}

// replyTask decides the one task an agent reply is about (docs/v3/redesign.md §4.5, revision 8):
//   - the task the reply names (send_message task_id) wins;
//   - else the turn's context, and only when it points at exactly one task: the single task the
//     agent created in this turn, else the task of the person's messages the reply answers (when
//     they are all about one task);
//   - else none: the reply stays in no task (send_message's result says so; the agent places it with
//     create_task / update_task message_ids).
//
// source is how the link is made: LinkAgent when the agent named or created the task, LinkAuto when
// it is inherited from the person's messages.
func replyTask(named string, created []string, turnTasks []string) (task, source string) {
	switch {
	case named != "":
		return named, store.LinkAgent
	case len(created) == 1:
		return created[0], store.LinkAgent
	case len(created) == 0 && len(turnTasks) == 1:
		return turnTasks[0], store.LinkAuto
	}
	return "", ""
}

// v3AgentReply runs after an agent message was stored: it puts the message in its one task (see
// replyTask), the turn's person's messages that are in no task yet in the same task, and records the
// decision. It returns the reply's task (nil when it is in
// none) and the decision ("" when the reply carries none).
func (s *Server) v3AgentReply(ctx context.Context, sess *store.Session, messageID string, taskIDs []string) ([]string, string) {
	cand, _ := s.store.TurnMessages(ctx, sess.ID)
	st := v3Turns.get(sess.ID, cand)
	untagged, tags := s.untaggedOf(ctx, cand)
	turnTasks := []string{}
	for _, id := range cand {
		for _, tg := range tags[id] {
			turnTasks = appendNew(turnTasks, tg.TaskID)
		}
	}
	named := ""
	if len(taskIDs) > 0 {
		named = taskIDs[0]
	}
	task, source := replyTask(named, st.Created, turnTasks)
	all := []string{}
	if task != "" {
		all = append(all, task)
		_, _ = s.store.LinkMessages(ctx, task, []string{messageID}, source)
		_, _ = s.store.PlaceMessages(ctx, task, untagged, source)
		// The person's messages the turn's first create_task put in its task go with the reply's
		// task instead (unless something moved them since).
		if len(st.Provisional) > 0 && len(st.Created) > 0 && task != st.Created[0] {
			move := []string{}
			for _, id := range st.Provisional {
				if cur, _ := s.store.TaskOfMessage(ctx, id); cur == st.Created[0] {
					move = append(move, id)
				}
			}
			_, _ = s.store.LinkMessages(ctx, task, move, source)
		}
		st.Provisional = nil
		_, _ = s.store.AddTaskAgent(ctx, task, sess.ID, store.RoleInvolved)
	}
	decision := ""
	if len(cand) > 0 && !st.Decided {
		st.Decided = true
		switch {
		case task == "":
			decision = store.DecisionNone
		case slices.Contains(st.Created, task):
			decision = store.DecisionCreated
		default:
			decision = store.DecisionExisting
		}
		_ = s.store.SetDecision(ctx, messageID, decision, task, cand)
	}
	if len(all) > 0 || decision != "" {
		s.publishTasks()
	}
	return all, decision
}

// v3TagPersonMessage puts the person's new message in its task: the task of the view they wrote
// from, else, for answers, the task of the message they answer. A done task they write to stays
// done: the agent reopens it (send_message task_status working) when the message asks for more work.
func (s *Server) v3TagPersonMessage(ctx context.Context, sessionID, messageID string, taskIDs []string, answersFor string) {
	changed := false
	if len(taskIDs) > 1 {
		taskIDs = taskIDs[:1]
	}
	for _, id := range taskIDs {
		t, err := s.store.GetTask(ctx, id)
		if err != nil {
			continue
		}
		if added, _ := s.store.LinkMessages(ctx, id, []string{messageID}, store.LinkPerson); len(added) > 0 {
			changed = true
		}
		if isNew, _ := s.store.AddTaskAgent(ctx, id, sessionID, store.RoleAssigned); isNew && len(t.Agents) > 0 {
			name := sessionID
			if sess, err := s.store.GetSession(ctx, sessionID); err == nil {
				name = sess.Name
			}
			_ = s.store.AddTaskEvent(ctx, id, "handoff", "Handed to "+name+" by you", sessionID, messageID)
		}
	}
	if answersFor != "" {
		if tid, _ := s.store.TaskOfMessage(ctx, answersFor); tid != "" {
			if added, _ := s.store.PlaceMessages(ctx, tid, []string{messageID}, store.LinkAuto); len(added) > 0 {
				changed = true
				_ = s.store.AddTaskEvent(ctx, tid, "answer", "You answered", "", messageID)
			}
		}
	}
	if changed {
		s.publishTasks()
	}
}

// ---- the agent's task tools ----

// v3TaskBody is what create_task and update_task send (the older fields included).
type v3TaskBody struct {
	ThreadID      string            `json:"thread_id"` // legacy: ignored
	Kind          string            `json:"kind"`      // "goal" for a goal
	GoalID        *string           `json:"goal_id"`
	ParentID      *string           `json:"parent_id"`
	Title         *string           `json:"title"`
	Summary       *string           `json:"summary"`
	Detail        *string           `json:"detail"`
	Status        *string           `json:"status"`
	Report        *string           `json:"report"`
	Steps         *[]store.TaskStep `json:"steps"`
	Tasks         *[]store.TaskStep `json:"tasks"` // an older name of steps
	CheckSteps    []int             `json:"check_steps"`
	UncheckSteps  []int             `json:"uncheck_steps"`
	Criteria      *[]store.TaskStep `json:"criteria"`
	CheckCriteria []int             `json:"check_criteria"`
	MessageIDs    []string          `json:"message_ids"`
	Links         *[]store.TaskLink `json:"links"`
	Autonomous    *bool             `json:"autonomous"`
	MaxTurns      int               `json:"max_turns"`
	// Reason: with status needs_you, what the agent needs from the person (required when it sets
	// needs_you); with blocked, what it waits on.
	Reason *string `json:"reason"`
	// Requests (update_task): the task's whole set of open requests (requests.go).
	Requests *[]requestItem `json:"requests"`
}

func (b *v3TaskBody) fields(cur *store.Task) (store.TaskFields, string) {
	var f store.TaskFields
	capped := func(p *string, n int, oneLine bool) *string {
		if p == nil {
			return nil
		}
		v := strings.TrimSpace(*p)
		if oneLine {
			v = strings.Join(strings.Fields(v), " ")
		}
		v = truncRunes(v, n)
		return &v
	}
	f.Title = capped(b.Title, topicsTitleLen, true)
	f.Summary = capped(b.Summary, topicsSummaryLen, true)
	f.Detail = capped(b.Detail, topicsDetailLen, false)
	f.Report = capped(b.Report, topicsDetailLen, false)
	f.Reason = capped(b.Reason, reasonLen, true)
	if b.Status != nil && strings.TrimSpace(*b.Status) != "" {
		st, ok := store.NormalizeTaskStatus(*b.Status)
		if !ok {
			return f, "status must be working, needs_you, blocked or done"
		}
		f.Status = &st
	}
	if b.GoalID != nil {
		f.ParentID = b.GoalID
	} else if b.ParentID != nil {
		f.ParentID = b.ParentID
	}
	steps := b.Steps
	if steps == nil {
		steps = b.Tasks
	}
	var curSteps, curCrit []store.TaskStep
	if cur != nil {
		curSteps, curCrit = cur.Steps, cur.Criteria
	}
	if steps != nil {
		if len(*steps) > topicsMaxTasks {
			return f, "at most " + strconv.Itoa(topicsMaxTasks) + " steps"
		}
		c := store.CleanSteps(*steps)
		curSteps, f.Steps = c, &c
	}
	if len(b.CheckSteps)+len(b.UncheckSteps) > 0 {
		next := cloneSteps(curSteps)
		flat := store.FlatSteps(next)
		for _, set := range []struct {
			nums []int
			done bool
		}{{b.CheckSteps, true}, {b.UncheckSteps, false}} {
			for _, n := range set.nums {
				if n < 1 || n > len(flat) {
					return f, "no step " + strconv.Itoa(n) + " (the task has " + strconv.Itoa(len(flat)) + " steps, numbered from 1 in reading order)"
				}
				flat[n-1].Done = set.done
				for i := range flat[n-1].Steps {
					flat[n-1].Steps[i].Done = set.done
				}
			}
		}
		next = store.CleanSteps(next)
		f.Steps = &next
	}
	if b.Criteria != nil {
		c := store.CleanSteps(*b.Criteria)
		curCrit, f.Criteria = c, &c
	}
	if len(b.CheckCriteria) > 0 {
		next := cloneSteps(curCrit)
		for _, n := range b.CheckCriteria {
			if n < 1 || n > len(next) {
				return f, "no criterion " + strconv.Itoa(n) + " (the goal has " + strconv.Itoa(len(next)) + ", numbered from 1)"
			}
			next[n-1].Done = true
		}
		f.Criteria = &next
	}
	if b.Links != nil {
		f.Links = b.Links
	}
	if len(b.MessageIDs) > topicsMaxMsgIDs {
		return f, "at most " + strconv.Itoa(topicsMaxMsgIDs) + " message_ids"
	}
	return f, ""
}

func cloneSteps(in []store.TaskStep) []store.TaskStep {
	out := make([]store.TaskStep, len(in))
	for i, s := range in {
		out[i] = store.TaskStep{Text: s.Text, Done: s.Done, Steps: append([]store.TaskStep(nil), s.Steps...)}
	}
	return out
}

// POST /api/agent/tasks {title, kind?, goal_id?, summary?, detail?, status?, steps?, criteria?,
// autonomous?, message_ids?}: the agent creates a task (or a goal) in its project; message_ids move
// to it. The turn's person's messages in no task go in the turn's first new task, and a reply that
// names no task goes in the turn's only new task (replyTask).
func (s *Server) agentCreateTask(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	var b v3TaskBody
	if !decode(w, r, &b) {
		return
	}
	if b.Title == nil || strings.TrimSpace(*b.Title) == "" {
		httpError(w, 400, "title is required")
		return
	}
	f, msg := b.fields(nil)
	if msg != "" {
		httpError(w, 400, msg)
		return
	}
	if f.Status != nil && *f.Status == store.TaskNeedsYou && (f.Reason == nil || *f.Reason == "") {
		httpError(w, 400, needsYouReasonMissing)
		return
	}
	ctx := r.Context()
	if b.Kind == store.KindGoal {
		k := store.KindGoal
		f.Kind = &k
	} else if b.Kind != "" && b.Kind != "task" {
		httpError(w, 400, "kind must be task or goal")
		return
	}
	if f.ParentID != nil && *f.ParentID != "" {
		if g, err := s.store.GetTask(ctx, *f.ParentID); err != nil || g.ProjectID != sess.ProjectID {
			httpError(w, 404, "no goal "+*f.ParentID+" in this project")
			return
		}
	}
	// Open tasks of the project that look like the same work: the agent is told, so that it keeps
	// using one task instead of making another (the Board stays the real set of ongoing work).
	type similar struct {
		ID     string `json:"id"`
		Title  string `json:"title"`
		Status string `json:"status"`
	}
	similarTasks := []similar{}
	if open, err := s.store.ListTasks(ctx, store.TaskQuery{ProjectID: sess.ProjectID}); err == nil {
		for _, x := range open {
			if x.Status != store.TaskDone && x.Kind == "" && len(similarTasks) < 3 && store.SimilarTitles(x.Title, *b.Title) {
				similarTasks = append(similarTasks, similar{x.ID, x.Title, x.Status})
			}
		}
	}
	msgIDs, msg := s.projectMessages(ctx, sess, b.MessageIDs)
	if msg != "" {
		httpError(w, 400, msg)
		return
	}
	t, err := s.store.CreateTask(ctx, sess.ProjectID, sess.ID, f)
	if err != nil {
		v3TaskError(w, err)
		return
	}
	cand, _ := s.store.TurnMessages(ctx, sess.ID)
	st := v3Turns.get(sess.ID, cand)
	st.Created = append(st.Created, t.ID)
	// The turn's person's messages in no task go in the turn's first new task for now: a reply that
	// names another task takes them along (v3AgentReply).
	turnMsgs := []string{}
	if len(st.Created) == 1 {
		untagged, _ := s.untaggedOf(ctx, cand)
		turnMsgs, _ = s.store.PlaceMessages(ctx, t.ID, untagged, store.LinkAgent)
		st.Provisional = turnMsgs
	}
	// message_ids move to it (a message belongs to one task).
	moved := []string{}
	if len(msgIDs) > 0 {
		moved, _ = s.store.LinkMessages(ctx, t.ID, s.withTurns(ctx, msgIDs), store.LinkAgent)
	}
	if t.Kind == store.KindGoal && b.Autonomous != nil && *b.Autonomous {
		s.startAuto(ctx, t, sess.ID, b.MaxTurns, "")
	}
	t, _ = s.store.GetTask(ctx, t.ID)
	s.modLog(sess.ID, "task-create", "task=%q kind=%q status=%s turn=%d moved=%d", t.ID, t.Kind, t.Status, len(turnMsgs), len(moved))
	s.publishTasks()
	res := map[string]any{"task_id": t.ID, "task": t, "tagged_messages": turnMsgs, "messages": turnMsgs, "moved_messages": moved, "id": t.ID, "title": t.Title, "status": t.Status, "kind": t.Kind, "steps": t.Steps, "criteria": t.Criteria}
	if len(similarTasks) > 0 {
		res["similar_tasks"] = similarTasks
		res["note"] = "Open tasks with a similar title exist. If one of them is the same work, use it (send_message task_id) and do not create more tasks for it; put parts of a piece of work in its steps."
	}
	writeJSON(w, 200, res)
}

// projectMessages keeps the ids that are messages of the session's project.
func (s *Server) projectMessages(ctx context.Context, sess *store.Session, ids []string) ([]string, string) {
	out := []string{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		sid, _, err := s.store.MessageSession(ctx, id)
		if err != nil {
			return nil, "no message " + id
		}
		other, err := s.store.GetSession(ctx, sid)
		if err != nil || other.ProjectID != sess.ProjectID {
			return nil, "message " + id + " is not in this project"
		}
		out = append(out, id)
	}
	return out, ""
}

// PATCH /api/agent/tasks/{id}: the agent updates a task of its project (and becomes involved in it).
func (s *Server) agentUpdateTask(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	var b v3TaskBody
	if !decode(w, r, &b) {
		return
	}
	ctx := r.Context()
	cur, err := s.store.GetTask(ctx, r.PathValue("id"))
	if err != nil || !taskOpenTo(cur, sess) {
		httpError(w, 404, "no task "+r.PathValue("id")+" in this project (list_tasks lists them)")
		return
	}
	f, msg := b.fields(cur)
	if msg != "" {
		httpError(w, 400, msg)
		return
	}
	// Requests: checked before anything changes.
	home := ""
	if b.Requests != nil {
		if fsys, err := s.sessions.fsOf(sess.HostID); err == nil && fsys != nil {
			env, _ := fsys.Env(ctx)
			home = env.Home
		}
	}
	plan, err := s.planRequests(ctx, sess, b.Requests, home)
	if err != nil {
		httpError(w, 400, err.Error())
		return
	}
	asks := len(plan.keep)+len(plan.news)+len(plan.cmds) > 0
	// needs_you says what the person is needed for: a task that becomes needs_you takes a reason (or
	// requests that say it).
	if f.Status != nil && *f.Status == store.TaskNeedsYou && cur.Status != store.TaskNeedsYou && (f.Reason == nil || *f.Reason == "") && !asks {
		httpError(w, 400, needsYouReasonMissing)
		return
	}
	ids, msg := s.projectMessages(ctx, sess, b.MessageIDs)
	if msg != "" {
		httpError(w, 400, msg)
		return
	}
	// The person's name for a task wins: an agent's rename of a task the person named is not applied,
	// and the result says so (the person renames it again, or the agent asks them to).
	note := ""
	if f.Title != nil && cur.TitleBy == store.TitleByPerson && strings.Join(strings.Fields(*f.Title), " ") != cur.Title {
		f.Title = nil
		note = "The person named this task themselves, so its title stays “" + cur.Title + "”. If the work's scope has clearly changed, suggest a new name to them with send_message instead."
	}
	t, err := s.store.UpdateTask(ctx, cur.ID, sess.ID, f)
	if err != nil {
		v3TaskError(w, err)
		return
	}
	if added, _ := s.store.LinkMessages(ctx, t.ID, s.withTurns(ctx, ids), store.LinkAgent); len(added) > 0 {
		_ = s.store.AddTaskEvent(ctx, t.ID, "link", strconv.Itoa(len(added))+" earlier message(s) added by "+sess.Name, sess.ID, "")
	}
	var reqOut *requestOutcome
	if plan.declared {
		// New requests ride on a message minbox writes in the agent's stream (a short line there).
		var rows []store.Request
		if len(plan.news)+len(plan.cmds) > 0 {
			stream, err := s.store.StreamThread(ctx, sess.ID)
			if err != nil {
				storeError(w, err)
				return
			}
			msg, err := s.store.AddMessage(ctx, stream, store.NewMessage{Author: store.AuthorAgent, Kind: store.KindRequests, Body: carrierBody(plan), Questions: plan.newQs, RunCommands: plan.cmds})
			if err != nil {
				storeError(w, err)
				return
			}
			_, _ = s.store.LinkMessages(ctx, t.ID, []string{msg.ID}, store.LinkAgent)
			rows = requestRows(msg, sess, t.ID, plan, true)
			s.publishThread(sess.ID, stream)
			s.notifyAgentMessage(ctx, sess, stream, msg.ID, t.ID, t.Title, msg.Body, true, nil)
		}
		reqOut, err = s.applyRequests(ctx, sess, t.ID, rows, plan)
		if err != nil {
			storeError(w, err)
			return
		}
	}
	if f.Status != nil && *f.Status == store.TaskDone && cur.Status != store.TaskDone {
		// Done: what it still asked expires.
		s.closeTaskRequests(ctx, t.ID)
	}
	claim := f.Status != nil && *f.Status == store.TaskNeedsYou && (f.Reason == nil || *f.Reason == "")
	if s.syncNeedsYou(ctx, t.ID, sess.ID, claim) || claim || plan.declared {
		if cur, err := s.store.GetTask(ctx, t.ID); err == nil {
			t = cur
		}
	}
	t = s.agentTaskUpdated(ctx, sess, t, b.Autonomous, b.MaxTurns)
	s.modLog(sess.ID, "task-update", "task=%q status=%s", t.ID, t.Status)
	s.publishTasks()
	res := map[string]any{"task_id": t.ID, "task": t, "id": t.ID, "title": t.Title, "status": t.Status, "kind": t.Kind, "steps": t.Steps, "criteria": t.Criteria}
	if reqOut != nil {
		res["requests"] = reqOut
	}
	if note != "" {
		res["note"] = note
	}
	writeJSON(w, 200, res)
}

// agentTaskUpdated runs after the agent changed a task (update_task, or send_message task_status):
// the agent becomes involved in it, and a goal follows its state (all criteria met: done; done: its
// run stops; autonomous starts or stops a run). It returns the task as it is now.
func (s *Server) agentTaskUpdated(ctx context.Context, sess *store.Session, t *store.Task, autonomous *bool, maxTurns int) *store.Task {
	_, _ = s.store.AddTaskAgent(ctx, t.ID, sess.ID, store.RoleInvolved)
	if t.Kind == store.KindGoal {
		allMet := len(t.Criteria) > 0
		for _, c := range t.Criteria {
			allMet = allMet && c.Done
		}
		if allMet && t.Status != store.TaskDone {
			d := store.TaskDone
			t, _ = s.store.UpdateTask(ctx, t.ID, sess.ID, store.TaskFields{Status: &d})
		}
		if t.Status == store.TaskDone && t.Auto.State == store.AutoRunning {
			s.stopAuto(ctx, t, store.AutoReasonMet, "met")
		}
		if autonomous != nil {
			if *autonomous && t.Auto.State != store.AutoRunning && t.Status != store.TaskDone {
				s.startAuto(ctx, t, sess.ID, maxTurns, "")
			} else if !*autonomous && t.Auto.State == store.AutoRunning {
				s.stopAuto(ctx, t, store.AutoReasonByAgent, "by the agent")
			}
		}
	}
	if cur, err := s.store.GetTask(ctx, t.ID); err == nil {
		t = cur
	}
	return t
}

// setReplyTaskStatus applies send_message's task_status to the message's task, as update_task's
// status does (events, a goal's run, the Board). It returns the task as it is now.
func (s *Server) setReplyTaskStatus(ctx context.Context, sess *store.Session, taskID, status, reason string) (*store.Task, error) {
	f := store.TaskFields{Status: &status}
	if reason != "" {
		f.Reason = &reason
	}
	t, err := s.store.UpdateTask(ctx, taskID, sess.ID, f)
	if err != nil {
		return nil, err
	}
	t = s.agentTaskUpdated(ctx, sess, t, nil, 0)
	s.modLog(sess.ID, "task-update", "task=%q status=%s (send_message)", t.ID, t.Status)
	return t, nil
}

// agentTaskRow is a task as list_tasks returns it: the task and the name of its project.
type agentTaskRow struct {
	store.Task
	ProjectName string `json:"project_name,omitempty"`
}

// GET /api/agent/tasks: the tasks and goals the caller is an agent of (open ones, and the ones done
// in the last week). Reading only: every write path keeps to the caller's project.
//   - all=1: every task of the caller's project;
//   - project_id=P: every task of project P (any project);
//   - all_projects=1: every task of every live project;
//   - session_id=S ("self" = the caller): only the tasks S is an agent of (alone: in any project).
//
// other_projects in the answer: it may hold tasks of projects other than the caller's.
func (s *Server) agentListTasks(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	ctx := r.Context()
	qs := r.URL.Query()
	q := store.TaskQuery{ProjectID: sess.ProjectID, DoneSince: time.Now().Add(-v3DoneWindow), DoneLimit: 20}
	projectID := strings.TrimSpace(qs.Get("project_id"))
	sessionID := strings.TrimSpace(qs.Get("session_id"))
	if sessionID == sess.ID {
		sessionID = "self"
	}
	allProjects := queryFlag(r, "all_projects")
	switch {
	case projectID != "":
		if _, err := s.store.GetProject(ctx, projectID); err != nil {
			httpError(w, 404, "no project "+projectID+" (list_projects lists them)")
			return
		}
		q.ProjectID = projectID
	case allProjects, sessionID != "" && sessionID != "self":
		q.ProjectID = ""
	}
	switch {
	case sessionID == "self":
		q.SessionID = sess.ID
	case sessionID != "":
		if _, err := s.store.GetSession(ctx, sessionID); err != nil {
			httpError(w, 404, "no session "+sessionID+" (list_sessions lists them)")
			return
		}
		q.SessionID = sessionID
	case qs.Get("all") == "" && projectID == "" && !allProjects:
		q.SessionID = sess.ID
	}
	ts, err := s.store.ListTasks(ctx, q)
	if err != nil {
		storeError(w, err)
		return
	}
	names := map[string]string{}
	if ps, err := s.store.ListProjects(ctx, true); err == nil {
		for _, p := range ps {
			names[p.ID] = p.Name
		}
	}
	out := make([]agentTaskRow, len(ts))
	for i, t := range ts {
		out[i] = agentTaskRow{Task: t, ProjectName: names[t.ProjectID]}
	}
	writeJSON(w, 200, map[string]any{"tasks": out, "other_projects": q.ProjectID != sess.ProjectID})
}

// peekJSON decodes the request's JSON into v and leaves a fresh copy of the body for the next handler.
func peekJSON(w http.ResponseWriter, r *http.Request, v any) (io.ReadCloser, bool) {
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<20))
	if err != nil {
		httpError(w, 400, "invalid body: "+err.Error())
		return nil, false
	}
	if err := json.Unmarshal(b, v); err != nil {
		httpError(w, 400, "invalid JSON: "+err.Error())
		return nil, false
	}
	return io.NopCloser(bytes.NewReader(b)), true
}

// v3Inject fills each pending message's tasks (its tags) and whether it is in the stream: the
// integrations show the tasks to the agent with the message.
func (s *Server) v3Inject(ctx context.Context, pending []store.PendingDelivery) {
	ids := make([]string, len(pending))
	for i := range pending {
		ids[i] = pending[i].ID
	}
	tags, err := s.store.TasksOf(ctx, ids)
	if err != nil {
		return
	}
	for i := range pending {
		pending[i].Tasks = tags[pending[i].ID]
		if k, err := s.store.GetThreadKind(ctx, pending[i].ThreadID); err == nil {
			pending[i].Stream = k == store.ThreadStream
		}
		// A hand-off (the person wrote from a task to an agent new on it): the task's state rides along.
		for _, tg := range pending[i].Tasks {
			if hc := s.handoffContext(ctx, tg.TaskID, pending[i].ID); hc != "" {
				pending[i].Body = hc + "\n\n" + pending[i].Body
			}
		}
	}
}

// handoffContext is what an agent new on a task needs to pick it up: the task, its checklist, its
// last report and its latest messages. "" when the message is no hand-off.
func (s *Server) handoffContext(ctx context.Context, taskID, messageID string) string {
	evs, err := s.store.TaskEvents(ctx, taskID)
	if err != nil {
		return ""
	}
	handoff := false
	for _, e := range evs {
		if e.Kind == "handoff" && e.MessageID == messageID {
			handoff = true
		}
	}
	if !handoff {
		return ""
	}
	t, err := s.store.GetTask(ctx, taskID)
	if err != nil {
		return ""
	}
	var b strings.Builder
	b.WriteString("<minbox_handoff task=\"" + t.ID + "\">\nYou are taking over this task from another agent. Task " + t.ID + ": " + t.Title + " (" + t.Status + ")\n")
	if t.Summary != "" {
		b.WriteString(t.Summary + "\n")
	}
	if t.Detail != "" {
		b.WriteString(truncRunes(t.Detail, 1500) + "\n")
	}
	for i, p := range store.FlatSteps(t.Steps) {
		box := " "
		if p.Done {
			box = "x"
		}
		b.WriteString("  " + strconv.Itoa(i+1) + ". [" + box + "] " + p.Text + "\n")
	}
	if t.Report != "" {
		b.WriteString("Last report: " + truncRunes(t.Report, 1500) + "\n")
	}
	ids, _ := s.store.TaskMessageIDs(ctx, taskID)
	if len(ids) > 6 {
		ids = ids[len(ids)-6:]
	}
	for _, id := range ids {
		if id == messageID {
			continue
		}
		m, err := s.store.GetMessage(ctx, id)
		if err != nil {
			continue
		}
		who := "agent"
		text := m.Body
		if m.Author == store.AuthorUser {
			who = "person"
			if m.Words != "" {
				text = m.Words
			}
		}
		b.WriteString("[" + who + "] " + truncRunes(strings.Join(strings.Fields(text), " "), 400) + "\n")
	}
	b.WriteString("</minbox_handoff>")
	return b.String()
}
