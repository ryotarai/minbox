# AGENTS.md

## ui-sdk in the web UI

`web/` uses ui-sdk (`@ui-sdk/react`, `@ui-sdk/core`, pinned to an exact beta). Before using it:

- Follow the ui-sdk skill if it is installed (`.claude/skills/ui-sdk/SKILL.md`).
- Read `web/node_modules/@ui-sdk/react/docs/llms.txt`, then only the pages the task needs.
- To build a new component, also search `web/node_modules/@ui-sdk/react/docs/core.md` by heading
  (it is large; do not read it whole), and read `rendering.md` next to it.

In this repo:

- `web/src/index.css` imports `@ui-sdk/core/web.css` into Tailwind's `components` layer and undoes
  its bare-element rules (`a`, `code`, `kbd`, `hr`, focus ring, `touch-action`) for elements without
  `data-slot`, so the existing UI keeps its look. Keep that block when changing the imports.
- Tests are Playwright e2e in `web/e2e/`. Adding a test runner or any npm package (the skill suggests
  vitest and Testing Library) follows the 72-hour rule in `CLAUDE.md`.
