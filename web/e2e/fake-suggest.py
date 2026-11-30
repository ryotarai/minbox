#!/usr/bin/env python3
"""A stand-in for `claude -p --output-format json --json-schema ...` (reply questions and other helpers).

Reads the prompt on stdin and prints a claude-like result envelope. The reply questions are fixed; the
first carries the number of PERSON messages in the prompt, so tests can tell what it held.
"""
import json
import os
import sys
import time

prompt = sys.stdin.read()

if prompt.startswith("Choose the workflow state"):
    # Step two of the Create-Linear-issue draft: the team's state and labels.
    print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "{}", "structured_output": {"state_id": "st-3", "label_ids": ["lab-1"]}}))
    sys.exit(0)

if prompt.startswith("Judge which of the Slack threads"):
    # The Slack screen's judgement: one entry per <slack_thread id=...> block, decided by what it says.
    import re
    fail = os.environ.get("FAKE_JUDGE_FAIL")
    if fail and os.path.exists(fail):
        print("judge failed on purpose", file=sys.stderr)
        sys.exit(1)
    out = []
    for m in re.finditer(r'<slack_thread id="([^"]+)"[^>]*>\n(.*?)</slack_thread>', prompt, re.S):
        tid, body = m.group(1), m.group(2)
        if "review" in body:
            out.append({"id": tid, "needs_reply": "yes", "reason": "Alice asks you to review PR 12 before noon", "urgency": "high", "summary": "Review request on the auth flow", "suggested_next_step": "Review the PR and answer Alice"})
        elif "quick call" in body:
            out.append({"id": tid, "needs_reply": "maybe", "reason": "Alice asks if you are free for a call", "urgency": "normal", "summary": "Call request"})
        else:
            out.append({"id": tid, "needs_reply": "no", "reason": "Only thanks", "urgency": "low", "summary": "Nothing to do"})
    print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "{}", "structured_output": {"judgements": out}}))
    sys.exit(0)

if prompt.startswith("Choose which project the Linear issue") or prompt.startswith("Choose which project the Slack thread"):
    # The project pick of a thread started from an issue: the project named in FAKE_PICK_NAME, else the first.
    want = os.environ.get("FAKE_PICK_NAME", "")
    ids = []
    for line in prompt.splitlines():
        if line.startswith("- id: "):
            pid = line[len("- id: "):].split(" |", 1)[0]
            ids.append((pid, line))
    chosen = next((pid for pid, line in ids if want and ("name: " + want) in line), ids[0][0] if ids else None)
    print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "{}", "structured_output": {"project_id": chosen}}))
    sys.exit(0)

if prompt.startswith("Choose which running coding agent"):
    # The New message dialog's routing (route.go): the agent named after "helper says " in the message,
    # spelt with dots ("a.p.i"), else the one agent whose line (name, project, what, summary, title, open
    # tasks) shares the most words of 4+ letters with the message, else (the prompt asks for one always)
    # the first listed, with a low confidence. FAKE_ROUTE_DELAY (a
    # file holding seconds) slows the answer down; FAKE_ROUTE_FAIL (a file) makes it fail.
    import re
    delay = os.environ.get("FAKE_ROUTE_DELAY")
    if delay and os.path.exists(delay):
        time.sleep(float(open(delay).read().strip() or "0"))
    fail = os.environ.get("FAKE_ROUTE_FAIL")
    if fail and os.path.exists(fail):
        print("route failed on purpose", file=sys.stderr)
        sys.exit(1)
    msg = prompt.split("\n<message>\n", 1)[-1].split("</message>", 1)[0]
    agents = []
    for line in prompt.split("\n<agents>\n", 1)[-1].split("</agents>", 1)[0].splitlines():
        if line.startswith("- id: "):
            agents.append((line[len("- id: "):].split(" |", 1)[0], line))
    chosen, reason = None, "no agent clearly fits"
    m = re.search(r"helper says (\S+)", msg)
    if m:
        want = m.group(1).replace(".", "")
        for aid, line in agents:
            if (" | name: " + want + " |") in line + " |":
                chosen, reason = aid, "the helper model's pick"
    else:
        stop = {"what", "should", "have", "with", "this", "that", "please", "again", "about", "there", "would", "could"}
        words = {w for w in re.findall(r"[a-z]{4,}", msg.lower()) if w not in stop}
        scored = []
        for aid, line in agents:
            text = line.split(" | ", 1)[-1].lower()
            hits = sorted(w for w in words if re.search(r"\b" + w, text))
            scored.append((len(hits), aid, hits))
        scored.sort(key=lambda x: -x[0])
        if scored and scored[0][0] > 0 and (len(scored) == 1 or scored[0][0] > scored[1][0]):
            chosen, reason = scored[0][1], "its work is about " + ", ".join(scored[0][2][:3])
    conf = 0.9 if chosen else 0.2
    if not chosen and agents:
        chosen, reason = agents[0][0], "nothing matches, so the most recent one"
    out = {"agent": chosen, "confidence": conf, "reason": reason}
    print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "{}", "structured_output": out}))
    sys.exit(0)

