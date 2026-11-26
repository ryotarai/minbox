package server

import (
	"context"
	"fmt"
	"log"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/ryotarai/minbox/internal/agent"
	"github.com/ryotarai/minbox/internal/store"
)

// Quiet agents: an agent sometimes ends its turn while work it started is still out (background
// subagents, a long command) and that work hangs. The agent then waits for something that never
// comes, its tasks still say "working", and nobody notices. minbox pokes it: when an agent
//
//	is alive and idle    its stored status is idle, nothing is queued for it, its mod (heard from
//	                     since the start, not stale) does not say it is working, and the stuck watch
//	                     does not flag it (stuck.go: a screen waiting for input, an API error)
//	owns working tasks   at least one open task it is assigned to has the status working (needs_you,
//	                     blocked and done do not count), and no goal of its is running or paused
//	                     (a running goal continues it; a paused one waits for the person)
//	has been quiet       no activity for idleNudgeAfter (30 minutes)
//
// minbox adds one message of its own (kind idle_nudge) to the agent's stream, linked to its first
// working task and delivered like a goal's continuation: verbatim, when the agent is idle. The person
// sees it in the stream as a small line.
//
// Activity is what the agent does through minbox: every call of the agent API except the periodic
// ones (heartbeat, the pending poll, the instructions and the tool set), which covers turns starting
// and ending, prompts, minbox tool calls (send_message, update_task, ...) including those of its
// subagents, and messages delivered to it; a (re)start of its process; and a heartbeat that reports
// background work still running (`background` > 0: Pi's minbox_subagent children, which bring their
// results back as turns of their own, so the main agent is idle while they work). Terminal output is not
// used: an idle Claude Code repaints its footer (status line, background tasks' timers) while the
// work it waits on is hung, which is exactly the case to catch.
//
// At most one nudge per quiet stretch: the next one only after new activity (the nudged turn itself
// is some) followed by another idleNudgeAfter of quiet. Left alone as well: an agent whose last turn
// the person stopped (aborted) until it moves again, one with open questions to the person, ended
// and archived agents and shells. The times are in memory: after a restart the quiet is counted from
// the server's start.
//
// The cap: after idleNudgeMax (3) nudges in a row with no real progress between them, minbox stops
// nudging the agent and flags it to the person instead: the stuck watch's banner, kind
// "unresponsive" (stuck.go). Real progress is more than the nudged turn starting and ending:
//
//	a write of the agent    send_message, create_task, update_task (the agent API's POST messages,
//	                        POST tasks, PATCH tasks/{id}, directly or through a tool call)
//	its tasks changed       the ids, statuses or ticked steps of its tasks differ from what they were
//	                        at the last nudge (whoever changed them: the agent or the person)
//	the person stepped in   a message of the person delivered to it, a prompt typed in its terminal,
//	                        a (re)start of its process
//
// Any of them starts the count over and clears the flag.
//
// An agent in a turn cannot take a prompt. One that has had no activity for idleNudgeAfter while in
// a turn (a hung tool, or a long command that calls no minbox tool) is flagged by the stuck watch,
// kind "silent", until it moves or the turn ends; nothing is sent to it.

const (
	// idleNudgeDefault: the quiet before a nudge (MINBOX_IDLE_NUDGE_S overrides it; 0 or "off" turns
	// the nudges off).
	idleNudgeDefault = 30 * time.Minute
	// idleNudgeTickMax: the watch looks at least this often (more often for shorter thresholds).
	idleNudgeTickMax = time.Minute
	// idleNudgeTasksMax: the most tasks a nudge names.
	idleNudgeTasksMax = 5
	// idleNudgeMax: nudges in a row without real progress before the agent is flagged instead.
	idleNudgeMax = 3
)

// KindIdleNudge marks minbox's message to an agent that has been quiet with working tasks (a message
// from the person's side, delivered verbatim like a goal's continuation, shown as a small note).
const KindIdleNudge = "idle_nudge"

// idleState is what the server keeps per agent for the nudges.
type idleState struct {
	active  time.Time // the agent's last activity
	nudged  time.Time // the activity whose quiet stretch was nudged already (zero: none)
	stopped bool      // the person stopped its last turn: left alone until it moves again
	// The cap: nudges sent since the last real progress, the agent's tasks (idleMark) at the last
	// one, and when it was flagged unresponsive (zero: not).
	nudges       int
	mark         string
	unresponsive time.Time
}

// idleProgressCall tells the agent API calls that are real progress: the agent's writes.
func idleProgressCall(method, path string) bool {
	switch {
	case method == "POST" && (path == "/api/agent/messages" || path == "/api/agent/tasks"):
		return true
	case method == "PATCH" && strings.HasPrefix(path, "/api/agent/tasks/"):
		return true
	}
	return false
}

