package server

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ryotarai/minbox/internal/agent"
	"github.com/ryotarai/minbox/internal/store"
)

// fakeCatchup replaces the helper run (never a real CLI or model) and the clock.
type fakeCatchup struct {
	mu      sync.Mutex
	prompts []string
	err     error
	out     string
	now     time.Time
}

func (f *fakeCatchup) runs() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.prompts)
}

func (f *fakeCatchup) last() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.prompts) == 0 {
		return ""
	}
	return f.prompts[len(f.prompts)-1]
}

func (f *fakeCatchup) set(out string, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.out, f.err = out, err
}

func (f *fakeCatchup) advance(d time.Duration) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.now = f.now.Add(d)
}

func installFakeCatchup(e *env) *fakeCatchup {
	f := &fakeCatchup{now: time.Now(), out: `{"structured_output":{"bullets":["**Login** fixed","Waiting on **review**"]}}`}
	c := e.srv.catchup
	c.manual.Store(true)
	c.now = func() time.Time {
		f.mu.Lock()
		defer f.mu.Unlock()
		return f.now
	}
	c.run = func(ctx context.Context, prompt string) ([]byte, error) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.prompts = append(f.prompts, prompt)
		if f.err != nil {
			return nil, f.err
		}
		return []byte(f.out), nil
	}
	return f
}

// tick polls once and waits for the runs it started.
func (e *env) catchupTick() {
	e.srv.catchup.tick()
	e.srv.catchup.wg.Wait()
}

func (e *env) catchupGet(q string) map[string]any {
	e.t.Helper()
	code, o, _ := e.do("GET", "/api/v3/catchup?"+q, nil, nil)
	if code != 200 {
		e.t.Fatalf("GET catchup %s: %d %v", q, code, o)
	}
	return o
}

func (e *env) catchupSays(sess *store.Session, body string) {
	e.t.Helper()
	if code, o, _ := e.do("POST", "/api/agent/messages", map[string]any{"task_status": "working", "body": body}, bearer(sess)); code >= 300 {
		e.t.Fatalf("agent message: %d %v", code, o)
	}
}

func TestParseCatchup(t *testing.T) {
	long := "**" + strings.Repeat("あ", 200) + "**"
	cases := []struct {
		name, in string
		want     []string
		err      bool
	}{
		{"structured", `{"structured_output":{"bullets":["**A** done","B"]}}`, []string{"**A** done", "B"}, false},
		{"result string", `{"result":"{\"bullets\":[\"x\"]}"}`, []string{"x"}, false},
		{"at most 4, markers, dupes, blanks", `{"structured_output":{"bullets":["- one","* two","• three"," ","ONE","4","five\nlines",7,"six"]}}`, []string{"one", "two", "three", "4"}, false},
		{"line breaks", `{"structured_output":{"bullets":["a\n  b"]}}`, []string{"a b"}, false},
		{"long: cut, unclosed bold removed", `{"structured_output":{"bullets":["` + long + `"]}}`, []string{strings.Repeat("あ", catchupBulletLen-3) + "…"}, false},
		{"none", `{"structured_output":{"bullets":[]}}`, nil, true},
		{"error envelope", `{"is_error":true,"result":"boom"}`, nil, true},
		{"not json", `hi`, nil, true},
		{"wrong shape", `{"structured_output":{"bullets":"x"}}`, nil, true},
	}
	for _, c := range cases {
		got, err := parseCatchup([]byte(c.in))
		if (err != nil) != c.err {
			t.Errorf("%s: err %v", c.name, err)
			continue
		}
		if fmt.Sprint(got) != fmt.Sprint(c.want) {
			t.Errorf("%s: got %q want %q", c.name, got, c.want)
		}
		for _, b := range got {
			if n := len([]rune(b)); n > catchupBulletLen {
				t.Errorf("%s: bullet of %d runes", c.name, n)
			}
		}
	}
}

