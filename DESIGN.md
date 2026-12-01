---
name: minbox
description: One screen for your coding agents, their terminals and the work they do; answer them from the desk or the phone.
colors:
  # Dark theme (the default: :root in web/src/index.css). Light values follow as *-light.
  bg: "#0b0b0d"
  surface: "#111114"
  raised: "#18181c"
  overlay: "#1c1c21"
  dock: "#1b1b20"
  card: "#16161a"
  sunken: "#0e0e11"
  sel: "#26262c"
  rowsel: "#1f1f25"
  rowhover: "rgba(255, 255, 255, .045)"
  rowcur: "rgba(255, 255, 255, .11)"
  chip: "#1f1f24"
  key: "#2c2c33"
  line: "#222227"
  line2: "#2c2c32"
  linestrong: "#36363d"
  fg: "#ededf0"
  fg2: "#c4c4cc"
  body: "#dcdce0"
  muted: "#b0b0ba"
  subtle: "#9e9ea8"
  faint: "#94949e"
  accent: "#f2b14a"
  onaccent: "#1a1204"
  wait: "#f2b14a"
  waitfg: "#ffe2ad"
  work: "#82aefc"
  onwork: "#0b0b0d"
  ok: "#6fd6a0"
  danger: "#ff9a80"
  dangerfg: "#ffd3c7"
  dangerstrong: "#e5664a"
  purple: "#b79cff"
  bubble: "#17202f"
  avatar-claude: "#c8693f"
  avatar-me: "#3b6fd8"
  go: "#2a8a66"
  new-line: "#e5664a"
  bg-light: "#f3f3f5"
  surface-light: "#ffffff"
  raised-light: "#f1f1f4"
  overlay-light: "#ffffff"
  dock-light: "#ededf1"
  card-light: "#fbfbfc"
  sunken-light: "#f5f5f7"
  sel-light: "#e6e6eb"
  rowsel-light: "#ececf1"
  rowhover-light: "rgba(0, 0, 0, .035)"
  rowcur-light: "rgba(0, 0, 0, .085)"
  chip-light: "#ececf0"
  key-light: "#e4e4e9"
  line-light: "#e4e4e9"
  line2-light: "#dadae0"
  linestrong-light: "#c6c6ce"
  fg-light: "#17171a"
  fg2-light: "#3a3a42"
  body-light: "#26262b"
  muted-light: "#4b4b55"
  subtle-light: "#565661"
  faint-light: "#60606b"
  wait-light: "#a35f00"
  waitfg-light: "#7a4600"
  work-light: "#2563d6"
  onwork-light: "#ffffff"
  ok-light: "#16824e"
  danger-light: "#c2410c"
  dangerfg-light: "#8a2a07"
  dangerstrong-light: "#c13a1e"
  purple-light: "#7c4dde"
  bubble-light: "#eef3fd"
  go-light: "#1f7a5a"
  new-line-light: "#c13a1e"
typography:
  display:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
    fontSize: "19px"
    fontWeight: 650
    lineHeight: 1.3
  headline:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.45
  title:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
    fontSize: "14.5px"
    fontWeight: 800
    lineHeight: 1.45
  body-reading:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
    fontSize: "14.5px"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  body-small:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.45
  label-small:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
    fontSize: "11.5px"
    fontWeight: 400
    lineHeight: 1.4
  overline:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "0.08em"
  micro:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif"
    fontSize: "10.5px"
    fontWeight: 700
    lineHeight: 16px
    letterSpacing: "0.05em"
  mono:
    fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.45
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  sheet: "14px"
  pill: "999px"
spacing:
  hair: "2px"
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "14px"
  gutter: "18px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.onaccent}"
    rounded: "{rounded.sm}"
    padding: "3px 10px"
    typography: "{typography.label}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg2}"
    rounded: "{rounded.sm}"
    padding: "3px 10px"
    typography: "{typography.label}"
  button-secondary-hover:
    backgroundColor: "{colors.rowsel}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.subtle}"
    rounded: "{rounded.sm}"
    height: "26px"
    padding: "0 6px"
  button-ghost-hover:
    backgroundColor: "{colors.rowsel}"
    textColor: "{colors.fg}"
  button-danger:
    backgroundColor: "{colors.dangerstrong}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 14px"
  button-choice:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.sm}"
    height: "30px"
    padding: "5px 12px"
  button-choice-selected:
    textColor: "{colors.work}"
  button-go:
    backgroundColor: "{colors.go}"
    textColor: "#ffffff"
    rounded: "{rounded.sm}"
    height: "30px"
    padding: "5px 12px"
  badge-count:
    backgroundColor: "{colors.chip}"
    textColor: "{colors.muted}"
    rounded: "9px"
    padding: "0 6px"
    height: "17px"
  badge-needs-you:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.onaccent}"
    rounded: "9px"
    padding: "0 6px"
    height: "17px"
  badge-unread:
    backgroundColor: "{colors.work}"
    textColor: "{colors.onwork}"
    rounded: "9px"
    padding: "0 6px"
    height: "17px"
  chip:
    backgroundColor: "{colors.chip}"
    textColor: "{colors.fg2}"
    rounded: "{rounded.sm}"
    padding: "1px 8px"
    typography: "{typography.label}"
  task-chip:
    backgroundColor: "{colors.chip}"
    textColor: "{colors.fg2}"
    rounded: "5px"
    padding: "0 7px 0 6px"
    height: "20px"
  kbd:
    backgroundColor: "{colors.key}"
    textColor: "{colors.fg2}"
    rounded: "{rounded.xs}"
    padding: "0 4px"
    height: "16px"
  input-composer:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.lg}"
    padding: "8px 12px"
  input-field:
    backgroundColor: "{colors.sunken}"
    textColor: "{colors.fg}"
    rounded: "7px"
    padding: "6px 9px"
  row-sidebar-task:
    backgroundColor: "transparent"
    textColor: "{colors.fg}"
    rounded: "{rounded.md}"
    padding: "6px 8px"
    height: "26px"
    typography: "{typography.body-small}"
  row-sidebar-task-hover:
    backgroundColor: "{colors.rowhover}"
  row-sidebar-task-selected:
    backgroundColor: "{colors.rowcur}"
    textColor: "{colors.fg}"
  row-state-word-needs:
    textColor: "{colors.waitfg}"
  row-phone-home:
    backgroundColor: "transparent"
    textColor: "{colors.fg}"
    rounded: "{rounded.md}"
    padding: "10px 8px"
    height: "44px"
  catchup-pane:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.body}"
    padding: "8px 16px 14px"
    width: "360px"
  answer-dock:
    backgroundColor: "{colors.dock}"
    textColor: "{colors.fg2}"
    rounded: "{rounded.sheet} {rounded.sheet} 0 0"
    padding: "0 12px 8px"
  answer-dock-pill:
    textColor: "{colors.fg}"
    rounded: "15px"
    height: "30px"
    padding: "0 12px"
  menu:
    backgroundColor: "{colors.overlay}"
    textColor: "{colors.fg2}"
    rounded: "{rounded.md}"
    padding: "4px"
  dialog:
    backgroundColor: "{colors.overlay}"
    textColor: "{colors.body}"
    rounded: "{rounded.xl}"
    padding: "14px 16px"
    width: "560px"
  block-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.body}"
    rounded: "{rounded.md}"
    padding: "10px 12px"
    width: "560px"
  request-tray:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg2}"
    rounded: "{rounded.lg}"
  bottom-bar:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg2}"
    height: "30px"
    padding: "0 8px"
  actions-dock:
    backgroundColor: "{colors.dock}"
    textColor: "{colors.fg}"
    rounded: "14px 14px 0 0"
    padding: "0 14px 10px"
---

# Design System: minbox

<!-- Generated by /impeccable document (scan mode) on 2026-12-01 from web/src at main e786487 (v3 UI);
     updated (merge) the same day for main 3e826ae: borderless rows, the rowhover / rowcur fills, side tabs
     removed, the sidebar's nesting indent, the drag-resizable Catch up / Actions pane, the phone's Now and
     the answer dock; then on 2026-12-01 (owner decision): no phone-only screens, the phone's home is the
     sidebar at full width with the Actions dock at its bottom, a tablet's sidebar is a drawer; on 2026-12-02 (owner decision): the old per-agent Tasks pane is retired (the desktop sidebar on a tablet too) and there is no ‹ back button (the sidebar or its ☰ drawer is the navigation). The descriptive language (North Star, color names, named rules) was inferred from
     PRODUCT.md and the shipped code; only the rules marked "Owner decision" are confirmed by the owner.
     Values are the shipped ones. -->

