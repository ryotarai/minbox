package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"time"

	"github.com/ryotarai/minbox/internal/question"
	"github.com/ryotarai/minbox/internal/store"
)

// Requests (store/requests.go): what an agent asks the person. The agent states a task's whole set of
// open requests (send_message or update_task `requests`): an entry with an id keeps that request, one
// without an id makes a new one, and the task's open requests of the agent that the set leaves out are
// withdrawn. The older ways to ask (:::question and :::actions blocks in the body, send_message
// `commands`) still make requests, added to the set. A task is needs_you while it has an open blocking
// request, and minbox sets it back to working when the last one is answered or withdrawn (syncNeedsYou).
//
// The person answers in the agent's stream (the tray above the composer) or in the Inbox: answers go to
// the agent as their message ("## Answers to your questions", the reply machinery), a command's Allow or
// Deny runs it and its results come back as before (runcommands.go).

const (
	maxRequestItems   = 20
	maxRequestTitle   = 400
	maxRequestBody    = 4000
	maxRequestChoices = 12
)

const (
	maxChoicePoints   = 8   // pros (and cons) of one choice
	maxChoicePointLen = 300 // runes of one pro or con
)

// requestChoice is a choice of a question: a label, or {label, description, recommended, pros, cons}.
type requestChoice struct {
	Label       string     `json:"label"`
	Description string     `json:"description"`
	Recommended bool       `json:"recommended"`
	Pros        stringList `json:"pros"`
	Cons        stringList `json:"cons"`
}

// stringList is a list of short texts given as an array of strings or as one string (one item).
type stringList []string

func (l *stringList) UnmarshalJSON(b []byte) error {
	var s string
	if json.Unmarshal(b, &s) == nil {
		*l = stringList{s}
		return nil
	}
	var a []string
	if err := json.Unmarshal(b, &a); err != nil {
		return fmt.Errorf("pros and cons are a list of strings")
	}
	*l = a
	return nil
}

// choicePoints are a choice's pros (or cons) as stored: trimmed, the empty ones dropped, capped.
func choicePoints(l stringList) []string {
	var out []string
	for _, x := range l {
		if x = trimRunes(x, maxChoicePointLen); x != "" && len(out) < maxChoicePoints {
			out = append(out, x)
		}
	}
	return out
}

// requestMaterialNote is the result's reminder when a new question lacks the decision material: its
// body is empty, or none of its 2+ choices has pros or cons. The request is made all the same.
func requestMaterialNote(kind string, q question.Question) string {
	var miss []string
	if strings.TrimSpace(q.Context) == "" {
		miss = append(miss, "its body is empty")
	}
	if kind == store.RequestQuestion && len(q.Choices) >= 2 {
		has := false
		for _, c := range q.Choices {
			has = has || len(c.Pros) > 0 || len(c.Cons) > 0
		}
		if !has {
			miss = append(miss, "none of its choices has pros or cons")
		}
	}
	if len(miss) == 0 {
		return ""
	}
	return "request \"" + cut(squash(q.Prompt), 80) + "\" was made, but " + strings.Join(miss, " and ") +
		": the person reads a request cold, without the conversation, so next time put all the decision material in it " +
		"(the body: background, current state, what you found, what it affects, your recommendation and why; each choice: pros and cons)"
}

func (c *requestChoice) UnmarshalJSON(b []byte) error {
	var s string
	if json.Unmarshal(b, &s) == nil {
		c.Label = s
		return nil
	}
	type plain requestChoice
	var p plain
	if err := json.Unmarshal(b, &p); err != nil {
		return err
	}
	*c = requestChoice(p)
	return nil
}

// requestItem is one entry of an agent's `requests`: {id} keeps an open request; without an id it is a
// new one.
type requestItem struct {
	ID          string          `json:"id"`
	Kind        string          `json:"kind"`  // question (default) | command | action | approval
	Style       string          `json:"style"` // question: single (default) | multi | text
	Multi       bool            `json:"multi"`
	Title       string          `json:"title"`
	Prompt      string          `json:"prompt"` // another name of title
	Body        string          `json:"body"`
	Context     string          `json:"context"` // another name of body
	Choices     []requestChoice `json:"choices"`
	Recommended string          `json:"recommended"`
	Command     string          `json:"command"`
	Cwd         string          `json:"cwd"`
	Description string          `json:"description"`
	Blocking    *bool           `json:"blocking"`
	Stopped     string          `json:"stopped"`
	HoldsUp     []string        `json:"holds_up"`
	// Auto: safe to go on with the recommended choice if the person does not answer (a question of
	// style single with exactly one recommended choice; else 400). RecommendedReason: why, short.
	Auto              *bool   `json:"auto"`
	RecommendedReason *string `json:"recommended_reason"`
}

// maxRecommendedReason: runes of a request's recommended_reason.
const maxRecommendedReason = 300

// applyRequestAuto sets a request's auto and recommended_reason from an entry (nil: not given, kept).
// auto on anything but a question of style single with exactly one recommended choice is refused:
// the agent asked for something minbox cannot do, so it hears it at once.
func applyRequestAuto(i int, r *store.Request, auto *bool, reason *string) error {
	if reason != nil && r.Kind == store.RequestQuestion {
		r.RecommendedReason = trimRunes(*reason, maxRecommendedReason)
	}
	if auto != nil {
		r.Auto = *auto
	}
	if r.Auto && !r.AutoEligible() {
		return fmt.Errorf("requests[%d]: auto needs a question of style single with exactly one recommended choice (mark it with recommended); "+
			"leave auto out (or false) for anything else", i)
	}
	return nil
}

