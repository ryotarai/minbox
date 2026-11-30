package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/ryotarai/minbox/internal/question"
)

// A request's version: 1 when made, +1 on every change (claimed, released, answered with its message,
// moved, restated, closed), each change told to OnRequestsChange; a claim at a stale version, or of a
// request no longer open, changes nothing and says how the request is.
func TestRequestVersions(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	var told []string
	s.OnRequestsChange(func(rs []Request) {
		for _, r := range rs {
			told = append(told, r.ID)
		}
	})
	rs := []Request{
		{ID: "req_a", Kind: RequestQuestion, Style: question.Single, Title: "A or B?", MessageID: "msg_1", Key: "k1", Choices: []question.Choice{{Label: "A"}, {Label: "B"}}},
		{ID: "req_b", Kind: RequestQuestion, Style: question.Single, Title: "C or D?", MessageID: "msg_1", Key: "k2", Choices: []question.Choice{{Label: "C"}, {Label: "D"}}},
	}
	if err := s.AddRequests(ctx, rs); err != nil {
		t.Fatal(err)
	}
	// The insert is idempotent: a second one makes nothing and tells nothing.
	if err := s.AddRequests(ctx, rs[:1]); err != nil {
		t.Fatal(err)
	}
	if len(told) != 2 {
		t.Fatalf("told: %v", told)
	}
	version := func(id string) (string, int) {
		t.Helper()
		r, err := s.GetRequest(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		return r.Status, r.Version
	}
	if _, v := version("req_a"); v != 1 {
		t.Fatalf("new: %d", v)
	}
	// Moved: +1 (and a move to where it is changes nothing).
	if err := s.SetRequestsTask(ctx, "msg_1", "tsk_x"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetRequestsTask(ctx, "msg_1", "tsk_x"); err != nil {
		t.Fatal(err)
	}
	if _, v := version("req_a"); v != 2 {
		t.Fatalf("moved: %d", v)
	}
	// Restated: +1.
	cur, _ := s.GetRequest(ctx, "req_b")
	cur.Title = "C or D, really?"
	if got, err := s.ReplaceRequestContent(ctx, *cur); err != nil || got == nil || got.Version != 3 || got.Title != "C or D, really?" {
		t.Fatalf("restated: %+v %v", got, err)
	}
	// A claim at a stale version, all or none: nothing changes.
	_, conflict, err := s.ClaimRequests(ctx, []RequestClaim{
		{ID: "req_a", Version: 2, Answer: question.Answer{Key: "k1", Selected: []string{"A"}}},
		{ID: "req_b", Version: 2, Answer: question.Answer{Key: "k2", Selected: []string{"C"}}},
	})
	if err != nil || conflict == nil || conflict.ID != "req_b" || conflict.Status != RequestOpen || conflict.Version != 3 {
		t.Fatalf("stale claim: %+v %v", conflict, err)
	}
	if st, v := version("req_a"); st != RequestOpen || v != 2 {
		t.Fatalf("rolled back: %s %d", st, v)
	}
	// At its version: answered, +1; a second claim conflicts (answered).
	if _, conflict, err := s.ClaimRequests(ctx, []RequestClaim{{ID: "req_a", Version: 2, Answer: question.Answer{Key: "k1", Selected: []string{"A"}}}}); err != nil || conflict != nil {
		t.Fatalf("claim: %+v %v", conflict, err)
	}
	if _, conflict, _ := s.ClaimRequests(ctx, []RequestClaim{{ID: "req_a", Answer: question.Answer{Key: "k1", Selected: []string{"B"}}}}); conflict == nil || conflict.Status != RequestAnswered || conflict.Version != 3 {
		t.Fatalf("second claim: %+v", conflict)
	}
	// Its message never came: released, open again, +1.
	if err := s.ReleaseClaims(ctx, []string{"req_a"}); err != nil {
		t.Fatal(err)
	}
	if st, v := version("req_a"); st != RequestOpen || v != 4 {
		t.Fatalf("released: %s %d", st, v)
	}
	// Claimed, then answered with its message: +1 each, the message recorded; a release then leaves it.
	if _, conflict, err := s.ClaimRequests(ctx, []RequestClaim{{ID: "req_a", Version: 4, Answer: question.Answer{Key: "k1", Selected: []string{"A"}}}}); err != nil || conflict != nil {
		t.Fatalf("claim again: %+v %v", conflict, err)
	}
	got, err := s.AnswerRequestsClaimed(ctx, "msg_1", []question.Answer{{Key: "k1", Selected: []string{"A"}}}, "msg_answer", []string{"req_a"})
	if err != nil || len(got) != 1 || got[0].AnswerMsgID != "msg_answer" || got[0].Version != 6 {
		t.Fatalf("answered: %+v %v", got, err)
	}
	if err := s.ReleaseClaims(ctx, []string{"req_a"}); err != nil {
		t.Fatal(err)
	}
	if st, v := version("req_a"); st != RequestAnswered || v != 6 {
		t.Fatalf("after release: %s %d", st, v)
	}
	// Closed: +1; closing again changes nothing.
	for i := 0; i < 2; i++ {
		if _, err := s.CloseRequests(ctx, []string{"req_b"}, RequestWithdrawn); err != nil {
			t.Fatal(err)
		}
	}
	if st, v := version("req_b"); st != RequestWithdrawn || v != 4 {
		t.Fatalf("withdrawn: %s %d", st, v)
	}
	if n := len(told); n != 2+2+1+1+1+1+1+1 { // made, moved, restated, claimed, released, claimed, answered, closed
		t.Fatalf("told %d times: %v", n, told)
	}
}

// A database of before versions gets the column, every request at version 1.
func TestRequestVersionMigration(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "old.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.AddRequests(ctx, []Request{{ID: "req_old", Kind: RequestAction, Title: "Do it"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`ALTER TABLE requests DROP COLUMN version`); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	r, err := s.GetRequest(ctx, "req_old")
	if err != nil || r.Version != 1 {
		t.Fatalf("migrated: %+v %v", r, err)
	}
}
