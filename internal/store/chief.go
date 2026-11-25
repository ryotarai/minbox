package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// Chief (internal/server/chief.go): minbox's one operator agent, a Claude Code session with
// role=chief that drives minbox through tools. Here: its session's role, the mark on the person's
// messages it wrote (via), the actions that wait on the person's confirmation, and the audit log
// of every tool call it made.

// RoleChief is the role of the Chief's session (Session.Role).
const RoleChief = "chief"

// ViaChief marks a person's message Chief wrote for them (Message.Via).
const ViaChief = "chief"

type viaKey struct{}

// WithVia marks ctx: the person's messages stored with it were written for them by via (ViaChief).
func WithVia(ctx context.Context, via string) context.Context {
	return context.WithValue(ctx, viaKey{}, via)
}

// ViaOf is the mark WithVia put on ctx ("" for none).
func ViaOf(ctx context.Context) string {
	v, _ := ctx.Value(viaKey{}).(string)
	return v
}

const chiefSchema = `
CREATE TABLE IF NOT EXISTS chief_confirms (
  id TEXT PRIMARY KEY,
  tool TEXT NOT NULL,
  args TEXT NOT NULL DEFAULT '{}',
  summary TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT '',
  decided_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE TABLE IF NOT EXISTS chief_audit (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  session_id TEXT NOT NULL DEFAULT '',
  tool TEXT NOT NULL,
  args TEXT NOT NULL DEFAULT '{}',
  outcome TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  confirm_id TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS chief_audit_at ON chief_audit(at);
`

// Chief audit outcomes (AuditEntry.Outcome).
const (
	AuditDone     = "done"     // the call ran
	AuditFailed   = "failed"   // it ran and the server refused or failed it
	AuditRefused  = "refused"  // Chief may not do it
	AuditConfirm  = "confirm"  // it waits on the person's confirmation
	AuditApproved = "approved" // the person approved it and it ran
	AuditRejected = "rejected" // the person rejected it
)

// Confirmation states (ChiefConfirm.State).
const (
	ConfirmPending  = "pending"
	ConfirmApproved = "approved"
	ConfirmRejected = "rejected"
	ConfirmExpired  = "expired" // nobody answered it in time (ExpireChiefConfirms)
	// ConfirmWithdrawn: moot before the person decided (the request it would answer closed, or the
	// same call was asked again and is waiting already).
	ConfirmWithdrawn = "withdrawn"
)

// ChiefConfirm is an action of Chief's that waits on the person: its id is the approval request's.
type ChiefConfirm struct {
	ID      string          `json:"id"`
	Tool    string          `json:"tool"`
	Args    json.RawMessage `json:"args"`
	Summary string          `json:"summary"`
	// Target: a proposal's request (Chief's answer to an agent's open request, shown on that
	// request's own card, no card of its own); "" for a confirmation with its approval card.
	Target    string     `json:"target,omitempty"`
	State     string     `json:"state"`
	Result    string     `json:"result"`
	DecidedBy string     `json:"decided_by"`
	CreatedAt time.Time  `json:"created_at"`
	DecidedAt *time.Time `json:"decided_at"`
}

// AuditEntry is one line of Chief's audit log.
type AuditEntry struct {
	ID        string          `json:"id"`
	At        time.Time       `json:"at"`
	SessionID string          `json:"session_id"`
	Tool      string          `json:"tool"`
	Args      json.RawMessage `json:"args"`
	Outcome   string          `json:"outcome"`
	Detail    string          `json:"detail"`
	ConfirmID string          `json:"confirm_id,omitempty"`
}

// chiefAddedColumns: target, the open request a proposal answers ("" for a confirmation with a
// card of its own).
var chiefAddedColumns = []struct{ table, column, def string }{
	{"chief_confirms", "target", "TEXT NOT NULL DEFAULT ''"},
}

// SetSessionRole sets a session's role ("" or RoleChief).
func (s *Store) SetSessionRole(ctx context.Context, id, role string) error {
	return s.exec(ctx, `UPDATE sessions SET role=? WHERE id=?`, role, id)
}

// ChiefSession is the live (not archived) Chief session, the newest when there are several;
// ErrNotFound when there is none.
func (s *Store) ChiefSession(ctx context.Context) (*Session, error) {
	var id string
	err := s.db.QueryRowContext(ctx, `SELECT id FROM sessions WHERE role=? AND archived_at IS NULL ORDER BY created_at DESC LIMIT 1`, RoleChief).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return s.GetSession(ctx, id)
}

func rawArgs(b json.RawMessage) string {
	if len(b) == 0 {
		return "{}"
	}
	return string(b)
}

// AddChiefConfirm stores an action waiting on the person (state pending).
func (s *Store) AddChiefConfirm(ctx context.Context, c *ChiefConfirm) error {
	c.State = ConfirmPending
	c.CreatedAt = s.now()
	return s.exec(ctx, `INSERT INTO chief_confirms(id,tool,args,summary,target,state,created_at) VALUES(?,?,?,?,?,?,?)`,
		c.ID, c.Tool, rawArgs(c.Args), c.Summary, c.Target, c.State, ms(c.CreatedAt))
}

