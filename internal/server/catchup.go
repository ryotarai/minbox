package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ryotarai/minbox/internal/agent"
	"github.com/ryotarai/minbox/internal/store"
)

// Catch up: a short summary (1-4 bullet lines, key points in bold) of where an agent's stream or a
// task stands, written by the helper agent (helperPlan: Claude Code with Haiku, else Pi or OpenCode)
// from the target's recent messages and stored server-side, so every client shows the same one.
// See docs/api-contract.md ("Catch up").
//
// Design: a client that shows the pane calls POST /api/v3/catchup/watch every ~30 s while it is
// visible; a target watched in the last catchupWatchTTL is "watched". A poll (catchupPoll) looks at
// the watched targets only: when the newest message is not the one the stored summary (or its last
// failed run) covers, the target waits for the messages to settle — no new message for catchupQuiet,
// or catchupMaxWait since the first unsummarized one was seen — and then is summarized once. One run
// per target at a time, catchupParallel runs at most overall. POST /api/v3/catchup/refresh runs one
// at once. Each run's start and end publishes SSE {type: "catchup"} (session_id for an agent's
// stream, thread_id "task:<id>" for a task, as the task suggestions' event).
//
// Input size: a run builds on the stored summary when it can (planCatchup): the prompt then carries
// the previous bullets, the requests answered since and only the messages after the one they cover,
// and asks for the updated full catch up. The first run, Refresh, a failed or old previous one, one
// written by an older prompt version, a long delta and every catchupIncrMaxRuns-th run are full.

const (
	catchupQuiet       = 20 * time.Second
	catchupMaxWait     = 2 * time.Minute
	catchupWatchTTL    = 60 * time.Second
	catchupPoll        = 2 * time.Second
	catchupParallel    = 2
	catchupRunTimeout  = 60 * time.Second
	catchupMsgCount    = 30    // messages in the prompt (newest)
	catchupMsgLen      = 800   // runes per message
	catchupPromptChars = 12000 // runes of messages in the prompt, newest kept
	catchupReqCount    = 5     // open requests in the prompt
	catchupMaxBullets  = 4
	catchupBulletLen   = 140 // runes per bullet

	// Incremental updates (planCatchup): the prompt version stored with the bullets (bump it when the
	// prompt or the schema changes: the next run is then full), the oldest previous catch up to build
	// on, and the incremental updates in a row before a full run again.
	catchupPromptVersion = 2
	catchupIncrMaxAge    = 6 * time.Hour
	catchupIncrMaxRuns   = 8
)

// catchupDebug (MINBOX_DEBUG set): log each run's mode and input size.
var catchupDebug = os.Getenv("MINBOX_DEBUG") != ""

const catchupSystemPrompt = "You write a very short catch-up summary of where a person's work with their coding agent stands. Output only JSON matching the schema."

const catchupSchema = `{"type":"object","properties":{` +
	`"bullets":{"type":"array","minItems":1,"maxItems":4,"items":{"type":"string","maxLength":140}}},` +
	`"required":["bullets"],"additionalProperties":false}`

// API statuses.
const (
	catchupFresh       = "fresh"
	catchupStale       = "stale"
	catchupGenerating  = "generating"
	catchupUnavailable = "unavailable"
	catchupErr         = "error"
)

type catchupKey struct{ kind, id string }

// catchupTarget is a watched target's debounce state.
type catchupTarget struct {
	watchedAt    time.Time
	seenLatest   string    // the newest message id the last poll saw
	changedAt    time.Time // when that newest message arrived (at the latest, when it was seen)
	pendingSince time.Time // when an unsummarized message was first seen (zero: none)
}

