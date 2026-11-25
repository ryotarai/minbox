package server

import (
	"net/url"
	"strings"
	"testing"
)

// A message's or a request's id leads to where it is: ids only, 404 for an unknown one, and only for
// the person's paired browser (an agent's token or no pairing is refused).
func TestLocateMessageAndRequest(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Pick a database")
	o := e.agentSays(sess, map[string]any{"task_id": task, "task_status": "needs_you", "body": "One thing.", "requests": []any{
		map[string]any{"kind": "question", "title": "Which database?", "choices": []any{"SQLite", "Postgres"}},
	}})
	msg, _ := o["message_id"].(string)
	if msg == "" {
		t.Fatalf("no message id in %v", o)
	}
	req := o["requests"].(map[string]any)["created"].([]any)[0].(string)

	code, b, _ := e.do("GET", "/api/v3/messages/"+msg+"/locate", nil, nil)
	if code != 200 || b["session_id"] != sess.ID || b["message_id"] != msg || len(b) != 2 {
		t.Fatalf("locate message: %d %v", code, b)
	}
	code, b, _ = e.do("GET", "/api/v3/requests/"+req+"/locate", nil, nil)
	if code != 200 || b["task_id"] != task || b["session_id"] != sess.ID || b["message_id"] != msg || b["status"] != "open" || b["request_id"] != req || len(b) != 5 {
		t.Fatalf("locate request: %d %v", code, b)
	}
	for _, p := range []string{"/api/v3/messages/msg_00000000000000000000/locate", "/api/v3/requests/req_00000000000000000000/locate"} {
		if code, _, _ := e.do("GET", p, nil, nil); code != 404 {
			t.Fatalf("%s: %d", p, code)
		}
	}
	for _, hdr := range []map[string]string{
		{"Authorization": "Bearer " + sess.Token, "Cookie": ""},
		{"Cookie": ""},
	} {
		for _, p := range []string{"/api/v3/messages/" + msg + "/locate", "/api/v3/requests/" + req + "/locate"} {
			if code, _, _ := e.do("GET", p, nil, hdr); code != 401 {
				t.Fatalf("%s with %v: %d", p, hdr, code)
			}
		}
	}
}

// The words the web app shows for linked ids: a task's and a request's title, an agent's name, in one
// batch; unknown ids, messages and anything that is not a whole id are left out; paired browser only.
func TestRefLabels(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Pick a database")
	o := e.agentSays(sess, map[string]any{"task_id": task, "task_status": "needs_you", "body": "One thing.", "requests": []any{
		map[string]any{"kind": "question", "title": "Which database?", "choices": []any{"SQLite", "Postgres"}},
	}})
	msg, _ := o["message_id"].(string)
	req := o["requests"].(map[string]any)["created"].([]any)[0].(string)
	ids := strings.Join([]string{task, req, sess.ID, msg, "tsk_00000000000000000000", task + "x", "../" + task, task}, ",")
	code, b, _ := e.do("GET", "/api/v3/refs/labels?ids="+url.QueryEscape(ids), nil, nil)
	labels, _ := b["labels"].(map[string]any)
	if code != 200 || len(labels) != 3 || labels[task] != "Pick a database" || labels[req] != "Which database?" || labels[sess.ID] != sess.Name {
		t.Fatalf("labels: %d %v", code, b)
	}
	if code, _, _ := e.do("GET", "/api/v3/refs/labels?ids="+task, nil, map[string]string{"Authorization": "Bearer " + sess.Token, "Cookie": ""}); code != 401 {
		t.Fatalf("agent token: %d", code)
	}
}
