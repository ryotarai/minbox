package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// Auto-advance (store.RequestAutoAfter): a question the agent marked `auto` (safe to go on with its
// recommended choice when the person does not answer) is answered by minbox with that choice once its
// countdown (auto_at: made, or last restated in place, + 5 minutes) runs out, unless the person
// answered it first or pressed "Wait for me" (POST /api/v3/requests/{id}/wait: auto_stopped).
//
// One watch per server (runAutoAnswers) looks every autoAnswerTick. It answers through the same path
// as the person's answer (v3AnswerRequests): the request is claimed with UPDATE … WHERE id=? AND
// status='open' AND version=? (the version the watch read) and still auto and not stopped, so it is
// answered exactly once even when several watches (or a person) race, and never after a "Wait for me"
// or a restatement it did not see (both bump the version). The claim bumps the version and publishes
// the SSE "requests" event like any answer. The answer's message tells the agent minbox answered it
// (autoAnsweredNote).

// autoAnswerTick: how often the watch looks for due requests.
const autoAnswerTick = 5 * time.Second

// autoAnsweredNote heads the message of an answer minbox gave for the person.
var autoAnsweredNote = fmt.Sprintf("minbox answered for the person: they did not answer within %d minutes, and you had marked the question auto "+
	"(safe to go on with your recommendation), so your recommended choice was taken. Go on with it; the person may still change course later.",
	int(store.RequestAutoAfter/time.Minute))

// autoAnsweringKey marks the context of an answer minbox gives (auto-advance).
type autoAnsweringKey struct{}

func autoAnswering(ctx context.Context) bool {
	v, _ := ctx.Value(autoAnsweringKey{}).(bool)
	return v
}

// runAutoAnswers is the auto-advance watch: every `every` it brings back the snoozed requests whose
// time passed (later.go) and answers the due auto requests.
func (s *Server) runAutoAnswers(every time.Duration) {
	tk := time.NewTicker(every)
	defer tk.Stop()
	for {
		select {
		case <-s.closing:
			return
		case <-tk.C:
			now := s.nowFn()
			s.wakeSnoozedPass(now)
			s.autoAnswerPass(now)
		}
	}
}

// autoAnswerPass answers the auto requests due at now with their recommended choice; it answers how
// many it answered (requests answered elsewhere, stopped or changed since they were read are left).
func (s *Server) autoAnswerPass(now time.Time) int {
	ctx := context.Background()
	due, err := s.store.DueAutoRequests(ctx, now)
	if err != nil {
		log.Printf("auto answers: %v", err)
		return 0
	}
	n := 0
	for _, r := range due {
		label := r.RecommendedChoice()
		if label == "" || r.Key == "" || r.MessageID == "" {
			// Nothing to answer with (cannot happen for a request made through the API): drop the countdown.
			_, _, _ = s.store.StopAutoRequest(ctx, r.ID, r.Version, false)
			continue
		}
		body, _ := json.Marshal(map[string]any{"answers": []any{map[string]any{"id": r.ID, "selected": []string{label}, "version": r.Version}}})
		req := httptest.NewRequest("POST", "/api/v3/requests/answer", bytes.NewReader(body)).WithContext(context.WithValue(ctx, autoAnsweringKey{}, true))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		s.v3AnswerRequests(rec, req)
		switch {
		case rec.Code >= 200 && rec.Code < 300:
			n++
		case rec.Code == http.StatusConflict:
			// Answered, withdrawn, stopped or restated since it was read: nothing to do.
		default:
			// The answer could not be posted (its thread is gone, …): stop this countdown so the watch
			// does not try again every tick; the person still answers it as any other.
			log.Printf("auto answer of %s: %d %s", r.ID, rec.Code, bytes.TrimSpace(rec.Body.Bytes()))
			_, _, _ = s.store.StopAutoRequest(ctx, r.ID, 0, false)
		}
	}
	return n
}

// POST /api/v3/requests/{id}/wait {version?}: "Wait for me": the person stops an auto request's
// countdown (auto_stopped, auto_at null, version + 1, SSE "requests"); minbox never answers it for
// them. 200 {request}; 404 for an unknown request, 400 for one that is not auto, 409 {error, code:
// request_conflict, request_id, status, version} for one no longer open or at another version than
// the one given.
func (s *Server) v3WaitRequest(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Version int `json:"version"`
	}
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<16))
	if err != nil {
		httpError(w, 400, "invalid body")
		return
	}
	if len(bytes.TrimSpace(b)) > 0 {
		if err := json.Unmarshal(b, &req); err != nil {
			httpError(w, 400, "invalid JSON: "+err.Error())
			return
		}
	}
	ctx := r.Context()
	id := r.PathValue("id")
	rq, err := s.store.GetRequest(ctx, id)
	if err != nil {
		httpError(w, 404, "no request "+id)
		return
	}
	if !rq.Auto {
		httpError(w, 400, "request "+id+" is not auto: there is no countdown to stop")
		return
	}
	cur, conflict, err := s.store.StopAutoRequest(ctx, id, req.Version, true)
	if errors.Is(err, store.ErrNotFound) {
		httpError(w, 404, "no request "+id)
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	if conflict != nil {
		writeRequestConflict(w, conflict)
		return
	}
	writeJSON(w, 200, map[string]any{"request": cur})
}
