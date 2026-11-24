package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Later (the Inbox's Later column): the person defers a task card or a request card they do not want
// to handle now, as a mail app does. Only the person sets it, from a paired browser; agents never see
// it. An item comes back by itself when something new happens on its task (a message, a request, a
// status change: ActiveLater), or when the time it was deferred until passes.

const laterSchema = `
CREATE TABLE IF NOT EXISTS inbox_later (
  item_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  task_id TEXT NOT NULL DEFAULT '',
  later_at INTEGER NOT NULL,
  until_at INTEGER
);
CREATE INDEX IF NOT EXISTS inbox_later_task ON inbox_later(task_id);
`

// What a Later item is.
const (
	LaterTask    = "task"
	LaterRequest = "request"
)

// Later is one deferred Inbox item: a task (ItemID = TaskID) or a request of the task.
type Later struct {
	ItemID string     `json:"item_id"`
	Kind   string     `json:"kind"`
	TaskID string     `json:"task_id"`
	At     time.Time  `json:"later_at"`
	Until  *time.Time `json:"later_until,omitempty"`
}

// ErrInvalidLater: not a task or a request.
var ErrInvalidLater = errors.New("kind must be task or request")

// SetLater defers an item (again: a newer time replaces the older one).
func (s *Store) SetLater(ctx context.Context, l Later) error {
	if l.Kind != LaterTask && l.Kind != LaterRequest {
		return ErrInvalidLater
	}
	if l.ItemID == "" {
		return ErrNotFound
	}
	var until any
	if l.Until != nil {
		until = l.Until.UnixMilli()
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO inbox_later (item_id, kind, task_id, later_at, until_at) VALUES (?,?,?,?,?)
	  ON CONFLICT(item_id) DO UPDATE SET kind=excluded.kind, task_id=excluded.task_id, later_at=excluded.later_at, until_at=excluded.until_at`,
		l.ItemID, l.Kind, l.TaskID, l.At.UnixMilli(), until)
	return err
}

// ClearLater brings an item back (Move back); false when it was not in Later.
func (s *Store) ClearLater(ctx context.Context, itemID string) (bool, error) {
	res, err := s.db.ExecContext(ctx, `DELETE FROM inbox_later WHERE item_id=?`, itemID)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// ListLater lists every deferred item as stored (ActiveLater applies the rules).
func (s *Store) ListLater(ctx context.Context) ([]Later, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT item_id, kind, task_id, later_at, until_at FROM inbox_later ORDER BY later_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Later
	for rows.Next() {
		var l Later
		var at int64
		var until sql.NullInt64
		if err := rows.Scan(&l.ItemID, &l.Kind, &l.TaskID, &at, &until); err != nil {
			return nil, err
		}
		l.At = fromMs(at)
		if until.Valid {
			u := fromMs(until.Int64)
			l.Until = &u
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// ActiveLater returns the items still in Later, by item id, and brings back (deletes) the others:
// an item whose task had activity after it was deferred (activity gives the task's newest message,
// request or status change; zero when unknown), one whose time to come back has passed, and one whose
// task or request is gone or no longer open. returned: how many came back.
func (s *Store) ActiveLater(ctx context.Context, now time.Time, activity func(taskID string) time.Time) (map[string]Later, int, error) {
	// Items whose request was answered or withdrawn, or whose task was deleted, are dropped quietly.
	if _, err := s.db.ExecContext(ctx, `DELETE FROM inbox_later WHERE
	  (kind=? AND item_id NOT IN (SELECT id FROM requests WHERE status=?)) OR
	  (kind=? AND item_id NOT IN (SELECT id FROM tasks))`, LaterRequest, RequestOpen, LaterTask); err != nil {
		return nil, 0, err
	}
	ls, err := s.ListLater(ctx)
	if err != nil {
		return nil, 0, err
	}
	out := map[string]Later{}
	var back []string
	for _, l := range ls {
		if a := activity(l.TaskID); a.After(l.At) || (l.Until != nil && !now.Before(*l.Until)) {
			back = append(back, l.ItemID)
			continue
		}
		out[l.ItemID] = l
	}
	for _, id := range back {
		if _, err := s.ClearLater(ctx, id); err != nil {
			return nil, 0, err
		}
	}
	return out, len(back), nil
}
