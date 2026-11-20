package store

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"
)

func TestPushSubscriptionsCRUD(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	a := &PushSubscription{Endpoint: "https://push.example/a", P256dh: "pk", Auth: "au", DeviceID: "dev1", Label: "iPhone"}
	if err := s.SavePushSubscription(ctx, a); err != nil || a.ID == "" || a.Events != "all" {
		t.Fatalf("save: %+v %v", a, err)
	}
	b := &PushSubscription{Endpoint: "https://push.example/b", P256dh: "pk", Auth: "au", DeviceID: "dev2", Events: "action"}
	if err := s.SavePushSubscription(ctx, b); err != nil {
		t.Fatal(err)
	}
	if err := s.SetPushEvents(ctx, a.ID, "action"); err != nil {
		t.Fatal(err)
	}
	if err := s.RecordPushResult(ctx, a.ID, time.Now(), "push service answered 500"); err != nil {
		t.Fatal(err)
	}
	// Subscribing again with the same endpoint updates the row: same id, events kept, new keys.
	again := &PushSubscription{Endpoint: "https://push.example/a", P256dh: "pk2", Auth: "au2", DeviceID: "dev1", Label: "iPhone 2"}
	if err := s.SavePushSubscription(ctx, again); err != nil || again.ID != a.ID || again.Events != "action" {
		t.Fatalf("resave: %+v %v", again, err)
	}
	got, err := s.GetPushSubscription(ctx, a.ID)
	if err != nil || got.P256dh != "pk2" || got.Label != "iPhone 2" || got.LastError == "" || got.LastErrorAt == nil {
		t.Fatalf("get: %+v %v", got, err)
	}
	if err := s.RecordPushResult(ctx, a.ID, time.Now(), ""); err != nil {
		t.Fatal(err)
	}
	// Reopening the database (the migration runs again) keeps the rows.
	s.Close()
	if s, err = Open(path); err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	list, err := s.ListPushSubscriptions(ctx)
	if err != nil || len(list) != 2 || list[0].ID != a.ID || list[0].LastError != "" || list[0].LastOKAt == nil {
		t.Fatalf("list: %+v %v", list, err)
	}
	if n, err := s.DeleteDevicePushSubscriptions(ctx, "dev2"); err != nil || n != 1 {
		t.Fatalf("device delete: %d %v", n, err)
	}
	if err := s.DeletePushSubscriptionByEndpoint(ctx, "https://push.example/a"); err != nil {
		t.Fatal(err)
	}
	if err := s.DeletePushSubscription(ctx, a.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete gone: %v", err)
	}
	if list, _ := s.ListPushSubscriptions(ctx); len(list) != 0 {
		t.Fatalf("left: %+v", list)
	}
}