// catchupSvc keeps the watches, the debounce and the runs.
type catchupSvc struct {
	s *Server
	// run turns a prompt into the helper's answer (the envelope parseCatchup reads). Tests replace it.
	run func(ctx context.Context, prompt string) ([]byte, error)
	now func() time.Time
	// manual (tests): the background poll does nothing; the test calls tick.
	manual atomic.Bool

	quiet, maxWait, watchTTL, timeout time.Duration

	mu       sync.Mutex
	targets  map[catchupKey]*catchupTarget
	inflight map[catchupKey]bool
	sem      chan struct{}
	wg       sync.WaitGroup // the runs (tests wait for them)
	tickMu   sync.Mutex
}

func newCatchupSvc(s *Server) *catchupSvc {
	c := &catchupSvc{s: s, now: time.Now, quiet: catchupQuiet, maxWait: catchupMaxWait, watchTTL: catchupWatchTTL, timeout: catchupRunTimeout,
		targets: map[catchupKey]*catchupTarget{}, inflight: map[catchupKey]bool{}, sem: make(chan struct{}, catchupParallel)}
	c.run = func(ctx context.Context, prompt string) ([]byte, error) {
		return s.runHelper(ctx, "haiku", catchupSystemPrompt, catchupSchema, prompt)
	}
	return c
}

// runCatchups polls the watched targets until the server closes.
func (s *Server) runCatchups() {
	tk := time.NewTicker(catchupPoll)
	defer tk.Stop()
	for {
		select {
		case <-s.closing:
			return
		case <-tk.C:
			if !s.catchup.manual.Load() {
				s.catchup.tick()
			}
		}
	}
}

// watch marks a target as shown by a client now.
func (c *catchupSvc) watch(k catchupKey) {
	c.mu.Lock()
	defer c.mu.Unlock()
	t := c.targets[k]
	if t == nil {
		t = &catchupTarget{}
		c.targets[k] = t
	}
	t.watchedAt = c.now()
}

func (c *catchupSvc) generating(k catchupKey) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.inflight[k]
}

// latest is the newest message the summary would cover (nil: none).
func (c *catchupSvc) latest(ctx context.Context, k catchupKey) (*store.Message, error) {
	ms, err := c.messages(ctx, k)
	if err != nil || len(ms) == 0 {
		return nil, err
	}
	return &ms[len(ms)-1], nil
}

// messages are the target's recent messages, minbox's own requests to the agent left out.
func (c *catchupSvc) messages(ctx context.Context, k catchupKey) ([]store.Message, error) {
	var ms []store.Message
	var err error
	if k.kind == store.CatchupTask {
		ms, err = c.s.store.RecentTaskMessages(ctx, k.id, 2*catchupMsgCount)
	} else {
		ms, err = c.s.store.RecentSessionMessages(ctx, k.id, 2*catchupMsgCount)
	}
	if err != nil {
		return nil, err
	}
	return helpMessages(ms), nil
}

// tick is one poll: each watched target that has unsummarized messages, settled, is summarized.
func (c *catchupSvc) tick() {
	c.tickMu.Lock()
	defer c.tickMu.Unlock()
	ctx := context.Background()
	c.mu.Lock()
	keys := make([]catchupKey, 0, len(c.targets))
	now := c.now()
	for k, t := range c.targets {
		if now.Sub(t.watchedAt) > c.watchTTL {
			delete(c.targets, k) // nobody shows it: no runs (a run going on finishes)
			continue
		}
		keys = append(keys, k)
	}
	c.mu.Unlock()
	for _, k := range keys {
		latest, err := c.latest(ctx, k)
		if err != nil {
			log.Printf("catchup %s %s: %v", k.kind, k.id, err)
			continue
		}
		var covered bool
		if latest == nil {
			covered = true
		} else if cu, err := c.s.store.GetCatchup(ctx, k.kind, k.id); err == nil {
			covered = cu.LastMessageID == latest.ID || cu.AttemptedMessageID == latest.ID
		}
		c.mu.Lock()
		t := c.targets[k]
		if t == nil {
			c.mu.Unlock()
			continue
		}
		now := c.now()
		if covered {
			t.pendingSince = time.Time{}
			t.seenLatest = ""
			c.mu.Unlock()
			continue
		}
		if latest.ID != t.seenLatest {
			// Seen arriving: its quiet starts now. Found when the pane opens (or after a run): it
			// arrived at its own time, so messages that settled long ago are summarized at once.
			first := t.seenLatest == ""
			t.seenLatest = latest.ID
			t.changedAt = now
			if first && latest.CreatedAt.Before(now) {
				t.changedAt = latest.CreatedAt
			}
		}
		if t.pendingSince.IsZero() {
			t.pendingSince = now
		}
		due := now.Sub(t.changedAt) >= c.quiet || now.Sub(t.pendingSince) >= c.maxWait
		c.mu.Unlock()
		if due {
			c.start(k, false)
		}
	}
}

