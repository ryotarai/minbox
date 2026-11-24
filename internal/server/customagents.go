package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/ryotarai/minbox/internal/agent"
	"github.com/ryotarai/minbox/internal/store"
)

// Custom coding agents (Settings › Coding agents): a name, the kind of agent minbox runs (Claude
// Code, Pi, OpenCode), environment variables, additional command-line arguments and optionally the
// executable to run. New agent
// can start an agent from one; the session records which (Session.CustomAgentID).
//
// At every start of such an agent (create, restart, resume, the companion shell) the custom
// agent's current definition is read:
//
//   - environment: the custom agent's variables, then the agent's own (Session.Env: the New agent
//     dialog's variables and the ⋯ › Environment variables editor) on top: a key in both takes the
//     agent's own value. minbox's variables (MINBOX_*, TERM, COLORTERM, OPENCODE_CONFIG_CONTENT)
//     come after both and can be set by neither (validateAgentEnv).
//   - arguments: appended after everything minbox puts on the command line (the mod/extension, the
//     conversation id, the instructions), each one argv element: no shell sees them. The flags that
//     choose the conversation are refused (conversationFlags): minbox picks the conversation itself.
//
//   - executable: run instead of the kind's configured command (MINBOX_CLAUDE / MINBOX_PI /
//     MINBOX_OPENCODE, the whole command: its extra words too). A bare name is looked up on PATH of
//     the machine the agent runs on (a remote host looks on its own), else an absolute path. It is
//     argv[0] of an exec, never a shell word. Everything minbox adds (the mod's --plugin-dir, Pi's
//     -e, OpenCode's OPENCODE_CONFIG_CONTENT, the opencode CLI calls and version probe) stays the
//     same around it. Every start checks it is there first (checkCustomExecutable) and fails with a
//     message that names it; "" runs the configured command.
//
// Both reach a remote host the same way the agent's own variables do: in the spawn request's argv
// and env (the host fills in its placeholders and adds its own environment underneath).
//
// Editing a custom agent changes nothing for a running agent until it restarts; meanwhile it is
// stale for "custom_agent" (stale.go): each start records a salted hash of the definition it got
// (Session.RunAgent, customAgentRunID). The name is not part of it: renaming changes nothing.
//
// Deleting one keeps a frozen copy in each agent started from it (store.DeleteCustomAgent): they
// keep starting the same way; the agent list names it "(deleted)". Its kind cannot change while an
// agent uses it, since an agent's kind (and its conversation) is fixed.

const (
	maxCustomAgentName  = 60
	maxCustomAgentArgs  = 100
	maxCustomAgentArgsB = 16 << 10
	maxCustomAgentExe   = 1024
)

// validateCustomAgentExecutable checks an executable (already trimmed): "" (the configured command),
// a command name (looked up on PATH where the agent runs) or an absolute path. It is never given to
// a shell, so nothing in it is interpreted; what is refused could only be a mistake: control
// characters, a leading "-" (it would read as a flag), a relative path (relative to what?) or "~"
// (no shell expands it).
func validateCustomAgentExecutable(exe string) error {
	if exe == "" {
		return nil
	}
	if len(exe) > maxCustomAgentExe {
		return fmt.Errorf("executable: at most %d bytes", maxCustomAgentExe)
	}
	if !utf8.ValidString(exe) {
		return errors.New("executable: not valid UTF-8")
	}
	for _, r := range exe {
		if r < 0x20 || r == 0x7f {
			return errors.New("executable: one line of text without control characters")
		}
	}
	switch {
	case strings.HasPrefix(exe, "-"):
		return errors.New("executable: a command name or an absolute path, not a flag (put flags in the arguments)")
	case strings.HasPrefix(exe, "~"):
		return errors.New("executable: ~ is not expanded (no shell runs it): give the absolute path")
	case strings.Contains(exe, "/") && !strings.HasPrefix(exe, "/"):
		return errors.New("executable: a command name (found on PATH) or an absolute path, not a relative path")
	case strings.HasSuffix(exe, "/"):
		return errors.New("executable: names a folder, not a file")
	}
	return nil
}

