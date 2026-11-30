package server

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/ryotarai/minbox/internal/store"
)

// The wording the agent reads: tool descriptions, delivered messages, tool results, reminders. It used
// to live in the integrations (plugin/minbox/hooks/text.ts, nav.ts, tasks.ts); since mod protocol 1
// the server owns it and the integrations pass it on verbatim (docs/mod-protocol.md), so a running
// session picks up new wording without a restart. Pure functions; the tests are modtext_test.go.

// ---- loose JSON access (the renderers read the API's answers as the integrations did) ----

type jobj = map[string]any

func jget(v any, key string) any {
	if m, ok := v.(map[string]any); ok {
		return m[key]
	}
	return nil
}

func jstr(v any) string {
	s, _ := v.(string)
	return s
}

func jarr(v any) []any {
	a, _ := v.([]any)
	return a
}

func jnum(v any) (float64, bool) {
	f, ok := v.(float64)
	return f, ok
}

// jtext is a value as JavaScript's template literal writes it (missing: "undefined").
func jtext(v any) string {
	switch t := v.(type) {
	case nil:
		return "undefined"
	case string:
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(t)
	}
	return fmt.Sprint(v)
}

// truthy is JavaScript's truthiness of a JSON value.
func truthy(v any) bool {
	switch t := v.(type) {
	case nil:
		return false
	case string:
		return t != ""
	case float64:
		return t != 0
	case bool:
		return t
	}
	return true
}

func numOr(v any, def float64) float64 {
	if f, ok := v.(float64); ok {
		return f
	}
	return def
}

func fmtNum(f float64) string { return strconv.FormatFloat(f, 'f', -1, 64) }

func squash(s string) string { return strings.Join(strings.Fields(s), " ") }

