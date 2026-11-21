package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

// Message sources: a person's message that minbox posted into an agent's stream on their behalf
// from something outside minbox (a Slack thread from the Slack screen, a Linear issue from My
// issues) remembers where it came from. The message arrives in no task: the agent makes one for it.
// When a task takes the message (create_task, the reply's task, message_ids; any LinkMessages or
// PlaceMessages), the source is carried onto that task: the Slack thread or the Linear issue is
// added to the task's links, and onSourceTask is called (the server announces the task and starts
// the Linear sync). A message that moves to another task takes its link along.
//
// The row also holds the handoff composed when the message was posted (the Slack thread or the
// issue as untrusted context), put in front of the message when it is delivered, exactly like
// thread_handoffs (which keeps the older dedicated threads' handoffs).

const messageSourceSchema = `
CREATE TABLE IF NOT EXISTS message_sources (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  handoff TEXT NOT NULL DEFAULT '',
  delivered_at INTEGER,
  task_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS message_sources_ref ON message_sources(kind, ref);
`

// Kinds of message sources.
const (
	SourceSlackThread = "slack_thread" // ref "channel:thread_ts"
	SourceLinearIssue = "linear_issue" // ref the issue identifier (ENG-123)
)

// MessageSource is where a person's message posted by minbox came from.
type MessageSource struct {
	MessageID string
	Kind      string
	Ref       string
	URL       string
	Label     string // the task link's label
	State     string // the Linear issue's state when it was sent
	Handoff   string
	TaskID    string // the task that took the message ("" while none did)
}

// TaskLinkKind is the kind of the task link the source becomes.
func (m MessageSource) TaskLinkKind() string {
	if m.Kind == SourceLinearIssue {
		return "linear"
	}
	return "slack"
}

// OnSourceTask sets what is called after a task took a message with a source (the source's
// TaskID is the task now). Set it once, before the store is used.
func (s *Store) OnSourceTask(f func(src MessageSource, t Task)) { s.onSourceTask = f }

// InsertMessageSource writes a source in postToStream's step (the message's transaction).
func (s *Store) InsertMessageSource(ctx context.Context, tx *sql.Tx, m MessageSource) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO message_sources(message_id, kind, ref, url, label, state, handoff, created_at) VALUES(?,?,?,?,?,?,?,?)`,
		m.MessageID, m.Kind, m.Ref, m.URL, m.Label, m.State, m.Handoff, ms(s.now()))
	return err
}

// MessageSourceOf is the message's source (ErrNotFound when it has none).
func (s *Store) MessageSourceOf(ctx context.Context, messageID string) (*MessageSource, error) {
	var m MessageSource
	err := s.db.QueryRowContext(ctx, `SELECT message_id, kind, ref, url, label, state, handoff, task_id FROM message_sources WHERE message_id=?`, messageID).
		Scan(&m.MessageID, &m.Kind, &m.Ref, &m.URL, &m.Label, &m.State, &m.Handoff, &m.TaskID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

// SourceHandoffFor is the frozen handoff to put in front of the message while it is undelivered.
func (s *Store) SourceHandoffFor(ctx context.Context, messageID string) (string, bool) {
	var h string
	err := s.db.QueryRowContext(ctx, `SELECT handoff FROM message_sources WHERE message_id=? AND delivered_at IS NULL AND handoff!=''`, messageID).Scan(&h)
	return h, err == nil
}

// SourceHandoffDelivered reports whether the message's handoff reached the agent (tests).
func (s *Store) SourceHandoffDelivered(ctx context.Context, messageID string) bool {
	var d sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT delivered_at FROM message_sources WHERE message_id=?`, messageID).Scan(&d)
	return err == nil && d.Valid
}

func (s *Store) markSourceDelivered(ctx context.Context, messageID string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE message_sources SET delivered_at=COALESCE(delivered_at, ?) WHERE message_id=?`, ms(s.now()), messageID)
	return err
}

// SetSourceState records the Linear issue's state on the source and on the link of the task that
// took it (the issue was moved to a started state).
func (s *Store) SetSourceState(ctx context.Context, messageID, state string) error {
	src, err := s.MessageSourceOf(ctx, messageID)
	if err != nil {
		return err
	}
	if err := s.exec(ctx, `UPDATE message_sources SET state=? WHERE message_id=?`, state, messageID); err != nil {
		return err
	}
	if src.TaskID == "" {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	links, err := txTaskLinks(ctx, tx, src.TaskID)
	if err != nil {
		return err
	}
	for i := range links {
		if links[i].URL == src.URL && links[i].Kind == src.TaskLinkKind() {
			links[i].State = state
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE tasks SET links=? WHERE id=?`, jsonText(links), src.TaskID); err != nil {
		return err
	}
	return tx.Commit()
}

