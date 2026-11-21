package server

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"
)

// The web app's crash reports (web/src/lib/crash.ts): a render error, a failed chunk load or an
// unhandled error in the browser, sent so a crash on a phone can be diagnosed from the server's log.
// One line per report; nothing is stored.

const (
	clientErrMaxBody  = 16 << 10 // bytes of JSON a report may have
	clientErrPerMin   = 20       // reports logged per minute (all browsers); more are refused
	clientErrMaxFrame = 6        // stack lines kept
)

type clientErrLimiter struct {
	mu    sync.Mutex
	start time.Time
	n     int
}

// allow counts a report in the current minute's window.
func (l *clientErrLimiter) allow(now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if now.Sub(l.start) >= time.Minute {
		l.start, l.n = now, 0
	}
	if l.n >= clientErrPerMin {
		return false
	}
	l.n++
	return true
}

// logLine makes browser text safe for one log line: no control characters, clipped.
func logLine(s string, n int) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f || r == ' ' || r == ' ' {
			return ' '
		}
		return r
	}, s)
	return clip(strings.Join(strings.Fields(s), " "), n)
}

// topFrames: the first stack lines, each trimmed, joined with " | ".
func topFrames(stack string, n int) string {
	var out []string
	for _, ln := range strings.Split(stack, "\n") {
		if ln = logLine(ln, 200); ln == "" {
			continue
		}
		out = append(out, ln)
		if len(out) == n {
			break
		}
	}
	return strings.Join(out, " | ")
}

func (s *Server) clientError(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, clientErrMaxBody)
	var req struct {
		Kind           string `json:"kind"`
		Message        string `json:"message"`
		Stack          string `json:"stack"`
		ComponentStack string `json:"component_stack"`
		Build          string `json:"build"`
		Route          string `json:"route"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			httpError(w, http.StatusRequestEntityTooLarge, "report too large")
			return
		}
		httpError(w, 400, "invalid JSON")
		return
	}
	if !s.clientErrs.allow(time.Now()) {
		httpError(w, http.StatusTooManyRequests, "too many reports")
		return
	}
	device := ""
	if t := trustOf(r); t.device != nil {
		device = t.device.Name
	}
	log.Printf("client error: kind=%q version=%s build=%q device=%q route=%q ua=%q message=%q stack=%q components=%q",
		logLine(req.Kind, 20), Version, logLine(req.Build, 80), logLine(device, 80), logLine(req.Route, 200),
		logLine(r.UserAgent(), 300), logLine(req.Message, 500), topFrames(req.Stack, clientErrMaxFrame),
		topFrames(req.ComponentStack, clientErrMaxFrame))
	w.WriteHeader(http.StatusNoContent)
}
