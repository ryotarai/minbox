package store

import (
	"context"
	"errors"
	"slices"
	"testing"
)

func TestCustomAgentCRUD(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	secret := "fake-" + "secret-value"
	a, err := s.CreateCustomAgent(ctx, "Opus big", "claude", map[string]string{"API_KEY": secret}, []string{"--model", "opus with space"}, "/opt/homebrew/bin/claude")
	if err != nil {
		t.Fatal(err)
	}
	if a.ID == "" || a.Name != "Opus big" || a.Agent != "claude" || a.Env["API_KEY"] != secret || !slices.Equal(a.EnvKeys, []string{"API_KEY"}) || !slices.Equal(a.Args, []string{"--model", "opus with space"}) || a.Executable != "/opt/homebrew/bin/claude" {
		t.Fatalf("created %+v", a)
	}
	b, err := s.CreateCustomAgent(ctx, "another", "pi", nil, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	if b.Args == nil || len(b.Env) != 0 || b.Executable != "" {
		t.Fatalf("empty: %+v", b)
	}
	list, err := s.ListCustomAgents(ctx)
	if err != nil || len(list) != 2 || list[0].ID != b.ID || list[1].ID != a.ID {
		t.Fatalf("list (by name) = %v %v", list, err)
	}
	up, err := s.UpdateCustomAgent(ctx, a.ID, "Opus", "claude", map[string]string{"OTHER": "1"}, []string{"--verbose"}, "claude-beta")
	if err != nil || up.Executable != "claude-beta" || up.Name != "Opus" || up.Env["API_KEY"] != "" || up.Env["OTHER"] != "1" || !slices.Equal(up.Args, []string{"--verbose"}) || !up.UpdatedAt.After(a.UpdatedAt) {
		t.Fatalf("update = %+v %v", up, err)
	}
	if _, err := s.UpdateCustomAgent(ctx, "cag_none", "x", "claude", nil, nil, ""); !errors.Is(err, ErrNotFound) {
		t.Fatalf("update unknown: %v", err)
	}

	// A session started from it reads its current definition.
	sess, err := s.CreateSession(ctx, "s", "/tmp", "c1")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SetSessionCustomAgent(ctx, sess.ID, a.ID); err != nil {
		t.Fatal(err)
	}
	got, _ := s.GetSession(ctx, sess.ID)
	if got.CustomAgentID != a.ID {
		t.Fatalf("custom agent = %q", got.CustomAgentID)
	}
	ca, err := s.SessionCustomAgent(ctx, got)
	if err != nil || ca == nil || ca.Deleted || ca.Env["OTHER"] != "1" {
		t.Fatalf("session's custom agent = %+v %v", ca, err)
	}
	if n, _ := s.CountCustomAgentSessions(ctx, a.ID); n != 1 {
		t.Fatalf("count = %d", n)
	}

	// Deleting it leaves the session a frozen copy.
	n, err := s.DeleteCustomAgent(ctx, a.ID)
	if err != nil || n != 1 {
		t.Fatalf("delete: %d %v", n, err)
	}
	if _, err := s.GetCustomAgent(ctx, a.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("still there: %v", err)
	}
	got, _ = s.GetSession(ctx, sess.ID)
	if got.CustomAgentID != "" {
		t.Fatalf("link kept: %q", got.CustomAgentID)
	}
	ca, err = s.SessionCustomAgent(ctx, got)
	if err != nil || ca == nil || !ca.Deleted || ca.Name != "Opus" || ca.Agent != "claude" || ca.Env["OTHER"] != "1" || !slices.Equal(ca.Args, []string{"--verbose"}) || ca.Executable != "claude-beta" {
		t.Fatalf("frozen = %+v %v", ca, err)
	}
	if _, err := s.DeleteCustomAgent(ctx, a.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete again: %v", err)
	}
	// A session without one has none.
	plain, _ := s.CreateSession(ctx, "p", "/tmp", "c2")
	if ca, err := s.SessionCustomAgent(ctx, plain); ca != nil || err != nil {
		t.Fatalf("plain: %+v %v", ca, err)
	}
}

// A custom_agents table from before executables gets the column (empty: the configured command).
func TestCustomAgentExecutableMigration(t *testing.T) {
	path := t.TempDir() + "/db"
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`ALTER TABLE custom_agents DROP COLUMN executable`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO custom_agents(id,name,agent,env,args,created_at,updated_at) VALUES('cag_old','Old','claude','','[]',1,1)`); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	a, err := s.GetCustomAgent(context.Background(), "cag_old")
	if err != nil || a.Executable != "" || a.Name != "Old" {
		t.Fatalf("after migration: %+v %v", a, err)
	}
}
