package server

import (
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/store"
)

// list_tasks reads tasks of other projects and agents (project_id, all_projects, session_id); the
// write paths keep to the caller's project.
func TestListTasksAcrossProjects(t *testing.T) {
	e := newEnv(t)
	a := e.sessionIn("alpha", "a")
	a2 := e.sessionIn("alpha", "a2")
	b := e.sessionIn("beta", "b")
	if a.ProjectID != a2.ProjectID || a.ProjectID == b.ProjectID {
		t.Fatalf("projects: %s %s %s", a.ProjectID, a2.ProjectID, b.ProjectID)
	}
	mk := func(s *store.Session, title string) string {
		t.Helper()
		code, obj, _ := e.do("POST", "/api/agent/tasks", map[string]any{"title": title}, bearer(s))
		if code != 201 && code != 200 {
			t.Fatalf("create %q: %d %v", title, code, obj)
		}
		if id, _ := obj["task_id"].(string); id != "" {
			return id
		}
		return obj["task"].(map[string]any)["id"].(string)
	}
	ta := mk(a, "Alpha cache")
	ta2 := mk(a2, "Alpha docs")
	tb := mk(b, "Beta deploy")

	list := func(s *store.Session, query string) (int, map[string]bool, map[string]any) {
		t.Helper()
		code, obj, _ := e.do("GET", "/api/agent/tasks"+query, nil, bearer(s))
		ids := map[string]bool{}
		if code == 200 {
			for _, x := range obj["tasks"].([]any) {
				m := x.(map[string]any)
				ids[m["id"].(string)] = true
				if m["project_id"] == "" || m["project_name"] == "" {
					t.Fatalf("%s: task without project: %v", query, m)
				}
			}
		}
		return code, ids, obj
	}
	same := func(got map[string]bool, want ...string) bool {
		if len(got) != len(want) {
			return false
		}
		for _, w := range want {
			if !got[w] {
				return false
			}
		}
		return true
	}

	// Unchanged defaults: own tasks; all=1 every task of the own project.
	if _, ids, obj := list(a, ""); !same(ids, ta) || obj["other_projects"] != false {
		t.Fatalf("default: %v %v", ids, obj)
	}
	if _, ids, _ := list(a, "?all=1"); !same(ids, ta, ta2) {
		t.Fatalf("all: %v", ids)
	}
	// Another project, by id.
	_, ids, obj := list(a, "?project_id="+b.ProjectID)
	if !same(ids, tb) || obj["other_projects"] != true {
		t.Fatalf("project_id: %v %v", ids, obj)
	}
	// Every project.
	if _, ids, _ := list(a, "?all_projects=1"); !same(ids, ta, ta2, tb) {
		t.Fatalf("all_projects: %v", ids)
	}
	// One agent's tasks: another project's agent, this session ("self"), an agent of this project.
	if _, ids, _ := list(a, "?session_id="+b.ID); !same(ids, tb) {
		t.Fatalf("session_id b: %v", ids)
	}
	if _, ids, _ := list(a, "?session_id=self&all_projects=1"); !same(ids, ta) {
		t.Fatalf("session_id self: %v", ids)
	}
	if _, ids, _ := list(a, "?session_id="+a2.ID); !same(ids, ta2) {
		t.Fatalf("session_id a2: %v", ids)
	}
	if _, ids, _ := list(a, "?session_id="+b.ID+"&project_id="+a.ProjectID); len(ids) != 0 {
		t.Fatalf("session_id b in alpha: %v", ids)
	}
	// Unknown ids are errors, not empty lists.
	if code, _, _ := list(a, "?project_id=prj_nope"); code != 404 {
		t.Fatalf("unknown project: %d", code)
	}
	if code, _, _ := list(a, "?session_id=ses_nope"); code != 404 {
		t.Fatalf("unknown session: %d", code)
	}

	// The tool: params reach the API and the text names the project.
	tool := func(args map[string]any) string {
		t.Helper()
		code, o, _ := e.do("POST", "/api/agent/tool", map[string]any{"tool": "list_tasks", "args": args}, bearer(a))
		if code != 200 {
			t.Fatalf("tool: %d %v", code, o)
		}
		s, _ := o["text"].(string)
		return s
	}
	if s := tool(map[string]any{"project_id": b.ProjectID}); !strings.Contains(s, tb) || !strings.Contains(s, "· project ") || !strings.Contains(s, b.ProjectID) {
		t.Fatalf("tool text: %q", s)
	}
	if s := tool(map[string]any{}); !strings.Contains(s, ta) || strings.Contains(s, "· project ") {
		t.Fatalf("own tool text: %q", s)
	}

	// Writes stay in the caller's project.
	if code, _, _ := e.do("PATCH", "/api/agent/tasks/"+tb, map[string]any{"summary": "hijack"}, bearer(a)); code != 404 {
		t.Fatalf("cross-project update: %d", code)
	}
	if code, obj, _ := e.do("POST", "/api/agent/messages", map[string]any{"body": "hi", "task_id": tb, "task_status": "working"}, bearer(a)); code == 201 {
		t.Fatalf("cross-project send_message task_id: %d %v", code, obj)
	}
	if got, err := e.st.GetTask(t.Context(), tb); err != nil || got.Summary == "hijack" || got.Status != store.TaskWorking {
		t.Fatalf("task b changed: %+v %v", got, err)
	}
}
