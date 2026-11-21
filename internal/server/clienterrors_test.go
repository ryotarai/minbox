package server

import (
	"bytes"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"
)

// syncBuf is a log destination the handler's goroutines and the test share.
type syncBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuf) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuf) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

func TestClientErrorReport(t *testing.T) {
	e := newEnv(t)
	buf := &syncBuf{}
	prev := log.Writer()
	log.SetOutput(buf)
	t.Cleanup(func() { log.SetOutput(prev) })

	// A paired browser's report: one sanitized line in the log.
	report := map[string]string{
		"kind":            "render",
		"message":         "TypeError: x is undefined\nforged line",
		"stack":           "TypeError: x\n    at A (app.js:1:2)\n    at B (app.js:3:4)\n" + strings.Repeat("    at C (app.js:5:6)\n", 20),
		"component_stack": "\n    at Pane\n    at App",
		"build":           "index-abc123.js",
		"route":           "#v=agent&s=ses_1",
	}
	if code, obj, _ := e.do("POST", "/api/v3/client-errors", report, map[string]string{"User-Agent": "Mozilla/5.0 (iPhone)"}); code != 204 {
		t.Fatalf("report: %d %v", code, obj)
	}
	out := buf.String()
	lines := strings.Split(strings.TrimSpace(out), "\n")
	if len(lines) != 1 {
		t.Fatalf("want one log line, got %d: %q", len(lines), out)
	}
	for _, want := range []string{`client error: kind="render"`, `build="index-abc123.js"`, `device="Test browser"`, `route="#v=agent&s=ses_1"`, `ua="Mozilla/5.0 (iPhone)"`, `message="TypeError: x is undefined forged line"`, `at A (app.js:1:2) | at B (app.js:3:4)`, `components="at Pane | at App"`} {
		if !strings.Contains(out, want) {
			t.Errorf("log lacks %s: %s", want, out)
		}
	}
	if n := strings.Count(out, "at C"); n != clientErrMaxFrame-3 {
		t.Errorf("stack frames kept: %d at C in %s", n, out)
	}

	// Not paired: refused before anything is logged.
	buf.mu.Lock()
	buf.b.Reset()
	buf.mu.Unlock()
	if code, _, _ := e.do("POST", "/api/v3/client-errors", report, map[string]string{"Cookie": ""}); code != 401 {
		t.Fatalf("unpaired: %d", code)
	}
	// Too big: 413.
	big := map[string]string{"kind": "render", "message": strings.Repeat("x", clientErrMaxBody+10)}
	if code, _, _ := e.do("POST", "/api/v3/client-errors", big, nil); code != 413 {
		t.Fatalf("too big: %d", code)
	}
	if buf.String() != "" {
		t.Fatalf("refused reports were logged: %s", buf.String())
	}

	// The rate limit: after clientErrPerMin reports in a minute, 429 until the window moves on.
	e.srv.clientErrs = clientErrLimiter{}
	for i := 0; i < clientErrPerMin; i++ {
		if code, _, _ := e.do("POST", "/api/v3/client-errors", map[string]string{"kind": "error", "message": "m"}, nil); code != 204 {
			t.Fatalf("report %d: %d", i, code)
		}
	}
	if code, _, _ := e.do("POST", "/api/v3/client-errors", map[string]string{"kind": "error", "message": "m"}, nil); code != 429 {
		t.Fatalf("over the limit: %d", code)
	}
	if !e.srv.clientErrs.allow(time.Now().Add(time.Minute)) {
		t.Fatal("a new minute allows reports again")
	}
}

// A page open across a redeploy asks for the old build's chunks: a missing build file is a 404 (the
// import fails as a chunk-load error), while every other path is still the app.
func TestMissingAssetIs404NotTheApp(t *testing.T) {
	e := newEnv(t)
	e.srv.web = fstest.MapFS{
		"index.html":           {Data: []byte("<html>app</html>")},
		"assets/index-new.js":  {Data: []byte("console.log(1)")},
		"assets/index-new.css": {Data: []byte("body{}")},
	}
	e.srv.handler = e.srv.routes()
	get := func(p string) (int, http.Header, string) {
		t.Helper()
		req, _ := http.NewRequest("GET", e.ts.URL+p, nil)
		resp, err := http.DefaultClient.Do(e.auth(req))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, resp.Header, string(b)
	}
	for p, ctype := range map[string]string{"/assets/index-new.js": "javascript", "/assets/index-new.css": "text/css"} {
		if code, h, _ := get(p); code != 200 || !strings.Contains(h.Get("Content-Type"), ctype) || h.Get("Cache-Control") != "public, max-age=31536000, immutable" {
			t.Fatalf("%s: %d %v", p, code, h)
		}
	}
	for _, p := range []string{"/assets/FilesPane-old.js", "/assets/index-old.css", "/assets/whatever", "/chunk-old.mjs", "/fonts/x.woff2"} {
		if code, h, body := get(p); code != 404 || strings.Contains(body, "<html>") || h.Get("Cache-Control") != "no-cache" {
			t.Fatalf("%s: %d %v %q", p, code, h, body)
		}
	}
	for _, p := range []string{"/", "/settings", "/some/route", "/agent.v3"} {
		if code, h, body := get(p); code != 200 || body != "<html>app</html>" || !strings.HasPrefix(h.Get("Content-Type"), "text/html") {
			t.Fatalf("%s: %d %v %q", p, code, h, body)
		}
	}
}