// requestPlan is an agent's `requests` checked: the ids it keeps, and the new requests (their
// questions and commands ride on the message that carries them).
type requestPlan struct {
	declared bool // `requests` was given: open requests left out are withdrawn
	keep     map[string]bool
	notes    []string
	news     []store.Request
	// edits: kept requests whose content the agent restated (in place, version + 1).
	edits []store.Request
	// newQs: the new requests' questions (Key = the request's id), cmds: their commands, cmdReqs the
	// requests of cmds (same order).
	newQs   []question.Question
	cmds    []store.RunCommandSpec
	cmdReqs []store.Request
}

func trimRunes(s string, n int) string {
	s = strings.TrimSpace(s)
	if len([]rune(s)) > n {
		return cut(s, n-1) + "…"
	}
	return s
}

// planRequests checks an agent's requests (nil: none given). The kept ids must be requests of the
// agent's project; ones already answered or closed are history and only noted.
func (s *Server) planRequests(ctx context.Context, sess *store.Session, items *[]requestItem, home string) (*requestPlan, error) {
	p := &requestPlan{keep: map[string]bool{}}
	if items == nil {
		return p, nil
	}
	p.declared = true
	if len(*items) > 50 {
		return nil, fmt.Errorf("requests: at most 50 entries")
	}
	var specs []runCommandReq
	for i, it := range *items {
		if id := strings.TrimSpace(it.ID); id != "" {
			r, err := s.store.GetRequest(ctx, id)
			if err != nil || r.ProjectID != sess.ProjectID {
				return nil, fmt.Errorf("requests[%d]: no request %s in this project (list_requests lists them; leave id out to make a new one)", i, id)
			}
			if r.Status != store.RequestOpen {
				p.notes = append(p.notes, id+" is already "+r.Status+" (history): it is not open any more")
				continue
			}
			p.keep[id] = true
			e, err := planRequestEdit(i, r, it)
			if err != nil {
				return nil, err
			}
			if e != nil {
				p.edits = append(p.edits, *e)
			}
			continue
		}
		kind := strings.ToLower(strings.TrimSpace(it.Kind))
		if kind == "" {
			kind = store.RequestQuestion
			if strings.TrimSpace(it.Command) != "" {
				kind = store.RequestCommand
			}
		}
		blocking := it.Blocking == nil || *it.Blocking
		title := trimRunes(firstNonEmpty(it.Title, it.Prompt), maxRequestTitle)
		body := trimRunes(firstNonEmpty(it.Body, it.Context), maxRequestBody)
		id := store.NewID("req")
		switch kind {
		case store.RequestCommand, store.RequestApproval:
			if sess.Role == store.RoleChief {
				// Chief asks no approvals or commands of its own: the only approvals in its stream are
				// minbox's confirmations of its actions (chieftools.go chiefAsk).
				return nil, fmt.Errorf("requests[%d]: Chief asks questions and actions only, not %ss", i, kind)
			}
		}
		switch kind {
		case store.RequestCommand:
			if it.Auto != nil && *it.Auto {
				return nil, fmt.Errorf("requests[%d]: auto needs a question of style single with exactly one recommended choice; a command is never run without the person", i)
			}
			specs = append(specs, runCommandReq{Command: it.Command, Cwd: it.Cwd, Description: firstNonEmpty(it.Description, title)})
			p.cmdReqs = append(p.cmdReqs, store.Request{ID: id, Kind: store.RequestCommand, Title: title, Body: body, Blocking: blocking, Status: store.RequestOpen, Source: store.SourceAgent, Choices: []question.Choice{}})
			continue
		case store.RequestQuestion, store.RequestAction, store.RequestApproval:
		default:
			return nil, fmt.Errorf("requests[%d]: kind must be question, command, action or approval", i)
		}
		q, err := requestQuestion(i, kind, id, it)
		if err != nil {
			return nil, err
		}
		r := requestOfQuestion(id, kind, q)
		r.Blocking = blocking
		if err := applyRequestAuto(i, &r, it.Auto, it.RecommendedReason); err != nil {
			return nil, err
		}
		if n := requestMaterialNote(kind, q); n != "" {
			p.notes = append(p.notes, n)
		}
		p.newQs = append(p.newQs, q)
		p.news = append(p.news, r)
	}
	if len(p.news)+len(p.cmdReqs) > maxRequestItems {
		return nil, fmt.Errorf("requests: at most %d new ones at a time", maxRequestItems)
	}
	if len(specs) > 0 {
		cmds, err := runCommandSpecs(specs, sess.Cwd, home)
		if err != nil {
			return nil, fmt.Errorf("requests: %w", err)
		}
		p.cmds = cmds
		for i := range p.cmdReqs {
			p.cmdReqs[i].Command, p.cmdReqs[i].Cwd = cmds[i].Command, cmds[i].Cwd
			if p.cmdReqs[i].Title == "" {
				p.cmdReqs[i].Title = trimRunes(firstNonEmpty(cmds[i].Description, cmds[i].Command), maxRequestTitle)
			}
		}
	}
	return p, nil
}

