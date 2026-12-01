package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/ryotarai/minbox/internal/agent"
	"github.com/ryotarai/minbox/internal/hostfs"
	"github.com/ryotarai/minbox/internal/question"
	"github.com/ryotarai/minbox/internal/store"
)

// ---- sessions ----

func (s *Server) listSessions(w http.ResponseWriter, r *http.Request) {
	sessions, err := s.store.ListSessions(r.Context())
	if err != nil {
		storeError(w, err)
		return
	}
	names := s.hostNames(r.Context())
	stored, _ := s.store.Settings(r.Context())
	for i := range sessions {
		sessions[i].HostName = names[sessions[i].HostID]
		s.withModSeen(&sessions[i])
		s.withStale(stored, &sessions[i])
		s.withStuck(&sessions[i])
	}
	writeJSON(w, 200, sessions)
}

func (s *Server) createSession(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name   string `json:"name"`
		Cwd    string `json:"cwd"`
		HostID string `json:"host_id"`
		Kind   string `json:"kind"` // "claude" (default); "shell" is rejected
		// Agent: the coding agent, "claude" or "pi"; omitted: the project's default_agent, else the default_agent setting, else the installed one.
		Agent string `json:"agent"`
		// ProjectID: start in this project (its host; its folder unless cwd is given). Without it
		// the project is the one for (host_id, cwd), created on first use.
		ProjectID string `json:"project_id"`
		// Env: environment variables for the agent ({"KEY": "value"} or a list of pairs, see agentEnv).
		Env agentEnv `json:"env"`
		// CustomAgent: start from this custom agent (its kind, variables and arguments; customagents.go).
		CustomAgent string `json:"custom_agent"`
	}
	if !decode(w, r, &req) {
		return
	}
	if chiefCreateBlocked(r.Context()) {
		httpError(w, 409, errChiefNeedsNewAgent.Error())
		return
	}
	if store.ViaOf(r.Context()) == store.ViaChief {
		req.Env, req.CustomAgent = nil, "" // never Chief's: variables or a custom executable
	}
	sess, err := s.sessions.CreateAgentFrom(r.Context(), strings.TrimSpace(req.Kind), strings.TrimSpace(req.Agent), strings.TrimSpace(req.Name), strings.TrimSpace(req.Cwd), strings.TrimSpace(req.HostID), strings.TrimSpace(req.ProjectID), req.Env, strings.TrimSpace(req.CustomAgent))
	if err != nil {
		httpError(w, 400, err.Error())
		return
	}
	sess.HostName = s.hostNames(r.Context())[sess.HostID]
	writeJSON(w, 201, sess)
}

