package server

import (
	"context"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/question"
	"github.com/ryotarai/minbox/internal/store"
)

func reqIDs(t *testing.T, v any) []string {
	t.Helper()
	var out []string
	for _, r := range v.([]any) {
		out = append(out, r.(map[string]any)["id"].(string))
	}
	return out
}

func openOfTask(t *testing.T, e *env, taskID string) []store.Request {
	t.Helper()
	rs, err := e.st.ListRequests(context.Background(), store.RequestQuery{TaskID: taskID, Status: store.RequestOpen})
	if err != nil {
		t.Fatal(err)
	}
	return rs
}

func taskStatus(t *testing.T, e *env, id string) *store.Task {
	t.Helper()
	tk, err := e.st.GetTask(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return tk
}

// The agent states a task's whole set of requests: an id keeps one, an entry without one is new, an
// open one left out is withdrawn (the result says so); answered ones are history and stay.
func TestRequestsDeclarativeSet(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Pick a database")
	o := e.agentSays(sess, map[string]any{"task_id": task, "task_status": "needs_you", "body": "Two things to settle.", "requests": []any{
		map[string]any{"kind": "question", "title": "Which database?", "choices": []any{map[string]any{"label": "SQLite", "recommended": true}, "Postgres"}},
		map[string]any{"kind": "question", "style": "text", "title": "Name of the table?"},
	}})
	rq := o["requests"].(map[string]any)
	created := rq["created"].([]any)
	if len(created) != 2 || len(rq["open"].([]any)) != 2 || len(rq["withdrawn"].([]any)) != 0 {
		t.Fatalf("first set: %v", rq)
	}
	db, name := created[0].(string), created[1].(string)
	first := rq["open"].([]any)[0].(map[string]any)
	if first["kind"] != "question" || first["blocking"] != true || first["message_id"] != o["message_id"] || first["task_id"] != task {
		t.Fatalf("request: %v", first)
	}

	// Keep the database question, add an action, leave the name out: it is withdrawn.
	code, up, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{
		map[string]any{"id": db},
		map[string]any{"kind": "action", "title": "Create the staging bucket", "blocking": false},
	}}, bearer(sess))
	if code != 200 {
		t.Fatalf("update: %d %v", code, up)
	}
	rq = up["requests"].(map[string]any)
	if w := reqIDs(t, rq["withdrawn"]); len(w) != 1 || w[0] != name {
		t.Fatalf("withdrawn: %v", rq["withdrawn"])
	}
	open := openOfTask(t, e, task)
	if len(open) != 2 || open[0].ID != db || open[1].Kind != store.RequestAction || open[1].Blocking {
		t.Fatalf("open after update: %+v", open)
	}
	// The action rides on a message minbox wrote in the agent's stream (kind requests), in the task.
	carrier, err := e.st.GetMessage(context.Background(), open[1].MessageID)
	if err != nil || carrier.Kind != store.KindRequests || carrier.Author != store.AuthorAgent || !strings.Contains(carrier.Body, "Create the staging bucket") {
		t.Fatalf("carrier: %+v %v", carrier, err)
	}
	if tid, _ := e.st.TaskOfMessage(context.Background(), carrier.ID); tid != task {
		t.Fatalf("carrier task: %q", tid)
	}

	// The tool's text lists the open set with ids and names what was withdrawn.
	txt := requestsText(up)
	if !strings.Contains(txt, db) || !strings.Contains(txt, "not blocking") || !strings.Contains(txt, "Withdrawn") || !strings.Contains(txt, name) {
		t.Fatalf("text: %s", txt)
	}

	// The person answers the database question in the tray: it is history now, and a set that leaves
	// it out does not touch it.
	code, ans, _ := e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{map[string]any{"id": db, "selected": []any{"SQLite"}}}}, nil)
	if code != 201 {
		t.Fatalf("answer: %d %v", code, ans)
	}
	code, up, _ = e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{}}, bearer(sess))
	if code != 200 {
		t.Fatalf("empty set: %d %v", code, up)
	}
	if w := reqIDs(t, up["requests"].(map[string]any)["withdrawn"]); len(w) != 1 || w[0] != open[1].ID {
		t.Fatalf("withdrawn by the empty set: %v", w)
	}
	r, _ := e.st.GetRequest(context.Background(), db)
	if r.Status != store.RequestAnswered || r.Answer == nil || r.Answer.Selected[0] != "SQLite" {
		t.Fatalf("answered one: %+v", r)
	}
	// A kept id that is history is noted; an unknown one is refused, nothing changed.
	code, up, _ = e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{map[string]any{"id": db}}}, bearer(sess))
	if code != 200 || !strings.Contains(requestsText(up), "already answered") {
		t.Fatalf("history id: %d %v", code, up)
	}
	if code, o, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{map[string]any{"id": "req_nope"}}}, bearer(sess)); code != 400 {
		t.Fatalf("unknown id: %d %v", code, o)
	}
	// A message without `requests` leaves the set alone.
	e.agentSays(sess, map[string]any{"task_id": task, "body": "Working on it.", "requests": []any{map[string]any{"kind": "approval", "title": "Ship it?"}}})
	e.agentSays(sess, map[string]any{"task_id": task, "body": "Still working."})
	if open := openOfTask(t, e, task); len(open) != 1 || open[0].Kind != store.RequestApproval || len(open[0].Choices) != 2 {
		t.Fatalf("after a plain message: %+v", open)
	}
	// list_requests: the tool lists them.
	text, _, errText := e.srv.runTool(context.Background(), sess, sessNames(sess), "list_requests", map[string]any{"task_id": task, "status": "all"})
	if errText != "" || !strings.Contains(text, db) || !strings.Contains(text, "answered: SQLite") || !strings.Contains(text, "withdrawn") {
		t.Fatalf("list_requests: %q %q", text, errText)
	}
}

