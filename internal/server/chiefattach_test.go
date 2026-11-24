package server

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// sendWithUpload writes to sess as the person, with one file attached; it answers the attachment.
func (e *env) sendWithUpload(sess *store.Session, name string, data []byte) map[string]any {
	e.t.Helper()
	code, up := e.raw("POST", "/api/uploads?name="+name, "application/octet-stream", data)
	if code != 201 {
		e.t.Fatalf("upload: %d %v", code, up)
	}
	id := up["upload"].(map[string]any)["upload_id"].(string)
	code, msg, _ := e.do("POST", "/api/sessions/"+sess.ID+"/threads", map[string]any{"subject": "Files", "body": "see", "uploads": []string{id}}, nil)
	if code != 201 {
		e.t.Fatalf("send: %d %v", code, msg)
	}
	return msg["message"].(map[string]any)["attachments"].([]any)[0].(map[string]any)
}

// pendingText: the text the mod injects for the session's last pending message (protocol 1).
func (e *env) pendingText(sess *store.Session) string {
	e.t.Helper()
	_, obj, _ := e.do("GET", "/api/agent/pending?owner=o&proto=1", nil, bearer(sess))
	items := obj["items"].([]any)
	if len(items) == 0 {
		e.t.Fatal("nothing pending")
	}
	return items[len(items)-1].(map[string]any)["text"].(string)
}

// A file the person attaches for Chief is copied into Chief's own folder, and Chief reads that path;
// another agent still reads the uploads path.
func TestChiefReadsAttachmentCopy(t *testing.T) {
	e := newEnv(t)
	chief := e.startChief()
	att := e.sendWithUpload(chief, "notes.txt", []byte("hello chief"))
	id := att["id"].(string)
	want := filepath.Join(e.dir, "chief", "attachments", id, "notes.txt")

	text := e.pendingText(chief)
	if !strings.Contains(text, "Attached: notes.txt ("+want+")") || strings.Contains(text, filepath.Join("uploads", id)) {
		t.Fatalf("Chief's text = %q", text)
	}
	b, err := os.ReadFile(want)
	if err != nil || string(b) != "hello chief" {
		t.Fatalf("copy: %q %v", b, err)
	}
	if fi, _ := os.Stat(want); fi.Mode().Perm() != 0o600 {
		t.Fatalf("copy mode %v", fi.Mode())
	}
	for _, d := range []string{filepath.Join(e.dir, "chief", "attachments"), filepath.Dir(want)} {
		if fi, _ := os.Stat(d); fi.Mode().Perm() != 0o700 {
			t.Fatalf("%s mode %v", d, fi.Mode())
		}
	}
	// Served again (not yet delivered): the same copy, kept.
	before, _ := os.Stat(want)
	if again := e.pendingText(chief); !strings.Contains(again, want) {
		t.Fatalf("again = %q", again)
	}
	if after, _ := os.Stat(want); !os.SameFile(before, after) {
		t.Fatal("the copy was made again")
	}
	// Chief may attach its copy back (a file of its own folder) ...
	if _, errText := e.tool(chief, "send_message", map[string]any{"body": "x", "task_status": "working", "attachments": []any{want}}); errText != "" {
		t.Fatalf("re-attach: %s", errText)
	}
	// ... but not an HTML copy: those stay refused.
	h := e.sendWithUpload(chief, "page.html", []byte("<script>x</script>"))
	e.pendingText(chief)
	hp := filepath.Join(e.dir, "chief", "attachments", h["id"].(string), "page.html")
	if _, err := os.Stat(hp); err != nil {
		t.Fatal(err)
	}
	if _, errText := e.tool(chief, "send_message", map[string]any{"body": "x", "task_status": "working", "attachments": []any{hp}}); !strings.Contains(errText, "does not attach HTML or SVG") {
		t.Fatalf("html re-attach: %q", errText)
	}

	// Another agent reads the uploads path, and nothing lands in Chief's folder.
	sess := e.createSession()
	oa := e.sendWithUpload(sess, "other.txt", []byte("x"))
	otext := e.pendingText(sess)
	if !strings.Contains(otext, filepath.Join("uploads", oa["id"].(string), "other.txt")) || strings.Contains(otext, filepath.Join("chief", "attachments")) {
		t.Fatalf("agent's text = %q", otext)
	}
	if _, err := os.Lstat(filepath.Join(e.dir, "chief", "attachments", oa["id"].(string))); !os.IsNotExist(err) {
		t.Fatalf("another agent's file was copied: %v", err)
	}
}

