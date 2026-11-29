package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"sync"
	"time"
)

// Client diagnostic logs (web/src/lib/viewportLog.ts): batches of timestamped events a browser
// records while a diagnostics switch is on (Viewport diagnostics), sent so the sequence of events on a
// device we cannot reproduce on can be read from the server's log instead of screenshots. Each entry is
// one line in the server's log and one JSON line in <data dir>/logs/client-log.jsonl.

const (
	clientLogMaxBody    = 64 << 10 // bytes of JSON a batch may have
	clientLogMaxEntries = 200      // entries a batch may have
	clientLogMaxEvent   = 64       // characters of an entry's event name
	clientLogMaxSession = 64       // characters of the batch's session (page-load id)
	clientLogMaxData    = 4 << 10  // bytes of an entry's data as compact JSON; more is replaced
	clientLogFileMax    = 5 << 20  // bytes of client-log.jsonl before it is rotated to .1
	clientLogBurst      = 10       // batches a client may send at once...
	clientLogRefill     = time.Second
	clientLogMaxClients = 1000 // limiter entries kept; more resets the map
)

var clientLogKind = regexp.MustCompile(`^[a-z0-9_-]{1,32}$`)

// clientLogLimiter is a token bucket per client (paired device, else remote address):
// clientLogBurst tokens, one back every clientLogRefill (10 batches per 10 s).
type clientLogLimiter struct {
	mu      sync.Mutex
	buckets map[string]*clientLogBucket
}

type clientLogBucket struct {
	tokens float64
	at     time.Time
}

func (l *clientLogLimiter) allow(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.buckets == nil || len(l.buckets) >= clientLogMaxClients {
		l.buckets = map[string]*clientLogBucket{}
	}
	b := l.buckets[key]
	if b == nil {
		b = &clientLogBucket{tokens: clientLogBurst, at: now}
		l.buckets[key] = b
	}
	b.tokens += float64(now.Sub(b.at)) / float64(clientLogRefill)
	if b.tokens > clientLogBurst {
		b.tokens = clientLogBurst
	}
	b.at = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// clientLogFile appends to <data dir>/logs/client-log.jsonl (0600), rotating it to .1 past
// clientLogFileMax.
type clientLogFile struct {
	mu sync.Mutex
}

func clientLogPath(dataDir string) string {
	return filepath.Join(dataDir, "logs", "client-log.jsonl")
}

func (f *clientLogFile) append(path string, lines []byte) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	if fi, err := os.Stat(path); err == nil && fi.Size()+int64(len(lines)) > clientLogFileMax {
		if err := os.Rename(path, path+".1"); err != nil {
			return err
		}
	}
	fh, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	_, err = fh.Write(lines)
	if cerr := fh.Close(); err == nil {
		err = cerr
	}
	return err
}

// clientLogEntry is one entry as logged: compact JSON, one line.
type clientLogEntry struct {
	T     int64           `json:"t"`
	Event string          `json:"event"`
	Data  json.RawMessage `json:"data,omitempty"`
}

// clientLogData: an entry's data as compact JSON (an object, or nothing); too big is replaced
// with its size.
func clientLogData(raw json.RawMessage) (json.RawMessage, bool) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || string(raw) == "null" {
		return nil, true
	}
	if raw[0] != '{' {
		return nil, false
	}
	var buf bytes.Buffer
	if json.Compact(&buf, raw) != nil {
		return nil, false
	}
	if buf.Len() > clientLogMaxData {
		b, _ := json.Marshal(map[string]any{"truncated": true, "bytes": buf.Len()})
		return b, true
	}
	return buf.Bytes(), true
}

func (s *Server) clientLog(w http.ResponseWriter, r *http.Request) {
	t := trustOf(r)
	if t.device == nil {
		httpError(w, http.StatusUnauthorized, "this browser is not paired with this minbox")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, clientLogMaxBody)
	var req struct {
		Kind    string `json:"kind"`
		Session string `json:"session"`
		Entries []struct {
			T     *int64          `json:"t"`
			Event string          `json:"event"`
			Data  json.RawMessage `json:"data"`
		} `json:"entries"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			httpError(w, http.StatusRequestEntityTooLarge, "batch too large")
			return
		}
		httpError(w, 400, "invalid JSON")
		return
	}
	if !clientLogKind.MatchString(req.Kind) {
		httpError(w, 400, "kind must be 1-32 of a-z, 0-9, _ and -")
		return
	}
	if len(req.Entries) == 0 {
		httpError(w, 400, "no entries")
		return
	}
	if len(req.Entries) > clientLogMaxEntries {
		httpError(w, http.StatusRequestEntityTooLarge, "too many entries")
		return
	}
	entries := make([]clientLogEntry, 0, len(req.Entries))
	for i, e := range req.Entries {
		ev := logLine(e.Event, clientLogMaxEvent)
		if e.T == nil || ev == "" {
			httpError(w, 400, "entry "+strconv.Itoa(i)+": t and event are required")
			return
		}
		data, ok := clientLogData(e.Data)
		if !ok {
			httpError(w, 400, "entry "+strconv.Itoa(i)+": data must be an object")
			return
		}
		entries = append(entries, clientLogEntry{T: *e.T, Event: ev, Data: data})
	}
	key := "device:" + t.device.ID
	if !s.clientLogs.allow(key, time.Now()) {
		httpError(w, http.StatusTooManyRequests, "too many batches")
		return
	}

	session := logLine(req.Session, clientLogMaxSession)
	ua := logLine(r.UserAgent(), 300)
	device := logLine(t.device.Name, 80)
	now := time.Now().UTC().Format(time.RFC3339Nano)
	var file bytes.Buffer
	for _, e := range entries {
		line, _ := json.Marshal(e)
		log.Printf("msg=%q kind=%s session=%q device=%q ua=%q entry=%s", "client-log", req.Kind, session, device, ua, line)
		rec, _ := json.Marshal(struct {
			Received string          `json:"received"`
			Kind     string          `json:"kind"`
			Session  string          `json:"session,omitempty"`
			Device   string          `json:"device,omitempty"`
			UA       string          `json:"ua,omitempty"`
			T        int64           `json:"t"`
			Event    string          `json:"event"`
			Data     json.RawMessage `json:"data,omitempty"`
		}{now, req.Kind, session, device, ua, e.T, e.Event, e.Data})
		file.Write(rec)
		file.WriteByte('\n')
	}
	if err := s.clientLogFile.append(clientLogPath(s.cfg.DataDir), file.Bytes()); err != nil {
		log.Printf("client-log: writing %s: %v", clientLogPath(s.cfg.DataDir), err)
	}
	writeJSON(w, http.StatusOK, map[string]int{"logged": len(entries)})
}
