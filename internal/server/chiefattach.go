package server

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// Chief's file tools are confined to its own folder (--restricted), so it cannot open the person's
// files where minbox keeps them (<data dir>/uploads/<att id>/<name>). The files the person attaches
// to a message for Chief are copied into Chief's folder (<chief>/attachments/<att id>/<name>) when
// the message is delivered, and the Attached lines name the copy. Nothing else of the uploads folder
// is reachable by Chief.

// chiefAttachKeep: copies older than this are removed when Chief starts.
const chiefAttachKeep = 7 * 24 * time.Hour

var chiefAttIDRe = regexp.MustCompile(`^att_[0-9a-f]{1,64}$`)

func (s *Server) chiefAttachDir() string { return filepath.Join(s.chiefDir(), "attachments") }

// chiefAttachName: name is a plain file name (no folder, no "." or "..").
func chiefAttachName(name string) error {
	switch {
	case name == "", name == ".", name == "..", strings.ContainsAny(name, "/\\\x00"), filepath.Base(name) != name:
		return fmt.Errorf("bad file name %q", name)
	}
	return nil
}

// chiefAttachments puts the copies' paths in atts (the person's files of a message to Chief). A
// file that cannot be copied keeps its path (Chief cannot open it; the line says so).
func (s *Server) chiefAttachments(atts []store.Attachment) []store.Attachment {
	out := make([]store.Attachment, len(atts))
	copy(out, atts)
	for i := range out {
		a := &out[i]
		if a.Kind != store.AttachmentFile || a.Author != store.AuthorUser {
			continue
		}
		p, err := s.chiefCopyAttachment(a.ID, a.Name)
		if err != nil {
			a.Path = "not readable by Chief: " + err.Error()
			continue
		}
		a.Path = p
	}
	return out
}

// chiefCopyAttachment copies <data dir>/uploads/<id>/<name> to <chief>/attachments/<id>/<name>
// (0700 folders, a 0600 file) and answers the copy's path. No link is followed: the source and every
// folder made are checked with Lstat, the source is opened with O_NOFOLLOW and must be the file
// Lstat saw; the copy is written to a new file and renamed into place. A copy already there with the
// same size is kept.
func (s *Server) chiefCopyAttachment(id, name string) (string, error) {
	if !chiefAttIDRe.MatchString(id) {
		return "", fmt.Errorf("bad attachment id %q", id)
	}
	if err := chiefAttachName(name); err != nil {
		return "", err
	}
	upDir := filepath.Join(s.cfg.DataDir, "uploads", id)
	if err := plainDir(upDir); err != nil {
		return "", err
	}
	src := filepath.Join(upDir, name)
	sfi, err := os.Lstat(src)
	if err != nil {
		return "", errors.New("the file is no longer there")
	}
	if !sfi.Mode().IsRegular() {
		return "", errors.New("not a regular file")
	}

	for _, d := range []string{s.chiefDir(), s.chiefAttachDir(), filepath.Join(s.chiefAttachDir(), id)} {
		if err := os.Mkdir(d, 0o700); err != nil && !errors.Is(err, os.ErrExist) {
			return "", err
		}
		if err := plainDir(d); err != nil {
			return "", err
		}
	}
	dst := filepath.Join(s.chiefAttachDir(), id, name)
	if dfi, err := os.Lstat(dst); err == nil && dfi.Mode().IsRegular() && dfi.Size() == sfi.Size() {
		return dst, nil
	}

	in, err := os.OpenFile(src, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return "", err
	}
	defer in.Close()
	ifi, err := in.Stat()
	if err != nil || !os.SameFile(ifi, sfi) {
		return "", errors.New("the file changed while it was copied")
	}
	tmp := filepath.Join(s.chiefAttachDir(), id, ".copy-"+store.NewID("tmp"))
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY|syscall.O_NOFOLLOW, 0o600)
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(tmp)
		return "", err
	}
	if err := out.Close(); err != nil {
		os.Remove(tmp)
		return "", err
	}
	// rename replaces whatever is at dst (a link included) without following it.
	if err := os.Rename(tmp, dst); err != nil {
		os.Remove(tmp)
		return "", err
	}
	return dst, nil
}

// plainDir: p is a folder, not a link to one.
func plainDir(p string) error {
	fi, err := os.Lstat(p)
	if err != nil {
		return errors.New("the file is no longer there")
	}
	if fi.Mode()&os.ModeSymlink != 0 || !fi.IsDir() {
		return fmt.Errorf("%s is not a plain folder", filepath.Base(p))
	}
	return nil
}

// pruneChiefAttachments removes the copies older than chiefAttachKeep (by their folder's time).
func (s *Server) pruneChiefAttachments(now time.Time) {
	dir := s.chiefAttachDir()
	if plainDir(dir) != nil {
		return
	}
	ents, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, ent := range ents {
		if !chiefAttIDRe.MatchString(ent.Name()) {
			continue
		}
		fi, err := ent.Info()
		if err != nil || now.Sub(fi.ModTime()) < chiefAttachKeep {
			continue
		}
		_ = os.RemoveAll(filepath.Join(dir, ent.Name())) // does not follow links
	}
}
