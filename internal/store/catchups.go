package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// Catch-up summaries (server/catchup.go): a few bullet lines on where an agent's stream or a task
// stands, written by the helper agent from the target's recent messages and shared by every client.

const catchupSchema = `
CREATE TABLE IF NOT EXISTS catchups (
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  last_message_id TEXT NOT NULL DEFAULT '',
  attempted_message_id TEXT NOT NULL DEFAULT '',
  bullets TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  generated_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (target_kind, target_id)
);
`

// catchupAddedColumns: incremental regeneration (server/catchup.go). covered_at is the time of the
// newest message the bullets cover (last_message_id); prompt_version the prompt that wrote them;
// incremental_runs how many incremental updates in a row led to them (0: a full run).
var catchupAddedColumns = []struct{ table, column, def string }{
	{"catchups", "covered_at", "INTEGER"},
	{"catchups", "prompt_version", "INTEGER NOT NULL DEFAULT 0"},
	{"catchups", "incremental_runs", "INTEGER NOT NULL DEFAULT 0"},
}

// Catch-up targets.
const (
	CatchupSession = "session"
	CatchupTask    = "task"
)

// Stored outcomes of the last run.
const (
	CatchupOK          = "ok"
	CatchupError       = "error"
	CatchupUnavailable = "unavailable" // no coding agent is installed to write it
)

// Catchup is a target's stored summary. LastMessageID is the newest message the bullets cover;
// AttemptedMessageID the newest message of the last run, failed or not (a failure is not retried by
// itself until a newer message arrives). CoveredAt is LastMessageID's time; PromptVersion the prompt
// version that wrote Bullets; IncrementalRuns the incremental updates in a row since the last full run.
type Catchup struct {
	TargetKind         string
	TargetID           string
	LastMessageID      string
	AttemptedMessageID string
	Bullets            []string
	Status             string
	Error              string
	GeneratedAt        *time.Time // when Bullets were written
	UpdatedAt          time.Time  // the last run's end
	CoveredAt          *time.Time // when LastMessageID was written
	PromptVersion      int
	IncrementalRuns    int
}

// GetCatchup returns the stored summary of a target (ErrNotFound: none yet).
func (s *Store) GetCatchup(ctx context.Context, kind, id string) (*Catchup, error) {
	var c Catchup
	var bullets string
	var gen sql.NullInt64
	var upd int64
	var covered sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT target_kind, target_id, last_message_id, attempted_message_id, bullets, status, error, generated_at, updated_at,
	  covered_at, prompt_version, incremental_runs
	  FROM catchups WHERE target_kind=? AND target_id=?`, kind, id).
		Scan(&c.TargetKind, &c.TargetID, &c.LastMessageID, &c.AttemptedMessageID, &bullets, &c.Status, &c.Error, &gen, &upd,
			&covered, &c.PromptVersion, &c.IncrementalRuns)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(bullets), &c.Bullets)
	if c.Bullets == nil {
		c.Bullets = []string{}
	}
	c.GeneratedAt = fromNullMs(gen)
	c.UpdatedAt = fromMs(upd)
	c.CoveredAt = fromNullMs(covered)
	return &c, nil
}

// PutCatchup stores a target's summary (replacing the older one).
func (s *Store) PutCatchup(ctx context.Context, c Catchup) error {
	if c.Bullets == nil {
		c.Bullets = []string{}
	}
	b, err := json.Marshal(c.Bullets)
	if err != nil {
		return err
	}
	var gen any
	if c.GeneratedAt != nil {
		gen = ms(*c.GeneratedAt)
	}
	var covered any
	if c.CoveredAt != nil {
		covered = ms(*c.CoveredAt)
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO catchups (target_kind, target_id, last_message_id, attempted_message_id, bullets, status, error, generated_at, updated_at,
	  covered_at, prompt_version, incremental_runs)
	  VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
	  ON CONFLICT(target_kind, target_id) DO UPDATE SET last_message_id=excluded.last_message_id, attempted_message_id=excluded.attempted_message_id,
	  bullets=excluded.bullets, status=excluded.status, error=excluded.error, generated_at=excluded.generated_at, updated_at=excluded.updated_at,
	  covered_at=excluded.covered_at, prompt_version=excluded.prompt_version, incremental_runs=excluded.incremental_runs`,
		c.TargetKind, c.TargetID, c.LastMessageID, c.AttemptedMessageID, string(b), c.Status, c.Error, gen, ms(c.UpdatedAt),
		covered, c.PromptVersion, c.IncrementalRuns)
	return err
}

// RecentSessionMessages returns the newest n messages of a session's threads, oldest first
// (attachments not loaded).
func (s *Store) RecentSessionMessages(ctx context.Context, sessionID string, n int) ([]Message, error) {
	return s.recentMessages(ctx, `SELECT `+prefixed("m.", messageCols)+` FROM messages m JOIN threads t ON t.id=m.thread_id
	  WHERE t.session_id=? ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`, sessionID, n)
}

// RecentTaskMessages returns the newest n messages of a task, oldest first (attachments not loaded).
func (s *Store) RecentTaskMessages(ctx context.Context, taskID string, n int) ([]Message, error) {
	return s.recentMessages(ctx, `SELECT `+prefixed("m.", messageCols)+` FROM message_tasks mt JOIN messages m ON m.id=mt.message_id
	  WHERE mt.task_id=? ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`, taskID, n)
}

func (s *Store) recentMessages(ctx context.Context, q string, id string, n int) ([]Message, error) {
	rows, err := s.db.QueryContext(ctx, q, id, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Message
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, nil
}
