package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/ryotarai/minbox/internal/question"
)

// Requests: what an agent asks the person to do, one row each (docs/v3/requests.md): a question
// (one choice, several, or free text), a command to allow, an action (a thing only they can do), or
// an approval (an outside source's ask, e.g. Chief, later). A request is open until the person
// answers it (answered, or skipped), the agent withdraws it (withdrawn), or it runs out (expired).
//
// A request rides on an agent message (message_id): its question is in the message's questions
// (Key), its command in message_commands (CommandID), so the answer and the command's run go the
// ways they always went (question.Compose, runcommands.go). The requests table is the truth of
// which asks are open: the views read it, and derive takes a message's answer state from it.

const requestSchema = `
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  style TEXT NOT NULL DEFAULT '',
  task_id TEXT NOT NULL DEFAULT '',
  session_id TEXT NOT NULL DEFAULT '',
  project_id TEXT NOT NULL DEFAULT '',
  thread_id TEXT NOT NULL DEFAULT '',
  message_id TEXT NOT NULL DEFAULT '',
  key TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  choices TEXT NOT NULL DEFAULT '[]',
  recommended TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  command_id TEXT NOT NULL DEFAULT '',
  command TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL DEFAULT '',
  blocking INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',
  answer TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'agent',
  answer_message_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  answered_at INTEGER,
  closed_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  auto INTEGER NOT NULL DEFAULT 0,
  recommended_reason TEXT NOT NULL DEFAULT '',
  auto_at INTEGER,
  auto_stopped INTEGER NOT NULL DEFAULT 0,
  auto_answered INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS requests_task ON requests(task_id, status);
CREATE INDEX IF NOT EXISTS requests_session ON requests(session_id, status);
CREATE INDEX IF NOT EXISTS requests_project ON requests(project_id, status);
CREATE INDEX IF NOT EXISTS requests_thread ON requests(thread_id);
CREATE UNIQUE INDEX IF NOT EXISTS requests_message_key ON requests(message_id, key) WHERE key != '';
CREATE UNIQUE INDEX IF NOT EXISTS requests_command ON requests(command_id) WHERE command_id != '';
`

// requestAddedColumns: version, bumped on every change of the row (its content replaced by the agent,
// answered, skipped, withdrawn, expired, moved): a client answers the version it showed, and a stale
// one is refused (ClaimRequests, DecideCommandRequests).
//
// auto, recommended_reason, auto_at, auto_stopped, auto_answered: auto-advance (RequestAutoAfter).
var requestAddedColumns = []struct{ table, column, def string }{
	{"requests", "version", "INTEGER NOT NULL DEFAULT 1"},
	{"requests", "auto", "INTEGER NOT NULL DEFAULT 0"},
	{"requests", "recommended_reason", "TEXT NOT NULL DEFAULT ''"},
	{"requests", "auto_at", "INTEGER"},
	{"requests", "auto_stopped", "INTEGER NOT NULL DEFAULT 0"},
	{"requests", "auto_answered", "INTEGER NOT NULL DEFAULT 0"},
}

// requestAutoIndex: the auto-advance watch's lookup of due requests (made after the columns).
const requestAutoIndex = `CREATE INDEX IF NOT EXISTS requests_auto_at ON requests(auto_at) WHERE auto_at IS NOT NULL`

// RequestAutoAfter: auto-advance. A question the agent marked auto (safe to go on with its recommended
// choice when the person does not answer) is answered by minbox with that choice RequestAutoAfter
// after it was made, or last restated in place (auto_at), unless the person answers first or stops
// the countdown ("Wait for me": auto_stopped, auto_at cleared). Only a question of style single with
// exactly one recommended choice can be auto (AutoEligible).
const RequestAutoAfter = 5 * time.Minute

// Request kinds.
const (
	RequestQuestion = "question"
	RequestCommand  = "command"
	RequestAction   = "action"
	RequestApproval = "approval"
)

// Request statuses.
const (
	RequestOpen      = "open"
	RequestAnswered  = "answered"
	RequestSkipped   = "skipped"
	RequestExpired   = "expired"
	RequestWithdrawn = "withdrawn"
)

// Where a request came from (Request.Source).
const (
	SourceAgent = "agent"
	SourceChief = "chief" // not used yet: an outside ask list's approvals
)

// Approval's choices.
const (
	ApprovalApprove = "Approve"
	ApprovalReject  = "Reject"
)

// KindRequests: an agent message minbox writes for the requests an agent made without a message of
// its own (update_task requests): it carries them, and the stream shows it as a short line.
const KindRequests = "requests"

// RequestMeta is the rest of a question's fields.
type RequestMeta struct {
	Stopped  string   `json:"stopped,omitempty"`
	HoldsUp  []string `json:"holds_up,omitempty"`
	Replaces string   `json:"replaces,omitempty"`
	Group    string   `json:"group,omitempty"`
}