func (s *Server) updateSession(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if !decode(w, r, &req) {
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		httpError(w, 400, "name is required")
		return
	}
	if err := s.store.RenameSession(r.Context(), r.PathValue("id"), name); err != nil {
		storeError(w, err)
		return
	}
	s.hub.publish(Event{Type: "sessions"})
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) deleteSession(w http.ResponseWriter, r *http.Request) {
	s.chiefStoppedByPerson(r.Context(), r.PathValue("id"))
	if err := s.sessions.Delete(r.Context(), r.PathValue("id")); err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) restartSession(w http.ResponseWriter, r *http.Request) {
	if err := s.sessions.Restart(r.Context(), r.PathValue("id")); err != nil {
		if errors.Is(err, errRestartInProgress) {
			httpError(w, 409, err.Error())
			return
		}
		httpError(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) stopSession(w http.ResponseWriter, r *http.Request) {
	s.chiefStoppedByPerson(r.Context(), r.PathValue("id"))
	if err := s.sessions.Stop(r.Context(), r.PathValue("id")); err != nil {
		httpError(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

const terminalPingEvery = 15 * time.Second

// terminalWS bridges the browser's WebSocket to the terminal host's attach socket.
func (s *Server) terminalWS(w http.ResponseWriter, r *http.Request) {
	sess, err := s.store.GetSession(r.Context(), r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	s.bridgeTerminal(w, r, sess, sess.ID)
}

// shellWS bridges to the session's companion shell, starting it on first attach.
func (s *Server) shellWS(w http.ResponseWriter, r *http.Request) {
	sess, err := s.store.GetSession(r.Context(), r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	if err := s.sessions.ensureShell(r.Context(), sess); err != nil {
		var ce *clientError
		if errors.As(err, &ce) {
			httpError(w, ce.status, ce.msg)
		} else {
			httpError(w, 503, err.Error())
		}
		return
	}
	s.bridgeTerminal(w, r, sess, shellTermID(sess.ID))
}

// bridgeTerminal attaches to the host terminal id of a session and pipes it to the browser.
func (s *Server) bridgeTerminal(w http.ResponseWriter, r *http.Request, sess *store.Session, id string) {
	hc, err := s.sessions.hostOf(sess)
	if err != nil {
		httpError(w, 503, err.Error())
		return
	}
	host, ok := hc.(interface {
		Attach(ctx context.Context, id string) (*websocket.Conn, error)
	})
	if !ok || host == nil {
		httpError(w, 503, "terminal host is not connected")
		return
	}
	// The agent's own terminal (not the companion shell, whose replay is plain output):
	// the host makes the app repaint for this view, since an agent's TUI draws only what
	// changed and the replay may not hold the rest of the screen.
	attach := host.Attach
	if rp, ok := hc.(interface {
		AttachRepaint(ctx context.Context, id string) (*websocket.Conn, error)
	}); ok && id == sess.ID {
		attach = rp.AttachRepaint
	}
	upstream, err := attach(r.Context(), id)
	if err != nil {
		httpError(w, 502, err.Error())
		return
	}
	defer upstream.CloseNow()
	conn, err := websocket.Accept(w, r, nil) // the guard already checked Origin
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(1 << 20)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	pipe := func(dst, src *websocket.Conn) {
		defer cancel()
		for {
			typ, data, err := src.Read(ctx)
			if err != nil {
				return
			}
			if err := dst.Write(ctx, typ, data); err != nil {
				return
			}
		}
	}
	go pipe(upstream, conn)
	// A radio that drops leaves the socket half-open, with no close for minutes. The page
	// treats silence as death, so something must flow even when the terminal is idle.
	go func() {
		t := time.NewTicker(terminalPingEvery)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				wctx, wcancel := context.WithTimeout(ctx, 10*time.Second)
				err := conn.Write(wctx, websocket.MessageBinary, nil) // empty: a page still on an older build draws nothing for it
				wcancel()
				if err != nil {
					cancel()
					return
				}
			}
		}
	}()
	pipe(conn, upstream)
	conn.Close(websocket.StatusNormalClosure, "")
}

var imageExts = map[string]string{
	"image/png":  ".png",
	"image/jpeg": ".jpg",
	"image/gif":  ".gif",
	"image/webp": ".webp",
}

// upload saves a pasted image in the scratch area and answers its path, which
// the browser then types into the terminal.
func (s *Server) upload(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	sess, err := s.store.GetSession(r.Context(), id)
	if err != nil {
		storeError(w, err)
		return
	}
	fsys, err := s.sessions.fsOf(sess.HostID)
	if err != nil {
		httpError(w, 503, err.Error())
		return
	}
	ct := strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0])
	ext, ok := imageExts[ct]
	if !ok {
		httpError(w, 415, "only png, jpeg, gif and webp images can be pasted")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 32<<20))
	if err != nil {
		httpError(w, 413, err.Error())
		return
	}
	b := make([]byte, 3)
	_, _ = rand.Read(b)
	name := fmt.Sprintf("paste-%s-%s%s", time.Now().Format("20060102-150405"), hex.EncodeToString(b), ext)
	// On the session's machine: the agent opens it there.
	path, err := fsys.WriteFile(r.Context(), hostfs.AreaScratch, id+"/"+name, bytes.NewReader(body), false)
	if err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, 201, map[string]string{"path": path})
}

// ---- inbox (browser) ----

// listAllThreads: the threads of every live session, for the all-sessions inbox.
func (s *Server) listAllThreads(w http.ResponseWriter, r *http.Request) {
	threads, err := s.store.ListAllThreads(r.Context())
	if err != nil {
		storeError(w, err)
		return
	}
	for i := range threads {
		threads[i].Messages = nil
	}
	store.SortThreads(threads)
	writeJSON(w, 200, threads)
}

func (s *Server) listThreads(w http.ResponseWriter, r *http.Request) {
	threads, err := s.store.ListThreads(r.Context(), r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	for i := range threads {
		threads[i].Messages = nil
	}
	store.SortThreads(threads)
	writeJSON(w, 200, threads)
}

// POST /api/sessions/{id}/threads {body, uploads?, subject?, name?}: the "new thread" of before v3.
// Since v3 the person's message goes to the agent's stream like the composer's (the agent files it
// in a task; subject and name are not kept). It answers {id, thread_id: the stream, session_id,
// message} (201).
func (s *Server) createUserThread(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Subject string   `json:"subject"`
		Body    string   `json:"body"`
		Name    string   `json:"name"`
		Uploads []string `json:"uploads"`
	}
	if !decode(w, r, &req) {
		return
	}
	ctx := r.Context()
	sessionID := r.PathValue("id")
	sess, err := s.store.GetSession(ctx, sessionID)
	if err != nil {
		storeError(w, err)
		return
	}
	if sess.Kind == store.KindShell {
		httpError(w, 400, "a shell has no stream")
		return
	}
	ups, err := s.takeUploads(r, req.Uploads)
	if err != nil {
		writeErr(w, err)
		return
	}
	kind, rest := splitBang(req.Body)
	if kind == "command" {
		httpError(w, 422, "a message that starts with ! runs as a command inside an existing thread; start with \\! to send the text")
		return
	}
	body := strings.TrimSpace(rest)
	if body == "" && len(ups) == 0 {
		httpError(w, 400, "body is required")
		return
	}
	stream, msg, err := s.postToStream(ctx, sessionID, store.NewMessage{Body: body, Words: body}, ups, "", nil)
	if err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, 201, map[string]any{"id": stream, "thread_id": stream, "session_id": sessionID, "message": msg})
}

