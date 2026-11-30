---
name: minbox
description: One screen for your coding agents, their terminals and the work they do; answer them from the desk or the phone.
colors:
  # Dark theme (the default: :root in web/src/index.css). Light values follow as *-light.
  bg: "#0b0b0d"
  surface: "#111114"
  raised: "#18181c"
  overlay: "#1c1c21"
  card: "#16161a"
  sunken: "#0e0e11"
  sel: "#26262c"
  rowsel: "#1f1f25"
  chip: "#1f1f24"
  key: "#2c2c33"
  line: "#222227"
  line2: "#2c2c32"
  linestrong: "#36363d"
  fg: "#ededf0"
  fg2: "#c4c4cc"
  body: "#dcdce0"
  muted: "#a6a6b0"
  subtle: "#8b8b95"
  faint: "#6b6b75"
  accent: "#f2b14a"
  onaccent: "#1a1204"
  wait: "#f2b14a"
  waitfg: "#ffe2ad"
  work: "#82aefc"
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
  card-light: "#fbfbfc"
  sunken-light: "#f5f5f7"
  sel-light: "#e6e6eb"
  rowsel-light: "#ececf1"
  chip-light: "#ececf0"
  key-light: "#e4e4e9"
  line-light: "#e4e4e9"
  line2-light: "#dadae0"
  linestrong-light: "#c6c6ce"
  fg-light: "#17171a"
  fg2-light: "#3a3a42"
  body-light: "#26262b"
  muted-light: "#55555f"
  subtle-light: "#676772"
  faint-light: "#9a9aa4"
  wait-light: "#a35f00"
  waitfg-light: "#7a4600"
  work-light: "#2563d6"
  ok-light: "#16824e"
  danger-light: "#c2410c"
  dangerfg-light: "#8a2a07"
  dangerstrong-light: "#d9482b"
  purple-light: "#7c4dde"
  bubble-light: "#eef3fd"
  go-light: "#1f7a5a"
  new-line-light: "#d9482b"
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
    textColor: "{colors.fg2}"
    rounded: "{rounded.sm}"
    padding: "3px 6px"
    height: "26px"
    typography: "{typography.body-small}"
  row-sidebar-task-selected:
    backgroundColor: "{colors.rowsel}"
    textColor: "{colors.fg}"
  row-sidebar-task-needs:
    textColor: "{colors.waitfg}"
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
  phone-tabs:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.subtle}"
---

# Design System: minbox

<!-- Generated by /impeccable document (scan mode) on 2026-12-01 from web/src at main e786487 (v3 UI).
     The descriptive language (North Star, color names, named rules) was inferred from PRODUCT.md and the
     shipped code; it has not yet been confirmed by the owner. Values are the shipped ones. -->

## Overview

**Creative North Star: "The Quiet Dispatch Desk"**

minbox is the desk a developer keeps beside their terminals at night: several agents working at once, and one person who should only look up when they are needed. The interface is dark by default, dense and low-contrast in its chrome, with almost everything set at 11 to 13px in the system font. Panels are flat tonal layers held apart by hairlines; nothing glows, nothing is decorated. The work (an agent's stream, a task's checklist, a question) carries the page, and the chrome recedes into greys.

Color is reserved for state. Blue means an agent is working, amber means something needs the person, green means done, coral means blocked, violet means a goal. Amber is the one voice that calls out: the needs-you badges, the requests tray's rim, the primary Send, the focus ring. Everything else stays grey so that a glance down the sidebar finds the amber at once.

The same system runs on the desk and on the iPhone home-screen app. Below 700px the app stops being a shrunken desktop and becomes one screen at a time with bottom tabs, finger-sized rows and 16px inputs. A text-size setting (12–15px, default 13) zooms the whole app, so sizes are written in px against a 13px base and never in rem.

**Key Characteristics:**
- Dark-first, with a complete light theme; both are token-for-token (`[data-theme]` on `<html>`, Light / Dark / Match system).
- Dense operator UI: 13px base, 11–12.5px metadata, 26–30px rows and controls on desktop, 40–44px on the phone.
- Flat tonal layering (bg → surface → raised/overlay) with 1px lines; shadows only on things that float.
- Five status hues on a neutral grey ramp; amber is the only call to action.
- System sans (with Japanese fallbacks) and system mono; no web fonts.
- Slack-like flat message rows in streams; questions, commands and files as plain bordered blocks.
- Respects `prefers-reduced-motion`; motion is limited to small state transitions, pulses and one slide.