// start runs a summary of k unless one is running; it reports whether it started one. full: a full
// regeneration (Refresh), else incremental when the stored summary allows it (planCatchup).
func (c *catchupSvc) start(k catchupKey, full bool) bool {
	c.mu.Lock()
	if c.inflight[k] {
		c.mu.Unlock()
		return false
	}
	c.inflight[k] = true
	c.wg.Add(1)
	c.mu.Unlock()
	c.publish(k)
	go func() {
		defer c.wg.Done()
		c.generate(k, full)
		c.mu.Lock()
		delete(c.inflight, k)
		if t := c.targets[k]; t != nil {
			t.pendingSince = time.Time{}
			t.seenLatest = ""
		}
		c.mu.Unlock()
		c.publish(k)
	}()
	return true
}

func (c *catchupSvc) publish(k catchupKey) {
	if k.kind == store.CatchupTask {
		c.s.hub.publish(Event{Type: "catchup", ThreadID: "task:" + k.id})
		return
	}
	c.s.hub.publish(Event{Type: "catchup", SessionID: k.id})
}

// generate runs the helper for k's current messages and stores the outcome. full: a full
// regeneration even when an incremental update would do (Refresh).
func (c *catchupSvc) generate(k catchupKey, full bool) {
	ctx, cancel := context.WithTimeout(context.Background(), c.timeout)
	defer cancel()
	ms, err := c.messages(ctx, k)
	if err != nil {
		log.Printf("catchup %s %s: %v", k.kind, k.id, err)
		return
	}
	if len(ms) == 0 {
		return
	}
	last := ms[len(ms)-1]
	prev, gerr := c.s.store.GetCatchup(ctx, k.kind, k.id)
	if gerr != nil {
		prev = nil
	}
	plan := planCatchup(prev, ms, full, c.now())
	prompt, err := c.prompt(ctx, k, ms, plan)
	if err != nil {
		log.Printf("catchup %s %s: %v", k.kind, k.id, err)
		return
	}
	if catchupDebug {
		log.Printf("debug: catchup %s %s: mode=%s (%s), %d new message(s), %d input chars", k.kind, k.id, plan.mode(), plan.reason,
			len(plan.delta), len([]rune(prompt)))
	}
	var bullets []string
	select {
	case c.sem <- struct{}{}:
		var out []byte
		out, err = c.run(ctx, prompt)
		<-c.sem
		if err == nil && ctx.Err() != nil {
			err = errors.New("the coding agent took too long")
		}
		if err == nil {
			bullets, err = parseCatchup(out)
		}
	case <-ctx.Done():
		err = errors.New("timed out waiting for a free slot")
	}
	sctx := context.Background()
	cu, gerr := c.s.store.GetCatchup(sctx, k.kind, k.id)
	if gerr != nil {
		cu = &store.Catchup{TargetKind: k.kind, TargetID: k.id, Bullets: []string{}}
	}
	now := c.now()
	cu.AttemptedMessageID, cu.UpdatedAt = last.ID, now
	switch {
	case err == nil:
		covered := last.CreatedAt
		cu.Bullets, cu.LastMessageID, cu.Status, cu.Error, cu.GeneratedAt = bullets, last.ID, store.CatchupOK, "", &now
		cu.CoveredAt, cu.PromptVersion, cu.IncrementalRuns = &covered, catchupPromptVersion, 0
		if plan.incremental {
			cu.IncrementalRuns = plan.prev.IncrementalRuns + 1
		}
	case errors.Is(err, agent.ErrNoneInstalled):
		cu.Status, cu.Error = store.CatchupUnavailable, "no coding agent is installed"
	default:
		cu.Status, cu.Error = store.CatchupError, truncRunes(err.Error(), 200)
	}
	if err := c.s.store.PutCatchup(sctx, *cu); err != nil {
		log.Printf("catchup %s %s: %v", k.kind, k.id, err)
	}
}

