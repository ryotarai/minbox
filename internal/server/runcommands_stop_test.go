package server

import (
	"context"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/ryotarai/minbox/internal/store"
	"github.com/ryotarai/minbox/internal/termhost"
)

// Stopping commands the person allowed (runcommands.go stopRunCommand).

// pidAlive answers the pid written in file and whether that process still exists.
func pidAlive(t *testing.T, file string) (int, bool) {
	t.Helper()
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil {
		t.Fatal(err)
	}
	return pid, syscall.Kill(pid, 0) == nil
}

func stopCmd(t *testing.T, e *env, msg, id string, hdr map[string]string) (int, map[string]any) {
	t.Helper()
	code, o, _ := e.do("POST", "/api/v3/messages/"+msg+"/commands/"+id+"/stop", nil, hdr)
	return code, o
}

func waitFile(t *testing.T, p string) {
	t.Helper()
	waitFor(t, "the command to start", func() bool {
		_, err := os.Stat(p)
		return err == nil
	})
}

func shortStopGrace(t *testing.T) {
	old, oldHost := runCmdStopGrace, termhost.ExecStopGrace
	runCmdStopGrace, termhost.ExecStopGrace = 500*time.Millisecond, 500*time.Millisecond
	t.Cleanup(func() { runCmdStopGrace, termhost.ExecStopGrace = old, oldHost })
}

// TestRunCommandsStop: the person stops a running command: its whole process group (a background
// child too) ends, the output so far is kept, the queued ones after it are skipped, and the agent
// gets one result with each command's status. A queued one can be skipped alone.
func TestRunCommandsStop(t *testing.T) {
	shortStopGrace(t)
	e := newEnv(t)
	sess := e.createSession()
	msg, ids := sendCommands(t, e, sess,
		map[string]any{"command": "echo started; sleep 30 & echo $! > child.pid; touch ready; wait", "description": "long"},
		map[string]any{"command": "echo never > skipped1.txt"},
		map[string]any{"command": "echo never > skipped2.txt"},
		map[string]any{"command": "echo later"},
	)
	// Not allowed yet: deny it instead.
	if code, _ := stopCmd(t, e, msg, ids[3], nil); code != 409 {
		t.Fatalf("stop of a pending command: %d", code)
	}
	e.do("POST", "/api/v3/messages/"+msg+"/commands", map[string]any{"allow": ids[:3]}, nil)
	waitFile(t, filepath.Join(e.dir, "ready"))
	if cs := runCmds(t, e, msg); cs[0].State != store.RunRunning || cs[0].StartedAt == nil {
		t.Fatalf("running = %+v", cs[0])
	}
	// A queued one alone.
	code, o := stopCmd(t, e, msg, ids[2], nil)
	if code != 200 || o["result"] != "skipped" || o["changed"] != true {
		t.Fatalf("skip: %d %v", code, o)
	}
	if cs := runCmds(t, e, msg); cs[2].State != store.RunDone || cs[2].Stop != store.RunSkipped || cs[1].State != store.RunAllowed || cs[0].State != store.RunRunning {
		t.Fatalf("after skip = %+v", cs)
	}
	// The running one: stopped, and the queued one after it skipped.
	code, o = stopCmd(t, e, msg, ids[0], nil)
	if code != 200 || o["result"] != "stopping" {
		t.Fatalf("stop: %d %v", code, o)
	}
	res := resultOf(t, e, msg)
	cs := runCmds(t, e, msg)
	if cs[0].State != store.RunDone || cs[0].Stop != store.RunStopped || cs[0].StoppedBy != "Test browser" || !strings.Contains(cs[0].Output, "started") || cs[0].TimedOut || cs[0].Error != "" {
		t.Fatalf("stopped = %+v", cs[0])
	}
	if cs[1].Stop != store.RunSkipped || cs[1].StoppedBy != "Test browser" || cs[3].State != store.RunPending {
		t.Fatalf("others = %+v", cs)
	}
	for _, f := range []string{"skipped1.txt", "skipped2.txt"} {
		if _, err := os.Stat(filepath.Join(e.dir, f)); err == nil {
			t.Fatalf("%s: a skipped command ran", f)
		}
	}
	waitFor(t, "the background child to be gone", func() bool {
		_, alive := pidAlive(t, filepath.Join(e.dir, "child.pid"))
		return !alive
	})
	for _, want := range []string{"0 ran, 1 stopped by the person, 2 skipped, 0 denied (3 of the 4 commands", "### Command 1: stopped by the person after", "the output is what it wrote until then", "Output:\n```text\nstarted\n", "### Command 2: skipped by the person, not run", "### Command 3: skipped by the person, not run", "do not run them again yourself"} {
		if !strings.Contains(res.Body, want) {
			t.Errorf("result lacks %q:\n%s", want, res.Body)
		}
	}
	// Again: nothing to stop.
	code, o = stopCmd(t, e, msg, ids[0], nil)
	if code != 200 || o["changed"] != false || !strings.Contains(o["result"].(string), "already finished") {
		t.Fatalf("second stop: %d %v", code, o)
	}
	if code, _ := stopCmd(t, e, msg, "cmd_nope", nil); code != 404 {
		t.Fatalf("unknown command: %d", code)
	}
}

