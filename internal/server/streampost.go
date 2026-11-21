package server

import (
	"context"
	"database/sql"
	"strings"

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
