package server

import (
	"context"
	"database/sql"
	"strings"

	"github.com/ryotarai/minbox/internal/notify"
	"github.com/ryotarai/minbox/internal/store"
)

// The person's messages that reach an agent from elsewhere than the composer (a Slack DM, a fork,
// the older "new thread" and forward paths) go where the composer's go since v3: into the agent's
// stream, about a task when one is known, and the agent is woken. No path starts a thread of its own.

// postToStream stores the person's message m in the agent's stream as POST
// /api/v3/sessions/{id}/messages does: with the uploads attached, about taskID when it is set, and
// wakes the agent. after runs in the message's transaction (a fork's link). It returns the stream's
// id and the message.
func (s *Server) postToStream(ctx context.Context, sessionID string, m store.NewMessage, ups []*store.Upload, taskID string, after func(tx *sql.Tx, msg *store.Message) error) (string, *store.Message, error) {
	stream, err := s.store.StreamThread(ctx, sessionID)
	if err != nil {
		return "", nil, err
	}
	m.Author = store.AuthorUser
	msg, err := s.store.AddMessageWith(ctx, stream, m, after)
	if err != nil {
		return "", nil, err
	}
	if err := s.attachUploads(ctx, ups, stream, msg.ID); err != nil {
		return "", nil, err
	}
	if atts, err := s.store.AttachmentsOfMessage(ctx, msg.ID); err == nil {
		msg.Attachments = atts
	}
	if taskID != "" {
		s.v3TagPersonMessage(ctx, sessionID, msg.ID, []string{taskID}, "")
	}
	s.publishThread(sessionID, stream)
	s.wakePending(sessionID)
	return stream, msg, nil
}

// personTask makes a task the person started from elsewhere (a Slack DM, a fork named in its dialog)
// in the agent's project, with the agent on it, as the Board's New task does. The title is one line.
func (s *Server) personTask(ctx context.Context, sess *store.Session, title string) (*store.Task, error) {
	title = oneLine(strings.TrimSpace(title), 100)
	if title == "" {
		title = "New request"
	}
	t, err := s.store.CreateTask(ctx, sess.ProjectID, "", store.TaskFields{Title: &title})
	if err != nil {
		return nil, err
	}
	_, _ = s.store.AddTaskAgent(ctx, t.ID, sess.ID, store.RoleAssigned)
	s.publishTasks()
	return t, nil
}

// postSourced posts the person's message m into the agent's stream WITHOUT a task, with where it
// came from (a Slack thread, a Linear issue) and the handoff put in front of it when it is delivered
// (store.MessageSource). The agent makes a task for it; when a task takes the message, the store
// adds the source to the task's links and sourceTaskTaken announces the task.
func (s *Server) postSourced(ctx context.Context, sessionID string, m store.NewMessage, src store.MessageSource) (string, *store.Message, error) {
	return s.postToStream(ctx, sessionID, m, nil, "", func(tx *sql.Tx, msg *store.Message) error {
		src.MessageID = msg.ID
		return s.store.InsertMessageSource(ctx, tx, src)
	})
}

// sourceTaskInstruction ends the handoff of a message posted with postSourced: what the agent does
// with a request that is in no task.
const sourceTaskInstruction = "minbox put the person's request below in your stream in no task. Make a task for it with create_task " +
	"(a title that says what is asked; the request goes in it), then work on it and answer the person with send_message about that task."

// sourceTaskTaken runs when a task took a message posted with postSourced: the task is announced to
// the notification destinations, so a Slack app destination starts the task's Slack thread at once
// (the agent's answers about the task go in it later). Nothing is sent back to the Slack thread the
// message came from.
func (s *Server) sourceTaskTaken(src store.MessageSource, t store.Task) {
	ctx := context.Background()
	sid, _, err := s.store.MessageSession(ctx, src.MessageID)
	if err != nil {
		return
	}
	sess, err := s.store.GetSession(ctx, sid)
	if err != nil {
		return
	}
	stream, err := s.store.StreamThread(ctx, sid)
	if err != nil {
		return
	}
	what := "a Slack thread"
	if src.Kind == store.SourceLinearIssue {
		what = "Linear " + src.Label
	}
	body := "New task from " + what + ": " + t.Title
	if src.URL != "" {
		body += "\n" + src.URL
	}
	n := notify.Notification{Session: sess.Name, Title: t.Title, ThreadID: stream, MessageID: src.MessageID, From: "minbox", Body: body,
		TaskID: t.ID, TaskTitle: t.Title, TaskStatus: t.Status}
	if p, err := s.store.GetProject(ctx, t.ProjectID); err == nil {
		n.Project = p.Name
	}
	pub := s.publicURL(ctx)
	n.TaskLink = taskLinkURL(pub, t.ID, "")
	n.Link = firstNonEmpty(taskLinkURL(pub, t.ID, src.MessageID), threadLinkURL(pub, sid, stream))
	s.notifier.Dispatch(n)
}
