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
//
// Snooze (the Actions' Snooze, SnoozeRequest) is a request's Later with a time: the request is hidden
// from the Actions and the counts until then, and only then (its task's activity does not bring it
// back; the agent restating it, its closing, or Unsnooze do). An auto question's countdown pauses while
// it is snoozed (auto_left_ms keeps what was left of it; auto_at is cleared without a version bump, so
// an answer in flight still lands) and resumes when it comes back (at least SnoozeAutoMin left).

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

// laterAddedColumns: auto_left_ms, a snoozed auto question's paused countdown (ms left; null: none).
var laterAddedColumns = []struct{ table, column, def string }{
	{"inbox_later", "auto_left_ms", "INTEGER"},
}

// SnoozeAutoMin: a snoozed auto question that comes back has at least this long before minbox answers
// it, so the person sees it first.
const SnoozeAutoMin = time.Minute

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

// ErrRequestNotOpen: a request answered, skipped, withdrawn or expired cannot be snoozed.
var ErrRequestNotOpen = errors.New("the request is no longer open")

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

// ClearLater brings an item back (Move back, Unsnooze, or its time passed); false when it was not in
// Later. A snoozed auto question's paused countdown resumes (what was left, at least SnoozeAutoMin),
// and the request's change is told (SSE "requests").
func (s *Store) ClearLater(ctx context.Context, itemID string) (bool, error) {
	var kind string
	var left sql.NullInt64
	err := s.db.QueryRowContext(ctx, `DELETE FROM inbox_later WHERE item_id=? RETURNING kind, auto_left_ms`, itemID).Scan(&kind, &left)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if kind != LaterRequest {
		return true, nil
	}
	if left.Valid {
		d := time.Duration(left.Int64) * time.Millisecond
		if d < SnoozeAutoMin {
			d = SnoozeAutoMin
		}
		// Only a countdown still paused: a restatement (a new countdown) or "Wait for me" meanwhile wins.
		if _, err := s.db.ExecContext(ctx, `UPDATE requests SET auto_at=? WHERE id=? AND status=? AND auto=1 AND auto_stopped=0 AND auto_at IS NULL`,
			ms(s.now().Add(d)), itemID, RequestOpen); err != nil {
			return true, err
		}
	}
	s.requestsChangedIDs(ctx, []string{itemID})
	return true, nil
}

// SnoozeRequest snoozes an open request until a time (nil: until it changes, Chief's Later): it is its
// Later item (again: the newer time replaces the older one). An auto question's countdown pauses (see
// the top of this file); snoozed again, the countdown kept the first time stays. The request's version
// does not change. ErrNotFound: no such request; ErrRequestNotOpen: it is closed.
func (s *Store) SnoozeRequest(ctx context.Context, id string, until *time.Time) (*Later, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	now := s.now()
	var taskID, status string
	var autoAt sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT `+requestTask+`, r.status, r.auto_at FROM requests r WHERE r.id=?`, id).Scan(&taskID, &status, &autoAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if status != RequestOpen {
		return nil, ErrRequestNotOpen
	}
	var left sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT auto_left_ms FROM inbox_later WHERE item_id=?`, id).Scan(&left); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	if autoAt.Valid {
		left = sql.NullInt64{Int64: max(autoAt.Int64-ms(now), 0), Valid: true}
	}
	var untilV, leftV any
	if until != nil {
		untilV = until.UnixMilli()
	}
	if left.Valid {
		leftV = left.Int64
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO inbox_later (item_id, kind, task_id, later_at, until_at, auto_left_ms) VALUES (?,?,?,?,?,?)
	  ON CONFLICT(item_id) DO UPDATE SET kind=excluded.kind, task_id=excluded.task_id, later_at=excluded.later_at, until_at=excluded.until_at, auto_left_ms=excluded.auto_left_ms`,
		id, LaterRequest, taskID, ms(now), untilV, leftV); err != nil {
		return nil, err
	}
	if autoAt.Valid {
		// Paused, with no version bump: an answer the person already sent still lands.
		if _, err := tx.ExecContext(ctx, `UPDATE requests SET auto_at=NULL WHERE id=?`, id); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	s.requestsChangedIDs(ctx, []string{id})
	return &Later{ItemID: id, Kind: LaterRequest, TaskID: taskID, At: fromMs(ms(now)), Until: until}, nil
}

// WakeSnoozedRequests brings back the snoozed requests whose time passed by now (ClearLater: the
// countdown resumes, SSE "requests") and drops those no longer open; it answers how many came back.
func (s *Store) WakeSnoozedRequests(ctx context.Context, now time.Time) (int, error) {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM inbox_later WHERE kind=? AND item_id NOT IN (SELECT id FROM requests WHERE status=?)`, LaterRequest, RequestOpen); err != nil {
		return 0, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT item_id FROM inbox_later WHERE kind=? AND until_at IS NOT NULL AND until_at<=?`, LaterRequest, now.UnixMilli())
	if err != nil {
		return 0, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	n := 0
	for _, id := range ids {
		ok, err := s.ClearLater(ctx, id)
		if err != nil {
			return n, err
		}
		if ok {
			n++
		}
	}
	return n, nil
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
		// A snoozed request (a request's Later with a time) comes back only at its time: its task's
		// activity (the agent working on) does not wake it.
		snoozed := l.Kind == LaterRequest && l.Until != nil
		if a := activity(l.TaskID); (!snoozed && a.After(l.At)) || (l.Until != nil && !now.Before(*l.Until)) {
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