// ---- incremental or full ----

// catchupPlan: how a run builds its prompt. incremental: the previous bullets plus only the messages
// after the one they cover (delta); else the newest messages, as a first summary.
type catchupPlan struct {
	incremental bool
	reason      string // why this mode (debug log, tests)
	prev        *store.Catchup
	delta       []store.Message
}

func (p catchupPlan) mode() string {
	if p.incremental {
		return "incremental"
	}
	return "full"
}

// planCatchup picks incremental when the stored summary is a good base: written by a successful run
// of this prompt version, recently, after fewer than catchupIncrMaxRuns incremental updates in a row
// (so drift is reset now and then), its covered message still in the window ms, and the messages
// after it within the caps of a full prompt. Else, and on Refresh (full), a full run.
func planCatchup(prev *store.Catchup, ms []store.Message, full bool, now time.Time) catchupPlan {
	fullPlan := func(reason string) catchupPlan { return catchupPlan{reason: reason} }
	switch {
	case full:
		return fullPlan("refresh")
	case prev == nil || len(prev.Bullets) == 0 || prev.LastMessageID == "" || prev.GeneratedAt == nil:
		return fullPlan("no previous catch up")
	case prev.PromptVersion != catchupPromptVersion:
		return fullPlan("older prompt version")
	case prev.Status != store.CatchupOK:
		return fullPlan("last run failed")
	case now.Sub(*prev.GeneratedAt) > catchupIncrMaxAge:
		return fullPlan("previous catch up too old")
	case prev.IncrementalRuns >= catchupIncrMaxRuns:
		return fullPlan("too many incremental updates in a row")
	}
	at := -1
	for i, m := range ms {
		if m.ID == prev.LastMessageID {
			at = i
		}
	}
	if at < 0 {
		return fullPlan("covered message not in the window")
	}
	delta := ms[at+1:]
	switch {
	case len(delta) == 0:
		return fullPlan("nothing new")
	case len(delta) > catchupMsgCount:
		return fullPlan("too many new messages")
	case len([]rune(helpTranscript(delta, len(delta), catchupMsgLen, 1<<30))) > catchupPromptChars:
		return fullPlan("new messages too long")
	}
	return catchupPlan{incremental: true, reason: "previous catch up", prev: prev, delta: delta}
}

// ---- prompt ----

const catchupRules = "Write 1 to 4 bullets (fewer is better), each one short line (at most about 120 characters), no bullet markers, no headings. " +
	"Cover: what was done or decided, the current state, and what is waiting on the PERSON (open requests, questions), if anything. " +
	"Put the key words of each line in **bold** (one or two short phrases per line, not the whole line). " +
	"Prefer the newest state over history; leave out greetings, thanks and minor detail. " +
	"Write in the language the PERSON used above (if they wrote nothing, the agent's language).\n"