// The older ways to ask (:::question and :::actions blocks, send_message commands) make requests; they
// block when the message says its task waits on the person.
func TestRequestsFromOldBlocks(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Deploy")
	o := e.agentSays(sess, map[string]any{"task_id": task, "task_status": "needs_you", "body": "Ready.\n\n:::question\nDeploy now?\n- [ ] Yes\n- [ ] No\nRecommended: Yes\n:::\n\n:::actions\n- [ ] Rotate the key\n:::",
		"commands": []any{map[string]any{"command": "echo deploy", "description": "the deploy"}}})
	open := openOfTask(t, e, task)
	if len(open) != 3 {
		t.Fatalf("requests: %+v", open)
	}
	kinds := []string{open[0].Kind, open[1].Kind, open[2].Kind}
	if strings.Join(kinds, ",") != "question,action,command" || open[0].Title != "Deploy now?" || !open[0].Choices[0].Recommended || open[2].Command != "echo deploy" || open[2].CommandID == "" {
		t.Fatalf("converted: %+v", open)
	}
	for _, r := range open {
		if !r.Blocking || r.MessageID != o["message_id"] || r.Key == "" && r.Kind != store.RequestCommand {
			t.Fatalf("request: %+v", r)
		}
	}
	// A message whose task goes on (working): its blocks do not block.
	other := e.newTask(sess, "Notes")
	e.agentSays(sess, map[string]any{"task_id": other, "task_status": "working", "body": ":::question\nColour?\n- [ ] Red\n- [ ] Blue\n:::"})
	if rs := openOfTask(t, e, other); len(rs) != 1 || rs[0].Blocking {
		t.Fatalf("non-blocking: %+v", rs)
	}
	if st := taskStatus(t, e, other); st.Status != store.TaskWorking {
		t.Fatalf("status: %s", st.Status)
	}
	// Answered under the message (the older reply path): the request closes.
	code, _, _ := e.do("POST", "/api/v3/sessions/"+sess.ID+"/messages", map[string]any{"words": "", "answers_for": o["message_id"], "answers": []any{map[string]any{"key": open[0].Key, "selected": []any{"Yes"}}}}, nil)
	if code != 201 {
		t.Fatalf("reply: %d", code)
	}
	if r, _ := e.st.GetRequest(context.Background(), open[0].ID); r.Status != store.RequestAnswered {
		t.Fatalf("after the reply: %+v", r)
	}
	// The command's Allow answers its request.
	e.do("POST", "/api/v3/messages/"+open[2].MessageID+"/commands", map[string]any{"deny": []any{open[2].CommandID}}, nil)
	if r, _ := e.st.GetRequest(context.Background(), open[2].ID); r.Status != store.RequestAnswered || r.Answer.Selected[0] != "Deny" {
		t.Fatalf("after deny: %+v", r)
	}
}

