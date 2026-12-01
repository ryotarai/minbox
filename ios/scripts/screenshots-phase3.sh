#!/bin/sh
# Phase 3 screenshots in demo mode (no server): the New goal sheet, the Agents list with icon-only rows;
# then, through Phase3UITests/testScreenshots, the filter menu, the reorder mode, an agent's menu and a task's preview.
# Run from ios/ after a simulator build (build-for-testing).
#   scripts/screenshots-phase3.sh <out dir> <iphone udid> <ipad udid> [<iphone duo udid>]
set -eu
out=$1
iphone=$2
ipad=$3
duo=${4:-}
here=$(cd "$(dirname "$0")/.." && pwd)
app=$here/build/DerivedData/Build/Products/Debug-iphonesimulator/minbox.app
shot=$here/scripts/sim-shot.sh
mkdir -p "$out"
prepare() {
  xcrun simctl boot "$1" 2>/dev/null || true
  xcrun simctl bootstatus "$1" -b >/dev/null
  xcrun simctl spawn "$1" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true 2>/dev/null || true
  xcrun simctl install "$1" "$app"
}
shots() { # <udid> <name prefix>
  u=$1
  p=$2
  SHOT_WAIT=6 "$shot" "$u" "$out/$p-5-new-goal.png" dark -- -MinboxDemo YES -MinboxTab now -MinboxCompose goal
  SHOT_WAIT=6 "$shot" "$u" "$out/$p-6-agents.png" dark -- -MinboxDemo YES -MinboxTab agents
  SHOT_WAIT=6 "$shot" "$u" "$out/$p-7-agents-light.png" light -- -MinboxDemo YES -MinboxTab agents
  xcrun simctl ui "$u" appearance dark
  TEST_RUNNER_MINBOX_SHOT_DIR=$out TEST_RUNNER_MINBOX_SHOT_PREFIX=$p-8 \
    xcodebuild -scheme Minbox -destination "platform=iOS Simulator,id=$u" -derivedDataPath "$here/build/DerivedData" \
    test-without-building -only-testing:MinboxUITests/Phase3UITests/testScreenshots >/dev/null 2>&1 || echo "ui screenshots on $p: failed"
}
prepare "$iphone"
shots "$iphone" iphone
prepare "$ipad"
shots "$ipad" ipadpro13
if [ -n "$duo" ]; then
  prepare "$duo"
  SHOT_DISPLAY=${DUO_DISPLAY:-1} shots "$duo" duo-outer
fi
echo "done: $out"
