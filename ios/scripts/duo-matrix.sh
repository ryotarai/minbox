#!/bin/sh
# Every screen of the app on the iPhone Duo in its four postures (the owner's rule for every UI change):
# folded portrait, folded landscape (the outer display, compact width), unfolded portrait, unfolded
# landscape (the inner display, regular width). Screenshots land in <out>/<posture>/<nn-screen>.png, taken
# from the display that is on (outer: --display=1 when folded; inner: --display=3 when unfolded), and
# <out>/index.txt lists them. Run from ios/ after a simulator build (`xcodebuild … build`).
#
#   scripts/duo-matrix.sh <out dir> <iphone duo udid> [folded|unfolded|both]
#
# Rotation is automated while folded: each screen is launched with `-MinboxOrientation landscape` for
# folded landscape. Unfolded it is not: the inner display runs apps in a resizable window, which refuses
# a programmatic rotation ("The current windowing mode does not allow for programmatic changes to
# interface orientation"), so the unfolded half shoots the posture the device is in, read from the inner
# display's shape (2007×2853 portrait, 2853×2007 landscape), and the other posture needs a Duo turned the
# other way in Device Hub. The owner keeps two open: mbx-duo-unfold (portrait) and mbx-duo-unfold-land
# (landscape); run 'unfolded' on each with the same <out> (index.txt is appended to). Folding is not
# automated either: no simctl command, XCUIDevice API or CoreSimulator CLI folds the simulator
# (`simctl io … screenConfig power` only blanks a framebuffer; checked on Xcode 27.2), and Device Hub
# has no scripting dictionary. So before the unfolded half the script waits for a person to unfold the
# device in Device Hub (the device's fold button). It notices the unfold by itself: the inner display
# (--display=3) has the same size folded and unfolded (2007×2853) but is a black frame while folded, so
# it polls that display's screenshot until the PNG is no longer the black one (UNFOLD_TIMEOUT seconds,
# default 3600; 0 = no polling). From a terminal, Return also goes on at once. A throwaway minbox
# (test-server.mjs) serves the Pairing screen; every other screen runs on the in-memory demo
# (-MinboxDemo YES).
set -eu
out=$1
udid=$2
which=${3:-both}
here=$(cd "$(dirname "$0")/.." && pwd)
app=$here/build/DerivedData/Build/Products/Debug-iphonesimulator/minbox.app
wait=${SHOT_WAIT:-6}
mkdir -p "$out"

xcrun simctl boot "$udid" 2>/dev/null || true
xcrun simctl bootstatus "$udid" -b >/dev/null
xcrun simctl install "$udid" "$app"
xcrun simctl ui "$udid" appearance dark
bundle=${MINBOX_BUNDLE_ID:-dev.minbox.ios}
prefs=$(xcrun simctl get_app_container "$udid" "$bundle" data)/Library/Preferences/$bundle

# The Pairing screen needs a server that does not accept the code (yet).
mkdir -p "$here/.test-server"
info=$here/.test-server/duo.json
rm -f "$info"
node "$here/scripts/test-server.mjs" --accept-pairing --accept-after 100000 --out "$info" >"$here/.test-server/duo.log" 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true' EXIT INT TERM
for _ in $(seq 1 300); do [ -s "$info" ] && break; sleep 0.2; done
url=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$info")

D="-MinboxDemo;YES"
# name|launch arguments, separated by ";" (so values may hold spaces)
screens() {
  cat <<EOF
01-connect|-MinboxDemo;NO;-MinboxResetState;YES
02-pairing|-MinboxDemo;NO;-MinboxResetState;YES;-MinboxServerURL;$url
03-home|$D
04-home-status-compact|$D;-v3SbGroup;status;-v3SbDensity;compact
04b-home-none|$D;-v3SbGroup;all
04c-home-recent-off|$D;-v3SbNoRecent;YES
10-drawer|$D;-MinboxShowsDetail;tsk_login;-MinboxDrawer;YES
11-search|$D;-MinboxSearch;YES
05-agents-reorder|$D;-MinboxReorder;YES
06-stream-dock|$D;-MinboxShowsDetail;ses_api
07-stream-inspector-off|$D;-MinboxShowsDetail;ses_api;-MinboxInspector;off
08-task|$D;-MinboxShowsDetail;tsk_login
09-composer-file-help|$D;-MinboxShowsDetail;ses_web;-MinboxDraft;Looks good, ship it;-MinboxDraftFile;screenshot.png
12-new-message|$D;-MinboxCompose;message
12b-new-message-to|$D;-MinboxCompose;message;-MinboxComposeTo;ses_web
12c-goal-draft|$D;-MinboxShowsDetail;ses_web;-MinboxDraft;/goal The login page loads in under a second on 3G
28-sidebar-chooser|$D;-MinboxChooser;YES
13-viewer-markdown|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_plan;-MinboxViewer;seed
14-viewer-markdown-comment|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_plan;-MinboxViewer;seed,comment
15-viewer-code-lines|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_diff;-MinboxViewer;lines
16-viewer-json|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_json
17-viewer-html|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_page
18-viewer-image|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_shot
19-viewer-image-markup|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_shot;-MinboxViewer;markup
20-viewer-pdf|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_pdf
21-viewer-mermaid|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_flow
22-annotations|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_plan;-MinboxViewer;seed,notes
23-viewer-full-screen|$D;-MinboxShowsDetail;ses_api;-MinboxOpenFile;att_diff;-MinboxViewer;full
24-files|$D;-MinboxShowsDetail;ses_api;-MinboxFiles;open
25-files-file|$D;-MinboxShowsDetail;ses_api;-MinboxFiles;internal/queue/backoff.go
26-settings|$D;-MinboxSettings;YES
27-chief|$D;-MinboxTab;chief;-MinboxChief;none
29-chief-stream|$D;-MinboxShowsDetail;ses_chief
30-chief-confirm|$D;-MinboxShowsDetail;ses_chief;-MinboxChief;confirm
31-chief-proposal|$D;-MinboxShowsDetail;tsk_backoff
32-chief-audit|$D;-MinboxShowsDetail;ses_chief;-MinboxChiefAudit;YES
33-chief-gave-up|$D;-MinboxShowsDetail;ses_chief;-MinboxChief;gaveup
34-chief-panel|$D;-MinboxShowsDetail;ses_api;-MinboxChiefPanel;open
35-chief-panel-task|$D;-MinboxChiefPanel;task
36-chief-via|$D;-MinboxShowsDetail;ses_docs
EOF
}