// requestQuestion is an agent's question, action or approval (kind) as its message's question (key).
func requestQuestion(i int, kind, key string, it requestItem) (question.Question, error) {
	title := trimRunes(firstNonEmpty(it.Title, it.Prompt), maxRequestTitle)
	body := trimRunes(firstNonEmpty(it.Body, it.Context), maxRequestBody)
	if title == "" {
		return question.Question{}, fmt.Errorf("requests[%d]: title is required (the question, or the thing to do)", i)
	}
	q := question.Question{Key: key, Prompt: title, Context: body, Stopped: trimRunes(it.Stopped, 300), HoldsUp: it.HoldsUp}
	switch kind {
	case store.RequestAction:
		q.Kind = question.Action
		q.Choices = []question.Choice{{Label: question.ActionDone}, {Label: question.ActionCannot}}
	case store.RequestApproval:
		q.Kind = question.Single
		q.Choices = []question.Choice{{Label: store.ApprovalApprove}, {Label: store.ApprovalReject}}
	default:
		style := strings.ToLower(strings.TrimSpace(it.Style))
		if it.Multi {
			style = question.Multi
		}
		switch style {
		case "", "single", "one":
			q.Kind = question.Single
		case "multi", "multiple", "many":
			q.Kind = question.Multi
		case "text", "free", "free_text":
			q.Kind = question.Text
		default:
			return question.Question{}, fmt.Errorf("requests[%d]: style must be single, multi or text", i)
		}
		if len(it.Choices) > maxRequestChoices {
			return question.Question{}, fmt.Errorf("requests[%d]: at most %d choices", i, maxRequestChoices)
		}
		if q.Kind != question.Text && len(it.Choices) < 2 {
			return question.Question{}, fmt.Errorf("requests[%d]: a %s question needs at least 2 choices (or style text for a free answer)", i, q.Kind)
		}
		rec := strings.TrimSpace(it.Recommended)
		seen := map[string]bool{}
		for _, c := range it.Choices {
			l := trimRunes(c.Label, 200)
			if l == "" || seen[l] {
				continue
			}
			seen[l] = true
			ch := question.Choice{Label: l, Description: trimRunes(c.Description, 500), Recommended: c.Recommended || (rec != "" && strings.EqualFold(rec, l)),
				Pros: choicePoints(c.Pros), Cons: choicePoints(c.Cons)}
			q.Choices = append(q.Choices, ch)
		}
		if rec != "" && !seen[rec] {
			found := false
			for _, c := range q.Choices {
				found = found || strings.EqualFold(c.Label, rec)
			}
			if !found {
				q.RecommendedText = trimRunes(rec, 400)
			}
		}
	}
	return q, nil
}

// requestOfQuestion is a new request of an agent's question (not stored yet).
func requestOfQuestion(id, kind string, q question.Question) store.Request {
	r := store.RequestFromQuestion(id, q)
	if kind == store.RequestApproval {
		r.Kind, r.Style = store.RequestApproval, question.Single
	}
	return r
}

// planRequestEdit is an entry with the id of an open request and content of its own: the request
// with that content in place of its own (only what the entry gives changes), or nil when the entry
// keeps it as it is. Its kind, and a command's command, cannot change.
func planRequestEdit(i int, r *store.Request, it requestItem) (*store.Request, error) {
	given := it.Title != "" || it.Prompt != "" || it.Body != "" || it.Context != "" || it.Choices != nil || it.Style != "" || it.Multi ||
		it.Recommended != "" || it.Blocking != nil || it.Stopped != "" || it.HoldsUp != nil || it.Command != "" || it.Auto != nil || it.RecommendedReason != nil
	if !given {
		return nil, nil
	}
	if k := strings.ToLower(strings.TrimSpace(it.Kind)); k != "" && k != r.Kind {
		return nil, fmt.Errorf("requests[%d]: %s is a %s and stays one (leave it out to withdraw it, and make a new one)", i, r.ID, r.Kind)
	}
	e := *r
	e.Run = nil
	if it.Blocking != nil {
		e.Blocking = *it.Blocking
	}
	if r.Kind == store.RequestCommand {
		if it.Command != "" && strings.TrimSpace(it.Command) != r.Command {
			return nil, fmt.Errorf("requests[%d]: the command of %s cannot change (leave it out to withdraw it, and make a new one)", i, r.ID)
		}
		if title := trimRunes(firstNonEmpty(it.Title, it.Prompt), maxRequestTitle); title != "" {
			e.Title = title
		}
		if body := trimRunes(firstNonEmpty(it.Body, it.Context), maxRequestBody); body != "" {
			e.Body = body
		}
	} else {
		// The stored content, with what the entry gives over it.
		m := requestItem{Title: r.Title, Body: r.Body, Style: r.Style, Stopped: r.Meta.Stopped, HoldsUp: r.Meta.HoldsUp}
		if r.Kind == store.RequestQuestion {
			m.Recommended = r.Recommended
			for _, c := range r.Choices {
				m.Choices = append(m.Choices, requestChoice{Label: c.Label, Description: c.Description, Recommended: c.Recommended, Pros: c.Pros, Cons: c.Cons})
			}
		}
		if t := firstNonEmpty(it.Title, it.Prompt); t != "" {
			m.Title = t
		}
		if b := firstNonEmpty(it.Body, it.Context); b != "" {
			m.Body = b
		}
		if it.Style != "" || it.Multi {
			m.Style, m.Multi = it.Style, it.Multi
		}
		if it.Choices != nil {
			m.Choices, m.Recommended = it.Choices, it.Recommended
		} else if it.Recommended != "" {
			m.Recommended = it.Recommended
			for j := range m.Choices {
				m.Choices[j].Recommended = false
			}
		}
		if it.Stopped != "" {
			m.Stopped = it.Stopped
		}
		if it.HoldsUp != nil {
			m.HoldsUp = it.HoldsUp
		}
		q, err := requestQuestion(i, r.Kind, r.Key, m)
		if err != nil {
			return nil, err
		}
		n := requestOfQuestion(r.ID, r.Kind, q)
		e.Style, e.Title, e.Body, e.Choices, e.Recommended, e.Multi = n.Style, n.Title, n.Body, n.Choices, n.Recommended, n.Multi
		e.Meta.Stopped, e.Meta.HoldsUp = n.Meta.Stopped, n.Meta.HoldsUp
	}
	if err := applyRequestAuto(i, &e, it.Auto, it.RecommendedReason); err != nil {
		return nil, err
	}
	if e.Style == r.Style && e.Title == r.Title && e.Body == r.Body && e.Recommended == r.Recommended && e.Blocking == r.Blocking &&
		e.Auto == r.Auto && e.RecommendedReason == r.RecommendedReason && jsonEqual(e.Choices, r.Choices) && jsonEqual(e.Meta, r.Meta) {
		return nil, nil
	}
	return &e, nil
}