// conversationFlags are the flags with which minbox chooses an agent's conversation: an additional
// argument may not repeat them.
var conversationFlags = map[string][]string{
	agent.Claude:   {"--session-id", "--resume", "--continue", "--fork-session"},
	agent.Pi:       {"--session-id", "--session", "--continue", "--resume"},
	agent.OpenCode: {"--session", "--continue"},
}

// validateCustomAgentArgs refuses arguments with a NUL byte, oversized lists and the conversation
// flags of the kind.
func validateCustomAgentArgs(kind string, args []string) error {
	if len(args) > maxCustomAgentArgs {
		return fmt.Errorf("args: at most %d arguments", maxCustomAgentArgs)
	}
	size := 0
	for i, a := range args {
		if strings.ContainsRune(a, 0) {
			return fmt.Errorf("args: argument %d contains a NUL byte", i+1)
		}
		size += len(a) + 1
		for _, f := range conversationFlags[kind] {
			if a == f || strings.HasPrefix(a, f+"=") {
				return fmt.Errorf("args: %s cannot be added: minbox chooses the agent's conversation itself", f)
			}
		}
	}
	if size > maxCustomAgentArgsB {
		return fmt.Errorf("args: at most %d KB in all", maxCustomAgentArgsB>>10)
	}
	return nil
}

func validateCustomAgentName(name string) error {
	if name == "" {
		return errors.New("name is required")
	}
	if utf8.RuneCountInString(name) > maxCustomAgentName {
		return fmt.Errorf("name: at most %d characters", maxCustomAgentName)
	}
	if strings.ContainsAny(name, "\x00\n\r") {
		return errors.New("name: one line of text")
	}
	return nil
}

// nameTaken says whether another custom agent has this name (case-insensitively).
func (s *Server) customAgentNameTaken(ctx context.Context, name, except string) bool {
	list, _ := s.store.ListCustomAgents(ctx)
	for _, a := range list {
		if a.ID != except && strings.EqualFold(a.Name, name) {
			return true
		}
	}
	return false
}

// customAgentJSON is a custom agent as the browser gets it: keys of the variables only.
type customAgentJSON struct {
	store.CustomAgent
	// SessionCount: the agents started from it (archived ones too).
	SessionCount int `json:"session_count"`
}

func (s *Server) customAgentOut(ctx context.Context, a *store.CustomAgent) customAgentJSON {
	n, _ := s.store.CountCustomAgentSessions(ctx, a.ID)
	return customAgentJSON{CustomAgent: *a, SessionCount: n}
}

// GET /api/custom-agents -> {custom_agents: [...]}
func (s *Server) listCustomAgents(w http.ResponseWriter, r *http.Request) {
	list, err := s.store.ListCustomAgents(r.Context())
	if err != nil {
		storeError(w, err)
		return
	}
	out := make([]customAgentJSON, 0, len(list))
	for i := range list {
		out = append(out, s.customAgentOut(r.Context(), &list[i]))
	}
	writeJSON(w, 200, map[string]any{"custom_agents": out})
}

