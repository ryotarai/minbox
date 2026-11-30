package store

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
)

// ErrUnknownSession: SetSessionOrder was given an id no session has.
var ErrUnknownSession = fmt.Errorf("unknown agent")

// SetSessionOrder puts the given sessions in this order (the sidebar's Agent view: a drag, or Move
// up / Move down). Only the slots the listed sessions hold change hands: the listed sessions fill, in
// the given order, the places they held among all sessions, and every other session (archived ones,
// shells, Chief, an agent started since the client last loaded the list) keeps its place. So a new
// agent at the top stays there when an older list is sent. Every session is placed afterwards
// (positions 0..n-1). Unplaced sessions count as above the placed ones, most recently updated first.
// ids must be distinct and known (ErrUnknownSession otherwise; nothing changes).
func (s *Store) SetSessionOrder(ctx context.Context, ids []string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT id, sidebar_pos, updated_at FROM sessions`)
	if err != nil {
		return err
	}
	type row struct {
		id      string
		pos     sql.NullInt64
		updated int64
	}
	var all []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.id, &r.pos, &r.updated); err != nil {
			rows.Close()
			return err
		}
		all = append(all, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	sort.SliceStable(all, func(i, j int) bool {
		a, b := all[i], all[j]
		if a.pos.Valid != b.pos.Valid {
			return !a.pos.Valid
		}
		if !a.pos.Valid {
			if a.updated != b.updated {
				return a.updated > b.updated
			}
			return a.id < b.id
		}
		if a.pos.Int64 != b.pos.Int64 {
			return a.pos.Int64 < b.pos.Int64
		}
		return a.id < b.id
	})
	listed := make(map[string]bool, len(ids))
	for _, id := range ids {
		listed[id] = true
	}
	known := 0
	for _, r := range all {
		if listed[r.id] {
			known++
		}
	}
	if known != len(ids) {
		return ErrUnknownSession
	}
	next := 0
	for i, r := range all {
		id := r.id
		if listed[id] {
			id = ids[next]
			next++
		}
		if _, err := tx.ExecContext(ctx, `UPDATE sessions SET sidebar_pos=? WHERE id=?`, i, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}
