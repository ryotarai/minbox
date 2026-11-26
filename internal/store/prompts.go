package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// What each agent session was given of minbox's text (server: promptupdate.go): the prompt bundle's
// hash and the minbox version that gave it, per session (session_prompts), and the bundle's text,
// once per distinct hash (prompt_snapshots). When a new minbox finds a running agent with another
// hash, it sends the agent the diff (a message of kind KindPromptUpdate) and records the new one.

// KindPromptUpdate: minbox's message to an agent with the diff of the instructions and tool
// descriptions it was given (a message from the person's side, delivered like theirs, shown as a
// minbox event; never the person's words).
const KindPromptUpdate = "prompt_update"

const promptSchema = `
CREATE TABLE IF NOT EXISTS prompt_snapshots (
  hash TEXT PRIMARY KEY,
  sections TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS session_prompts (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  hash TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
`

// PromptSection is one named part of a prompt bundle ("Standing instructions", "Tool send_message").
type PromptSection struct {
	Name string `json:"name"`
	Text string `json:"text"`
}

// SessionPrompt is what a session was last given: the bundle's hash, the minbox version, and the
// bundle's sections (nil when the snapshot is gone).
type SessionPrompt struct {
	Hash     string
	Version  string
	Sections []PromptSection
}

// SessionPrompt returns what the session was last given (ErrNotFound: nothing recorded).
func (s *Store) SessionPrompt(ctx context.Context, sessionID string) (*SessionPrompt, error) {
	var p SessionPrompt
	var secs sql.NullString
	err := s.db.QueryRowContext(ctx, `SELECT sp.hash, sp.version, ps.sections FROM session_prompts sp
	  LEFT JOIN prompt_snapshots ps ON ps.hash = sp.hash WHERE sp.session_id=?`, sessionID).Scan(&p.Hash, &p.Version, &secs)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if secs.Valid {
		_ = json.Unmarshal([]byte(secs.String), &p.Sections)
	}
	return &p, nil
}

// SetSessionPrompt records what the session is given now: the snapshot is kept once per hash, and
// snapshots no session names any more are dropped.
func (s *Store) SetSessionPrompt(ctx context.Context, sessionID, hash, version string, sections []PromptSection) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := s.SetSessionPromptTx(ctx, tx, sessionID, hash, version, sections); err != nil {
		return err
	}
	return tx.Commit()
}

// SetSessionPromptTx is SetSessionPrompt inside a transaction (the prompt_update message's own, so
// the diff and the new record go together: the diff is delivered exactly once).
func (s *Store) SetSessionPromptTx(ctx context.Context, tx *sql.Tx, sessionID, hash, version string, sections []PromptSection) error {
	b, err := json.Marshal(sections)
	if err != nil {
		return err
	}
	now := ms(s.now())
	if _, err := tx.ExecContext(ctx, `INSERT INTO prompt_snapshots(hash, sections, created_at) VALUES(?,?,?) ON CONFLICT(hash) DO NOTHING`, hash, string(b), now); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO session_prompts(session_id, hash, version, updated_at) VALUES(?,?,?,?)
	  ON CONFLICT(session_id) DO UPDATE SET hash=excluded.hash, version=excluded.version, updated_at=excluded.updated_at`, sessionID, hash, version, now); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `DELETE FROM prompt_snapshots WHERE hash NOT IN (SELECT hash FROM session_prompts)`)
	return err
}

// DeleteSessionPrompt forgets what the session was given (tests: a session an older minbox started).
func (s *Store) DeleteSessionPrompt(ctx context.Context, sessionID string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM session_prompts WHERE session_id=?`, sessionID)
	return err
}

// PromptSnapshotCount is how many distinct bundles are stored (tests).
func (s *Store) PromptSnapshotCount(ctx context.Context) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM prompt_snapshots`).Scan(&n)
	return n, err
}
