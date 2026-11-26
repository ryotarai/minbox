package server

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// idleEnv: a server with a settable clock and the quiet period at 30 minutes. The background watches
// (idle nudges, stuck agents, goal runs) are stopped first: the test runs every pass itself, so none
// can interleave with it or read the fields set here.
func idleEnv(t *testing.T) (*env, *fakeClock) {
	t.Helper()
	e := newEnv(t)
	close(e.srv.idleStop)
	<-e.srv.idleDone
	close(e.srv.stuckStop)
	<-e.srv.stuckDone
	e.srv.manualGoalTicks.Store(true)
	clk := &fakeClock{t: time.Now()}
	e.srv.clock = clk.now
	e.srv.idleNudgeAfter = 30 * time.Minute
	e.srv.stuckTail = func(context.Context, *store.Session) ([]byte, error) { return nil, nil }
	return e, clk
}

// idleAgent is an agent whose mod is connected (heartbeats) and that is idle.
type idleAgent struct {
	e    *env
	sess *store.Session
	seq  int
}

func newIdleAgent(e *env) *idleAgent {
	e.t.Helper()
	a := &idleAgent{e: e, sess: e.createSession()}
	hello(e, a.sess)
	a.beat("idle")
	a.status("idle")
	return a
}

// beat sends a heartbeat (no activity: the mod's timer).
func (a *idleAgent) beat(state string) {
	a.e.t.Helper()
	a.seq++
	if code, obj, _ := a.e.do("POST", "/api/agent/heartbeat", map[string]any{"seq": a.seq, "state": state, "protocol": ModProtocol}, bearer(a.sess)); code != 200 {
		a.e.t.Fatalf("heartbeat: %d %v", code, obj)
	}
}

func (a *idleAgent) status(v string) {
	a.e.t.Helper()
	if code, obj, _ := a.e.do("POST", "/api/agent/status", map[string]string{"status": v}, bearer(a.sess)); code != 200 {
		a.e.t.Fatalf("status: %d %v", code, obj)
	}
}

// task creates a task of the agent's with the given status (an activity of the agent).
func (a *idleAgent) task(title, status string) string {
	a.e.t.Helper()
	code, obj, _ := a.e.do("POST", "/api/agent/tasks", map[string]any{"title": title, "status": status, "reason": "test"}, bearer(a.sess))
	if code != 200 {
		a.e.t.Fatalf("create task: %d %v", code, obj)
	}
	return obj["task_id"].(string)
}

func (a *idleAgent) nudges() []map[string]any {
	var out []map[string]any
	for _, p := range a.e.pending(a.sess) {
		if p["kind"] == KindIdleNudge {
			out = append(out, p)
		}
	}
	return out
}

// pass lets the clock run on by d, keeps the mod beating and runs a pass: the nudges queued now.
func pass(a *idleAgent, clk *fakeClock, d time.Duration) []map[string]any {
	a.e.t.Helper()
	clk.add(d)
	a.beat("idle")
	a.e.srv.idlePass(context.Background())
	return a.nudges()
}

// markDelivered takes a message as delivered without the agent API (no activity of the agent).
func (a *idleAgent) markDelivered(id string) {
	a.e.t.Helper()
	if ok, err := a.e.st.MarkDelivered(context.Background(), a.sess.ID, id); err != nil || !ok {
		a.e.t.Fatalf("mark delivered: %v %v", ok, err)
	}
}

