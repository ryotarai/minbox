package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Web Push subscriptions: a browser (a paired device, usually a phone's home-screen app) that
// asked to be told about new messages by push notification. The endpoint is the push service
// URL to post to; with p256dh and auth it is a secret (whoever has it can send to the browser):
// no API returns the endpoint in full.

const pushSchema = `
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  events TEXT NOT NULL DEFAULT 'all',
  created_at INTEGER NOT NULL,
  last_ok_at INTEGER,
  last_error TEXT NOT NULL DEFAULT '',
  last_error_at INTEGER
);
`

// PushSubscription is one browser's push subscription.
type PushSubscription struct {
	ID       string
	Endpoint string
	P256dh   string // base64url, as the browser gave it
	Auth     string // base64url
	// DeviceID: the paired device that subscribed (its pushes stop when it is revoked).
	DeviceID  string
	Label     string
	UserAgent string
	// Events: "all" (every new message from an agent) or "action" (only the ones that need you).
	Events    string
	CreatedAt time.Time
	// The last delivery result, as for a notification destination.
	LastOKAt    *time.Time
	LastError   string
	LastErrorAt *time.Time
}

const pushCols = `id, endpoint, p256dh, auth, device_id, label, user_agent, events, created_at, last_ok_at, last_error, last_error_at`

func scanPush(row interface{ Scan(...any) error }) (*PushSubscription, error) {
	var p PushSubscription
	var created int64
	var ok, errAt sql.NullInt64
	if err := row.Scan(&p.ID, &p.Endpoint, &p.P256dh, &p.Auth, &p.DeviceID, &p.Label, &p.UserAgent, &p.Events, &created, &ok, &p.LastError, &errAt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	p.CreatedAt = fromMs(created)
	p.LastOKAt, p.LastErrorAt = fromNullMs(ok), fromNullMs(errAt)
	return &p, nil
}

// ListPushSubscriptions lists the subscriptions, oldest first.
func (s *Store) ListPushSubscriptions(ctx context.Context) ([]PushSubscription, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+pushCols+` FROM push_subscriptions ORDER BY created_at, rowid`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PushSubscription{}
	for rows.Next() {
		p, err := scanPush(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *p)
	}
	return out, rows.Err()
}

func (s *Store) GetPushSubscription(ctx context.Context, id string) (*PushSubscription, error) {
	return scanPush(s.db.QueryRowContext(ctx, `SELECT `+pushCols+` FROM push_subscriptions WHERE id=?`, id))
}

// SavePushSubscription stores a subscription, or updates the one with the same endpoint (a
// browser that subscribes again keeps its id, events and history; its keys, device and label are
// the new ones). ID and CreatedAt are filled in; Events "" keeps the stored value ("all" when new).
func (s *Store) SavePushSubscription(ctx context.Context, p *PushSubscription) error {
	old, err := scanPush(s.db.QueryRowContext(ctx, `SELECT `+pushCols+` FROM push_subscriptions WHERE endpoint=?`, p.Endpoint))
	switch {
	case err == nil:
		p.ID, p.CreatedAt = old.ID, old.CreatedAt
		if p.Events == "" {
			p.Events = old.Events
		}
		p.LastOKAt, p.LastError, p.LastErrorAt = old.LastOKAt, old.LastError, old.LastErrorAt
		return s.exec(ctx, `UPDATE push_subscriptions SET p256dh=?, auth=?, device_id=?, label=?, user_agent=?, events=? WHERE id=?`,
			p.P256dh, p.Auth, p.DeviceID, p.Label, p.UserAgent, p.Events, p.ID)
	case errors.Is(err, ErrNotFound):
		if p.Events == "" {
			p.Events = "all"
		}
		p.ID, p.CreatedAt = NewID("psh"), s.now()
		_, err := s.db.ExecContext(ctx, `INSERT INTO push_subscriptions(id,endpoint,p256dh,auth,device_id,label,user_agent,events,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
			p.ID, p.Endpoint, p.P256dh, p.Auth, p.DeviceID, p.Label, p.UserAgent, p.Events, ms(p.CreatedAt))
		return err
	default:
		return err
	}
}

// SetPushEvents changes which messages a subscription gets ("all" | "action").
func (s *Store) SetPushEvents(ctx context.Context, id, events string) error {
	return s.exec(ctx, `UPDATE push_subscriptions SET events=? WHERE id=?`, events, id)
}

func (s *Store) DeletePushSubscription(ctx context.Context, id string) error {
	return s.exec(ctx, `DELETE FROM push_subscriptions WHERE id=?`, id)
}

// DeletePushSubscriptionByEndpoint forgets the subscription of an endpoint (no error when none).
func (s *Store) DeletePushSubscriptionByEndpoint(ctx context.Context, endpoint string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE endpoint=?`, endpoint)
	return err
}

// DeleteDevicePushSubscriptions forgets every subscription of a device (it was revoked); it
// returns how many there were.
func (s *Store) DeleteDevicePushSubscriptions(ctx context.Context, deviceID string) (int64, error) {
	if deviceID == "" {
		return 0, nil
	}
	res, err := s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE device_id=?`, deviceID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// RecordPushResult stores the result of a send: errText "" is a success.
func (s *Store) RecordPushResult(ctx context.Context, id string, at time.Time, errText string) error {
	if errText == "" {
		return s.exec(ctx, `UPDATE push_subscriptions SET last_ok_at=?, last_error='', last_error_at=NULL WHERE id=?`, ms(at), id)
	}
	return s.exec(ctx, `UPDATE push_subscriptions SET last_error=?, last_error_at=? WHERE id=?`, errText, ms(at), id)
}