// needs_you comes from the blocking requests: set while one is open, back to working when they are
// answered or withdrawn. Non-blocking ones only count; a needs_you with the agent's own reason stays.
func TestRequestsNeedsYouDerived(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Ship")
	// task_status working, but a blocking request: needs_you anyway.
	o := e.agentSays(sess, map[string]any{"task_id": task, "task_status": "working", "body": "One thing.", "requests": []any{map[string]any{"kind": "approval", "title": "Ship v2 today?"}}})
	if o["task_status"] != "needs_you" {
		t.Fatalf("send result: %v", o)
	}
	tk := taskStatus(t, e, task)
	if tk.Status != store.TaskNeedsYou || !strings.Contains(tk.Reason, "Ship v2 today?") {
		t.Fatalf("derived: %+v", tk)
	}
	bt := boardTaskOf(t, e, task)
	if bt["requests"].(float64) != 1 || bt["blocking_requests"].(float64) != 1 {
		t.Fatalf("board: %v", bt)
	}
	id := openOfTask(t, e, task)[0].ID
	// Answered: back to working.
	if code, _, _ := e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{map[string]any{"id": id, "selected": []any{"Approve"}}}}, nil); code != 201 {
		t.Fatalf("answer: %d", code)
	}
	if tk := taskStatus(t, e, task); tk.Status != store.TaskWorking {
		t.Fatalf("after the answer: %+v", tk)
	}
	// The answer reached the agent as the person's message.
	pend := e.pending(sess)
	if len(pend) == 0 || !strings.Contains(pend[len(pend)-1]["body"].(string), "## Answers to your questions") || !strings.Contains(pend[len(pend)-1]["body"].(string), "Approve") {
		t.Fatalf("pending: %v", pend)
	}

	// A non-blocking request only counts.
	e.agentSays(sess, map[string]any{"task_id": task, "body": "FYI.", "requests": []any{map[string]any{"title": "Logo colour?", "style": "text", "blocking": false}}})
	if tk := taskStatus(t, e, task); tk.Status != store.TaskWorking {
		t.Fatalf("non-blocking: %+v", tk)
	}
	if bt := boardTaskOf(t, e, task); bt["requests"].(float64) != 1 || bt["blocking_requests"].(float64) != 0 {
		t.Fatalf("board counts: %v", bt)
	}

	// Withdrawn: back to working.
	o = e.agentSays(sess, map[string]any{"task_id": task, "body": "Need one more.", "requests": []any{map[string]any{"kind": "action", "title": "Plug in the device"}}})
	if tk := taskStatus(t, e, task); tk.Status != store.TaskNeedsYou {
		t.Fatalf("second ask: %+v", tk)
	}
	if code, _, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"requests": []any{}}, bearer(sess)); code != 200 {
		t.Fatal("withdraw")
	}
	if tk := taskStatus(t, e, task); tk.Status != store.TaskWorking {
		t.Fatalf("after withdrawing: %+v", tk)
	}

	// A needs_you the agent gives its own reason stays after the answer (manual).
	e.agentSays(sess, map[string]any{"task_id": task, "task_status": "needs_you", "reason": "Review the PR too", "body": "Also.", "requests": []any{map[string]any{"kind": "approval", "title": "Merge?"}}})
	id = openOfTask(t, e, task)[0].ID
	e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{map[string]any{"id": id, "skipped": true}}}, nil)
	if tk := taskStatus(t, e, task); tk.Status != store.TaskNeedsYou || tk.Reason != "Review the PR too" {
		t.Fatalf("manual needs_you: %+v", tk)
	}
	if r, _ := e.st.GetRequest(context.Background(), id); r.Status != store.RequestSkipped {
		t.Fatalf("skipped: %+v", r)
	}
	// A request answered twice is refused.
	if code, _, _ := e.do("POST", "/api/v3/requests/answer", map[string]any{"answers": []any{map[string]any{"id": id, "selected": []any{"Approve"}}}}, nil); code != 409 {
		t.Fatalf("twice: %d", code)
	}
}

