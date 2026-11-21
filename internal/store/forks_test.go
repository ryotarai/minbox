package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

func TestForkTableIsAdditiveAndSurvivesParentDeletion(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "f.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	a, _ := s.CreateSession(ctx, "a", "/tmp", "u1")
	b, _ := s.CreateSession(ctx, "b", "/tmp", "u2")
	parent, pm, err := s.CreateThread(ctx, a.ID, "Parent", NewMessage{Author: AuthorAgent, Body: "hello"})
	if err != nil {
		t.Fatal(err)
	}
	child, cm, err := s.CreateThreadWith(ctx, b.ID, "Child", NewMessage{Author: AuthorUser, Body: "go", Words: "go"}, func(tx *sql.Tx, th *Thread, m *Message) error {
		return s.InsertFork(ctx, tx, ThreadFork{ChildThreadID: th.ID, ParentThreadID: parent.ID, FromMessageID: pm.ID, FromSeq: 1, ParentSubject: "Parent",
			ParentProject: "proj", ParentSession: "a", Handoff: "HANDOFF", HandoffMessageID: m.ID})
	})
	if err != nil {
		t.Fatal(err)
	}
	if h, ok := s.ForkHandoffFor(ctx, cm.ID); !ok || h != "HANDOFF" {
		t.Fatalf("handoff = %q %v", h, ok)
	}
	if _, err := s.MarkDelivered(ctx, b.ID, cm.ID); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.ForkHandoffFor(ctx, cm.ID); ok {
		t.Fatal("handoff still due after delivery")
	}
	got, _ := s.GetThread(ctx, child.ID)
	if got.ForkedFrom == nil || got.ForkedFrom.ThreadID != parent.ID || got.ForkedFrom.Gone || got.ForkedFrom.MessageGone {
		t.Fatalf("forked_from = %+v", got.ForkedFrom)
	}
	// Reopening the database (the migration runs again) keeps the rows.
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if f, _ := s.ForkedFromOf(ctx, child.ID); f == nil {
		t.Fatal("fork lost on reopen")
	}
	// Cancelling nothing, deleting the parent's session: the child keeps its snapshot.
	if err := s.DeleteSession(ctx, a.ID); err != nil {
		t.Fatal(err)
	}
	f, _ := s.ForkedFromOf(ctx, child.ID)
	if f == nil || !f.Gone || f.ThreadID != "" || f.Subject != "Parent" || f.ProjectName != "proj" || f.Seq != 1 {
		t.Fatalf("after delete: %+v", f)
	}
	// Deleting the child removes the link.
	if err := s.DeleteSession(ctx, b.ID); err != nil {
		t.Fatal(err)
	}
	var n int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM thread_forks`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d links left", n)
	}
}

// The fork table of before (one thread per fork: a unique child_thread_id) is rebuilt once, its
// rows kept; then many forks can go into one agent's stream, each with its task.
func TestForkTableOfBeforeIsMigrated(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "f.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	a, _ := s.CreateSession(ctx, "a", "/tmp", "u1")
	parent, pm, _ := s.CreateThread(ctx, a.ID, "Parent", NewMessage{Author: AuthorAgent, Body: "hello"})
	child, cm, _ := s.CreateThread(ctx, a.ID, "Child", NewMessage{Author: AuthorUser, Body: "go", Words: "go"})
	for _, q := range []string{
		`DROP TABLE thread_forks`,
		`CREATE TABLE thread_forks (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'fork',
  child_thread_id TEXT NOT NULL UNIQUE REFERENCES threads(id) ON DELETE CASCADE,
  parent_thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL,
  from_message_id TEXT NOT NULL DEFAULT '',
  from_seq INTEGER NOT NULL DEFAULT 0,
  from_excerpt TEXT NOT NULL DEFAULT '',
  parent_subject TEXT NOT NULL DEFAULT '',
  parent_project_name TEXT NOT NULL DEFAULT '',
  parent_session_name TEXT NOT NULL DEFAULT '',
  same_session INTEGER NOT NULL DEFAULT 0,
  carry_before INTEGER NOT NULL DEFAULT 0,
  handoff TEXT NOT NULL DEFAULT '',
  handoff_message_id TEXT NOT NULL DEFAULT '',
  handoff_delivered_at INTEGER,
  notice_state TEXT NOT NULL DEFAULT 'pending',
  notice_message_id TEXT NOT NULL DEFAULT '',
  notice_delivered_at INTEGER,
  created_at INTEGER NOT NULL
)`,
		`CREATE INDEX IF NOT EXISTS thread_forks_parent ON thread_forks(parent_thread_id, from_message_id)`,
	} {
		if _, err := s.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.db.Exec(`INSERT INTO thread_forks(id, child_thread_id, parent_thread_id, from_message_id, from_seq, handoff, handoff_message_id, created_at) VALUES('frk_old',?,?,?,1,'OLD',?,1)`,
		child.ID, parent.ID, pm.ID, cm.ID); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if h, ok := s.ForkHandoffFor(ctx, cm.ID); !ok || h != "OLD" {
		t.Fatalf("the old fork's handoff = %q %v", h, ok)
	}
	if got, _ := s.GetThread(ctx, child.ID); got.ForkedFrom == nil || got.ForkedFrom.ThreadID != parent.ID {
		t.Fatalf("forked_from = %+v", got.ForkedFrom)
	}
	// Two forks into one stream: both stored, the stream is no fork itself.
	stream, _ := s.StreamThread(ctx, a.ID)
	for i := 0; i < 2; i++ {
		if _, err := s.AddMessageWith(ctx, stream, NewMessage{Author: AuthorUser, Body: "go", Words: "go"}, func(tx *sql.Tx, m *Message) error {
			return s.InsertFork(ctx, tx, ThreadFork{ChildThreadID: stream, ParentThreadID: parent.ID, FromMessageID: pm.ID, FromSeq: 1, Handoff: "H", HandoffMessageID: m.ID, TaskID: "tsk_x", ChildSubject: "Sub"})
		}); err != nil {
			t.Fatalf("fork %d into the stream: %v", i, err)
		}
	}
	if forks, _ := s.ForksOf(ctx, parent.ID); len(forks) != 3 || forks[2].ThreadID != stream || forks[2].TaskID != "tsk_x" || forks[2].Subject != "Sub" {
		t.Fatalf("forks = %+v", forks)
	}
	if got, _ := s.GetThread(ctx, stream); got.ForkedFrom != nil {
		t.Fatalf("the stream reads as a fork: %+v", got.ForkedFrom)
	}
	var def string
	_ = s.db.QueryRow(`SELECT sql FROM sqlite_master WHERE name='thread_forks'`).Scan(&def)
	if strings.Contains(def, "UNIQUE") {
		t.Fatalf("still unique: %s", def)
	}
}