## Colors

A cool near-black neutral ramp with five saturated status hues, every one redefined for the light theme so it keeps its contrast.

### Primary
- **Dispatch Amber** (`accent`): the fill for the one primary action on a surface (Send, the primary `.v-btn`, onboarding's Next), the needs-you count badge, the focus ring (2px outline, 2px offset), text selection (35% mix) and search marks. It is a *fill*: text on it is always **Ember Ink** (`onaccent`), at 9.9:1. It is the same in both themes.
- **Needs-You Amber** (`wait` / `wait-light`): amber as *ink and state*: the needs-you status dot, the `Needs you` sidebar rows (a 14% `wait` wash with `waitfg` text), the requests tray rim (45% mix into `line2`), the recommended tag, links in rendered Markdown. In light theme it darkens to a burnt amber so text stays at 5:1.
- **Pale Amber Ink** (`waitfg` / `waitfg-light`): text sitting on an amber wash.

### Secondary
- **Working Blue** (`work` / `work-light`): an agent or step in progress (status dot with a pulsing ring, the half-filled checklist circle, the typing shimmer), unread markers, inline links and the selected choice in a question (`.v-kbtn.on`: blue border, 12% blue wash, blue text).

### Tertiary
- **Done Green** (`ok` / `ok-light`): completed steps and tasks, delivered marks, answered requests, the `+` of a pro.
- **Blocked Coral** (`danger` / `danger-light`) with **Coral Ink** (`dangerfg`) and **Alarm Red-Orange** (`dangerstrong`): blocked status, failures, the `−` of a con; `dangerstrong` is the fill of destructive buttons.
- **Goal Violet** (`purple` / `purple-light`): goals and their run state, approval requests, Chief's marks.

### Neutral
- **Night Desk** (`bg`): the app background behind panes; also the column under the stream header bar and inside floating Chief.
- **Panel Graphite** (`surface`): sidebar, headers, side panes, composer, flat stream background, buttons' rest fill.
- **Lifted Graphite** (`raised`) and **Overlay Graphite** (`overlay`): hover fill inside the requests tray and Tailwind components (`raised`); menus, popovers and dialogs (`overlay`).
- **Well** (`sunken`): code blocks, command lines, text fields in requests and filters.
- **Row Tint** (`rowsel`) and **Selection Grey** (`sel`): the hover and selected fill of rows and ghost buttons (`rowsel` in the v3 CSS; `sel` in ui.tsx menus and segmented controls).
- **Chip Grey** (`chip`) and **Key Grey** (`key`): chips, count badges, inline code; keyboard hints.
- **Hairline** (`line`), **Rule** (`line2`), **Strong Rule** (`linestrong`): pane edges and header bottoms; control and card borders; outlined buttons, focus-less inputs, the scrollbar thumb.
- **Ink ladder** (`fg` → `body` → `fg2` → `muted` → `subtle` → `faint`): titles and names; message text; secondary labels; descriptions; metadata; timestamps, placeholders and idle marks.
- **My Bubble** (`bubble`): the person's own message box in the (older) bubble layout.
- Avatars: **Claude Clay** (`avatar-claude`) and **Owner Blue** (`avatar-me`); OpenCode `#3a3a42`, Pi `#7c4dde`. **Go Green** (`go`) is the fill of "Allow / run" buttons on commands. **New-Line Red** (`new-line`) draws the "new since you looked" rule.
- Project hues: each project gets a hue `--h` from its id; badges use `hsl(h 35% 50% / .22)` fill and `hsl(h 60% 76%)` text (dark) or `hsl(h 45% 50% / .16)` and `hsl(h 55% 28%)` (light).

### Named Rules
**The Amber Means You Rule.** Amber marks only what waits on the person (needs-you rows and badges, requests, the primary action, focus). An agent's own state is never amber; if nothing needs the person, the screen has no amber except the focus ring.

**The Five States Rule.** Status color is a fixed vocabulary: blue working, amber needs you, coral blocked, green done, violet goal, `faint` grey idle. Do not add a sixth hue or reuse one for decoration.

**The Fill-or-Ink Rule.** `accent` is a fill and always carries `onaccent` text; amber text uses `wait` / `waitfg`, which the light theme darkens. Never put white on amber, and never use `accent` as a text color.

## Typography

**Display Font:** none distinct; the system sans serves every role.
**Body Font:** `ui-sans-serif, system-ui, -apple-system, 'Segoe UI'` with `'Hiragino Sans', 'Noto Sans JP'` fallbacks.
**Label/Mono Font:** `ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas` for code, commands, terminal, keyboard hints and agent/host tags.

**Character:** Native, unbranded and compact, like a mail client or Slack: the platform's own face at small sizes, hierarchy carried by weight (400 → 600 → 800) and ink level more than by size.

### Hierarchy
- **Display** (650, 19px, 1.3): only the onboarding card's step title (21px on the phone).
- **Headline** (600, 16px): a view's header title (agent name, task title, `agent › task`), dialogs at 15px.
- **Title** (800, 14.5px): a sender's name in a stream row and a question's title; task cards use 14px/600.
- **Body reading** (400, 14.5px, 1.55): message Markdown in the flat stream, max 720px for code blocks.
- **Body** (400, 13px, 1.45): the app's base (`.v-app`), choice labels, request text, catch-up bullets.
- **Body small** (400, 12.5px, 1.4): sidebar task titles, menu items, task summaries, request descriptions.
- **Label** (400, 12px): the workhorse metadata size: headers' second row, buttons, chips, hints.
- **Label small** (400, 11.5px): timestamps, task chips in messages, notes, sidebar second lines.
- **Overline** (600, 11px, 0.08em, written in capitals): section heads (`OPEN TASKS`, `TASKS`, catch-up heads); ui.tsx's `SectionLabel` is the same at 700 / 0.06em, uppercased by CSS.
- **Micro** (700, 10.5px, 0.05em, uppercase): a request's kind (`QUESTION`, `COMMAND`), the `NEW` divider, pills and keyboard keys (500–600).

### Named Rules
**The 13px Base Rule.** Everything is sized in px against a 13px base because the text-size setting zooms `#root` by `text_size / 13`. Do not introduce rem or viewport-based type.

**The Half-Step Rule.** The scale moves in half pixels between 10.5px and 14.5px (10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5). Pick one of these; do not add new steps.

**The 16px Field Rule.** On the phone (and touch screens) every text field is 16px so iOS never zooms on focus; pinch-zoom stays disabled.

## Layout

The desktop is a row of full-height panes: an optional projects rail, the **sidebar** (236px, draggable, `surface`), an agent's **Tasks pane** (260px, folds to a 34px strip with ⇧T), an optional **Catch up** pane (360px, `bg`), the **stream column** (flex, never narrower than 380px), and **side panes** (Terminal / Shell / Files at 300px, or "wide" at min(46vw, 760px)), each separated by a 1px `line` and a 9px invisible drag edge (21px for coarse pointers). When there is no room, panes fold to strips or float over the stream from the right (`.v-panefloat`, sliding in over 200ms). A 30px **bottom bar** runs across the window with Chief at its right end.

Inside a column: a header (`12px 18px 10px`, `surface`, bottom hairline), an optional thin bar (38px, e.g. a task's status and progress), the scrolling stream, the requests tray and the composer, both inset 18px from the column's sides. The page gutter is **18px** on desktop, 10–12px on the phone. Readable widths: messages and the Agents list cap at 720–760px, blocks and files at 560px, dialogs at 560px.

Breakpoints (JS and CSS): **phone below 700px**, **tablet 700–1099px** (two panes; ☰ brings the sidebar back), **desktop from 1100px**. On the phone the sidebar disappears; Home (the sidebar list with 40px rows and 15px agent names), Agents and Chief are bottom tabs (11px labels, safe-area padding); an agent's Tasks, Terminal, Shell and Files open as a sheet; side panes take the whole screen; the back arrow is a 44px target; the composer sticks to the bottom with a shadow. Hover-only affordances (message toolbar, row `+`, ⋮) are always shown on `hover: none`.

Spacing is a tight 2/4/6/8/12/14/18 rhythm: 1–2px between stacked rows, 6–10px between items in a line, 10px between stream items in the bubble layout and 4–7px row padding in the flat one.

### Named Rules
**The Whitespace Separates Rule.** *(Owner decision, 2026-12-01: confirmed direction.)* Rows and lists separate by whitespace, not borders or dividers. A selected row is a subtle rounded tint, never a line. Lines remain for pane edges and header bottoms only. The shipped code still has bordered rows (`.v-mt`, `.v-res`, settings rows, project groups); those are being restyled, and new work must follow the rule now.

**The One Screen on the Phone Rule.** Below 700px show one screen at a time with bottom tabs; never squeeze the desktop's panes side by side.

## Elevation & Depth

minbox is flat by default. Depth comes from tonal layering (`bg` behind, `surface` for panes, `raised`/`overlay` for anything lifted) and 1px lines. A single shadow token, `--mb-shadow`, appears only on things that float over the page: menus, popovers, dialogs, the quote button, the new-messages pill, floating panes, floating Chief, the phone's sticky composer. Rings (`0 0 0 2px`) flash briefly to point at something that just arrived.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 16px 40px rgba(0,0,0,.5)` dark / `0 16px 40px rgba(20,20,30,.18)` light, `--mb-shadow`): menus, dialogs, popovers, floating panes and Chief, pills.
- **Toolbar** (`box-shadow: 0 2px 10px rgba(0,0,0,.18)`): the hover toolbar on a stream row.
- **New pill** (`box-shadow: 0 4px 14px rgba(0,0,0,.25)`): the blue "new messages" pill.
- **Segment thumb** (`box-shadow: 0 0 0 1px var(--mb-line)`): the selected segment of the sidebar switch.
- **Arrival ring** (`box-shadow: 0 0 0 2px color-mix(in srgb, var(--mb-wait) 60%, transparent)` or `var(--mb-accent)`): the requests tray or a catch-up card flashing when something new lands (fades over 1.6s).
- **Live pulse** (`box-shadow` 0 → 6px ring of `work` at 65%, 1.4s): a working agent's dot.

### Named Rules
**The Flat Panes, Floating Menus Rule.** Panes, cards, rows and blocks have no shadow. Only an element that sits over other content gets `--mb-shadow`.

## Shapes

Gently rounded, small radii that grow with the size of the thing: 4px for keys and pills, **6px** for buttons, chips and rows (the most common value), 8px for menus, blocks, inputs and choice rows, 10px for containers (the composer, the requests tray, cards, message bubbles), 12px for dialogs and floating panels, 14px for the onboarding card and ui.tsx modals; full pills (999px) for reactions, the day divider and the new-messages pill; circles for status dots, checklist marks and radio marks. Borders are 1px; dashed borders mean "not settled" (a message waiting for its task, minbox's own events, the add-a-task button, a context message).

Status is drawn with small round marks: 8px dots (6–7px inside chips), 14–15px rings for checks and radios (filled when done or chosen, half-filled blue when doing), 5px segmented progress bars with 2px-radius cells.

### Named Rules
**The No Side-Tab Rule.** *(Owner decision, 2026-12-01: confirmed direction.)* No one-sided colored accent borders: no inset left stripe on a selected row, an unread message or a highlighted item. Show selection with a rounded tint. The shipped code still has them (`.sb-task.sel`, `.v-mt.sel`, `.v-msg.flat.hl`, the requests list's current row, `.v-msg.unr`); they are being removed. Neutral grey quote rules (a blockquote, a quoted question) are typography, not side tabs.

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
- **Style:** `chip` fill, `fg2` or `muted` ink, 6px radius, 12px text, `1px 8px` (`.v-chip`); count badges are 17px tall pills (`chip`/`muted`, or amber/onaccent for needs-you, blue for unread); `.sb-chip` and `.v-pill` are 16px, 10.5px text.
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
- **Placeholder:** `faint`.

### Navigation
- **Sidebar:** `surface`, a segmented switch (Status / Agents / Actions) on a `chip` track with a `surface` thumb, then a tree: agent rows 28px (dot at the row's left edge, 13px `fg` name, a small `faint` fold chevron right after the name, badges), task rows 26px indented one 15px step (status icon under the agent's name) (12.5px `fg2`, two lines: title and a 11.5px `subtle` summary), status heads as 11px/600 `subtle` overlines. Hover = 60% `rowsel` (mouse only); selected = `rowsel`; needs-you = amber wash with `waitfg` 600 text; unread = `fg` 600.
- **Headers:** 16px/600 title, a ‹ back control (30px; 44px on the phone), ghost icon buttons on the right; second row 12px `subtle`.
- **Tabs (in panes):** 12px `subtle` text with a 2px amber underline when on.
- **Phone tabs:** Home · Agents · Chief, icon over an 11px label, `subtle` → `fg` with a heavier stroke when on.

### Stream row (signature)
The heart of the app: a Slack-like flat row on `surface`. A 36px avatar with an 8px radius (white 800 initials on the agent's color) in a 36px gutter, then name (14.5px/800 `fg`), time (11.5px `faint`) and the task chip on one 20px line, then the body in 14.5px/1.55 Markdown. Consecutive messages from the same sender drop the avatar and show the time in the gutter on hover. Hover tints the row (`--s-hover`) and shows a floating toolbar (8px radius, Toolbar shadow) at the top right. Between rows: a day pill on a hairline, the red "new" rule, and thin 12.5px event rows with 20px round icons.

### Requests tray (signature)
Questions travel to the person and sit just above the composer: a 10px-radius `surface` panel with an amber-tinted border, never more than 40% of the screen. One header line (Requests, a pager with progress dots, the kind as a micro label, the task), then the current request with no card of its own: a 13.5px/650 title, 12.5px `muted` text, choice rows (30px, 7px radius, radio ring; chosen = amber wash and border; `1`–`9` keys appear on hover or focus), and a row of ghost actions ending in Send. On wide screens it becomes a 360px right pane with a list of all open requests.

### Checklist and progress
Steps are 14px rings (`faint`), green filled when done, half-filled blue when doing (with a `now` tag), struck-through or muted text when done. Progress is a 5px bar of 2px-radius cells, one per step, colored by state on a `--v-track` grey.

## Do's and Don'ts

### Do:
- **Do** use the `--mb-*` tokens (or their Tailwind names `bg-surface`, `text-subtle`, `border-line2`…) for every color; both themes must work from the same markup.
- **Do** keep amber for what needs the person: needs-you, requests, the single primary action, focus.
- **Do** put `onaccent` text on an `accent` fill, and use `wait` / `waitfg` when amber is text.
- **Do** size type from the half-step scale (10.5–14.5px, 16px headers) in px against the 13px base.
- **Do** separate rows and list items with whitespace; show selection as a subtle rounded `rowsel` tint (owner decision, 2026-12-01).
- **Do** give floating things (menus, dialogs, popovers, floating panes) `--mb-shadow` and keep panes flat.
- **Do** make phone targets at least 40–44px, phone text fields 16px, and show hover-only controls on touch screens.
- **Do** honor `prefers-reduced-motion`: pulses, shimmers and slides stop; state still reads.

### Don't:
- **Don't** use one-sided colored side-tab accent borders (an inset left stripe on a selected, unread or highlighted row) (owner decision, 2026-12-01).
- **Don't** separate rows or list items with borders or divider lines (owner decision, 2026-12-01); lines are for pane edges and header bottoms.
- **Don't** put white text on Dispatch Amber or use `accent` as text color: white on amber is 1.9:1.
- **Don't** hard-code dark hexes with a `[[data-theme=light]_&]` override; add or use a token.
- **Don't** add a sixth status hue or use a status color for decoration.
- **Don't** use `faint` for text a person must read: it is 3.6:1 on dark and 2.8:1 on light; keep it for timestamps, placeholders and idle marks.
- **Don't** add shadows to panes, cards, rows or blocks.
- **Don't** introduce rem units, web fonts or new type steps.

## Known Inconsistencies

Recorded from the shipped code on 2026-12-01 (main e786487). The tokens above give the dominant value; these are the places that disagree. Do not copy them into new work.

1. **Side-tab stripes still ship** (inset `box-shadow` on one side): `.sb-task.sel` and `.v-mt.sel` (2px `accent`), `.v-msg.flat.hl` (2px `accent`), the requests list's current row `.rq-side-all .rq-rv-i.cur` (2px `wait`), `.v-msg.unr .v-bd` (3px `work`). Banned by the No Side-Tab Rule; being restyled.
2. **Bordered rows still ship:** `.v-mt` (task rows) and `.v-res` (search results) have a bottom border; settings-style rows in `Settings.tsx`, `SlackSettings.tsx`, `Hosts.tsx`, `Devices.tsx`, `Passkeys.tsx`, `Notifications.tsx`, `PushNotifications.tsx`, `CustomAgents.tsx` use `border-b`; project groups (`.v-pg + .v-pg`) and the help table use lines. Against the Whitespace Separates Rule.
3. **Four button systems:** `.v-btn` (6px radius, `3px 10px`, 12px, hover `rowsel`), ui.tsx `Button` (8px radius, 30/36/40px tall, 12.5–14px, hover `raised` or brightness), `.v-kbtn` (30px, 700 weight), plus `.rq-ab`/`.rq-a` (26px) and `.cu-btn` (28px). `.v-btn.pri` has no hover change; `Button primary` brightens.
4. **Two hover/selection fills:** the v3 CSS hovers and selects with `rowsel`; `requests.css` hovers with `raised`; ui.tsx (`MenuItem`, `Segmented`, `IconButton`) uses `sel` / `raised`; the sidebar hovers with 60% `rowsel`.
5. **Three segmented controls:** `.sb-seg` (`chip` track, `surface` thumb with a `line` ring, 7/5px radii, 500 weight), `.v-seg` (bordered `surface` track, `chip` thumb, 600), ui.tsx `Segmented` (`bg` track, `sel` thumb, 9/7px, 650).
6. **Two menu implementations:** `.v-menu` (`line2` border, 8px radius, 12.5px items, hover `rowsel`) and ui.tsx `Popover`/`MenuItem` (`linestrong` border, 10px radius, 13px 32px items, hover `sel`).
7. **`.v-pchip` is defined twice with different looks:** `v3.css` (22px, 6px radius, `chip` fill) and `shell.css` (20px outlined pill, 999px). The later rule wins where both apply.
8. **Radius drift:** 16 distinct radii in the CSS (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 15px, 50%, 999px, 9999px) and arbitrary Tailwind radii (10, 9, 6, 14, 11px); cards are 8px or 10px; dialogs are 12px (`.v-dialog`) or 14px (`Modal`).
9. **Type drift:** 17 distinct font sizes in the CSS (8–21px) and 20 arbitrary `text-[…]` sizes in the TSX (10–34px); weights 400, 500, 600, 650, 700 and 800 all in use.
10. **Hard-coded dark hexes with light overrides instead of tokens** in Tailwind components: `#1d1d22`, `#1f1f24` (row borders), `#141417` (notes, diff hunks), `#1c1c21` (delete dialogs), `#3a1d16`/`#fde8e2` (error toast), `#3a3a42`, `#52525b`, `#d4d4d8` and others. Scrims differ too: `Modal` `rgba(5,5,7,.6)`, `.v-overlay` `rgba(0,0,0,.35)`.
11. **Undefined tokens used through fallbacks:** `--mb-warn` (falls back to `#d29922`, Chief's notice and audit), `--mb-bg2` (`.cp-cmd`), a drop marker falling back to `#e8a33d`.
12. **Invalid shadow:** `.rq-tray { box-shadow: 0 1px 4px var(--mb-shadow) }` nests a full shadow value inside a shadow, so the declaration is dropped and the tray renders without it.
13. **Low-contrast text on fills:** `.v-convpill` sets white on `accent` (1.9:1; `onaccent` would be 9.9:1); `.v-badge.u` sets white on dark `work` (2.2:1); `.v-route-auto` and `.v-chief-audit .o-confirm` use `accent` as text, which stays `#f2b14a` in the light theme.
14. **`faint` carries readable text** (68 CSS uses: timestamps, hints, empty states, placeholders) at 3.6:1 on dark `surface` and 2.8:1 on light: below WCAG AA for small text.
15. **Stream tokens without light values:** `--s-av-claude`, `--s-av-me`, `--s-pill` have no light override; the OpenCode and Pi avatars are hard-coded (`#3a3a42`, `#7c4dde`).
16. **Breakpoints disagree:** the layout is phone below 700px (JS `SINGLE_COLUMN_BELOW` and CSS `max-width: 699px`), but the requests tray switches at 640px and the 16px-field rule at 767px.