func TestCatchupPromptCaps(t *testing.T) {
	var ms []store.Message
	for i := 0; i < 50; i++ {
		ms = append(ms, store.Message{Author: store.AuthorAgent, Body: fmt.Sprintf("msg-%d %s", i, strings.Repeat("x", 2000))})
	}
	ms = append(ms, store.Message{Author: store.AuthorUser, Body: "composed", Words: "my words"})
	p := catchupMessages(ms)
	if strings.Contains(p, "msg-0 ") || !strings.Contains(p, "my words") || strings.Contains(p, "composed") {
		t.Fatalf("prompt messages: %.200q", p)
	}
	if n := len([]rune(p)); n > catchupPromptChars+200 {
		t.Fatalf("prompt too long: %d", n)
	}
	if strings.Index(p, "msg-49") > strings.Index(p, "my words") {
		t.Fatal("not oldest first")
	}
}

// A burst of messages is summarized once, after it settles; the summary is then fresh, and a newer
// message makes it stale.
func TestCatchupDebounceCoalescesBurst(t *testing.T) {
	e := newEnv(t)
	f := installFakeCatchup(e)
	sess := e.createSession()
	q := "session=" + sess.ID
	if o := e.catchupGet(q); o["status"] != "fresh" || len(o["bullets"].([]any)) != 0 {
		t.Fatalf("empty target: %v", o)
	}
	if code, _, _ := e.do("POST", "/api/v3/catchup/watch", map[string]any{"session": sess.ID}, nil); code != 200 {
		t.Fatalf("watch: %d", code)
	}
	for i := 0; i < 3; i++ {
		e.catchupSays(sess, fmt.Sprintf("step %d done", i))
		f.advance(5 * time.Second)
		e.catchupTick()
	}
	if f.runs() != 0 {
		t.Fatalf("ran during the burst: %d", f.runs())
	}
	if o := e.catchupGet(q); o["status"] != "stale" || o["stale"] != true {
		t.Fatalf("before the run: %v", o)
	}
	f.advance(10 * time.Second)
	e.catchupTick()
	if f.runs() != 0 {
		t.Fatal("ran before 20 s of quiet")
	}
	f.advance(11 * time.Second)
	e.catchupTick()
	e.catchupTick()
	if f.runs() != 1 {
		t.Fatalf("runs = %d, want 1", f.runs())
	}
	for i := 0; i < 3; i++ {
		if !strings.Contains(f.last(), fmt.Sprintf("step %d done", i)) {
			t.Fatalf("prompt lacks step %d: %q", i, f.last())
		}
	}
	o := e.catchupGet(q)
	if o["status"] != "fresh" || o["stale"] != false || fmt.Sprint(o["bullets"]) != "[**Login** fixed Waiting on **review**]" || o["updated_at"] == nil {
		t.Fatalf("after the run: %v", o)
	}
	// Nothing new: no more runs.
	f.advance(time.Minute)
	e.do("POST", "/api/v3/catchup/watch?session="+sess.ID, nil, nil)
	e.catchupTick()
	if f.runs() != 1 {
		t.Fatalf("ran again without news: %d", f.runs())
	}
	e.catchupSays(sess, "one more")
	if o := e.catchupGet(q); o["status"] != "stale" || o["latest_message_id"] == o["last_message_id"] {
		t.Fatalf("new message: %v", o)
	}
}

// Messages that never settle are summarized after the max wait.
func TestCatchupMaxWait(t *testing.T) {
	e := newEnv(t)
	f := installFakeCatchup(e)
	sess := e.createSession()
	for i := 0; i < 20 && f.runs() == 0; i++ {
		e.do("POST", "/api/v3/catchup/watch", map[string]any{"session": sess.ID}, nil)
		e.catchupSays(sess, fmt.Sprintf("tick %d", i))
		e.catchupTick()
		f.advance(10 * time.Second)
		if f.runs() > 0 && time.Duration(i)*10*time.Second < catchupMaxWait {
			t.Fatalf("ran after %d s", i*10)
		}
	}
	if f.runs() != 1 {
		t.Fatalf("runs = %d", f.runs())
	}
}

