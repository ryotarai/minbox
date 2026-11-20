package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// Custom coding agents: a coding agent the person defines in Settings on top of one minbox runs
// (Claude Code, Pi, OpenCode): its kind, environment variables and additional command-line
// arguments, and optionally the executable to run instead of the kind's configured command. A new agent can be started from one (Session.CustomAgentID); every start of that
// agent reads the custom agent's current definition (server: customagents.go).
//
// Deleting a custom agent freezes its definition into each session that uses it
// (sessions.custom_agent_frozen) and clears the link, so those agents keep starting the same way.

const customAgentSchema = `
CREATE TABLE IF NOT EXISTS custom_agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  agent TEXT NOT NULL,
  env TEXT NOT NULL DEFAULT '',
  args TEXT NOT NULL DEFAULT '[]',
  executable TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`

// customAgentAddedColumns: columns of custom_agents added after its first version.
var customAgentAddedColumns = []struct{ table, column, def string }{
	{"custom_agents", "executable", "TEXT NOT NULL DEFAULT ''"}, // CustomAgent.Executable ('' = the kind's configured command)
}

// CustomAgent is a coding agent the person defined. Env values may be secrets: never serialized
// (no API returns them); EnvKeys names them.
type CustomAgent struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Agent string `json:"agent"` // the kind it runs: "claude", "pi" or "opencode"
	// Env: variables added to the agent's environment at every start, under the agent's own (Session.Env).
	Env     map[string]string `json:"-"`
	EnvKeys []string          `json:"env_keys"`
	// Args: command-line arguments appended after minbox's own, one argv element each.
	Args []string `json:"args"`
	// Executable: what to run instead of the kind's configured command (a name looked up on PATH of
	// the machine the agent runs on, or an absolute path); "" for the configured command.
	Executable string    `json:"executable"`
	CreatedAt  time.Time `json:"created_at"`
	UpdatedAt  time.Time `json:"updated_at"`
	// Deleted: a frozen copy kept by a session after the custom agent was deleted (never stored as a row).
	Deleted bool `json:"deleted,omitempty"`
}

// frozenCustomAgent is what a session keeps of a deleted custom agent.
type frozenCustomAgent struct {
	Name  string            `json:"name"`
	Agent string            `json:"agent"`
	Env   map[string]string `json:"env,omitempty"`
	Args  []string          `json:"args,omitempty"`
	// Executable: CustomAgent.Executable ("" for the kind's configured command).
	Executable string `json:"executable,omitempty"`
}

const customAgentCols = `id, name, agent, env, args, executable, created_at, updated_at`

func scanCustomAgent(row interface{ Scan(...any) error }) (*CustomAgent, error) {
	var a CustomAgent
	var env, args string
	var created, updated int64
	if err := row.Scan(&a.ID, &a.Name, &a.Agent, &env, &args, &a.Executable, &created, &updated); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if env != "" {
		_ = json.Unmarshal([]byte(env), &a.Env)
	}
	a.EnvKeys = EnvKeys(a.Env)
	_ = json.Unmarshal([]byte(args), &a.Args)
	if a.Args == nil {
		a.Args = []string{}
	}
	a.CreatedAt, a.UpdatedAt = fromMs(created), fromMs(updated)
	return &a, nil
}

func marshalEnv(env map[string]string) (string, error) {
	if len(env) == 0 {
		return "", nil
	}
	b, err := json.Marshal(env)
	return string(b), err
}

func marshalArgs(args []string) string {
	if args == nil {
		args = []string{}
	}
	b, _ := json.Marshal(args)
	return string(b)
}

