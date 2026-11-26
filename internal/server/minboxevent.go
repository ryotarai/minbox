package server

import (
	"strings"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// minbox's own messages in Chief's stream: the results of Chief's confirmations (chief_result,
// chiefconfirm.go), stored as delivered so they never start a turn of Chief's, and the digests of
// events minbox once pushed to Chief (chief_digest: none are made now; older ones stay stored and
// shown). Chief runs only when the person writes to it; it reads these on demand (read_stream,
// chief_read), each in a <minbox_event> tag so it never reads as the person's words.

// KindChiefDigest marks a digest of events minbox once sent Chief (none are made now).
const KindChiefDigest = "chief_digest"

// minboxOwnKind: a message minbox wrote into an agent's stream (stored as the person's, author user),
// never the person's words.
func minboxOwnKind(kind string) bool {
	switch kind {
	case KindContinue, store.KindRunResult, KindIdleNudge, KindChiefResult, KindChiefDigest, KindPromptUpdate:
		return true
	}
	return false
}

// minboxEventKind is the kind="…" of a minbox event a message of this kind is given to an agent as
// (minboxEvent), or "" when it is not one.
func minboxEventKind(kind string) string {
	switch kind {
	case KindChiefDigest:
		return "digest"
	case KindChiefResult:
		return "confirm_result"
	}
	return ""
}

// minboxEventEscape writes & < > as XML entities, so text inside a minbox_event (agent-written titles
// and reports in an old digest) can neither end the tag nor open another one.
var minboxEventEscape = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

// minboxEvent is minbox's own message as an agent reads it (an old digest, a confirmation's result):
// the text in a <minbox_event> tag, so it never reads as the person's words. The person's view shows
// the stored text as it is; only what an agent is given is wrapped. kind is one of minboxEventKind's
// constants (never agent text); the body is escaped whole.
func minboxEvent(kind string, at time.Time, body string) string {
	attrs := ` kind="` + kind + `"`
	if !at.IsZero() {
		attrs += ` at="` + at.UTC().Format(time.RFC3339) + `"`
	}
	return "<minbox_event" + attrs + ">\n" + minboxEventEscape.Replace(strings.TrimSpace(body)) + "\n</minbox_event>"
}