// An upload replaced by a link is not followed: Chief gets no copy.
func TestChiefAttachmentLinkNotFollowed(t *testing.T) {
	e := newEnv(t)
	chief := e.startChief()
	att := e.sendWithUpload(chief, "notes.txt", []byte("x"))
	id := att["id"].(string)
	secret := filepath.Join(e.dir, "secret.txt")
	if err := os.WriteFile(secret, []byte("token"), 0o600); err != nil {
		t.Fatal(err)
	}
	src := filepath.Join(e.dir, "uploads", id, "notes.txt")
	_ = os.Chmod(filepath.Dir(src), 0o700)
	if err := os.Remove(src); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secret, src); err != nil {
		t.Fatal(err)
	}
	text := e.pendingText(chief)
	if !strings.Contains(text, "Attached: notes.txt (not readable by Chief") {
		t.Fatalf("text = %q", text)
	}
	if _, err := os.Lstat(filepath.Join(e.dir, "chief", "attachments", id, "notes.txt")); !os.IsNotExist(err) {
		t.Fatalf("a copy was made: %v", err)
	}

	// A linked attachment folder is not followed either.
	att2 := e.sendWithUpload(chief, "b.txt", []byte("y"))
	id2 := att2["id"].(string)
	dir2 := filepath.Join(e.dir, "uploads", id2)
	other := filepath.Join(e.dir, "elsewhere")
	_ = os.MkdirAll(other, 0o700)
	_ = os.WriteFile(filepath.Join(other, "b.txt"), []byte("z"), 0o600)
	_ = os.Chmod(dir2, 0o700)
	if err := os.RemoveAll(dir2); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(other, dir2); err != nil {
		t.Fatal(err)
	}
	if _, err := e.srv.chiefCopyAttachment(id2, "b.txt"); err == nil {
		t.Fatal("a linked folder was followed")
	}
	// A link planted where the copy goes is replaced, not written through.
	att3 := e.sendWithUpload(chief, "c.txt", []byte("real"))
	id3 := att3["id"].(string)
	victim := filepath.Join(e.dir, "victim.txt")
	_ = os.WriteFile(victim, []byte("keep"), 0o600)
	_ = os.MkdirAll(filepath.Join(e.dir, "chief", "attachments", id3), 0o700)
	if err := os.Symlink(victim, filepath.Join(e.dir, "chief", "attachments", id3, "c.txt")); err != nil {
		t.Fatal(err)
	}
	p, err := e.srv.chiefCopyAttachment(id3, "c.txt")
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(victim); string(b) != "keep" {
		t.Fatalf("written through a link: %q", b)
	}
	if fi, _ := os.Lstat(p); !fi.Mode().IsRegular() {
		t.Fatalf("copy is %v", fi.Mode())
	}
}

// Ids and names are plain: nothing outside uploads/<att id>/ is reached.
func TestChiefAttachmentBadNames(t *testing.T) {
	e := newEnv(t)
	e.startChief()
	for _, c := range [][2]string{
		{"att_00", "../secret.txt"}, {"att_00", "a/b.txt"}, {"att_00", ".."}, {"att_00", "."}, {"att_00", ""}, {"att_00", `a\b`},
		{"../att_00", "x.txt"}, {"att_00/..", "x.txt"}, {"upl_00", "x.txt"}, {"", "x.txt"},
	} {
		if _, err := e.srv.chiefCopyAttachment(c[0], c[1]); err == nil {
			t.Errorf("%q %q: copied", c[0], c[1])
		}
	}
}

// Copies older than a week go when Chief starts.
func TestChiefAttachmentsPruned(t *testing.T) {
	e := newEnv(t)
	chief := e.startChief()
	att := e.sendWithUpload(chief, "old.txt", []byte("x"))
	e.pendingText(chief)
	dir := filepath.Join(e.dir, "chief", "attachments", att["id"].(string))
	e.srv.pruneChiefAttachments(time.Now())
	if _, err := os.Stat(dir); err != nil {
		t.Fatal("a fresh copy was removed")
	}
	e.srv.pruneChiefAttachments(time.Now().Add(8 * 24 * time.Hour))
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatalf("an old copy was kept: %v", err)
	}
}
