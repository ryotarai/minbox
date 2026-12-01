#!/bin/sh
# Phase 4 screenshots in demo mode: the attachment viewer for Markdown (with comments), HTML, an image,
# code with picked lines, a PDF; the Annotations panel; the Files pane and a file in it. Dark, plus the
# Markdown viewer in light. Run from ios/ after a simulator build.
#   scripts/screenshots-phase4.sh <out dir> <iphone udid> <ipad udid> [<iphone duo udid>]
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
  xcrun simctl install "$1" "$app"
}
shots() { # <udid> <prefix>
  u=$1
  p=$2
  A="-MinboxDemo YES -MinboxTab agents -MinboxShowsDetail ses_api"
  # shellcheck disable=SC2086
  {
    SHOT_WAIT=7 "$shot" "$u" "$out/$p-1-markdown.png" dark -- $A -MinboxOpenFile att_plan -MinboxViewer seed,comment
    SHOT_WAIT=7 "$shot" "$u" "$out/$p-2-markdown-light.png" light -- $A -MinboxOpenFile att_plan -MinboxViewer seed
    SHOT_WAIT=7 "$shot" "$u" "$out/$p-3-html.png" dark -- $A -MinboxOpenFile att_page
    SHOT_WAIT=7 "$shot" "$u" "$out/$p-4-image.png" dark -- $A -MinboxOpenFile att_shot
    SHOT_WAIT=7 "$shot" "$u" "$out/$p-5-code-lines.png" dark -- $A -MinboxOpenFile att_diff -MinboxViewer lines
    SHOT_WAIT=7 "$shot" "$u" "$out/$p-6-pdf.png" dark -- $A -MinboxOpenFile att_pdf
    SHOT_WAIT=8 "$shot" "$u" "$out/$p-7-annotations.png" dark -- $A -MinboxOpenFile att_plan -MinboxViewer seed,notes
    SHOT_WAIT=7 "$shot" "$u" "$out/$p-8-files.png" dark -- $A -MinboxFiles open
    SHOT_WAIT=7 "$shot" "$u" "$out/$p-9-files-file.png" dark -- $A -MinboxFiles internal/queue/backoff.go
  }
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