// An idle agent with a working task, quiet for 30 minutes, gets one nudge: in its stream, in the task,
// delivered verbatim, naming the task. Not again in the same quiet stretch; again after new activity
// and another 30 quiet minutes.
func TestIdleNudgeAfterQuietWithWorkingTask(t *testing.T) {
	e, clk := idleEnv(t)
	a := newIdleAgent(e)
	tid := a.task("Ship the importer", "working")
	a.status("idle")
	if n := pass(a, clk, 29*time.Minute); len(n) != 0 {
		t.Fatalf("29 min: nudged %v", n)
	}
	n := pass(a, clk, 2*time.Minute)
	if len(n) != 1 {
		t.Fatalf("31 min: nudges %v", n)
	}
	text, _ := n[0]["text"].(string)
	body, _ := n[0]["body"].(string)
	for _, want := range []string{"minbox: no activity from you for 31 minutes while task " + tid + ` "Ship the importer" is working.`, "background work", "needs_you / blocked / done", "update_task", "task_status"} {
		if !strings.Contains(body, want) {
			t.Fatalf("body lacks %q:\n%s", want, body)
		}
	}
	if text != "" && strings.TrimSpace(text) != strings.TrimSpace(body) {
		t.Fatalf("delivered text is not the body as it is:\n%s", text)
	}
	if strings.Contains(text, "a message from the person") {
		t.Fatalf("nudge wrapped as the person's message:\n%s", text)
	}
	id := n[0]["id"].(string)
	m, err := e.st.GetMessage(context.Background(), id)
	if err != nil || m.Kind != KindIdleNudge || m.Author != store.AuthorUser {
		t.Fatalf("message = %+v %v", m, err)
	}
	if stream, _ := e.st.StreamThread(context.Background(), a.sess.ID); m.ThreadID != stream {
		t.Fatalf("nudge in thread %s, not the stream %s", m.ThreadID, stream)
	}
	if ids, _ := e.st.TaskMessageIDs(context.Background(), tid); !slices.Contains(ids, id) {
		t.Fatalf("nudge not in the task: %v", ids)
	}

	// Taken without the agent doing anything (it never starts a turn): the same quiet stretch.
	a.markDelivered(id)
	if n := pass(a, clk, 45*time.Minute); len(n) != 0 {
		t.Fatalf("same quiet stretch: nudged again %v", n)
	}
	if n := pass(a, clk, 3*time.Hour); len(n) != 0 {
		t.Fatalf("hours later, no activity: nudged again %v", n)
	}

	// New activity (a turn), then quiet again: one more nudge after 30 minutes.
	a.status("working")
	a.status("idle")
	if n := pass(a, clk, 20*time.Minute); len(n) != 0 {
		t.Fatalf("20 min after a turn: nudged %v", n)
	}
	n = pass(a, clk, 11*time.Minute)
	if len(n) != 1 {
		t.Fatalf("31 min after a turn: nudges %v", n)
	}
	// Delivered the usual way: the agent took it (claim, delivered) and its turn ran: activity.
	e.deliverMsg(a.sess, n[0]["id"].(string))
	a.status("working")
	a.status("idle")
	if n := pass(a, clk, 29*time.Minute); len(n) != 0 {
		t.Fatalf("29 min after the nudged turn: nudged %v", n)
	}
	if n := pass(a, clk, 2*time.Minute); len(n) != 1 {
		t.Fatalf("31 min after the nudged turn: nudges %v", n)
	}
}

// Only working tasks count: needs_you, blocked and done ones never bring a nudge; a task the agent
// is only involved in (not assigned) does not either.
func TestIdleNudgeOnlyForWorkingTasks(t *testing.T) {
	e, clk := idleEnv(t)
	a := newIdleAgent(e)
	ids := []string{a.task("Ask", "needs_you"), a.task("Wait", "blocked"), a.task("Finished", "done")}
	a.status("idle")
	if n := pass(a, clk, 2*time.Hour); len(n) != 0 {
		t.Fatalf("needs_you / blocked / done: nudged %v", n)
	}
	// Another agent's working task this one is only involved in.
	b := newIdleAgent(e)
	other := b.task("Theirs", "working")
	if _, err := e.st.AddTaskAgent(context.Background(), other, a.sess.ID, store.RoleInvolved); err != nil {
		t.Fatal(err)
	}
	b.status("working") // b in a turn: not nudged itself
	if n := pass(a, clk, time.Hour); len(n) != 0 {
		t.Fatalf("involved in a working task: nudged %v", n)
	}
	// One of its own goes back to working (the person, not the agent: no activity of the agent).
	w := store.TaskWorking
	if _, err := e.st.UpdateTask(context.Background(), ids[1], "", store.TaskFields{Status: &w}); err != nil {
		t.Fatal(err)
	}
	n := pass(a, clk, time.Minute)
	if len(n) != 1 || !strings.Contains(n[0]["body"].(string), ids[1]) || strings.Contains(n[0]["body"].(string), ids[0]) {
		t.Fatalf("with a working task: nudges %v", n)
	}
	if got := b.nudges(); len(got) != 0 {
		t.Fatalf("the agent in a turn was nudged: %v", got)
	}
}