// The tray and the Inbox read the open requests: the stream and the Board carry them, and each agent
// message carries the requests it made (the short line in the history).
func TestRequestsInViews(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Pick")
	o := e.agentSays(sess, map[string]any{"task_id": task, "body": "Ask.", "requests": []any{map[string]any{"title": "A or B?", "choices": []any{"A", "B"}}}})
	_, st, _ := e.do("GET", "/api/v3/sessions/"+sess.ID+"/stream", nil, nil)
	if rs := st["requests"].([]any); len(rs) != 1 || rs[0].(map[string]any)["task_title"] != "Pick" {
		t.Fatalf("stream requests: %v", st["requests"])
	}
	found := false
	for _, m := range st["messages"].([]any) {
		mm := m.(map[string]any)
		if mm["id"] == o["message_id"] {
			found = len(mm["requests"].([]any)) == 1
		}
	}
	if !found {
		t.Fatal("the message does not carry its request")
	}
	_, board, _ := e.do("GET", "/api/v3/board", nil, nil)
	if rs := board["requests"].([]any); len(rs) != 1 {
		t.Fatalf("board requests: %v", board["requests"])
	}
	if a := board["agents"].(map[string]any)[sess.ID].(map[string]any); a["requests"].(float64) != 1 {
		t.Fatalf("agent count: %v", a)
	}
	_, list, _ := e.do("GET", "/api/v3/requests?session="+sess.ID, nil, nil)
	if len(list["requests"].([]any)) != 1 {
		t.Fatalf("list: %v", list)
	}
}

