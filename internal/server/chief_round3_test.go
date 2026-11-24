package server

import (
	"net/http"
	"strings"
	"testing"
)

// R1: every spelling of a fence opener the web app reads as html / svg / a diagram (its parser's \s
// is JavaScript's: NBSP, \v, \f, U+3000, U+FEFF, ...) becomes plain code.
func TestNoEmbedsEveryOpener(t *testing.T) {
	for _, s := range []string{
		"```html", " ```html", "```\u00a0html", "``` html", "```\vhtml", "\f```html", "```\u3000html", "\u00a0\u00a0\u00a0```html",
		"```\ufeffhtml", "\u2003```svg", "~~~\u2009mermaid", "````HTML", "```\u205fDot", "```\r gv", "\v\f\u00a0~~~xhtml",
	} {
		out := noEmbeds(s + "\n<script>x</script>\n```")
		first := strings.SplitN(out, "\n", 2)[0]
		if lang := webFenceLang(first); embedLangs[strings.ToLower(lang)] || !strings.Contains(first, "text-") {
			t.Errorf("%q -> %q: the app still reads %q", s, first, lang)
		}
	}
	for _, s := range []string{"```go", "```text-html", "plain ```html in prose", "    ```html"} {
		if out := noEmbeds(s); out != s && !strings.HasPrefix(s, "    ") {
			t.Errorf("%q changed to %q", s, out)
		}
	}
}

// webFenceLang is the language the web app's splitFences reads from a line ("" when it is no opener):
// /^(\s{0,3})(`{3,}|~{3,})\s*([^\s`]*)/ with JavaScript's \s.
func webFenceLang(line string) string {
	rs := []rune(line)
	j := 0
	for j < len(rs) && j < 3 && jsSpace(rs[j]) {
		j++
	}
	k := j
	for k < len(rs) && (rs[k] == '`' || rs[k] == '~') && rs[k] == rs[j] {
		k++
	}
	if k-j < 3 {
		return ""
	}
	for k < len(rs) && jsSpace(rs[k]) {
		k++
	}
	l := k
	for l < len(rs) && !jsSpace(rs[l]) && rs[l] != '`' {
		l++
	}
	return string(rs[k:l])
}

// L-a: the default-ignorable characters show too; combining marks do not.
func TestVisibleShowsDefaultIgnorables(t *testing.T) {
	for in, want := range map[string]string{
		"a\u034fb":     "a⟦U+034F⟧b",
		"a\ufe0fb":     "a⟦U+FE0F⟧b",
		"a\u3164b":     "a⟦U+3164⟧b",
		"a\u115fb":     "a⟦U+115F⟧b",
		"a\u1160b":     "a⟦U+1160⟧b",
		"a\uffa0b":     "a⟦U+FFA0⟧b",
		"a\u2028b":     "a⟦U+2028⟧b",
		"a\u2029b":     "a⟦U+2029⟧b",
		"a\U000E0100b": "a⟦U+E0100⟧b",
		"cafe\u0301":   "cafe\u0301",
		"日本語 ok":       "日本語 ok",
	} {
		if got, _ := visible(in); got != want {
			t.Errorf("visible(%q) = %q, want %q", in, got, want)
		}
	}
}

// R2: the app page allows images from minbox itself only.
func TestAppPageCSP(t *testing.T) {
	e := newEnv(t)
	req, _ := http.NewRequest("GET", e.ts.URL+"/", nil)
	e.auth(req)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if got := res.Header.Get("Content-Security-Policy"); got != "img-src 'self' data: blob:" {
		t.Fatalf("CSP %q", got)
	}
}
