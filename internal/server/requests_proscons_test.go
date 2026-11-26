package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/agent"
)

// A question's choices carry pros and cons (a list, or one string as one point) through the tool, the
// store and the web API; empty points are dropped.
func TestRequestChoiceProsCons(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Pick a cache")
	text := e.mustTool(sess, "send_message", map[string]any{"task_id": task, "task_status": "needs_you", "body": "The cache needs a store.", "requests": []any{
		map[string]any{"kind": "question", "title": "Which store for the session cache?", "body": "api p99 is 840 ms; 70% of it is session lookups in Postgres.",
			"choices": []any{
				map[string]any{"label": "Redis", "recommended": true, "pros": []any{"p99 under 50 ms", " ", "already in staging"}, "cons": []any{"one more service to run"}},
				map[string]any{"label": "In-process LRU", "pros": "no new service", "cons": []any{"lost on restart", "not shared between the 3 replicas"}},
			}},
	}})
	if strings.Contains(text, "decision material") {
		t.Fatalf("a request with its material got the nudge: %s", text)
	}
	code, obj, _ := e.do("GET", "/api/v3/requests?task="+task, nil, nil)
	if code != 200 {
		t.Fatalf("list: %d %v", code, obj)
	}
	rs := obj["requests"].([]any)
	if len(rs) != 1 {
		t.Fatalf("requests: %v", rs)
	}
	b, _ := json.Marshal(rs[0].(map[string]any)["choices"])
	want := `[{"cons":["one more service to run"],"label":"Redis","pros":["p99 under 50 ms","already in staging"],"recommended":true},` +
		`{"cons":["lost on restart","not shared between the 3 replicas"],"label":"In-process LRU","pros":["no new service"]}]`
	if string(b) != want {
		t.Fatalf("choices:\n got %s\nwant %s", b, want)
	}
	open := openOfTask(t, e, task)
	if len(open) != 1 || len(open[0].Choices[1].Cons) != 2 || open[0].Choices[0].Pros[0] != "p99 under 50 ms" {
		t.Fatalf("stored: %+v", open)
	}
}

// A question without decision material is made all the same, and the result reminds the agent.
func TestRequestMaterialNudge(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	task := e.newTask(sess, "Pick a cache")
	text := e.mustTool(sess, "send_message", map[string]any{"task_id": task, "task_status": "needs_you", "body": "See above.", "requests": []any{
		map[string]any{"kind": "question", "title": "Go with option 2?", "choices": []any{"Yes", "No"}},
	}})
	if !strings.Contains(text, `request "Go with option 2?" was made, but its body is empty and none of its choices has pros or cons`) ||
		!strings.Contains(text, "put all the decision material in it") {
		t.Fatalf("no nudge: %s", text)
	}
	if open := openOfTask(t, e, task); len(open) != 1 {
		t.Fatalf("the request was not made: %+v", open)
	}

	// update_task too; an approval with a body needs no pros and cons.
	text = e.mustTool(sess, "update_task", map[string]any{"task_id": task, "requests": []any{
		map[string]any{"kind": "approval", "title": "Delete the 3 stale preview deployments?", "body": "pr-101, pr-117 and pr-120 have had no traffic for 30 days; deleting them frees $42/month."},
	}})
	if strings.Contains(text, "decision material") {
		t.Fatalf("an approval with a body got the nudge: %s", text)
	}
	text = e.mustTool(sess, "update_task", map[string]any{"task_id": task, "requests": []any{
		map[string]any{"kind": "action", "title": "Do that"},
	}})
	if !strings.Contains(text, `request "Do that" was made, but its body is empty:`) {
		t.Fatalf("an action without a body: %s", text)
	}
}

// The tool schemas take pros and cons, and every agent's instructions ask for self-contained requests.
func TestRequestSelfContainedGuidance(t *testing.T) {
	items := requestsSchema()["items"].(jobj)["properties"].(jobj)["choices"].(jobj)["items"].(jobj)["properties"].(jobj)
	for _, k := range []string{"pros", "cons"} {
		if p, ok := items[k].(jobj); !ok || p["type"] != "array" {
			t.Fatalf("choice %s: %v", k, items[k])
		}
	}
	for _, s := range []string{requestsGuide, buildInstructionsFor(agent.Must(agent.Claude), false, ""), buildInstructionsFor(agent.Must(agent.Pi), false, ""), buildInstructionsFor(agent.Must(agent.OpenCode), false, "")} {
		for _, w := range []string{"self-contained", "without the conversation", `never "the above"`, "pros and cons", "recommendation with the reason"} {
			if !strings.Contains(s, w) {
				t.Fatalf("missing %q in:\n%s", w, s)
			}
		}
	}
	if !strings.Contains(chiefInstructions, "pros and cons") || !strings.Contains(chiefInstructions, "stand alone") {
		t.Fatal("Chief's instructions do not ask for self-contained requests")
	}
}
