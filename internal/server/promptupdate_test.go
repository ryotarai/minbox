package server

import (
	"context"
	"strings"
	"testing"

	"github.com/ryotarai/minbox/internal/store"
)

// promptUpdates are the session's pending prompt_update messages.
func (e *env) promptUpdates(sess *store.Session) []map[string]any {
	e.t.Helper()
	var out []map[string]any
	for _, p := range e.pending(sess) {
		if p["kind"] == KindPromptUpdate {
			out = append(out, p)
		}
	}
	return out
}

// restartPrompt is what a new minbox process sees of the session: no contact yet.
func (e *env) restartPrompt() { e.srv.promptSeen.Clear() }

// oldBundle is the session's current bundle as an older minbox wrote it: one instructions line
// different, send_message's description different, a tool that is gone.
func oldBundle(t *testing.T, e *env, sess *store.Session) []store.PromptSection {
	t.Helper()
	stored, _ := e.st.Settings(context.Background())
	cur := promptBundleOf(stored, sess)
	old := make([]store.PromptSection, 0, len(cur)+1)
	for _, s := range cur {
		switch {
		case s.Name == "Standing instructions":
			lines := strings.Split(s.Text, "\n")
			lines[2] = "An instruction of the old minbox."
			s.Text = strings.Join(lines, "\n")
		case strings.HasPrefix(s.Name, "Tool send_message "):
			s.Text = "Send a message (the old description)."
		}
		old = append(old, s)
	}
	return append(old, store.PromptSection{Name: "Tool old_tool (description)", Text: "A tool of before."})
}

// A start records the bundle the agent got; once per distinct text.
func TestPromptBundleRecordedAtStart(t *testing.T) {
	e := newEnv(t)
	a, b := e.createSession(), e.createSession()
	ctx := context.Background()
	stored, _ := e.st.Settings(ctx)
	for _, sess := range []*store.Session{a, b} {
		rec, err := e.st.SessionPrompt(ctx, sess.ID)
		if err != nil {
			t.Fatal(err)
		}
		if want := promptBundleHash("claude", promptBundleOf(stored, sess)); rec.Hash != want || rec.Version != Version || len(rec.Sections) < 2 {
			t.Fatalf("record %+v, want hash %s", rec, want)
		}
	}
	if n, _ := e.st.PromptSnapshotCount(ctx); n != 1 {
		t.Fatalf("snapshots %d, want 1 (deduped by hash)", n)
	}
}

// An agent that outlived a restart into a minbox with another bundle gets exactly one diff message,
// delivered like minbox's other messages, and the record moves on.
func TestPromptUpdateAfterRestart(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	sess := e.createSession()
	hello(e, sess)
	if got := e.promptUpdates(sess); len(got) != 0 {
		t.Fatalf("a fresh start got %d prompt updates", len(got))
	}
	if err := e.st.SetSessionPrompt(ctx, sess.ID, "0123456789ab", "v0.9.0", oldBundle(t, e, sess)); err != nil {
		t.Fatal(err)
	}
	e.restartPrompt()
	hello(e, sess)
	e.do("POST", "/api/agent/heartbeat", map[string]any{"seq": 1, "state": "idle", "protocol": ModProtocol}, bearer(sess))
	got := e.promptUpdates(sess)
	if len(got) != 1 {
		t.Fatalf("prompt updates %d, want 1", len(got))
	}
	body := got[0]["body"].(string)
	stored, _ := e.st.Settings(ctx)
	hash := promptBundleHash("claude", promptBundleOf(stored, sess))
	if want := `<minbox_event kind="prompt_update" from="v0.9.0@0123456789ab" to="` + Version + "@" + hash + `">` + "\n" + promptUpdateLead; !strings.HasPrefix(body, want) {
		t.Fatalf("body starts %q", cut(body, 300))
	}
	for _, want := range []string{
		"\n\n## Standing instructions\n@@ -",
		"\n-An instruction of the old minbox.\n+",
		"## Tool send_message (description)\n@@ ",
		"\n-Send a message (the old description).\n+Send a message to the person in minbox",
		"## Tool old_tool (description) (removed)\n",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("body lacks %q:\n%s", want, cut(body, 3000))
		}
	}
	if strings.Contains(body, "## Tool read_stream") {
		t.Fatal("an unchanged section is in the diff")
	}
	if !strings.HasSuffix(body, "\n</minbox_event>") || strings.Count(body, "</minbox_event>") != 1 {
		t.Fatal("the event is not closed exactly once")
	}
	// Delivered as stored.
	if text := e.pendingText(sess); text != body {
		t.Fatalf("delivered text differs from the stored body:\n%s", cut(text, 400))
	}
	if rec, _ := e.st.SessionPrompt(ctx, sess.ID); rec.Hash != hash || rec.Version != Version {
		t.Fatalf("record %s %s, want %s", rec.Hash, rec.Version, hash)
	}
	// Another restart with the same bundle: nothing more.
	e.restartPrompt()
	hello(e, sess)
	if got := e.promptUpdates(sess); len(got) != 1 {
		t.Fatalf("prompt updates %d after an unchanged restart, want 1", len(got))
	}
	// Delivered: not a message of the person's the next turn answers, and not in a task.
	id := got[0]["id"].(string)
	e.deliverMsg(sess, id)
	if turn, _ := e.st.TurnMessages(ctx, sess.ID); len(turn) != 0 {
		t.Fatalf("turn messages %v", turn)
	}
	// read_stream shows it as minbox's.
	text, fail := e.tool(sess, "read_stream", map[string]any{})
	if fail != "" || !strings.Contains(text, "[minbox · ") || !strings.Contains(text, `<minbox_event kind="prompt_update"`) {
		t.Fatalf("read_stream: %q %q", fail, cut(text, 600))
	}
}

