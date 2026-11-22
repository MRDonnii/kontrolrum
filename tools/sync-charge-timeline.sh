#!/bin/sh
# Copies the charge plan timeline shared by the Tesla cards (Smart Home Cards, src/shared/charge-timeline.js) into
# public/vendor/, so Kontrolrum's car strip draws the plan exactly like the cards. Run after a change there.
set -e
SRC="${1:-$HOME/projects/Home Assistant/work/ha-smart-home-cards}"
DST="$(dirname "$0")/../public/vendor/charge-timeline.js"
REV=$(git -C "$SRC" log -1 --format=%h -- src/shared/charge-timeline.js)
VER=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' "$SRC/package.json" | head -1)
{ echo "// Copied from Smart Home Cards v$VER (src/shared/charge-timeline.js, $REV) by tools/sync-charge-timeline.sh – edit it there."; cat "$SRC/src/shared/charge-timeline.js"; } > "$DST"
echo "charge-timeline.js from Smart Home Cards v$VER ($REV)"