## Overview

**Creative North Star: "The Quiet Dispatch Desk"**

minbox is the desk a developer keeps beside their terminals at night: several agents working at once, and one person who should only look up when they are needed. The interface is dark by default, dense and low-contrast in its chrome, with almost everything set at 11 to 13px in the system font. Panels are flat tonal layers held apart by hairlines; nothing glows, nothing is decorated. The work (an agent's stream, a task's checklist, a question) carries the page, and the chrome recedes into greys.

Color is reserved for state. Blue means an agent is working, amber means something needs the person, green means done, coral means blocked, violet means a goal. Amber is the one voice that calls out: the needs-you badges, the requests tray's rim, the primary Send, the focus ring. Everything else stays grey so that a glance down the sidebar finds the amber at once.

The same system runs on the desk and on the iPhone home-screen app, **with the same screens**: below 700px the desktop's screens stand one at a time (the home is the sidebar itself, at full width), with finger-sized rows and nothing larger than a message's 14px; nothing exists only on the phone. A text-size setting (12–15px, default 13) zooms the whole app, so sizes are written in px against a 13px base and never in rem; on the phone it only ever shrinks (the phone has its own scale, see Phone type and spacing).

**Key Characteristics:**
- Dark-first, with a complete light theme; both are token-for-token (`[data-theme]` on `<html>`, Light / Dark / Match system).
- Dense operator UI: 13px base, 11–12.5px metadata, 26–30px rows and controls on desktop, 40–44px on the phone.
- Flat tonal layering (bg → surface → raised/overlay) with 1px lines at pane edges; shadows only on things that float.
- Borderless rows held apart by whitespace; only the selected row has a fill (`rowcur`), hover a fainter one (`rowhover`).
- Five status hues on a neutral grey ramp; amber is the only call to action.
- System sans (with Japanese fallbacks) and system mono; no web fonts.
- Slack-like flat message rows in streams; questions, commands and files as plain bordered blocks.
- Respects `prefers-reduced-motion`; motion is limited to small state transitions, pulses and one slide.

## Colors

A cool near-black neutral ramp with five saturated status hues, every one redefined for the light theme so it keeps its contrast.

