package server

import (
	"context"
	"fmt"
	"regexp"
	"strings"

	"github.com/ryotarai/minbox/internal/store"
)

// The /goal command: a reply that starts with "/goal" (any case, at the very start) sets a goal for
// the agent it is written to instead of being plain words. The first line after "/goal" is the goal
// (its outcome, the title); the following lines that start with "- " or "* " are its "done when"
// criteria; any other lines are notes (the goal's detail). The agent gets a message that names the
// goal, its criteria, and asks it to pursue it (or to propose criteria when there are none). "\/goal"
// sends the text "/goal…" instead. Design: docs/v3/redesign.md §12.

// goalCommandRe matches "/goal" at the very start, alone or followed by white space.
var goalCommandRe = regexp.MustCompile(`(?i)^/goal(?:\s|$)`)

// escapedGoalRe matches "\/goal" at the very start (the text "/goal…" is sent as words).
var escapedGoalRe = regexp.MustCompile(`(?i)^\\/goal(?:\s|$)`)

// goalCommand is a parsed /goal: the outcome, its criteria, and notes (the other lines).
type goalCommand struct {
	Title    string
	Criteria []string
	Notes    string
}

// criterionRe is a criterion line: "- " or "* " (a "[ ]" box after it is dropped).
var criterionRe = regexp.MustCompile(`^\s*[-*]\s+(?:\[[ xX]?\]\s*)?(.*)$`)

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

// parseGoalCommand reads the text after "/goal": the first non-empty line that is not a criterion
// is the outcome, "- " and "* " lines are the criteria, the other lines are notes.
func parseGoalCommand(rest string) goalCommand {
	var g goalCommand
	var notes []string
	for _, l := range strings.Split(strings.ReplaceAll(rest, "\r\n", "\n"), "\n") {
		if m := criterionRe.FindStringSubmatch(l); m != nil {
			if c := oneLineText(m[1]); c != "" {
				g.Criteria = append(g.Criteria, c)
			}
			continue
		}
		if g.Title == "" {
			if t := strings.TrimSpace(l); t != "" {
				g.Title = oneLineText(t)
			}
			continue
		}
		notes = append(notes, l)
	}
	g.Notes = strings.TrimSpace(strings.Join(notes, "\n"))
	return g
}

func oneLineText(s string) string { return strings.Join(strings.Fields(s), " ") }

// goalSetPrompt is what the agent reads for the person's /goal: the goal, its criteria, and how to
// pursue it (the same tools as a goal's run).
func goalSetPrompt(g *store.Task, notes string, served *store.Task) string {
	var b strings.Builder
	fmt.Fprintf(&b, "I set you a goal (minbox goal %s): %s\n", g.ID, g.Title)
	if notes != "" {
		fmt.Fprintf(&b, "\n%s\n", notes)
	}
	if served != nil {
		fmt.Fprintf(&b, "\nThe task %s (%s) serves it.\n", served.ID, served.Title)
	}
	if len(g.Criteria) > 0 {
		b.WriteString("\nDone when:\n")
		for i, c := range g.Criteria {
			fmt.Fprintf(&b, "%d. [ ] %s\n", i+1, c.Text)
		}
		b.WriteString("\nPursue it now.")
	} else {
		b.WriteString("\nIt has no \"done when\" criteria yet: first propose checkable ones and set them (update_task with criteria, task_id " + g.ID + "), then pursue it.")
	}
	b.WriteString(" Tick a criterion when it is met (update_task with check_criteria); when all are met, or the goal cannot be reached, report with send_message task_status done (that sets the goal done). Tie the tasks that serve it to it (goal_id). If you need the person, ask with send_message `requests`. Report progress with send_message (task_id: the goal or its task).")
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
	crit := make([]store.TaskStep, 0, len(gc.Criteria))
	for _, c := range gc.Criteria {
		crit = append(crit, store.TaskStep{Text: c})
	}
	f := store.TaskFields{Title: &gc.Title, Kind: &kind, Criteria: &crit}
	if gc.Notes != "" {
		f.Detail = &gc.Notes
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
	return g, goalSetPrompt(g, gc.Notes, served), nil
}
