package server

import "testing"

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
