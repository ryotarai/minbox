package server

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/ryotarai/minbox/internal/store"
)

// Prompt updates: what an agent was given of minbox's text (its prompt bundle: the standing
// instructions and every minbox tool's description), and the diff a new minbox sends it.
//
// Most of that text already reaches a running agent without a restart (docs/mod-protocol.md): the
// tool set is fetched again when a heartbeat names another tools_version, a local Claude Code gets
// the instructions as a system prompt section its mod refreshes, and the prompt context repeats the
// current instructions now and then. But Pi, OpenCode and a Claude Code on another machine have the
// instructions on their command line, a description that changed may wait for a new conversation or
// a compaction, and nothing tells the agent that its rules changed. So:
//
//   - every start records the bundle the agent gets (spawn: recordPrompt), by hash, with the minbox
//     version; the bundle's text is kept once per hash (store.SetSessionPrompt);
//   - the first time a running agent reaches this server process (a hello or a heartbeat: the agent
//     outlived a minbox restart), promptCheck compares the recorded bundle with the current one and,
//     when they differ, posts one message of kind prompt_update into the agent's stream with the diff
//     per section, wrapped in <minbox_event kind="prompt_update" from="…" to="…">, and records the
//     new bundle in the same transaction, so the diff is delivered exactly once. It is delivered like
//     every message of minbox's (the pending poll, wakeText: as stored). The same transaction moves
//     the session's RunPrompt to the current instructions, so the stale check (stale.go) stops
//     asking for a restart the diff made unnecessary;
//   - a settings change the instructions follow (prompt_extra, orchestrator_prompt) checks every
//     agent that reached this process already the same way (promptRecheck).
//
// An ended or archived session is skipped: its next start records the bundle without a diff. A
// session with no record (started by an older minbox) only gets one. Chief is checked like any
// agent, with its own bundle.

// KindPromptUpdate marks minbox's message to an agent with the diff of its prompt bundle.
const KindPromptUpdate = store.KindPromptUpdate

// promptUpdateMax is the most bytes of a prompt_update message: the sections that do not fit are
// named only.
const promptUpdateMax = 20 * 1024

// promptDiffContext is how many unchanged lines a hunk shows around a change.
const promptDiffContext = 2

// promptHarness is the bundle's family as the record names it: claude, pi, opencode, or chief.
func promptHarness(sess *store.Session) string {
	if sess.Role == store.RoleChief {
		return "chief"
	}
	return sessKind(sess)
}

// promptBundleOf is the text a start of sess gives the agent now, per section: the instructions
// (instructionsWith: the same text the command line, the mod's prompt section and the prompt context
// carry) and each minbox tool's description, in the order the tool set lists them.
func promptBundleOf(stored map[string]json.RawMessage, sess *store.Session) []store.PromptSection {
	secs := []store.PromptSection{{Name: "Standing instructions", Text: instructionsWith(stored, sess)}}
	for _, t := range manifestOf(sess).Tools {
		secs = append(secs, store.PromptSection{Name: "Tool " + t.Name + " (description)", Text: t.Description})
	}
	return secs
}

// promptBundleHash is a short hash of a bundle (its harness included, so equal texts of two
// harnesses stay apart).
func promptBundleHash(harness string, secs []store.PromptSection) string {
	b, _ := json.Marshal(struct {
		Harness  string                `json:"harness"`
		Sections []store.PromptSection `json:"sections"`
	}{harness, secs})
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])[:12]
}

// promptTracked: the session's agent gets minbox's text (not a shell).
func promptTracked(sess *store.Session) bool {
	return sess != nil && sess.Kind != store.KindShell
}

// recordPrompt records the bundle a start of sess gives the agent (spawn), without a diff.
func (m *sessionManager) recordPrompt(ctx context.Context, sess *store.Session) {
	if !promptTracked(sess) {
		return
	}
	stored, _ := m.store.Settings(ctx)
	secs := promptBundleOf(stored, sess)
	if err := m.store.SetSessionPrompt(ctx, sess.ID, promptBundleHash(promptHarness(sess), secs), Version, secs); err != nil {
		log.Printf("session %s (%s): record the prompt bundle: %v", sess.ID, sess.Name, err)
	}
}