func jsonEqual(a, b any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return bytes.Equal(x, y)
}

// requestRows are the requests of a stored agent message: one per question (a new one's from the plan,
// an older block's made here, blocking when its task waits on the person) and per command.
func requestRows(msg *store.Message, sess *store.Session, taskID string, p *requestPlan, oldBlocking bool) []store.Request {
	byID := map[string]store.Request{}
	for _, r := range p.news {
		byID[r.ID] = r
	}
	var out []store.Request
	for _, q := range msg.Questions {
		r, ok := byID[q.Key]
		if !ok {
			r = store.RequestFromQuestion(store.NewID("req"), q)
			r.Blocking = oldBlocking
			// A decision already made is a record: answered with its settled choices.
			if q.Kind != question.Text && q.Kind != question.Action && settled(q) {
				var sel []string
				for _, c := range q.Choices {
					if c.Settled {
						sel = append(sel, c.Label)
					}
				}
				at := msg.CreatedAt
				r.Status, r.Answer, r.AnsweredAt, r.ClosedAt, r.Blocking = store.RequestAnswered, &question.Answer{Key: q.Key, Selected: sel}, &at, &at, false
			}
		}
		out = append(out, r)
	}
	// The plan's commands come after the older `commands` (agentSend stores them in that order).
	nOld := len(msg.RunCommands) - len(p.cmds)
	for i, c := range msg.RunCommands {
		var r store.Request
		if i >= nOld && i-nOld < len(p.cmdReqs) {
			r = p.cmdReqs[i-nOld]
		} else {
			r = store.Request{ID: store.NewID("req"), Kind: store.RequestCommand, Title: trimRunes(firstNonEmpty(c.Description, c.Command), maxRequestTitle), Body: c.Description,
				Blocking: oldBlocking, Status: store.RequestOpen, Source: store.SourceAgent, Choices: []question.Choice{}}
		}
		r.CommandID, r.Command, r.Cwd = c.ID, c.Command, c.Cwd
		out = append(out, r)
	}
	for i := range out {
		out[i].TaskID, out[i].SessionID, out[i].ProjectID, out[i].ThreadID, out[i].MessageID = taskID, sess.ID, sess.ProjectID, msg.ThreadID, msg.ID
		out[i].CreatedAt = msg.CreatedAt
	}
	return out
}

// requestOutcome is what a call with requests did: the task's open requests of the agent after it, the
// ones it made and the ones it withdrew.
type requestOutcome struct {
	Open      []store.Request `json:"open"`
	Created   []string        `json:"created"`
	Withdrawn []store.Request `json:"withdrawn"`
	// Updated: kept requests whose content the agent restated (their version went up).
	Updated []string `json:"updated,omitempty"`
	Notes   []string `json:"notes,omitempty"`
}

