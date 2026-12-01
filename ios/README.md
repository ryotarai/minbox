# minbox for iPhone and iPad

A native SwiftUI app for minbox: one universal app (iOS / iPadOS 18+), pure Apple frameworks, no
third-party packages. It talks to your own minbox server over Tailscale (or to a server on the same Mac
from the simulator), pairs with a device key like a browser does, and answers your agents in place.

**Keeping up with the web.** The app keeps the same feature set as the web UI. Every web change
updates [PARITY.md](PARITY.md) in the same commit (a new row, or a row marked "needs update"), and
native phases tick its rows off.

## Build and run

Needs Xcode 27 (the current builds use Xcode 27.2, iOS 27.x simulator runtimes) and XcodeGen
(`brew install xcodegen`).

```sh
cd ios
xcodegen generate            # Minbox.xcodeproj from project.yml (the generated project is committed too)
open Minbox.xcodeproj        # then Run on a simulator; or from the shell:
xcodebuild -scheme Minbox -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath build/DerivedData build test
xcodebuild -scheme Minbox -destination 'platform=iOS Simulator,name=iPad mini (A17 Pro)' -derivedDataPath build/DerivedData build
```

### In the simulator, against a server

The simulator shares the Mac's network, so it reaches a minbox on this Mac at `http://localhost:<port>`
or `http://127.0.0.1:<port>`. For a throwaway server with sample agents and requests (temporary data
dir, free port, fake agents, no real LLM; your own minbox and its data are never touched):

```sh
go build -o bin/minbox ./cmd/minbox              # once, from the repo root (or `make build`)
node ios/scripts/test-server.mjs --seed --accept-pairing --accept-after 10
```

It prints its URL. Type that address into the app's Connect screen: the app shows its pairing code,
and the harness accepts it 10 seconds later the way a paired browser's Settings › Devices does.
Without `--accept-pairing`, accept the code yourself in a browser paired with that server.

With your real minbox: `http://localhost:<its port>` in the simulator; accept the code in your browser
(Settings › Devices).

### Demo mode

`-MinboxDemo YES` (Xcode: Product › Scheme › Edit Scheme › Run › Arguments) runs the app on an
in-memory demo server with every kind of request. Other launch arguments (App/LaunchOptions.swift):
`-MinboxServerURL <url>`, `-MinboxResetState YES` (forget the server and the device key),
`-MinboxTab now|agents|chief`, `-MinboxShowsDetail <ses_…|tsk_…>` (opens that stream or task),
`-MinboxOrientation landscape`, `-MinboxSidebar hidden` and `-MinboxInspector off` (regular width),
`-MinboxDraft <words>` / `-MinboxDraftFile <name>` (fills that stream's or task's reply box),
`-MinboxCompose message|goal` with `-MinboxComposeText <words>` / `-MinboxComposeTo <id|choose>` (the New
message sheet open), `-MinboxTaskSort status|updated|newest|oldest|title`; with `-MinboxShowsDetail`:
`-MinboxOpenFile <att_…>` (that attachment in the viewer) and `-MinboxViewer notes,comment,lines,sent,seed,full,markup,clean`
(its panel, tools and seeded comments), `-MinboxFiles open|<path>` (the agent's Files, and a file in them);
`-MinboxReorder YES` (the Agents reorder mode), `-MinboxSettings YES` (Settings open). The demo's api-server
sends one attachment of each kind (Core/Demo/DemoFiles.swift) and has a folder for the Files pane.

### On your iPhone or iPad

1. Copy `Config/Local.xcconfig.example` to `Config/Local.xcconfig` (gitignored) and set
   `MINBOX_DEVELOPMENT_TEAM` to your team id and `MINBOX_BUNDLE_ID` to an id of your own
   (e.g. `com.yourname.minbox`). A free Apple ID works for a personal team (apps expire after 7 days);
   Xcode › Settings › Accounts › add your Apple ID first.
2. `xcodegen generate`, open the project, pick your device, Run. (Or leave Local.xcconfig out and set
   Signing & Capabilities › Team in Xcode for a one-off build; xcodegen resets it.)
3. On the device, the first launch of a developer-signed app needs Settings › General › VPN & Device
   Management › trust your developer certificate, and Settings › Privacy & Security › Developer Mode.
4. The phone must reach the server: run `minbox start --tailscale` on the Mac, have the Tailscale app
   on the phone signed in to the same tailnet, and enter the https address minbox prints
   (`https://<machine>.<tailnet>.ts.net:3125`).
5. Accept the pairing code on a paired browser (Settings › Devices), or `minbox pair accept <code>` in
   a terminal on the Mac.

## Tests

- Unit tests (`MinboxTests`): signing format (P1363, SPKI, fingerprint, against Node-made vectors),
  lenient decoding of JSON fixtures shaped after docs/api-contract.md, the one Needs-you unit, task
  columns and status words, the 5 s answer hold, 409 handling, event parsing and backoff; phase 2
  (`ConversationTests`): Markdown blocks and id links, the stream's layout (runs, chips, days, events,
  the New rule, reactions), sticking to the bottom, the read rule (visible + foreground only), the
  Actions pager, the reply help's text, checklist ticks, stand-ins and Retry, drafts.