// idleProgress: real progress (a write of the agent, or the person stepped in): the nudges start
// over, an unresponsive flag clears, and a new quiet stretch starts (a task the person changed may
// bring a nudge again after another quiet period).
func (s *Server) idleProgress(id string) {
	now := s.nowFn()
	s.idleMu.Lock()
	st := s.idleLocked(id)
	flagged := !st.unresponsive.IsZero()
	st.nudges, st.mark, st.unresponsive = 0, "", time.Time{}
	if now.After(st.active) {
		st.active = now
	}
	s.idleMu.Unlock()
	if flagged {
		s.stuckKick()
	}
}

// idleMark sums up an agent's tasks: ids, statuses and ticked steps and criteria.
func idleMark(tasks []store.Task) string {
	var b strings.Builder
	var steps func(ss []store.TaskStep)
	steps = func(ss []store.TaskStep) {
		for _, c := range ss {
			if c.Done {
				b.WriteByte('x')
			} else {
				b.WriteByte('.')
			}
			steps(c.Steps)
		}
	}
	sorted := slices.Clone(tasks)
	slices.SortFunc(sorted, func(x, y store.Task) int { return strings.Compare(x.ID, y.ID) })
	for _, t := range sorted {
		b.WriteString(t.ID + ":" + t.Status + ":")
		steps(t.Steps)
		steps(t.Criteria)
		b.WriteByte(';')
	}
	return b.String()
}

// idleNudgeAfterFromEnv reads the quiet period: unset, the default; 0 or "off", off (0).
func idleNudgeAfterFromEnv() time.Duration {
	v := strings.TrimSpace(os.Getenv("MINBOX_IDLE_NUDGE_S"))
	if v == "0" || strings.EqualFold(v, "off") {
		return 0
	}
	return durationFromEnv("MINBOX_IDLE_NUDGE_S", idleNudgeDefault)
}

// idleActivityCall tells the agent API calls that are the agent's activity: all but the periodic ones.
func idleActivityCall(method, path string) bool {
	switch path {
	case "/api/agent/heartbeat", "/api/agent/instructions", "/api/agent/tools":
		return false
	case "/api/agent/pending":
		return method != "GET"
	}
	return true
}

func (s *Server) idleLocked(id string) *idleState {
	st := s.idle[id]
	if st == nil {
		st = &idleState{}
		s.idle[id] = st
	}
	return st
}

// idleActive: the agent did something (now).
func (s *Server) idleActive(id string) {
	now := s.nowFn()
	s.idleMu.Lock()
	st := s.idleLocked(id)
	st.active, st.stopped = now, false
	s.idleMu.Unlock()
}

// idleStopped: the person stopped the agent's turn; no nudge until it moves again.
func (s *Server) idleStopped(id string) {
	s.idleMu.Lock()
	s.idleLocked(id).stopped = true
	s.idleMu.Unlock()
}

// runIdleNudge is the watch: a pass every tick until the server closes (or a test stops it).
func (s *Server) runIdleNudge() {
	defer close(s.idleDone)
	if s.idleNudgeAfter <= 0 {
		return
	}
	tick := max(min(idleNudgeTickMax, s.idleNudgeAfter/10), 100*time.Millisecond)
	t := time.NewTicker(tick)
	defer t.Stop()
	for {
		select {
		case <-s.closing:
			return
		case <-s.idleStop:
			return
		case <-t.C:
		}
		s.idlePass(context.Background())
	}
}

// idlePass nudges every agent that has been quiet long enough with working tasks.
func (s *Server) idlePass(ctx context.Context) {
	if s.idleNudgeAfter <= 0 {
		return
	}
	sessions, err := s.store.SessionRows(ctx)
	if err != nil {
		return
	}
	oldest, err := s.store.OldestUndelivered(ctx)
	if err != nil {
		return
	}
	now := s.nowFn()
	live := map[string]bool{}
	for i := range sessions {
		sess := &sessions[i]
		live[sess.ID] = true
		// Chief runs only when the person writes to it: never nudged.
		if sess.Kind == store.KindShell || sess.ArchivedAt != nil || sess.Role == store.RoleChief {
			continue
		}
		s.idleMu.Lock()
		var st idleState
		if p := s.idle[sess.ID]; p != nil {
			st = *p
		}
		s.idleMu.Unlock()
		// After a nudge: its tasks changed (the agent or the person) is real progress.
		if st.nudges > 0 {
			if tasks, err := s.store.ListTasks(ctx, store.TaskQuery{SessionID: sess.ID}); err == nil && idleMark(tasks) != st.mark {
				s.idleProgress(sess.ID)
			}
		}
		if sess.Status != store.StatusIdle || !oldest[sess.ID].IsZero() {
			continue
		}
		active := st.active
		if active.Before(s.startedAt) {
			active = s.startedAt // nothing heard since this server started: counted from its start
		}
		if st.stopped || now.Sub(active) < s.idleNudgeAfter || (!st.nudged.IsZero() && !active.After(st.nudged)) {
			continue
		}
		s.idleNudge(ctx, sess, active)
	}
	s.idleMu.Lock()
	for id := range s.idle {
		if !live[id] {
			delete(s.idle, id)
		}
	}
	s.idleMu.Unlock()
}

