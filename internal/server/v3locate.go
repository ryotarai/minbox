package server

import "net/http"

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