// prompt: what the target is now (task status and checklist, open requests), then either its newest
// messages (who said what) within catchupPromptChars (full), or the previous catch-up, the requests
// answered since and only the newer messages (incremental), then the instruction.
func (c *catchupSvc) prompt(ctx context.Context, k catchupKey, ms []store.Message, plan catchupPlan) (string, error) {
	var b strings.Builder
	q := store.RequestQuery{Status: store.RequestOpen, LiveOnly: true}
	if k.kind == store.CatchupTask {
		t, err := c.s.store.GetTask(ctx, k.id)
		if err != nil {
			return "", err
		}
		b.WriteString("Task: " + truncRunes(t.Title, 200) + " (status: " + t.Status + ")\n")
		if t.Summary != "" {
			b.WriteString("Task summary: " + truncRunes(t.Summary, 300) + "\n")
		}
		if n := len(t.Steps); n > 0 {
			done := 0
			for _, st := range t.Steps {
				if st.Done {
					done++
				}
			}
			b.WriteString(fmt.Sprintf("Checklist: %d of %d steps done\n", done, n))
		}
		q.TaskID = k.id
	} else {
		sess, err := c.s.store.GetSession(ctx, k.id)
		if err != nil {
			return "", err
		}
		b.WriteString("Agent: " + truncRunes(sess.Name, 100) + "\n")
		q.SessionID = k.id
	}
	if rs, err := c.s.store.ListRequests(ctx, q); err == nil && len(rs) > 0 {
		b.WriteString("Open requests to the person (waiting for an answer):\n")
		writeCatchupRequests(&b, rs)
	}
	if !plan.incremental {
		b.WriteString("\n")
		b.WriteString(catchupMessages(ms))
		b.WriteString("Instruction: write a catch-up for the PERSON, who comes back to this and wants to know at a glance where things stand. " + catchupRules)
		return b.String(), nil
	}
	since := plan.prev.CoveredAt
	if since == nil {
		since = plan.prev.GeneratedAt
	}
	aq := q
	aq.Status = store.RequestAnswered
	if rs, err := c.s.store.ListRequests(ctx, aq); err == nil {
		var answered []store.Request
		for _, r := range rs {
			if r.AnsweredAt != nil && r.AnsweredAt.After(*since) {
				answered = append(answered, r)
			}
		}
		if len(answered) > 0 {
			b.WriteString("Requests the person answered since the previous catch-up:\n")
			writeCatchupRequests(&b, answered)
		}
	}
	b.WriteString("\nThe previous catch-up (written " + plan.prev.GeneratedAt.UTC().Format(time.RFC3339) + ", covering the messages up to then):\n")
	for _, bl := range plan.prev.Bullets {
		b.WriteString("  - " + bl + "\n")
	}
	b.WriteString("\nNew messages since the previous catch-up" +
		strings.TrimPrefix(helpTranscript(plan.delta, len(plan.delta), catchupMsgLen, catchupPromptChars), "Messages"))
	b.WriteString("Instruction: update the previous catch-up for the PERSON, who comes back to this and wants to know at a glance where things stand. " +
		"Return the UPDATED full catch-up, not only what changed: keep the points that are still true, drop the ones the new messages made stale " +
		"(done, answered, superseded), and fold the new facts in. " + catchupRules)
	return b.String(), nil
}

// writeCatchupRequests lists requests' titles, at most catchupReqCount.
func writeCatchupRequests(b *strings.Builder, rs []store.Request) {
	for i, r := range rs {
		if i == catchupReqCount {
			b.WriteString("  … and more\n")
			break
		}
		b.WriteString("  - " + truncRunes(firstNonEmpty(r.Title, r.Command), 150) + "\n")
	}
}

// catchupMessages renders the newest messages (oldest first) within the count and size caps.
func catchupMessages(ms []store.Message) string {
	return helpTranscript(ms, catchupMsgCount, catchupMsgLen, catchupPromptChars)
}