// Request is one thing an agent asks the person.
type Request struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Style     string `json:"style,omitempty"` // question: single | multi | text
	TaskID    string `json:"task_id"`
	SessionID string `json:"session_id"`
	ProjectID string `json:"project_id"`
	ThreadID  string `json:"thread_id"`
	MessageID string `json:"message_id"`
	// Key: the question's key in its message's questions ("" for a command).
	Key         string            `json:"key,omitempty"`
	Title       string            `json:"title"`
	Body        string            `json:"body,omitempty"`
	Choices     []question.Choice `json:"choices"`
	Recommended string            `json:"recommended,omitempty"`
	Multi       bool              `json:"multi,omitempty"`
	Meta        RequestMeta       `json:"meta"`
	// A command: its row in message_commands, the command line and its folder.
	CommandID   string           `json:"command_id,omitempty"`
	Command     string           `json:"command,omitempty"`
	Cwd         string           `json:"cwd,omitempty"`
	Blocking    bool             `json:"blocking"`
	Status      string           `json:"status"`
	Answer      *question.Answer `json:"answer,omitempty"`
	Note        string           `json:"note,omitempty"`
	Source      string           `json:"source"`
	AnswerMsgID string           `json:"answer_message_id,omitempty"`
	CreatedAt   time.Time        `json:"created_at"`
	AnsweredAt  *time.Time       `json:"answered_at,omitempty"`
	ClosedAt    *time.Time       `json:"closed_at,omitempty"`
	// Version: 1 when made, +1 on every change of the row.
	Version int `json:"version"`
	// Auto: the agent marked it safe to go on with its recommended choice when the person does not
	// answer (RequestAutoAfter). RecommendedReason: the agent's short why of its recommendation.
	Auto              bool   `json:"auto"`
	RecommendedReason string `json:"recommended_reason,omitempty"`
	// AutoAt: when minbox answers it with the recommended choice (open, auto, not stopped), else null.
	// AutoStopped: the person stopped the countdown ("Wait for me"). AutoAnswered: minbox answered it.
	AutoAt       *time.Time `json:"auto_at"`
	AutoStopped  bool       `json:"auto_stopped"`
	AutoAnswered bool       `json:"auto_answered,omitempty"`
	// Run (a command, filled by ListRequests): its state and result.
	Run *RunCommand `json:"run,omitempty"`
}

// AutoEligible tells whether the request can be auto: a question of style single with exactly one
// recommended choice.
func (r *Request) AutoEligible() bool {
	if r.Kind != RequestQuestion || (r.Style != "" && r.Style != question.Single) {
		return false
	}
	return r.RecommendedChoice() != ""
}

// RecommendedChoice is the label of the one recommended choice ("" when none, or more than one).
func (r *Request) RecommendedChoice() string {
	label := ""
	for _, c := range r.Choices {
		if c.Recommended {
			if label != "" {
				return ""
			}
			label = c.Label
		}
	}
	return label
}

// Question is the request as its message's question (kind question, action or approval).
func (r *Request) Question() question.Question {
	q := question.Question{Key: r.Key, Prompt: r.Title, Context: r.Body, Choices: r.Choices, RecommendedText: r.Recommended,
		Stopped: r.Meta.Stopped, HoldsUp: r.Meta.HoldsUp, Replaces: r.Meta.Replaces, Group: r.Meta.Group}
	switch r.Kind {
	case RequestAction:
		q.Kind = question.Action
	default:
		q.Kind = r.Style
		if q.Kind == "" {
			q.Kind = question.Single
		}
	}
	return q
}

// RequestFromQuestion is a question of a message as a request (not stored yet).
func RequestFromQuestion(id string, q question.Question) Request {
	r := Request{ID: id, Kind: RequestQuestion, Style: q.Kind, Key: q.Key, Title: q.Prompt, Body: q.Context, Choices: q.Choices,
		Recommended: q.RecommendedText, Meta: RequestMeta{Stopped: q.Stopped, HoldsUp: q.HoldsUp, Replaces: q.Replaces, Group: q.Group},
		Blocking: true, Status: RequestOpen, Source: SourceAgent}
	if q.Kind == question.Action {
		r.Kind, r.Style = RequestAction, ""
	}
	if r.Choices == nil {
		r.Choices = []question.Choice{}
	}
	return r
}

const requestCols = `id, kind, style, task_id, session_id, project_id, thread_id, message_id, key, title, body, choices, recommended, meta, command_id, command, cwd, blocking, status, answer, note, source, answer_message_id, created_at, answered_at, closed_at, auto, recommended_reason, auto_at, auto_stopped, auto_answered`

// requestSelectCols: requestCols (what an insert writes) and the version.
const requestSelectCols = requestCols + `, version`

