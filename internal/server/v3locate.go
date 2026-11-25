package server

import (
	"errors"
	"net/http"
	"regexp"
	"strings"

	"github.com/ryotarai/minbox/internal/store"
)

// Where an id the web app shows as a link leads (a message, a request named in a message's text, as
// Chief writes "sent … as message msg_…"). They answer only ids (and a request's status), nothing of
// what the message or request says; like every /api/v3 route they need a paired browser.

// GET /api/v3/messages/{id}/locate: {message_id, session_id}, 404 for an unknown message.
func (s *Server) v3LocateMessage(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	sid, _, err := s.store.MessageSession(r.Context(), id)
	if err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"message_id": id, "session_id": sid})
}

// GET /api/v3/requests/{id}/locate: {request_id, task_id, session_id, message_id, status}, 404 for an
// unknown request.
func (s *Server) v3LocateRequest(w http.ResponseWriter, r *http.Request) {
	rq, err := s.store.GetRequest(r.Context(), r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"request_id": rq.ID, "task_id": rq.TaskID, "session_id": rq.SessionID, "message_id": rq.MessageID, "status": rq.Status})
}

// refLabelID is an id the web app shows as a word: a task, a request or an agent.
var refLabelID = regexp.MustCompile(`^(tsk|req|ses)_[0-9a-f]{20}$`)

// refLabelsMax bounds one GET /api/v3/refs/labels.
const refLabelsMax = 100

// GET /api/v3/refs/labels?ids=tsk_…,req_…,ses_…: {labels: {id: word}}, the word the web app shows for an
// id linked in a message's text: a task's or a request's title, an agent's name. Unknown ids and
// anything else are left out (the app keeps its fallback word). The words are what agents wrote: the
// app sets them as text only.
func (s *Server) v3RefLabels(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	labels := map[string]string{}
	var reqs []string
	seen := map[string]bool{}
	for _, id := range strings.Split(r.URL.Query().Get("ids"), ",") {
		if len(seen) >= refLabelsMax {
			break
		}
		if !refLabelID.MatchString(id) || seen[id] {
			continue
		}
		seen[id] = true
		switch id[:3] {
		case "tsk":
			if t, err := s.store.GetTask(ctx, id); err == nil {
				labels[id] = t.Title
			} else if !errors.Is(err, store.ErrNotFound) {
				storeError(w, err)
				return
			}
		case "ses":
			if se, err := s.store.GetSession(ctx, id); err == nil {
				labels[id] = se.Name
			} else if !errors.Is(err, store.ErrNotFound) {
				storeError(w, err)
				return
			}
		case "req":
			reqs = append(reqs, id)
		}
	}
	if len(reqs) > 0 {
		rs, err := s.store.ListRequests(ctx, store.RequestQuery{IDs: reqs})
		if err != nil {
			storeError(w, err)
			return
		}
		for _, rq := range rs {
			labels[rq.ID] = rq.Title
		}
	}
	for id, l := range labels {
		if l == "" {
			delete(labels, id)
		}
	}
	writeJSON(w, 200, map[string]any{"labels": labels})
}
