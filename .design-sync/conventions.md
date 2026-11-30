## Building with minbox

minbox is a dark-first inbox for coding agents (tasks, agents, their messages and requests). Its UI is React + Tailwind 4 with `--mb-*` design tokens.

### Setup: wrap in `PreviewAppProvider`

The v3 parts (`TaskChip`, `TaskBadge`, `MessageView`, `QuestionBlock`, `ActionBlock`, `AnswerBar`, `BackButton`, `ProjectChips`, `TaskPicker`, `Bar`, `Steps`, …) read the app context and throw `useApp outside AppProvider` without it. Wrap the whole design in `Minbox.PreviewAppProvider`. It supplies fixed fake data and fetches nothing. It also paints the themed surface (`--mb-bg` background, `--mb-fg` text, the app font) and creates the hidden `#root` node that `Popover` and `Modal` read. Without that node, opening either one throws.

```jsx
const { PreviewAppProvider, MessageView, Button, mockMessages, mockTasks } = window.Minbox;
<PreviewAppProvider theme="dark" padded>
  <MessageView m={mockMessages[0]} tasks={mockTasks} flat={{ group: false, chip: true, thumbs: 0, done: false }}
    onOpenAttachment={() => {}} onChanged={() => {}} />
  <div className="flex justify-end gap-2 border-t border-line pt-3">
    <Button variant="ghost">Cancel</Button>
    <Button variant="primary">Send answer</Button>
  </div>
</PreviewAppProvider>
```

Provider props:
- `theme`: `"dark"` (the default) or `"light"`.
- `phone`: the phone layout.
- `route`: the current view.
- `sessions` and `projects`: override the agents and projects.

Fake data to build with: `mockSessions` (agents `api-server`, `web-ui`, `docs-site`), `mockProjects`, `mockTasks` (ids `t-retry` working, `t-login` needs you, `t-ci` blocked, `t-docs` done, `t-goal` a goal), `mockTaskRef(id)` and `mockMessages` (a report, a reply, a message with an open question). Copy and change them for your own content.

Light theme for a subtree: `data-theme="light"` on a wrapper with `bg-bg text-fg`.

### Styling: Tailwind token classes, and only those that exist

`components/bundle.css` is a *compiled* Tailwind build. Only classes the app itself uses exist there. Arbitrary values such as `w-[437px]` or `grid-cols-[...]` usually do **not** exist. Use `style={{ width: 437 }}` for one-off sizes, and check a class in `components/bundle.css` before relying on it.

| Family | Classes (each maps to `var(--mb-*)`) |
|---|---|
| Surfaces | `bg-bg` (page), `bg-surface` (panels), `bg-raised` (hover), `bg-overlay` (menus, dialogs), `bg-sunken` (inputs), `bg-sel` (selected), `bg-chip` |
| Text | `text-fg`, `text-fg2`, `text-muted`, `text-subtle`, `text-faint` |
| Status | `text-wait` / `bg-wait` (needs you, amber), `text-work` (working, blue), `text-ok` (done, green), `text-danger`, `bg-dangerstrong` |
| Accent | `bg-accent text-onaccent` (the one primary action, amber) |
| Lines | `border-line`, `border-line2`, `border-linestrong` |
| Shape | `rounded-md` (8px), `rounded-lg` (12px), `shadow-pop` |

Type is small and dense: body 13px (`text-[13px]`), meta 11-12px (`text-[11px]`, `text-[12px]`), titles 14-16px with `font-semibold`. Monospace uses the `mono` class. Raw tokens for inline styles are `var(--mb-bg)`, `var(--mb-fg)`, `var(--mb-accent)`, `var(--mb-line)` and the rest in `tokens.css`.

### Components to reach for

- Actions: `Button` (`variant` primary | outline | ghost | quiet | danger; `size` sm | md | lg), `IconButton` (needs `aria-label`), `Segmented`, `Switch`.
- Menus: `Popover` (anchored to an element; `align`, `side`) with `MenuItem` (`hint`, `active`, `danger`, `disabled`), `MenuSep` and `MenuLabel` inside. `Modal` (`label`, `top`, `bottom`) brings no padding: pad its content yourself.
- Status: `ThreadStatusBadge`, `StatusDot`, `Bar` (progress), `Steps`, `WorkingLine`.
- Labels: `Kbd`, `SectionLabel`, `AgentTag`, `HostTag`, `EndedTag`.
- Icons: `Minbox.Icon*` (also `Minbox.Icons.Icon*`), e.g. `IconCheck`, `IconSearch`, `IconPlus`, `IconMoreV`, `IconClose`, `IconSend`, `IconInbox`, `IconWarning`, `IconAgentKind` (`kind` claude | opencode | pi). Sizes are 16px by default, 14 in dense rows and 20 on phone bars; colour is `currentColor`.

### Where the truth lives

Read `components/<Name>/README.md` for each component's usage and `components/index.d.ts` for every `<Name>Props`. `components/bundle.css` is the full stylesheet; `tokens.css` and `tokens.json` hold the `--mb-*` tokens for both themes.

### Known limits

- Mermaid and Graphviz blocks in message text show an error state: those renderers are not in this bundle.
- Navigation, toasts and sending do nothing inside `PreviewAppProvider`.