// Without a watch (or once it expired) nothing is generated.
func TestCatchupUnwatchedDoesNotGenerate(t *testing.T) {
	e := newEnv(t)
	f := installFakeCatchup(e)
	sess := e.createSession()
	e.catchupSays(sess, "hello")
	f.advance(time.Minute)
	e.catchupTick()
	e.catchupGet("session=" + sess.ID) // reading is not watching
	f.advance(time.Minute)
	e.catchupTick()
	if f.runs() != 0 {
		t.Fatalf("unwatched target ran: %d", f.runs())
	}
	e.do("POST", "/api/v3/catchup/watch", map[string]any{"session": sess.ID}, nil)
	f.advance(catchupWatchTTL + time.Second)
	e.catchupTick()
	if f.runs() != 0 {
		t.Fatalf("expired watch ran: %d", f.runs())
	}
	e.do("POST", "/api/v3/catchup/watch", map[string]any{"session": sess.ID}, nil)
	e.catchupTick() // the message is old: settled
	if f.runs() != 1 {
		t.Fatalf("watched settled target: runs = %d", f.runs())
	}
}

// Refresh runs at once (no debounce, no watch needed); the start and the end publish SSE.
func TestCatchupRefreshForcesAndPublishes(t *testing.T) {
	e := newEnv(t)
	f := installFakeCatchup(e)
	sess := e.createSession()
	ch := make(chan Event, 64)
	e.srv.hub.mu.Lock()
	e.srv.hub.subs[ch] = struct{}{}
	e.srv.hub.mu.Unlock()
	e.catchupSays(sess, "just now")
	code, o, _ := e.do("POST", "/api/v3/catchup/refresh", map[string]any{"session": sess.ID}, nil)
	if code != 200 || o["target"].(map[string]any)["id"] != sess.ID {
		t.Fatalf("refresh: %d %v", code, o)
	}
	e.srv.catchup.wg.Wait()
	if f.runs() != 1 {
		t.Fatalf("runs = %d", f.runs())
	}
	if o := e.catchupGet("session=" + sess.ID); o["status"] != "fresh" {
		t.Fatalf("after refresh: %v", o)
	}
	n := 0
	timeout := time.After(2 * time.Second)
	for n < 2 {
		select {
		case ev := <-ch:
			if ev.Type == "catchup" {
				if ev.SessionID != sess.ID {
					t.Fatalf("event %+v", ev)
				}
				n++
			}
		case <-timeout:
			t.Fatalf("catchup events = %d, want 2", n)
		}
	}
	// A refresh again regenerates even with nothing new.
	e.do("POST", "/api/v3/catchup/refresh?session="+sess.ID, nil, nil)
	e.srv.catchup.wg.Wait()
	if f.runs() != 2 {
		t.Fatalf("second refresh: runs = %d", f.runs())
	}
}

// A failed run keeps the older bullets and reports the error; it is not retried until a newer
// message. No coding agent installed is "unavailable".
func TestCatchupFailureStoresError(t *testing.T) {
	e := newEnv(t)
	f := installFakeCatchup(e)
	sess := e.createSession()
	q := "session=" + sess.ID
	e.catchupSays(sess, "first")
	e.do("POST", "/api/v3/catchup/refresh?"+q, nil, nil)
	e.srv.catchup.wg.Wait()
	e.catchupSays(sess, "second")
	f.set("", errors.New("claude failed: boom"))
	e.do("POST", "/api/v3/catchup/refresh?"+q, nil, nil)
	e.srv.catchup.wg.Wait()
	o := e.catchupGet(q)
	if o["status"] != "error" || !strings.Contains(fmt.Sprint(o["error"]), "boom") || len(o["bullets"].([]any)) != 2 || o["stale"] != true {
		t.Fatalf("error: %v", o)
	}
	// Watched and settled: the failed message is not retried by itself.
	e.do("POST", "/api/v3/catchup/watch?"+q, nil, nil)
	f.advance(time.Minute)
	e.catchupTick()
	if f.runs() != 2 {
		t.Fatalf("retried: %d", f.runs())
	}
	f.set(`{"structured_output":{"bullets":[]}}`, nil)
	e.catchupSays(sess, "third")
	f.advance(time.Minute)
	e.do("POST", "/api/v3/catchup/watch?"+q, nil, nil)
	e.catchupTick()
	if f.runs() != 3 {
		t.Fatalf("newer message: runs = %d", f.runs())
	}
	if o := e.catchupGet(q); o["status"] != "error" {
		t.Fatalf("empty answer: %v", o)
	}
	f.set("", agent.ErrNoneInstalled)
	e.do("POST", "/api/v3/catchup/refresh?"+q, nil, nil)
	e.srv.catchup.wg.Wait()
	if o := e.catchupGet(q); o["status"] != "unavailable" {
		t.Fatalf("no agent: %v", o)
	}
}