// An agent in a turn is never nudged: stored status working, or its mod says it works.
func TestIdleNudgeNotWhileInATurn(t *testing.T) {
	e, clk := idleEnv(t)
	a := newIdleAgent(e)
	a.task("Long build", "working")
	a.status("working")
	if n := pass(a, clk, 2*time.Hour); len(n) != 0 {
		t.Fatalf("in a turn: nudged %v", n)
	}
	// Stored idle, but the mod's heartbeat says it is working.
	a.status("idle")
	clk.add(2 * time.Hour)
	a.beat("working")
	e.srv.idlePass(context.Background())
	if n := a.nudges(); len(n) != 0 {
		t.Fatalf("mod says working: nudged %v", n)
	}
	// A message of the person waiting to be taken: not nudged on top of it.
	a.beat("idle")
	msg := e.personSaysQueued(a.sess, "status?")
	e.srv.idlePass(context.Background())
	if n := a.nudges(); len(n) != 0 {
		t.Fatalf("a message queued: nudged %v", n)
	}
	a.markDelivered(msg)
	e.srv.idlePass(context.Background())
	if n := a.nudges(); len(n) != 1 {
		t.Fatalf("idle, nothing queued: nudges %v", n)
	}
}

// personSaysQueued writes the person's message to the agent and leaves it undelivered.
func (e *env) personSaysQueued(sess *store.Session, words string) string {
	e.t.Helper()
	code, obj, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": words}, nil)
	if code != 201 {
		e.t.Fatalf("person: %d %v", code, obj)
	}
	return obj["id"].(string)
}