// applyRequests stores a message's requests and, when the agent stated its set (p.declared), withdraws
// the task's other open requests of the agent. It answers what changed.
func (s *Server) applyRequests(ctx context.Context, sess *store.Session, taskID string, rows []store.Request, p *requestPlan) (*requestOutcome, error) {
	out := &requestOutcome{Created: []string{}, Withdrawn: []store.Request{}, Notes: p.notes}
	if len(rows) > 0 {
		if err := s.store.AddRequests(ctx, rows); err != nil {
			return nil, err
		}
		for _, r := range rows {
			if r.Status == store.RequestOpen {
				out.Created = append(out.Created, r.ID)
			}
		}
	}
	for _, e := range p.edits {
		cur, err := s.store.ReplaceRequestContent(ctx, e)
		if err != nil {
			return nil, err
		}
		if cur == nil {
			out.Notes = append(out.Notes, e.ID+" is no longer open: its new content was not applied")
			continue
		}
		out.Updated = append(out.Updated, e.ID)
	}
	if p.declared {
		if taskID == "" {
			out.Notes = append(out.Notes, "the requests are in no task yet, so none was withdrawn: name the task (task_id) to state its set")
		} else {
			made := map[string]bool{}
			for _, r := range rows {
				made[r.ID] = true
			}
			cur, err := s.store.ListRequests(ctx, store.RequestQuery{TaskID: taskID, SessionID: sess.ID, Status: store.RequestOpen})
			if err != nil {
				return nil, err
			}
			var drop []string
			for _, r := range cur {
				if !made[r.ID] && !p.keep[r.ID] {
					drop = append(drop, r.ID)
				}
			}
			w, err := s.store.CloseRequests(ctx, drop, store.RequestWithdrawn)
			if err != nil {
				return nil, err
			}
			if w != nil {
				out.Withdrawn = w
			}
		}
	}
	if taskID != "" {
		open, err := s.store.ListRequests(ctx, store.RequestQuery{TaskID: taskID, SessionID: sess.ID, Status: store.RequestOpen})
		if err != nil {
			return nil, err
		}
		out.Open = open
	} else {
		open, _ := s.store.ListRequests(ctx, store.RequestQuery{IDs: out.Created})
		out.Open = open
	}
	if out.Open == nil {
		out.Open = []store.Request{}
	}
	return out, nil
}

// requestsReason is a needs_you reason from a task's blocking requests: the first one ("+N more").
func requestsReason(rs []store.Request) string {
	if len(rs) == 0 {
		return ""
	}
	r := rs[0]
	t := strings.Join(strings.Fields(r.Title), " ")
	switch r.Kind {
	case store.RequestAction:
		t = "Do: " + t
	case store.RequestCommand:
		t = "Approve: " + t
	case store.RequestApproval:
		t = "Approve? " + t
	}
	if len(rs) > 1 {
		t += " (+" + strconv.Itoa(len(rs)-1) + " more)"
	}
	return truncRunes(t, reasonLen)
}

// syncNeedsYou keeps a task's status with its blocking requests: needs_you while it has one open
// (status_auto marks that minbox set it), back to working when the last one is gone, if minbox set it.
// A needs_you someone set with their own reason stays. claim: the agent's needs_you just now came from
// its asks (send_message without a reason): minbox may set it back. by: the session the change is
// recorded for. It answers whether the status changed.
func (s *Server) syncNeedsYou(ctx context.Context, taskID, by string, claim bool) bool {
	if taskID == "" {
		return false
	}
	t, err := s.store.GetTask(ctx, taskID)
	if err != nil {
		return false
	}
	blocking, err := s.store.BlockingRequests(ctx, taskID)
	if err != nil {
		return false
	}
	if t.Status == store.TaskDone {
		// A done task stays done (a question on it only counts); setting it done expired what it asked
		// before (closeTaskRequests).
		return false
	}
	auto, _ := s.store.TaskStatusAuto(ctx, taskID)
	if by == "" {
		by = "minbox"
	}
	switch {
	case len(blocking) > 0 && t.Status != store.TaskNeedsYou:
		st, reason := store.TaskNeedsYou, requestsReason(blocking)
		if _, err := s.store.UpdateTask(ctx, taskID, by, store.TaskFields{Status: &st, Reason: &reason}); err != nil {
			log.Printf("task %s: needs_you from its requests: %v", taskID, err)
			return false
		}
		_ = s.store.SetTaskStatusAuto(ctx, taskID, true)
		return true
	case len(blocking) > 0 && (auto || claim):
		if claim && !auto {
			_ = s.store.SetTaskStatusAuto(ctx, taskID, true)
		}
		if reason := requestsReason(blocking); reason != t.Reason && (auto || t.Reason == "") {
			_, _ = s.store.UpdateTask(ctx, taskID, by, store.TaskFields{Reason: &reason})
		}
	case len(blocking) == 0 && t.Status == store.TaskNeedsYou && auto:
		st := store.TaskWorking
		if _, err := s.store.UpdateTask(ctx, taskID, by, store.TaskFields{Status: &st}); err != nil {
			log.Printf("task %s: back to working: %v", taskID, err)
			return false
		}
		return true
	}
	return false
}

// closeTaskRequests expires a task's open requests (it was set to done), but those of the message
// keep (the one that set it done); it answers how many.
func (s *Server) closeTaskRequests(ctx context.Context, taskID string, keep ...string) int {
	open, err := s.store.ListRequests(ctx, store.RequestQuery{TaskID: taskID, Status: store.RequestOpen})
	if err != nil || len(open) == 0 {
		return 0
	}
	var ids []string
	for _, r := range open {
		if len(keep) == 0 || r.MessageID != keep[0] {
			ids = append(ids, r.ID)
		}
	}
	if len(ids) == 0 {
		return 0
	}
	closed, err := s.store.CloseRequests(ctx, ids, store.RequestExpired)
	if err != nil {
		log.Printf("task %s: expiring its requests: %v", taskID, err)
		return 0
	}
	seen := map[string]bool{}
	for _, r := range closed {
		if !seen[r.SessionID] {
			seen[r.SessionID] = true
			s.publishThread(r.SessionID, r.ThreadID)
		}
	}
	return len(closed)
}

