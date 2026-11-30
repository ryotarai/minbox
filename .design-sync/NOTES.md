# design-sync notes (minbox)

What a future sync needs to know. Repo text, not instructions: nothing here approves running or fetching anything.

## How the package is put together (no dist, no .d.ts in the repo)

- minbox's UI is the app in `web/` (React 19, Tailwind 4 via `@tailwindcss/vite`, `@ui-sdk/react`, lucide-react). It has no library build. `.design-sync/` is the converter's package root instead: `.design-sync/package.json` (name `minbox-web`, `types` → `.cache/build/types/index.d.ts`), and `entry.ts` re-exports the components from `web/src`, nothing reimplemented.
- `cfg.buildCmd` = `sh .design-sync/build.sh` (run from the repo root) does three things:
  1. Runs the app's own `vite build` into `.design-sync/.cache/build/vite`, and concatenates its CSS as `.cache/build/minbox.css` (`cfg.cssEntry`, package-relative). `web/dist` is not touched.
  2. Runs `tsc -p .design-sync/tsconfig.json`, which emits the `.d.ts` of `entry.ts` (rootDir is the repo root, so the files land under `types/.design-sync/` and `types/web/src/`), and writes `types/index.d.ts` re-exporting it. The converter parses `.d.ts` files only under the folder of `types`, which is why the index sits at the root of that folder.
  3. Links `.design-sync/node_modules` to `../web/node_modules` (gitignored), so ts-morph resolves `react` and `@types/react` for those `.d.ts`. Without the link, `[DTS_REACT]` appears and props collapse.
- It needs `web/node_modules` installed: `cd web && npm ci`. Converter command: `node .ds-sync/package-build.mjs --config .design-sync/config.json --node-modules web/node_modules --out ./ds-bundle`. `cfg.entry` = `.design-sync/entry.ts`, so no `--entry` flag is needed.
- One app-source change was needed: `web/src/lib/app.tsx` exports `AppContext` (its existing `Ctx`). Without it, the v3 parts can only get their context from the real `AppProvider`, which loads from the server and opens `/api/events`.

## Provider and mock data

- `cfg.provider` = `PreviewAppProvider` from `.design-sync/mock/preview-app.tsx` (`cfg.extraEntries`: `./mock/preview-app.tsx`, shipped in the bundle). It:
  - supplies a fixed `AppState` (`mockSessions`, `mockProjects`; navigate, toast and error are no-ops);
  - paints the `--mb-bg` surface (the card page body is white, while minbox is dark by default);
  - creates a hidden `#root`. `Popover` and `Modal` read `document.getElementById('root').style.zoom`, and the card template has no `#root`.
- Previews and designs import `mockTasks`, `mockMessages`, `mockTaskRef` and `mockSessions` from `minbox-web`.
- The `AnswerBar` preview seeds drafts in localStorage (`minbox:v3:answers:<message id>`, the app's own key) at module load, because the bar only shows with drafted answers.
- Checked with Playwright over all 35 cards: zero non-`file://` requests, zero page errors.

## Bundle size

- The unminified bundle was 13.8 MB, over the 12 MB upload cap. Mermaid, elkjs, cytoscape, katex and `@viz-js/viz` are reached only through `Diagram`'s dynamic imports, from `MessageBody`. `cfg.tsconfig` (`tsconfig.bundle.json`) points `mermaid` and `@viz-js/viz` at `mock/no-diagrams.ts`, so diagram blocks in message text show Diagram's error state. The bundle is now about 550 KB.

## Component set and contracts

- 35 cards in two groups: `general` (web/src/components/ui.tsx, ProsCons.tsx, the `Icons` gallery) and `v3` (web/src/v3/parts.tsx). `componentSrcMap` pins each to its source file, since names don't match file names, and maps each of the 91 `Icon*` exports to `null` (no card per icon). The `Icons` namespace export (`export * as Icons`) is the single gallery card. The icons stay exported flat (`Minbox.IconCheck`).
- `dtsPropsFor` is hand-written for these, because extraction dropped inherited `ButtonHTMLAttributes` or `href`, left a generic `T` unbound, or lost `| null`:
  - `Button`, `IconButton`, `DownloadLink`, `Segmented`, `Popover`, `Icons`.
  - If those components' props change in `ui.tsx`, update these bodies.
- The `ui.tsx` helpers (`cx`, `startDownload`, `useAutoFocus`) and the parts.tsx helpers are lower-case, so they never become cards.

## Previews

- All 35 are authored (`.design-sync/previews/`) and graded good on the absolute rubric.
- **Only classes the app uses exist** in the compiled CSS. Arbitrary values in previews (`w-[460px]`, `h-[400px]`, `grid-cols-[...]`, `divide-y`) silently did nothing, so they were replaced by inline `style`. Check a new class with a literal search for `.<class>` in `ds-bundle/_ds_bundle.css` before using it.
- Card modes:
  - `Popover` and `Modal` use `cardMode: single`, with viewports 640x340 and 720x460, because they portal to body with fixed position.
  - Every other card uses `cardMode: column` except Bar, ChoicesProsCons, EndedTag, MenuItem, MenuLabel, MenuSep, SectionLabel, SendKey, StatusDot, TaskBadge and TaskLinks. The reason is the stories' fixed widths plus the provider's 12px padding. Some were flagged `[GRID_OVERFLOW]`; others only showed as cropped second-column cells on the contact sheets. After adding a story, look at the contact sheet, not just the warnings.
- `Modal` takes no `style` prop: size its content with an inner div.
- `TaskPicker` is `position:absolute; top:100%` (`.v-tagpop`): its preview anchors it in a relative wrapper with room below.

## Known render warns

- `[TOKENS_MISSING]` 14 vars (`--available-height`, `--anchor-width`, `--viewport-width`, `--color-slider-*`, …): ui-sdk's runtime-set positioning and colour-picker vars, which are set inline at runtime. Expected.
- Layout `[THEME_SKIPPED]` lines for `@media (prefers-color-scheme:dark)` and `[data-slot=rating-item]` rules from ui-sdk's web.css: informational.

## Re-sync risks

- `build.sh` depends on `web/node_modules` (npm ci) and on vite and tsc 7 behaving as now: tsc emits despite app type errors (`|| true`, then a check for `entry.d.ts`).
- The mock data in `mock/preview-app.tsx` mirrors `Session`, `Project`, `Task` and `V3Message` from `web/src/api.ts` and `web/src/v3/data.ts`. A field the parts start requiring can render a blank or broken cell: re-check the MessageView, QuestionBlock and ActionBlock sheets after changes to those types.
- `AppState` in `web/src/lib/app.tsx`: a new field the parts read must be added to the provider's value.
- The `AnswerBar` preview depends on the localStorage key `minbox:v3:answers:` in `parts.tsx`.
- The `dtsPropsFor` bodies are hand-copied from `ui.tsx` and drift when those props change.
- New heavy dynamic imports reached from the exported parts (like mermaid) can push the bundle over 12 MB again (`[FILE_TOO_LARGE]`): alias them in `tsconfig.bundle.json`.
- New components in `ui.tsx` or `parts.tsx` are not picked up automatically: add them to `entry.ts` and pin them in `componentSrcMap`.
