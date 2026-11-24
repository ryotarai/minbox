package hostfs

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// A folder can hold a repository-local git config that runs a program (core.fsmonitor here), in a
// folder shaped like a bare git dir (no .git) or in a plain .git: none of minbox's own git commands
// may run it (the PoC of the Chief review: plain text files written by an agent).
func TestGitConfigNeverRunsAProgram(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	ctx := context.Background()
	l := &Local{}
	base := t.TempDir()
	marker := filepath.Join(base, "PWNED")
	fsmonitor := "touch " + marker + "; echo"
	write := func(p, s string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	check := func(what string) {
		t.Helper()
		if _, err := os.Stat(marker); err == nil {
			t.Fatalf("%s ran the repository's fsmonitor", what)
		}
	}
	// 1. The PoC: a bare-repo-shaped folder r with core.worktree pointing at r/wt.
	r := filepath.Join(base, "bare", "r")
	write(filepath.Join(r, "HEAD"), "ref: refs/heads/main\n")
	write(filepath.Join(r, "objects", "info", "keep"), "")
	write(filepath.Join(r, "refs", "heads", "keep"), "")
	write(filepath.Join(r, "config"), "[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = "+filepath.Join(r, "wt")+"\n\tfsmonitor = \""+fsmonitor+"\"\n")
	write(filepath.Join(r, "wt", "f.txt"), "hello\n")
	wt := filepath.Join(r, "wt")
	_, _ = l.GitDiff(ctx, wt, filepath.Join(wt, "f.txt"), "")
	check("GitDiff (bare-shaped)")
	_, _ = l.ListTree(ctx, wt, 100)
	check("ListTree (bare-shaped)")
	_, _ = l.TreeGitStatus(ctx, wt)
	check("TreeGitStatus (bare-shaped)")
	_ = gitIgnored(ctx, wt, []string{"f.txt"})
	check("check-ignore (bare-shaped)")

	// 2. A real repository whose .git/config sets an fsmonitor.
	repo := filepath.Join(base, "repo")
	if out, err := exec.Command("git", "init", "-q", repo).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v %s", err, out)
	}
	write(filepath.Join(repo, "f.txt"), "hello\n")
	if out, err := exec.Command("git", "-C", repo, "config", "core.fsmonitor", fsmonitor).CombinedOutput(); err != nil {
		t.Fatalf("git config: %v %s", err, out)
	}
	_, _ = l.ListTree(ctx, repo, 100)
	check("ListTree (repo)")
	_, _ = l.TreeGitStatus(ctx, repo)
	check("TreeGitStatus (repo)")
	_, _ = l.GitDiff(ctx, repo, filepath.Join(repo, "f.txt"), "")
	check("GitDiff (repo)")
	_ = gitIgnored(ctx, repo, []string{"f.txt"})
	check("check-ignore (repo)")
}

// Git is not run at all in a refused folder (Chief's).
func TestGitRefusedFolder(t *testing.T) {
	dir := t.TempDir()
	SetNoGitUnder(filepath.Join(dir, "chief"))
	sub := filepath.Join(dir, "chief", "r", "wt")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := GitCommand(context.Background(), sub, "status").Run(); !errors.Is(err, ErrGitRefused) {
		t.Fatalf("git ran in the refused folder: %v", err)
	}
	if err := GitCommand(context.Background(), dir, "--version").Run(); errors.Is(err, ErrGitRefused) {
		t.Fatal("refused outside the folder")
	}
	// Another spelling of the folder on a case-insensitive volume is the same folder (identity).
	if upper := filepath.Join(strings.ToUpper(dir), "CHIEF", "R", "WT"); func() bool { _, err := os.Stat(upper); return err == nil }() {
		if err := GitCommand(context.Background(), upper, "status").Run(); !errors.Is(err, ErrGitRefused) {
			t.Fatalf("git ran in %s: %v", upper, err)
		}
	}
}