// Messages of before requests get requests at start, with their state (open, answered with the
// answer, skipped, a pending or decided command), once: a second start changes nothing.
func TestRequestsMigration(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	path := dir + "/minbox.db"
	st, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	sess, err := st.CreateSession(ctx, "a", dir, "")
	if err != nil {
		t.Fatal(err)
	}
	stream, err := st.StreamThread(ctx, sess.ID)
	if err != nil {
		t.Fatal(err)
	}
	tk, err := st.CreateTask(ctx, sess.ProjectID, sess.ID, store.TaskFields{Title: strPtr("Old")})
	if err != nil {
		t.Fatal(err)
	}
	ny := store.TaskNeedsYou
	if _, err := st.UpdateTask(ctx, tk.ID, sess.ID, store.TaskFields{Status: &ny, Reason: strPtr("x")}); err != nil {
		t.Fatal(err)
	}
	body := ":::question\nOne?\n- [ ] A\n- [ ] B\n:::\n\n:::question\nTwo?\n- [ ] C\n- [ ] D\n:::\n\n:::question\nThree?\n- [ ] E\n- [ ] F\n:::"
	qs := question.Parse(body)
	m, err := st.AddMessage(ctx, stream, store.NewMessage{Author: store.AuthorAgent, Body: body, Questions: qs, RunCommands: []store.RunCommandSpec{{Command: "echo a", Cwd: dir}, {Command: "echo b", Cwd: dir}}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.LinkMessages(ctx, tk.ID, []string{m.ID}, store.LinkAgent); err != nil {
		t.Fatal(err)
	}
	ans, err := st.AddMessage(ctx, stream, store.NewMessage{Author: store.AuthorUser, Body: "answers", AnswersFor: m.ID, Answers: []question.Answer{{Key: qs[0].Key, Selected: []string{"A"}}, {Key: qs[1].Key, Skipped: true}}})
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := st.DecideRunCommand(ctx, m.ID, m.RunCommands[1].ID, true, "me"); err != nil || !ok {
		t.Fatal("decide", err)
	}
	// Opening the store again is a start of the new minbox: the requests are made.
	_ = st.Close()
	st, err = store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	rs, err := st.ListRequests(ctx, store.RequestQuery{MessageIDs: []string{m.ID}})
	if err != nil || len(rs) != 5 {
		t.Fatalf("migrated: %v %+v", err, rs)
	}
	want := []struct{ status, kind string }{{"answered", "question"}, {"skipped", "question"}, {"open", "question"}, {"open", "command"}, {"answered", "command"}}
	for i, w := range want {
		if rs[i].Status != w.status || rs[i].Kind != w.kind || rs[i].TaskID != tk.ID || rs[i].SessionID != sess.ID {
			t.Fatalf("request %d: %+v", i, rs[i])
		}
	}
	if rs[0].Answer == nil || rs[0].Answer.Selected[0] != "A" || rs[0].AnswerMsgID != ans.ID || !rs[2].Blocking {
		t.Fatalf("answer state: %+v / %+v", rs[0], rs[2])
	}
	// The thread's derived state agrees: one question open.
	th, _ := st.GetThread(ctx, stream)
	if th.OpenQuestions != 1 {
		t.Fatalf("open questions: %d", th.OpenQuestions)
	}
	_ = st.Close()
	st, err = store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if again, _ := st.ListRequests(ctx, store.RequestQuery{MessageIDs: []string{m.ID}}); len(again) != 5 {
		t.Fatalf("second start: %d", len(again))
	}
}

func strPtr(s string) *string { return &s }

// A task set to done asks nothing any more: its open requests expire, and it stays done.
func TestRequestsExpireWhenDone(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Wrap up")
	e.agentSays(sess, map[string]any{"task_id": task, "body": "Before I finish.", "requests": []any{map[string]any{"kind": "approval", "title": "Close the ticket?"}}})
	if tk := taskStatus(t, e, task); tk.Status != store.TaskNeedsYou {
		t.Fatalf("before: %+v", tk)
	}
	if code, _, _ := e.do("PATCH", "/api/agent/tasks/"+task, map[string]any{"status": "done"}, bearer(sess)); code != 200 {
		t.Fatal("done")
	}
	if tk := taskStatus(t, e, task); tk.Status != store.TaskDone {
		t.Fatalf("after: %+v", tk)
	}
	all, _ := e.st.ListRequests(context.Background(), store.RequestQuery{TaskID: task})
	if len(all) != 1 || all[0].Status != store.RequestExpired {
		t.Fatalf("requests: %+v", all)
	}
	// A final report (task_status done) expires what is still open too.
	other := e.newTask(sess, "Report")
	e.agentSays(sess, map[string]any{"task_id": other, "body": "One more.", "requests": []any{map[string]any{"kind": "action", "title": "Restart it"}}})
	o := e.agentSays(sess, map[string]any{"task_id": other, "task_status": "done", "body": "**Changed** it\n**Where** main\n**Check** look"})
	if o["task_status"] != "done" || len(openOfTask(t, e, other)) != 0 {
		t.Fatalf("report: %v %+v", o["task_status"], openOfTask(t, e, other))
	}
}