// A task's summary reads the task's messages; its event names the task as thread "task:<id>".
func TestCatchupTask(t *testing.T) {
	e := newEnv(t)
	f := installFakeCatchup(e)
	sess := e.createSession()
	ch := make(chan Event, 64)
	e.srv.hub.mu.Lock()
	e.srv.hub.subs[ch] = struct{}{}
	e.srv.hub.mu.Unlock()
	e.catchupSays(sess, "unrelated work")
	_, tk, _ := e.do("POST", "/api/agent/tasks", map[string]any{"title": "Fix the login page"}, bearer(sess))
	task := tk["task_id"].(string)
	e.do("POST", "/api/agent/messages", map[string]any{"task_status": "working", "body": "Login fixed.", "task_id": task}, bearer(sess))
	code, _, _ := e.do("POST", "/api/v3/catchup/refresh", map[string]any{"task": task}, nil)
	if code != 200 {
		t.Fatalf("refresh: %d", code)
	}
	e.srv.catchup.wg.Wait()
	p := f.last()
	if !strings.Contains(p, "Task: Fix the login page") || !strings.Contains(p, "Login fixed.") || strings.Contains(p, "unrelated work") {
		t.Fatalf("task prompt: %q", p)
	}
	if o := e.catchupGet("task=" + task); o["status"] != "fresh" || o["target"].(map[string]any)["kind"] != "task" {
		t.Fatalf("task state: %v", o)
	}
	select {
	case ev := <-ch:
		for ev.Type != "catchup" {
			ev = <-ch
		}
		if ev.ThreadID != "task:"+task {
			t.Fatalf("event %+v", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no event")
	}
	for _, c := range []struct {
		q    string
		code int
	}{{"", 400}, {"session=a&task=b", 400}, {"task=nope", 404}, {"session=nope", 404}} {
		if code, _, _ := e.do("GET", "/api/v3/catchup?"+c.q, nil, nil); code != c.code {
			t.Errorf("GET ?%s: %d, want %d", c.q, code, c.code)
		}
	}
}

// catchupConversation is a realistic exchange: the person's short asks, the agent's longer reports.
func catchupConversation(e *env, sess *store.Session, task string, from, n int) {
	e.t.Helper()
	for i := from; i < from+n; i++ {
		var code int
		var o map[string]any
		if i%3 == 0 {
			code, o, _ = e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"task_ids": []string{task},
				"words": fmt.Sprintf("conv-%d: Can you also check the retry path for the webhook handler and tell me what breaks?", i)}, nil)
		} else {
			code, o, _ = e.do("POST", "/api/agent/messages", map[string]any{"task_status": "working", "task_id": task,
				"body": fmt.Sprintf("conv-%d: Finished another step of the webhook retries. I changed internal/webhook/retry.go so the backoff "+
					"starts at 2 s and doubles up to 5 minutes, added jitter of ±20%%, and wrote tests for the 429 and 503 paths. "+
					"`go test ./internal/webhook/...` is green. Next I will wire the dead-letter queue and update the docs. "+
					"One open point: the 410 Gone case currently retries; I think it should stop at once.", i)}, bearer(sess))
		}
		if code >= 300 {
			e.t.Fatalf("message %d: %d %v", i, code, o)
		}
	}
}