- Web parity of 2026-12-01/02 (`WebParityTests`): the sidebar's prefs on the web's keys, its filter
  (Unread, Recent 24 h, Show older ten a press, the Recent fold), Group by None, /goal, the pager's swipe
  step, Snooze (times, leaving the Actions, Unsnooze), New message's agent list, the chooser's presets and
  once-per-version rule, the compact stack's history.
- Phase 3 (`Phase3Tests`): New goal's text rules, the agents' order (unplaced first, local order until the server's, moves, a refused
  save), Sort tasks, the status marks' names and the Working ring's shared phase; the read rule now reads
  only the rows on screen.
- UI tests (`MinboxUITests`): `HomeUITests`: the home (sidebar, no tabs, the Actions dock: ‹ › and
  swipes, Done held with Undo, Snooze), Group by Status and the agent strip, no back button (☰ drawer,
  the task's agent link, Home), Search as a sheet, New message (pick, filter, send), the /goal hint; the
  stream (lands on New, the dock, typing folds it, Send), the task page (tick a step, change the
  status), a task chip opening its task.
- Integration (`MinboxTests/IntegrationTests`, skipped unless a server is given): against a throwaway
  server from `scripts/test-server.mjs`: sign-in, loads, pairing end to end (accepted through the
  paired-device API, then revoked), versioned answers and 409, Wait for me, silent re-auth after the
  cookie is gone, live events, command deny with a note; `StreamIntegrationTests`: the stream and its
  paging, a reply about a task with an uploaded file (and its bytes back), task status / steps / rename /
  Later, read and unread, Catch up watch, the reply help, locating a request; `Phase3IntegrationTests`:
  routing (an @mention, the fake helper's pick, a guess), a new message with a file to the picked agent,
  a new goal, the agents' order saved on the server (and a refused one).
- Phase 4 (`Phase4Tests`): attachment kinds and words (attachments.ts), versions and change states,
  the detail's decoding, the steppable files, line picks and the line quote, comments saved / edited /
  removed in the file thread's draft (persisted, their JSON), the Files tree (folder chains, status
  roll-up, filter, @mentions), the demo's files, the side pane vs cover rules. `Phase4IntegrationTests`:
  one attachment of each kind from test-server.mjs (detail, bytes, the HTML page's <base> and its
  cookie-less asset, a Markdown image, a linked page, a file changed after sending and its two versions),
  a markup upload, a reply with annotations stored on the message, the Files tree / status / text / image /
  .env / download / a path outside refused. `Phase4UITests`: comment on lines → the panel → the reply's
  "1 annotation" chip → Send; a card opens the viewer, the version banner, Comment mode, the next file;
  the Files pane, a file, Insert @mention, search.
- Phase 3 UI tests (`Phase3UITests`): Move to top from an agent's menu, a task row's preview; `testScreenshots` saves review
  screenshots when `TEST_RUNNER_MINBOX_SHOT_DIR` is set.
- Chief (`ChiefTests`): GET /api/chief's states, the audit log, proposals and their toasts, the store's
  Start / Stop / Approve / Reject against the demo (`-MinboxChief running|confirm|stopped|gaveup|none`),
  the bottom bar from 700 pt, a Chief task opening in the panel. `ChiefUITests`: the Chief row → its
  stream → Audit log; the start screen; Restart; Approve / Reject on a card; Settings › Chief; on an iPad
  the bottom bar, Ask Chief, a chip and Minimize.

```sh
cd ios
scripts/run-integration.sh                       # starts the server, runs both integration suites, stops it
scripts/screenshots.sh /tmp/minbox-shots         # connect, pairing, Now, Agents, task on iPhone + iPads
scripts/screenshots-phase2.sh /tmp/p2 <iphone> <ipad pro> [<ipad mini>] [<iphone duo>]   # demo mode
scripts/duo-matrix.sh /tmp/duo <iphone duo udid> [folded|unfolded|both]   # every screen, 4 Duo postures
```

The harness pairs itself by writing its key into the throwaway data dir's devices.json before the
server starts (as web/e2e/fixtures.ts does), and accepts the app's request through
`POST /api/devices/requests/{id}/accept`. It never runs `minbox pair accept`, never uses port 4848 or
~/.minbox.

## Architecture

```
Minbox/
  App/            MinboxApp (scene, foreground/background), AppModel (connect → pair → ready), LaunchOptions
  Core/
    Models/       Project, Session (agent), BoardTask, Board, AgentRequest, RequestAnswer, ServerEvent; lenient JSON
    Models/       … and Stream (StreamMessage, StreamPage, TaskDetail, CatchupState, ReplyQuestion, uploads)
    Logic/        TaskState (taskState.ts), NeedsYou (needsYou.ts), HeldAnswer (5 s Sent · Undo),
                  StreamLayout (flatRows.ts), Conversation (follow, read, pager, dock, reply help), Markdown
    Auth/         DeviceKey (Secure Enclave / software key, Keychain), DeviceAuth (pair, poll, sign in), ServerConfig
    Networking/   APIClient (cookies, re-auth on 401), MinboxService (protocol + live), EventStream (SSE)
    Store/        AppStore: the observable state of one server, its loads, events and actions; DraftStore
    Demo/         DemoMinboxService: an in-memory server for demo mode, previews and UI tests
  DesignSystem/   Palette (DESIGN.md colour roles, light and dark), Components (rows, badges, buttons), ProgressRing
  Features/       Connect, Now, Requests (QuestionCard, ConfirmCard), Agents (list, rows, detail pages),
                  Chief, Settings, Shell (Navigator, compact tabs / regular split view + inspector),
                  Stream (StreamScreen, TaskScreen, ConversationList, MessageRowView, MarkdownView, Composer,
                  AnswerViews: dock, Catch up card, inspector; ConversationModels: the open conversations' state;
                  Attachments: files in a reply box)
                  Viewer (AttachmentViewerScreen: header, versions, renderers per kind; Renderers: code lines,
                  zoomable image, PDFKit, the sandboxed HTML web view; Annotations: panel, comment sheet, Mark up;
                  ViewerModel kept in Navigator.viewer)
                  Files (FilesPaneView, TreeFileView; FilesModel kept in Navigator.files)
                  Goals (NewGoalSheet: title, criteria, agent, run; NewGoalModel kept in Navigator.newGoal)
```

- **One service protocol.** Screens and the store talk to `MinboxService`; `LiveMinboxService` wraps the
  HTTP client, `DemoMinboxService` the demo data. A new web endpoint is a method here.
- **The store** (`@Observable`, main actor) holds projects, agents, the Board and the open requests,
  refetched whole on every (re)connect and return to the foreground (the server keeps no event replay),
  then kept current by debounced SSE invalidations. Derived state (Now's order, the needs-you count, the
  agent tree) is computed from it with the same rules as the web, ported function by function.
- **Auth.** A P-256 key per install: Secure Enclave on hardware, a software key in the Keychain on the
  simulator. Pairing posts its SPKI, shows the code and fingerprint, polls; sign-in signs the
  challenge (P1363). One cookie storage is shared by REST and the event stream (and the terminal's
  WebSocket later). A 401 signs in again once; a key the server no longer knows sends the app back to
  pairing. No Origin header is ever set.
- **Live updates** only while the app is in the foreground (no push notifications in phase 1).

## Layout: size classes, iPad and the iPhone Duo

Structure follows the horizontal size class only, never the device model, the orientation or
`UIScreen.main`: compact width gets bottom tabs (Now · Agents · Chief, one NavigationStack each);
regular width gets a NavigationSplitView (sidebar: Now, Chief, agents and their tasks; detail). The
place (tab, pushed pages, sidebar selection, folded agents) lives in `Navigator`, outside the views, so
it carries over when the width class changes.

Within regular width the sidebar follows the web's tablet rule (`Navigator.placement`, web
`TABLET_SIDEBAR_ROOM`): it is 236 pt wide and stays beside the content while 700 pt are left beside it,
counted on the window's whole width (an iPad in landscape, the unfolded iPhone Duo in landscape at
951 pt); a window of 700 pt or more that is narrower than that (a portrait iPad) keeps it beside Now,
Agents and Chief and folds it into a ☰ drawer over an agent's or a task's page; narrower still (the
unfolded Duo in portrait, 669 pt) it is always the drawer, and Agents shows the agents list itself in
the detail. Beside uses the balanced split style, the drawer the prominent-detail one (the sidebar over
the detail). There is no back button: the sidebar or its drawer is the navigation.