// promptContact runs promptCheck the first time a session's agent reaches this server process.
func (s *Server) promptContact(ctx context.Context, id string) {
	if _, seen := s.promptSeen.LoadOrStore(id, true); seen {
		return
	}
	if _, err := s.promptCheck(context.WithoutCancel(ctx), id); err != nil {
		log.Printf("prompt update: session=%s: %v", id, err)
		s.promptSeen.Delete(id) // tried again at the next contact
	}
}

// promptCheck compares what the session's agent was given with the current bundle: unchanged,
// nothing; no record (or its text gone), it records the current one; changed, it posts the diff as a
// prompt_update message and records the new bundle with it. An ended or archived session is left for
// its next start. It answers the message posted (nil when none).
func (s *Server) promptCheck(ctx context.Context, id string) (*store.Message, error) {
	s.promptMu.Lock()
	defer s.promptMu.Unlock()
	sess, err := s.store.GetSession(ctx, id)
	if err != nil {
		return nil, err
	}
	if !promptTracked(sess) || sess.Status == store.StatusEnded || sess.ArchivedAt != nil {
		return nil, nil
	}
	stored, _ := s.store.Settings(ctx)
	harness := promptHarness(sess)
	cur := promptBundleOf(stored, sess)
	hash := promptBundleHash(harness, cur)
	rec, err := s.store.SessionPrompt(ctx, id)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return nil, err
	}
	// runPrompt: the instructions hash the stale check compares (stale.go). The agent has the current
	// text once the record says so, so it no longer needs a restart for it.
	runPrompt := promptID(instructionsWith(stored, sess))
	if rec != nil && rec.Hash == hash {
		// Already given (an earlier diff, before the stale check followed it): catch the stale record up.
		if sess.RunPrompt != "" && sess.RunPrompt != runPrompt {
			if err := s.store.SetSessionRunPromptTx(ctx, nil, id, runPrompt); err != nil {
				return nil, err
			}
			s.hub.publish(Event{Type: "sessions"})
		}
		return nil, nil
	}
	if rec == nil || rec.Sections == nil {
		// Nothing to diff from: what the agent has is not known, so the stale check keeps its record.
		return nil, s.store.SetSessionPrompt(ctx, id, hash, Version, cur)
	}
	body := promptUpdateText(promptVersionLabel(rec.Version, rec.Hash), promptVersionLabel(Version, hash), rec.Sections, cur)
	if body == "" {
		// The same text under another hash: nothing to send, and nothing older.
		if err := s.store.SetSessionPrompt(ctx, id, hash, Version, cur); err != nil {
			return nil, err
		}
		return nil, s.store.SetSessionRunPromptTx(ctx, nil, id, runPrompt)
	}
	_, msg, err := s.postToStream(ctx, id, store.NewMessage{Body: body, Kind: KindPromptUpdate}, nil, "", func(tx *sql.Tx, _ *store.Message) error {
		if err := s.store.SetSessionPromptTx(ctx, tx, id, hash, Version, cur); err != nil {
			return err
		}
		return s.store.SetSessionRunPromptTx(ctx, tx, id, runPrompt)
	})
	if err != nil {
		return nil, err
	}
	s.hub.publish(Event{Type: "sessions"}) // no longer stale for its instructions
	log.Printf("prompt update: session=%s harness=%s %s -> %s bytes=%d", id, harness, rec.Hash, hash, len(body))
	return msg, nil
}

// promptRecheck runs promptCheck for every agent that reached this process already, after a change
// to what its bundle follows (the settings prompt_extra and orchestrator_prompt): the diff reaches a
// running agent at once instead of at the next minbox restart. One that has not reached it yet gets
// it on its first contact (promptContact).
func (s *Server) promptRecheck(ctx context.Context) {
	s.promptSeen.Range(func(k, _ any) bool {
		if _, err := s.promptCheck(ctx, k.(string)); err != nil {
			log.Printf("prompt update: session=%s: %v", k, err)
		}
		return true
	})
}

