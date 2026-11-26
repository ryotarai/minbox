package server

import (
	"context"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/store"
)

// proposalOf is the chief_proposal the web reads on request id (nil when there is none).
func proposalOf(t *testing.T, e *env, task, id string) map[string]any {
	t.Helper()
	code, obj, _ := e.do("GET", "/api/v3/requests?task="+task, nil, nil)
	if code != 200 {
		t.Fatalf("requests: %d %v", code, obj)
	}
	for _, r := range obj["requests"].([]any) {
		m := r.(map[string]any)
		if m["id"] == id {
			p, _ := m["chief_proposal"].(map[string]any)
			return p
		}
	}
	return nil
}

func chiefOpenCards(t *testing.T, e *env, chief *store.Session) []store.Request {
	t.Helper()
	rs, err := e.st.ListRequests(context.Background(), store.RequestQuery{SessionID: chief.ID, Status: store.RequestOpen})
	if err != nil {
		t.Fatal(err)
	}
	return rs
}

func decideProposals(t *testing.T, e *env, approve bool, ids ...string) []any {
	t.Helper()
	code, obj, _ := e.do("POST", "/api/chief/proposals", map[string]any{"ids": ids, "approve": approve}, nil)
	if code != 200 {
		t.Fatalf("proposals: %d %v", code, obj)
	}
	return obj["results"].([]any)
}

// Chief's Done on an action is a proposal on the action's own card (no card of its own): a second
// one replaces it, Reject drops it (the request stays open), Approve answers the request.
func TestChiefProposalOnTheRequest(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	a := e.createSession()
	chief := e.startChief()
	task := e.newTask(a, "Ship it")
	o := e.agentSays(a, map[string]any{"task_id": task, "task_status": "needs_you", "body": "Please.", "requests": []any{
		map[string]any{"kind": "action", "title": "Rotate the key"},
	}})
	act := o["requests"].(map[string]any)["created"].([]any)[0].(string)

	text := e.mustTool(chief, "chief_answer", map[string]any{"request_id": act, "selected": []any{"Done"}, "note": "rotated​"})
	if !strings.Contains(text, "proposal") || !strings.Contains(text, act) {
		t.Fatalf("Chief told: %s", text)
	}
	if cards := chiefOpenCards(t, e, chief); len(cards) != 0 {
		t.Fatalf("a card of its own: %+v", cards)
	}
	p := proposalOf(t, e, task, act)
	if p == nil || !strings.Contains(p["answer"].(string), "Done") || !strings.Contains(p["answer"].(string), "⟦U+200B⟧") || p["hidden"] != true {
		t.Fatalf("proposal: %v", p)
	}
	first := p["id"].(string)

	// A second answer replaces the first.
	e.mustTool(chief, "chief_answer", map[string]any{"request_id": act, "selected": []any{"Can't do it"}})
	p = proposalOf(t, e, task, act)
	if p == nil || p["id"] == first || !strings.Contains(p["answer"].(string), "Can't do it") {
		t.Fatalf("replaced: %v", p)
	}
	if c, _ := e.st.GetChiefConfirm(ctx, first); c.State != store.ConfirmWithdrawn {
		t.Fatalf("first: %+v", c)
	}

	// Rejected: the request stays open, the proposal goes.
	res := decideProposals(t, e, false, p["id"].(string))
	if res[0].(map[string]any)["state"] != store.ConfirmRejected {
		t.Fatalf("reject: %v", res)
	}
	if r := mustReq(t, e, act); r.Status != store.RequestOpen {
		t.Fatalf("after reject: %s", r.Status)
	}
	if p := proposalOf(t, e, task, act); p != nil {
		t.Fatalf("after reject: %v", p)
	}

	// Proposed again and approved: the action is answered Done (via Chief), once.
	e.mustTool(chief, "chief_answer", map[string]any{"request_id": act, "selected": []any{"Done"}, "note": "rotated"})
	p = proposalOf(t, e, task, act)
	res = decideProposals(t, e, true, p["id"].(string))
	if res[0].(map[string]any)["state"] != store.ConfirmApproved {
		t.Fatalf("approve: %v", res)
	}
	r := mustReq(t, e, act)
	if r.Status != store.RequestAnswered || r.Answer == nil || r.Answer.Selected[0] != "Done" || r.Answer.Note != "rotated" {
		t.Fatalf("answered: %+v %+v", r, r.Answer)
	}
	if res := decideProposals(t, e, true, p["id"].(string)); res[0].(map[string]any)["state"] != store.ConfirmApproved {
		t.Fatalf("twice: %v", res)
	}
	th, _ := e.st.StreamThread(ctx, chief.ID)
	full, _ := e.st.GetThread(ctx, th)
	last := full.Messages[len(full.Messages)-1]
	if last.Kind != KindChiefResult || !strings.Contains(last.Body, "proposal") || !strings.Contains(last.Body, "approved") {
		t.Fatalf("result note: %q", last.Body)
	}
	if last.DeliveredAt == nil || len(e.pending(chief)) != 0 {
		t.Fatal("the person's decision on a proposal woke Chief")
	}
}