### Primary
- **Dispatch Amber** (`accent`): the fill for the one primary action on a surface (Send, the primary `.v-btn`, onboarding's Next), the needs-you count badge, the focus ring (2px outline, 2px offset), text selection (35% mix) and search marks. It is a *fill*: text on it is always **Ember Ink** (`onaccent`), at 9.9:1. It is the same in both themes.
- **Needs-You Amber** (`wait` / `wait-light`): amber as *ink and state*: the needs-you status dot and `?` mark (the row itself is never tinted), the phone dock's folded pill (a 16% `wait` wash), the requests tray rim (45% mix into `line2`), the recommended tag, links in rendered Markdown. In light theme it darkens to a burnt amber so text stays at 5:1.
- **Pale Amber Ink** (`waitfg` / `waitfg-light`): text sitting on an amber wash.

### Secondary
- **Working Blue** (`work` / `work-light`): an agent or step in progress (status dot with a pulsing ring, the half-filled checklist circle, the turning dashed ring that marks a working task, see The Status Mark Rule; the typing shimmer and the hover card's Working word shimmer), unread markers, inline links and the selected choice in a question (`.v-kbtn.on`, `.cu-choice.on`: blue border, a light blue wash). Text on a blue fill (the unread count badge) is **Blue Ink** (`onwork`: near-black on the dark theme's light blue, 8.8:1; white on the light theme's blue, 5.5:1).

### Tertiary
- **Done Green** (`ok` / `ok-light`): completed steps and tasks, delivered marks, answered requests, the `+` of a pro.
- **Blocked Coral** (`danger` / `danger-light`) with **Coral Ink** (`dangerfg`) and **Alarm Red-Orange** (`dangerstrong`): blocked status, failures, the `−` of a con; `dangerstrong` is the fill of destructive buttons.
- **Goal Violet** (`purple` / `purple-light`): goals and their run state, approval requests, Chief's marks.

### Neutral
- **Night Desk** (`bg`): the app background behind panes; also the column under the stream header bar and inside floating Chief.
- **Panel Graphite** (`surface`): sidebar, headers, side panes, composer, flat stream background, buttons' rest fill.
- **Lifted Graphite** (`raised`) and **Overlay Graphite** (`overlay`): hover fill inside the requests tray and Tailwind components (`raised`); menus, popovers and dialogs (`overlay`).
- **Well** (`sunken`): code blocks, command lines, text fields in requests and filters.
- **Row Hover** (`rowhover`) and **Current Row** (`rowcur`): the only two fills a list row ever gets, the same in every list (sidebar agents and tasks at every size, the Agents list, search results, the phone sheet's task list, the requests list). They are translucent (white over the dark theme, black over the light one) so they read the same on `surface` and `bg`; `rowcur` is clearly stronger than `rowhover`. Hover applies only to a row that is not selected, and only with a mouse.
- **Row Tint** (`rowsel`) and **Selection Grey** (`sel`): the hover and pressed fill of buttons, ghost icons, menu items and pickers (`rowsel` in the v3 CSS; `sel` in ui.tsx menus and segmented controls). Not for list rows.
- **Chip Grey** (`chip`) and **Key Grey** (`key`): chips, count badges, inline code; keyboard hints.
- **Hairline** (`line`), **Rule** (`line2`), **Strong Rule** (`linestrong`): pane edges and header bottoms; control and card borders; outlined buttons, focus-less inputs, the scrollbar thumb.
- **Ink ladder** (`fg` → `body` → `fg2` → `muted` → `subtle` → `faint`): titles and names; message text; secondary labels; descriptions; metadata; timestamps, placeholders and idle marks. Every step is at least 4.5:1 on `bg`, on `surface` and on a selected row (`rowcur` over either), in both themes; `faint` is the floor (dark: 6.3:1 on `surface`, 4.7:1 on a selected row; light: 6.2:1 on `surface`, 4.6:1 on a selected row over `bg`). The e2e `v3-critique-fixes.spec.ts` measures it from the live CSS.
- **My Bubble** (`bubble`): the person's own message box in the (older) bubble layout.
- Avatars: **Claude Clay** (`avatar-claude`) and **Owner Blue** (`avatar-me`); OpenCode `#3a3a42`, Pi `#7c4dde`. **Go Green** (`go`) is the fill of "Allow / run" buttons on commands. **New-Line Red** (`new-line`) draws the "new since you looked" rule.
- Project hues: each project gets a hue `--h` from its id; badges use `hsl(h 35% 50% / .22)` fill and `hsl(h 60% 76%)` text (dark) or `hsl(h 45% 50% / .16)` and `hsl(h 55% 28%)` (light).

### Named Rules
**The Amber Means You Rule.** Amber marks only what waits on the person (needs-you rows and badges, requests, the primary action, focus). An agent's own state is never amber; if nothing needs the person, the screen has no amber except the focus ring.

**The Five States Rule.** Status color is a fixed vocabulary: blue working, amber needs you, coral blocked, green done, violet goal, `faint` grey idle. Do not add a sixth hue or reuse one for decoration.

**The Four Names Rule.** A task's status has four names, the same in every list, head, filter and word: `Needs you`, `Working`, `Blocked`, `Done`. Unread is a mark on a status (the `●` and 600 weight), not a status of its own (a group of unread done tasks is `Done · unread`); Later is where the person set a task aside, and a task there still says its status. A row's right-hand note is its checklist's progress (`2/5`), never the status again.

**The One Count Rule.** What waits on the person is counted in one unit everywhere (the sidebar's summary, an agent's badge, the pane's head, the phone's Chief row, the tab title): each open request, plus each task set to Needs you with none. The breakdown (questions, to confirm, tasks) goes only in the title and aria-label (`web/src/v3/needsYou.ts`).

**The Fill-or-Ink Rule.** `accent` is a fill and always carries `onaccent` text; amber text uses `wait` / `waitfg`, which the light theme darkens. Never put white on amber, and never use `accent` as a text color.

**The Row Fill Means Selected Rule.** A row's background says one thing only: this is the current row (`rowcur`); hover is the lighter `rowhover`. A state (needs you, working, unread) never tints a row: its status mark says it (The Status Mark Rule), and needs-you or unread rows go to 600 weight.

**The Status Mark Rule.** *(Owner decision, 2026-12-01: rows show the status by their mark alone.)* A task row (the sidebar grouped by Agent, Status or None, on every size) and a request's mark carry no status word: the leading mark and its colour say it (`?` needs you, the dashed ring working, `●` done and unread, `⏸` blocked, `↧` later, `✓` done; requests `?` `$` `!` `✓`). The mark is `role="img"` with the status as its `aria-label` and `title` (`Working`, `Working, unread`, `Done, unread`, `Later, Blocked`; requests `Needs you`, `Allow?`, `To do`, `Approve?`), so a screen reader hears it first in the row's name and a pointer gets it as a tooltip. A working task with something unread keeps its ring (its 600 weight says unread): a `●` there would hide that it is working. The words stay where they name or set something: Status view heads, the filter menu, the task header's status select and the hover card's meta line.

**The Working Mark Motion.** The Working mark is a dashed ring (WorkRing.tsx: a 10px SVG, r 3.5, 1.2 stroke, eight even dashes, `work`) that turns once in 3s, linear, forever (`v-ring-spin`, transform only) on a task row; it is still in the filter menu. `web/src/v3/shimmer.ts` pins every `v-ring-spin` to the document timeline, so all rows turn in unison. Reduced motion: still. It replaces the Working word's shimmer on rows. The agent row's dot keeps its own pulse (a different mark).

**The Hover Card Working Shimmer.** *(Owner decision, 2026-12-01: an exception to the no-gradient-text floor, for this element only.)* The `Working` word in the task hover card's meta line carries the typing line's shimmer with a blue base (`.shimmer-work`: `work` clipped to a gradient whose lighter `work-hi` band sweeps left to right, 2.2s linear; `v-shimmer`, background-position only, in unison via shimmer.ts). Its base stays `work` (4.9:1 light, 8.8:1 dark); reduced motion shows the solid `work`. No other text takes gradient ink.

## Typography

**Display Font:** none distinct; the system sans serves every role.
**Body Font:** `ui-sans-serif, system-ui, -apple-system, 'Segoe UI'` with `'Hiragino Sans', 'Noto Sans JP'` fallbacks.
**Label/Mono Font:** `ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas` for code, commands, terminal, keyboard hints and agent/host tags.

**Character:** Native, unbranded and compact, like a mail client or Slack: the platform's own face at small sizes, hierarchy carried by weight (400 → 600 → 800) and ink level more than by size.

### Hierarchy
- **Display** (650, 19px, 1.3): only the onboarding card's step title and the sidebar chooser's (14px/700 on the phone: the Message Size Ceiling).
- **Headline** (600, 16px): a view's header title (agent name, task title, `agent › task`), dialogs at 15px.
- **Title** (800, 14.5px): a sender's name in a stream row and a question's title; task cards use 14px/600.
- **Body reading** (400, 14.5px, 1.55): message Markdown in the flat stream, max 720px for code blocks.
- **Body** (400, 13px, 1.45): the app's base (`.v-app`), choice labels, request text, catch-up bullets.
- **Body small** (400, 12.5px, 1.4): sidebar task titles, menu items, task summaries, request descriptions.
- **Label** (400, 12px): the workhorse metadata size: headers' second row, buttons, chips, hints.
- **Label small** (400, 11.5px): timestamps, task chips in messages, notes, sidebar second lines.
- **Overline** (600, 11px, 0.08em, written in capitals): section heads (`OPEN TASKS` in the phone sheet, catch-up heads); ui.tsx's `SectionLabel` is the same at 700 / 0.06em, uppercased by CSS.
- **Micro** (700, 10.5px, 0.05em, uppercase): a request's kind (`QUESTION`, `COMMAND`), the `NEW` divider, pills and keyboard keys (500–600).

### Named Rules
**The 13px Base Rule.** Everything is sized in px against a 13px base because the text-size setting zooms `#root` by `text_size / 13`. Do not introduce rem or viewport-based type. The setting is saved on the server, so a size picked for a desk monitor reaches the phone too: below 700px the zoom is capped at 1 (`textZoom` in `lib/app.tsx`; 12 still shrinks it), so the phone's own scale is never enlarged twice.

**The Half-Step Rule.** The scale moves in half pixels between 10.5px and 14.5px (10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5). Pick one of these; do not add new steps.

**The Message Size Ceiling.** *(Owner decision, 2026-12-02: "最大でも チャットヒストリーのテキストサイズぐらいにする".)* Below 700px no text is larger than a message's body, 14px: titles (headers, dialogs, the dock's cards, Settings, the onboarding), text fields, selects (a task's status, the composer's `to`) and Markdown headings in a message all stop at 14px and stand apart by weight. `index.css` caps the components' larger `text-[…]` sizes there; only pictures drawn with text (`.mb-glyph`: emoji choices, a file tile's extension) and pairing codes (30px+) are exempt. `e2e/v3-phone-type.spec.ts` checks every screen at 390 and 430 wide.

**The No Focus Zoom Rule.** iOS zooms into a field under 16px on focus unless the page forbids zooming: the viewport meta's `maximum-scale=1, user-scalable=no` (index.html) is what stops it, since WebKit's focus zoom obeys the page's own limits even where Safari lets a pinch past them; so phone fields are 14px, not 16px. Keep the meta (pinch-zoom stays disabled, `lib/noZoom.ts`).

## Layout

The desktop is a row of full-height panes: an optional projects rail, the **sidebar** (236px, draggable, `surface`; it lists every agent's tasks, so an agent has no Tasks pane of its own: the old one, folding to a strip with ⇧T, is retired, owner decision 2026-12-02), the **Catch up / Actions** pane (360px by default, its edge drags between 280 and 560px, double-click resets; `bg`; shown beside an agent or a task whenever the conversation keeps 480px, on a tablet too), the **stream column** (flex, never narrower than 380px), and **side panes** (Terminal / Shell / Files at 300px, or "wide" at min(46vw, 760px)), each separated by a 1px `line` and a 9px invisible drag edge (21px for coarse pointers). When there is no room, panes fold to strips or float over the stream from the right (`.v-panefloat`, sliding in over 200ms). A 30px **bottom bar** runs across the window with Chief at its right end.

Inside a column: a header (`12px 18px 10px`, `surface`, bottom hairline), an optional thin bar (38px, e.g. a task's status and progress), the scrolling stream, the requests tray and the composer, both inset 18px from the column's sides. The page gutter is **18px** on desktop, 12px on the phone (8px around the composer). Readable widths: messages and the Agents list cap at 720–760px, blocks and files at 560px, dialogs at 560px.

Breakpoints (JS and CSS): **phone below 700px**, **tablet 700–1099px**, **desktop from 1100px**. **One set of screens at every size** (owner decision, 2026-12-01: "no screens of their own for the tablet and the phone; what lands on the desktop shows there too"); only where they sit changes:
- **Tablet:** the desktop's sidebar, never another left column (owner decision, 2026-12-02: the per-agent Tasks pane was retired). It stays beside every screen while 700px are left beside it (from 936px with its 236px: a landscape iPad); narrower (portrait), it stays beside the home, Agents, My issues and Slack, and on an agent's page, a task or Settings it folds away and the header's ☰ brings it back as a **drawer** over the content (the Float elevation, a 35% black scrim; a tap outside, Esc or a pick closes it). The Catch up / Actions pane shows when there is room, else the Catch up line and the Actions dock.
- **Phone:** one column, no bottom tabs. The **home is the sidebar itself at full width** (its filter menu with Group by Agent / Status / None, and sort, then Agents, Search, Chief, Quick actions, Settings; rows 10px top and bottom), with **every open request in the Actions dock at its bottom**. Every other screen (an agent's page, a task, Agents, Settings, My issues, Slack) starts its header with ☰ (a 44px target), which opens **the same sidebar as a drawer** (`min(340px, 86vw)`, the home's finger-sized rows). In a stream or a task the Catch up line sits at the top of the conversation and the Actions dock above the reply box; a task has the desktop's one header line (`☰ agent › task`, ⋯) and its task bar.
- **Navigation, every size (owner decision, 2026-12-02: "戻るボタンいらない"):** **no ‹ back button anywhere.** The sidebar is the one way between places: beside the screen, or behind ☰ as a drawer where it folds away. A header says where you are, not where you came from: a task's is `agent › task`, the agent's name a link to its stream (up, not back). Every move pushes a real history entry, so the browser's back and forward (and the OS's: an iOS edge swipe) walk them with no rules of the app's own; a link opened directly is its own first entry (back from it leaves the app). Esc closes a dialog or the drawer, and on a task goes up to its agent's stream; it never goes "back". A list and its item on a phone (My issues, Slack) name the list as a crumb (`Slack ›`), not an arrow. An agent's Tasks, Terminal, Shell and Files open as a sheet (from `Tasks N ›`, which stands for the terminal, shell and files buttons in a phone's header), one pane at a time, full screen.
Hover-only affordances (message toolbar, row `+`, ⋮) are always shown on `hover: none`; touch targets come from the pointer (`pointer: coarse`) as well as the width.

Spacing is a tight 2/4/6/8/12/14/18 rhythm. Rows carry their own vertical padding instead of lines (`--row-py`: 6px in the sidebar's Rich density, 3px in Compact; 10px / 8px on the phone) with 1–4px between them; project groups sit 14px apart; Actions items 26px apart; 6–10px between items in a line, 10px between stream items in the bubble layout and 4–7px row padding in the flat one.

### Phone type and spacing
*(Owner feedback, 2026-12-01: "font too big, wasted space at the bottom, phones need size, spacing and show/hide worked out".)* Below 700px one scale, at the 13px base (`v3.css`, its "Phone type and spacing" block; the dock's and the cards' in `catchup.css`):
- **14px is the ceiling** (the Message Size Ceiling): a screen's title (`Agents`), a header's title (the agent's name, `agent › task`), a card's title (a question in the dock) and text fields at 14px with their weight (600–700) setting them apart. Nothing larger anywhere.
- **14px:** body: messages (1.5 line height, 14px/800 sender names, 28px avatars), row titles on the home and Agents, the home's Agents / Search / Chief / Settings rows (44px), answers.
- **12.5–13.5px:** the second line of a row, a task's summary and steps, Catch up points (13.5px), link-like actions.
- **10.5–12px:** labels, meta lines, times.
- **Spacing:** 12px gutters; headers `6px 12px`; rows 10px top and bottom with a 44px minimum; answers 44px tall with `8px 12px` padding and an 8px radius; the home's dock keeps the safe-area inset under its content.
- **Show and hide:** the agent's header is ☰, the agent (its name gets the room), ⋯ (a 40px ghost target) and `Tasks N ›` (the sheet with Tasks, Terminal, Shell, Files). A task's header is the desktop's line, `☰ agent › task ⋯ Tasks N ›` (the agent's name at most 28% of it; the rename pencil leaves the line, Rename is in ⋯), then the desktop's task bar (status, the checklist's progress, where it stands; the steps behind a tap on the progress). The Catch up line is **folded to one line** until tapped. The dock folds an action's body to one line with `Details`.

### Named Rules
**The Whitespace Separates Rule.** *(Owner decision, 2026-12-01: confirmed direction.)* Rows and lists separate by whitespace, not borders or dividers. A selected row is a subtle rounded tint, never a line. Lines remain for pane edges and header bottoms only (the phone's Agents header drops even that). Since main 3e826ae the v3 lists follow it (`.v-mt`, `.v-res`, `.sb-*` rows, project groups, the Actions list); the settings screens' rows and two tables still have lines (see Known Inconsistencies).

**The One Set of Screens Rule.** *(Owner decision, 2026-12-01.)* The phone and the tablet have no screens of their own: they show the desktop's screens, placed for the width (a pane becomes a drawer, a dock or a full screen; one screen at a time below 700px). A layout may branch (where a part sits, how large a target is); a feature may not exist on one size only. Never squeeze the desktop's panes side by side on a phone.

## Elevation & Depth

minbox is flat by default. Depth comes from tonal layering (`bg` behind, `surface` for panes, `raised`/`overlay` for anything lifted) and 1px lines. A single shadow token, `--mb-shadow`, appears only on things that float over the page: menus, popovers, dialogs, the quote button, the new-messages pill, floating panes, floating Chief, the phone's sticky composer. Rings (`0 0 0 2px`) flash briefly to point at something that just arrived.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 16px 40px rgba(0,0,0,.5)` dark / `0 16px 40px rgba(20,20,30,.18)` light, `--mb-shadow`): menus, dialogs, popovers, floating panes and Chief, pills.
- **Toolbar** (`box-shadow: 0 2px 10px rgba(0,0,0,.18)`): the hover toolbar on a stream row.
- **New pill** (`box-shadow: 0 4px 14px rgba(0,0,0,.25)`): the blue "new messages" pill.
- **Dock edge** (`--mb-dock-edge`: `0 -8px 22px -8px rgba(0,0,0,.75)` dark / `0 -6px 18px -8px rgba(20,20,30,.22)` light): the answer dock (phone, narrow tablet), which floats over the bottom of the conversation: a soft upward shadow instead of a line, with the `dock` fill and 14px top corners.
- **Segment thumb** (`box-shadow: 0 0 0 1px var(--mb-line)`): the selected segment of the sidebar's Compact | Rich switch.
- **Arrival ring** (`box-shadow: 0 0 0 2px color-mix(in srgb, var(--mb-wait) 60%, transparent)` or `var(--mb-accent)`): the requests tray or a catch-up card flashing when something new lands (fades over 1.6s).
- **Live pulse** (`box-shadow` 0 → 6px ring of `work` at 65%, 1.4s): a working agent's dot.

### Named Rules
**The Flat Panes, Floating Menus Rule.** Panes, cards, rows and blocks have no shadow. Only an element that sits over other content gets `--mb-shadow`.

## Shapes

Gently rounded, small radii that grow with the size of the thing: 4px for keys and pills, **6px** for buttons, chips and compact rows (agent rows, the phone sheet's selected task, search results, the requests list; the most common value), **8px** for the sidebar's task rows, menus, blocks, inputs and choice rows, 10px for containers (the composer, the requests tray, cards, message bubbles), 12px for dialogs and floating panels, 14px for the onboarding card and ui.tsx modals; full pills (999px) for reactions, the day divider and the new-messages pill; circles for status dots, checklist marks and radio marks. Borders are 1px; dashed borders mean "not settled" (a message waiting for its task, minbox's own events, the add-a-task button, a context message).

Status is drawn with small round marks: 8px dots (6–7px inside chips), 14–15px rings for checks and radios (filled when done or chosen, half-filled blue when doing), 5px segmented progress bars with 2px-radius cells.

### Named Rules
**The No Side-Tab Rule.** *(Owner decision, 2026-12-01: confirmed direction.)* No one-sided colored accent borders: no inset left stripe on a selected row, an unread message or a highlighted item. Show selection with a rounded tint (`rowcur`). Since main 3e826ae none ship: selected rows (`.sb-task.sel`, `.v-mt.sel`, the requests list's current row) are a rounded `rowcur` fill, a highlighted message (`.v-msg.flat.hl`) is a rounded 12% `accent` wash, and an unread message box (`.v-msg.unr`) has its whole border tinted toward `work` (45% into `line`). Neutral grey quote rules (a blockquote, a quoted question) are typography, not side tabs.

## Components

### Buttons
Small, quiet and rectangular; only one is ever amber.
- **Shape:** gently rounded (6px) in the v3 screens; 8px for ui.tsx's `Button` in settings and dialogs.
- **Primary:** Dispatch Amber fill, Ember Ink text, 600 weight, `3px 10px`, 12px (`.v-btn.pri`); ui.tsx `Button primary` is 30/36/40px tall, 650 weight, brightens 10% on hover. Send carries its shortcut as a faint inline key (hidden on touch).
- **Secondary / outline:** `surface` fill, `line2` border, `fg2` text; hover fills `rowsel`. ui.tsx's outline uses `linestrong` and hovers to `raised`.
- **Ghost / icon:** no border or fill, `subtle` ink, 26px tall (24px in panes, 22px in the bottom bar); hover fills `rowsel` and inks `fg`.
- **Danger:** `dangerstrong` fill with white text (ui.tsx), or an outlined coral `Deny`.
- **Choice buttons (`.v-kbtn`):** a question's answers in a stream: 30px (36px on the phone), `linestrong` border, 700 weight, 13px; selected turns Working Blue (border, 12% wash, ink); "Allow/run" is Go Green filled.
- **Disabled:** opacity 0.45–0.5, no hover.

### Chips
- **Style:** `chip` fill, `fg2` or `muted` ink, 6px radius, 12px text, `1px 8px` (`.v-chip`); count badges are 17px tall pills (`chip`/`muted`, or amber/onaccent for needs-you, blue/`onwork` for unread); `.v-pill` is 16px, 11px text. No text is smaller than 11px.
- **Task chip in a message:** `chip` fill, 5px radius, 12px 600 `fg2`, a 7px status dot; dashed `linestrong` outline with no fill while the message waits for its task.
- **Reactions:** 24px pills; mine = 14% blue wash with blue border and ink.
- **Project filter chips:** 20px outlined pills; on = `rowsel` fill, `fg2` border, 600.

### Cards / Containers
- **Corner Style:** 8px for blocks, 10px for cards, the tray and the composer.
- **Background:** `surface` on the `surface` stream, separated by a `line2` border, never by color.
- **Shadow Strategy:** none (see Elevation).
- **Border:** 1px `line2` (blocks, files), `line` (catch-up cards); the state of a block is a chip at its top right, never a colored edge.
- **Internal Padding:** `10px 12px`; catch-up cards 12px.

### Inputs / Fields
- **Style:** the composer is a 10px-radius `surface` box with a `line2` border, a borderless textarea and a toolbar row of ghost icons; request fields are `sunken` with a `linestrong` (text) or `line2` (note) border, 7px radius; filters are 28px `sunken` with a 7px radius.
- **Focus:** the border turns Dispatch Amber; no glow. Elsewhere the global focus ring is a 2px amber outline at 2px offset.
- **Placeholder:** `faint` (a global `::placeholder` rule; at least 4.5:1 on `bg`, `surface` and `sunken`).
- **Composer modes:** what the first characters make of the words is said in one 12px `subtle` line, never a banner or a tint of the box: `!` (a command) under the words, `/goal` (a goal) above them with the Goal Violet target icon, `Creates a goal` in 600 `fg2`, then how it reads (`Say what should be true · done when it is, as <agent> judges`: the whole text is the goal, no criteria list). The primary button names the action (`Run`, `Set goal`); the box, its border and Amber stay as they are. `/` at the very start opens the slash-command list in the same popover as the @ completions (the `overlay` box, `bg-sel` row, mono name over an 11.5px `subtle` hint); Esc closes it, Esc in a `/goal` drops the prefix.

### Rows (shared)
One row serves the sidebar's tasks at every size (the phone's home is the sidebar): no border, no background, no divider; rows sit apart by their own padding (`--row-py`). An 8px radius, `6px 8px` padding (Rich) or `3px 8px` (Compact), 12.5px `fg` text. Line 1: a status mark (a 10px, 11px text-character mark coloured by state; Working: the turning dashed ring, The Working Mark Motion; the mark alone says the status, The Status Mark Rule), the title (ellipsis) and, in Rich density, the time right-aligned (11px `faint`). Line 2 (Rich, always one line tall): what it is doing in `subtle` (ellipsis; the Status and All views put the agent first, `agent · doing`; a request: where it is from), no status word, then at the right edge the checklist's progress as a 13px ring (ProgressRing.tsx: a 2px track of `faint` at 40%, the done arc in the status's colour from 12 o'clock, all done a full `ok` ring with a check; "2 of 10 steps" in its label; static). Hover = `rowhover` (mouse only, not on the selected row); selected = `rowcur`; needs-you and unread = 600 weight, nothing else.

### Navigation
- **Sidebar:** `surface`, one row above the list: the summary (what waits on the person, as marks and counts), the Compact | Rich switch (a `chip` track with a `surface` thumb) and the filter button, which opens one menu: the task states, then **Group by** (Agent / Status / None, Agent by default) and **Sort tasks**, both 11px/600 `subtle` heads over native radios, 12px above each, then the `Reset to default · Show all` foot (Reset also groups by Agent again). The button is lit (`work` at 14%) when the states shown or the grouping are not the default; its count is the states'. (Owner decision, 2026-12-01: the segmented Agent / Status / All switch above the list is gone, Group by is in the menu, and the row it took is the list's; the stored value is the same, so All reads as None. Earlier the same day: the Actions view is gone, its requests are answered in the Catch up / Actions pane or its dock, and a stored `actions` reads as None.) The filter (task states, Unread, Recent, Later) and Sort tasks are the same in every grouping (Recent on lists recently active tasks inline in None too). **None** is every shown task in one flat list with no headings (no agent, status or project rows; not indented), in the chosen order (Status by default: Needs you first); since no agent heads it, every row names its agent: in Rich the first words of line 2 (`agent · doing`), in Compact a `faint` 11px tag after the title on line 1 (ellipsis, at most a third of the row, the title keeps the rest); Chief's tasks are not listed, as when grouped by Status. Grouped by Agent or Status, a tree of shared rows: agent rows 28px (8px left padding, the dot at the row's left edge, 13px `fg` name, a small `faint` fold chevron right after the name, badges; selected = `rowcur`), their tasks one 15px indent step in (an agent with no task shown has nothing beneath and no chevron: no hidden count, the filter's Show all brings them back) (the filter menu: the four statuses, then, after a gap, `Unread, any status` (`●` `work`), `Recent, any status` (a 10px lucide clock, `subtle`) and `Later (set aside)`; Needs you, Working, Unread and Recent on by default (Recent kept on its own key, so a filter saved before it existed starts with it on); Recent lists inline, with no cap, every task with something in the last 24 hours, any status, by the fold's rule below, so its fold has nothing left and is not drawn; then, while older ones are left, a quiet `Show older` row (the fold's style below, no count) at the end of each agent's tasks when grouped by Agent and at the end of the list when grouped by Status or None (`flat`: no indent): each press brings in the next 10 older ones, newest first, in the list's own order, and the row goes when none is left; how far back each list goes is not kept (a reload starts at 24 hours; owner decision, 2026-12-01)) (with Recent off, last under each agent, and right under one with no task shown, a quiet `Recent` fold (no count: no "N hidden"), folded by default and kept per agent: 24px (32px on a coarse pointer, 36px on the phone), 11px `faint` in every view and width (the phone too; selector `.v-app .sb-recent`, since `.v-app button { font: inherit; color: inherit }` once drew it at 13px `fg`), with a 10px chevron, a step quieter than a task's second line, its words under the tasks' marks and the chevron after them, `rowhover` only on hover; open, every task of the agent the filter hides, any status (Done read or unread, Working, Blocked, Needs you, Later with its own mark), with something in the last 24 hours (a done one: when it was done; one in Later: its last activity or when it was set aside, the later), newest first, at most 10, as the shared rows, then `Show older` while older ones are left (10 more a press)) (a 15px margin plus the row's 8px padding puts a task's status mark at 23px, under the start of the agent's name: padding 8 + dot 8 + gap 7; the agent's dot stays left of every child), status heads as 11px/600 `subtle` overlines with the fold chevron after the label. The Agent view lists the agents in the person's order (saved on the server, shared by every device; Chief is not listed): a mouse drags a row after 5px (a click still opens it), a finger holds it 400 ms then drags; the dragged agent fades to 40% with its tasks and a 2px `accent` line (the projects' drop line) marks where it lands; Alt+↑ / Alt+↓ or its right-click menu (Move to top / up / down) move it from the keyboard.
- **Agent strip** (AgentStrip.tsx; owner request, 2026-12-02): grouped by **Status or None** (never by Agent: its rows are the agents), every agent (not archived, not Chief, not a shell) side by side between the sidebar's top row and the list, in the person's agent order, so an agent is one tap away without its rows. Each item is a 54px column (64px on the phone), borderless, `6px 3px 5px` padding, 8px radius: a 32px circle (40px on the phone) in `chip` with the agent's two initials (`lib/format.ts` initials; 11.5px/600 `fg2`), the name under it (11px `subtle`, ellipsis; 12px on the phone). The marks are neutral, colour stays for state: a 10px dot at the circle's lower right is the agent row's dot (`work` while it works, pulsing; `wait` while something waits on the person; none when idle), cut out by a 2px ring of the item's own colour; no status word, no count. Only the open agent's item (its stream or one of its tasks) is filled (`rowcur`, its name 500 `fg`); a mouse's hover `rowhover`. It scrolls sideways (trackpad, a finger, Shift + wheel) with no scrollbar and `scroll-snap-type: x proximity`; an edge with more past it fades over 28px (a mask, `data-more`), the only sign it scrolls; `overscroll-behavior-x: contain` keeps a swipe at an end from turning into back / forward. One Tab stop (the selected item, else the first), ← → Home End move along it; the selected item is kept in view. On by default; the filter menu's `Agents across the top` (under Group by, off and greyed when grouped by Agent) and the chooser's `Agents › Across the top` chip turn it off (`v3SbNoStrip`); Reset to default turns it back on. The chooser's previews draw it.
- **Choose your sidebar** (SidebarChooser.tsx; owner decision, 2026-12-01): two presets as cards side by side (stacked on the phone), By status, compact and By agent, rich, each a 300px (220px on the phone) cut of the real sidebar (SidebarTree drawn with generic dummy agents and tasks, inert and `aria-hidden`, on `surface` with a `line` border, 8px radius, fading out at the bottom) over a native radio, a 13.5px/600 `fg` label and one 12.5px `muted` line. The chosen card is a choice, not a row: a `work` border and an 8% `work` wash (as `.cu-choice.on`), never amber. Under them the controls, one line each on a wide dialog: Group by and Density as the sidebar's small segmented switches, Sort as a select, Show as 26px checkbox chips (the filter's states), Agents as one more chip (`Across the top`: the agent strip, greyed when grouped by Agent); changing one makes it **Custom**, a third card whose preview follows the settings. The upgrade dialog (14px radius as the onboarding card, `overlay`, 920px) ends with `Keep current` (focused) and the primary `Use this layout` (off until something changed); the introduction's step 2 ends with Back / Continue.
- **Headers:** 16px/600 title (14px on the phone, `6px 12px` padding); where the sidebar is folded away, ☰ first (32px; 44px on a coarse pointer or a phone); no back control; ghost icon buttons on the right; second row 12px `subtle`.
- **Tabs (in panes):** 12px `subtle` text with a 2px amber underline when on.
- **Phone home:** the sidebar at full width (no tabs): the list, then Agents, New message, Search, **Chief** (a row of its own on the phone, where the bottom bar's float is not; its badge counts what waits in Chief's stream), Quick actions, Settings (and Reload in the installed app); on a phone these are **icon buttons on one line** (owner request, 2026-12-02: "下の固定部分が場所とりすぎ"; the foot wraps to a second line when both do not fit), each a 44px target named for a screen reader and in its title, Chief's badge on its icon; the Actions dock at its bottom.
- **Sidebar drawer (☰: a portrait tablet, a phone off its home):** the sidebar over the content from the left (its own width, at most 86vw; a phone's `min(340px, 86vw)` under the status bar), `--mb-shadow`, a `rgba(0,0,0,.35)` scrim, a 160ms slide-in (none with reduced motion). Its list is the one region that scrolls (overscroll contained), between the row above it and the bottom block, never drawn over it; the drawer clears the home indicator (safe-area inset).
- **Search dialog (⌃⌥F on a Mac, Ctrl+Shift+F elsewhere):** search is a floating dialog, never a page (owner decision, 2026-12-01). The palette's panel (ui.tsx `Modal` near the top, `overlay`, 14px radius, `linestrong` border, `shadow-pop`) at 680px wide, as tall as its results up to 72vh: a 56px input row (18px search icon in `muted`, 16px text, an `Esc` key), the project chips under it (two projects or more), a `line2` hairline; then the results, `Tasks N` and `Messages N` (11px/700 uppercase `subtle` heads, the count in `faint`) over borderless rows separated by whitespace (14px `fg` text with the match on a 45% amber `mark`, an 11px `faint` meta line); only the highlighted row is filled (`rowcur`, 6px radius), hover moves the highlight; a `line2` foot with the keys (↑↓ move, ↵ open, Esc close, then its own key) in 12px `subtle`. It enters with a 140ms fade and 6px drop. On the phone: a full-height sheet (no border or corners, under the safe area) with `Cancel` instead of the key hints, sliding up 24px. The input keeps the focus (combobox, aria-activedescendant); a result opens and closes the dialog; Esc or a press outside closes it and gives the focus back to the opener; the phone home's Search row opens it.
- **New message (⌘N / ⌃⌥N):** the standard dialog (`overlay`, 560px, 12px radius, `line2` border, `--mb-shadow`, 10vh from the top; it enters with a 160ms fade and 6px drop, none with reduced motion), titled `New message` (15px/600) with a 28px ghost close. Step 1 is the agent: a 36px field (`surface`, `line2` border, 8px radius, its border `accent` on focus; placeholder `To: find an agent or a project`) over the sidebar's agents in its order, 36px rows 2px apart (no lines, no stripes): the sidebar's dot, the 13.5px/500 `fg` name, the project in 12.5px `subtle`, what the agent says it is doing in 12.5px `faint` right-aligned; only the highlighted row is filled (`rowcur`), a mouse's hover `rowhover`, never a status word. A quiet key line under it (11.5px `faint`, `key` caps: ↑ ↓ move · ↵ write to it · Esc close). Step 2 is the stream's reply box flush in the dialog (no margin, no shadow, a 96px minimum box), its To a `chip` holding the agent's dot, name (500 `fg`), project (`subtle`) and a 12px × that goes back to step 1. The sidebar row sits right above Search (a lucide square-pen, the key that works here in a `v-kbd`: ⌘N in the installed app, ⌃⌥N in a tab). On the phone a full-height sheet (no radius, safe-area padding, a 42px 14px-text field, 14px names, 44px rows, no doing text or key line), opened from the phone home's New message row (the sidebar's, right above Search).
- **Recent switcher (⌃Q):** a keyboard-only overlay (no phone UI) for the views opened most recently, tasks and agents' streams alike, as Arc's / Dia's Ctrl+Tab: ⌃Q on every platform (the physical Control key on a Mac; ⌘Q quits the browser, Ctrl+Tab is the browser's; Settings › Keyboard changes it). A tap flips to the previous view and shows nothing; held 150 ms, a centered `overlay` panel (520px, 14px radius, `linestrong` border, `shadow-pop`) lists at most 8 of the 20 kept (per browser): a header line (`Recent` 11px/600 `muted`, then the keys in `subtle`), and 40px rows with the sidebar's own status mark (a task: COL_ICON, the turning WorkRing; an agent: its dot), the 14px/500 title (a task's agent as a mono `chip` tag; an agent's row: its name, then what it says it is doing or `Stream` in `subtle`) and the time since it was opened (11.5px `faint`, tabular). The highlight is `sel`, as the palette's; the previous view is highlighted first. Q / ⇧Q / ↓ ↑ step, releasing ⌃ opens, Esc stays, a click opens. It enters with a 140ms fade and 6px drop (none with reduced motion). The listbox takes the focus (aria-activedescendant) and gives it back on close. Not in a terminal: ⌃Q is the program's there.

### Stream row (signature)
The heart of the app: a Slack-like flat row on `surface`. A 36px avatar with an 8px radius (white 800 initials on the agent's color) in a 36px gutter, then name (14.5px/800 `fg`), time (11.5px `faint`) and the task chip on one 20px line, then the body in 14.5px/1.55 Markdown. Consecutive messages from the same sender drop the avatar and show the time in the gutter on hover. Hover tints the row (`--s-hover`) and shows a floating toolbar (8px radius, Toolbar shadow) at the top right: 👍 (agent rows), Reply, Start new task from here, Mark unread from here (agent rows), Copy text, a divider, ⋮. Copy text copies the words as written (the Markdown source) and its icon turns into a check for 1.2 s (`aria-live` says Copied); Copy link is in the right-click menu only. Between rows: a day pill on a hairline, the red "new" rule, and thin 12.5px event rows with 20px round icons.

### Catch up / Actions pane
Between the sidebar and the conversation, on `bg` with a `line` edge; it never scrolls as a whole. **Catch up** stays put on top (a 11px/600 `subtle` head, bullets shown whole; only when they would take more than 40% of the pane's height (a short window) are they clamped there with a `More` / `Less` link; opened, at most 60% of the pane, scrolling inside itself). **Actions** fills the rest and shows one open request at a time, oldest first: under its head a pager row (`‹` 28px ghost icon button, "2 of 5" in 12px tabular `fg2`, `›`, then a list icon button; the arrows are off at the ends, no wrap; hidden with one request) whose list button opens a menu (`overlay`, `line2` border, 8px radius, `--mb-shadow`) of every open request: its title (12.5px `fg`) over the card's meta line, the one shown on `rowcur`; the row's button stretches over the whole row (it picks the request) and the task link sits above it as its own `menuitem` (↑/↓ walk onto it; it opens the task and closes the menu). An answer moves on to the next; one closed elsewhere shows its neighbour with a quiet 11.5px `faint` "Answered elsewhere". The item scrolls inside itself when long. **A sideways swipe steps the pager like `‹` / `›`** (useSwipePager.ts, owner request 2026-12-01): a two-finger trackpad swipe over the pager (a `wheel` whose deltaX outweighs deltaY; left = next, right = previous) steps once per gesture: deltaX adds up to 64px, then nothing more is taken until the wheel has been quiet 200ms, so inertia never skips a card; a vertical scroll of a long item never steps, and the horizontal wheel is taken (non-passive, `preventDefault`) so the browser's swipe back / forward does not fire, except over a text field, the list menu, or a code block or table that can still scroll that way. A finger (touch or pen, `touch-action: pan-y pinch-zoom` on the pager) dragged sideways past 10px is claimed; the card follows it at 40% (15% at an end), and on release past 56px or a quick flick it steps, else springs back (160ms); the click it ends on is swallowed. A mouse drag stays a text selection. A stepped card (swipe, `‹` / `›` or the keys) comes in from the side it was asked from: 20px and from transparent over 180ms, ease-out `cubic-bezier(0.16, 1, 0.3, 1)` (reduced motion: a 120ms fade only); a swipe at an end gets a 10px rubber-band nudge back over 240ms (reduced motion: none) and the arrow that is off pulses once. Off with one request (no pager) and while the list menu is open. The item is a section with no border or fill, 26px from the next: its title (or for a command, the sentence it says, 13.5px `fg`), a meta line under it (the kind as a word, `Question` / `Command` / `Approval` / `To confirm`, 600, then the task and the time in 11px `faint`), then its choices as buttons. The task's name in a meta line is a link to the task (`.cu-tasklink`, an `<a href="#v=task&k=…">`, so ⌘/Ctrl-click opens a new tab): the line's `faint` ink, no underline until hovered (then `fg2` and a 55% underline at 2px offset), its own text the only target, cut with an ellipsis, the full name its tooltip; on that task's own page, or for a request with no task, it is plain text. On a touch screen or a phone its hit area grows 7px above and below without moving the line. The recommended choice carries only its `Recommended` tag: its border and fill are every other choice's, so nothing looks picked before a click. A one-click answer (a pick-one choice, Reject / Approve on an approval) is held 5 s: the choice turns selected and a `Sent · Undo` line with a draining blue bar shows under it; Undo puts it back, and the answer is sent only when the 5 s are over, or at once when the card goes away (the pane closes, the person moves on, the page hides). An approval (or action) shows its body whole (Markdown, never clamped: the item scrolls) and `Reject` (coral outline) / `Approve` (primary). A pick-one or multi question ends with an `Other…` row (a choice row, its label 500 `fg2`): it opens a labelled field for an answer of the person's own (sent as `other` with `Send` / ⌘↵, never held; pick-one: instead of a choice, multi: beside the ticks). `Add note` (a quiet `subtle` text button) opens a labelled note for the agent under the choices; with it open a pick-one choice only selects and an explicit `Send` (⌘↵) sends. `Snooze` (a quiet `subtle` text button beside `Add note`, on every card: pane and dock) opens a menu (`overlay`, the times with their clock time in `faint`: 30 minutes, 1 hour, 3 hours, Tomorrow 9:00, Pick a time…); a snoozed request leaves the pager and every count at once, and the list menu ends with a folded `Snoozed (N)` (11px/600 `subtle` head; each: title, meta line with `until 14:30`, an outlined 24px `Unsnooze`); with one request or none shown, the pager row says `N snoozed` beside the list button. The edge is a 9px drag handle (280–560px).

### The dock host: the Actions dock and the Catch up line
The same Catch up / Actions (CatchupPane.tsx), in a second host where the pane has no room (a phone; a tablet too narrow for it): the sections and cards are the pane's, nothing is drawn only for the phone.
- **Answer cards:** the pane's cards. Compact in the dock: past three choices, the rest behind `+N more`, and the reasons, pros and cons behind `Why?`; an action's or approval's body **folded to its first line** (12.5px `muted`, plain text, ellipsis) with a 600 `waitfg` `Details` at its end, whole (Markdown) with `Less` under it once opened. On a coarse pointer or a phone-wide window (any host) the answers are at least 44px tall (8px radius, `8px 12px`, 14px labels, 14px title, 11.5px meta line). Link-like actions (`+N more`, `Why?`, `Details`) are 12.5–13px/600 `waitfg` text buttons.
- **Actions dock:** pinned to the bottom as **a surface of its own, never a stream message**: the `dock` fill (a step above the stream's `surface` in dark, a grey tray under the white stream in light), 14px top corners, the Dock edge shadow cast up, no line; in a stream or a task the band around the reply box takes the same fill, so dock and reply box read as one thing. `0 14px 10px`, **never taller than 35% of the screen** (it scrolls inside, its head sticking on top). Its head line: `Needs you` (600 `waitfg`), `2 of 3 here · N more elsewhere` (`subtle`, tabular), then the pane's pager (`‹` `›` and the list button with its menu and `Snoozed (N)`). **Only what is here:** in a stream, that agent's open requests; in a task, that task's, never another agent's or another task's card, and it never moves on to one by itself. With none left here it shows **no card, one line**: `N waiting` (600 `waitfg`) `elsewhere` and a chevron, 13px, a 40px target; a tap (only a tap) opens the phone's home (a tablet: the next one, where it is). Nothing waiting anywhere: no dock. While the person types it folds to a 30px pill (15px radius, 16% `wait` wash into `dock`, 13px/600 `fg`).
- **The home's dock (phone):** the same dock at the bottom of the sidebar, for every open request (no "here"); each card's meta line names its agent as a link (`fg2`, 600, underlined) that opens the request where it is.
- **Catch up line:** at the top of the conversation, **folded to one line by default** (an 11px/600 `subtle` label, a 13px `body` one-liner and a chevron, 36px); open (the choice is remembered), 13.5px points, at most 30% of the viewport.

### Requests tray (signature)
Questions travel to the person and sit just above the composer (where neither the Catch up / Actions pane nor its dock shows; open requests are answered there instead): a 10px-radius `surface` panel with an amber-tinted border, never more than 40% of the screen. One header line (Requests, a pager with progress dots, the kind as a micro label, the task), then the current request with no card of its own: a 13.5px/650 title, 12.5px `muted` text, choice rows (30px, 7px radius, radio ring; chosen = amber wash and border; `1`–`9` keys appear on hover or focus), and a row of ghost actions ending in Send. On wide screens it becomes a 360px right pane with a list of all open requests.

### Checklist and progress
Steps are 14px rings (`faint`), green filled when done, half-filled blue when doing (with a `now` tag), struck-through or muted text when done. Progress is a 5px bar of 2px-radius cells, one per step, colored by state on a `--v-track` grey.

## Do's and Don'ts

### Do:
- **Do** use the `--mb-*` tokens (or their Tailwind names `bg-surface`, `text-subtle`, `border-line2`…) for every color; both themes must work from the same markup.
- **Do** keep amber for what needs the person: needs-you, requests, the single primary action, focus.
- **Do** put `onaccent` text on an `accent` fill, and use `wait` / `waitfg` when amber is text.
- **Do** size type from the half-step scale (10.5–14.5px, 16px headers) in px against the 13px base.
- **Do** separate rows and list items with whitespace; show selection as a subtle rounded `rowcur` tint and hover as `rowhover` (owner decision, 2026-12-01; tokens since main 3e826ae).
- **Do** say a row's state with its status mark alone (named for screen readers and as a tooltip); leave the row's background to selection.
- **Do** let a long pane keep its heading fixed and scroll only its content (the Catch up / Actions pane pages its requests one at a time), and give a chat-like list its newest item at the bottom with a "↓ N new" pill.
- **Do** give floating things (menus, dialogs, popovers, floating panes) `--mb-shadow` and keep panes flat.
- **Do** make phone targets at least 40–44px and show hover-only controls on touch screens; keep every phone text, titles and fields included, at 14px or less (the Message Size Ceiling).
- **Do** honor `prefers-reduced-motion`: pulses, shimmers and slides stop; state still reads.

### Don't:
- **Don't** use one-sided colored side-tab accent borders (an inset left stripe on a selected, unread or highlighted row) (owner decision, 2026-12-01).
- **Don't** separate rows or list items with borders or divider lines (owner decision, 2026-12-01); lines are for pane edges and header bottoms.
- **Don't** tint a row by its state (no amber wash on a needs-you row, no blue on a working one), and don't use `rowsel` / `sel` / `raised` as a list row's fill: rows use `rowhover` and `rowcur` only.
- **Don't** put white text on Dispatch Amber or use `accent` as text color: white on amber is 1.9:1.
- **Don't** hard-code dark hexes with a `[[data-theme=light]_&]` override; add or use a token.
- **Don't** add a sixth status hue or use a status color for decoration.
- **Don't** add a step below `faint` for text, or put text under 11px: every ink step a person reads is at least 4.5:1 on `bg`, `surface` and a selected row.
- **Don't** name a status anything but `Needs you`, `Working`, `Blocked`, `Done` (no `Waiting`, `Review`, `To read`), or count what needs the person in a second unit.
- **Don't** make a recommended choice look selected, or send a one-click answer without the 5 s `Sent · Undo`.
- **Don't** add shadows to panes, cards, rows or blocks.
- **Don't** introduce rem units, web fonts or new type steps.

## Known Inconsistencies

Recorded from the shipped code on 2026-12-01 (main e786487), revised for main 3e826ae (the side-tab stripes are gone and the v3 lists are borderless; the earlier items 1, 2 and 4 are resolved or narrowed below). The tokens above give the dominant value; these are the places that disagree. Do not copy them into new work.

1. **Bordered rows remain outside the v3 lists:** settings-style rows in `Settings.tsx`, `SlackSettings.tsx`, `Hosts.tsx`, `Devices.tsx`, `Passkeys.tsx`, `Notifications.tsx`, `PushNotifications.tsx`, `CustomAgents.tsx` still use `border-b`, as do the help table (`.v-help td`) and Chief's audit table (`.v-chief-audit td`). Against the Whitespace Separates Rule. (`.v-mt`, `.v-res` and project groups were fixed in 3e826ae.)
2. **Four button systems:** `.v-btn` (6px radius, `3px 10px`, 12px, hover `rowsel`), ui.tsx `Button` (8px radius, 30/36/40px tall, 12.5–14px, hover `raised` or brightness), `.v-kbtn` (30px, 700 weight), plus `.rq-ab`/`.rq-a` (26px), `.cu-btn` (28px; 48px with a 10px radius on the phone) and the text-link buttons `.pd-link` / `.cu-linkbtn`. `.v-btn.pri` has no hover change; `Button primary` brightens.
3. **Hover/selection fills not yet on `rowhover` / `rowcur`:** list rows now use them, but `.v-sb-item` (the sidebar's Agents, Search… items) hovers and selects with `rowsel`; tag-picker options (`.v-tagpop .v-opt.sel`) and a row whose context menu is open (`[data-menu-open]`) use `rowsel`; the sidebar's status heads hover with 60% `rowsel`; `requests.css` controls hover with `raised`; ui.tsx (`MenuItem`, `Segmented`, `IconButton`) uses `sel` / `raised`. The Agents list row `.v-ag` gets its fill with no radius on the desktop (8px only on the phone), and the phone sheet's task rows `.v-mt` have no hover fill at all (only their title brightens).
4. **Three segmented controls:** `.sb-seg` (`chip` track, `surface` thumb with a `line` ring, 7/5px radii, 500 weight), `.v-seg` (bordered `surface` track, `chip` thumb, 600), ui.tsx `Segmented` (`bg` track, `sel` thumb, 9/7px, 650).
5. **Two menu implementations:** `.v-menu` (`line2` border, 8px radius, 12.5px items, hover `rowsel`) and ui.tsx `Popover`/`MenuItem` (`linestrong` border, 10px radius, 13px 32px items, hover `sel`).
6. **`.v-pchip` is defined twice with different looks:** `v3.css` (22px, 6px radius, `chip` fill) and `shell.css` (20px outlined pill, 999px). The later rule wins where both apply.
7. **Radius drift:** 16 distinct radii in the CSS (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 15px, 50%, 999px, 9999px) and arbitrary Tailwind radii (10, 9, 6, 14, 11px); cards are 8px or 10px; dialogs are 12px (`.v-dialog`) or 14px (`Modal`). Row fills (`rowhover` / `rowcur`) alone sit on three: 8px (`.sb-task`, `.sb-action`), 6px (`.sb-agent`, `.v-mt.sel`, `.rq-rv-i.cur`, `.v-res`) and none (`.v-ag`).
8. **Type drift:** 17 distinct font sizes in the CSS (8–21px) and 20 arbitrary `text-[…]` sizes in the TSX (10–34px); weights 400, 500, 600, 650, 700 and 800 all in use. On the phone everything stops at 14px since 2026-12-02 (the Message Size Ceiling; `index.css` caps the TSX's larger arbitrary sizes there).
9. **Hard-coded dark hexes with light overrides instead of tokens** in Tailwind components: `#1d1d22`, `#1f1f24` (row borders), `#141417` (notes, diff hunks), `#1c1c21` (delete dialogs), `#3a1d16`/`#fde8e2` (error toast), `#3a3a42`, `#52525b`, `#d4d4d8` and others. Scrims differ too: `Modal` `rgba(5,5,7,.6)`, `.v-overlay` `rgba(0,0,0,.35)`.
10. **Undefined tokens used through fallbacks:** `--mb-warn` (falls back to `#d29922`, Chief's notice and audit), `--mb-bg2` (`.cp-cmd`), a drop marker falling back to `#e8a33d`.
11. **Invalid shadow:** `.rq-tray { box-shadow: 0 1px 4px var(--mb-shadow) }` nests a full shadow value inside a shadow, so the declaration is dropped and the tray renders without it.
12. **Low-contrast text on fills:** `.v-convpill` sets white on `accent` (1.9:1; `onaccent` would be 9.9:1); `.v-chief-audit .o-confirm` uses `accent` as text, which stays `#f2b14a` in the light theme. (The unread badge now uses `onwork`, and `faint` text reaches 4.5:1, since the 2026-12-01 critique fixes.)
13. **Stream tokens without light values:** `--s-av-claude`, `--s-av-me`, `--s-pill` have no light override; the OpenCode and Pi avatars are hard-coded (`#3a3a42`, `#7c4dde`).
14. **Breakpoints disagree:** the layout is phone below 700px (JS `SINGLE_COLUMN_BELOW` and CSS `max-width: 699px`), but the requests tray switches at 640px.
15. **Text characters stand in for status icons:** rows mark state with Unicode glyphs in an 11px span (`?` needs you, `◌` working, `●` unread, `⏸` blocked, `↧` later, `✓` done; requests `?` question, `$` command, `!` action, `✓` approval) beside lucide SVG icons in the same rows (the goal mark, chevrons). The glyphs render differently per platform font, do not follow the icon stroke, and overload meanings: `✓` is both "done" and "approve / to confirm", `●` stands in for the status mark on an unread row.
16. ~~**Request rows colour the same kind differently**~~ (resolved 2026-12-01: rows carry no state word; marks are amber for a question, `subtle` otherwise, in the sidebar and in Actions alike).
17. ~~**The answer dock has its own shadow**~~ (resolved 2026-12-01: the dock floats over the conversation's bottom, so it keeps an edge shadow, now the `--mb-dock-edge` token with a light value, on the `dock` fill).
18. **A highlighted message tints its row amber:** `.v-msg.flat.hl` (a message opened from a link) is a 12% `accent` wash, the one row fill that is neither `rowhover` nor `rowcur` and an amber use for something that does not wait on the person (against the Row Fill Means Selected and Amber Means You rules).