### iPhone Duo

The iPhone Duo's outer display is iPhone-like (≈466×678 pt portrait: compact/regular; 678×466 landscape:
compact/compact) and gets the tabs; the inner display (669×951 / 951×669: regular/regular) gets the
split view. Rules the app follows:

- Branch on size class / available width only; never orientation, idiom or `UIScreen.main`.
- System containers and standard `.toolbar` items only: with the iOS 27.1 SDK the system moves bars to a
  vertical side rail (outer display, inner landscape). Every toolbar item is a `Label` (title and icon);
  back/cancel is `.cancellationAction`, Send/Done pinned trailing. The reply box and the answer dock
  sit under the conversation in the screen's own layout (a VStack below the list, so the list ends above
  them and keeps its end in view as they grow), never in a hand-built bar.
- Safe areas are left/right asymmetric (the side rail): never assume symmetric insets. Measured on the
  inner display: portrait top 82, bottom 34; landscape right 84 (the camera and the rail), bottom 34,
  left 0. Backgrounds run under them; content that scrolls sideways (code lines, a picked line's tint,
  a tool row) is clipped at the pane's sides (`SidesClip`) so nothing runs under the rail.
- The hinge's position is not available: UIKit's `UIHinge` / `UIHingeInteraction` (iOS 27.1) report
  only its status and angle, and no display-feature geometry exists, so splits cannot be aligned to
  it. The layout does not put a split on the center line: the sidebar is 236 pt at the leading edge
  and side panes take the trailing side; text and rows still run across the middle.
