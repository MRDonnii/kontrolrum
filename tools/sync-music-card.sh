#!/bin/sh
# Copies the music player card ha-music-card (Smart Home Cards, src/cards/ha-music-card + src/cards/shared/keep-scroll.js)
# into public/vendor/, so Kontrolrum's "Musik" page is exactly the card from Home Assistant. The files are copied
# unchanged (the card's own "../shared/keep-scroll.js" import works because of the folder layout); Kontrolrum feeds it
# a "hass" stand-in (public/music.js). Since 1.101.0 this copy IS the card: it is served as is and updated only with
# Kontrolrum, so run this before a Kontrolrum release to take a new card in (test/musiccard.test.js checks the result).
set -e
SRC="${1:-$HOME/projects/Home Assistant/work/ha-smart-home-cards}"
[ -d "$SRC/src/cards/ha-music-card" ] || SRC="$HOME/.local/share/cards-wt"
DST="$(dirname "$0")/../public/vendor"
REV=$(git -C "$SRC" log -1 --format=%h -- src/cards/ha-music-card src/cards/shared/keep-scroll.js)
VER=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' "$SRC/package.json" | head -1)
mkdir -p "$DST/ha-music-card" "$DST/shared"
for f in "$SRC"/src/cards/ha-music-card/*.js; do
  { echo "// Copied from Smart Home Cards v$VER (src/cards/ha-music-card/$(basename "$f"), $REV) by tools/sync-music-card.sh – edit it there."; cat "$f"; } > "$DST/ha-music-card/$(basename "$f")"
done
{ echo "// Copied from Smart Home Cards v$VER (src/cards/shared/keep-scroll.js, $REV) by tools/sync-music-card.sh – edit it there."; cat "$SRC/src/cards/shared/keep-scroll.js"; } > "$DST/shared/keep-scroll.js"
echo "ha-music-card from Smart Home Cards v$VER ($REV)"