// Proposals on open requests, many at once, each go on their own request and are approved together.
func TestChiefProposalsBatch(t *testing.T) {
	e := newEnv(t)
	a := e.createSession()
	chief := e.startChief()
	task := e.newTask(a, "Many")
	var asks []any
	for i := range 12 {
		asks = append(asks, map[string]any{"kind": "action", "title": fmt.Sprintf("Step %d", i)})
	}
	o := e.agentSays(a, map[string]any{"task_id": task, "task_status": "needs_you", "body": "Steps.", "requests": asks})
	ids := o["requests"].(map[string]any)["created"].([]any)
	var props []string
	for _, id := range ids {
		e.mustTool(chief, "chief_answer", map[string]any{"request_id": id, "selected": []any{"Done"}})
		p := proposalOf(t, e, task, id.(string))
		if p == nil {
			t.Fatalf("no proposal on %s", id)
		}
		props = append(props, p["id"].(string))
	}
	// A gated call with a card of its own still waits on the person.
	b := e.createSession()
	if text := e.mustTool(chief, "chief_agent", map[string]any{"action": "delete", "session_id": b.ID}); !strings.Contains(text, "waits on the person") {
		t.Fatalf("delete: %s", text)
	}
	// All approved at once.
	res := decideProposals(t, e, true, props...)
	for i, x := range res {
		if x.(map[string]any)["state"] != store.ConfirmApproved {
			t.Fatalf("%d: %v", i, x)
		}
	}
	for _, id := range ids {
		if r := mustReq(t, e, id.(string)); r.Status != store.RequestAnswered {
			t.Fatalf("%s: %s", id, r.Status)
		}
	}
}

// No dead confirmation stays: a proposal goes when its request is answered elsewhere; an
// answer-confirmation with a card of its own (made before proposals) moves to its request; a
// gated call asked twice is one card.
func TestChiefTidy(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	a := e.createSession()
	chief := e.startChief()
	task := e.newTask(a, "Tidy")
	o := e.agentSays(a, map[string]any{"task_id": task, "task_status": "needs_you", "body": "Two.", "requests": []any{
		map[string]any{"kind": "action", "title": "One"},
		map[string]any{"kind": "action", "title": "Two"},
	}})
	ids := o["requests"].(map[string]any)["created"].([]any)
	one, two := ids[0].(string), ids[1].(string)

	// Answered by the person: the proposal goes.
	e.mustTool(chief, "chief_answer", map[string]any{"request_id": one, "selected": []any{"Done"}})
	pid := proposalOf(t, e, task, one)["id"].(string)
	if code, o, _ := e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{map[string]any{"id": one, "selected": []any{"Can't do it"}}}}, nil); code != 201 {
		t.Fatalf("answer: %d %v", code, o)
	}
	e.srv.chiefExpire(ctx)
	if c, _ := e.st.GetChiefConfirm(ctx, pid); c.State != store.ConfirmWithdrawn {
		t.Fatalf("moot proposal: %+v", c)
	}

	// An old answer-confirmation, twice, with cards of their own: they move to the request, one stays.
	var old []string
	for range 2 {
		res := e.srv.chiefAsk(ctx, chief, "chief_answer", map[string]any{"request_id": two, "selected": []any{"Done"}, "n": len(old)}, "answer action for you: Done", "detail")
		if res.confirm == "" {
			t.Fatalf("ask: %+v", res)
		}
		old = append(old, res.confirm)
	}
	if cards := chiefOpenCards(t, e, chief); len(cards) != 2 {
		t.Fatalf("old cards: %d", len(cards))
	}
	e.srv.chiefExpire(ctx)
	if cards := chiefOpenCards(t, e, chief); len(cards) != 0 {
		t.Fatalf("old cards stay: %+v", cards)
	}
	if c, _ := e.st.GetChiefConfirm(ctx, old[0]); c.State != store.ConfirmWithdrawn || c.Target != two {
		t.Fatalf("older: %+v", c)
	}
	if p := proposalOf(t, e, task, two); p == nil || p["id"] != old[1] || p["answer"] != "Done" {
		t.Fatalf("moved: %v", p)
	}

	// A gated call asked twice: one card; asked again after the tidy: still one.
	b := e.createSession()
	e.mustTool(chief, "chief_agent", map[string]any{"action": "delete", "session_id": b.ID})
	text := e.mustTool(chief, "chief_agent", map[string]any{"action": "delete", "session_id": b.ID})
	if !strings.Contains(text, "already waits") {
		t.Fatalf("twice: %s", text)
	}
	if cards := chiefOpenCards(t, e, chief); len(cards) != 1 {
		t.Fatalf("cards: %+v", cards)
	}
	e.srv.chiefExpire(ctx)
	if cards := chiefOpenCards(t, e, chief); len(cards) != 1 {
		t.Fatalf("after the tidy: %+v", cards)
	}
}

// A proposal is approved only from the person's paired browser; without one nothing changes.
func TestChiefProposalNeedsADevice(t *testing.T) {
	e := newEnv(t)
	a := e.createSession()
	chief := e.startChief()
	task := e.newTask(a, "Ship it")
	o := e.agentSays(a, map[string]any{"task_id": task, "task_status": "needs_you", "body": "Please.", "requests": []any{
		map[string]any{"kind": "action", "title": "Rotate the key"},
	}})
	act := o["requests"].(map[string]any)["created"].([]any)[0].(string)
	e.mustTool(chief, "chief_answer", map[string]any{"request_id": act, "selected": []any{"Done"}})
	p := proposalOf(t, e, task, act)
	rec := httptest.NewRecorder()
	e.srv.postChiefProposals(rec, httptest.NewRequest("POST", "/api/chief/proposals", strings.NewReader(`{"ids":["`+p["id"].(string)+`"],"approve":true}`)))
	if rec.Code != 403 {
		t.Fatalf("without a device: %d %s", rec.Code, rec.Body)
	}
	if r := mustReq(t, e, act); r.Status != store.RequestOpen || proposalOf(t, e, task, act) == nil {
		t.Fatalf("changed without a device: %+v", r)
	}
	// Chief cannot reach the route.
	if code, _ := e.srv.chiefDo(context.Background(), nil, "POST", "/api/chief/proposals", nil, map[string]any{"ids": []string{p["id"].(string)}, "approve": true}); code != 404 {
		t.Fatalf("Chief reached it: %d", code)
	}
}