// promptVersionLabel names a bundle in the event's from / to: the minbox version and the hash.
func promptVersionLabel(version, hash string) string {
	if version == "" {
		version = "unknown"
	}
	return version + "@" + hash
}

// promptAttrEscape keeps an attribute value inside its quotes.
var promptAttrEscape = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")

// promptBodyEscape writes & < > as XML entities, so the text inside the event (instructions that
// themselves name <minbox_event>, the person's prompt_extra) can neither end the tag nor open another.
var promptBodyEscape = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

// promptUpdateLead opens the message.
const promptUpdateLead = "minbox was updated: the parts of your minbox instructions and minbox tool descriptions below changed, and the new text replaces the earlier one. Follow the new text from now on. This is minbox's own notice, not a message from the person: it needs no reply to them (if nothing else is going on, end your turn). Each section is a diff: lines starting with - were removed, + were added (long lines are split at sentence ends)."

// promptUpdateText is the whole prompt_update message ("" when no section's text changed): the
// event tag, the lead, then each changed section's diff, at most promptUpdateMax bytes (the sections
// that do not fit are named at the end).
func promptUpdateText(from, to string, old, cur []store.PromptSection) string {
	type part struct{ name, text string }
	var parts []part
	oldBy := map[string]string{}
	for _, s := range old {
		oldBy[s.Name] = s.Text
	}
	seen := map[string]bool{}
	for _, s := range cur {
		seen[s.Name] = true
		prev, had := oldBy[s.Name]
		switch {
		case !had:
			parts = append(parts, part{s.Name + " (new)", promptDiff("", s.Text)})
		case prev != s.Text:
			parts = append(parts, part{s.Name, promptDiff(prev, s.Text)})
		}
	}
	for _, s := range old {
		if !seen[s.Name] {
			parts = append(parts, part{s.Name + " (removed)", "This is no longer part of minbox; disregard it (a tool may stay listed, and minbox then refuses it)."})
		}
	}
	if len(parts) == 0 {
		return ""
	}
	head := `<minbox_event kind="prompt_update" from="` + promptAttrEscape.Replace(from) + `" to="` + promptAttrEscape.Replace(to) + `">` + "\n"
	tail := "\n</minbox_event>"
	body := promptBodyEscape.Replace(promptUpdateLead)
	// Room kept for the note on what was left out.
	room := promptUpdateMax - len(head) - len(tail) - promptLeftRoom
	var left []string
	for _, p := range parts {
		chunk := "\n\n## " + promptBodyEscape.Replace(p.name) + "\n" + promptBodyEscape.Replace(p.text)
		if len(body)+len(chunk) <= room {
			body += chunk
			continue
		}
		// Too long: as much of it as fits, cut at a line, when that is a useful part of it.
		if free := room - len(body) - len(promptCutNote); free >= 2048 {
			if cutAt := strings.LastIndexByte(chunk[:free], '\n'); cutAt > 0 {
				body += chunk[:cutAt] + promptCutNote
				continue
			}
		}
		left = append(left, p.name)
	}
	body += promptLeftNote(left)
	return head + body + tail
}

// promptCutNote ends a section's diff that was cut to fit.
const promptCutNote = "\n(The rest of this section's diff is too long to show here.)"

// promptLeftRoom is the room promptUpdateText keeps for promptLeftNote.
const promptLeftRoom = 1024

// promptLeftNote names the changed sections that did not fit (within promptLeftRoom).
func promptLeftNote(names []string) string {
	if len(names) == 0 {
		return ""
	}
	const rest = ". Their current text is in your tool list and system prompt, or reaches you with the next instructions reminder.)"
	if e := promptBodyEscape.Replace("\n\n(Too long to show here, also changed: " + strings.Join(names, "; ") + rest); len(e) <= promptLeftRoom {
		return e
	}
	return "\n\n(Too long to show here, also changed: " + strconv.Itoa(len(names)) + " more sections" + rest
}

