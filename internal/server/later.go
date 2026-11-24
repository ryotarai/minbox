package server

import (
	"context"
	"net/http"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// The Inbox's Later column (store/later.go): the person defers a task card or a request card, from a
// paired browser only; agents neither see nor set it. An item comes back when something new happens on
// its task (a message, a new request, a status change), when its time to come back passes, or on Move back.

// laterMax: how far ahead "Later until" may go.
const laterMax = 366 * 24 * time.Hour

// inboxLater applies the come-back rules to the deferred items and returns the ones still in Later. A
// task's activity is its newest message or status change (from the board) or its newest open request.
// Items that came back are announced, so every browser (and the projects' badges) reloads.
func (s *Server) inboxLater(ctx context.Context, tasks []BoardTask, reqs []V3Request) (map[string]store.Later, error) {
	activity := map[string]time.Time{}
	for _, t := range tasks {
		activity[t.ID] = t.activity
	}
	for _, r := range reqs {
		if r.CreatedAt.After(activity[r.TaskID]) {
			activity[r.TaskID] = r.CreatedAt
		}
	}
	later, back, err := s.store.ActiveLater(ctx, time.Now(), func(id string) time.Time { return activity[id] })
	if err != nil {
		return nil, err
	}
	if back > 0 {
		s.publishTasks()
	}
	return later, nil
}

// POST /api/v3/later {kind: "task" | "request", id, until?}: the person defers a card to Later
// (until: when it comes back by itself, besides on new activity).
func (s *Server) v3SetLater(w http.ResponseWriter, r *http.Request) {
	// Chief may too (its tools call in-process, marked via Chief): Later hides nothing for good.
	if trustOf(r).device == nil && store.ViaOf(r.Context()) != store.ViaChief {
		httpError(w, http.StatusForbidden, "only the person, from a paired browser, can move a card to Later")
		return
	}
	var body struct {
		Kind  string     `json:"kind"`
		ID    string     `json:"id"`
		Until *time.Time `json:"until"`
	}
	if !decode(w, r, &body) {
		return
	}
	ctx := r.Context()
	now := time.Now()
	if body.Until != nil && (!body.Until.After(now) || body.Until.After(now.Add(laterMax))) {
		httpError(w, 400, "until must be in the future (within a year)")
		return
	}
	l := store.Later{ItemID: body.ID, Kind: body.Kind, At: now, Until: body.Until}
	switch body.Kind {
	case store.LaterTask:
		t, err := s.store.GetTask(ctx, body.ID)
		if err != nil {
			storeError(w, err)
			return
		}
		l.TaskID = t.ID
	case store.LaterRequest:
		rs, err := s.store.ListRequests(ctx, store.RequestQuery{IDs: []string{body.ID}})
		if err != nil {
			storeError(w, err)
			return
		}
		if len(rs) == 0 {
			httpError(w, 404, "not found")
			return
		}
		if rs[0].Status != store.RequestOpen {
			httpError(w, 409, "the request is no longer open")
			return
		}
		l.TaskID = rs[0].TaskID
	default:
		httpError(w, 400, store.ErrInvalidLater.Error())
		return
	}
	if err := s.store.SetLater(ctx, l); err != nil {
		storeError(w, err)
		return
	}
	s.publishTasks()
	writeJSON(w, 200, l)
}

// DELETE /api/v3/later/{id}: Move back: the card returns to its column now.
func (s *Server) v3ClearLater(w http.ResponseWriter, r *http.Request) {
	if trustOf(r).device == nil && store.ViaOf(r.Context()) != store.ViaChief {
		httpError(w, http.StatusForbidden, "only the person, from a paired browser, can move a card back")
		return
	}
	ok, err := s.store.ClearLater(r.Context(), r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	if ok {
		s.publishTasks()
	}
	writeJSON(w, 200, map[string]bool{"cleared": ok})
}