func txTaskLinks(ctx context.Context, tx *sql.Tx, taskID string) ([]TaskLink, error) {
	var raw string
	if err := tx.QueryRowContext(ctx, `SELECT links FROM tasks WHERE id=?`, taskID).Scan(&raw); err != nil {
		return nil, err
	}
	links := []TaskLink{}
	if json.Unmarshal([]byte(raw), &links) != nil || links == nil {
		links = []TaskLink{}
	}
	return links, nil
}

// carrySource puts the message's source on the task that took it: the link is added (moved from the
// task that had it before). It reports the source when it changed task.
func (s *Store) carrySource(ctx context.Context, taskID, messageID string) (*MessageSource, error) {
	src, err := s.MessageSourceOf(ctx, messageID)
	if errors.Is(err, ErrNotFound) {
		return nil, nil
	}
	if err != nil || src.TaskID == taskID {
		return nil, err
	}
	link := TaskLink{Kind: src.TaskLinkKind(), Label: src.Label, URL: src.URL, State: src.State}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if src.TaskID != "" && src.URL != "" {
		// The message moved: the link goes with it, unless another message of the old task has it.
		var others int
		_ = tx.QueryRowContext(ctx, `SELECT count(*) FROM message_sources ms JOIN message_tasks mt ON mt.message_id=ms.message_id
		  WHERE ms.url=? AND mt.task_id=? AND ms.message_id!=?`, src.URL, src.TaskID, messageID).Scan(&others)
		if others == 0 {
			if old, err := txTaskLinks(ctx, tx, src.TaskID); err == nil {
				kept := []TaskLink{}
				for _, l := range old {
					if !(l.URL == src.URL && l.Kind == link.Kind) {
						kept = append(kept, l)
					}
				}
				if _, err := tx.ExecContext(ctx, `UPDATE tasks SET links=? WHERE id=?`, jsonText(kept), src.TaskID); err != nil {
					return nil, err
				}
			}
		}
	}
	if src.URL != "" {
		links, err := txTaskLinks(ctx, tx, taskID)
		if err != nil {
			return nil, err
		}
		has := false
		for _, l := range links {
			has = has || l.URL == src.URL
		}
		if !has {
			links = append(links, link)
			if _, err := tx.ExecContext(ctx, `UPDATE tasks SET links=? WHERE id=?`, jsonText(links), taskID); err != nil {
				return nil, err
			}
			what := "Slack thread"
			if src.Kind == SourceLinearIssue {
				what = "Linear issue"
			}
			if err := addEvent(ctx, tx, taskID, s.now(), "link", strings.TrimSpace(what+" "+src.Label), "", messageID); err != nil {
				return nil, err
			}
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE message_sources SET task_id=? WHERE message_id=?`, taskID, messageID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	src.TaskID = taskID
	return src, nil
}

// SourceLinks lists, by source ref (newest first), where the messages of a kind went: the agent's
// stream, and the task that took the message when one did (its title and status; else the source's
// label and "sent"). Messages of archived agents are left out.
func (s *Store) SourceLinks(ctx context.Context, kind string) (map[string][]LinkedThread, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT src.ref, th.id, th.session_id, COALESCE(t.title, src.label), COALESCE(t.status, 'sent'), COALESCE(ss.project_id,''),
	  COALESCE(t.updated_at, src.created_at), COALESCE(t.id, '')
	  FROM message_sources src JOIN messages m ON m.id=src.message_id JOIN threads th ON th.id=m.thread_id JOIN sessions ss ON ss.id=th.session_id
	  LEFT JOIN tasks t ON t.id=src.task_id
	  WHERE src.kind=? AND src.ref!='' AND ss.archived_at IS NULL ORDER BY src.created_at DESC`, kind)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]LinkedThread{}
	for rows.Next() {
		var ref string
		var lt LinkedThread
		var upd int64
		if err := rows.Scan(&ref, &lt.ThreadID, &lt.SessionID, &lt.Subject, &lt.Status, &lt.ProjectID, &upd, &lt.TaskID); err != nil {
			return nil, err
		}
		lt.UpdatedAt = fromMs(upd)
		if kind == SourceLinearIssue {
			ref = strings.ToUpper(ref)
		}
		out[ref] = append(out[ref], lt)
	}
	return out, rows.Err()
}
