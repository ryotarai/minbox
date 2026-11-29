package server

import (
	"bytes"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func clientLogBatch(n int) map[string]any {
	entries := make([]any, n)
	for i := range entries {
		entries[i] = map[string]any{"t": 1700000000000 + i, "event": "resize", "data": map[string]any{"inner": []int{951, 669}, "vis": "visible"}}
	}
	return map[string]any{"kind": "viewport", "session": "pl_abc", "entries": entries}
}

func TestClientLog(t *testing.T) {
	e := newEnv(t)
	buf := &syncBuf{}
	prev := log.Writer()
	log.SetOutput(buf)
	t.Cleanup(func() { log.SetOutput(prev) })
	path := filepath.Join(e.dir, "logs", "client-log.jsonl")

	// Not paired: 401, nothing written.
	if code, _, _ := e.do("POST", "/api/client-log", clientLogBatch(1), map[string]string{"Cookie": ""}); code != 401 {
		t.Fatalf("unpaired: %d", code)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("file written for an unpaired browser: %v", err)
	}

	// A paired browser's batch: one log line and one file line per entry.
	batch := clientLogBatch(2)
	batch["entries"].([]any)[1].(map[string]any)["event"] = "vis:hidden\nforged"
	code, obj, _ := e.do("POST", "/api/client-log", batch, map[string]string{"User-Agent": "Mozilla/5.0 (iPhone)"})
	if code != 200 || obj["logged"] != float64(2) {
		t.Fatalf("batch: %d %v", code, obj)
	}
	lines := strings.Split(strings.TrimSpace(buf.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("want 2 log lines, got %q", buf.String())
	}
	for _, want := range []string{`msg="client-log" kind=viewport session="pl_abc" device="Test browser" ua="Mozilla/5.0 (iPhone)" entry={"t":1700000000000,"event":"resize","data":{"inner":[951,669],"vis":"visible"}}`} {
		if !strings.Contains(lines[0], want) {
			t.Errorf("log line lacks %s: %s", want, lines[0])
		}
	}
	if !strings.Contains(lines[1], `"event":"vis:hidden forged"`) {
		t.Errorf("event not sanitized: %s", lines[1])
	}
	fi, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm() != 0o600 {
		t.Errorf("file mode %v", fi.Mode().Perm())
	}
	raw, _ := os.ReadFile(path)
	fl := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if len(fl) != 2 {
		t.Fatalf("file lines: %q", raw)
	}
	var rec map[string]any
	if err := json.Unmarshal([]byte(fl[0]), &rec); err != nil {
		t.Fatal(err)
	}
	if rec["kind"] != "viewport" || rec["session"] != "pl_abc" || rec["event"] != "resize" || rec["t"] != float64(1700000000000) || rec["ua"] != "Mozilla/5.0 (iPhone)" || rec["received"] == "" {
		t.Errorf("file record: %v", rec)
	}
	if d, _ := rec["data"].(map[string]any); d["vis"] != "visible" {
		t.Errorf("file record data: %v", rec["data"])
	}

	// Caps and malformed input: refused, nothing more written.
	before := len(raw)
	bad := []struct {
		name string
		body any
		code int
	}{
		{"too many entries", clientLogBatch(clientLogMaxEntries + 1), 413},
		{"no entries", map[string]any{"kind": "viewport", "entries": []any{}}, 400},
		{"bad kind", map[string]any{"kind": "Viewport!", "entries": clientLogBatch(1)["entries"]}, 400},
		{"missing kind", map[string]any{"entries": clientLogBatch(1)["entries"]}, 400},
		{"missing t", map[string]any{"kind": "viewport", "entries": []any{map[string]any{"event": "x"}}}, 400},
		{"missing event", map[string]any{"kind": "viewport", "entries": []any{map[string]any{"t": 1}}}, 400},
		{"data not an object", map[string]any{"kind": "viewport", "entries": []any{map[string]any{"t": 1, "event": "x", "data": "str"}}}, 400},
		{"entries not a list", map[string]any{"kind": "viewport", "entries": "x"}, 400},
		{"not JSON", "not json", 400},
		{"too big", map[string]any{"kind": "viewport", "entries": []any{map[string]any{"t": 1, "event": "x", "data": map[string]string{"s": strings.Repeat("x", clientLogMaxBody)}}}}, 413},
	}
	for _, b := range bad {
		var code int
		if s, ok := b.body.(string); ok {
			req, _ := http.NewRequest("POST", e.ts.URL+"/api/client-log", strings.NewReader(s))
			e.auth(req)
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			resp.Body.Close()
			code = resp.StatusCode
		} else {
			code, _, _ = e.do("POST", "/api/client-log", b.body, nil)
		}
		if code != b.code {
			t.Errorf("%s: %d, want %d", b.name, code, b.code)
		}
	}
	if raw, _ := os.ReadFile(path); len(raw) != before {
		t.Errorf("refused batches were written: %d → %d bytes", before, len(raw))
	}

	// Long strings are clipped; big data is replaced with its size.
	long := map[string]any{"kind": "viewport", "session": strings.Repeat("s", 500), "entries": []any{
		map[string]any{"t": 2, "event": strings.Repeat("e", 500), "data": map[string]string{"s": strings.Repeat("x", clientLogMaxData+10)}},
	}}
	if code, _, _ := e.do("POST", "/api/client-log", long, nil); code != 200 {
		t.Fatalf("long: %d", code)
	}
	raw, _ = os.ReadFile(path)
	fl = strings.Split(strings.TrimSpace(string(raw)), "\n")
	rec = nil
	_ = json.Unmarshal([]byte(fl[len(fl)-1]), &rec)
	if len(rec["session"].(string)) > clientLogMaxSession+3 || len(rec["event"].(string)) > clientLogMaxEvent+3 {
		t.Errorf("not clipped: %v", rec)
	}
	if d, _ := rec["data"].(map[string]any); d["truncated"] != true {
		t.Errorf("big data kept: %v", rec["data"])
	}
}

func TestClientLogRateLimit(t *testing.T) {
	e := newEnv(t)
	prev := log.Writer()
	log.SetOutput(&syncBuf{})
	t.Cleanup(func() { log.SetOutput(prev) })
	for i := 0; i < clientLogBurst; i++ {
		if code, _, _ := e.do("POST", "/api/client-log", clientLogBatch(1), nil); code != 200 {
			t.Fatalf("batch %d: %d", i, code)
		}
	}
	if code, _, _ := e.do("POST", "/api/client-log", clientLogBatch(1), nil); code != 429 {
		t.Fatalf("over the limit: %d", code)
	}

	// The bucket refills one batch per second, per client.
	var l clientLogLimiter
	now := time.Now()
	for i := 0; i < clientLogBurst; i++ {
		if !l.allow("a", now) {
			t.Fatalf("burst %d refused", i)
		}
	}
	if l.allow("a", now) {
		t.Fatal("11th in the same instant allowed")
	}
	if !l.allow("b", now) {
		t.Fatal("another client limited")
	}
	if !l.allow("a", now.Add(clientLogRefill)) || l.allow("a", now.Add(clientLogRefill)) {
		t.Fatal("refill is not one per second")
	}
}

func TestClientLogRotates(t *testing.T) {
	dir := t.TempDir()
	path := clientLogPath(dir)
	var f clientLogFile
	chunk := bytes.Repeat([]byte("x"), 1<<20)
	for i := 0; i < 6; i++ {
		if err := f.append(path, chunk); err != nil {
			t.Fatal(err)
		}
	}
	fi, err := os.Stat(path)
	if err != nil || fi.Size() > clientLogFileMax {
		t.Fatalf("current file: %v %v", fi, err)
	}
	old, err := os.Stat(path + ".1")
	if err != nil || old.Size() != 5<<20 {
		t.Fatalf("rotated file: %v %v", old, err)
	}
	if d, _ := os.Stat(filepath.Dir(path)); d.Mode().Perm() != 0o700 {
		t.Errorf("logs dir mode %v", d.Mode().Perm())
	}
}
