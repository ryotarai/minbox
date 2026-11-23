package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// Passkeys (WebAuthn credentials) a paired browser registered, so that a
// browser not paired yet can sign in with one (internal/server/passkeys.go).
// A passkey is bound to its RP ID: the host name it was registered on.
// The public key is a COSE_Key; nothing secret is kept here.

const passkeySchema = `
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  credential_id BLOB NOT NULL UNIQUE,
  public_key BLOB NOT NULL,
  alg INTEGER NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  user_handle BLOB NOT NULL,
  backup_eligible INTEGER NOT NULL DEFAULT 0,
  created_by_device TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
`

// Passkey is one registered WebAuthn credential.
type Passkey struct {
	ID           string
	CredentialID []byte
	PublicKey    []byte // COSE_Key
	Alg          int64
	SignCount    uint32
	Name         string
	RPID         string
	UserHandle   []byte
	// BackupEligible: a synced passkey (iCloud Keychain, Google Password Manager…).
	BackupEligible  bool
	CreatedByDevice string
	CreatedAt       time.Time
	LastUsedAt      *time.Time
}

const passkeyCols = `id, credential_id, public_key, alg, sign_count, name, rp_id, user_handle, backup_eligible, created_by_device, created_at, last_used_at`

func scanPasskey(row interface{ Scan(...any) error }) (*Passkey, error) {
	var p Passkey
	var count int64
	var be int
	var created int64
	var used sql.NullInt64
	if err := row.Scan(&p.ID, &p.CredentialID, &p.PublicKey, &p.Alg, &count, &p.Name, &p.RPID, &p.UserHandle, &be, &p.CreatedByDevice, &created, &used); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	p.SignCount = uint32(count)
	p.BackupEligible = be != 0
	p.CreatedAt = fromMs(created)
	p.LastUsedAt = fromNullMs(used)
	return &p, nil
}

// ErrPasskeyExists: that credential is registered already.
var ErrPasskeyExists = errors.New("this passkey is registered already")

// CreatePasskey keeps a new passkey; p.ID and p.CreatedAt are filled in.
func (s *Store) CreatePasskey(ctx context.Context, p *Passkey) error {
	p.ID = NewID("pk")
	p.CreatedAt = s.now()
	be := 0
	if p.BackupEligible {
		be = 1
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO passkeys (`+passkeyCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)`,
		p.ID, p.CredentialID, p.PublicKey, p.Alg, int64(p.SignCount), p.Name, p.RPID, p.UserHandle, be, p.CreatedByDevice, p.CreatedAt.UnixMilli())
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		return ErrPasskeyExists
	}
	return err
}

// ListPasskeys lists the passkeys, oldest first.
func (s *Store) ListPasskeys(ctx context.Context) ([]Passkey, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+passkeyCols+` FROM passkeys ORDER BY created_at, rowid`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Passkey{}
	for rows.Next() {
		p, err := scanPasskey(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *p)
	}
	return out, rows.Err()
}

// PasskeyByCredentialID finds a passkey by its WebAuthn credential id.
func (s *Store) PasskeyByCredentialID(ctx context.Context, credID []byte) (*Passkey, error) {
	return scanPasskey(s.db.QueryRowContext(ctx, `SELECT `+passkeyCols+` FROM passkeys WHERE credential_id=?`, credID))
}

// UsePasskey records a sign-in: the new counter, when. It refuses (ErrNotFound)
// when the stored counter is no longer the one the sign-in was checked against,
// so two sign-ins racing with the same counter cannot both pass.
func (s *Store) UsePasskey(ctx context.Context, id string, was, count uint32) error {
	res, err := s.db.ExecContext(ctx, `UPDATE passkeys SET sign_count=?, last_used_at=? WHERE id=? AND sign_count=?`, int64(count), s.now().UnixMilli(), id, int64(was))
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// RenamePasskey names a passkey.
func (s *Store) RenamePasskey(ctx context.Context, id, name string) error {
	res, err := s.db.ExecContext(ctx, `UPDATE passkeys SET name=? WHERE id=?`, name, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// DeletePasskeysByDevice forgets the passkeys a device registered; it answers how many.
func (s *Store) DeletePasskeysByDevice(ctx context.Context, deviceID string) (int64, error) {
	res, err := s.db.ExecContext(ctx, `DELETE FROM passkeys WHERE created_by_device=?`, deviceID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// DeletePasskey forgets a passkey; it answers the one deleted.
func (s *Store) DeletePasskey(ctx context.Context, id string) (*Passkey, error) {
	p, err := scanPasskey(s.db.QueryRowContext(ctx, `SELECT `+passkeyCols+` FROM passkeys WHERE id=?`, id))
	if err != nil {
		return nil, err
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM passkeys WHERE id=?`, id); err != nil {
		return nil, err
	}
	return p, nil
}
