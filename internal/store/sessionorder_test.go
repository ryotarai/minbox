package store

import (
	"context"
	"sort"
	"testing"
)

// The sidebar's order: unplaced before the first reorder; a reorder places every session; a new agent
// goes to the top; an older list keeps the new agent where it is; unknown ids change nothing.
func TestSessionOrder(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	var ids []string
	for _, n := range []string{"a", "b", "c"} {
		sess, err := s.CreateSession(ctx, n, "/tmp/"+n, "uuid-"+n)
		if err != nil {
			t.Fatal(err)
		}
		if sess.SidebarPos != nil {
			t.Fatalf("%s placed before any reorder: %d", n, *sess.SidebarPos)
		}
		ids = append(ids, sess.ID)
	}
	a, b, c := ids[0], ids[1], ids[2]
	order := func() []string {
		t.Helper()
		list, err := s.ListSessions(ctx)
		if err != nil {
			t.Fatal(err)
		}
		for _, x := range list {
			if x.SidebarPos == nil {
				t.Fatalf("%s unplaced after a reorder", x.Name)
			}
		}
		sort.Slice(list, func(i, j int) bool { return *list[i].SidebarPos < *list[j].SidebarPos })
		out := []string{}
		for _, x := range list {
			out = append(out, x.ID)
		}
		return out
	}
	eq := func(got []string, want ...string) {
		t.Helper()
		if len(got) != len(want) {
			t.Fatalf("order %v, want %v", got, want)
		}
		for i := range got {
			if got[i] != want[i] {
				t.Fatalf("order %v, want %v", got, want)
			}
		}
	}
	// The person's order: c, a, b.
	if err := s.SetSessionOrder(ctx, []string{c, a, b}); err != nil {
		t.Fatal(err)
	}
	eq(order(), c, a, b)
	// A new agent goes above every placed one.
	d, err := s.CreateSession(ctx, "d", "/tmp/d", "uuid-d")
	if err != nil {
		t.Fatal(err)
	}
	cs, err := s.GetSession(ctx, c)
	if err != nil {
		t.Fatal(err)
	}
	if d.SidebarPos == nil || *d.SidebarPos >= *cs.SidebarPos {
		t.Fatalf("new agent not at the top: %v", d.SidebarPos)
	}
	eq(order(), d.ID, c, a, b)
	// A list from before d existed (b moved to the top): d keeps the top.
	if err := s.SetSessionOrder(ctx, []string{b, c, a}); err != nil {
		t.Fatal(err)
	}
	eq(order(), d.ID, b, c, a)
	// A partial list trades only those two's places.
	if err := s.SetSessionOrder(ctx, []string{a, b}); err != nil {
		t.Fatal(err)
	}
	eq(order(), d.ID, a, c, b)
	// An unknown id: refused, nothing changes.
	if err := s.SetSessionOrder(ctx, []string{b, "ses_nope"}); err != ErrUnknownSession {
		t.Fatalf("unknown: %v", err)
	}
	eq(order(), d.ID, a, c, b)
}
