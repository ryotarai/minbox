#!/bin/sh
# Launches the built app on a simulator with launch arguments and saves a screenshot.
#   scripts/sim-shot.sh <simulator udid> <out.png> [appearance light|dark] -- [launch args…]
# e.g. scripts/sim-shot.sh $UDID /tmp/now.png dark -- -MinboxDemo YES -MinboxTab agents
# The app must be installed (xcrun simctl install <udid> build/DerivedData/Build/Products/Debug-iphonesimulator/minbox.app).
set -eu
udid=$1
out=$2
appearance=${3:-light}
shift 3
[ "${1:-}" = "--" ] && shift
wait=${SHOT_WAIT:-4}
xcrun simctl ui "$udid" appearance "$appearance"
xcrun simctl launch --terminate-running-process "$udid" "${MINBOX_BUNDLE_ID:-dev.minbox.ios}" "$@" >/dev/null
sleep "$wait"
mkdir -p "$(dirname "$out")"
xcrun simctl io "$udid" screenshot ${SHOT_DISPLAY:+--display="$SHOT_DISPLAY"} "$out" >/dev/null 2>&1
echo "$out"