func scanRequest(row interface{ Scan(...any) error }) (*Request, error) {
	var r Request
	var choices, meta, answer string
	var created int64
	var answered, closed, autoAt sql.NullInt64
	if err := row.Scan(&r.ID, &r.Kind, &r.Style, &r.TaskID, &r.SessionID, &r.ProjectID, &r.ThreadID, &r.MessageID, &r.Key, &r.Title, &r.Body, &choices, &r.Recommended, &meta,
		&r.CommandID, &r.Command, &r.Cwd, &r.Blocking, &r.Status, &answer, &r.Note, &r.Source, &r.AnswerMsgID, &created, &answered, &closed,
		&r.Auto, &r.RecommendedReason, &autoAt, &r.AutoStopped, &r.AutoAnswered, &r.Version); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if json.Unmarshal([]byte(choices), &r.Choices) != nil || r.Choices == nil {
		r.Choices = []question.Choice{}
	}
	_ = json.Unmarshal([]byte(meta), &r.Meta)
	if answer != "" {
		var a question.Answer
		if json.Unmarshal([]byte(answer), &a) == nil {
			r.Answer = &a
		}
	}
	r.Multi = r.Style == question.Multi
	r.CreatedAt, r.AnsweredAt, r.ClosedAt, r.AutoAt = fromMs(created), fromNullMs(answered), fromNullMs(closed), fromNullMs(autoAt)
	return &r, nil
}

func answerJSON(a *question.Answer) string {
	if a == nil {
		return ""
	}
	b, _ := json.Marshal(a)
	return string(b)
}

