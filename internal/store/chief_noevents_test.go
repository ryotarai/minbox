package store

import (
	"context"
	"encoding/json"
	"testing"
)

// minbox no longer pushes events to Chief: a digest or a confirmation's result still on its way when
// minbox is upgraded is never delivered (it stays in the stream), and the digest's settings are gone.
func TestChiefEventsOnTheirWayAreNotDelivered(t *testing.T) {
	ctx := context.Background()
	path := t.TempDir() + "/db"
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	sess, err := s.CreateSession(ctx, "Chief", "/tmp", "c1")
	if err != nil {
		t.Fatal(err)
	}
	stream, err := s.StreamThread(ctx, sess.ID)
	if err != nil {
		t.Fatal(err)
	}
	digest, _ := s.AddMessage(ctx, stream, NewMessage{Author: AuthorUser, Body: "minbox digest: 1 event", Kind: "chief_digest"})
	result, _ := s.AddMessage(ctx, stream, NewMessage{Author: AuthorUser, Body: "minbox: your request was approved", Kind: "chief_result"})
	person, _ := s.AddMessage(ctx, stream, NewMessage{Author: AuthorUser, Body: "hello"})
	if err := s.PutSettings(ctx, map[string]json.RawMessage{"chief_digest": json.RawMessage(`{"enabled":true}`)}); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, id := range []string{digest.ID, result.ID} {
		got, err := s.GetMessage(ctx, id)
		if err != nil || got.DeliveredAt == nil {
			t.Fatalf("%s still on its way: %+v %v", id, got, err)
		}
	}
	if got, _ := s.GetMessage(ctx, person.ID); got.DeliveredAt != nil {
		t.Fatal("the person's message was taken as delivered")
	}
	if set, _ := s.Settings(ctx); set["chief_digest"] != nil {
		t.Fatalf("the digest's settings stay: %s", set["chief_digest"])
	}
}