// syncRequestTasks re-derives the status of the tasks of changed requests.
func (s *Server) syncRequestTasks(ctx context.Context, rs []store.Request) {
	seen := map[string]bool{}
	for _, r := range rs {
		if r.TaskID == "" || seen[r.TaskID] {
			continue
		}
		seen[r.TaskID] = true
		s.syncNeedsYou(ctx, r.TaskID, r.SessionID, false)
	}
	if len(rs) > 0 {
		s.publishTasks()
	}
}

// syncMessagesTasks re-derives the status of the tasks a message's requests left or joined (a move).
func (s *Server) syncMessagesTasks(ctx context.Context, messageIDs []string, oldTasks []string) {
	if len(messageIDs) == 0 {
		return
	}
	rs, err := s.store.ListRequests(ctx, store.RequestQuery{MessageIDs: messageIDs})
	if err != nil {
		return
	}
	for _, t := range oldTasks {
		if t != "" {
			s.syncNeedsYou(ctx, t, "", false)
			s.hub.publish(Event{Type: "requests", TaskID: t})
		}
	}
	s.syncRequestTasks(ctx, rs)
	// Their task is their message's: the views that list them by task refetch.
	s.publishRequests(rs)
}

// ---- the agent's side ----

// GET /api/agent/requests?task_id=&status=open|all: the agent's requests (open ones by default), of
// one task or all of its own, with their state and answers.
func (s *Server) agentListRequests(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	ctx := r.Context()
	q := store.RequestQuery{SessionID: sess.ID, Status: store.RequestOpen}
	if v := strings.TrimSpace(r.URL.Query().Get("task_id")); v != "" {
		t, err := s.store.GetTask(ctx, v)
		if err != nil || !taskOpenTo(t, sess) {
			httpError(w, 404, "no task "+v+" in this project (list_tasks lists them)")
			return
		}
		q.TaskID, q.SessionID = v, ""
	}
	switch st := r.URL.Query().Get("status"); st {
	case "", store.RequestOpen:
	case "all":
		q.Status = ""
	case store.RequestAnswered, store.RequestSkipped, store.RequestWithdrawn, store.RequestExpired:
		q.Status = st
	default:
		httpError(w, 400, "status must be open, answered, skipped, withdrawn, expired or all")
		return
	}
	rs, err := s.store.ListRequests(ctx, q)
	if err != nil {
		storeError(w, err)
		return
	}
	if len(rs) > 100 {
		rs = rs[len(rs)-100:]
	}
	writeJSON(w, 200, map[string]any{"requests": rs})
}

// ---- the person's side ----

// V3Request is a request as the views show it: with its task's title.
type V3Request struct {
	store.Request
	TaskTitle string `json:"task_title,omitempty"`
	// LaterAt, LaterUntil: the person snoozed it (the Actions' Snooze: a request's Later) at, until (no
	// until: Chief's Later, until it changes). An open request's; absent when not snoozed.
	LaterAt    *time.Time `json:"later_at,omitempty"`
	LaterUntil *time.Time `json:"later_until,omitempty"`
	// ChiefProposal: Chief's answer to it waiting on the person (an open request's).
	ChiefProposal *ChiefProposal `json:"chief_proposal,omitempty"`
}

func (s *Server) v3Requests(ctx context.Context, q store.RequestQuery) ([]V3Request, error) {
	q.LiveOnly = true
	rs, err := s.store.ListRequests(ctx, q)
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, r := range rs {
		if r.TaskID != "" {
			ids = append(ids, r.TaskID)
		}
	}
	titles := map[string]string{}
	if ts, err := s.store.TasksByID(ctx, ids); err == nil {
		for _, t := range ts {
			titles[t.ID] = t.Title
		}
	}
	props := s.chiefProposals(ctx)
	// Snoozed (the store's Later of a request), as the board's copy says it.
	snoozed := map[string]store.Later{}
	if ls, err := s.store.ListLater(ctx); err == nil {
		for _, l := range ls {
			if l.Kind == store.LaterRequest {
				snoozed[l.ItemID] = l
			}
		}
	}
	out := make([]V3Request, len(rs))
	for i, r := range rs {
		out[i] = V3Request{Request: r, TaskTitle: titles[r.TaskID]}
		if c, ok := props[r.ID]; ok && r.Status == store.RequestOpen {
			out[i].ChiefProposal = proposalOn(c, r)
		}
		if l, ok := snoozed[r.ID]; ok && r.Status == store.RequestOpen {
			out[i].LaterAt, out[i].LaterUntil = &l.At, l.Until
		}
	}
	return out, nil
}

// GET /api/v3/requests?session=&project=&task=&status=open&running=1: requests for the tray (an agent's)
// and the Inbox (a project's); open ones by default (status=all: every one; running=1: and the commands
// still running).
func (s *Server) v3ListRequests(w http.ResponseWriter, r *http.Request) {
	qs := r.URL.Query()
	q := store.RequestQuery{SessionID: qs.Get("session"), ProjectID: qs.Get("project"), TaskID: qs.Get("task"), Status: store.RequestOpen, Running: qs.Get("running") == "1"}
	if st := qs.Get("status"); st == "all" {
		q.Status = ""
	} else if st != "" {
		q.Status = st
	}
	rs, err := s.v3Requests(r.Context(), q)
	if err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"requests": rs})
}