// ListCustomAgents lists the custom agents by name.
func (s *Store) ListCustomAgents(ctx context.Context) ([]CustomAgent, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+customAgentCols+` FROM custom_agents ORDER BY name COLLATE NOCASE, created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CustomAgent{}
	for rows.Next() {
		a, err := scanCustomAgent(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *a)
	}
	return out, rows.Err()
}

// GetCustomAgent returns one custom agent (ErrNotFound if there is none).
func (s *Store) GetCustomAgent(ctx context.Context, id string) (*CustomAgent, error) {
	return scanCustomAgent(s.db.QueryRowContext(ctx, `SELECT `+customAgentCols+` FROM custom_agents WHERE id=?`, id))
}

// CreateCustomAgent records a new custom agent (the caller has checked it).
func (s *Store) CreateCustomAgent(ctx context.Context, name, agentKind string, env map[string]string, args []string, executable string) (*CustomAgent, error) {
	ej, err := marshalEnv(env)
	if err != nil {
		return nil, err
	}
	now := s.now()
	id := NewID("cag")
	if _, err := s.db.ExecContext(ctx, `INSERT INTO custom_agents(id,name,agent,env,args,executable,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
		id, name, agentKind, ej, marshalArgs(args), executable, ms(now), ms(now)); err != nil {
		return nil, err
	}
	return s.GetCustomAgent(ctx, id)
}

// UpdateCustomAgent replaces a custom agent's definition (the caller has checked it).
func (s *Store) UpdateCustomAgent(ctx context.Context, id, name, agentKind string, env map[string]string, args []string, executable string) (*CustomAgent, error) {
	ej, err := marshalEnv(env)
	if err != nil {
		return nil, err
	}
	if err := s.exec(ctx, `UPDATE custom_agents SET name=?, agent=?, env=?, args=?, executable=?, updated_at=? WHERE id=?`,
		name, agentKind, ej, marshalArgs(args), executable, ms(s.now()), id); err != nil {
		return nil, err
	}
	return s.GetCustomAgent(ctx, id)
}

// DeleteCustomAgent removes a custom agent. Every session started from it keeps a frozen copy of
// its definition (SessionCustomAgent then reports it Deleted) and starts the same way as before.
// It answers how many sessions kept a copy.
func (s *Store) DeleteCustomAgent(ctx context.Context, id string) (int, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	a, err := scanCustomAgent(tx.QueryRowContext(ctx, `SELECT `+customAgentCols+` FROM custom_agents WHERE id=?`, id))
	if err != nil {
		return 0, err
	}
	frozen, err := json.Marshal(frozenCustomAgent{Name: a.Name, Agent: a.Agent, Env: a.Env, Args: a.Args, Executable: a.Executable})
	if err != nil {
		return 0, err
	}
	res, err := tx.ExecContext(ctx, `UPDATE sessions SET custom_agent='', custom_agent_frozen=? WHERE custom_agent=?`, string(frozen), id)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	if _, err := tx.ExecContext(ctx, `DELETE FROM custom_agents WHERE id=?`, id); err != nil {
		return 0, err
	}
	return int(n), tx.Commit()
}

// CountCustomAgentSessions counts the sessions started from a custom agent (archived ones too).
func (s *Store) CountCustomAgentSessions(ctx context.Context, id string) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sessions WHERE custom_agent=?`, id).Scan(&n)
	return n, err
}

// SetSessionCustomAgent records the custom agent a session was started from.
func (s *Store) SetSessionCustomAgent(ctx context.Context, id, customAgentID string) error {
	return s.exec(ctx, `UPDATE sessions SET custom_agent=?, custom_agent_frozen='' WHERE id=?`, customAgentID, id)
}

// SessionCustomAgent is the definition a start of sess uses: its custom agent's current one, or the
// frozen copy of a deleted one (Deleted). nil when the session was not started from a custom agent.
func (s *Store) SessionCustomAgent(ctx context.Context, sess *Session) (*CustomAgent, error) {
	if sess.CustomAgentID != "" {
		a, err := s.GetCustomAgent(ctx, sess.CustomAgentID)
		if err == nil {
			return a, nil
		}
		if !errors.Is(err, ErrNotFound) {
			return nil, err
		}
		return nil, nil
	}
	if sess.customAgentFrozen == "" {
		return nil, nil
	}
	var f frozenCustomAgent
	if err := json.Unmarshal([]byte(sess.customAgentFrozen), &f); err != nil {
		return nil, nil
	}
	if f.Args == nil {
		f.Args = []string{}
	}
	return &CustomAgent{Name: f.Name, Agent: f.Agent, Env: f.Env, EnvKeys: EnvKeys(f.Env), Args: f.Args, Executable: f.Executable, Deleted: true}, nil
}