// insertRequest stores a request (one already there for the same message question or command is
// kept: the insert is idempotent). It answers whether the row was made.
func insertRequest(ctx context.Context, x interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}, r *Request, now time.Time) (bool, error) {
	if r.ID == "" {
		r.ID = NewID("req")
	}
	if r.Status == "" {
		r.Status = RequestOpen
	}
	if r.Source == "" {
		r.Source = SourceAgent
	}
	if r.CreatedAt.IsZero() {
		r.CreatedAt = now
	}
	r.Version = 1
	if r.Auto && !r.AutoEligible() {
		r.Auto = false
	}
	r.AutoAt = nil
	if r.Auto && !r.AutoStopped && r.Status == RequestOpen {
		at := now.Add(RequestAutoAfter)
		r.AutoAt = &at
	}
	meta, _ := json.Marshal(r.Meta)
	var answered, closed, autoAt any
	if r.AutoAt != nil {
		autoAt = ms(*r.AutoAt)
	}
	if r.AnsweredAt != nil {
		answered = ms(*r.AnsweredAt)
	}
	if r.ClosedAt != nil {
		closed = ms(*r.ClosedAt)
	}
	res, err := x.ExecContext(ctx, `INSERT OR IGNORE INTO requests(`+requestCols+`) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		r.ID, r.Kind, r.Style, r.TaskID, r.SessionID, r.ProjectID, r.ThreadID, r.MessageID, r.Key, r.Title, r.Body, jsonOf(r.Choices), r.Recommended, string(meta),
		r.CommandID, r.Command, r.Cwd, r.Blocking, r.Status, answerJSON(r.Answer), r.Note, r.Source, r.AnswerMsgID, ms(r.CreatedAt), answered, closed,
		r.Auto, r.RecommendedReason, autoAt, r.AutoStopped, r.AutoAnswered)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// OnRequestsChange sets what is called after requests were made or changed (made, content replaced,
// answered, skipped, withdrawn, expired, moved), with the requests as they are now. Set it once,
// before the store is used.
func (s *Store) OnRequestsChange(f func([]Request)) { s.onRequestsChange = f }

func (s *Store) requestsChanged(rs []Request) {
	if s.onRequestsChange != nil && len(rs) > 0 {
		s.onRequestsChange(rs)
	}
}

// requestsChangedIDs calls onRequestsChange with the requests of ids, read now.
func (s *Store) requestsChangedIDs(ctx context.Context, ids []string) {
	if s.onRequestsChange == nil || len(ids) == 0 {
		return
	}
	if rs, err := s.ListRequests(ctx, RequestQuery{IDs: ids}); err == nil {
		s.requestsChanged(rs)
	}
}

// AddRequests stores requests.
func (s *Store) AddRequests(ctx context.Context, rs []Request) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := s.now()
	var made []Request
	for i := range rs {
		ok, err := insertRequest(ctx, tx, &rs[i], now)
		if err != nil {
			return err
		}
		if ok {
			made = append(made, rs[i])
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.requestsChanged(made)
	return nil
}

// RequestQuery filters ListRequests; empty fields do not filter.
type RequestQuery struct {
	IDs        []string
	TaskID     string
	SessionID  string
	ProjectID  string
	ThreadIDs  []string
	MessageIDs []string
	// Status: one status, or "" for any.
	Status string
	// LiveOnly: leave out the requests of archived sessions.
	LiveOnly bool
	// Running: with Status open, also the command requests whose command is allowed or running (the
	// tray keeps them until they finish: their Stop is there).
	Running bool
}

// ListRequests lists requests, oldest first, commands with their run.
func (s *Store) ListRequests(ctx context.Context, q RequestQuery) ([]Request, error) {
	var where []string
	var args []any
	in := func(col string, vals []string) {
		where = append(where, col+` IN (`+placeholders(len(vals))+`)`)
		for _, v := range vals {
			args = append(args, v)
		}
	}
	if q.IDs != nil {
		in("r.id", q.IDs)
	}
	if q.ThreadIDs != nil {
		in("r.thread_id", q.ThreadIDs)
	}
	if q.MessageIDs != nil {
		in("r.message_id", q.MessageIDs)
	}
	status := q.Status
	if q.Running && status == RequestOpen {
		where = append(where, `(r.status=? OR (r.command_id!='' AND EXISTS (SELECT 1 FROM message_commands c WHERE c.id=r.command_id AND c.state IN (?,?))))`)
		args = append(args, RequestOpen, RunAllowed, RunRunning)
		status = ""
	}
	for _, f := range []struct{ col, v string }{{requestTask, q.TaskID}, {"r.session_id", q.SessionID}, {"r.project_id", q.ProjectID}, {"r.status", status}} {
		if f.v != "" {
			where = append(where, f.col+`=?`)
			args = append(args, f.v)
		}
	}
	if q.LiveOnly {
		where = append(where, `NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id=r.session_id AND s.archived_at IS NOT NULL)`)
	}
	w := "1=1"
	if len(where) > 0 {
		w = strings.Join(where, " AND ")
	}
	cols := strings.Replace(prefixCols("r.", requestSelectCols), "r.task_id", requestTask, 1)
	rows, err := s.db.QueryContext(ctx, `SELECT `+cols+` FROM requests r WHERE `+w+` ORDER BY r.created_at, r.rowid`, args...)
	if err != nil {
		return nil, err
	}
	var out []Request
	var cmdIDs []string
	for rows.Next() {
		r, err := scanRequest(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, *r)
		if r.CommandID != "" {
			cmdIDs = append(cmdIDs, r.CommandID)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(cmdIDs) > 0 {
		args := make([]any, len(cmdIDs))
		for i, id := range cmdIDs {
			args[i] = id
		}
		cmds, err := s.queryRunCommands(ctx, `id IN (`+placeholders(len(cmdIDs))+`)`, args...)
		if err != nil {
			return nil, err
		}
		byID := map[string]*RunCommand{}
		for i := range cmds {
			byID[cmds[i].ID] = &cmds[i]
		}
		for i := range out {
			if c := byID[out[i].CommandID]; c != nil {
				out[i].Run = c
			}
		}
	}
	if out == nil {
		out = []Request{}
	}
	return out, nil
}

// requestTask is a request's task: its message's (the message may have moved), else its own.
const requestTask = `COALESCE((SELECT mt.task_id FROM message_tasks mt WHERE mt.message_id=r.message_id LIMIT 1), r.task_id)`

func prefixCols(p, cols string) string {
	parts := strings.Split(cols, ", ")
	for i := range parts {
		parts[i] = p + parts[i]
	}
	return strings.Join(parts, ", ")
}

// GetRequest is one request.
func (s *Store) GetRequest(ctx context.Context, id string) (*Request, error) {
	rs, err := s.ListRequests(ctx, RequestQuery{IDs: []string{id}})
	if err != nil {
		return nil, err
	}
	if len(rs) == 0 {
		return nil, ErrNotFound
	}
	return &rs[0], nil
}

// RequestConflict is why a versioned answer was refused: the request as it is now (no longer open,
// or changed since the version the person answered).
type RequestConflict struct {
	ID      string `json:"request_id"`
	Status  string `json:"status"`
	Version int    `json:"version"`
}

func (c *RequestConflict) Error() string {
	if c.Status != RequestOpen {
		return "request " + c.ID + " is already " + c.Status
	}
	return "request " + c.ID + " changed since you saw it (now version " + strconv.Itoa(c.Version) + ")"
}

// requestConflict reads a request's state for a refused change.
func requestConflict(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, where string, arg any) (*RequestConflict, error) {
	c := &RequestConflict{}
	err := q.QueryRowContext(ctx, `SELECT id, status, version FROM requests WHERE `+where, arg).Scan(&c.ID, &c.Status, &c.Version)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return c, err
}

// RequestClaim is the person's answer to one open request, by id. Version 0: any version.
type RequestClaim struct {
	ID      string
	Version int
	Answer  question.Answer
	// Auto: minbox answers it (auto-advance): the request must also still be auto with its countdown
	// running (not stopped); it is marked auto_answered.
	Auto bool
}

// ClaimRequests records the person's answers on open requests (answered, or skipped), all or none:
// each must still be open and, when its claim names a version, at that version, else nothing changes
// and the conflict says how the request is now. The change is one UPDATE per request conditioned on
// status and version, so of two answers to the same request only one wins. The claimed requests have
// no answer_message_id yet: AnswerRequestsClaimed sets it when the answers' message is stored, and
// ReleaseClaims opens them again when it never was.
func (s *Store) ClaimRequests(ctx context.Context, claims []RequestClaim) ([]Request, *RequestConflict, error) {
	if len(claims) == 0 {
		return nil, nil, nil
	}
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback()
	var ids []string
	for _, c := range claims {
		st := RequestAnswered
		if c.Answer.Skipped {
			st = RequestSkipped
		}
		a := c.Answer
		var id string
		err := tx.QueryRowContext(ctx, `UPDATE requests SET status=?, answer=?, note=?, answer_message_id='', answered_at=?, closed_at=?, auto_answered=?, version=version+1
		  WHERE id=? AND status=? AND (?=0 OR version=?) AND (?=0 OR (auto=1 AND auto_stopped=0 AND auto_at IS NOT NULL)) RETURNING id`,
			st, answerJSON(&a), strings.TrimSpace(a.Note), ms(now), ms(now), c.Auto, c.ID, RequestOpen, c.Version, c.Version, c.Auto).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			conflict, err := requestConflict(ctx, tx, `id=?`, c.ID)
			if err != nil {
				return nil, nil, err
			}
			return nil, conflict, nil
		}
		if err != nil {
			return nil, nil, err
		}
		ids = append(ids, id)
	}
	if err := tx.Commit(); err != nil {
		return nil, nil, err
	}
	rs, err := s.ListRequests(ctx, RequestQuery{IDs: ids})
	if err != nil {
		return nil, nil, err
	}
	s.requestsChanged(rs)
	return rs, nil, nil
}

// ReleaseClaims opens again the claimed requests of ids whose answers' message was never stored.
func (s *Store) ReleaseClaims(ctx context.Context, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	args := []any{RequestOpen}
	for _, id := range ids {
		args = append(args, id)
	}
	args = append(args, RequestAnswered, RequestSkipped)
	rows, err := s.db.QueryContext(ctx, `UPDATE requests SET status=?, answer='', note='', answered_at=NULL, closed_at=NULL, auto_answered=0, version=version+1
	  WHERE id IN (`+placeholders(len(ids))+`) AND status IN (?,?) AND answer_message_id='' AND kind!='command' RETURNING id`, args...)
	if err != nil {
		return err
	}
	var opened []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		opened = append(opened, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	s.requestsChangedIDs(ctx, opened)
	return nil
}

// AnswerRequests records the person's answers to questions of a message (by key) on its open
// requests: answered, or skipped. It answers the requests it changed.
func (s *Store) AnswerRequests(ctx context.Context, messageID string, answers []question.Answer, answerMsgID string) ([]Request, error) {
	return s.AnswerRequestsClaimed(ctx, messageID, answers, answerMsgID, nil)
}

// AnswerRequestsClaimed is AnswerRequests that also takes the requests of claimed (ClaimRequests,
// their answers' message not stored yet): their answers are set again, with the message.
func (s *Store) AnswerRequestsClaimed(ctx context.Context, messageID string, answers []question.Answer, answerMsgID string, claimed []string) ([]Request, error) {
	if len(answers) == 0 {
		return nil, nil
	}
	now := s.now()
	var changed []string
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	claimCond := ""
	var claimArgs []any
	if len(claimed) > 0 {
		claimCond = ` OR (answer_message_id='' AND status IN (?,?) AND id IN (` + placeholders(len(claimed)) + `))`
		claimArgs = append(claimArgs, RequestAnswered, RequestSkipped)
		for _, id := range claimed {
			claimArgs = append(claimArgs, id)
		}
	}
	for _, a := range answers {
		if a.Empty() {
			continue
		}
		st := RequestAnswered
		if a.Skipped {
			st = RequestSkipped
		}
		a := a
		var id string
		args := append([]any{st, answerJSON(&a), strings.TrimSpace(a.Note), answerMsgID, ms(now), ms(now), messageID, a.Key, RequestOpen}, claimArgs...)
		err := tx.QueryRowContext(ctx, `UPDATE requests SET status=?, answer=?, note=?, answer_message_id=?, answered_at=?, closed_at=?, version=version+1
		  WHERE message_id=? AND key=? AND (status=?`+claimCond+`) RETURNING id`, args...).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}
		changed = append(changed, id)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	if len(changed) == 0 {
		return nil, nil
	}
	rs, err := s.ListRequests(ctx, RequestQuery{IDs: changed})
	if err != nil {
		return nil, err
	}
	s.requestsChanged(rs)
	return rs, nil
}

// DecideCommandRequest records the person's Allow or Deny of a command on its open request; it
// answers the request when it changed.
func (s *Store) DecideCommandRequest(ctx context.Context, commandID string, allow bool) (*Request, error) {
	rs, _, err := s.DecideCommandRequests(ctx, []CommandDecision{{CommandID: commandID, Allow: allow}})
	if err != nil || len(rs) == 0 {
		return nil, err
	}
	return &rs[0], nil
}

// CommandDecision is the person's Allow or Deny of a command, on its request. Version 0: any version
// (and a request no longer open is left as it is); else the request must be open at that version.
type CommandDecision struct {
	CommandID string
	Allow     bool
	Version   int
}

// DecideCommandRequests records Allow or Deny on the open requests of commands, all or none: a
// decision with a version whose request is no longer open, or at another version, changes nothing and
// answers the conflict. It answers the requests it changed.
func (s *Store) DecideCommandRequests(ctx context.Context, ds []CommandDecision) ([]Request, *RequestConflict, error) {
	if len(ds) == 0 {
		return nil, nil, nil
	}
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback()
	var ids []string
	for _, d := range ds {
		label := "Deny"
		if d.Allow {
			label = "Allow"
		}
		a := question.Answer{Selected: []string{label}}
		var id string
		err := tx.QueryRowContext(ctx, `UPDATE requests SET status=?, answer=?, answered_at=?, closed_at=?, version=version+1 WHERE command_id=? AND status=? AND (?=0 OR version=?) RETURNING id`,
			RequestAnswered, answerJSON(&a), ms(now), ms(now), d.CommandID, RequestOpen, d.Version, d.Version).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			if d.Version == 0 {
				continue
			}
			conflict, err := requestConflict(ctx, tx, `command_id=?`, d.CommandID)
			if errors.Is(err, ErrNotFound) {
				return nil, &RequestConflict{ID: d.CommandID, Status: RequestExpired}, nil
			}
			if err != nil {
				return nil, nil, err
			}
			return nil, conflict, nil
		}
		if err != nil {
			return nil, nil, err
		}
		ids = append(ids, id)
	}
	if err := tx.Commit(); err != nil {
		return nil, nil, err
	}
	if len(ids) == 0 {
		return nil, nil, nil
	}
	rs, err := s.ListRequests(ctx, RequestQuery{IDs: ids})
	if err != nil {
		return nil, nil, err
	}
	s.requestsChanged(rs)
	return rs, nil, nil
}

// CloseRequests closes open requests (status withdrawn or expired); a command's pending run is
// denied with them, so it never runs (and is not reported: the agent withdrew it). It answers the
// requests it closed.
func (s *Store) CloseRequests(ctx context.Context, ids []string, status string) ([]Request, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var closed []string
	for _, id := range ids {
		var cmd string
		err := tx.QueryRowContext(ctx, `UPDATE requests SET status=?, closed_at=?, version=version+1 WHERE id=? AND status=? RETURNING command_id`, status, ms(now), id, RequestOpen).Scan(&cmd)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return nil, err
		}
		closed = append(closed, id)
		if cmd != "" {
			if _, err := tx.ExecContext(ctx, `UPDATE message_commands SET state=?, decided_by=?, decided_at=?, result_message_id=? WHERE id=? AND state=?`,
				RunDenied, "withdrawn", ms(now), "withdrawn", cmd, RunPending); err != nil {
				return nil, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	if len(closed) == 0 {
		return nil, nil
	}
	rs, err := s.ListRequests(ctx, RequestQuery{IDs: closed})
	if err != nil {
		return nil, err
	}
	s.requestsChanged(rs)
	return rs, nil
}

// ReplaceRequestContent replaces an open request's content with r's (title, body, style, choices,
// recommendation, meta, blocking): the agent restated it. Its question on its message changes with
// it, so an answer is checked against what the person saw. It answers the request as it is now, or
// nil when it is no longer open.
func (s *Store) ReplaceRequestContent(ctx context.Context, r Request) (*Request, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	meta, _ := json.Marshal(r.Meta)
	if r.Auto && !r.AutoEligible() {
		r.Auto = false
	}
	// An auto question's countdown starts over (unless the person stopped it).
	autoAt := ms(s.now().Add(RequestAutoAfter))
	var messageID, key string
	err = tx.QueryRowContext(ctx, `UPDATE requests SET style=?, title=?, body=?, choices=?, recommended=?, meta=?, blocking=?, auto=?, recommended_reason=?,
	  auto_at=CASE WHEN ?=1 AND auto_stopped=0 THEN ? ELSE NULL END, version=version+1
	  WHERE id=? AND status=? RETURNING message_id, key`,
		r.Style, r.Title, r.Body, jsonOf(r.Choices), r.Recommended, string(meta), r.Blocking, r.Auto, r.RecommendedReason, r.Auto, autoAt, r.ID, RequestOpen).Scan(&messageID, &key)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	// Restated: something new, so it comes back from Later / Snooze (its countdown started over above).
	if _, err := tx.ExecContext(ctx, `DELETE FROM inbox_later WHERE item_id=?`, r.ID); err != nil {
		return nil, err
	}
	if messageID != "" && key != "" {
		var qs string
		err := tx.QueryRowContext(ctx, `SELECT questions FROM messages WHERE id=?`, messageID).Scan(&qs)
		switch {
		case err == nil:
			var list []question.Question
			if json.Unmarshal([]byte(qs), &list) == nil {
				r.Key = key
				for i := range list {
					if list[i].Key == key {
						list[i] = r.Question()
					}
				}
				if _, err := tx.ExecContext(ctx, `UPDATE messages SET questions=? WHERE id=?`, jsonOf(list), messageID); err != nil {
					return nil, err
				}
			}
		case !errors.Is(err, sql.ErrNoRows):
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	cur, err := s.GetRequest(ctx, r.ID)
	if err != nil {
		return nil, err
	}
	s.requestsChanged([]Request{*cur})
	return cur, nil
}

// StopAutoRequest stops an open request's auto countdown: auto_at cleared, version + 1. stopped: the
// person asked to wait ("Wait for me": auto_stopped, the countdown never runs again, not even when the
// agent restates it); else only this countdown is dropped (minbox could not answer it). Version 0:
// any version; else the request must be at it. A request no longer open, or at another version,
// changes nothing and answers the conflict.
func (s *Store) StopAutoRequest(ctx context.Context, id string, version int, stopped bool) (*Request, *RequestConflict, error) {
	var got string
	err := s.db.QueryRowContext(ctx, `UPDATE requests SET auto_at=NULL, auto_stopped=CASE WHEN ?=1 THEN 1 ELSE auto_stopped END, version=version+1
	  WHERE id=? AND status=? AND (?=0 OR version=?) RETURNING id`, stopped, id, RequestOpen, version, version).Scan(&got)
	if errors.Is(err, sql.ErrNoRows) {
		c, err := requestConflict(ctx, s.db, `id=?`, id)
		if err != nil {
			return nil, nil, err
		}
		return nil, c, nil
	}
	if err != nil {
		return nil, nil, err
	}
	r, err := s.GetRequest(ctx, id)
	if err != nil {
		return nil, nil, err
	}
	s.requestsChanged([]Request{*r})
	return r, nil, nil
}

// DueAutoRequests lists the open auto requests whose countdown ran out by now (auto_at <= now, not
// stopped), of sessions not archived, earliest deadline first (at most 100).
func (s *Store) DueAutoRequests(ctx context.Context, now time.Time) ([]Request, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT r.id FROM requests r WHERE r.auto_at IS NOT NULL AND r.auto_at<=? AND r.status=? AND r.auto=1 AND r.auto_stopped=0
	  AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id=r.session_id AND s.archived_at IS NOT NULL) ORDER BY r.auto_at, r.rowid LIMIT 100`, ms(now), RequestOpen)
	if err != nil {
		return nil, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, nil
	}
	return s.ListRequests(ctx, RequestQuery{IDs: ids})
}

