#!/bin/sh
# Runs the integration tests (MinboxTests/IntegrationTests) against a throwaway minbox started by
# scripts/test-server.mjs (temporary data dir, free port, fake agents; see that file). Run from ios/.
#   scripts/run-integration.sh ['platform=iOS Simulator,name=iPhone 17']
set -eu
dest=${1:-platform=iOS Simulator,name=iPhone 17}
here=$(cd "$(dirname "$0")/.." && pwd)
state=$here/.test-server
mkdir -p "$state"
info=$state/server.json
rm -f "$info"
node "$here/scripts/test-server.mjs" --seed --out "$info" >"$state/server.log" 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true' EXIT INT TERM
for _ in $(seq 1 300); do
  [ -s "$info" ] && break
  kill -0 $pid 2>/dev/null || { cat "$state/server.log"; exit 1; }
  sleep 0.2
done
[ -s "$info" ] || { echo "test server did not start"; cat "$state/server.log"; exit 1; }
url=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$info")
key=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["harnessKey"])' "$info")
echo "test server: $url"
# xcodebuild passes TEST_RUNNER_-prefixed variables to the test process (without the prefix).
TEST_RUNNER_MINBOX_IT_URL=$url TEST_RUNNER_MINBOX_IT_KEY=$key \
  xcodebuild test -scheme Minbox -destination "$dest" -derivedDataPath "$here/build/DerivedData" \
  -only-testing:MinboxTests/IntegrationTests -only-testing:MinboxTests/StreamIntegrationTests -only-testing:MinboxTests/Phase3IntegrationTests -only-testing:MinboxTests/Phase4IntegrationTests