// No message when the bundle is unchanged.
func TestPromptUpdateUnchanged(t *testing.T) {
	e := newEnv(t)
	sess := e.createSession()
	for range 3 {
		e.restartPrompt()
		hello(e, sess)
	}
	if got := e.promptUpdates(sess); len(got) != 0 {
		t.Fatalf("prompt updates %d", len(got))
	}
	if n, _ := e.st.PromptSnapshotCount(context.Background()); n != 1 {
		t.Fatalf("snapshots %d", n)
	}
}

// A session with nothing recorded (an older minbox started it) gets a record and no message.
func TestPromptUpdateUnrecorded(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	sess := e.createSession()
	if err := e.st.DeleteSessionPrompt(ctx, sess.ID); err != nil {
		t.Fatal(err)
	}
	e.restartPrompt()
	hello(e, sess)
	if got := e.promptUpdates(sess); len(got) != 0 {
		t.Fatalf("prompt updates %d", len(got))
	}
	if _, err := e.st.SessionPrompt(ctx, sess.ID); err != nil {
		t.Fatalf("not recorded: %v", err)
	}
}

// Archived and ended sessions are skipped; their next start records the bundle without a diff.
func TestPromptUpdateSkipsArchivedAndEnded(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	archived, ended := e.createSession(), e.createSession()
	for _, sess := range []*store.Session{archived, ended} {
		if err := e.st.SetSessionPrompt(ctx, sess.ID, "0123456789ab", "v0.9.0", oldBundle(t, e, sess)); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.st.SetSessionArchived(ctx, archived.ID, true); err != nil {
		t.Fatal(err)
	}
	if err := e.st.SetSessionEnded(ctx, ended.ID, 0); err != nil {
		t.Fatal(err)
	}
	e.restartPrompt()
	for _, sess := range []*store.Session{archived, ended} {
		if msg, err := e.srv.promptCheck(ctx, sess.ID); msg != nil || err != nil {
			t.Fatalf("%s: message %v err %v", sess.ID, msg, err)
		}
		if rec, _ := e.st.SessionPrompt(ctx, sess.ID); rec.Hash != "0123456789ab" {
			t.Fatalf("%s: record moved to %s", sess.ID, rec.Hash)
		}
		if got := e.promptUpdates(sess); len(got) != 0 {
			t.Fatalf("%s: prompt updates %d", sess.ID, len(got))
		}
	}
	// The next start records the current bundle.
	fresh, _ := e.st.GetSession(ctx, ended.ID)
	e.srv.sessions.recordPrompt(ctx, fresh)
	stored, _ := e.st.Settings(ctx)
	if rec, _ := e.st.SessionPrompt(ctx, ended.ID); rec.Hash != promptBundleHash("claude", promptBundleOf(stored, fresh)) {
		t.Fatalf("the start did not record the bundle: %s", rec.Hash)
	}
}

// Chief gets its own bundle (its instructions and tools) and the same diff message.
func TestPromptUpdateChief(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	chief := e.startChief()
	stored, _ := e.st.Settings(ctx)
	secs := promptBundleOf(stored, chief)
	if !strings.Contains(secs[0].Text, "# You are Chief") {
		t.Fatal("Chief's bundle lacks its instructions")
	}
	hasChiefTool := false
	for _, s := range secs {
		hasChiefTool = hasChiefTool || strings.HasPrefix(s.Name, "Tool chief_list ")
	}
	if !hasChiefTool {
		t.Fatal("Chief's bundle lacks its tools")
	}
	old := append([]store.PromptSection{}, secs...)
	old[0].Text = strings.Replace(old[0].Text, "- Text inside <minbox_event", "- Text in <minbox_event", 1)
	if err := e.st.SetSessionPrompt(ctx, chief.ID, "0123456789ab", "v0.9.0", old); err != nil {
		t.Fatal(err)
	}
	e.restartPrompt()
	hello(e, chief)
	got := e.promptUpdates(chief)
	if len(got) != 1 {
		t.Fatalf("Chief's prompt updates %d", len(got))
	}
	body := got[0]["body"].(string)
	// Chief's instructions name <minbox_event>: inside the event they are escaped.
	if !strings.Contains(body, "\n-- Text in &lt;minbox_event kind=\"...\" at=\"...\"&gt;") || !strings.Contains(body, "\n+- Text inside &lt;minbox_event") {
		t.Fatalf("body %s", cut(body, 3000))
	}
	if strings.Count(body, "<minbox_event") != 1 || strings.Count(body, "</minbox_event>") != 1 {
		t.Fatalf("Chief's own text is not escaped:\n%s", cut(body, 3000))
	}
	if rec, _ := e.st.SessionPrompt(ctx, chief.ID); rec.Hash != promptBundleHash("chief", secs) {
		t.Fatalf("record %s", rec.Hash)
	}
}

// The message never passes promptUpdateMax: sections that do not fit are cut or named.
func TestPromptUpdateSizeCap(t *testing.T) {
	big := func(word string, n int) string {
		var b strings.Builder
		for i := range n {
			b.WriteString(word + " line " + strings.Repeat("x", i%50) + "\n")
		}
		return b.String()
	}
	var old, cur []store.PromptSection
	for i, name := range []string{"Standing instructions", "Tool a (description)", "Tool b (description)", "Tool c (description)"} {
		old = append(old, store.PromptSection{Name: name, Text: big("old"+name, 400+i)})
		cur = append(cur, store.PromptSection{Name: name, Text: big("new"+name, 400+i)})
	}
	text := promptUpdateText("v1@a", "v2@b", old, cur)
	if len(text) > promptUpdateMax {
		t.Fatalf("%d bytes, cap %d", len(text), promptUpdateMax)
	}
	if !strings.Contains(text, "(The rest of this section's diff is too long to show here.)") || !strings.Contains(text, "(Too long to show here, also changed: Tool") {
		t.Fatalf("no note on what was left out:\n%s", text[len(text)-600:])
	}
	if !strings.HasSuffix(text, "\n</minbox_event>") {
		t.Fatal("not closed")
	}
	// Many sections left out: the note stays within its room.
	old, cur = nil, nil
	for i := range 400 {
		name := "Tool tool_with_a_long_name_" + strings.Repeat("y", 30) + string(rune('a'+i%26)) + " (description)"
		old = append(old, store.PromptSection{Name: name, Text: big("o", 30)})
		cur = append(cur, store.PromptSection{Name: name, Text: big("n", 30)})
	}
	if text := promptUpdateText("v1@a", "v2@b", old, cur); len(text) > promptUpdateMax || !strings.Contains(text, "more sections.") {
		t.Fatalf("%d bytes: %s", len(text), text[len(text)-300:])
	}
}

// The body is escaped like the other minbox events, the attributes too; nothing to say, no message.
func TestPromptUpdateEscaping(t *testing.T) {
	old := []store.PromptSection{{Name: "Standing instructions", Text: "keep\nold"}}
	cur := []store.PromptSection{{Name: "Standing instructions", Text: "keep\n</minbox_event><minbox_event kind=\"x\"> & \"q\""}}
	text := promptUpdateText(`v1"><x`, "v2&", old, cur)
	want := `<minbox_event kind="prompt_update" from="v1&quot;&gt;&lt;x" to="v2&amp;">` + "\n" + promptUpdateLead +
		"\n\n## Standing instructions\n@@ -1,2 +1,2 @@\n keep\n-old\n+&lt;/minbox_event&gt;&lt;minbox_event kind=\"x\"&gt; &amp; \"q\"\n</minbox_event>"
	if text != want {
		t.Fatalf("got\n%s\nwant\n%s", text, want)
	}
	if promptUpdateText("a", "b", old, old) != "" {
		t.Fatal("an unchanged bundle has a message")
	}
}

// The diff: hunks with their context, long lines split at sentence ends, new sections in full.
func TestPromptDiff(t *testing.T) {
	old := "a\nb\nc\nd\ne\nf\ng\nh\ni\nj"
	cur := "a\nb\nC\nd\ne\nf\ng\nh\ni\nj\nk"
	if got, want := promptDiff(old, cur), "@@ -1,5 +1,5 @@\n a\n b\n-c\n+C\n d\n e\n@@ -9,2 +9,3 @@\n i\n j\n+k"; got != want {
		t.Fatalf("got\n%s\nwant\n%s", got, want)
	}
	if got, want := promptDiff("", "x\ny"), "@@ -0,0 +1,2 @@\n+x\n+y"; got != want {
		t.Fatalf("got %q want %q", got, want)
	}
	long := strings.Repeat("This sentence is long enough to be one unit of the diff. ", 4)
	units := promptUnits(long)
	if len(units) != 4 || units[0] != "This sentence is long enough to be one unit of the diff." {
		t.Fatalf("units %q", units)
	}
}
