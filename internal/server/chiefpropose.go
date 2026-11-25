package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// Chief's proposals: its answer to an agent's open request (an action's Done, an approval's
// Approve, allowing a command…) waits on the person on that request's own card, not on a card of
// its own. One per request (a newer one replaces it); it goes when the request is answered,
// withdrawn or expires, or after 24 hours. The person approves (from a paired browser) or rejects
// it with POST /api/chief/proposals, one or several at once; approved, it runs as the confirmation
// it is (chiefExecute). Proposals are bounded by the open requests, so they do not count toward
// Chief's hourly confirmations.

// ChiefProposal is a pending proposal as the web shows it on its request (V3Request).
type ChiefProposal struct {
	ID string `json:"id"`
	// Answer: what Chief would answer, every hidden character shown as a mark (visible); Hidden:
	// there were some.
	Answer string `json:"answer"`
	Hidden bool   `json:"hidden,omitempty"`
	// Command: a command's line, marked the same way (what allowing it runs).
	Command   string    `json:"command,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

// chiefPropose attaches Chief's answer (call e of chief_answer) to the open request rq as a
// proposal, replacing an older one of the same request. summary names it for Chief and the audit.
func (s *Server) chiefPropose(ctx context.Context, rq *store.Request, e jobj, summary string) chiefResult {
	args, _ := json.Marshal(e)
	summary, _ = visible(summary)
	id := store.NewID("cnf")
	if err := s.store.AddChiefConfirm(ctx, &store.ChiefConfirm{ID: id, Tool: "chief_answer", Args: args, Summary: summary, Target: rq.ID}); err != nil {
		return bad("minbox: " + err.Error())
	}
	replaced := ""
	if pending, err := s.store.PendingChiefConfirms(ctx); err == nil {
		for _, c := range pending {
			if c.Target == rq.ID && c.ID != id && s.chiefWithdraw(ctx, c, "replaced by Chief's newer proposal "+id) {
				replaced = " It replaces your earlier proposal " + c.ID + " on that request."
			}
		}
	}
	s.publishThread(rq.SessionID, rq.ThreadID)
	s.publishTasks()
	return chiefResult{text: "This waits on the person: minbox attached your answer to request " + rq.ID + " as a proposal (" + id + ") on that request's own card; nothing is done until they approve it there (within 24 hours), and if they reject it the request stays open." + replaced + " minbox tells you the outcome in a later message. Do not ask again; a new chief_answer on the same request replaces this proposal.", outcome: store.AuditConfirm, confirm: id}
}

// proposalAnswer is what a proposal (call e of chief_answer) would answer, for the person to read.
func proposalAnswer(args json.RawMessage) string {
	var e jobj
	_ = json.Unmarshal(args, &e)
	if allow, ok := e["allow"].(bool); ok {
		if allow {
			return "Allow the command"
		}
		return "Deny the command"
	}
	_, what := chiefAnswerOf(e, argStr(e, "request_id"))
	return what
}

// chiefProposals are the pending proposals (not past chiefConfirmTTL), by request: the newest of each.
func (s *Server) chiefProposals(ctx context.Context) map[string]store.ChiefConfirm {
	pending, err := s.store.PendingChiefConfirms(ctx)
	if err != nil {
		return nil
	}
	out := map[string]store.ChiefConfirm{}
	for _, c := range pending {
		if c.Target != "" && time.Since(c.CreatedAt) <= chiefConfirmTTL {
			out[c.Target] = c
		}
	}
	return out
}

// proposalOn is proposal c as the web shows it on its open request r: what it would answer and, for
// a command, the command exactly as it would run, every hidden character shown as a mark.
func proposalOn(c store.ChiefConfirm, r store.Request) *ChiefProposal {
	answer, hidden := visible(proposalAnswer(c.Args))
	p := &ChiefProposal{ID: c.ID, Answer: answer, Hidden: hidden, CreatedAt: c.CreatedAt}
	if r.Kind == store.RequestCommand {
		cmd, odd := visible(r.Command)
		p.Command, p.Hidden = cmd, p.Hidden || odd
	}
	return p
}

// chiefWithdraw drops a pending confirmation that became moot (why), and its card when it has one;
// Chief is not told (nothing it asked for was decided). False when it was decided already.
func (s *Server) chiefWithdraw(ctx context.Context, c store.ChiefConfirm, why string) bool {
	changed, err := s.store.DecideChiefConfirm(ctx, c.ID, store.ConfirmWithdrawn, "minbox")
	if err != nil || !changed {
		return false
	}
	_ = s.store.SetChiefConfirmResult(ctx, c.ID, "Withdrawn: "+why+"; nothing was done.")
	_ = s.store.AddAudit(ctx, store.AuditEntry{Tool: c.Tool, Args: c.Args, Outcome: store.AuditRejected, Detail: "withdrawn: " + why, ConfirmID: c.ID})
	if c.Target == "" {
		if rs, err := s.store.CloseRequests(ctx, []string{c.ID}, store.RequestWithdrawn); err == nil {
			s.syncRequestTasks(ctx, rs)
			for _, r := range rs {
				s.publishThread(r.SessionID, r.ThreadID)
			}
		}
	}
	s.hub.publish(Event{Type: "chief_audit"})
	return true
}

// chiefTidy keeps no dead confirmation before the person (the watch's tick):
//   - an answer-confirmation asked with a card of its own (before proposals) becomes a proposal on
//     its request, and its card goes;
//   - a proposal whose request is answered, withdrawn or gone goes, as does one a newer proposal of
//     the same request replaced;
//   - a confirmation with a card of its own asked again while the first still waits (the same tool
//     and arguments) goes: the oldest stays.
//
// One whose own card is closed already is left alone: the person just answered it and chiefDecided
// carries it out.
func (s *Server) chiefTidy(ctx context.Context) {
	pending, err := s.store.PendingChiefConfirms(ctx)
	if err != nil || len(pending) == 0 {
		return
	}
	changed := false
	var moved []string
	for i := range pending {
		c := &pending[i]
		if c.Tool != "chief_answer" || c.Target != "" {
			continue
		}
		var e jobj
		_ = json.Unmarshal(c.Args, &e)
		if t := argStr(e, "request_id"); t != "" && s.store.SetChiefConfirmTarget(ctx, c.ID, t) == nil {
			c.Target = t
			moved = append(moved, c.ID)
		}
	}
	if len(moved) > 0 {
		if rs, err := s.store.CloseRequests(ctx, moved, store.RequestWithdrawn); err == nil {
			s.syncRequestTasks(ctx, rs)
			for _, r := range rs {
				s.publishThread(r.SessionID, r.ThreadID)
			}
		}
		changed = true
	}
	newest := map[string]string{} // a request's newest proposal
	for _, c := range pending {
		if c.Target != "" {
			newest[c.Target] = c.ID
		}
	}
	first := map[string]string{} // tool and arguments: the oldest confirmation of that call
	for _, c := range pending {
		why := ""
		if c.Target != "" {
			if rq, err := s.store.GetRequest(ctx, c.Target); err != nil {
				why = "the request " + c.Target + " is gone"
			} else if rq.Status != store.RequestOpen {
				why = "the request " + c.Target + " is already " + rq.Status
			} else if newest[c.Target] != c.ID {
				why = "replaced by Chief's newer proposal " + newest[c.Target]
			}
		} else {
			if rq, err := s.store.GetRequest(ctx, c.ID); err != nil || rq.Status != store.RequestOpen {
				continue
			}
			key := c.Tool + "\x00" + canonArgs(c.Args)
			if id, ok := first[key]; ok {
				why = "the same call waits already (request " + id + ")"
			} else {
				first[key] = c.ID
			}
		}
		if why != "" && s.chiefWithdraw(ctx, c, why) {
			changed = true
		}
	}
	if changed {
		s.publishTasks()
	}
}

// canonArgs is a call's arguments as JSON with its keys in order (two spellings of one call match).
func canonArgs(b []byte) string {
	var x any
	if json.Unmarshal(b, &x) != nil {
		return string(b)
	}
	out, _ := json.Marshal(x)
	return string(out)
}

// chiefWaiting is the pending confirmation (with a card of its own, still open) of the same call
// (tool and arguments), or nil: asked again, the one card stands.
func (s *Server) chiefWaiting(ctx context.Context, tool string, args []byte) *store.ChiefConfirm {
	pending, err := s.store.PendingChiefConfirms(ctx)
	if err != nil {
		return nil
	}
	key := canonArgs(args)
	for i := range pending {
		c := &pending[i]
		if c.Target != "" || c.Tool != tool || canonArgs(c.Args) != key || time.Since(c.CreatedAt) > chiefConfirmTTL {
			continue
		}
		if rq, err := s.store.GetRequest(ctx, c.ID); err == nil && rq.Status == store.RequestOpen {
			return c
		}
	}
	return nil
}

// POST /api/chief/proposals {ids, approve}: the person approves (from a paired browser) or rejects
// Chief's proposals on requests, each once. Approved, the answer goes to its request (via Chief);
// rejected, the request stays open. Answers each one's state and result.
func (s *Server) postChiefProposals(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs     []string `json:"ids"`
		Approve bool     `json:"approve"`
	}
	if !decode(w, r, &req) {
		return
	}
	if len(req.IDs) == 0 {
		httpError(w, 400, "no proposals")
		return
	}
	ctx := r.Context()
	dev := trustOf(r).device
	if store.ViaOf(ctx) != "" {
		httpError(w, 403, "only the person decides Chief's proposals")
		return
	}
	if req.Approve && dev == nil {
		httpError(w, 403, "approve Chief's proposals from your paired browser")
		return
	}
	by := "the person"
	if dev != nil {
		by = dev.Name
	}
	type outcome struct {
		ID      string `json:"id"`
		Request string `json:"request_id,omitempty"`
		State   string `json:"state"`
		Result  string `json:"result"`
	}
	out := []outcome{}
	for _, id := range req.IDs {
		c, err := s.store.GetChiefConfirm(ctx, strings.TrimSpace(id))
		if err != nil || c.Target == "" {
			out = append(out, outcome{ID: id, State: "gone", Result: "There is no such proposal."})
			continue
		}
		if c.State != store.ConfirmPending {
			out = append(out, outcome{ID: c.ID, Request: c.Target, State: c.State, Result: c.Result})
			continue
		}
		state, result := store.ConfirmRejected, "The person rejected it: nothing was done; the request stays open."
		switch {
		case time.Since(c.CreatedAt) > chiefConfirmTTL:
			state, result = store.ConfirmExpired, "It was proposed more than 24 hours ago: nothing was done. Propose it again if it is still needed."
		case req.Approve:
			state = store.ConfirmApproved
		}
		state, result, _ = s.chiefSettle(ctx, c, state, by, result, dev)
		out = append(out, outcome{ID: c.ID, Request: c.Target, State: state, Result: result})
		if rq, err := s.store.GetRequest(ctx, c.Target); err == nil {
			s.publishThread(rq.SessionID, rq.ThreadID)
		}
	}
	s.publishTasks()
	writeJSON(w, 200, map[string]any{"results": out})
}
