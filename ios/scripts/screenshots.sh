#!/bin/sh
# Screenshots of the app against a throwaway seeded minbox (scripts/test-server.mjs): the connect
# screen, the pairing code (accepted by the harness 10 s later, as a paired browser would), Now,
# Agents and a task, on an iPhone (portrait and landscape) and two iPads. Run from ios/ after a
# simulator build (xcodebuild … -derivedDataPath build/DerivedData build).
#   scripts/screenshots.sh <out dir> [iphone udid] [ipad mini udid] [ipad pro udid]
set -eu
out=$1
here=$(cd "$(dirname "$0")/.." && pwd)
udid_of() { xcrun simctl list devices available | grep -F "$1 (" | head -1 | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/'; }
iphone=${2:-$(udid_of "iPhone 17")}
mini=${3:-$(udid_of "iPad mini (A17 Pro)")}
pro=${4:-$(udid_of "iPad Pro 13-inch (M5)")}
app=$here/build/DerivedData/Build/Products/Debug-iphonesimulator/minbox.app
shot=$here/scripts/sim-shot.sh
mkdir -p "$out" "$here/.test-server"
info=$here/.test-server/shots.json
rm -f "$info"
node "$here/scripts/test-server.mjs" --seed --accept-pairing --accept-after 10 --out "$info" >"$here/.test-server/shots.log" 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true' EXIT INT TERM
for _ in $(seq 1 300); do [ -s "$info" ] && break; sleep 0.2; done
url=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$info")
task=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["tasks"]["login"])' "$info")
echo "server $url"

prepare() {
  xcrun simctl boot "$1" 2>/dev/null || true
  xcrun simctl bootstatus "$1" -b >/dev/null
  xcrun simctl install "$1" "$app"
}

# One device: connect, pairing, (accepted) Now, then Agents and a task.
device() {
  udid=$1
  name=$2
  prepare "$udid"
  "$shot" "$udid" "$out/$name-1-connect.png" dark -- -MinboxResetState YES
  SHOT_WAIT=4 "$shot" "$udid" "$out/$name-2-pairing.png" dark -- -MinboxResetState YES -MinboxServerURL "$url"
  sleep 12
  xcrun simctl io "$udid" screenshot "$out/$name-3-now.png" >/dev/null 2>&1
  SHOT_WAIT=5 "$shot" "$udid" "$out/$name-4-now-light.png" light -- -MinboxServerURL "$url"
  SHOT_WAIT=5 "$shot" "$udid" "$out/$name-5-agents.png" dark -- -MinboxServerURL "$url" -MinboxTab agents
  SHOT_WAIT=5 "$shot" "$udid" "$out/$name-6-task.png" dark -- -MinboxServerURL "$url" -MinboxTab agents -MinboxShowsDetail "$task"
}

device "$iphone" iphone17
SHOT_WAIT=6 "$shot" "$iphone" "$out/iphone17-7-now-landscape.png" dark -- -MinboxServerURL "$url" -MinboxOrientation landscape
SHOT_WAIT=6 "$shot" "$iphone" "$out/iphone17-8-agents-landscape.png" dark -- -MinboxServerURL "$url" -MinboxTab agents -MinboxOrientation landscape
xcrun simctl terminate "$iphone" dev.minbox.ios 2>/dev/null || true
device "$mini" ipadmini
device "$pro" ipadpro13
SHOT_WAIT=6 "$shot" "$pro" "$out/ipadpro13-7-task-landscape.png" dark -- -MinboxServerURL "$url" -MinboxTab agents -MinboxShowsDetail "$task" -MinboxOrientation landscape
echo "done: $out"
