package hostfs

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// Every git command minbox runs itself (the file tree, its status, a review's diffs, the branch
// name) goes through GitCommand. The folders git reads may hold a repository-local config written
// by an agent (or by Chief, in its own folder): settings there that run a program (core.fsmonitor,
// diff.external, textconv, hooks, a pager, an ssh command) must never run as the minbox server. So:
//   - those settings are overridden on the command line (a -c beats the repository's config), and an
//     implicit bare repository (a folder shaped like a git dir) is not used (safe.bareRepository);
//   - git is never run in Chief's folder (SetNoGitUnder): nothing there is a repository the person
//     works in; and minbox's data directory itself is never taken as a repository (SetGitCeiling).

// ErrGitRefused: git is not run in this folder (Chief's).
var ErrGitRefused = errors.New("git is not run in this folder")

var noGit struct {
	mu      sync.RWMutex
	dirs    []string
	ceiling []string
}

// SetGitCeiling adds folders git discovery never takes as a repository (GIT_CEILING_DIRECTORIES):
// minbox's data directory itself.
func SetGitCeiling(dirs ...string) {
	noGit.mu.Lock()
	defer noGit.mu.Unlock()
	for _, d := range dirs {
		if d != "" && !slices.Contains(noGit.ceiling, resolved(d)) {
			noGit.ceiling = append(noGit.ceiling, resolved(d))
		}
	}
}

// SetNoGitUnder adds folders git is never run in (Chief's folder).
func SetNoGitUnder(dirs ...string) {
	noGit.mu.Lock()
	defer noGit.mu.Unlock()
	for _, d := range dirs {
		if d == "" {
			continue
		}
		for _, v := range []string{filepath.Clean(d), resolved(d)} {
			dup := false
			for _, x := range noGit.dirs {
				dup = dup || x == v
			}
			if !dup {
				noGit.dirs = append(noGit.dirs, v)
			}
		}
	}
}

func resolved(p string) string {
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return r
	}
	return filepath.Clean(p)
}

func within(p, dir string) bool {
	return p == dir || strings.HasPrefix(p, dir+string(filepath.Separator))
}

// gitRefused: dir is (or is under) a folder git is not run in.
func gitRefused(dir string) bool {
	noGit.mu.RLock()
	defer noGit.mu.RUnlock()
	for _, p := range []string{filepath.Clean(dir), resolved(dir)} {
		for _, d := range noGit.dirs {
			if within(p, d) || sameOrUnder(p, d) {
				return true
			}
		}
	}
	return false
}

// sameOrUnder: p is d or inside it by identity (os.SameFile on p and its existing ancestors), so
// another spelling of d on a case-insensitive volume (~/.MINBOX/chief) is d too.
func sameOrUnder(p, d string) bool {
	di, err := os.Stat(d)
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

// gitHardening are the -c settings that keep a repository's own config from running a program.
var gitHardening = []string{
	"-c", "core.fsmonitor=false",
	"-c", "core.untrackedCache=false",
	"-c", "core.hooksPath=/dev/null",
	"-c", "safe.bareRepository=explicit",
	"-c", "diff.external=",
	"-c", "core.pager=cat",
	"-c", "core.sshCommand=false",
	"-c", "protocol.allow=never",
	"-c", "credential.helper=",
}

// GitCommand is `git -C dir <hardening> args...`; in a refused folder, a command whose Run fails
// with ErrGitRefused (nothing is started).
func GitCommand(ctx context.Context, dir string, args ...string) *exec.Cmd {
	full := append([]string{"-C", dir}, gitHardening...)
	cmd := exec.CommandContext(ctx, "git", append(full, args...)...)
	env := append(os.Environ(), "GIT_PAGER=cat", "GIT_TERMINAL_PROMPT=0", "GIT_EXTERNAL_DIFF=")
	noGit.mu.RLock()
	if len(noGit.ceiling) > 0 {
		env = append(env, "GIT_CEILING_DIRECTORIES="+strings.Join(noGit.ceiling, string(filepath.ListSeparator)))
	}
	noGit.mu.RUnlock()
	cmd.Env = env
	if gitRefused(dir) {
		cmd.Err = ErrGitRefused
	}
	return cmd
}
