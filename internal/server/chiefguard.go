package server

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"

	"github.com/ryotarai/minbox/internal/store"
)

// More of Chief's limits (the re-verification of its review): no agent started by a call of its own,
// text in confirmations that shows what it hides, no live embeds in what Chief writes, and folders
// compared by identity (a case-insensitive volume spells one folder many ways).

// errChiefNeedsNewAgent: a call of Chief's would start an agent; only a confirmed one may.
var errChiefNeedsNewAgent = errors.New("chief: this would start a new agent, which waits on the person's confirmation")

// chiefCreateBlocked: ctx is a call of Chief's tools (via Chief) that the person did not confirm (no
// paired device): it must not start an agent.
func chiefCreateBlocked(ctx context.Context) bool {
	if store.ViaOf(ctx) != store.ViaChief {
		return false
	}
	t, _ := ctx.Value(deviceKey).(trust)
	return t.device == nil
}

// chiefNewAgentAsk asks the person to start a new agent in p (for chief_send new/auto and
// chief_agent start): the agent kind is resolved now and stored with the call, so what runs is what
// they read.
func (s *Server) chiefNewAgentAsk(ctx context.Context, chief *store.Session, tool string, e jobj, p *store.Project, what, more string) chiefResult {
	requested := argStr(e, "agent")
	if requested == "" {
		requested = p.DefaultAgent
	}
	kind, err := s.sessions.resolveAgent(ctx, requested, p.HostID)
	if err != nil {
		return bad("minbox: " + err.Error())
	}
	if !s.chiefAllow("agent", chiefAgentStartsPerHour) {
		return refused("Chief started or restarted too many agents in the last hour; ask the person.")
	}
	args := jobj{}
	for k, v := range e {
		args[k] = v
	}
	args["agent"], args["to"], args["project_id"] = kind, "new", p.ID
	title := "start a new " + kind + " agent in " + p.Name
	if what != "" {
		title += " " + what
	}
	return s.chiefAsk(ctx, chief, tool, args, title, "Folder: "+block(p.Dir)+"\nAgent: "+kind+more)
}

// ---- text that shows what it hides ----

func hiddenRune(r rune) bool {
	switch {
	case r == '\n':
		return false
	case r == '\t', r < 0x20, r == 0x7f, r >= 0x80 && r <= 0x9f:
		return true
	case r >= 0x202a && r <= 0x202e, r >= 0x2066 && r <= 0x2069, r == 0x200e, r == 0x200f, r == 0x061c:
		return true // bidi controls
	case r >= 0x200b && r <= 0x200d, r == 0x2060, r == 0xfeff, r == 0x00ad, r == 0x180e:
		return true // zero-width
	case unicode.Is(unicode.Cf, r), unicode.Is(unicode.Zs, r) && r != ' ':
		return true // other format characters and spaces that are not a plain space
	}
	return false
}

// visible is text as the person must read it in a confirmation: every tab, control, bidi, zero-width
// or unusual space character as a ⟦U+XXXX⟧ mark, and every run of 2+ spaces as ␠×N. odd: it had any.
func visible(text string) (string, bool) {
	var b strings.Builder
	odd := false
	rs := []rune(text)
	for i := 0; i < len(rs); i++ {
		r := rs[i]
		if r == ' ' {
			j := i
			for j < len(rs) && rs[j] == ' ' {
				j++
			}
			if n := j - i; n >= 2 {
				fmt.Fprintf(&b, "␠×%d", n)
				odd = true
				i = j - 1
				continue
			}
			b.WriteRune(r)
			continue
		}
		if hiddenRune(r) {
			fmt.Fprintf(&b, "⟦U+%04X⟧", r)
			odd = true
			continue
		}
		b.WriteRune(r)
	}
	return b.String(), odd
}

// ---- no live embeds in what Chief writes ----

var embedFence = regexp.MustCompile("(?m)^([ \t]{0,3}(?:`{3,}|~{3,})[ \t]*)([^\\s`]+)")

var embedLangs = map[string]bool{"html": true, "htm": true, "xhtml": true, "svg": true, "mermaid": true, "dot": true, "graphviz": true, "gv": true}

// noEmbeds turns the fenced blocks the app would draw live (html, svg, diagrams) into plain code.
func noEmbeds(md string) string {
	return embedFence.ReplaceAllStringFunc(md, func(m string) string {
		sub := embedFence.FindStringSubmatch(m)
		if !embedLangs[strings.ToLower(sub[2])] {
			return m
		}
		return sub[1] + "text-" + sub[2]
	})
}

// noEmbedsIn applies noEmbeds to every string of a call's arguments.
func noEmbedsIn(v any) any {
	switch x := v.(type) {
	case string:
		return noEmbeds(x)
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, y := range x {
			out[k] = noEmbedsIn(y)
		}
		return out
	case []any:
		out := make([]any, len(x))
		for i, y := range x {
			out[i] = noEmbedsIn(y)
		}
		return out
	}
	return v
}

// ---- folders by identity ----

// sameOrUnder: p is dir or inside it, compared by identity (os.SameFile) on p and each of its
// existing ancestors, so neither links nor another spelling on a case-insensitive volume get past.
func sameOrUnder(p, dir string) bool {
	di, err := os.Stat(dir)
	if err != nil {
		return false
	}
	cur := filepath.Clean(p)
	for {
		if fi, err := os.Stat(cur); err == nil && os.SameFile(fi, di) {
			return true
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return false
		}
		cur = parent
	}
}

// sameDir: a and b are one folder (identity).
func sameDir(a, b string) bool {
	ai, err1 := os.Stat(a)
	bi, err2 := os.Stat(b)
	return err1 == nil && err2 == nil && os.SameFile(ai, bi)
}