// SetRequestsTask puts the open and answered requests of a message in a task (the message moved).
func (s *Store) SetRequestsTask(ctx context.Context, messageID, taskID string) error {
	rows, err := s.db.QueryContext(ctx, `UPDATE requests SET task_id=?, version=version+1 WHERE message_id=? AND task_id!=? RETURNING id`, taskID, messageID, taskID)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	s.requestsChangedIDs(ctx, ids)
	return nil
}

// BlockingRequests lists the open blocking requests of a task, oldest first.
func (s *Store) BlockingRequests(ctx context.Context, taskID string) ([]Request, error) {
	rs, err := s.ListRequests(ctx, RequestQuery{TaskID: taskID, Status: RequestOpen})
	if err != nil {
		return nil, err
	}
	out := []Request{}
	for _, r := range rs {
		if r.Blocking {
			out = append(out, r)
		}
	}
	return out, nil
}

// TaskStatusAuto tells whether a task's needs_you was set by its blocking requests (minbox sets it
// back when they are gone).
func (s *Store) TaskStatusAuto(ctx context.Context, taskID string) (bool, error) {
	var v bool
	err := s.db.QueryRowContext(ctx, `SELECT status_auto FROM tasks WHERE id=?`, taskID).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return false, ErrNotFound
	}
	return v, err
}