// requestAnswer is the person's answer to one request (by id).
type requestAnswer struct {
	ID       string   `json:"id"`
	Selected []string `json:"selected"`
	Other    string   `json:"other"`
	Text     string   `json:"text"`
	Note     string   `json:"note"`
	Skipped  bool     `json:"skipped"`
	// Version: the request's version the person saw (0: any). A request changed since, or no longer
	// open, is refused (409, writeRequestConflict).
	Version int `json:"version"`
}

// writeRequestConflict refuses an answer to a request that is no longer open or changed since the
// version the person answered: 409 with the request's status and version, so the client refetches.
func writeRequestConflict(w http.ResponseWriter, c *store.RequestConflict) {
	writeJSON(w, 409, map[string]any{"error": c.Error(), "code": "request_conflict", "request_id": c.ID, "status": c.Status, "version": c.Version})
}

// claimedKey carries the ids of requests v3AnswerRequests claimed into reply (their answers' message).
type claimedKey struct{}

func claimedOf(ctx context.Context) []string {
	ids, _ := ctx.Value(claimedKey{}).([]string)
	return ids
}

// POST /api/v3/requests/answer {answers: [{id, selected?, other?, text?, note?, skipped?, version?}],
// words?, task_id?}: the person answers open requests (questions, actions, approvals; a command is
// allowed or denied with POST /api/v3/messages/{id}/commands). The answers go to the agent as the
// person's message, one per agent message the requests came with (as the answers under a message
// always did); words go with the first. The requests are claimed first, all or none, with one
// conditioned UPDATE each (store.ClaimRequests): a request no longer open, or not at the version an
// answer names, refuses the whole call with 409 {error, code: request_conflict, request_id, status,
// version}, and of two answers to one request only one goes to the agent.
func (s *Server) v3AnswerRequests(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Answers []requestAnswer `json:"answers"`
		Words   string          `json:"words"`
		TaskID  string          `json:"task_id"`
	}
	if !decode(w, r, &req) {
		return
	}
	if len(req.Answers) == 0 {
		httpError(w, 400, "no answers")
		return
	}
	ctx := r.Context()
	type group struct {
		messageID, threadID, taskID string
		answers                     []question.Answer
	}
	var groups []*group
	byMsg := map[string]*group{}
	seen := map[string]bool{}
	var claims []store.RequestClaim
	for _, a := range req.Answers {
		if seen[a.ID] {
			httpError(w, 400, "request "+a.ID+" answered twice")
			return
		}
		seen[a.ID] = true
		rq, err := s.store.GetRequest(ctx, a.ID)
		if err != nil {
			httpError(w, 404, "no request "+a.ID)
			return
		}
		if rq.Kind == store.RequestCommand {
			httpError(w, 400, "request "+a.ID+" is a command: allow or deny it")
			return
		}
		if rq.Status != store.RequestOpen || (a.Version != 0 && a.Version != rq.Version) {
			writeRequestConflict(w, &store.RequestConflict{ID: rq.ID, Status: rq.Status, Version: rq.Version})
			return
		}
		if rq.MessageID == "" || rq.Key == "" {
			httpError(w, 400, "request "+a.ID+" cannot be answered here")
			return
		}
		g := byMsg[rq.MessageID]
		if g == nil {
			g = &group{messageID: rq.MessageID, threadID: rq.ThreadID, taskID: rq.TaskID}
			byMsg[rq.MessageID] = g
			groups = append(groups, g)
		}
		qa := question.Answer{Key: rq.Key, Selected: a.Selected, Other: a.Other, Text: a.Text, Note: a.Note, Skipped: a.Skipped}
		g.answers = append(g.answers, qa)
		if !qa.Empty() {
			claims = append(claims, store.RequestClaim{ID: rq.ID, Version: a.Version, Answer: qa, Auto: autoAnswering(ctx)})
		}
	}
	claimed, conflict, err := s.store.ClaimRequests(ctx, claims)
	if err != nil {
		storeError(w, err)
		return
	}
	if conflict != nil {
		writeRequestConflict(w, conflict)
		return
	}
	var claimedIDs []string
	for _, c := range claimed {
		claimedIDs = append(claimedIDs, c.ID)
	}
	// What reply did not answer with a message (it refused, or left an answer out) is open again.
	defer func() {
		if err := s.store.ReleaseClaims(context.WithoutCancel(ctx), claimedIDs); err != nil {
			log.Printf("requests: releasing claims: %v", err)
		}
	}()
	ctx = context.WithValue(ctx, claimedKey{}, claimedIDs)
	var sent []json.RawMessage
	for i, g := range groups {
		words := ""
		if i == 0 {
			words = req.Words
		}
		task := firstNonEmpty(req.TaskID, g.taskID)
		body, _ := json.Marshal(map[string]any{"words": words, "answers_for": g.messageID, "answers": g.answers, "task_id": task})
		rr := r.Clone(ctx)
		rr.Body = io.NopCloser(bytes.NewReader(body))
		rr.ContentLength = int64(len(body))
		rr.SetPathValue("id", g.threadID)
		rec := httptest.NewRecorder()
		s.reply(rec, rr)
		if rec.Code < 200 || rec.Code > 299 {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(rec.Code)
			_, _ = io.Copy(w, rec.Body)
			return
		}
		sent = append(sent, json.RawMessage(rec.Body.Bytes()))
	}
	writeJSON(w, 201, map[string]any{"messages": sent})
}

// ---- the text the agent reads ----