if prompt.startswith("Describe the coding agent"):
    # An agent's profile (agentprofile.go): "what" from its name, "summary" from its newest task.
    name = next((l[len("Agent: "):] for l in prompt.splitlines() if l.startswith("Agent: ")), "agent")
    task = next((l.strip()[2:].split(" (", 1)[0] for l in prompt.splitlines() if l.startswith("  - ")), "")
    out = {"summary": ("Working on " + task) if task else "Idle", "what": "The " + name + " agent's area"}
    print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "{}", "structured_output": out}))
    sys.exit(0)

if prompt.startswith("Choose which coding agent"):
    # The agent pick (new work in a project, no agent chosen): the first listed agent (the most
    # recently active), or a new agent when the work says "new agent please".
    ids = [line[len("- id: "):].split(" |", 1)[0] for line in prompt.splitlines() if line.startswith("- id: ")]
    work = prompt.split("<work>", 1)[-1]
    chosen = "new" if "new agent please" in work or not ids else ids[0]
    print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "{}", "structured_output": {"agent": chosen}}))
    sys.exit(0)

if prompt.startswith("Draft a Linear issue"):
    # The Create-Linear-issue dialog's guess. FAKE_LINEAR_DRAFT_HOLD: while that file exists the
    # answer is held back (tests use it to type while the draft is still "coming").
    hold = os.environ.get("FAKE_LINEAR_DRAFT_HOLD")
    for _ in range(400):
        if not (hold and os.path.exists(hold)):
            break
        time.sleep(0.05)
    subject = ""
    if "<issue_request>" in prompt:
        # The plain-language draft (My issues > New issue): the title echoes the first line of the request.
        req = prompt.split("<issue_request>\n", 1)[1].split("\n</issue_request>", 1)[0].strip()
        subject = req.splitlines()[0] if req else ""
    for line in prompt.splitlines():
        if line.startswith("Subject: "):
            subject = line[len("Subject: "):]
    draft = {
        "team_id": "team-1",
        "title": "Drafted: " + subject,
        "description": ("## Background\nDrafted from the request.\n" if "<issue_request>" in prompt else "## Summary\nDrafted from the thread.\n"),
        "priority": 2,
        "label_ids": ["lab-1"],
        "project_id": "proj-1",
        "assignee_id": "u1",
        "state_id": "st-3",
    }
    if "team_id must be exactly " in prompt:
        # One step: the person chose the team first, the prompt holds its states and labels.
        draft["team_id"] = prompt.split("team_id must be exactly ", 1)[1].split(" ", 1)[0]
        if draft["team_id"] == "team-2":
            draft["state_id"], draft["label_ids"] = "st-d2", ["lab-d1"]
    else:
        # Two steps: no states or labels in this answer (step two chooses them).
        draft.pop("state_id")
        draft.pop("label_ids")
    # The person's extra prompt (Settings): echo what the instruction section held, so tests see it arrive.
    hdr = "Additional instructions from the person"
    if hdr in prompt:
        sect = prompt.split(hdr, 1)[1].split("<<<\n", 1)[1].split("\n>>>", 1)[0]
        draft["description"] += "Extra prompt seen: " + sect.strip() + "\n"
    print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "{}", "structured_output": draft}))
    sys.exit(0)
n = prompt.count("[PERSON]")
# FAKE_SUGGEST_AGENTS: while that file exists, the multi question carries the number of AGENT
# messages, so each new agent message brings a new question (tests of the refresh).
check = "What should it check?"
fa = os.environ.get("FAKE_SUGGEST_AGENTS")
if fa and os.path.exists(fa):
    check = "What should it check? (%d)" % prompt.count("[AGENT]")
out = {
    "type": "result",
    "subtype": "success",
    "is_error": False,
    "result": "{}",
    "structured_output": {
        "questions": [
            {"question": "How should it continue? (%d)" % n, "kind": "single", "options": [
                {"label": "Go ahead", "description": "Continue with the plan"},
                {"label": "Wait for me"},
            ]},
            {"question": check, "kind": "multi", "options": [
                {"label": "Tests"}, {"label": "Docs"}, {"label": "Lint"},
            ]},
            {"question": "Anything else to tell it?", "kind": "single", "options": []},
        ]
    },
}
# Screenshots (SCREENSHOTS=1) may fix the questions with a JSON file: a list of questions, or the
# whole structured output ({"questions": [...]}).
f = os.environ.get("FAKE_SUGGEST_FILE")
if f and os.path.exists(f):
    v = json.load(open(f))
    out["structured_output"] = {"questions": v} if isinstance(v, list) else v
print(json.dumps(out))