// TestRunCommandsStopEscalates: a command that ignores SIGTERM (and its children, which inherit
// that) is killed with SIGKILL after the grace.
func TestRunCommandsStopEscalates(t *testing.T) {
	shortStopGrace(t)
	e := newEnv(t)
	sess := e.createSession()
	msg, ids := sendCommands(t, e, sess, map[string]any{"command": "trap '' TERM; echo stubborn; sleep 30 & echo $! > child.pid; touch ready; wait; echo after-wait; sleep 30"})
	e.do("POST", "/api/v3/messages/"+msg+"/commands", map[string]any{"allow": ids}, nil)
	waitFile(t, filepath.Join(e.dir, "ready"))
	start := time.Now()
	if code, o := stopCmd(t, e, msg, ids[0], nil); code != 200 || o["result"] != "stopping" {
		t.Fatalf("stop: %d %v", code, o)
	}
	res := resultOf(t, e, msg)
	if d := time.Since(start); d > 10*time.Second {
		t.Fatalf("took %v", d)
	}
	c := runCmds(t, e, msg)[0]
	if c.Stop != store.RunStopped || c.ExitCode != -1 || !strings.Contains(c.Output, "stubborn") {
		t.Fatalf("stopped = %+v", c)
	}
	waitFor(t, "the child to be killed", func() bool {
		_, alive := pidAlive(t, filepath.Join(e.dir, "child.pid"))
		return !alive
	})
	if !strings.Contains(res.Body, "stopped by the person after") || !strings.Contains(res.Body, "(killed;") {
		t.Fatalf("result = %s", res.Body)
	}
}

// TestRunCommandsStopOnlyThePerson: the agent's token cannot stop a command; nor can a request
// without a paired browser.
func TestRunCommandsStopOnlyThePerson(t *testing.T) {
	shortStopGrace(t)
	e := newEnv(t)
	sess := e.createSession()
	msg, ids := sendCommands(t, e, sess, map[string]any{"command": "touch ready; sleep 30"})
	e.do("POST", "/api/v3/messages/"+msg+"/commands", map[string]any{"allow": ids}, nil)
	waitFile(t, filepath.Join(e.dir, "ready"))
	for _, hdr := range []map[string]string{
		{"Authorization": "Bearer " + sess.Token, "Cookie": ""},
		{"Authorization": "Bearer " + sess.Token, "Cookie": "minbox_device=" + sess.Token},
		{"Cookie": ""},
	} {
		if code, _ := stopCmd(t, e, msg, ids[0], hdr); code != 401 {
			t.Fatalf("stop without the person (%v): %d", hdr, code)
		}
	}
	if code, _, _ := e.do("POST", "/api/agent/messages/"+msg+"/commands/"+ids[0]+"/stop", nil, map[string]string{"Authorization": "Bearer " + sess.Token, "Cookie": ""}); code != 404 {
		t.Fatalf("agent API stop route: %d", code)
	}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/api/v3/messages/"+msg+"/commands/"+ids[0]+"/stop", nil)
	req.SetPathValue("id", msg)
	req.SetPathValue("cmd", ids[0])
	e.srv.stopRunCommand(rec, req)
	if rec.Code != 403 {
		t.Fatalf("handler without a device: %d", rec.Code)
	}
	if c := runCmds(t, e, msg)[0]; c.State != store.RunRunning {
		t.Fatalf("stopped without the person: %+v", c)
	}
	if code, _ := stopCmd(t, e, msg, ids[0], nil); code != 200 {
		t.Fatalf("the person's stop: %d", code)
	}
	resultOf(t, e, msg)
}

// TestRunCommandsStopOnRemoteHost: a command on another host is stopped there (POST
// /exec/{id}/stop): its process group ends and its output so far comes back.
func TestRunCommandsStopOnRemoteHost(t *testing.T) {
	shortStopGrace(t)
	e := newEnv(t)
	e.srv.pairPoll = 50 * time.Millisecond
	hostURL, hostDir, _ := remoteHost(t, "", "")
	hostID := pairHost(t, e, hostURL, hostDir)
	work := t.TempDir()
	e.srv.sessions.cfg.ClaudeCommand = []string{"/bin/sh", "-c", "sleep 30"}
	code, obj, _ := e.do("POST", "/api/sessions", map[string]string{"cwd": work, "name": "remote", "host_id": hostID}, nil)
	if code != 201 {
		t.Fatalf("create: %d %v", code, obj)
	}
	sess, _ := e.st.GetSession(context.Background(), obj["id"].(string))
	msg, ids := sendCommands(t, e, sess, map[string]any{"command": "echo remote-started; sleep 30 & echo $! > child.pid; touch ready; wait"})
	e.do("POST", "/api/v3/messages/"+msg+"/commands", map[string]any{"allow": ids}, nil)
	waitFile(t, filepath.Join(work, "ready"))
	if code, o := stopCmd(t, e, msg, ids[0], nil); code != 200 || o["result"] != "stopping" {
		t.Fatalf("stop: %d %v", code, o)
	}
	res := resultOf(t, e, msg)
	c := runCmds(t, e, msg)[0]
	if c.Stop != store.RunStopped || c.Error != "" || !strings.Contains(c.Output, "remote-started") {
		t.Fatalf("remote stop = %+v", c)
	}
	waitFor(t, "the remote child to be gone", func() bool {
		_, alive := pidAlive(t, filepath.Join(work, "child.pid"))
		return !alive
	})
	if !strings.Contains(res.Body, "1 stopped by the person") || !strings.Contains(res.Body, "remote-started") {
		t.Fatalf("result = %s", res.Body)
	}
}