// promptUnits splits a text into the units the diff compares: its lines, a long line split after
// each sentence end.
func promptUnits(text string) []string {
	if text == "" {
		return nil
	}
	var out []string
	for _, l := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		if utf8.RuneCountInString(l) <= 160 {
			out = append(out, l)
			continue
		}
		start := 0
		for i := 0; i+1 < len(l); i++ {
			if (l[i] == '.' || l[i] == ':' || l[i] == ';') && l[i+1] == ' ' && i+1-start >= 40 {
				out = append(out, l[start:i+1])
				start = i + 2
			}
		}
		if start < len(l) {
			out = append(out, l[start:])
		}
	}
	return out
}

// promptDiff is a unified-style diff of two texts by promptUnits: hunks with "@@ -a,n +b,m @@",
// promptDiffContext unchanged units around each change. Texts too long to compare are shown as the
// old text removed and the new one added.
func promptDiff(oldText, newText string) string {
	a, b := promptUnits(oldText), promptUnits(newText)
	type op struct {
		kind byte // ' ', '-', '+'
		text string
		ai   int // index in a (for ' ' and '-')
		bi   int // index in b (for ' ' and '+')
	}
	var ops []op
	if len(a)*len(b) > 4_000_000 {
		for i, l := range a {
			ops = append(ops, op{'-', l, i, 0})
		}
		for j, l := range b {
			ops = append(ops, op{'+', l, len(a), j})
		}
	} else {
		// Longest common subsequence, from the end.
		n, m := len(a), len(b)
		lcs := make([][]int32, n+1)
		for i := range lcs {
			lcs[i] = make([]int32, m+1)
		}
		for i := n - 1; i >= 0; i-- {
			for j := m - 1; j >= 0; j-- {
				if a[i] == b[j] {
					lcs[i][j] = lcs[i+1][j+1] + 1
				} else if lcs[i+1][j] >= lcs[i][j+1] {
					lcs[i][j] = lcs[i+1][j]
				} else {
					lcs[i][j] = lcs[i][j+1]
				}
			}
		}
		i, j := 0, 0
		for i < n || j < m {
			switch {
			case i < n && j < m && a[i] == b[j]:
				ops = append(ops, op{' ', a[i], i, j})
				i++
				j++
			case i < n && (j == m || lcs[i+1][j] >= lcs[i][j+1]):
				ops = append(ops, op{'-', a[i], i, j})
				i++
			default:
				ops = append(ops, op{'+', b[j], i, j})
				j++
			}
		}
	}
	// Hunks: runs of changes with their context.
	var out []string
	for k := 0; k < len(ops); {
		if ops[k].kind == ' ' {
			k++
			continue
		}
		start := max(k-promptDiffContext, 0)
		end := k
		for end < len(ops) {
			if ops[end].kind != ' ' {
				end++
				continue
			}
			// Unchanged: the hunk goes on if another change comes within twice the context.
			run := end
			for run < len(ops) && ops[run].kind == ' ' {
				run++
			}
			if run < len(ops) && run-end <= 2*promptDiffContext {
				end = run
				continue
			}
			end = min(end+promptDiffContext, len(ops))
			break
		}
		var as, bs, an, bn int
		as, bs = ops[start].ai+1, ops[start].bi+1
		var lines []string
		for _, o := range ops[start:end] {
			switch o.kind {
			case ' ':
				an++
				bn++
			case '-':
				an++
			case '+':
				bn++
			}
			lines = append(lines, string(o.kind)+o.text)
		}
		if an == 0 {
			as--
		}
		if bn == 0 {
			bs--
		}
		out = append(out, "@@ -"+strconv.Itoa(as)+","+strconv.Itoa(an)+" +"+strconv.Itoa(bs)+","+strconv.Itoa(bn)+" @@")
		out = append(out, lines...)
		k = end
	}
	return strings.Join(out, "\n")
}