// GetChiefConfirm reads one confirmation (ErrNotFound when there is none of that id).
func (s *Store) GetChiefConfirm(ctx context.Context, id string) (*ChiefConfirm, error) {
	var c ChiefConfirm
	var args string
	var created int64
	var decided sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT id,tool,args,summary,target,state,result,decided_by,created_at,decided_at FROM chief_confirms WHERE id=?`, id).
		Scan(&c.ID, &c.Tool, &args, &c.Summary, &c.Target, &c.State, &c.Result, &c.DecidedBy, &created, &decided)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	c.Args = json.RawMessage(args)
	c.CreatedAt, c.DecidedAt = fromMs(created), fromNullMs(decided)
	return &c, nil
}

// DecideChiefConfirm moves a pending confirmation to state (approved or rejected) once: it answers
// false when it was decided already (nothing changed).
func (s *Store) DecideChiefConfirm(ctx context.Context, id, state, by string) (bool, error) {
	res, err := s.db.ExecContext(ctx, `UPDATE chief_confirms SET state=?, decided_by=?, decided_at=? WHERE id=? AND state=?`, state, by, ms(s.now()), id, ConfirmPending)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// PendingChiefConfirms are the confirmations still waiting on the person, oldest first.
func (s *Store) PendingChiefConfirms(ctx context.Context) ([]ChiefConfirm, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,tool,args,summary,target,state,result,decided_by,created_at FROM chief_confirms WHERE state=? ORDER BY created_at, rowid`, ConfirmPending)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ChiefConfirm
	for rows.Next() {
		var c ChiefConfirm
		var args string
		var created int64
		if err := rows.Scan(&c.ID, &c.Tool, &args, &c.Summary, &c.Target, &c.State, &c.Result, &c.DecidedBy, &created); err != nil {
			return nil, err
		}
		c.Args, c.CreatedAt = json.RawMessage(args), fromMs(created)
		out = append(out, c)
	}
	return out, rows.Err()
}

// SetChiefConfirmTarget makes a confirmation a proposal on request target (the move of a pending
// answer-confirmation from its own card to the request's).
func (s *Store) SetChiefConfirmTarget(ctx context.Context, id, target string) error {
	return s.exec(ctx, `UPDATE chief_confirms SET target=? WHERE id=?`, target, id)
}

// SetChiefConfirmResult records what the approved action did.
func (s *Store) SetChiefConfirmResult(ctx context.Context, id, result string) error {
	return s.exec(ctx, `UPDATE chief_confirms SET result=? WHERE id=?`, result, id)
}

// AddAudit appends a line to Chief's audit log.
func (s *Store) AddAudit(ctx context.Context, e AuditEntry) error {
	if e.ID == "" {
		e.ID = NewID("aud")
	}
	if e.At.IsZero() {
		e.At = s.now()
	}
	return s.exec(ctx, `INSERT INTO chief_audit(id,at,session_id,tool,args,outcome,detail,confirm_id) VALUES(?,?,?,?,?,?,?,?)`,
		e.ID, ms(e.At), e.SessionID, e.Tool, rawArgs(e.Args), e.Outcome, e.Detail, e.ConfirmID)
}

// ListAudit is Chief's audit log, newest first (limit <= 0: 200).
func (s *Store) ListAudit(ctx context.Context, limit int) ([]AuditEntry, error) {
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id,at,session_id,tool,args,outcome,detail,confirm_id FROM chief_audit ORDER BY at DESC, rowid DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AuditEntry{}
	for rows.Next() {
		var e AuditEntry
		var at int64
		var args string
		if err := rows.Scan(&e.ID, &at, &e.SessionID, &e.Tool, &args, &e.Outcome, &e.Detail, &e.ConfirmID); err != nil {
			return nil, err
		}
		e.At, e.Args = fromMs(at), json.RawMessage(args)
		out = append(out, e)
	}
	return out, rows.Err()
}

// CountChiefConfirmsSince is how many confirmations with a card of their own Chief asked for since t
// (its rate limit; proposals on open requests are bounded by the requests, one each, and not counted).
func (s *Store) CountChiefConfirmsSince(ctx context.Context, t time.Time) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM chief_confirms WHERE created_at>=? AND target=''`, ms(t)).Scan(&n)
	return n, err
}

// ExpireChiefConfirms moves the confirmations still pending that were asked before t to expired; it
// answers their ids (their requests are closed by the caller).
func (s *Store) ExpireChiefConfirms(ctx context.Context, before time.Time) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, `UPDATE chief_confirms SET state=?, decided_at=? WHERE state=? AND created_at<? RETURNING id`, ConfirmExpired, ms(s.now()), ConfirmPending, ms(before))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