// helpTranscript renders the newest count messages (oldest first), each cut at msgLen runes and all of
// them within total runes (newest kept), as the helper prompts (Catch up, agent profiles) read them.
func helpTranscript(ms []store.Message, count, msgLen, total int) string {
	if len(ms) > count {
		ms = ms[len(ms)-count:]
	}
	var parts []string
	used := 0
	for i := len(ms) - 1; i >= 0; i-- {
		m := ms[i]
		who, body := "AGENT", m.Body
		if m.Author == store.AuthorUser {
			who = "PERSON"
			if m.Words != "" {
				body = m.Words
			}
		}
		p := "[" + who + "]\n" + truncRunes(strings.TrimSpace(body), msgLen) + "\n\n"
		n := len([]rune(p))
		if used+n > total && len(parts) > 0 {
			break
		}
		used += n
		parts = append(parts, p)
	}
	var b strings.Builder
	b.WriteString("Messages between the person and their coding agent (oldest first):\n\n")
	for i := len(parts) - 1; i >= 0; i-- {
		b.WriteString(parts[i])
	}
	return b.String()
}

// ---- result parsing ----

// parseCatchup reads the helper's envelope (structured_output, else the result string as the same
// JSON) and cleans the bullets: list markers and line breaks removed, empty and duplicate ones
// dropped, each capped at catchupBulletLen runes (an unclosed ** left by the cut is removed), at
// most catchupMaxBullets. No bullet is an error.
func parseCatchup(out []byte) ([]string, error) {
	var env struct {
		IsError          bool            `json:"is_error"`
		Subtype          string          `json:"subtype"`
		Result           string          `json:"result"`
		StructuredOutput json.RawMessage `json:"structured_output"`
	}
	if err := json.Unmarshal(bytes.TrimSpace(out), &env); err != nil {
		return nil, errors.New("the helper printed no JSON")
	}
	if env.IsError {
		return nil, errors.New("the helper reported an error: " + truncRunes(firstNonEmpty(env.Result, env.Subtype), 120))
	}
	raw := []byte(env.StructuredOutput)
	if len(raw) == 0 || string(raw) == "null" {
		raw = []byte(env.Result)
	}
	var body struct {
		Bullets []json.RawMessage `json:"bullets"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		return nil, errors.New("the helper's answer was not the expected JSON")
	}
	out2 := []string{}
	seen := map[string]bool{}
	for _, rb := range body.Bullets {
		var s string
		if json.Unmarshal(rb, &s) != nil {
			continue
		}
		s = cleanBullet(s)
		if s == "" || seen[strings.ToLower(s)] {
			continue
		}
		seen[strings.ToLower(s)] = true
		out2 = append(out2, s)
		if len(out2) == catchupMaxBullets {
			break
		}
	}
	if len(out2) == 0 {
		return nil, errors.New("the helper wrote no summary")
	}
	return out2, nil
}

func cleanBullet(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	for _, p := range []string{"- ", "* ", "• ", "・"} {
		s = strings.TrimSpace(strings.TrimPrefix(s, p))
	}
	if s == "" {
		return ""
	}
	if len([]rune(s)) > catchupBulletLen {
		s = string([]rune(s)[:catchupBulletLen-1])
		if strings.Count(s, "**")%2 == 1 {
			i := strings.LastIndex(s, "**")
			s = s[:i] + s[i+2:]
		}
		s = strings.TrimSpace(s) + "…"
	}
	return s
}

// ---- API ----

// CatchupState is the API's answer.
type CatchupState struct {
	Target          map[string]string `json:"target"` // {kind: "session"|"task", id}
	Bullets         []string          `json:"bullets"`
	Status          string            `json:"status"` // fresh | stale | generating | unavailable | error
	Stale           bool              `json:"stale"`  // newer messages than the bullets cover
	Generating      bool              `json:"generating"`
	Error           string            `json:"error,omitempty"`
	LastMessageID   string            `json:"last_message_id"`   // the newest message the bullets cover
	LatestMessageID string            `json:"latest_message_id"` // the target's newest message
	UpdatedAt       *time.Time        `json:"updated_at"`        // when the bullets were written
	CheckedAt       *time.Time        `json:"checked_at"`        // the last run's end (failed or not)
}

// catchupTarget reads the target from ?session= / ?task= or the JSON body's session / task, and
// checks that it exists (404 otherwise).
func (s *Server) catchupTargetOf(w http.ResponseWriter, r *http.Request) (catchupKey, bool) {
	sid, tid := r.URL.Query().Get("session"), r.URL.Query().Get("task")
	if sid == "" && tid == "" && r.Method == http.MethodPost && r.Body != nil {
		var body struct {
			Session string `json:"session"`
			Task    string `json:"task"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err == nil {
			sid, tid = body.Session, body.Task
		}
	}
	if (sid == "") == (tid == "") {
		httpError(w, 400, "give one of session or task")
		return catchupKey{}, false
	}
	if tid != "" {
		if _, err := s.store.GetTask(r.Context(), tid); err != nil {
			storeError(w, err)
			return catchupKey{}, false
		}
		return catchupKey{store.CatchupTask, tid}, true
	}
	if _, err := s.store.GetSession(r.Context(), sid); err != nil {
		storeError(w, err)
		return catchupKey{}, false
	}
	return catchupKey{store.CatchupSession, sid}, true
}