// Left alone: an agent whose goal run is paused (or running), whose last turn the person stopped,
// that the stuck watch flags, that ended, or with the nudges off.
func TestIdleNudgeSkips(t *testing.T) {
	ctx := context.Background()
	t.Run("paused goal", func(t *testing.T) {
		e, clk := idleEnv(t)
		a := newIdleAgent(e)
		a.task("Part of it", "working")
		code, g, _ := e.do("POST", "/api/agent/tasks", map[string]any{"title": "Reach it", "kind": "goal", "criteria": []any{map[string]any{"text": "done"}}, "autonomous": true}, bearer(a.sess))
		if code != 200 {
			t.Fatalf("goal: %d %v", code, g)
		}
		gid := g["task_id"].(string)
		a.status("idle")
		if n := pass(a, clk, time.Hour); len(n) != 0 {
			t.Fatalf("running goal: nudged %v", n)
		}
		if _, _, err := e.st.UpdateAuto(ctx, gid, func(r *store.AutoRun) bool {
			r.State, r.Reason = store.AutoPaused, store.AutoReasonNoProgress
			return true
		}); err != nil {
			t.Fatal(err)
		}
		if n := pass(a, clk, time.Hour); len(n) != 0 {
			t.Fatalf("paused goal: nudged %v", n)
		}
		if _, _, err := e.st.UpdateAuto(ctx, gid, func(r *store.AutoRun) bool { r.State = store.AutoStopped; return true }); err != nil {
			t.Fatal(err)
		}
		if n := pass(a, clk, time.Minute); len(n) != 1 {
			t.Fatalf("goal run stopped: nudges %v", n)
		}
	})
	t.Run("stopped by the person", func(t *testing.T) {
		e, clk := idleEnv(t)
		a := newIdleAgent(e)
		a.task("Refactor", "working")
		event := func(body map[string]any) {
			if code, obj, _ := e.do("POST", "/api/agent/event", body, bearer(a.sess)); code != 200 {
				t.Fatalf("event: %d %v", code, obj)
			}
		}
		event(map[string]any{"type": "turn.start"})
		event(map[string]any{"type": "turn.complete", "reason": "answer", "aborted": true})
		if n := pass(a, clk, 2*time.Hour); len(n) != 0 {
			t.Fatalf("stopped by the person: nudged %v", n)
		}
		// It moves again (a prompt and a turn): counted from there.
		event(map[string]any{"type": "turn.start"})
		event(map[string]any{"type": "turn.complete", "reason": "answer"})
		e.drain(a.sess) // a reminder the turn may have queued
		if n := pass(a, clk, 29*time.Minute); len(n) != 0 {
			t.Fatalf("29 min after moving again: nudged %v", n)
		}
		if n := pass(a, clk, 2*time.Minute); len(n) != 1 {
			t.Fatalf("31 min after moving again: nudges %v", n)
		}
	})
	t.Run("stuck", func(t *testing.T) {
		e, clk := idleEnv(t)
		a := newIdleAgent(e)
		a.task("Deploy", "working")
		e.srv.stuckMu.Lock()
		e.srv.stuckLocked(a.sess.ID).kind = stuckError
		e.srv.stuckMu.Unlock()
		if n := pass(a, clk, time.Hour); len(n) != 0 {
			t.Fatalf("stuck: nudged %v", n)
		}
	})
	t.Run("ended", func(t *testing.T) {
		e, clk := idleEnv(t)
		a := newIdleAgent(e)
		a.task("Deploy", "working")
		if code, obj, _ := e.do("POST", "/api/sessions/"+a.sess.ID+"/stop", nil, nil); code/100 != 2 {
			t.Fatalf("stop: %d %v", code, obj)
		}
		clk.add(time.Hour)
		e.srv.idlePass(ctx)
		if s, _ := e.st.GetSession(ctx, a.sess.ID); s.Status != store.StatusEnded {
			t.Fatalf("status after stop = %s", s.Status)
		}
		if n := a.nudges(); len(n) != 0 {
			t.Fatalf("ended: nudged %v", n)
		}
	})
	t.Run("off", func(t *testing.T) {
		e, clk := idleEnv(t)
		e.srv.idleNudgeAfter = 0
		a := newIdleAgent(e)
		a.task("Deploy", "working")
		if n := pass(a, clk, 5*time.Hour); len(n) != 0 {
			t.Fatalf("off: nudged %v", n)
		}
	})
	t.Run("chief", func(t *testing.T) {
		// Chief runs only when the person writes to it: a quiet Chief with a working task is left alone.
		e, clk := idleEnv(t)
		a := &idleAgent{e: e, sess: e.startChief()}
		hello(e, a.sess)
		a.beat("idle")
		a.task("Watch the release", "working")
		a.status("idle")
		if n := pass(a, clk, 5*time.Hour); len(n) != 0 {
			t.Fatalf("chief: nudged %v", n)
		}
	})
}

// The agent API calls that are activity: all but the periodic ones.
func TestIdleActivityCalls(t *testing.T) {
	for _, c := range []struct {
		method, path string
		want         bool
	}{
		{"POST", "/api/agent/heartbeat", false},
		{"GET", "/api/agent/pending", false},
		{"GET", "/api/agent/instructions", false},
		{"GET", "/api/agent/tools", false},
		{"POST", "/api/agent/status", true},
		{"POST", "/api/agent/event", true},
		{"POST", "/api/agent/tool", true},
		{"POST", "/api/agent/messages", true},
		{"PATCH", "/api/agent/tasks/tsk_1", true},
		{"POST", "/api/agent/pending/msg_1/delivered", true},
	} {
		if got := idleActivityCall(c.method, c.path); got != c.want {
			t.Errorf("%s %s: %v, want %v", c.method, c.path, got, c.want)
		}
	}
}