// After a first (full) summary, a few new messages are summarized incrementally: the prompt carries
// the previous bullets, the requests answered since and only the new messages. It reports the input
// size of both modes for 30 messages, then 3 new ones.
func TestCatchupIncrementalInputSize(t *testing.T) {
	e := newEnv(t)
	f := installFakeCatchup(e)
	sess := e.createSession()
	_, tk, _ := e.do("POST", "/api/agent/tasks", map[string]any{"title": "Webhook retries"}, bearer(sess))
	task := tk["task_id"].(string)
	q := "task=" + task
	ctx := context.Background()

	catchupConversation(e, sess, task, 0, 29)
	o := e.agentSays(sess, map[string]any{"task_id": task, "body": "conv-29: Should 410 stop the retries?", "requests": []any{
		map[string]any{"kind": "approval", "title": "Stop retrying on 410 Gone", "body": "It retries now."}}})
	rid := o["requests"].(map[string]any)["created"].([]any)[0].(string)
	e.do("POST", "/api/v3/catchup/watch?"+q, nil, nil)
	f.advance(time.Minute)
	e.catchupTick()
	if f.runs() != 1 {
		t.Fatalf("first run: %d", f.runs())
	}
	first := f.last()
	if strings.Contains(first, "previous catch-up") || !strings.Contains(first, "conv-29") {
		t.Fatalf("first run is not full: %.300q", first)
	}
	if cu, err := e.st.GetCatchup(ctx, store.CatchupTask, task); err != nil || cu.PromptVersion != catchupPromptVersion || cu.IncrementalRuns != 0 || cu.CoveredAt == nil {
		t.Fatalf("stored after full: %+v %v", cu, err)
	}

	// The person answers the request (a message), the agent writes 2 more.
	if code, o, _ := e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{map[string]any{"id": rid, "selected": []any{"Approve"}}}}, nil); code != 201 {
		t.Fatalf("answer: %d %v", code, o)
	}
	catchupConversation(e, sess, task, 31, 2)
	f.set(`{"structured_output":{"bullets":["**Retries** done","**410** stops now"]}}`, nil)
	e.do("POST", "/api/v3/catchup/watch?"+q, nil, nil)
	f.advance(time.Minute)
	e.catchupTick()
	e.catchupTick()
	if f.runs() != 2 {
		t.Fatalf("second run: %d", f.runs())
	}
	incr := f.last()
	for _, want := range []string{"The previous catch-up", "  - **Login** fixed", "  - Waiting on **review**", "conv-31", "conv-32",
		"Requests the person answered since the previous catch-up:\n  - Stop retrying on 410 Gone", "Return the UPDATED full catch-up", "Task: Webhook retries"} {
		if !strings.Contains(incr, want) {
			t.Fatalf("incremental prompt lacks %q: %s", want, incr)
		}
	}
	if strings.Contains(incr, "conv-29:") || strings.Contains(incr, "conv-1:") {
		t.Fatalf("incremental prompt has old messages: %s", incr)
	}
	if o := e.catchupGet(q); o["status"] != "fresh" || fmt.Sprint(o["bullets"]) != "[**Retries** done **410** stops now]" {
		t.Fatalf("after incremental: %v", o)
	}
	if cu, _ := e.st.GetCatchup(ctx, store.CatchupTask, task); cu.IncrementalRuns != 1 {
		t.Fatalf("incremental runs: %d", cu.IncrementalRuns)
	}

	// Refresh: full again, over the same messages (what a full run costs now).
	e.do("POST", "/api/v3/catchup/refresh?"+q, nil, nil)
	e.srv.catchup.wg.Wait()
	full := f.last()
	if strings.Contains(full, "previous catch-up") || f.runs() != 3 {
		t.Fatalf("refresh is not full: %.300q", full)
	}
	if cu, _ := e.st.GetCatchup(ctx, store.CatchupTask, task); cu.IncrementalRuns != 0 {
		t.Fatalf("incremental runs after refresh: %d", cu.IncrementalRuns)
	}
	nf, ni := len([]rune(full)), len([]rune(incr))
	t.Logf("catch up input, 30 messages then 3 new: full %d chars, incremental %d chars (%.0f%% less)", nf, ni, 100*(1-float64(ni)/float64(nf)))
	if ni*3 > nf {
		t.Fatalf("incremental input %d is not much smaller than full %d", ni, nf)
	}
}

