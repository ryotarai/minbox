package server

import (
	"bytes"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// A file of the folder as a download: its bytes as they are (any kind, any size), named for the
// browser in ASCII and in UTF-8; the same path checks as the viewer; .env files stay out.
func TestTreeDownload(t *testing.T) {
	e := newEnv(t)
	base := t.TempDir()
	dir := filepath.Join(base, "proj")
	big := bytes.Repeat([]byte("0123456789abcdef"), (treeImageMax/16)+1024) // over the image cap
	treeWrite(t, dir, map[string]string{
		"docs/日本語.md": "# こんにちは\n", `q"uo'te (1).txt`: "quotes", "bin.dat": "ab\x00cd", ".env": "TOKEN=zzz",
	})
	if err := os.WriteFile(filepath.Join(dir, "big.bin"), big, 0o644); err != nil {
		t.Fatal(err)
	}
	treeWrite(t, base, map[string]string{"outside.txt": "do not read"})
	_ = os.Symlink(filepath.Join(base, "outside.txt"), filepath.Join(dir, "escape.txt"))
	id := treeSession(t, e, dir)
	dl := func(p string) (int, http.Header, []byte) {
		t.Helper()
		return treeGetRaw(t, e, "/api/sessions/"+id+"/tree/raw?download=1&path="+url.QueryEscape(p))
	}

	code, h, b := dl("docs/日本語.md")
	if code != 200 || string(b) != "# こんにちは\n" {
		t.Fatalf("download md: %d %q", code, b)
	}
	if got, want := h.Get("Content-Disposition"), `attachment; filename="___.md"; filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.md`; got != want {
		t.Fatalf("disposition = %q, want %q", got, want)
	}
	if h.Get("Content-Type") != "application/octet-stream" || h.Get("X-Content-Type-Options") != "nosniff" || h.Get("Cache-Control") != "no-store" {
		t.Fatalf("download headers: %v", h)
	}
	code, h, b = dl(`q"uo'te (1).txt`)
	if got, want := h.Get("Content-Disposition"), `attachment; filename="q_uo'te (1).txt"; filename*=UTF-8''q%22uo%27te%20%281%29.txt`; code != 200 || got != want || string(b) != "quotes" {
		t.Fatalf("quotes: %d %q, want %q", code, got, want)
	}
	if code, _, b := dl("bin.dat"); code != 200 || string(b) != "ab\x00cd" {
		t.Fatalf("binary: %d %q", code, b)
	}
	if code, h, b := dl("big.bin"); code != 200 || !bytes.Equal(b, big) || h.Get("Content-Length") != strconv.Itoa(len(big)) {
		t.Fatalf("big: %d %d bytes", code, len(b))
	}
	if code, _, _ := dl(".env"); code != 403 {
		t.Fatalf(".env: %d, want 403", code)
	}
	for _, p := range []string{"../outside.txt", "docs/../../outside.txt", filepath.Join(base, "outside.txt"), "escape.txt", "", "docs"} {
		if code, _, b := dl(p); code != 400 || strings.Contains(string(b), "do not read") {
			t.Fatalf("%q: %d %q, want 400", p, code, b)
		}
	}
	// Without download=1 the raw endpoint still sends images only.
	if code, _, _ := treeGetRaw(t, e, "/api/sessions/"+id+"/tree/raw?path=bin.dat"); code != 415 {
		t.Fatalf("raw bin without download: %d", code)
	}
}

func TestContentDisposition(t *testing.T) {
	for name, want := range map[string]string{
		"report.pdf":    `attachment; filename="report.pdf"; filename*=UTF-8''report.pdf`,
		"日本語.md":        `attachment; filename="___.md"; filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.md`,
		`a"b\c;d=e.txt`: `attachment; filename="a_b_c;d=e.txt"; filename*=UTF-8''a%22b%5Cc%3Bd%3De.txt`,
		"x\r\ny.txt":    `attachment; filename="x__y.txt"; filename*=UTF-8''x%0D%0Ay.txt`,
	} {
		if got := contentDisposition(name); got != want {
			t.Errorf("%q: %q, want %q", name, got, want)
		}
	}
}