// SetTaskStatusAuto marks (or unmarks) a task's status as set by its requests.
func (s *Store) SetTaskStatusAuto(ctx context.Context, taskID string, auto bool) error {
	return s.exec(ctx, `UPDATE tasks SET status_auto=? WHERE id=?`, auto, taskID)
}

// ---- the requests of older messages ----

// migrateRequests makes requests of the questions and commands of agent messages that have none yet
// (messages of before requests): each with the state the messages give it (derive): open, answered
// (or skipped) with its answer, or closed unanswered (expired; withdrawn when a later question
// replaced it). An open one blocks while its task waits on the person (needs_you), as before. It
// runs at every start and changes nothing once every message has its requests.
func (s *Store) migrateRequests(ctx context.Context) error {
	rows, err := s.db.QueryContext(ctx, `SELECT DISTINCT m.thread_id FROM messages m WHERE m.author=? AND (m.questions NOT IN ('[]','','null') OR EXISTS (SELECT 1 FROM message_commands c WHERE c.message_id=m.id))
	  AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.message_id=m.id)`, AuthorAgent)
	if err != nil {
		return err
	}
	var threadIDs []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		threadIDs = append(threadIDs, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, tid := range threadIDs {
		ths, err := s.loadThreads(ctx, `t.id=?`, tid)
		if err != nil {
			return err
		}
		for i := range ths {
			if err := s.migrateThreadRequests(ctx, &ths[i]); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Store) migrateThreadRequests(ctx context.Context, th *Thread) error {
	var ids []string
	for _, m := range th.Messages {
		if m.Author == AuthorAgent && (len(m.Questions) > 0 || len(m.RunCommands) > 0) {
			ids = append(ids, m.ID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	var have map[string]bool
	if done, err := s.ListRequests(ctx, RequestQuery{MessageIDs: ids}); err == nil {
		have = map[string]bool{}
		for _, r := range done {
			have[r.MessageID] = true
		}
	}
	tags, err := s.TasksOf(ctx, ids)
	if err != nil {
		return err
	}
	// Where each answer came from: the person's message that carried it.
	answeredBy := map[string]map[string]*Message{}
	for i := range th.Messages {
		m := &th.Messages[i]
		if m.Author == AuthorUser && m.AnswersFor != "" {
			if answeredBy[m.AnswersFor] == nil {
				answeredBy[m.AnswersFor] = map[string]*Message{}
			}
			for _, a := range m.Answers {
				answeredBy[m.AnswersFor][a.Key] = m
			}
		}
	}
	var rs []Request
	for i := range th.Messages {
		m := &th.Messages[i]
		if m.Author != AuthorAgent || have[m.ID] || (len(m.Questions) == 0 && len(m.RunCommands) == 0) {
			continue
		}
		taskID, taskStatus := "", ""
		if tg := tags[m.ID]; len(tg) > 0 {
			taskID, taskStatus = tg[0].TaskID, tg[0].Status
		}
		base := Request{TaskID: taskID, SessionID: th.SessionID, ProjectID: th.ProjectID, ThreadID: th.ID, MessageID: m.ID, CreatedAt: m.CreatedAt}
		for _, q := range m.Questions {
			r := RequestFromQuestion(NewID("req"), q)
			r.TaskID, r.SessionID, r.ProjectID, r.ThreadID, r.MessageID, r.CreatedAt = base.TaskID, base.SessionID, base.ProjectID, base.ThreadID, base.MessageID, base.CreatedAt
			r.Blocking = taskStatus == TaskNeedsYou
			at := m.CreatedAt
			switch a, ok := m.AnswerState[q.Key]; {
			case ok && !a.Empty():
				a := a
				r.Status, r.Answer, r.Note = RequestAnswered, &a, strings.TrimSpace(a.Note)
				if a.Skipped {
					r.Status = RequestSkipped
				}
				if by := answeredBy[m.ID][q.Key]; by != nil {
					at = by.CreatedAt
					r.AnswerMsgID = by.ID
				}
				r.AnsweredAt, r.ClosedAt = &at, &at
			case q.Kind != question.Text && q.Kind != question.Action && allSettled(q):
				// A decision already made: a record, not an ask.
				var sel []string
				for _, c := range q.Choices {
					if c.Settled {
						sel = append(sel, c.Label)
					}
				}
				r.Status, r.Answer = RequestAnswered, &question.Answer{Key: q.Key, Selected: sel}
				r.AnsweredAt, r.ClosedAt = &at, &at
			case m.Closed[q.Key] == ClosedSkipped:
				r.Status, r.Answer = RequestSkipped, &question.Answer{Key: q.Key, Skipped: true}
				r.AnsweredAt, r.ClosedAt = &at, &at
			case m.Closed[q.Key] == ClosedReplaced:
				r.Status, r.ClosedAt = RequestWithdrawn, &at
			case m.Closed[q.Key] != "":
				r.Status, r.ClosedAt = RequestExpired, &at
			}
			if r.Status != RequestOpen {
				r.Blocking = false
			}
			rs = append(rs, r)
		}
		for _, c := range m.RunCommands {
			r := base
			r.ID, r.Kind, r.Title, r.Body, r.CommandID, r.Command, r.Cwd = NewID("req"), RequestCommand, firstNonEmptyStr(c.Description, c.Command), c.Description, c.ID, c.Command, c.Cwd
			r.Choices, r.Source, r.Status = []question.Choice{}, SourceAgent, RequestOpen
			r.Blocking = taskStatus == TaskNeedsYou
			if c.State != RunPending {
				label := "Allow"
				if c.State == RunDenied {
					label = "Deny"
				}
				at := m.CreatedAt
				if c.DecidedAt != nil {
					at = *c.DecidedAt
				}
				r.Status, r.Answer, r.AnsweredAt, r.ClosedAt, r.Blocking = RequestAnswered, &question.Answer{Selected: []string{label}}, &at, &at, false
				if c.DecidedBy == "withdrawn" {
					r.Status, r.Answer, r.AnsweredAt = RequestWithdrawn, nil, nil
				}
			}
			rs = append(rs, r)
		}
	}
	return s.AddRequests(ctx, rs)
}

func firstNonEmptyStr(vs ...string) string {
	for _, v := range vs {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// ---- derive's view of the requests ----

// threadRequests loads the requests of a thread's messages, by message and question key.
func (s *Store) threadRequests(ctx context.Context, threadID string) (map[string]map[string]*Request, error) {
	rs, err := s.ListRequests(ctx, RequestQuery{ThreadIDs: []string{threadID}})
	if err != nil || len(rs) == 0 {
		return nil, err
	}
	out := map[string]map[string]*Request{}
	for i := range rs {
		r := &rs[i]
		if r.Key == "" {
			continue
		}
		if out[r.MessageID] == nil {
			out[r.MessageID] = map[string]*Request{}
		}
		out[r.MessageID][r.Key] = r
	}
	return out, nil
}
