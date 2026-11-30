package server

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// fakeProfiles replaces the profile helper run (never a real CLI or model) and the clock.
type fakeProfiles struct {
	mu      sync.Mutex
	prompts []string
	out     string
	err     error
	now     time.Time
}

func (f *fakeProfiles) runs() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.prompts)
}

func (f *fakeProfiles) last() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.prompts) == 0 {
		return ""
	}
	return f.prompts[len(f.prompts)-1]
}

func (f *fakeProfiles) set(out string, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.out, f.err = out, err
}

func (f *fakeProfiles) advance(d time.Duration) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.now = f.now.Add(d)
}

func installFakeProfiles(e *env) *fakeProfiles {
	f := &fakeProfiles{now: time.Now(), out: `{"structured_output":{"summary":"Fixing the login redirect","what":"The web app's auth and sessions"}}`}
	p := e.srv.profiles
	p.now = func() time.Time {
		f.mu.Lock()
		defer f.mu.Unlock()
		return f.now
	}
	p.run = func(_ context.Context, prompt string) ([]byte, error) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.prompts = append(f.prompts, prompt)
		if f.err != nil {
			return nil, f.err
		}
		return []byte(f.out), nil
	}
	return f
}

func (e *env) profileTick() {
	e.srv.profiles.tick()
	e.srv.profiles.wg.Wait()
}

func (e *env) profileOf(id string) *store.AgentProfile {
	e.t.Helper()
	p, err := e.st.GetAgentProfile(context.Background(), id)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil {
		e.t.Fatal(err)
	}
	return p
}

func TestParseProfile(t *testing.T) {
	s, w, err := parseProfile([]byte(`{"structured_output":{"summary":" a\n b ","what":"` + strings.Repeat("x", 400) + `"}}`))
	if err != nil || s != "a b" || len([]rune(w)) > profileLineLen+1 {
		t.Fatalf("%q %q %v", s, w, err)
	}
	if _, _, err := parseProfile([]byte(`{"structured_output":{"summary":"","what":" "}}`)); err == nil {
		t.Fatal("empty profile accepted")
	}
	if _, _, err := parseProfile([]byte(`nope`)); err == nil {
		t.Fatal("not json accepted")
	}
}

// A burst of messages is profiled once, after it settles; an unchanged agent is never run again; a
// change runs again only after the quiet and at most once per minGap; a failure is not retried until
// the content changes.
func TestAgentProfileDebounceAndInvalidation(t *testing.T) {
	e := newEnv(t)
	f := installFakeProfiles(e)
	sess := e.createSession()
	// Nothing to describe yet: no run.
	e.profileTick()
	if f.runs() != 0 {
		t.Fatalf("ran with no content: %d", f.runs())
	}
	for _, m := range []string{"looking at the login redirect", "the cookie path is wrong"} {
		e.catchupSays(sess, m)
		f.advance(5 * time.Second)
		e.profileTick()
	}
	if f.runs() != 0 {
		t.Fatalf("ran during the burst: %d", f.runs())
	}
	f.advance(profileQuiet)
	e.profileTick()
	if f.runs() != 1 {
		t.Fatalf("runs = %d, want 1", f.runs())
	}
	for _, want := range []string{"Describe the coding agent", "the cookie path is wrong", "Agent: " + sess.Name} {
		if !strings.Contains(f.last(), want) {
			t.Fatalf("prompt lacks %q:\n%s", want, f.last())
		}
	}
	p := e.profileOf(sess.ID)
	if p == nil || p.Summary != "Fixing the login redirect" || p.What != "The web app's auth and sessions" || p.Status != store.CatchupOK || p.Sig == "" {
		t.Fatalf("stored: %+v", p)
	}
	// Unchanged: never again.
	f.advance(time.Hour)
	e.profileTick()
	e.profileTick()
	if f.runs() != 1 {
		t.Fatalf("ran without a change: %d", f.runs())
	}
	// A task change counts as a change too; within minGap of the last run it waits.
	title := "Ship the cookie fix"
	task, err := e.st.CreateTask(context.Background(), sess.ProjectID, "", store.TaskFields{Title: &title})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.AddTaskAgent(context.Background(), task.ID, sess.ID, store.RoleAssigned); err != nil {
		t.Fatal(err)
	}
	f.advance(profileQuiet)
	e.profileTick() // seen now: its quiet starts
	f.advance(profileQuiet)
	e.profileTick()
	if f.runs() != 2 {
		t.Fatalf("change after the gap: runs = %d", f.runs())
	}
	e.catchupSays(sess, "and one more thing")
	f.advance(profileQuiet)
	e.profileTick()
	f.advance(profileQuiet)
	e.profileTick()
	if f.runs() != 2 {
		t.Fatalf("ran within minGap: %d", f.runs())
	}
	f.advance(profileMinGap)
	e.profileTick()
	if f.runs() != 3 {
		t.Fatalf("after minGap: runs = %d", f.runs())
	}
	// A failure keeps the old text, and is not retried until the content changes.
	f.set("", errors.New("boom"))
	e.catchupSays(sess, "failing run")
	f.advance(profileMinGap)
	e.profileTick()
	f.advance(profileQuiet)
	e.profileTick()
	if f.runs() != 4 {
		t.Fatalf("failing run: %d", f.runs())
	}
	if p := e.profileOf(sess.ID); p.Status != store.CatchupError || p.Summary != "Fixing the login redirect" || p.AttemptedSig == p.Sig {
		t.Fatalf("after a failure: %+v", p)
	}
	f.advance(time.Hour)
	e.profileTick()
	if f.runs() != 4 {
		t.Fatalf("a failure was retried without a change: %d", f.runs())
	}
	// The API lists it.
	code, o, _ := e.do("GET", "/api/v3/agent-profiles", nil, nil)
	ps, _ := o["profiles"].([]any)
	if code != 200 || len(ps) != 1 || ps[0].(map[string]any)["what"] != "The web app's auth and sessions" {
		t.Fatalf("GET agent-profiles: %d %v", code, o)
	}
}

// Archived agents and agents idle for longer than profileActive are never profiled.
func TestAgentProfileSkipsArchivedAndIdle(t *testing.T) {
	e := newEnv(t)
	f := installFakeProfiles(e)
	a := e.createSession()
	b := e.createSession()
	e.catchupSays(a, "work on a")
	e.catchupSays(b, "work on b")
	if err := e.st.SetSessionArchived(context.Background(), a.ID, true); err != nil {
		t.Fatal(err)
	}
	f.advance(profileActive + time.Hour) // b is idle now
	e.profileTick()
	if f.runs() != 0 {
		t.Fatalf("profiled an archived or idle agent: %d", f.runs())
	}
}
