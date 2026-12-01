package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Agent profiles (server/agentprofile.go): for each agent, a short "summary" (what it is working on
// now) and "what" (what it is for, its area), written by the helper agent from its recent messages
// and tasks. The agent pick (server/agentpick.go) reads them to choose the agent that takes new work.

const agentProfileSchema = `
CREATE TABLE IF NOT EXISTS agent_profiles (
  session_id TEXT PRIMARY KEY,
  summary TEXT NOT NULL DEFAULT '',
  what TEXT NOT NULL DEFAULT '',
  sig TEXT NOT NULL DEFAULT '',
  attempted_sig TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  generated_at INTEGER,
  updated_at INTEGER NOT NULL
);
`

// AgentProfile is an agent's stored profile. Sig is the content signature (newest message, newest
// task change, title) the text covers; AttemptedSig the one of the last run, failed or not (a failure
// is not retried until the content changes). Status is one of the Catchup* outcomes.
type AgentProfile struct {
	SessionID    string
	Summary      string
	What         string
	Sig          string
	AttemptedSig string
	Status       string
	Error        string
	GeneratedAt  *time.Time
	UpdatedAt    time.Time
}

const agentProfileCols = `session_id, summary, what, sig, attempted_sig, status, error, generated_at, updated_at`

func scanAgentProfile(sc interface{ Scan(...any) error }) (*AgentProfile, error) {
	var p AgentProfile
	var gen sql.NullInt64
	var upd int64
	if err := sc.Scan(&p.SessionID, &p.Summary, &p.What, &p.Sig, &p.AttemptedSig, &p.Status, &p.Error, &gen, &upd); err != nil {
		return nil, err
	}
	p.GeneratedAt = fromNullMs(gen)
	p.UpdatedAt = fromMs(upd)
	return &p, nil
}

// GetAgentProfile returns an agent's stored profile (ErrNotFound: none yet).
func (s *Store) GetAgentProfile(ctx context.Context, sessionID string) (*AgentProfile, error) {
	p, err := scanAgentProfile(s.db.QueryRowContext(ctx, `SELECT `+agentProfileCols+` FROM agent_profiles WHERE session_id=?`, sessionID))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return p, err
}

// ListAgentProfiles returns every stored profile by session id.
func (s *Store) ListAgentProfiles(ctx context.Context) (map[string]AgentProfile, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+agentProfileCols+` FROM agent_profiles`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]AgentProfile{}
	for rows.Next() {
		p, err := scanAgentProfile(rows)
		if err != nil {
			return nil, err
		}
		out[p.SessionID] = *p
	}
	return out, rows.Err()
}

// PutAgentProfile stores an agent's profile (replacing the older one).
func (s *Store) PutAgentProfile(ctx context.Context, p AgentProfile) error {
	var gen any
	if p.GeneratedAt != nil {
		gen = ms(*p.GeneratedAt)
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO agent_profiles (`+agentProfileCols+`) VALUES (?,?,?,?,?,?,?,?,?)
	  ON CONFLICT(session_id) DO UPDATE SET summary=excluded.summary, what=excluded.what, sig=excluded.sig,
	  attempted_sig=excluded.attempted_sig, status=excluded.status, error=excluded.error, generated_at=excluded.generated_at,
	  updated_at=excluded.updated_at`,
		p.SessionID, p.Summary, p.What, p.Sig, p.AttemptedSig, p.Status, p.Error, gen, ms(p.UpdatedAt))
	return err
}

// AgentTaskStamp is the newest change (updated_at, ms) of the tasks an agent is on, 0 for none.
func (s *Store) AgentTaskStamp(ctx context.Context, sessionID string) (int64, error) {
	var v sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT MAX(t.updated_at) FROM task_agents ta JOIN tasks t ON t.id=ta.task_id WHERE ta.session_id=?`, sessionID).Scan(&v)
	return v.Int64, err
}