// cleanTitle makes a thread title: one line, whitespace collapsed. No length limit (the ~30 characters in the agent's instructions is only guidance).
func cleanTitle(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

// firstLine is the first non-empty line of s, in full (a fallback thread subject).
func firstLine(s string) string {
	s, _, _ = strings.Cut(strings.TrimSpace(s), "\n")
	return strings.Join(strings.Fields(strings.TrimLeft(s, "#>*- ")), " ")
}

func (s *Server) getThread(w http.ResponseWriter, r *http.Request) {
	th, err := s.store.GetThread(r.Context(), r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	if th.Linear != nil {
		s.lin.view(th.Linear)
	}
	writeJSON(w, 200, th)
}

func (s *Server) markRead(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	th, err := s.store.GetThread(r.Context(), id)
	if err != nil {
		storeError(w, err)
		return
	}
	n, err := s.store.MarkThreadRead(r.Context(), id)
	if err != nil {
		storeError(w, err)
		return
	}
	if n > 0 {
		s.publishThread(th.SessionID, id)
	}
	writeJSON(w, 200, map[string]int64{"marked": n})
}

func (s *Server) markUnread(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	th, err := s.store.GetThread(r.Context(), id)
	if err != nil {
		storeError(w, err)
		return
	}
	if err := s.store.MarkThreadUnread(r.Context(), id); err != nil {
		storeError(w, err)
		return
	}
	s.publishThread(th.SessionID, id)
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// reply sends the person's reply: their words, and their answers to the
// questions of one agent message (answers_for), composed into what Claude reads.
func (s *Server) reply(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Words       string             `json:"words"`
		AnswersFor  string             `json:"answers_for"`
		Answers     []question.Answer  `json:"answers"`
		Annotations []store.Annotation `json:"annotations"`
		Urgent      bool               `json:"urgent"`
		ForwardTo   string             `json:"forward_to"`
		Resume      bool               `json:"resume"`
		Uploads     []string           `json:"uploads"`
		// TaskID (v3): the task the message is about (it was written from a task's view). task_ids
		// is the older name (its first element counts).
		TaskID  string   `json:"task_id"`
		TaskIDs []string `json:"task_ids"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.TaskID != "" {
		req.TaskIDs = []string{req.TaskID}
	} else if len(req.TaskIDs) > 1 {
		req.TaskIDs = req.TaskIDs[:1]
	}
	ctx := r.Context()
	id := r.PathValue("id")
	th, err := s.store.GetThread(ctx, id)
	if err != nil {
		storeError(w, err)
		return
	}
	// "!cmd" runs as a command; "\!text" is the text "!text" (docs/thread-commands.md).
	kind, rest := splitBang(req.Words)
	if kind == "command" {
		if req.AnswersFor != "" || len(req.Answers) > 0 || len(req.Annotations) > 0 || len(req.Uploads) > 0 || req.ForwardTo != "" {
			httpError(w, 422, "a message that starts with ! runs as a command; send it without answers, files or markups (start with \\! to send the text)")
			return
		}
		s.replyCommand(w, r, th, rest, req.TaskIDs)
		return
	}
	req.Words = rest
	// "/goal …" sets a goal for the agent; "\/goal" is the text "/goal…" (goalcommand.go).
	var goalCmd *goalCommand
	switch gk, grest := splitGoal(req.Words); gk {
	case "escaped":
		req.Words = grest
	case "goal":
		if req.AnswersFor != "" || len(req.Answers) > 0 || len(req.Annotations) > 0 || len(req.Uploads) > 0 {
			httpError(w, 422, "a message that starts with /goal sets a goal; send it without answers, files or markups (start with \\/goal to send the text)")
			return
		}
		gc := parseGoalCommand(grest)
		if gc.Title == "" {
			httpError(w, 422, "write the goal after /goal: its outcome on the first line, then \"- \" lines for when it is done")
			return
		}
		goalCmd = &gc
	}
	words := strings.TrimSpace(req.Words)
	var questions []question.Question
	var answers []question.Answer
	var earlier *store.Message // the target, when a later agent message followed it
	if req.AnswersFor != "" {
		var target *store.Message
		laterAgent := false
		for i := range th.Messages {
			if th.Messages[i].ID == req.AnswersFor && th.Messages[i].Author == store.AuthorAgent {
				target = &th.Messages[i]
				laterAgent = false
			} else if target != nil && th.Messages[i].Author == store.AuthorAgent {
				laterAgent = true
			}
		}
		if laterAgent {
			earlier = target
		}
		if target == nil {
			httpError(w, 400, "answers_for is not an agent message of this thread")
			return
		}
		questions = target.Questions
		answers, err = validateAnswers(questions, req.Answers)
		if err != nil {
			httpError(w, 422, err.Error())
			return
		}
	}
	annotations, err := validateAnnotations(req.Annotations)
	if err != nil {
		httpError(w, 422, err.Error())
		return
	}
	ups, err := s.takeUploads(r, req.Uploads)
	if err != nil {
		writeErr(w, err)
		return
	}
	if words == "" && len(answers) == 0 && len(annotations) == 0 && len(ups) == 0 {
		httpError(w, 400, "write something or answer a question")
		return
	}
	byKey := map[string]question.Answer{}
	for _, a := range answers {
		byKey[a.Key] = a
	}
	body := question.Compose(words, questions, byKey)
	auto := autoAnswering(ctx)
	if auto {
		// minbox answered for the person (auto-advance): the agent hears so.
		body = autoAnsweredNote + "\n\n" + body
	}
	if earlier != nil && len(answers) > 0 {
		// Name the message, so Claude reads these as answers to its earlier questions, not its latest.
		body = earlierNote(earlier) + "\n\n" + body
	}
	if sec := s.feedbackFor(r, th, annotations); sec != "" {
		if body != "" {
			body += "\n\n"
		}
		body += sec
	}
	// Replying means the person has seen the thread.
	if th.Kind != store.ThreadStream && !auto { // v3: the views mark what they show (POST /api/v3/read)
		_, _ = s.store.MarkThreadRead(ctx, id)
	}

	if req.ForwardTo != "" {
		// Where should this reply go: another agent, in its stream (about the reply's task, handed
		// to that agent, when the reply names one).
		target, err := s.store.GetSession(ctx, req.ForwardTo)
		if err != nil || target.Kind == store.KindShell {
			httpError(w, 404, "no agent "+req.ForwardTo)
			return
		}
		task := ""
		if len(req.TaskIDs) > 0 {
			task = req.TaskIDs[0]
		}
		if goalCmd != nil {
			g, prompt, err := s.setGoalFromReply(ctx, target.ID, task, *goalCmd)
			if err != nil {
				v3TaskError(w, err)
				return
			}
			body, task = prompt, g.ID
		}
		stream, msg, err := s.postToStream(ctx, target.ID, store.NewMessage{Body: body, Words: words, Urgent: req.Urgent, Annotations: annotations}, ups, task, nil)
		if err != nil {
			storeError(w, err)
			return
		}
		s.publishThread(th.SessionID, id)
		writeJSON(w, 201, map[string]any{"thread_id": stream, "session_id": target.ID, "message": msg})
		return
	}

	if goalCmd != nil {
		from := ""
		if len(req.TaskIDs) > 0 {
			from = req.TaskIDs[0]
		}
		g, prompt, err := s.setGoalFromReply(ctx, th.SessionID, from, *goalCmd)
		if err != nil {
			v3TaskError(w, err)
			return
		}
		body, req.TaskIDs = prompt, []string{g.ID}
		s.publishTasks()
	}
	m := store.NewMessage{Author: store.AuthorUser, Body: body, Words: words, Answers: answers, Urgent: req.Urgent, Annotations: annotations}
	if len(answers) > 0 {
		m.AnswersFor = req.AnswersFor
	}
	msg, err := s.store.AddMessage(ctx, id, m)
	if err != nil {
		storeError(w, err)
		return
	}
	if err := s.attachUploads(r.Context(), ups, id, msg.ID); err != nil {
		storeError(w, err)
		return
	}
	if atts, err := s.store.AttachmentsOfMessage(ctx, msg.ID); err == nil {
		msg.Attachments = atts
	}
	s.v3TagPersonMessage(ctx, th.SessionID, msg.ID, req.TaskIDs, m.AnswersFor)
	if m.AnswersFor != "" {
		// The answered questions' requests close; their tasks may need the person no more.
		if rs, err := s.store.AnswerRequestsClaimed(ctx, m.AnswersFor, answers, msg.ID, claimedOf(ctx)); err != nil {
			log.Printf("requests of %s: %v", m.AnswersFor, err)
		} else {
			s.syncRequestTasks(ctx, rs)
			s.chiefDecided(r, rs) // Chief's confirmations among them run (or are dropped) now
			// Only the person's decision on Chief's confirmations, without words of theirs: minbox
			// carried it out, so it never starts a turn of Chief's (Chief runs when the person writes).
			if words == "" && len(annotations) == 0 && len(ups) == 0 && s.chiefConfirmsOnly(ctx, rs) {
				_, _ = s.store.MarkDelivered(ctx, th.SessionID, msg.ID)
			}
		}
	}
	s.publishThread(th.SessionID, id)
	s.wakePending(th.SessionID)
	if req.Resume {
		if sess, err := s.store.GetSession(ctx, th.SessionID); err == nil && sess.Status == store.StatusEnded {
			if err := s.sessions.Restart(ctx, sess.ID); err != nil {
				httpError(w, 500, "the reply is saved, but the agent did not resume: "+err.Error())
				return
			}
		}
	}
	writeJSON(w, 201, msg)
}

// earlierNote heads answers to the questions of an agent message that a later one followed.
func earlierNote(m *store.Message) string {
	note := "These answers are to questions in your earlier message (sent " + m.CreatedAt.Local().Format("15:04") + "), not your latest one."
	if line := firstProseLine(m.Body); line != "" {
		note += " That message began: \"" + line + "\""
	}
	return note
}

// firstProseLine is the first line of a message body outside its question blocks, cut short.
func firstProseLine(body string) string {
	inBlock := false
	for _, l := range strings.Split(body, "\n") {
		l = strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(l), "#>"))
		if strings.HasPrefix(l, ":::") {
			inBlock = l != ":::" // ":::question…" opens a block, ":::" closes it
			continue
		}
		if l == "" || inBlock {
			continue
		}
		if r := []rune(l); len(r) > 120 {
			l = string(r[:120]) + "…"
		}
		return l
	}
	return ""
}

const (
	maxOther = 2000
	maxText  = 4000
	maxNote  = 2000
)

// validateAnswers keeps the answers that name a question of the message, with
// labels that are its choices, and drops empty ones.
func validateAnswers(questions []question.Question, in []question.Answer) ([]question.Answer, error) {
	byKey := map[string]question.Question{}
	for _, q := range questions {
		byKey[q.Key] = q
	}
	var out []question.Answer
	seen := map[string]bool{}
	for _, a := range in {
		q, ok := byKey[a.Key]
		if !ok {
			return nil, fmt.Errorf("no question %q in that message", a.Key)
		}
		if seen[a.Key] {
			return nil, fmt.Errorf("question %q answered twice", a.Key)
		}
		seen[a.Key] = true
		labels := map[string]bool{}
		for _, c := range q.Choices {
			labels[c.Label] = true
		}
		for _, l := range a.Selected {
			if !labels[l] {
				return nil, fmt.Errorf("%q is not a choice of %q", l, q.Prompt)
			}
		}
		if q.Kind == question.Single && len(a.Selected) > 1 {
			return nil, fmt.Errorf("%q takes one choice", q.Prompt)
		}
		if q.Kind == question.Single && len(a.Selected) == 1 && strings.TrimSpace(a.Other) != "" {
			a.Other = "" // one answer: the picked choice wins
		}
		if len([]rune(a.Other)) > maxOther || len([]rune(a.Text)) > maxText || len([]rune(a.Note)) > maxNote {
			return nil, fmt.Errorf("answer to %q is too long", q.Prompt)
		}
		if a.Skipped {
			a = question.Answer{Key: a.Key, Skipped: true, Note: a.Note}
		}
		if !a.Empty() {
			out = append(out, a)
		}
	}
	return out, nil
}

func (s *Server) publishThread(sessionID, threadID string) {
	s.hub.publish(Event{Type: "thread", SessionID: sessionID, ThreadID: threadID})
	s.hub.publish(Event{Type: "threads", SessionID: sessionID})
	s.hub.publish(Event{Type: "sessions"})
	if s.lin != nil && s.store.HasThreadLink(context.Background(), threadID) {
		s.lin.threadChanged(threadID)
	}
}

// ---- the mod's API ----

type agentHandler func(w http.ResponseWriter, r *http.Request, sess *store.Session)

// agent authenticates the mod by its session's bearer token.
func (s *Server) agent(h agentHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		sess, err := s.store.SessionByToken(r.Context(), token)
		if err != nil {
			httpError(w, 401, "unknown session token")
			return
		}
		s.touchMod(sess.ID)
		if idleActivityCall(r.Method, r.URL.Path) {
			s.idleActive(sess.ID)
		}
		if idleProgressCall(r.Method, r.URL.Path) {
			s.idleProgress(sess.ID)
		}
		h(w, r, sess)
		s.touchMod(sess.ID)
	}
}

func (s *Server) agentHello(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	var req struct {
		// ClaudeSessionID is the old name of AgentSessionID, still sent by the Claude Code mod.
		ClaudeSessionID string `json:"claude_session_id"`
		// AgentSessionID: the agent's current conversation id (any agent).
		AgentSessionID string `json:"agent_session_id"`
		// Agent and ExtVersion are informational (what the integration thinks it runs in, and its version).
		Agent      string `json:"agent"`
		ExtVersion string `json:"ext_version"`
		// SessionFile: the agent's own file for the conversation (Pi); recorded in the log only.
		SessionFile string `json:"session_file"`
		// Protocol: the integration's mod protocol (docs/mod-protocol.md); 0 (absent) before protocol 1.
		Protocol int `json:"protocol"`
	}
	if !decode(w, r, &req) {
		return
	}
	ctx := r.Context()
	convID := firstNonEmpty(req.AgentSessionID, req.ClaudeSessionID)
	// /clear (Claude Code) or /new (Pi) gives the conversation a new id: resume that one later.
	if convID != "" && convID != sess.ClaudeSessionID {
		_ = s.store.SetClaudeSessionID(ctx, sess.ID, convID)
	}
	if req.Agent != "" && req.Agent != agent.Must(sess.Agent).Kind() {
		log.Printf("session %s (%s): hello from a %q integration, but the session runs %q", sess.ID, sess.Name, req.Agent, agent.Must(sess.Agent).Kind())
	}
	s.modLog(sess.ID, "hello", "name=%q agent=%q ext_version=%q status=%s conversation_changed=%v", sess.Name, req.Agent, req.ExtVersion, sess.Status, convID != "" && convID != sess.ClaudeSessionID)
	if req.ExtVersion != "" || req.SessionFile != "" {
		log.Printf("session %s (%s): hello: agent %q extension %q conversation %q file %q", sess.ID, sess.Name, req.Agent, req.ExtVersion, convID, req.SessionFile)
	}
	if sess.Status == store.StatusStarting {
		_ = s.store.SetSessionStatus(ctx, sess.ID, store.StatusIdle)
	}
	s.modProtocolSeen(sess.ID, req.Protocol)
	s.promptContact(ctx, sess.ID) // first contact since minbox started: a changed prompt's diff
	s.stuckKick()                 // a start waiting for this hello is no longer stuck
	s.goalResumeKick(sess.ID)
	if req.Protocol >= 1 {
		// A new conversation (or a new integration): the next prompt carries the instructions.
		s.proxyUpdate(sess.ID, func(p *proxyState) { p.fresh = true })
	}
	s.hub.publish(Event{Type: "sessions"})
	extra := ""
	if st, err := s.settings(ctx); err == nil {
		extra, _ = st["prompt_extra"].(string)
	}
	// instructions is the single text the mod injects (first prompt, after a
	// compaction, every few prompts); prompt_extra and orchestrator stay for old mods.
	orch := ""
	if a := agent.Must(sess.Agent); s.sessions.orchestratorPrompt(ctx) && a.Caps().Subagents {
		orch = orchestratorText(a)
	}
	instr := s.sessions.instructions(ctx, sess)
	writeJSON(w, 200, map[string]any{"session_id": sess.ID, "name": sess.Name, "agent": agent.Must(sess.Agent).Kind(), "instructions": instr, "prompt_extra": extra, "orchestrator": orch,
		"protocol": ModProtocol, "tools_version": manifestOf(sess).Version, "instructions_version": promptID(instr)})
}

func (s *Server) agentStatus(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	var req struct {
		Status string `json:"status"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Status != store.StatusWorking && req.Status != store.StatusIdle {
		httpError(w, 400, "status must be working or idle")
		return
	}
	if req.Status == store.StatusIdle {
		if sess.Status != store.StatusIdle {
			s.stuckIdle(sess.ID)
		}
		v3Turns.end(sess.ID)
		noteIdle(sess.ID)
		defer s.kickGoals()
	}
	if sess.Status != store.StatusEnded && sess.Status != req.Status {
		if err := s.store.SetSessionStatus(r.Context(), sess.ID, req.Status); err != nil {
			storeError(w, err)
			return
		}
		s.hub.publish(Event{Type: "sessions"})
		s.hub.publish(Event{Type: "threads", SessionID: sess.ID})
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// agentTitle sets the session's title: one line, kept in full (the ~80 characters in the instructions is only guidance).
func (s *Server) agentTitle(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	var req struct {
		Title string `json:"title"`
	}
	if !decode(w, r, &req) {
		return
	}
	title := strings.Join(strings.Fields(req.Title), " ")
	if title == "" {
		httpError(w, 400, "title is required")
		return
	}
	if title != sess.Title {
		if err := s.store.SetSessionTitle(r.Context(), sess.ID, title); err != nil {
			storeError(w, err)
			return
		}
		s.hub.publish(Event{Type: "sessions"})
	}
	writeJSON(w, 200, map[string]any{"ok": true, "title": title})
}

// agentOpen opens a page in the person's browser (wherever minbox is open),
// not on the host: Claude's `open URL` would open it on the host machine,
// which may be another computer.
func (s *Server) agentOpen(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	var req struct {
		URL string `json:"url"`
	}
	if !decode(w, r, &req) {
		return
	}
	u, err := url.Parse(strings.TrimSpace(req.URL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		httpError(w, 400, "url must be an absolute http(s) URL")
		return
	}
	n := s.hub.count()
	if n == 0 {
		httpError(w, 409, "no browser has minbox open; give the person the URL in your reply instead")
		return
	}
	s.hub.publish(Event{Type: "open", SessionID: sess.ID, URL: u.String()})
	writeJSON(w, 200, map[string]any{"ok": true, "url": u.String(), "browsers": n})
}

func (s *Server) agentSend(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	var req struct {
		ThreadID    string     `json:"thread_id"`
		ThreadTitle string     `json:"thread_title"`
		Subject     string     `json:"subject"` // the old name of thread_title
		Body        string     `json:"body"`
		Name        string     `json:"name"`
		Attachments []string   `json:"attachments"`
		Review      *reviewReq `json:"review"`
		// TaskStatus: the status of the message's task after it (required; replyStatus). Status is its
		// older name, kept as an alias.
		TaskStatus string `json:"task_status"`
		Status     string `json:"status"`
		// TaskID (v3): the one task the message is about; the turn's person's messages in no task get
		// it too. TaskIDs is its older name, kept as an alias: one element.
		TaskID  string   `json:"task_id"`
		TaskIDs []string `json:"task_ids"`
		// Commands the agent asks the person to run (runcommands.go): they run after the person allows them.
		Commands []runCommandReq `json:"commands"`
		// Reason: with task_status needs_you, what the agent needs from the person (else the message's
		// question, action or command says it); with blocked, what it waits on.
		Reason string `json:"reason"`
		// Requests: the task's whole set of open requests (requests.go): {id} keeps one, an entry
		// without an id is a new one, an open one left out is withdrawn. Absent: nothing withdrawn.
		Requests *[]requestItem `json:"requests"`
	}
	if !decode(w, r, &req) {
		return
	}
	s.stuckReplied(sess.ID) // the agent got as far as writing: an error of its last turn is behind it
	named, msg := oneTask(req.TaskID, req.TaskIDs)
	if msg != "" {
		httpError(w, 400, msg)
		return
	}
	// send_message says what is true of its task after it (task_status, required): a call without
	// one is refused and nothing is stored, so an agent whose schema predates it learns it here.
	taskStatus, msg := replyStatus(req.TaskStatus, req.Status)
	if msg != "" {
		httpError(w, 400, msg)
		return
	}
	taskIDs, msg := s.sameProjectTasks(r.Context(), sess, named)
	if msg != "" {
		httpError(w, 404, msg)
		return
	}
	body := strings.TrimSpace(req.Body)
	if body == "" {
		httpError(w, 400, "body is required")
		return
	}
	if len(body) > 100_000 {
		httpError(w, 400, "body is too long (100,000 bytes at most)")
		return
	}
	ctx := r.Context()
	// The files are on the session's machine.
	fsys, err := s.sessions.fsOf(sess.HostID)
	if err != nil && (len(req.Attachments) > 0 || req.Review != nil) {
		httpError(w, 503, err.Error())
		return
	}
	home := ""
	if fsys != nil {
		env, _ := fsys.Env(ctx)
		home = env.Home
	}
	runSpecs, err := runCommandSpecs(req.Commands, sess.Cwd, home)
	if err != nil {
		httpError(w, 400, err.Error())
		return
	}
	plan, err := s.planRequests(ctx, sess, req.Requests, home)
	if err != nil {
		httpError(w, 400, err.Error())
		return
	}
	if len(runSpecs)+len(plan.cmds) > runCmdMax {
		httpError(w, 400, fmt.Sprintf("commands: at most %d in one message", runCmdMax))
		return
	}
	// Chief sends no review (its git calls read repositories) and attaches only files of its own
	// folder (its Claude Code reads nowhere else; the server must not read for it).
	if sess.Role == store.RoleChief {
		body = noEmbeds(body) // whatever way it came (the tool call already did): never drawn live
		if req.Review != nil {
			httpError(w, 400, "review: Chief does not send reviews")
			return
		}
		if len(req.Commands) > 0 {
			httpError(w, 400, "commands: Chief does not ask the person to run commands")
			return
		}
		for i, p := range req.Attachments {
			if err := s.chiefOwnFile(ctx, fsys, home, sess.Cwd, p); err != nil {
				httpError(w, 400, fmt.Sprintf("attachments[%d]: %v", i, err))
				return
			}
		}
	}
	// Snapshot first: a bad path refuses the whole message.
	var snaps []*attachmentSnapshot
	for i, p := range req.Attachments {
		snap, err := s.snapshotFile(ctx, fsys, home, sess.Cwd, p, i)
		if err != nil {
			httpError(w, 400, err.Error())
			return
		}
		snaps = append(snaps, snap)
	}
	if req.Review != nil {
		snap, err := snapshotReview(ctx, fsys, home, sess.Cwd, req.Review)
		if err != nil {
			httpError(w, 400, err.Error())
			return
		}
		snaps = append(snaps, snap)
	}
	// The body's :::question and :::actions blocks (the older way to ask) and the new requests'
	// questions ride on the message alike.
	questions := append(question.Parse(body), plan.newQs...)
	allCmds := append(append([]store.RunCommandSpec{}, runSpecs...), plan.cmds...)
	// needs_you says what the person is needed for: a reason, or an ask in the message itself (a
	// question, an action, a command to approve). Without one nothing is stored, unless the named
	// task already waits on the person for a reason.
	reason := ""
	switch taskStatus {
	case store.TaskNeedsYou:
		reason = replyReason(req.Reason, questions, allCmds)
		if reason == "" {
			ok := len(plan.keep) > 0 // the kept requests say it
			if len(taskIDs) == 1 {
				if t, err := s.store.GetTask(ctx, taskIDs[0]); err == nil && t.Status == store.TaskNeedsYou && t.Reason != "" {
					ok = true
				}
			}
			if !ok {
				httpError(w, 400, needsYouReasonMissing)
				return
			}
		}
	case store.TaskBlocked:
		// What it waits on: only an explicit reason (never a question's prompt).
		reason = truncRunes(strings.Join(strings.Fields(req.Reason), " "), reasonLen)
	}
	m := store.NewMessage{Author: store.AuthorAgent, Body: body, Questions: questions, RunCommands: allCmds}
	title := cleanTitle(req.ThreadTitle)
	if title == "" {
		title = cleanTitle(req.Subject)
	}
	var threadID, messageID, subject string
	var runCmds []store.RunCommand
	var stored *store.Message
	isNew := false
	// v3: every message goes to the session's stream. The older contract's thread_id (a thread of
	// before v3) says which task the message is about; its thread_title names an open task of the
	// session at most (it never renames anything: the stream has no title). Both count only when the
	// message names no task.
	if req.ThreadID != "" && len(taskIDs) == 0 {
		if th, err := s.store.GetThread(ctx, req.ThreadID); err == nil && th.SessionID == sess.ID && th.Kind != store.ThreadStream {
			if id, err := s.store.TaskOfThread(ctx, th.ID); err == nil && id != "" {
				taskIDs = appendNew(taskIDs, id)
			}
		}
	}
	if title != "" && len(taskIDs) == 0 {
		if id, err := s.store.OpenTaskTitled(ctx, sess.ID, title); err == nil && id != "" {
			taskIDs = appendNew(taskIDs, id)
		}
	}
	{
		stream, err := s.store.StreamThread(ctx, sess.ID)
		if err != nil {
			storeError(w, err)
			return
		}
		th, err := s.store.GetThread(ctx, stream)
		if err != nil {
			storeError(w, err)
			return
		}
		msg, err := s.store.AddMessage(ctx, th.ID, m)
		if err != nil {
			storeError(w, err)
			return
		}
		threadID, messageID, subject = th.ID, msg.ID, title
		runCmds = msg.RunCommands
		stored = msg
	}
	type attInfo struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Kind string `json:"kind"`
		Path string `json:"path"`
	}
	attsOut := []attInfo{}
	for _, snap := range snaps {
		snap.att.ThreadID, snap.att.MessageID = threadID, messageID
		snap.att.Author = store.AuthorAgent
		if err := s.store.AddAttachment(ctx, &snap.att, snap.content, snap.review); err != nil {
			storeError(w, err)
			return
		}
		kind := snap.att.Type
		if snap.att.Kind == store.AttachmentReview {
			kind = "review"
		}
		attsOut = append(attsOut, attInfo{snap.att.ID, snap.att.Name, kind, snap.att.Path})
	}
	// Images the body shows are kept as they are now; a failure never refuses the send.
	var inline []store.Attachment
	notShown := []imageNotShown{}
	if fsys != nil && sess.Role != store.RoleChief { // Chief's body shows no files of the machine
		inline, notShown = s.captureInlineImages(ctx, fsys, home, sess.Cwd, body)
	}
	for i := range inline {
		inline[i].ThreadID, inline[i].MessageID, inline[i].Author = threadID, messageID, store.AuthorAgent
		if err := s.store.AddAttachment(ctx, &inline[i], nil, ""); err != nil {
			storeError(w, err)
			return
		}
	}
	tagged, decision := s.v3AgentReply(ctx, sess, messageID, taskIDs)
	note := ""
	statusOut := ""
	// The message's requests: its questions and commands; with `requests`, the task's other open ones of
	// this agent are withdrawn. An older block blocks when the message says its task waits on the person.
	reqTask := firstNonEmpty(tagged...)
	reqOut, err := s.applyRequests(ctx, sess, reqTask, requestRows(stored, sess, reqTask, plan, taskStatus == store.TaskNeedsYou), plan)
	if err != nil {
		log.Printf("requests of %s: %v", messageID, err)
		reqOut = nil
	}
	claim := false
	newBlocking := false
	if reqOut != nil {
		for _, id := range reqOut.Created {
			for _, r := range reqOut.Open {
				newBlocking = newBlocking || (r.ID == id && r.Blocking)
			}
		}
	}
	if reqTask != "" && taskStatus == store.TaskDone && !newBlocking {
		// Done: what the task asked before expires (this message's own asks stay, on a done task).
		s.closeTaskRequests(ctx, reqTask, messageID)
	} else if reqTask != "" {
		// A task with an open blocking request waits on the person, whatever the message said.
		if blocking, err := s.store.BlockingRequests(ctx, reqTask); err == nil && len(blocking) > 0 {
			if taskStatus != store.TaskNeedsYou {
				taskStatus, reason = store.TaskNeedsYou, requestsReason(blocking)
				if reqOut != nil {
					reqOut.Notes = append(reqOut.Notes, "the task is needs_you while it has open blocking requests; it goes back to working when they are answered or withdrawn")
				}
			}
			claim = strings.TrimSpace(req.Reason) == ""
		}
	}
	if len(tagged) == 0 {
		// No task to set task_status on: the message is stored, and the note says where it and its
		// status go (update_task / create_task).
		cand, _ := s.store.TurnMessages(ctx, sess.ID)
		unplaced, _ := s.untaggedOf(ctx, append([]string{messageID}, cand...))
		note = unplacedNote(unplaced) + " Its task_status (" + taskStatus + ") was not applied: set it on that task (status " + taskStatus + ")."
	} else if t, err := s.setReplyTaskStatus(ctx, sess, tagged[0], taskStatus, reason); err == nil {
		statusOut = t.Status
		if s.syncNeedsYou(ctx, t.ID, sess.ID, claim) || claim {
			if t, err := s.store.GetTask(ctx, t.ID); err == nil {
				statusOut = t.Status
			}
		}
		s.publishTasks()
	}
	s.publishThread(sess.ID, threadID)
	if subject == "" {
		subject = firstLine(body)
	}
	notifyTask := ""
	if len(tagged) > 0 {
		notifyTask = tagged[0]
	}
	s.notifyAgentMessage(ctx, sess, threadID, messageID, notifyTask, subject, body+requestsNote(plan.newQs)+runCommandsNote(allCmds), len(questions) > 0 || len(allCmds) > 0, s.artifactFiles(snaps, inline))
	type qInfo struct {
		Key    string `json:"key"`
		Kind   string `json:"kind"`
		Prompt string `json:"prompt"`
	}
	qs := []qInfo{}
	for _, q := range questions {
		qs = append(qs, qInfo{q.Key, q.Kind, q.Prompt})
	}
	type cmdInfo struct {
		ID      string `json:"id"`
		Command string `json:"command"`
		Cwd     string `json:"cwd"`
		State   string `json:"state"`
	}
	cmdsOut := []cmdInfo{}
	for _, c := range runCmds {
		cmdsOut = append(cmdsOut, cmdInfo{c.ID, c.Command, c.Cwd, c.State})
	}
	writeJSON(w, 201, map[string]any{"thread_id": threadID, "message_id": messageID, "new_thread": isNew, "questions": qs, "task_id": firstNonEmpty(tagged...), "task_ids": tagged, "decision": decision, "task_status": statusOut,
		"attachments": attsOut, "images_not_shown": notShown, "note": note, "commands": cmdsOut, "requests": reqOut})
}

func appendNew(ids []string, id string) []string {
	for _, x := range ids {
		if x == id {
			return ids
		}
	}
	return append(ids, id)
}

func (s *Server) agentListThreads(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	threads, err := s.store.ListThreads(r.Context(), sess.ID)
	if err != nil {
		storeError(w, err)
		return
	}
	for i := range threads {
		threads[i].Messages = nil
	}
	store.SortThreads(threads)
	writeJSON(w, 200, threads)
}

// agentPending answers the person's undelivered messages. With ?wait=N it
// holds the request up to N seconds (at most 25) until there is one.
func (s *Server) agentPending(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	owner := r.URL.Query().Get("owner")
	wait, _ := strconv.Atoi(r.URL.Query().Get("wait"))
	wait = min(max(wait, 0), 25)
	deadline := time.After(time.Duration(wait) * time.Second)
	for {
		ch := s.pendingSignal(sess.ID)
		pending, err := s.store.PendingForSession(r.Context(), sess.ID, owner)
		if err != nil {
			storeError(w, err)
			return
		}
		if len(pending) > 0 || wait == 0 {
			s.servePending(w, r, sess, pending)
			return
		}
		select {
		case <-ch:
		case <-deadline:
			s.servePending(w, r, sess, pending)
			return
		case <-s.closing:
			// the server is shutting down: end the poll cleanly, the mod reconnects
			s.servePending(w, r, sess, []store.PendingDelivery{})
			return
		case <-r.Context().Done():
			return
		}
	}
}

// servePending answers a poll: the list (protocol 0), or with ?proto=1 each message with the text to
// inject (pendingV1).
func (s *Server) servePending(w http.ResponseWriter, r *http.Request, sess *store.Session, pending []store.PendingDelivery) {
	s.withAttachedLines(r, sess, pending)
	s.linearInject(r.Context(), pending)
	s.forkInject(r.Context(), sess.ID, pending)
	s.commandInject(r.Context(), pending)
	s.v3Inject(r.Context(), pending)
	s.modPendingServed(sess.ID, pending)
	if p, _ := strconv.Atoi(r.URL.Query().Get("proto")); p >= 1 {
		writeJSON(w, 200, pendingV1(sess, pending))
		return
	}
	writeJSON(w, 200, pending)
}

// agentClaim reserves a message for the mod instance before it submits it,
// so two instances never both deliver it.
func (s *Server) agentClaim(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	ok, err := s.store.Claim(r.Context(), sess.ID, r.PathValue("id"), r.URL.Query().Get("owner"))
	if err != nil {
		storeError(w, err)
		return
	}
	if ok {
		s.modDelivery(sess.ID, "claimed", r.PathValue("id"))
		s.publishMessageChange(r.Context(), sess.ID, r.PathValue("id"))
	} else {
		s.modLog(sess.ID, "claim-refused", "msg=%s (delivered, or claimed by another instance within the last %s)", r.PathValue("id"), store.ClaimTimeout)
	}
	writeJSON(w, 200, map[string]bool{"claimed": ok})
}

func (s *Server) agentRelease(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	ok, err := s.store.Release(r.Context(), sess.ID, r.PathValue("id"), r.URL.Query().Get("owner"))
	if err != nil {
		storeError(w, err)
		return
	}
	if ok {
		s.modLog(sess.ID, "released", "msg=%s (the mod could not submit it, or went busy)", r.PathValue("id"))
		s.publishMessageChange(r.Context(), sess.ID, r.PathValue("id"))
		s.wakePending(sess.ID)
	}
	writeJSON(w, 200, map[string]bool{"released": ok})
}

// agentDelivered records that the submit went through.
func (s *Server) agentDelivered(w http.ResponseWriter, r *http.Request, sess *store.Session) {
	ok, err := s.store.MarkDelivered(r.Context(), sess.ID, r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	if !ok {
		httpError(w, 404, "no such message in this session")
		return
	}
	s.modDelivery(sess.ID, "delivered", r.PathValue("id"))
	s.stuckKick()
	// The next turn answers the delivered message's thread; minbox's own request to place messages in
	// tasks (KindPlace, no longer sent; older ones stay stored), a command's results and the nudge of a
	// quiet agent are no messages of the person to answer.
	if m, err := s.store.GetMessage(r.Context(), r.PathValue("id")); err == nil && m.Kind != store.KindPlace && m.Kind != store.KindRunResult && m.Kind != KindIdleNudge && m.Kind != KindChiefDigest && m.Kind != KindPromptUpdate {
		s.noteDelivered(sess.ID, m.ThreadID)
		if m.Kind != KindContinue {
			s.idleProgress(sess.ID) // the person wrote to it: the nudges start over
		}
	}
	s.publishMessageChange(r.Context(), sess.ID, r.PathValue("id"))
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) publishMessageChange(ctx context.Context, sessionID, messageID string) {
	threadID, err := s.store.ThreadOfMessage(ctx, messageID)
	if err != nil {
		log.Printf("thread of %s: %v", messageID, err)
		return
	}
	s.publishThread(sessionID, threadID)
}

// pendingSignal returns a channel closed the next time the session gets a
// message to deliver.
func (s *Server) pendingSignal(sessionID string) <-chan struct{} {
	s.pendingMu.Lock()
	defer s.pendingMu.Unlock()
	ch, ok := s.pendingCh[sessionID]
	if !ok {
		ch = make(chan struct{})
		s.pendingCh[sessionID] = ch
	}
	return ch
}

func (s *Server) wakePending(sessionID string) {
	s.pendingMu.Lock()
	defer s.pendingMu.Unlock()
	if ch, ok := s.pendingCh[sessionID]; ok {
		close(ch)
		delete(s.pendingCh, sessionID)
	}
}
