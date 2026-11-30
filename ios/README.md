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
`-MinboxTab now|agents|chief`, `-MinboxShowsDetail <ses_…|tsk_…>`, `-MinboxOrientation landscape`.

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
  columns and status words, the 5 s answer hold, 409 handling, event parsing and backoff.
- UI tests (`MinboxUITests`): Now in demo mode (Undo, then a held answer goes), the Agents tab.
- Integration (`MinboxTests/IntegrationTests`, skipped unless a server is given): against a throwaway
  server from `scripts/test-server.mjs`: sign-in, loads, pairing end to end (accepted through the
  paired-device API, then revoked), versioned answers and 409, Wait for me, silent re-auth after the
  cookie is gone, live events, command deny with a note.

```sh
cd ios
scripts/run-integration.sh                       # starts the server, runs IntegrationTests, stops it
scripts/screenshots.sh /tmp/minbox-shots         # connect, pairing, Now, Agents, task on iPhone + iPads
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
    Logic/        TaskState (taskState.ts), NeedsYou (needsYou.ts), HeldAnswer (5 s Sent · Undo)
    Auth/         DeviceKey (Secure Enclave / software key, Keychain), DeviceAuth (pair, poll, sign in), ServerConfig
    Networking/   APIClient (cookies, re-auth on 401), MinboxService (protocol + live), EventStream (SSE)
    Store/        AppStore: the observable state of one server, its loads, events and actions
    Demo/         DemoMinboxService: an in-memory server for demo mode, previews and UI tests
  DesignSystem/   Palette (DESIGN.md colour roles, light and dark), Components (rows, badges, buttons)
  Features/       Connect, Now, Requests (QuestionCard, ConfirmCard), Agents (list, rows, detail pages),
                  Chief, Settings, Shell (Navigator, compact tabs / regular split view)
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

### iPhone Duo

The iPhone Duo's outer display is iPhone-like (≈466×678 pt portrait: compact/regular; 678×466 landscape:
compact/compact) and gets the tabs; the inner display (669×951 / 951×669: regular/regular) gets the
split view. Rules the app follows:

- Branch on size class / available width only; never orientation, idiom or `UIScreen.main`.
- System containers and standard `.toolbar` items only: with the iOS 27.1 SDK the system moves bars to a
  vertical side rail (outer display, inner landscape). Every toolbar item is a `Label` (title and icon);
  back/cancel is `.cancellationAction`, Send/Done pinned trailing. Composers (phase 2) go in
  `safeAreaInset`, not hand-built bars.
- Safe areas are left/right asymmetric (the side rail): never assume symmetric insets.
- Folding is a size/trait change, not a new scene: state stays in observable models (`Navigator`,
  `AppStore`, drafts in phase 2) so the selected task, drafts and scroll position survive fold/unfold and
  split ↔ stack switches.
- iOS 27.1 APIs (`onHingeChange`, `toolbarVerticalEdge`, `defaultTabBarPlacement(.sidebar)`, reserved
  regions) only behind `#available(iOS 27.1, *)`, and never for layout.

Testing: Xcode 27.2 lists the "iPhone Duo" device type, but it needs an iOS 27.1+ simulator runtime
(this Mac has iOS 27.0 only, and `simctl create` refuses the pairing). Install it in Xcode › Settings ›
Components (iOS 27.2 Simulator), then create the device in Xcode's Device Hub (+ › iPhone › iPhone Duo)
or `xcrun simctl create "iPhone Duo" com.apple.CoreSimulator.SimDeviceType.iPhone-Duo
com.apple.CoreSimulator.SimRuntime.iOS-27-2`, and use the Device Hub's fold / open / rotate buttons:
check tabs folded, the split view open, the side-rail toolbars, and that the open task survives a fold.
Until then: iPhone 17 (compact), iPad mini and iPad Pro (regular), and resizable iPad windows.