// POST /api/custom-agents {name, agent, env?, args?, executable?} -> 201 custom agent
func (s *Server) createCustomAgent(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name       string   `json:"name"`
		Agent      string   `json:"agent"`
		Env        agentEnv `json:"env"`
		Args       []string `json:"args"`
		Executable string   `json:"executable"`
	}
	if !decode(w, r, &req) {
		return
	}
	name, kind := strings.TrimSpace(req.Name), strings.TrimSpace(req.Agent)
	if err := validateCustomAgentName(name); err != nil {
		httpError(w, 400, err.Error())
		return
	}
	if !agent.Valid(kind) {
		httpError(w, 400, fmt.Sprintf("agent: one of %s", strings.Join(agent.Kinds, ", ")))
		return
	}
	if err := validateAgentEnv(req.Env); err != nil {
		httpError(w, 400, err.Error())
		return
	}
	if err := validateCustomAgentArgs(kind, req.Args); err != nil {
		httpError(w, 400, err.Error())
		return
	}
	exe := strings.TrimSpace(req.Executable)
	if err := validateCustomAgentExecutable(exe); err != nil {
		httpError(w, 400, err.Error())
		return
	}
	s.envMu.Lock()
	defer s.envMu.Unlock()
	if s.customAgentNameTaken(r.Context(), name, "") {
		httpError(w, 409, fmt.Sprintf("a custom agent named %q exists already", name))
		return
	}
	a, err := s.store.CreateCustomAgent(r.Context(), name, kind, req.Env, req.Args, exe)
	if err != nil {
		storeError(w, err)
		return
	}
	s.hub.publish(Event{Type: "custom_agents"})
	writeJSON(w, 201, s.customAgentOut(r.Context(), a))
}

// PATCH /api/custom-agents/{id} {name?, agent?, env_set?, env_unset?, args?, executable?} -> custom agent.
// Like PATCH /api/sessions/{id}/env, the variables change by naming what changes; every other one
// keeps its stored value. args (when given) replaces the list; executable (when given) replaces it
// ("" for the configured command).
func (s *Server) patchCustomAgent(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name     *string   `json:"name"`
		Agent    *string   `json:"agent"`
		EnvSet   agentEnv  `json:"env_set"`
		EnvUnset []string  `json:"env_unset"`
		Args     *[]string `json:"args"`
		// Executable: nil keeps it.
		Executable *string `json:"executable"`
	}
	if !decode(w, r, &req) {
		return
	}
	for _, k := range req.EnvUnset {
		if _, both := req.EnvSet[k]; both {
			httpError(w, 400, fmt.Sprintf("env: %s is both set and unset", k))
			return
		}
	}
	if err := validateAgentEnv(req.EnvSet); err != nil {
		httpError(w, 400, err.Error())
		return
	}
	s.envMu.Lock()
	defer s.envMu.Unlock()
	ctx := r.Context()
	cur, err := s.store.GetCustomAgent(ctx, r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	name, kind, args, exe := cur.Name, cur.Agent, cur.Args, cur.Executable
	if req.Executable != nil {
		exe = strings.TrimSpace(*req.Executable)
		if err := validateCustomAgentExecutable(exe); err != nil {
			httpError(w, 400, err.Error())
			return
		}
	}
	if req.Name != nil {
		name = strings.TrimSpace(*req.Name)
		if err := validateCustomAgentName(name); err != nil {
			httpError(w, 400, err.Error())
			return
		}
		if s.customAgentNameTaken(ctx, name, cur.ID) {
			httpError(w, 409, fmt.Sprintf("a custom agent named %q exists already", name))
			return
		}
	}
	if req.Agent != nil && strings.TrimSpace(*req.Agent) != cur.Agent {
		kind = strings.TrimSpace(*req.Agent)
		if !agent.Valid(kind) {
			httpError(w, 400, fmt.Sprintf("agent: one of %s", strings.Join(agent.Kinds, ", ")))
			return
		}
		if n, _ := s.store.CountCustomAgentSessions(ctx, cur.ID); n > 0 {
			httpError(w, 409, fmt.Sprintf("the agent type cannot change: %d agent(s) started from this custom agent (create another custom agent instead)", n))
			return
		}
	}
	if req.Args != nil {
		args = *req.Args
	}
	if err := validateCustomAgentArgs(kind, args); err != nil {
		httpError(w, 400, err.Error())
		return
	}
	env := map[string]string{}
	for k, v := range cur.Env {
		if envKeyRe.MatchString(k) && !reservedEnvKey(k) {
			env[k] = v
		}
	}
	for _, k := range req.EnvUnset {
		delete(env, k)
	}
	for k, v := range req.EnvSet {
		env[k] = v
	}
	if err := validateAgentEnv(env); err != nil {
		httpError(w, 400, err.Error())
		return
	}
	a, err := s.store.UpdateCustomAgent(ctx, cur.ID, name, kind, env, args, exe)
	if err != nil {
		storeError(w, err)
		return
	}
	s.hub.publish(Event{Type: "custom_agents"})
	s.hub.publish(Event{Type: "sessions"}) // its running agents may be stale now
	writeJSON(w, 200, s.customAgentOut(ctx, a))
}

