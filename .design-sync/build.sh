#!/bin/sh
# design-sync's buildCmd (run from the repo root): the inputs the converter reads from .design-sync/.
#  1. The app's own vite build (Tailwind 4 compiled, every component stylesheet) into .cache/build/vite;
#     its CSS concatenated as .cache/build/minbox.css (cfg.cssEntry). web/dist is left alone.
#  2. The .d.ts of entry.ts (the props contracts) with the repo's tsc into .cache/build/types.
set -e
root=$(pwd)
out="$root/.design-sync/.cache/build"
rm -rf "$out"
mkdir -p "$out"
(cd web && ./node_modules/.bin/vite build --outDir "$out/vite" --emptyOutDir --logLevel warn)
cat "$out"/vite/assets/*.css > "$out/minbox.css"
# tsc reports the app's own type errors but still emits; only a missing entry .d.ts fails the build.
web/node_modules/.bin/tsc -p .design-sync/tsconfig.json || true
test -f "$out/types/.design-sync/entry.d.ts"
# The converter parses the .d.ts tree under the folder of package.json's "types": an index at the root.
echo "export * from './.design-sync/entry';" > "$out/types/index.d.ts"
# ts-morph resolves react, lucide-react… for those .d.ts from .design-sync/node_modules (gitignored).
ln -sfn ../web/node_modules .design-sync/node_modules
echo "build.sh: $(ls "$out"/vite/assets/*.css | wc -l | tr -d ' ') css file(s), $(find "$out/types" -name '*.d.ts' | wc -l | tr -d ' ') .d.ts"