// Several working tasks: all named, up to five.
func TestIdleNudgeTextNamesTheTasks(t *testing.T) {
	var ts []store.Task
	for i, id := range []string{"tsk_a", "tsk_b", "tsk_c", "tsk_d", "tsk_e", "tsk_f", "tsk_g"} {
		ts = append(ts, store.Task{ID: id, Title: "Task " + string(rune('A'+i))})
	}
	got := idleNudgeText(ts, 30*time.Minute+20*time.Second)
	for _, want := range []string{"no activity from you for 30 minutes while 7 of your tasks are working.", `- tsk_a "Task A"`, `- tsk_e "Task E"`, "- and 2 more"} {
		if !strings.Contains(got, want) {
			t.Fatalf("text lacks %q:\n%s", want, got)
		}
	}
	if strings.Contains(got, "tsk_f") {
		t.Fatalf("more than five tasks named:\n%s", got)
	}
	// Delivered as it is (minbox's own words), not wrapped as the person's message.
	if w := wakeText(wakeMsg{ID: "m1", Kind: KindIdleNudge, Stream: true, Body: got + "\n"}, "send_message", "read_thread"); w != got {
		t.Fatalf("delivered text:\n%s", w)
	}
	// Pi / OpenCode: the tool names carry the agent's prefix.
	if p := localNames("minbox_", got); !strings.Contains(p, "minbox_update_task") || !strings.Contains(p, "minbox_send_message") {
		t.Fatalf("prefixed: %s", p)
	}
}

// stuckOfAgent runs a pass of the stuck watch and answers the agent's stuck kind and quiet seconds.
func stuckOfAgent(a *idleAgent) (string, float64) {
	a.e.t.Helper()
	a.e.srv.stuckPass(context.Background())
	m := sessionJSON(a.e, a.sess.ID)
	kind, _ := m["stuck"].(string)
	quiet, _ := m["stuck_quiet_s"].(float64)
	return kind, quiet
}

// nudgedTurn: the agent takes the nudge and runs a turn that does nothing (no real progress).
func (a *idleAgent) nudgedTurn(n []map[string]any) {
	a.e.t.Helper()
	if len(n) != 1 {
		a.e.t.Fatalf("nudges %v", n)
	}
	a.e.deliverMsg(a.sess, n[0]["id"].(string))
	a.status("working")
	a.status("idle")
}

// nudgeToCap runs three nudged turns without progress, then another quiet stretch: no fourth nudge,
// the agent is flagged unresponsive.
func nudgeToCap(t *testing.T, a *idleAgent, clk *fakeClock) {
	t.Helper()
	for i := 1; i <= idleNudgeMax; i++ {
		n := pass(a, clk, 31*time.Minute)
		if len(n) != 1 {
			t.Fatalf("nudge %d: %v", i, n)
		}
		a.nudgedTurn(n)
		if k, _ := stuckOfAgent(a); k != "" {
			t.Fatalf("after nudge %d: stuck %q", i, k)
		}
	}
	if n := pass(a, clk, 31*time.Minute); len(n) != 0 {
		t.Fatalf("a nudge past the cap: %v", n)
	}
	if k, q := stuckOfAgent(a); k != stuckUnresponsive || q != 3*30*60 {
		t.Fatalf("after the cap: stuck %q quiet %v", k, q)
	}
	if n := pass(a, clk, 2*time.Hour); len(n) != 0 {
		t.Fatalf("flagged: nudged %v", n)
	}
}

// Three nudges in a row with no real progress: no more nudges, the banner says unresponsive. Real
// progress (a write of the agent, its tasks changing, the person writing to it) starts over.
func TestIdleNudgeCapUnresponsive(t *testing.T) {
	e, clk := idleEnv(t)
	a := newIdleAgent(e)
	tid := a.task("Wait for the subagents", "working")
	a.status("idle")
	nudgeToCap(t, a, clk)

	// A write of the agent: send_message.
	if code, obj, _ := e.do("POST", "/api/agent/messages", map[string]any{"body": "Still waiting on CI.", "task_id": tid, "task_status": "working"}, bearer(a.sess)); code != 201 {
		t.Fatalf("send: %d %v", code, obj)
	}
	a.status("idle")
	if k, _ := stuckOfAgent(a); k != "" {
		t.Fatalf("after send_message: stuck %q", k)
	}
	nudgeToCap(t, a, clk)

	// Its tasks changed (here the person sets the status).
	b := store.TaskBlocked
	if _, err := e.st.UpdateTask(context.Background(), tid, "", store.TaskFields{Status: &b}); err != nil {
		t.Fatal(err)
	}
	e.srv.idlePass(context.Background())
	if k, _ := stuckOfAgent(a); k != "" {
		t.Fatalf("after the task changed: stuck %q", k)
	}
	w := store.TaskWorking
	if _, err := e.st.UpdateTask(context.Background(), tid, "", store.TaskFields{Status: &w}); err != nil {
		t.Fatal(err)
	}
	nudgeToCap(t, a, clk)

	// The person writes to it (delivered).
	e.personSays(a.sess, "how is it going?")
	a.status("idle")
	if k, _ := stuckOfAgent(a); k != "" {
		t.Fatalf("after the person's message: stuck %q", k)
	}
	if n := pass(a, clk, 31*time.Minute); len(n) != 1 {
		t.Fatalf("after the reset: nudges %v", n)
	}
}

