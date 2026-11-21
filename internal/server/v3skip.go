package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/ryotarai/minbox/internal/question"
	"github.com/ryotarai/minbox/internal/store"
)

// Skip is the one way the person declines a question: an answer {key, skipped: true}, sent as a reply
// (POST /api/v3/sessions/{id}/messages with answers_for). The question closes at once (its card reads
// Skipped, its task's "? n" and a goal run's wait drop it) and the agent is told it was skipped, so it
// goes on with its own judgment and does not ask it again (question.Compose). minbox once also had
// Ignore (closed, the agent not told); it is Skip now, and the questions it closed read as skipped
// (store.ClosedSkipped).

// POST /api/v3/messages/{id}/ignore {key?, keys?}: kept for older clients; it skips the questions
// (keys; none: every question of the agent message) that are still open, as one reply to the agent.
// Questions already answered or closed are left as they are (200 with sent false when none is left).
func (s *Server) v3IgnoreAsSkip(w http.ResponseWriter, r *http.Request) {
	keys, ok := questionKeys(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	id := r.PathValue("id")
	m, err := s.store.GetMessage(ctx, id)
	if err != nil {
		storeError(w, err)
		return
	}
	if m.Author != store.AuthorAgent || len(m.Questions) == 0 {
		httpError(w, 400, store.ErrNoQuestions.Error())
		return
	}
	th, err := s.store.GetThread(ctx, m.ThreadID)
	if err != nil {
		storeError(w, err)
		return
	}
	for i := range th.Messages {
		if th.Messages[i].ID == id {
			m = &th.Messages[i]
		}
	}
	has := map[string]bool{}
	for _, q := range m.Questions {
		has[q.Key] = true
	}
	if len(keys) == 0 {
		for _, q := range m.Questions {
			keys = append(keys, q.Key)
		}
	}
	var answers []question.Answer
	seen := map[string]bool{}
	for _, k := range keys {
		if !has[k] {
			httpError(w, 400, store.ErrNoQuestions.Error())
			return
		}
		if seen[k] {
			continue
		}
		seen[k] = true
		if a, ok := m.AnswerState[k]; ok && !a.Empty() {
			continue
		}
		if c := m.Closed[k]; c != "" && c != store.ClosedMovedOn && c != store.ClosedReplaced {
			continue
		}
		answers = append(answers, question.Answer{Key: k, Skipped: true})
	}
	if len(answers) == 0 {
		writeJSON(w, 200, map[string]bool{"ok": true, "sent": false})
		return
	}
	body, _ := json.Marshal(map[string]any{"words": "", "answers_for": id, "answers": answers})
	r.Body = io.NopCloser(bytes.NewReader(body))
	r.ContentLength = int64(len(body))
	r.SetPathValue("id", m.ThreadID)
	s.reply(w, r)
}

// POST /api/v3/messages/{id}/unignore {key?, keys?}: kept for older clients; it reopens questions an
// older minbox closed as ignored (the messages.ignored column). A skip sent to the agent stays sent.
func (s *Server) v3Unignore(w http.ResponseWriter, r *http.Request) {
	keys, ok := questionKeys(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	id := r.PathValue("id")
	if _, err := s.store.IgnoreQuestions(ctx, id, keys, false); err != nil {
		if errors.Is(err, store.ErrNoQuestions) {
			httpError(w, 400, err.Error())
			return
		}
		storeError(w, err)
		return
	}
	s.publishMessage(ctx, id)
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// questionKeys reads {key?, keys?}: the questions named (none: all of them).
func questionKeys(w http.ResponseWriter, r *http.Request) ([]string, bool) {
	var body struct {
		Key  string   `json:"key"`
		Keys []string `json:"keys"`
	}
	if r.ContentLength != 0 && !decode(w, r, &body) {
		return nil, false
	}
	keys := body.Keys
	if body.Key != "" {
		keys = append(keys, body.Key)
	}
	return keys, true
}
