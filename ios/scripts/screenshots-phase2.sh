#!/bin/sh
# Phase 2 screenshots in demo mode (no server): the stream, the task view, the reply box with a file,
# the reply help, the answer dock (compact), and the split view with the Catch up / Actions inspector
# (regular). Run from ios/ after a simulator build.
#   scripts/screenshots-phase2.sh <out dir> <iphone udid> <ipad pro udid> [ipad mini udid] [iphone duo udid]
set -eu
out=$1
iphone=$2
pro=$3
mini=${4:-}
duo=${5:-}
here=$(cd "$(dirname "$0")/.." && pwd)
app=$here/build/DerivedData/Build/Products/Debug-iphonesimulator/minbox.app
shot=$here/scripts/sim-shot.sh
mkdir -p "$out"
prepare() {
  xcrun simctl boot "$1" 2>/dev/null || true
  xcrun simctl bootstatus "$1" -b >/dev/null
  xcrun simctl install "$1" "$app"
}
demo="-MinboxDemo YES -MinboxTab agents"

prepare "$iphone"
SHOT_WAIT=6 "$shot" "$iphone" "$out/iphone-1-stream-dock.png" dark -- $demo -MinboxShowsDetail ses_api
SHOT_WAIT=6 "$shot" "$iphone" "$out/iphone-2-stream-light.png" light -- $demo -MinboxShowsDetail ses_api
SHOT_WAIT=6 "$shot" "$iphone" "$out/iphone-3-task.png" dark -- $demo -MinboxShowsDetail tsk_backoff
SHOT_WAIT=6 "$shot" "$iphone" "$out/iphone-4-composer-attachment.png" dark -- $demo -MinboxShowsDetail ses_web -MinboxDraft "Approved. Here is the mock for the rename field." -MinboxDraftFile "rename-field.png"
SHOT_WAIT=6 "$shot" "$iphone" "$out/iphone-5-help-me-reply.png" dark -- $demo -MinboxShowsDetail ses_docs

prepare "$pro"
SHOT_WAIT=8 "$shot" "$pro" "$out/ipadpro13-1-split-inspector.png" dark -- $demo -MinboxShowsDetail ses_api -MinboxSidebar hidden
SHOT_WAIT=8 "$shot" "$pro" "$out/ipadpro13-2-task-inspector.png" dark -- $demo -MinboxShowsDetail tsk_login -MinboxSidebar hidden
SHOT_WAIT=8 "$shot" "$pro" "$out/ipadpro13-3-split-sidebar-dock.png" dark -- $demo -MinboxShowsDetail ses_api
SHOT_WAIT=8 "$shot" "$pro" "$out/ipadpro13-4-light.png" light -- $demo -MinboxShowsDetail tsk_login -MinboxSidebar hidden

if [ -n "$mini" ]; then
  prepare "$mini"
  SHOT_WAIT=8 "$shot" "$mini" "$out/ipadmini-1-stream.png" dark -- $demo -MinboxShowsDetail ses_api
fi
if [ -n "$duo" ]; then
  prepare "$duo"
  SHOT_DISPLAY=${DUO_DISPLAY:-1} SHOT_WAIT=8 "$shot" "$duo" "$out/duo-1-now.png" dark -- -MinboxDemo YES -MinboxTab now
  SHOT_DISPLAY=${DUO_DISPLAY:-1} SHOT_WAIT=8 "$shot" "$duo" "$out/duo-2-agents.png" dark -- -MinboxDemo YES -MinboxTab agents
  SHOT_DISPLAY=${DUO_DISPLAY:-1} SHOT_WAIT=8 "$shot" "$duo" "$out/duo-3-stream.png" dark -- $demo -MinboxShowsDetail ses_api
  SHOT_DISPLAY=${DUO_DISPLAY:-1} SHOT_WAIT=8 "$shot" "$duo" "$out/duo-4-task.png" dark -- $demo -MinboxShowsDetail tsk_backoff
fi
echo "done: $out"