// In a turn with no activity for 30 minutes: the banner says silent (nothing is sent); it clears on
// activity or when the turn ends; an idle agent is never silent.
func TestIdleSilentInATurn(t *testing.T) {
	e, clk := idleEnv(t)
	a := newIdleAgent(e)
	a.task("Run the migration", "working")
	a.status("working")
	step := func(d time.Duration) (string, float64) {
		clk.add(d)
		a.beat("working")
		e.srv.idlePass(context.Background())
		return stuckOfAgent(a)
	}
	if k, _ := step(29 * time.Minute); k != "" {
		t.Fatalf("29 min in a turn: stuck %q", k)
	}
	if k, q := step(2 * time.Minute); k != stuckSilent || q != 30*60 {
		t.Fatalf("31 min in a turn: stuck %q quiet %v", k, q)
	}
	if n := a.nudges(); len(n) != 0 {
		t.Fatalf("silent: a prompt was sent %v", n)
	}
	// Activity (a minbox tool call, e.g. a subagent reading its tasks) clears it.
	e.do("GET", "/api/agent/tasks", nil, bearer(a.sess))
	if k, _ := stuckOfAgent(a); k != "" {
		t.Fatalf("after activity: stuck %q", k)
	}
	if k, _ := step(31 * time.Minute); k != stuckSilent {
		t.Fatalf("31 quiet min again: stuck %q", k)
	}
	// The turn ends: cleared, and an idle agent is not silent however long it stays.
	a.status("idle")
	if k, _ := stuckOfAgent(a); k != "" {
		t.Fatalf("after the turn: stuck %q", k)
	}
	clk.add(3 * time.Hour)
	a.beat("idle")
	if k, _ := stuckOfAgent(a); k == stuckSilent {
		t.Fatal("idle agent flagged silent")
	}
	// Off: never silent.
	e.srv.idleNudgeAfter = 0
	a.status("working")
	clk.add(3 * time.Hour)
	if k, _ := stuckOfAgent(a); k != "" {
		t.Fatalf("off: stuck %q", k)
	}
}

// Background work the mod reports (Pi's minbox_subagent children, heartbeat `background`) is activity:
// an idle agent whose subagents still run is not nudged; once they are done the quiet counts again.
func TestIdleNudgeNotWhileBackgroundWorkRuns(t *testing.T) {
	e, clk := idleEnv(t)
	a := newIdleAgent(e)
	a.task("Investigate the crash", "working")
	a.status("idle")
	beatBg := func(n int) {
		a.seq++
		if code, obj, _ := e.do("POST", "/api/agent/heartbeat", map[string]any{"seq": a.seq, "state": "idle", "protocol": ModProtocol, "background": n}, bearer(a.sess)); code != 200 {
			t.Fatalf("heartbeat: %d %v", code, obj)
		}
	}
	for i := 0; i < 6; i++ { // an hour of subagents working while the main agent is idle
		clk.add(10 * time.Minute)
		beatBg(2)
		e.srv.idlePass(context.Background())
	}
	if n := a.nudges(); len(n) != 0 {
		t.Fatalf("nudged while subagents ran: %v", n)
	}
	beatBg(0) // they finished (their results start turns of their own, which are activity too)
	if n := pass(a, clk, 29*time.Minute); len(n) != 0 {
		t.Fatalf("29 min after the subagents: nudged %v", n)
	}
	if n := pass(a, clk, 2*time.Minute); len(n) != 1 {
		t.Fatalf("31 min after the subagents: nudges %v", n)
	}
}