func (s *Server) catchupState(ctx context.Context, k catchupKey) (CatchupState, error) {
	st := CatchupState{Target: map[string]string{"kind": k.kind, "id": k.id}, Bullets: []string{}}
	latest, err := s.catchup.latest(ctx, k)
	if err != nil {
		return st, err
	}
	if latest != nil {
		st.LatestMessageID = latest.ID
	}
	var cu *store.Catchup
	if c, err := s.store.GetCatchup(ctx, k.kind, k.id); err == nil {
		cu = c
		st.Bullets, st.LastMessageID, st.UpdatedAt = c.Bullets, c.LastMessageID, c.GeneratedAt
		checked := c.UpdatedAt
		st.CheckedAt = &checked
	} else if !errors.Is(err, store.ErrNotFound) {
		return st, err
	}
	st.Stale = st.LatestMessageID != "" && st.LastMessageID != st.LatestMessageID
	st.Generating = s.catchup.generating(k)
	switch {
	case st.Generating:
		st.Status = catchupGenerating
	case cu != nil && cu.Status == store.CatchupUnavailable:
		st.Status, st.Error = catchupUnavailable, cu.Error
	case cu != nil && cu.Status == store.CatchupError && cu.AttemptedMessageID == st.LatestMessageID:
		st.Status, st.Error = catchupErr, cu.Error
	case st.Stale:
		st.Status = catchupStale
	default:
		st.Status = catchupFresh
	}
	return st, nil
}

func (s *Server) writeCatchup(w http.ResponseWriter, r *http.Request, k catchupKey) {
	st, err := s.catchupState(r.Context(), k)
	if err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, 200, st)
}

// GET /api/v3/catchup?session=<id> | ?task=<id>: the stored summary and its state.
func (s *Server) v3Catchup(w http.ResponseWriter, r *http.Request) {
	k, ok := s.catchupTargetOf(w, r)
	if !ok {
		return
	}
	s.writeCatchup(w, r, k)
}

// POST /api/v3/catchup/watch {session|task} (or the same query): the client shows the target's pane;
// call it every ~30 s while it is visible. Answers as GET.
func (s *Server) v3CatchupWatch(w http.ResponseWriter, r *http.Request) {
	k, ok := s.catchupTargetOf(w, r)
	if !ok {
		return
	}
	s.catchup.watch(k)
	s.writeCatchup(w, r, k)
}

// POST /api/v3/catchup/refresh {session|task}: summarize now (no debounce; a run going on is kept),
// always a full regeneration: the person asks because the summary looks wrong or old, so it is not
// built on the previous one.
// It also counts as a watch. Answers as GET (status generating when a run started).
func (s *Server) v3CatchupRefresh(w http.ResponseWriter, r *http.Request) {
	k, ok := s.catchupTargetOf(w, r)
	if !ok {
		return
	}
	s.catchup.watch(k)
	if latest, err := s.catchup.latest(r.Context(), k); err == nil && latest != nil {
		s.catchup.start(k, true)
	}
	s.writeCatchup(w, r, k)
}