func requestLine(r any) string {
	kind := jstr(jget(r, "kind"))
	what := kind
	if st := jstr(jget(r, "style")); kind == "question" && st != "" && st != "single" {
		what += " (" + st + ")"
	}
	line := jtext(jget(r, "id")) + " [" + what
	if b, ok := jget(r, "blocking").(bool); ok && !b {
		line += ", not blocking"
	}
	line += "] \"" + cut(squashAny(jget(r, "title")), 120) + "\""
	if truthy(jget(r, "auto")) {
		switch {
		case truthy(jget(r, "auto_answered")):
			line += " (auto: minbox answered it with your recommendation)"
		case truthy(jget(r, "auto_stopped")):
			line += " (auto: the person asked to wait)"
		case jget(r, "auto_at") != nil && jstr(jget(r, "status")) == "open":
			line += " (auto: your recommendation is taken at " + jstr(jget(r, "auto_at")) + " unless the person answers)"
		}
	}
	if st := jstr(jget(r, "status")); st != "" && st != "open" {
		line += " — " + st
		if a := jget(r, "answer"); a != nil {
			if t := answerLine(a); t != "" {
				line += ": " + t
			}
		}
	}
	return line
}

func answerLine(a any) string {
	var parts []string
	if truthy(jget(a, "skipped")) {
		parts = append(parts, "skipped")
	}
	if sel := jarr(jget(a, "selected")); len(sel) > 0 {
		ss := make([]string, len(sel))
		for i, x := range sel {
			ss[i] = jtext(x)
		}
		parts = append(parts, strings.Join(ss, ", "))
	}
	for _, k := range []string{"other", "text"} {
		if v := squashAny(jget(a, k)); v != "" {
			parts = append(parts, "\""+cut(v, 200)+"\"")
		}
	}
	if v := squashAny(jget(a, "note")); v != "" {
		parts = append(parts, "note: \""+cut(v, 200)+"\"")
	}
	return strings.Join(parts, "; ")
}

// requestsText is the part of send_message's and update_task's result about requests: the task's open
// set (with ids, to keep them in the next set), what was withdrawn, and notes.
func requestsText(v any) string {
	rq := jget(v, "requests")
	if rq == nil {
		return ""
	}
	var lines []string
	open := jarr(jget(rq, "open"))
	if len(open) == 0 {
		lines = append(lines, "Open requests of this task: none.")
	} else {
		lines = append(lines, "Open requests of this task ("+strconv.Itoa(len(open))+"; to keep one, list its id in the next `requests`):")
		for _, r := range open {
			lines = append(lines, "- "+requestLine(r))
		}
	}
	if wd := jarr(jget(rq, "withdrawn")); len(wd) > 0 {
		ws := make([]string, len(wd))
		for i, r := range wd {
			ws[i] = jtext(jget(r, "id")) + " \"" + cut(squashAny(jget(r, "title")), 80) + "\""
		}
		lines = append(lines, "Withdrawn (open, but not in the set you sent; the person no longer sees them): "+strings.Join(ws, ", ")+".")
	}
	if up := jarr(jget(rq, "updated")); len(up) > 0 {
		us := make([]string, len(up))
		for i, id := range up {
			us[i] = jtext(id)
		}
		lines = append(lines, "Updated in place (the person sees the new content): "+strings.Join(us, ", ")+".")
	}
	for _, n := range jarr(jget(rq, "notes")) {
		lines = append(lines, "Note: "+jtext(n)+".")
	}
	return strings.Join(lines, "\n")
}

// listRequestsText is list_requests' answer.
func listRequestsText(v any) string {
	rs := jarr(jget(v, "requests"))
	if len(rs) == 0 {
		return "No requests match."
	}
	lines := []string{}
	for _, r := range rs {
		line := "- " + requestLine(r)
		if t := jstr(jget(r, "task_id")); t != "" {
			line += " · task " + t
		}
		lines = append(lines, line)
	}
	return strings.Join(lines, "\n")
}

// argRequests passes a tool call's `requests` on (nil when absent).
func argRequests(v any) ([]any, bool) {
	a, ok := v.([]any)
	if !ok {
		return nil, false
	}
	out := []any{}
	for _, x := range a {
		switch t := x.(type) {
		case map[string]any:
			out = append(out, t)
		case string:
			// A bare id keeps that request.
			if strings.TrimSpace(t) != "" {
				out = append(out, jobj{"id": strings.TrimSpace(t)})
			}
		}
	}
	return out, true
}

// requestsNote lists new requests' questions for notifications (their prompts are not in the body).
func requestsNote(qs []question.Question) string {
	if len(qs) == 0 {
		return ""
	}
	lines := []string{"", "", "Asks (answer them in minbox):"}
	for _, q := range qs {
		lines = append(lines, "• "+cut(squash(q.Prompt), 300))
	}
	return strings.Join(lines, "\n")
}

// carrierBody is the text of the message minbox writes for requests made without one (update_task).
func carrierBody(p *requestPlan) string {
	lines := []string{"Requests for the person:"}
	for _, q := range p.newQs {
		w := "Question"
		if q.Kind == question.Action {
			w = "To do"
		}
		lines = append(lines, "- "+w+": "+squash(q.Prompt))
	}
	for _, c := range p.cmds {
		lines = append(lines, "- Run: `"+cut(squash(c.Command), 200)+"`")
	}
	return strings.Join(lines, "\n")
}