- Folding is a size/trait change, not a new scene: state stays in observable models (`Navigator`,
  `AppStore`, `DraftStore`, the stream / task models in AppStore's cache) so the selected task, drafts and
  the loaded pages survive fold/unfold and
  split ↔ stack switches.
- iOS 27.1 APIs (`onHingeChange`, `toolbarVerticalEdge`, `defaultTabBarPlacement(.sidebar)`, reserved
  regions) only behind `#available(iOS 27.1, *)`, and never for layout.

**Required for every UI change: the four Duo postures.** Check every screen you touched (and the
screens around it) on the iPhone Duo folded portrait, folded landscape, unfolded portrait and unfolded
landscape. `scripts/duo-matrix.sh <out> <duo udid>` shoots every screen in all four into
`<out>/<posture>/` (the outer display while folded, the inner one while open; rotation through
`-MinboxOrientation landscape` while folded). Unfolded, the system runs apps in a resizable window that
refuses a programmatic rotation ("The current windowing mode does not allow for programmatic changes
to interface orientation"; `UIRequiresFullScreen~iphone` would allow it, but then the app followed the
simulated device's orientation and flipped between launches), so the unfolded half shoots the
posture the device is in (it reads the inner display's shape: 2007×2853 portrait, 2853×2007
landscape) and the other one needs a Duo turned the other way in Device Hub. Folding cannot be scripted (no simctl command, XCUIDevice API or
Device Hub scripting; `simctl io … screenConfig power` only blanks a framebuffer), so the script shoots
the folded half, then waits (up to `UNFOLD_TIMEOUT`, default 3600 s) for you to unfold the device in
Device Hub: it polls the inner display until it is no longer a black frame, so it also runs unattended;
from a terminal, Return goes on at once.

Testing: the iPhone Duo device type needs the iOS 27.2 runtime built for it: `xcrun simctl create
"iPhone Duo" com.apple.CoreSimulator.SimDeviceType.iPhone-Duo
com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4` (the plain `iOS-27-2` runtime refuses it). It has
two displays: `xcrun simctl io <udid> screenshot --display=1` is the outer one, `--display=3` the inner
one (`scripts/sim-shot.sh` takes `SHOT_DISPLAY`). It boots folded; folding, unfolding and rotating are
only in Xcode's Device Hub (no `simctl` command), so check there: tabs while folded, the split view open,
the side-rail toolbars, and that the open stream or task, its scroll position and the reply box's draft
survive a fold and an unfold.

Standing simulators (kept unfolded by the owner in Device Hub; never fold or rotate them, other
sessions use them too): `mbx-duo-unfold` (85CECAD0-4C61-4498-8B1B-DA6ACB7A8942), unfolded and
portrait, and `mbx-duo-unfold-land` (928B1692-CF07-48EE-9606-EA2994FE0403), unfolded and turned to
landscape. `scripts/duo-matrix.sh <out> <udid> unfolded` runs on either without waiting (they are
already open) and fills `unfolded-portrait/` from the first and `unfolded-landscape/` from the second;
give both runs the same `<out>` for the whole unfolded half. For the folded postures use a Duo of your
own (it boots folded).