// idleNudge checks the rest of the conditions on a quiet agent and sends it the nudge. active: the
// activity its quiet stretch started from (recorded as nudged once the nudge is sent).
func (s *Server) idleNudge(ctx context.Context, sess *store.Session, active time.Time) {
	if !s.modConfirmsIdle(sess.ID) {
		return
	}
	s.stuckMu.Lock()
	stuck := s.stuck[sess.ID] != nil && s.stuck[sess.ID].kind != ""
	s.stuckMu.Unlock()
	if stuck {
		return
	}
	tasks, err := s.store.ListTasks(ctx, store.TaskQuery{SessionID: sess.ID})
	if err != nil {
		return
	}
	var working []store.Task
	for _, t := range tasks {
		if t.Kind == store.KindGoal && goalAgent(&t) == sess.ID && (t.Auto.State == store.AutoRunning || t.Auto.State == store.AutoPaused) {
			return // a running goal continues the agent; a paused one waits for the person
		}
		if t.Status == store.TaskWorking && assignedTo(&t, sess.ID) {
			working = append(working, t)
		}
	}
	if len(working) == 0 {
		return
	}
	// The derived counts: a message just queued, or a question waiting on the person.
	full, err := s.store.GetSession(ctx, sess.ID)
	if err != nil || full.Status != store.StatusIdle || full.Undelivered > 0 || full.OpenQuestions > 0 {
		return
	}
	stream, err := s.store.StreamThread(ctx, sess.ID)
	if err != nil {
		return
	}
	// Recorded before the message goes out: a pass that overlaps (none should) sends nothing more.
	s.idleMu.Lock()
	st := s.idleLocked(sess.ID)
	if st.active.After(active) || st.stopped || st.nudged.Equal(active) {
		s.idleMu.Unlock()
		return // it moved meanwhile
	}
	st.nudged = active
	if st.nudges >= idleNudgeMax {
		// The cap: no progress after the last nudges; flag it to the person instead (stuck.go).
		flag := st.unresponsive.IsZero()
		if flag {
			st.unresponsive = s.nowFn()
		}
		s.idleMu.Unlock()
		if flag {
			log.Printf("idle nudge: session=%s unresponsive after %d nudges", sess.ID, idleNudgeMax)
			s.stuckKick()
		}
		return
	}
	st.nudges++
	st.mark = idleMark(tasks)
	s.idleMu.Unlock()
	quiet := s.nowFn().Sub(active)
	body := localNames(agent.Must(sess.Agent).Tools().Prefix, idleNudgeText(working, quiet))
	msg, err := s.store.AddMessage(ctx, stream, store.NewMessage{Author: store.AuthorUser, Body: body, Kind: KindIdleNudge})
	if err != nil {
		log.Printf("idle nudge: session=%s: %v", sess.ID, err)
		return
	}
	_, _ = s.store.LinkMessages(ctx, working[0].ID, []string{msg.ID}, store.LinkAuto)
	log.Printf("idle nudge: session=%s quiet=%s tasks=%d", sess.ID, quiet.Round(time.Second), len(working))
	s.publishThread(sess.ID, stream)
	s.publishTasks()
	s.wakePending(sess.ID)
}

// assignedTo: the session is the task's assigned agent.
func assignedTo(t *store.Task, id string) bool {
	for _, a := range t.Agents {
		if a.SessionID == id && a.Role == store.RoleAssigned {
			return true
		}
	}
	return false
}

// idleNudgeText is the turn text of the nudge (tool names unprefixed; localNames adds the prefix).
func idleNudgeText(working []store.Task, quiet time.Duration) string {
	var b strings.Builder
	n := len(working)
	what := fmt.Sprintf("task %s \"%s\" is", working[0].ID, squash(working[0].Title))
	if n > 1 {
		what = fmt.Sprintf("%d of your tasks are", n)
	}
	fmt.Fprintf(&b, "minbox: no activity from you for %s while %s working.\n", quietText(quiet), what)
	if n > 1 {
		for i, t := range working {
			if i == idleNudgeTasksMax {
				fmt.Fprintf(&b, "- and %d more\n", n-i)
				break
			}
			fmt.Fprintf(&b, "- %s \"%s\"\n", t.ID, squash(t.Title))
		}
	}
	b.WriteString("If you are waiting on background work (subagents, commands), check whether it is still progressing and act on it; otherwise carry on, or set each task's real status (needs_you / blocked / done) with update_task or send_message's task_status.")
	return b.String()
}

// quietText says a quiet period in whole minutes ("30 minutes"), or seconds under a minute.
func quietText(d time.Duration) string {
	if d < time.Minute {
		return spanText(d.Truncate(time.Second))
	}
	return spanText(d.Truncate(time.Minute))
}