// planCatchup falls back to a full run whenever the previous summary is not a safe base.
func TestPlanCatchupFallbacks(t *testing.T) {
	now := time.Now()
	gen := now.Add(-time.Minute)
	old := now.Add(-catchupIncrMaxAge - time.Minute)
	var ms []store.Message
	for i := 0; i < 10; i++ {
		ms = append(ms, store.Message{ID: fmt.Sprintf("m%d", i), Author: store.AuthorAgent, Body: "short"})
	}
	long := append([]store.Message{}, ms...)
	for i := 0; i < 20; i++ {
		long = append(long, store.Message{ID: fmt.Sprintf("b%d", i), Author: store.AuthorAgent, Body: strings.Repeat("y", 700)})
	}
	many := append([]store.Message{}, ms...)
	for i := 0; i < catchupMsgCount+1; i++ {
		many = append(many, store.Message{ID: fmt.Sprintf("n%d", i), Author: store.AuthorAgent, Body: "s"})
	}
	same := func(c *store.Catchup) *store.Catchup { return c }
	cases := []struct {
		name   string
		mod    func(c *store.Catchup) *store.Catchup
		ms     []store.Message
		full   bool
		incr   bool
		reason string
	}{
		{"incremental", same, ms, false, true, "previous catch up"},
		{"refresh", same, ms, true, false, "refresh"},
		{"none", func(*store.Catchup) *store.Catchup { return nil }, ms, false, false, "no previous catch up"},
		{"no bullets", func(c *store.Catchup) *store.Catchup { c.Bullets = nil; return c }, ms, false, false, "no previous catch up"},
		{"old prompt", func(c *store.Catchup) *store.Catchup { c.PromptVersion = 0; return c }, ms, false, false, "older prompt version"},
		{"failed", func(c *store.Catchup) *store.Catchup { c.Status = store.CatchupError; return c }, ms, false, false, "last run failed"},
		{"too old", func(c *store.Catchup) *store.Catchup { c.GeneratedAt = &old; return c }, ms, false, false, "previous catch up too old"},
		{"drift", func(c *store.Catchup) *store.Catchup { c.IncrementalRuns = catchupIncrMaxRuns; return c }, ms, false, false, "too many incremental updates in a row"},
		{"out of window", func(c *store.Catchup) *store.Catchup { c.LastMessageID = "gone"; return c }, ms, false, false, "covered message not in the window"},
		{"nothing new", func(c *store.Catchup) *store.Catchup { c.LastMessageID = "m9"; return c }, ms, false, false, "nothing new"},
		{"many new", same, many, false, false, "too many new messages"},
		{"long new", same, long, false, false, "new messages too long"},
	}
	for _, c := range cases {
		prev := c.mod(&store.Catchup{Bullets: []string{"x"}, LastMessageID: "m6", GeneratedAt: &gen, Status: store.CatchupOK, PromptVersion: catchupPromptVersion})
		p := planCatchup(prev, c.ms, c.full, now)
		if p.incremental != c.incr || p.reason != c.reason {
			t.Errorf("%s: incremental=%v reason=%q", c.name, p.incremental, p.reason)
		}
		if p.incremental && (len(p.delta) != 3 || p.delta[0].ID != "m7") {
			t.Errorf("%s: delta %v", c.name, p.delta)
		}
	}
}