shoot() { # <posture> <display> <landscape 0|1>
  posture=$1
  display=$2
  landscape=$3
  dir=$out/$posture
  mkdir -p "$dir"
  screens | while IFS='|' read -r name args; do
    [ -n "${ONLY:-}" ] && case "$name" in $ONLY) ;; *) continue ;; esac
    [ "$landscape" = 1 ] && args="$args;-MinboxOrientation;landscape"
    old=$IFS
    IFS=';'
    # shellcheck disable=SC2086
    set -- $args
    IFS=$old
    # Each screen starts clean: no drafts, file comments or split-view column state left by the screen
    # before (the app keeps them in its UserDefaults, which the demo shares).
    xcrun simctl terminate "$udid" "$bundle" >/dev/null 2>&1 || true
    xcrun simctl spawn "$udid" defaults delete "$prefs" >/dev/null 2>&1 || true
    xcrun simctl launch "$udid" "$bundle" "$@" >/dev/null
    sleep "$wait"
    xcrun simctl io "$udid" screenshot --display="$display" "$dir/$name.png" >/dev/null 2>&1 || echo "  (no picture of $name on display $display)"
    echo "$posture/$name.png" >>"$out/index.txt"
  done
}

# A run of the unfolded half alone adds to the index (the other posture comes from another Duo).
[ "$which" = unfolded ] || : >"$out/index.txt"
if [ "$which" != unfolded ]; then
  echo "Folded (outer display). The Duo boots folded; if it is open, fold it in Device Hub first."
  shoot folded-portrait 1 0
  shoot folded-landscape 1 1
fi
unfolded() { # the inner display shows something (its black frame is a 106 KB PNG; any picture is bigger)
  f=$out/.inner-probe.png
  xcrun simctl io "$udid" screenshot --display=3 "$f" >/dev/null 2>&1 || return 1
  size=$(wc -c <"$f" | tr -d ' ')
  rm -f "$f"
  [ "$size" -gt "${UNFOLD_MIN_BYTES:-130000}" ]
}

wait_unfold() { # polls the inner display; Return on a terminal skips the wait
  timeout=${UNFOLD_TIMEOUT:-3600}
  if [ "$timeout" = 0 ]; then # no polling: Return only (the old behaviour)
    printf 'Unfold the iPhone Duo in Device Hub (its fold button), then press Return… '
    read -r _ </dev/tty
    return 0
  fi
  if unfolded; then echo "The iPhone Duo is unfolded."; return 0; fi
  echo "Unfold the iPhone Duo in Device Hub (its fold button). Waiting up to ${timeout}s for the inner display${tty:+; or press Return}…"
  start=$(date +%s)
  while [ $(($(date +%s) - start)) -lt "$timeout" ]; do
    if [ -n "$tty" ]; then
      # shellcheck disable=SC2162
      if read -t 5 _ </dev/tty 2>/dev/null; then return 0; fi
    else
      sleep 5
    fi
    if unfolded; then echo "Unfolded; letting the device settle."; sleep 5; return 0; fi
  done
  return 1
}

if [ "$which" != folded ]; then
  tty=
  [ -t 0 ] && tty=1
  if [ "${UNFOLD_TIMEOUT:-3600}" = 0 ] && [ -z "$tty" ]; then
    echo "UNFOLD_TIMEOUT=0 and no terminal: skipping the unfolded postures." >&2
  elif wait_unfold; then
    f=$out/.inner-shape.png
    xcrun simctl io "$udid" screenshot --display=3 "$f" >/dev/null 2>&1
    w=$(sips -g pixelWidth "$f" | awk '/pixelWidth/ {print $2}')
    h=$(sips -g pixelHeight "$f" | awk '/pixelHeight/ {print $2}')
    rm -f "$f"
    if [ "$w" -gt "$h" ]; then
      shoot unfolded-landscape 3 0
      echo "Unfolded landscape done; unfolded portrait needs a Duo held upright in Device Hub (mbx-duo-unfold)."
    else
      shoot unfolded-portrait 3 0
      echo "Unfolded portrait done; unfolded landscape needs a Duo turned in Device Hub (mbx-duo-unfold-land)."
    fi
  else
    echo "The iPhone Duo was not unfolded within ${UNFOLD_TIMEOUT:-3600}s: no unfolded postures. Unfold it in Device Hub and run again with 'unfolded'." >&2
  fi
fi
echo "done: $out (index.txt lists $(wc -l <"$out/index.txt" | tr -d ' ') screenshots)"
