package server

import (
	"errors"
	"net/http"

	"github.com/ryotarai/minbox/internal/store"
)

// maxAgentOrder bounds PUT /api/v3/agents/order's list.
const maxAgentOrder = 2000

// v3PutAgentOrder: PUT /api/v3/agents/order {ids}: the person's order of the sidebar's Agent view (a
// drag, or Move up / Move down), saved on the server so every device (desktop, phone, the iOS app)
// shows the same one. ids is the list as the person now sees it, top first; sessions left out keep
// their places (store.SetSessionOrder). SSE `sessions` tells the other clients.
func (s *Server) v3PutAgentOrder(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs []string `json:"ids"`
	}
	if !decode(w, r, &req) {
		return
	}
	if len(req.IDs) == 0 {
		httpError(w, 400, "ids is required")
		return
	}
	if len(req.IDs) > maxAgentOrder {
		httpError(w, 400, "too many ids")
		return
	}
	seen := make(map[string]bool, len(req.IDs))
	for _, id := range req.IDs {
		if id == "" {
			httpError(w, 400, "ids: empty id")
			return
		}
		if seen[id] {
			httpError(w, 400, "ids: "+id+" is listed twice")
			return
		}
		seen[id] = true
	}
	if err := s.store.SetSessionOrder(r.Context(), req.IDs); err != nil {
		if errors.Is(err, store.ErrUnknownSession) {
			httpError(w, 400, "ids: unknown agent")
			return
		}
		storeError(w, err)
		return
	}
	s.hub.publish(Event{Type: "sessions"})
	writeJSON(w, 200, map[string]bool{"ok": true})
}
