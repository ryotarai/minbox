package store

import (
	"context"
	"testing"
	"time"
)

// Later: set, replace, clear; an item comes back on newer activity on its task or when its time
// passes; one whose task or request is gone is dropped; a deferred needs_you task leaves the
// project's needs_you count.
func TestLater(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	sess, err := s.CreateSession(ctx, "demo", "/tmp", "uuid-1")
	if err != nil {
		t.Fatal(err)
	}
	a, err := s.CreateTask(ctx, sess.ProjectID, sess.ID, TaskFields{Title: ptr("A")})
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.CreateTask(ctx, sess.ProjectID, sess.ID, TaskFields{Title: ptr("B")})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SetLater(ctx, Later{ItemID: a.ID, Kind: "nope", At: time.Now()}); err != ErrInvalidLater {
		t.Fatalf("bad kind: %v", err)
	}
	t0 := time.UnixMilli(1_800_000_000_000)
	until := t0.Add(time.Hour)
	if err := s.SetLater(ctx, Later{ItemID: a.ID, Kind: LaterTask, TaskID: a.ID, At: t0}); err != nil {
		t.Fatal(err)
	}
	if err := s.SetLater(ctx, Later{ItemID: b.ID, Kind: LaterTask, TaskID: b.ID, At: t0, Until: &until}); err != nil {
		t.Fatal(err)
	}
	// A request item whose request does not exist (or is not open) is dropped.
	if err := s.SetLater(ctx, Later{ItemID: "req_gone", Kind: LaterRequest, TaskID: a.ID, At: t0}); err != nil {
		t.Fatal(err)
	}
	none := func(string) time.Time { return time.Time{} }
	got, back, err := s.ActiveLater(ctx, t0.Add(time.Minute), none)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || back != 0 || got[a.ID].Until != nil || got[b.ID].Until == nil || !got[b.ID].Until.Equal(until) || !got[a.ID].At.Equal(t0) {
		t.Fatalf("active: %v back %d", got, back)
	}

	// The project's needs_you count leaves a deferred task out.
	needs := TaskNeedsYou
	if _, err := s.UpdateTask(ctx, a.ID, sess.ID, TaskFields{Status: &needs}); err != nil {
		t.Fatal(err)
	}
	count := func() int {
		ps, err := s.ListProjects(ctx, false)
		if err != nil {
			t.Fatal(err)
		}
		for _, p := range ps {
			if p.ID == sess.ProjectID {
				return p.NeedsYou
			}
		}
		t.Fatal("project not listed")
		return 0
	}
	if n := count(); n != 0 {
		t.Fatalf("needs_you with A in Later: %d", n)
	}

	// Activity before the deferral keeps it; newer activity brings it back.
	act := map[string]time.Time{a.ID: t0.Add(-time.Second)}
	if got, back, _ = s.ActiveLater(ctx, t0.Add(time.Minute), func(id string) time.Time { return act[id] }); len(got) != 2 || back != 0 {
		t.Fatalf("older activity: %v %d", got, back)
	}
	act[a.ID] = t0.Add(time.Second)
	if got, back, _ = s.ActiveLater(ctx, t0.Add(time.Minute), func(id string) time.Time { return act[id] }); len(got) != 1 || back != 1 || got[b.ID].ItemID != b.ID {
		t.Fatalf("newer activity: %v %d", got, back)
	}
	if n := count(); n != 1 {
		t.Fatalf("needs_you once A is back: %d", n)
	}

	// Its time passes: B comes back.
	if got, back, _ = s.ActiveLater(ctx, until, none); len(got) != 0 || back != 1 {
		t.Fatalf("until passed: %v %d", got, back)
	}

	// Clear (Move back).
	if err := s.SetLater(ctx, Later{ItemID: a.ID, Kind: LaterTask, TaskID: a.ID, At: t0}); err != nil {
		t.Fatal(err)
	}
	if ok, err := s.ClearLater(ctx, a.ID); err != nil || !ok {
		t.Fatalf("clear: %v %v", ok, err)
	}
	if ok, _ := s.ClearLater(ctx, a.ID); ok {
		t.Fatal("cleared twice")
	}
	if ls, _ := s.ListLater(ctx); len(ls) != 0 {
		t.Fatalf("left: %v", ls)
	}
}
