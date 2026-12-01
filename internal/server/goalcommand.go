package server

import (
	"context"
	"fmt"
	"regexp"
	"strings"

	"github.com/ryotarai/minbox/internal/store"
)

// The /goal command: a reply that starts with "/goal" (any case, at the very start) sets a goal for
// the agent it is written to instead of being plain words. Everything after "/goal" is the goal, free
// text kept as written (several lines are fine): its first line, shortened, is the goal's title, and
// the whole text is its detail when it says more. There is no "done when" list to write: the goal is
// done when what its text says is satisfied, which the agent judges; it then reports with
// send_message task_status done (that sets the goal done and ends its run). The agent gets a message
// with the whole text and those instructions. "\/goal" sends the text "/goal…" instead. Design:
// docs/v3/redesign.md §12.

// goalCommandRe matches "/goal" at the very start, alone or followed by white space.
var goalCommandRe = regexp.MustCompile(`(?i)^/goal(?:\s|$)`)

// escapedGoalRe matches "\/goal" at the very start (the text "/goal…" is sent as words).
var escapedGoalRe = regexp.MustCompile(`(?i)^\\/goal(?:\s|$)`)

// goalCommand is a parsed /goal: its title (the first line, shortened) and its whole text.
type goalCommand struct {
	Title string
	Text  string
}

// goalTitleMax is how long a goal's title may be (in characters) before it is cut at a word.
const goalTitleMax = 80

// splitGoal looks at the person's words (not trimmed: a leading space means a normal message).
// kind is "goal" for "/goal …", "escaped" for "\/goal…" (rest is the text without the backslash),
// "" otherwise.
func splitGoal(words string) (kind, rest string) {
	switch {
	case escapedGoalRe.MatchString(words):
		return "escaped", words[1:]
	case goalCommandRe.MatchString(words):
		return "goal", words[len("/goal"):]
	}
	return "", words
}

// parseGoalCommand reads the text after "/goal": the whole text (trimmed, its lines kept as written)
// is the goal; its first line, on one line and cut to goalTitleMax, is the title.
func parseGoalCommand(rest string) goalCommand {
	text := strings.TrimSpace(strings.ReplaceAll(rest, "\r\n", "\n"))
	first, _, _ := strings.Cut(text, "\n")
	return goalCommand{Title: shortTitle(oneLineText(first), goalTitleMax), Text: text}
}

// shortTitle cuts s to at most max characters (at a word when one ends in its second half) and
// ends it with "…".
func shortTitle(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	cut := string(r[:max-1])
	if i := strings.LastIndex(cut, " "); i > len(cut)/2 {
		cut = cut[:i]
	}
	return strings.TrimRight(cut, " ,.;:") + "…"
}

func oneLineText(s string) string { return strings.Join(strings.Fields(s), " ") }

// goalDoneWhen tells the agent when a goal without "done when" criteria is done, and what to do then.
const goalDoneWhen = "The goal is done when what it says is satisfied or complete: you judge that. When it is, or it cannot be reached, report with send_message task_status done (that sets the goal done and ends its run)."

// goalSetPrompt is what the agent reads for the person's /goal: the goal's whole text, the task that
// serves it, and how to pursue it and end it (the same tools as a goal's run).
func goalSetPrompt(g *store.Task, text string, served *store.Task) string {
	var b strings.Builder
	fmt.Fprintf(&b, "I set you a goal (minbox goal %s):\n\n%s\n", g.ID, text)
	if served != nil {
		fmt.Fprintf(&b, "\nThe task %s (%s) serves it.\n", served.ID, served.Title)
	}
	b.WriteString("\nPursue it now. " + goalDoneWhen + " Tie the tasks that serve it to it (goal_id). If you need the person, ask with send_message `requests`. Report progress with send_message (task_id: the goal or its task).")
	return b.String()
}

// setGoalFromReply creates the goal of a /goal reply for the agent sessionID: in the agent's
// project, assigned to it. Written from a task's view (fromTask), that task serves the new goal
// when it is a task (not a goal) of the same project that serves no goal yet. It returns the goal
// and what the agent reads.
func (s *Server) setGoalFromReply(ctx context.Context, sessionID, fromTask string, gc goalCommand) (*store.Task, string, error) {
	sess, err := s.store.GetSession(ctx, sessionID)
	if err != nil {
		return nil, "", err
	}
	kind := store.KindGoal
	f := store.TaskFields{Title: &gc.Title, Kind: &kind}
	if gc.Text != gc.Title {
		f.Detail = &gc.Text // the whole text, when the title does not say it all
	}
	g, err := s.store.CreateTask(ctx, sess.ProjectID, "", f)
	if err != nil {
		return nil, "", err
	}
	_, _ = s.store.AddTaskAgent(ctx, g.ID, sessionID, store.RoleAssigned)
	var served *store.Task
	if fromTask != "" {
		if t, err := s.store.GetTask(ctx, fromTask); err == nil && t.Kind != store.KindGoal && t.ParentID == "" && t.ProjectID == g.ProjectID {
			pid := g.ID
			if u, err := s.store.UpdateTask(ctx, t.ID, "", store.TaskFields{ParentID: &pid}); err == nil {
				served = u
			}
		}
	}
	if gg, err := s.store.GetTask(ctx, g.ID); err == nil {
		g = gg
	}
	return g, goalSetPrompt(g, gc.Text, served), nil
}