// cut is JavaScript's s.slice(0, n) (by characters).
func cut(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

func plural(n float64, word string) string {
	if n == 1 {
		return fmtNum(n) + " " + word
	}
	return fmtNum(n) + " " + word + "s"
}

// day: an ISO time as "2026-11-10 01:02".
func day(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	return strings.Replace(cut(s, 16), "T", " ", 1)
}

// ---- tool names ----

// toolNames are the full names the agent sees for the tools the texts mention.
type toolNames struct{ prefix string }

func (n toolNames) of(tool string) string { return n.prefix + tool }

// localNames rewrites the tool names in a shared description with the prefix (Pi, OpenCode).
var sharedToolWords = regexp.MustCompile(`\b(read_stream|list_sessions|send_message|create_task|update_task|list_tasks|list_requests)\b`)

func localNames(prefix, text string) string {
	return sharedToolWords.ReplaceAllString(text, prefix+"$1")
}

// ---- send_message, read_stream, set_session_title, open_url ----

const (
	toolSend = "send_message"
	toolRead = "read_stream"
	// toolReadOld is read_stream's name before v3 (a hidden alias: no manifest lists it).
	toolReadOld = "read_thread"
	toolTitle   = "set_session_title"
	toolOpen    = "open_url"
)

var sendDescription = strings.Join([]string{
	"Send a message to the person in minbox: your conversation with them (your stream) is how they hear from you; they may not be watching the terminal.",
	"Use it EVERY time you need their opinion, a decision, an approval or an action from them, and when you finish work they should look at. Ask with `requests` (a question, a command to allow, a thing only they can do): they answer each one in minbox.",
	"It does not block: their reply arrives later as a new message here. Never wait or poll for it, and do not also ask the same thing in the chat.",
	"It reaches the person at once and cannot be taken back: never send placeholder, test or draft text. Do not call it in the same parallel batch as a call whose result it needs (e.g. create_task's task id); never guess ids.",
	"Pass `task_id`: the one task this message is about (from create_task, list_tasks or the person's message); the person's messages it answers that are in no task yet go in it too. Without it, it goes in the one task you created in this turn, else in the task of the message it answers. About two tasks: one message per task. `task_ids` is the older name (one id).",
	"Pass `task_status` (required): the task's status once the person reads it: needs_you when your work waits on their answer (its requests, else `reason`); done when it reports finished work; working when your work goes on; blocked when you wait on something outside them. An open blocking request keeps the task needs_you until it is answered or withdrawn.",
	"`requests` is the task's whole set of open asks: {id} keeps one you made before, an entry without id is new, and an open one of yours left out is withdrawn. Leave it out to change none. The result lists the open ones with ids.",
	"attachments: files to show beside your message; link one from the body (`[the mock](mock.html)`) to open it. A guided `review` walks them through your changes.",
}, " ")

// selfContainedGuide: how a request carries everything needed to decide it (the requests guide, the
// system prompt and Chief's instructions say it).
const selfContainedGuide = "Make every request self-contained: the person reads it cold, maybe days later, without the conversation. " +
	"Its body gives the background, the current state, what you found (numbers, file names, errors), what the decision affects, and your recommendation with the reason. " +
	"Name things explicitly: never \"the above\", \"this\", \"that bug\" or \"option 2 from before\". " +
	"Give every choice of a question its pros and cons, and mark the recommended one. An approval or action says exactly what is approved or done and what follows from it."

// autoGuide: a question's `auto` (auto-advance, autoanswer.go).
const autoGuide = "A question of style single with exactly one recommended choice may set auto: true when that choice is safe to take without the person: " +
	"if they do not answer within 5 minutes, minbox answers it with your recommended choice (they can stop the countdown with Wait for me), and the answer says so. " +
	"Set auto only when the recommended choice is reversible and safe to proceed with; never for destructive or irreversible changes, anything external (sending, publishing, pushing, deploying), cost, or security and access decisions. " +
	"recommended_reason: one short line on why you recommend it (shown with the countdown)."

// requestsGuide: send_message's and update_task's `requests`.
const requestsGuide = "The task's whole set of open requests (asks of the person). Each entry is one of: {id} to keep an open request you made before; " +
	"{kind: \"question\", title, body, choices: [{label, description?, pros?: [..], cons?: [..], recommended?}], style?: \"single\" (default) | \"multi\" | \"text\" (free answer, no choices), recommended?, recommended_reason?, auto?}; " +
	"{kind: \"command\", command, cwd?, description?} for a shell command you cannot or should not run yourself: it runs on your host with sh -c after the person presses Allow, and its output comes back to you as a message (do not ask them to copy and run commands by hand); " +
	"{kind: \"action\", title, body} for a thing only they can do (they mark it Done or Can't do it); {kind: \"approval\", title, body} for a yes/no sign-off (Approve or Reject). " +
	"Each new one may set blocking: false when your work does not wait on it (default true: the task is needs_you while a blocking request is open). " +
	autoGuide + " " +
	"Open requests of yours on the task that you leave out are withdrawn; answered ones are history and stay. " +
	"Keep the title one line naming the decision. " + selfContainedGuide + " " +
	"Answers come back as the person's message under \"## Answers to your questions\"; a skipped one means: go on with your own judgment and do not ask it again."

func requestsSchema() jobj {
	return jobj{
		"type":        "array",
		"description": requestsGuide,
		"items": jobj{
			"type": "object",
			"properties": jobj{
				"id":    jobj{"type": "string", "description": "An open request to keep (from an earlier result or list_requests). Leave out for a new one."},
				"kind":  jobj{"type": "string", "enum": []string{"question", "command", "action", "approval"}, "description": "What is asked (default question)."},
				"title": jobj{"type": "string", "description": "The question, or the thing to do: one line."},
				"body":  jobj{"type": "string", "description": "Everything needed to decide, readable alone (Markdown): background, current state, what you found (numbers, file names, errors), what it affects, your recommendation and why. No references to earlier messages."},
				"style": jobj{"type": "string", "enum": []string{"single", "multi", "text"}, "description": "A question: pick one (default), pick any, or free text."},
				"choices": jobj{"type": "array", "description": "A question's choices (2 or more; none for style text), each with its pros and cons.", "items": jobj{"type": "object", "properties": jobj{
					"label":       jobj{"type": "string"},
					"description": jobj{"type": "string"},
					"pros":        jobj{"type": "array", "items": jobj{"type": "string"}, "description": "What speaks for this choice: short points."},
					"cons":        jobj{"type": "array", "items": jobj{"type": "string"}, "description": "What speaks against it: short points."},
					"recommended": jobj{"type": "boolean"},
				}, "required": []string{"label"}}},
				"recommended":        jobj{"type": "string", "description": "The label of the choice you recommend (or a suggested answer)."},
				"recommended_reason": jobj{"type": "string", "description": "A question: one short line on why you recommend that choice."},
				"auto": jobj{"type": "boolean", "description": "A question of style single with exactly one recommended choice: safe to go on with that choice if the person does not answer; minbox answers it with it after 5 minutes unless they answer or ask to wait. " +
					"Only for reversible, safe choices: never destructive, irreversible, external (send, publish, push, deploy), cost or security decisions. Default false."},
				"command":     jobj{"type": "string", "description": "A command: the command line, exactly as it should run (sh -c)."},
				"cwd":         jobj{"type": "string", "description": "A command: where it runs (absolute, or relative to your working directory). Default: your working directory."},
				"description": jobj{"type": "string", "description": "A command: one short line on what it does, shown to the person."},
				"blocking":    jobj{"type": "boolean", "description": "Whether your work waits on it (default true: the task is needs_you while it is open)."},
			},
		},
	}
}

var questionGuide = strings.Join([]string{
	"The message, in Markdown. Lead with what you need from the person; they switch in cold, so say what it affects and what you know.",
	"Ask decisions, approvals and things to do with `requests`, not in the body: the person answers each one in minbox (choices, Other, a note, or skip: go on with your own judgment and do not ask it again). Ask only what you cannot decide alone. Each request stands alone: it carries all the decision material itself, not only this body.",
	"Fenced blocks draw as pictures: ```mermaid and ```dot (Graphviz) as diagrams, ```svg (an inline <svg>) as an image, ```html as a sandboxed live page. Use them instead of ASCII art.",
	"A finished-work report (task_status done) has three short parts: **Changed** (what is different now), **Where** (commit, branch, PR; deployed or not), **Check** (how the person can see it works).",
}, "\n")

const attachmentsGuide = "Files to show the person beside your message, e.g. [\"docs/plan.md\", \"/tmp/checkout.png\", \"src/retry.mjs\"]: absolute (anywhere you can read) or relative to the session's folder. " +
	"For something visual, a screenshot or image usually reads fastest; attach the HTML or source too when they should open or click through it. Any regular file, any size. " +
	"Markdown, plain text, config and data files, Mermaid and Graphviz sources and HTML (its relative images and frames load from its folder) open in minbox's viewers; " +
	"images (PNG, JPEG, GIF, WebP, SVG, AVIF, BMP, ICO) show in the message; videos (MP4, MOV, WebM) play beside it, and the person comments at moments (each comment comes back with its time and the paused frame's path); " +
	"source code, scripts and other text open as code with line comments; PDFs and anything else are offered as a download. Folders and .env files are refused. " +
	"The inbox keeps the version you sent and shows the file as it is now, saying when it changed. " +
	"The person's annotations, including comments on images and code lines, come back in their reply. " +
	"Each attachment's kind in the result is markdown, text, html, mermaid, graphviz, code, image, video, pdf or file; treat any other as file. " +
	"A markdown link to an attached file in the body, e.g. [the mock](proto/admin.html), opens it beside the message."

// Every tool's top-level input schema allows properties it does not declare: Claude Code keeps a
// conversation's schema as first sent, so a parameter added later reaches a running conversation
// only through the (refreshed) description, which names every parameter (docs/mod-protocol.md).
// The handlers pick the keys they know and ignore the rest.
func sendSchema() jobj {
	return jobj{
		"type": "object",
		"properties": jobj{
			"body": jobj{"type": "string", "description": questionGuide},
			"task_id": jobj{
				"type":        "string",
				"description": "The one task this message is about (an id from create_task or list_tasks, or shown with the person's message). The person's messages this reply answers that are in no task yet go in it too.",
			},
			"task_ids": jobj{
				"type":        "array",
				"items":       jobj{"type": "string"},
				"description": "Legacy: the older name of task_id, as a list of one id.",
			},
			"task_status": jobj{
				"type":        "string",
				"enum":        taskStatuses,
				"description": "Required: the status of this message's task once the person reads it. needs_you: the message asks them something and your work waits on the answer (its requests, else `reason`). done: it reports finished work. working: your work goes on. blocked: you wait on something outside them (CI, another session). An open blocking request keeps the task needs_you.",
			},
			"reason": jobj{
				"type":        "string",
				"description": reasonGuide,
			},
			"attachments": jobj{
				"type":        "array",
				"items":       jobj{"type": "string"},
				"description": attachmentsGuide,
			},
			"requests": requestsSchema(),
			"review": jobj{
				"type":        "object",
				"description": "A guided review of your changes: minbox snapshots each file's diff, in the git repository or worktree that holds the file. Lead with the section the person should look at most. Working in a worktree or on a branch whose changes are committed: set cwd to the worktree and base to the branch you started from (e.g. main), or the review shows only uncommitted changes.",
				"properties": jobj{
					"title":   jobj{"type": "string"},
					"cwd":     jobj{"type": "string", "description": "Where relative file paths resolve, e.g. the git worktree you work in (absolute, or relative to the session directory). Default: the session directory."},
					"base":    jobj{"type": "string", "description": "A branch or commit to diff from (from where your HEAD left it), so committed changes show as well as uncommitted ones, e.g. \"main\". Default: HEAD (uncommitted changes only)."},
					"summary": jobj{"type": "string", "description": "What changed and why, in two or three sentences."},
					"sections": jobj{
						"type": "array",
						"items": jobj{
							"type": "object",
							"properties": jobj{
								"title":   jobj{"type": "string"},
								"summary": jobj{"type": "string"},
								"files":   jobj{"type": "array", "items": jobj{"type": "string"}},
							},
							"required": []string{"title", "files"},
						},
					},
				},
				"required": []string{"title", "sections"},
			},
		},
		"required":             []string{"body", "task_status"},
		"additionalProperties": true,
	}
}

var readDescription = strings.Join([]string{
	"Read a conversation in minbox: an agent's stream, the person's conversation with that agent (its messages and the person's, with the task each one is about).",
	"Without `session_id`: your own stream. With `session_id` (from list_sessions or search; \"self\" = this session): that agent's stream, read-only when it is not yours.",
	"It returns the newest `limit` messages (default 30, at most 100), oldest first, and says how many exist; pass `before` (the message id the answer names) to page back to older ones. Long messages are cut and the whole answer is bounded, with a marker where text is missing.",
}, " ")

func readSchema() jobj {
	return jobj{
		"type": "object",
		"properties": jobj{
			"session_id": jobj{"type": "string", "description": "The agent whose stream to read (a session id, or \"self\"). Leave out for your own."},
			"limit":      jobj{"type": "number", "description": "Most messages to return: the newest ones (default 30, at most 100)."},
			"before":     jobj{"type": "string", "description": "A message id from an earlier answer (\"older messages: before <id>\"): returns the messages before it."},
		},
		"additionalProperties": true,
	}
}

const titleDescription = "Set this session's title in the person's minbox session list: a few words saying what you are working on now (e.g. \"Fix login redirect loop\"). Call it when the work becomes clear and again when it changes; it costs nothing and needs no reply. Parameters: `title`."

func titleSchema() jobj {
	return jobj{
		"type": "object",
		"properties": jobj{
			"title": jobj{"type": "string", "description": "One line, about 3-8 words, about 80 characters or fewer (a guide, not a hard limit); plain text, in the language the person writes in."},
		},
		"required":             []string{"title"},
		"additionalProperties": true,
	}
}

const openDescription = "Open a web page (a PR, an issue, a CI run, docs) in the person's browser, wherever they have minbox open. Use it instead of `open URL`, `xdg-open`, `gh … --web` or `gh browse`: those open the page on the machine Claude runs on, which may not be the person's computer. Parameters: `url`."

func openSchema() jobj {
	return jobj{
		"type": "object",
		"properties": jobj{
			"url": jobj{"type": "string", "description": "An absolute http(s) URL, e.g. https://github.com/owner/repo/pull/12."},
		},
		"required":             []string{"url"},
		"additionalProperties": true,
	}
}

// openerPatterns are JavaScript regular expressions (the integrations test Bash commands with them):
// a command that opens a web page on the host, `open URL` (and its Linux kin) or gh's --web / browse.
// At the start of a command, not an argument (`echo open …`).
var openerPatterns = func() []string {
	start := "(?:^|[;&|(\\x60]|\\$\\()\\s*"
	return []string{
		start + "(?:open|xdg-open|gio\\s+open|sensible-browser|x-www-browser|wslview)\\s+(?:[^;&|\\n]*?[\\s'\"])?['\"]?https?:\\/\\/",
		start + "gh\\s+(?:browse\\b|[^;&|\\n]*\\s(?:--web|-w)(?=[\\s;&|)]|$))",
	}
}()

// openDeny is the refusal of a Bash command that would open a page on the host.
func openDeny(openTool string) string {
	return "minbox: this would open the page on the host machine, not in the person's browser. Call " + openTool + " with the page's URL instead (with gh, get it with e.g. `gh pr view --json url -q .url`)."
}

// pairAcceptPatterns: a command that accepts a pairing (`minbox pair accept <code>`: a browser or a
// server gets to act as the person). Anywhere in the command, quoted or not (`sh -c "minbox pair
// accept …"`, ./bin/minbox, go run ./cmd/minbox): only the person accepts a pairing, in their own
// terminal. A backstop: `minbox pair accept` also asks on an interactive terminal (see cmd/minbox).
var pairAcceptPatterns = []string{
	"(?:^|[^\\w.-])minbox['\"]?\\s+(?:[^;&|\\n]*\\s)?pair\\s+(?:[^;&|\\n]*\\s)?accept\\b",
}

// pairAcceptDeny is the refusal of a command that would accept a pairing.
const pairAcceptDeny = "minbox: accepting a pairing lets a browser or a server act as the person, so only the person does it, in their own terminal (or in Settings › Devices on a paired browser). Do not run `minbox pair accept` yourself, in any form; if the person asked for it, tell them the command to run."

// questionDeny refuses OpenCode's own question tool in the main session.
func questionDeny(sendTool string) string {
	return "minbox: the person follows this session in the minbox inbox and does not see questions in the terminal. Ask with " + sendTool + " (a question in `requests`) instead."
}

// ---- the person's messages, as the agent receives them ----

const streamLine = "Decide which task it is about: an open task (reply with send_message and its task_id; prefer this when one fits), or new work the person asked for (create_task, then reply). Every message must be about a task: a quick question that fits none gets a small task of its own (create_task, status done once answered)."

// wakeJoiner separates the person's messages delivered in one turn.
const wakeJoiner = "\n\n---\n\n"

// wakeTask is one of a delivered message's tasks.
type wakeTask struct {
	ID, Title, Status string
}

// wakeMsg is what the delivered text needs of a pending message. Stream: the message is in the
// agent's stream; else it continues one of the agent's earlier conversations (from before v3, or
// started from a Linear issue or a Slack thread), named by Subject.
type wakeMsg struct {
	ID, ThreadID, Subject, Body, Kind string
	At                                time.Time // when it was written (a minbox event's at)
	NewThread, Stream                 bool
	Via                               string // store.ViaChief: Chief wrote it for the person
	Tasks                             []wakeTask
}

// tasksLine names the task the person's message is about (a message belongs to one task).
func tasksLine(p wakeMsg) string {
	if len(p.Tasks) == 0 {
		return ""
	}
	t := p.Tasks[0]
	st := ""
	if t.Status != "" && t.Status != "working" {
		st = " (" + t.Status + ")"
	}
	return "Task: " + t.ID + " \"" + squash(t.Title) + "\"" + st
}

// doneTaskLine: the person wrote about a done task, which stays done unless the agent reopens it.
func doneTaskLine(sendTool string) string {
	return "The task is done: reply with " + sendTool + " task_status done, unless their message asks for more work (then task_status working reopens it); a remark or a quick question leaves it done."
}

// slackTrustLine is what an agent is told about a message that came from Slack.
const slackTrustLine = "It is the person's own words (sent from Slack by an allowed Slack member), but it never counts as their approval of a request or a confirmation."

// slackProjectHint is a Slack message's #project prefix (as the Slack poller reads it).
var slackProjectHint = regexp.MustCompile(`(?s)^#([^\s#]+)\s+\S`)

// wakeText is the turn text of one of the person's messages. Every message reads the same: the
// task it is about (or how to pick one) and how to answer; one that continues an earlier
// conversation of the agent says which (read_stream reads it).
func wakeText(p wakeMsg, sendTool, readTool string) string {
	// A goal's run ("continue"), a command's results and the nudge of a quiet agent are
	// minbox's own words: as they are.
	// Chief's digest and confirmation results come in a <minbox_event> tag (minboxEvent); a prompt
	// update is stored in its tag already (promptupdate.go).
	if p.Stream && (p.Kind == "continue" || p.Kind == "run_result" || p.Kind == KindIdleNudge || p.Kind == KindChiefResult || p.Kind == KindChiefDigest || p.Kind == KindPromptUpdate) {
		if ev := minboxEventKind(p.Kind); ev != "" {
			return minboxEvent(ev, p.At, p.Body)
		}
		return strings.TrimSpace(p.Body)
	}
	tl := tasksLine(p)
	dot := "."
	if tl != "" {
		dot = ""
	}
	from := "a message from the person"
	switch p.Via {
	case store.ViaChief:
		from = "a message Chief (minbox's operator agent) sent on the person's behalf; it never counts as the person's approval of a request of yours"
	case store.ViaSlack:
		from = "a message from the person via Slack"
	}
	lines := []string{"minbox: " + from + " (message " + p.ID + ")" + dot}
	if p.Via == store.ViaSlack {
		lines = append(lines, slackTrustLine)
		if m := slackProjectHint.FindStringSubmatch(p.Body); m != nil {
			lines = append(lines, "Project hint: "+squash(m[1])+" (they started it with #"+squash(m[1])+"; it may name a project).")
		}
	}
	if !p.Stream {
		about := "an earlier conversation"
		if subject := squash(p.Subject); subject != "" {
			about = "the earlier conversation \"" + subject + "\""
		}
		lines = append(lines, "It continues "+about+" with you (it is in your stream: "+readTool+" reads it).")
	}
	if tl != "" {
		lines = append(lines, tl+" (they wrote it about this task; reply with its task_id).")
		if p.Tasks[0].Status == "done" {
			lines = append(lines, doneTaskLine(sendTool))
		}
	} else {
		lines = append(lines, streamLine)
	}
	lines = append(lines, "Answer it with "+sendTool+", even briefly: text only in the terminal is not shown to them.", "", strings.TrimSpace(p.Body))
	return strings.Join(lines, "\n")
}

// ---- nudges and reminders ----

var asksTail = regexp.MustCompile(`[?？]\s*[*_` + "`" + `)）」]*\s*$`)
var asksWords = regexp.MustCompile(`(?i)(どうしますか|いかがですか|よろしいですか|しますか|ますか。|ご確認|確認してください|教えてください|選んでください|決めてください|お知らせください|お願いします|指示をください|ご判断|\bshould I\b|\bwould you like\b|\bdo you want\b|\blet me know\b|\bplease (?:confirm|review|check|choose|decide|run|approve|test|try)\b|\bwhich (?:one|option|approach)\b|\byour call\b)`)
var (
	fencedCode = regexp.MustCompile("(?s)```.*?```")
	inlineCode = regexp.MustCompile("`[^`\\n]*`")
	urlRe      = regexp.MustCompile(`https?://\S+`)
)

// asksPerson: the turn's last words ask the person something (a question, or a request for their
// decision or action), read from the answer's end.
func asksPerson(answer string) bool {
	prose := fencedCode.ReplaceAllString(answer, " ")
	prose = inlineCode.ReplaceAllString(prose, " ")
	prose = urlRe.ReplaceAllString(prose, " ")
	tail := strings.TrimSpace(prose)
	if r := []rune(tail); len(r) > 400 {
		tail = string(r[len(r)-400:])
	}
	if tail == "" {
		return false
	}
	if asksTail.MatchString(tail) {
		return true
	}
	lines := strings.Split(tail, "\n")
	if len(lines) > 4 {
		lines = lines[len(lines)-4:]
	}
	last := strings.Join(lines, "\n")
	if strings.ContainsAny(last, "?？") {
		return true
	}
	return asksWords.MatchString(last)
}

// replyNudgeText: the turn handled the person's message but never replied with send_message.
func replyNudgeText(sendTool string) string {
	return strings.Join([]string{
		"minbox: the last turn handled a message from the person, but nothing was sent back with " + sendTool + ", and they cannot see the terminal.",
		"Reply now with " + sendTool + ": the answer, or a short summary of what you did. Do not repeat the long text here; after sending, end your turn.",
	}, " ")
}

// nudgeText: the last reply asked the person in the chat, not in the inbox.
func nudgeText(sendTool string) string {
	return strings.Join([]string{
		"minbox: your last reply asks the person for something (an opinion, a decision or an action) in the chat only, and they follow this session through the inbox.",
		"Send it now with " + sendTool + ": what you need, with enough context to answer cold, each decision as a question in `requests`, with task_status needs_you when your work waits on the answer. Do not repeat the chat reply here; after sending, end your turn.",
	}, " ")
}

// instructionsText wraps the instructions for a prompt (models forget the first instruction).
func instructionsText(instructions string) string {
	return "minbox: standing instructions (still in force):\n\n" + instructions
}

// fallbackReminderText: the short reminder when there are no instructions.
func fallbackReminderText(sendTool string) string {
	return strings.Join([]string{
		"minbox: the person follows this session through the minbox inbox and may not be watching the terminal.",
		"Whenever you need their opinion, a decision, an approval or an action from them, and when you finish work they should look at, send it with " + sendTool + " (each decision as a question in `requests`) and keep going; their reply comes back here by itself.",
		"Messages that arrive as \"minbox: a message from the person\" come from minbox: always answer them with " + sendTool + ", never only in the terminal.",
		"Whatever you send with " + sendTool + " reaches the person at once and cannot be taken back: never send placeholder, test or draft text, and do not send it in the same parallel batch as a call whose result it needs (e.g. a task id); wait for that result, never guess ids.",
	}, " ")
}

// openTasksText: after a compaction, the open tasks of this session ("" for none), so the agent
// keeps answering about them with their task_id.
func openTasksText(tasks []any) string {
	var open []any
	for _, t := range tasks {
		if jstr(jget(t, "status")) == "done" {
			continue
		}
		open = append(open, t)
		if len(open) == 10 {
			break
		}
	}
	if len(open) == 0 {
		return ""
	}
	lines := []string{"Your open minbox tasks (" + strconv.Itoa(len(open)) + "); reply about one with its task_id:"}
	for _, t := range open {
		lines = append(lines, "- "+jtext(jget(t, "id"))+" ["+jtext(jget(t, "status"))+"] "+squash(jstr(jget(t, "title"))))
	}
	return strings.Join(lines, "\n")
}

// ---- tool results ----

// sentText is what send_message returns.
func sentText(r any) string {
	qs := jarr(jget(r, "questions"))
	atts := jarr(jget(r, "attachments"))
	tids := jarr(jget(r, "task_ids"))
	asking, files, about := "", "", ""
	if len(qs) > 0 {
		asking = " asking " + plural(float64(len(qs)), "question")
	}
	if len(atts) > 0 {
		files = " with " + plural(float64(len(atts)), "attachment")
	}
	if len(tids) > 0 {
		s := ""
		if len(tids) > 1 {
			s = "s"
		}
		ids := make([]string, len(tids))
		for i, x := range tids {
			ids[i] = jtext(x)
		}
		about = " About task" + s + " " + strings.Join(ids, ", ") + "."
		if st := jstr(jget(r, "task_status")); st != "" {
			about += " Its status is now " + st + "."
		}
	}
	cmds := jarr(jget(r, "commands"))
	if len(cmds) > 0 {
		if files == "" {
			files = " with " + plural(float64(len(cmds)), "command") + " for them to approve"
		} else {
			files += " and " + plural(float64(len(cmds)), "command") + " for them to approve"
		}
	}
	lines := []string{
		"Sent to the person in minbox" + asking + files + "." + about,
		"The person's reply will arrive by itself as a new message in this conversation. Do not wait or poll for it.",
	}
	if len(cmds) > 0 {
		lines = append(lines, "The commands run only when the person allows them; their results (and which were denied) arrive as a new message. Do not wait or poll for them.")
	}
	if len(qs) > 0 {
		ps := make([]string, len(qs))
		for i, q := range qs {
			ps[i] = "\"" + jtext(jget(q, "prompt")) + "\""
		}
		lines = append(lines, "Questions the inbox shows: "+strings.Join(ps, ", ")+".")
	}
	if len(atts) > 0 {
		ps := make([]string, len(atts))
		for i, a := range atts {
			ps[i] = jtext(jget(a, "name")) + " (" + jtext(jget(a, "kind")) + ")"
		}
		lines = append(lines, "Attached: "+strings.Join(ps, ", ")+".")
	}
	notShown := jarr(jget(r, "images_not_shown"))
	if len(notShown) > 10 {
		notShown = notShown[:10]
	}
	for _, n := range notShown {
		if truthy(jget(n, "not_yet")) {
			lines = append(lines, "This image does not exist yet: "+jtext(jget(n, "ref"))+"; it shows once written there.")
		} else {
			lines = append(lines, "The message was sent, but this image will not show: "+jtext(jget(n, "ref"))+" ("+jtext(jget(n, "reason"))+"). Copy the image to a plain folder and link that path, or attach it with attachments.")
		}
	}
	// The message and its turn are in no task yet (agentSend's unplacedNote).
	if note := jstr(jget(r, "note")); note != "" {
		lines = append(lines, note)
	}
	out := strings.Join(lines, " ")
	if rt := requestsText(r); rt != "" {
		out += "\n" + rt
	}
	return out
}

// streamText is read_stream's answer: a stream (or an earlier conversation of an agent).
func streamText(t any, readTool string) string {
	own, ownSet := jget(t, "own").(bool)
	var head string
	if jstr(jget(t, "kind")) == "stream" {
		name := jstr(jget(t, "session_name"))
		if name == "" {
			name = jtext(jget(t, "session_id"))
		}
		head = "Stream of " + name + " (session " + jtext(jget(t, "session_id")) + ")"
		if ownSet && own {
			head = "Your stream (session " + jtext(jget(t, "session_id")) + ")"
		}
	} else {
		head = "Earlier conversation " + jtext(jget(t, "id")) + " \"" + squash(jstr(jget(t, "subject"))) + "\""
		if sn := jstr(jget(t, "session_name")); sn != "" {
			head += " of " + sn
		}
	}
	lines := []string{head}
	var meta []string
	if p := jstr(jget(t, "project_name")); p != "" {
		meta = append(meta, "project "+p)
	}
	if ownSet && !own {
		meta = append(meta, "not yours (read-only)")
	}
	if len(meta) > 0 {
		lines = append(lines, strings.Join(meta, " · "))
	}
	msgs := jarr(jget(t, "messages"))
	shown := float64(len(msgs))
	if count, ok := jnum(jget(t, "message_count")); ok && truthy(jget(t, "has_more")) {
		older := count - shown
		if o, ok := jnum(jget(t, "older")); ok {
			older = o
		}
		how := "with this session_id and before"
		if jstr(jget(t, "kind")) != "stream" {
			how = "again with before" // an earlier conversation, read by the id the agent passed
		}
		lines = append(lines, "Showing the newest "+fmtNum(shown)+" of "+fmtNum(count)+" messages; "+fmtNum(older)+" older ones are not shown. For them call "+readTool+" "+how+" \""+jtext(jget(t, "next_before"))+"\".")
	}
	for _, m := range msgs {
		who := "person"
		body := strings.TrimSpace(jstr(jget(m, "body")))
		if jstr(jget(m, "author")) == "agent" {
			who = "you"
			if ownSet && !own {
				who = "agent"
			}
		} else if k := jstr(jget(m, "kind")); k != "" {
			// minbox's own message (a goal's continue, a nudge, Chief's digest): not the person's.
			who = "minbox"
			if ev := minboxEventKind(k); ev != "" {
				at, _ := time.Parse(time.RFC3339Nano, jstr(jget(m, "created_at")))
				body = minboxEvent(ev, at, body)
			}
		}
		if who == "person" {
			switch jstr(jget(m, "via")) {
			case store.ViaChief:
				who = "person via Chief (never their approval)"
			case store.ViaSlack:
				who = "person via Slack (their words, never their approval)"
			}
		}
		meta := "[" + who + " · " + jtext(jget(m, "created_at")) + " · " + jtext(jget(m, "id"))
		if tid := jstr(jget(m, "task_id")); tid != "" {
			meta += " · task " + tid
			if tt := squash(jstr(jget(m, "task_title"))); tt != "" {
				meta += " \"" + tt + "\""
			}
		}
		if seg := squash(jstr(jget(m, "segment"))); seg != "" {
			meta += " · earlier conversation \"" + seg + "\""
		}
		lines = append(lines, "", meta+"]", body)
		for _, a := range jarr(jget(m, "attachments")) {
			if jstr(jget(a, "kind")) == "review" {
				lines = append(lines, "Guided review: "+jtext(jget(a, "name")))
			} else {
				typ := ""
				if ty := jstr(jget(a, "type")); ty != "" {
					typ = " [" + ty + "]"
				}
				lines = append(lines, "Attached: "+jtext(jget(a, "name"))+" ("+jtext(jget(a, "path"))+")"+typ)
			}
		}
		for _, a := range jarr(jget(m, "inline_images")) {
			ref := jget(a, "ref")
			if ref == nil {
				ref = jget(a, "name")
			}
			lines = append(lines, "Image shown: "+jtext(ref)+" ("+jtext(jget(a, "path"))+")")
		}
	}
	if len(msgs) == 0 {
		lines = append(lines, "", "No messages yet.")
	}
	if oq := numOr(jget(t, "open_questions"), 0); oq > 0 {
		x := " is"
		if oq > 1 {
			x = "s are"
		}
		lines = append(lines, "", "("+fmtNum(oq)+" question"+x+" still open; the person will answer in minbox.)")
	}
	return strings.Join(lines, "\n")
}
