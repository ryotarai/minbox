package server

import (
	"encoding/json"
	"log"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// The Claude subscription's usage limits, as the agents see them.
//
// Claude Code measures its rate-limit windows from each API response (the status line's
// `rate_limits`: five_hour and seven_day, or a Claude gateway's spend_limit) and hands them to mods
// through the `session.measure` hook. The minbox mod forwards them as a `usage` event (POST
// /api/agent/event); no credential is read and no Anthropic API is called by minbox.
//
// The server keeps the latest report from any agent: the windows belong to the account the
// reporting Claude Code is signed in to, and minbox cannot tell accounts apart, so agents signed in
// to different accounts (on other hosts, say) overwrite each other's figures. The report names the
// agent that sent it, and when.

// usageWindow is one rate-limit window.
type usageWindow struct {
	// Kind: five_hour, seven_day, or a gateway's spend_limit.
	Kind string `json:"kind"`
	// UsedPercent: how much of the window is used, 0 to 100 (past 100 on an exceeded spend limit).
	UsedPercent float64 `json:"used_percent"`
	// ResetsAt: when the window resets (absent when not reported).
	ResetsAt *time.Time `json:"resets_at,omitempty"`
}

// usageSnapshot is the latest report.
type usageSnapshot struct {
	Windows    []usageWindow `json:"windows"`
	ReportedAt time.Time     `json:"reported_at"`
	// The agent that reported it.
	SessionID   string `json:"session_id"`
	SessionName string `json:"session_name,omitempty"`
	HostID      string `json:"host_id,omitempty"`
	HostName    string `json:"host_name,omitempty"`
}

// usageState holds the latest snapshot, kept in <data dir>/usage.json across restarts.
type usageState struct {
	mu     sync.Mutex
	loaded bool
	snap   *usageSnapshot
}

const maxUsageWindows = 8

// usageEventWindow is a window as the mod reports it.
type usageEventWindow struct {
	Kind        string   `json:"kind"`
	UsedPercent *float64 `json:"used_percent"`
	ResetsAt    string   `json:"resets_at"`
}

// cleanUsageWindows validates what an agent reported: known-looking kinds, finite percentages,
// parsable reset times. Windows that do not validate are dropped.
func cleanUsageWindows(in []usageEventWindow) []usageWindow {
	out := []usageWindow{}
	seen := map[string]bool{}
	for _, w := range in {
		kind := strings.TrimSpace(w.Kind)
		if kind == "" || len(kind) > 40 || seen[kind] || w.UsedPercent == nil {
			continue
		}
		p := *w.UsedPercent
		if math.IsNaN(p) || math.IsInf(p, 0) || p < 0 || p > 1000 {
			continue
		}
		win := usageWindow{Kind: kind, UsedPercent: math.Round(p*10) / 10}
		if w.ResetsAt != "" {
			if t, err := time.Parse(time.RFC3339, w.ResetsAt); err == nil {
				t = t.UTC()
				win.ResetsAt = &t
			}
		}
		seen[kind] = true
		out = append(out, win)
		if len(out) == maxUsageWindows {
			break
		}
	}
	return out
}

func (s *Server) usageFile() string { return filepath.Join(s.cfg.DataDir, "usage.json") }

// usageLoad reads the kept snapshot once (callers hold usage.mu).
func (s *Server) usageLoad() {
	if s.usage.loaded {
		return
	}
	s.usage.loaded = true
	if s.cfg.DataDir == "" {
		return
	}
	b, err := os.ReadFile(s.usageFile())
	if err != nil {
		return
	}
	var snap usageSnapshot
	if json.Unmarshal(b, &snap) == nil && len(snap.Windows) > 0 {
		s.usage.snap = &snap
	}
}

// recordUsage stores an agent's report and tells the browsers. An empty report (an agent off a
// subscription, or before its first reading) changes nothing: another agent's figures stay.
func (s *Server) recordUsage(sess *store.Session, windows []usageWindow) {
	if len(windows) == 0 {
		return
	}
	snap := &usageSnapshot{Windows: windows, ReportedAt: s.nowFn().UTC(), SessionID: sess.ID, SessionName: sess.Name, HostID: sess.HostID}
	s.usage.mu.Lock()
	s.usageLoad()
	s.usage.snap = snap
	s.usage.mu.Unlock()
	if s.cfg.DataDir != "" {
		b, _ := json.Marshal(snap)
		tmp := s.usageFile() + ".tmp"
		if err := os.WriteFile(tmp, b, 0o600); err == nil {
			err = os.Rename(tmp, s.usageFile())
			if err != nil {
				log.Printf("usage: %v", err)
			}
		}
	}
	s.hub.publish(Event{Type: "usage"})
}

// GET /api/v3/usage: {usage: snapshot | null}, the latest usage-limit report of any Claude agent.
func (s *Server) v3Usage(w http.ResponseWriter, r *http.Request) {
	s.usage.mu.Lock()
	s.usageLoad()
	var snap *usageSnapshot
	if s.usage.snap != nil {
		c := *s.usage.snap
		snap = &c
	}
	s.usage.mu.Unlock()
	if snap != nil {
		snap.HostName = s.hostNames(r.Context())[snap.HostID]
		if sess, err := s.store.GetSession(r.Context(), snap.SessionID); err == nil {
			snap.SessionName = sess.Name
		}
	}
	writeJSON(w, 200, map[string]any{"usage": snap})
}