// DELETE /api/custom-agents/{id} -> {ok, kept}: kept is how many agents keep a frozen copy.
func (s *Server) deleteCustomAgent(w http.ResponseWriter, r *http.Request) {
	s.envMu.Lock()
	defer s.envMu.Unlock()
	n, err := s.store.DeleteCustomAgent(r.Context(), r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	s.hub.publish(Event{Type: "custom_agents"})
	if n > 0 {
		s.hub.publish(Event{Type: "sessions"})
	}
	writeJSON(w, 200, map[string]any{"ok": true, "kept": n})
}

// customAgent is the custom agent definition a start of sess uses (nil for none, or one of
// another kind than the session's agent, which never happens through the API).
func (m *sessionManager) customAgent(ctx context.Context, sess *store.Session) *store.CustomAgent {
	if sess.Role == store.RoleChief {
		return nil // Chief runs as minbox starts it: no custom agent's executable, arguments or variables
	}
	a, err := m.store.SessionCustomAgent(ctx, sess)
	if err != nil {
		log.Printf("session %s (%s): read its custom agent: %v", sess.ID, sess.Name, err)
		return nil
	}
	if a == nil || agent.Must(a.Agent).Kind() != agent.Must(sess.Agent).Kind() {
		return nil
	}
	return a
}

// startEnv is the person's variables a start of sess gets: its custom agent's, with the agent's
// own on top.
func agentStartEnv(sess *store.Session, ca *store.CustomAgent) map[string]string {
	if sess.Role == store.RoleChief {
		return nil // no variables of the person's for Chief
	}
	if ca == nil || len(ca.Env) == 0 {
		return sess.Env
	}
	env := make(map[string]string, len(ca.Env)+len(sess.Env))
	for k, v := range ca.Env {
		env[k] = v
	}
	for k, v := range sess.Env {
		env[k] = v
	}
	return env
}

// customAgentRunID names the custom agent definition a start of sess gets (its kind, variables,
// arguments and executable; not its name), for telling later whether it changed (stale.go, "custom_agent").
// Salted with the session's token so that the stored hash says nothing about the values. "" for none.
func customAgentRunID(sess *store.Session, ca *store.CustomAgent) string {
	if ca == nil {
		return ""
	}
	h := sha256.New()
	h.Write([]byte(sess.Token))
	h.Write([]byte{0})
	h.Write([]byte(ca.Agent))
	for _, kv := range envPairs(ca.Env) {
		h.Write([]byte{0})
		h.Write([]byte(kv))
	}
	h.Write([]byte{1})
	for _, a := range ca.Args {
		h.Write([]byte{0})
		h.Write([]byte(a))
	}
	if ca.Executable != "" {
		// Only when set: an agent started before executables existed is not stale for it.
		h.Write([]byte{2})
		h.Write([]byte(ca.Executable))
	}
	return "a" + hex.EncodeToString(h.Sum(nil))[:16]
}

// agentCommand is the command a start of sess runs, before what minbox adds: its custom agent's
// executable when that names one, else the configured command of the session's kind.
func (m *sessionManager) agentCommand(sess *store.Session, ca *store.CustomAgent) []string {
	return m.commandsWith(ca)[agent.Must(sess.Agent).Kind()]
}

// commandsWith is commands() with the custom agent's executable (when it names one) as its kind's
// command.
func (m *sessionManager) commandsWith(ca *store.CustomAgent) agent.Commands {
	cmds := m.commands()
	if ca == nil || ca.Executable == "" {
		return cmds
	}
	out := agent.Commands{}
	for k, v := range cmds {
		out[k] = v
	}
	out[agent.Must(ca.Agent).Kind()] = []string{ca.Executable}
	return out
}

// errCustomExecutable is a custom agent's executable that is not where the agent runs.
type errCustomExecutable struct {
	agentName, exe, where, why string
}

func (e *errCustomExecutable) Error() string {
	return fmt.Sprintf("custom agent %q: executable %q %s %s (change it in Settings › Coding agents)", e.agentName, e.exe, e.why, e.where)
}

func missingWhy(exe string) string {
	if strings.HasPrefix(exe, "/") {
		return "is not an executable file on"
	}
	return "was not found on the PATH of"
}

// customExecutableTimeout bounds the check of a custom agent's executable on a remote host.
var customExecutableTimeout = 20 * time.Second

// checkCustomExecutable makes sure the custom agent's executable (if it names one) can be started
// on the session's machine, before minbox starts it: here, exec.LookPath (a name on this server's
// PATH, which is where the agent's exec looks too; an absolute path must be an executable file);
// on a remote host, the host's own lookup (POST /lookpath). A host too old to look things up is
// not asked: its start fails with the exec error instead. OpenCode's version is checked too (as for
// its configured command): minbox runs only 2.x.
func (m *sessionManager) checkCustomExecutable(ctx context.Context, sess *store.Session, ca *store.CustomAgent) error {
	if ca == nil || ca.Executable == "" || sess.Kind == store.KindShell {
		return nil
	}
	return m.checkExecutableOn(ctx, sess.HostID, ca)
}

// resolveCustomAgent is resolveAgent for a new agent from a custom agent with its own executable:
// its kind, if it can run on the host and its executable is there (checkExecutableOn).
func (m *sessionManager) resolveCustomAgent(ctx context.Context, ca *store.CustomAgent, hostID string) (string, error) {
	a, err := agent.For(ca.Agent)
	if err != nil {
		return "", err
	}
	if m.remote(hostID) && !a.Caps().RemoteHosts {
		return "", fmt.Errorf("%s sessions run on the server's own machine only (host %s is another machine)", a.Label(), hostID)
	}
	return a.Kind(), m.checkExecutableOn(ctx, hostID, ca)
}

// checkExecutableOn is checkCustomExecutable on a host.
func (m *sessionManager) checkExecutableOn(ctx context.Context, hostID string, ca *store.CustomAgent) error {
	kind := agent.Must(ca.Agent).Kind()
	if !m.remote(hostID) {
		cmds := m.commandsWith(ca)
		p, ok := cmds.Lookup(kind)
		if !ok {
			return &errCustomExecutable{ca.Name, ca.Executable, "this machine (the minbox server's)", missingWhy(ca.Executable)}
		}
		if kind == agent.OpenCode {
			if _, ok, reason := agent.OpenCodeSupport(p, cmds[kind]); !ok {
				return fmt.Errorf("custom agent %q: executable %q cannot be used: %s", ca.Name, ca.Executable, reason)
			}
		}
		return nil
	}
	name := hostID
	if c := m.hosts.get(hostID); c != nil {
		name = c.displayName()
	}
	x, err := m.execOn(hostID)
	if err != nil {
		return nil // an old host: its exec error tells
	}
	ctx, cancel := context.WithTimeout(ctx, customExecutableTimeout)
	defer cancel()
	infos := agent.ProbeHost(ctx, agent.Commands{kind: {ca.Executable}}, x.LookPath, execRunner(x))
	for _, i := range infos {
		if i.Kind != kind || (i.Installed && i.Supported) {
			continue
		}
		if !i.Installed && (i.Reason == "" || i.Reason == "not installed") {
			return &errCustomExecutable{ca.Name, ca.Executable, "host " + name, missingWhy(ca.Executable)}
		}
		return fmt.Errorf("custom agent %q: executable %q cannot be used on host %s: %s", ca.Name, ca.Executable, name, i.Reason)
	}
	return nil
}
