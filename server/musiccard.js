// The music card for the "Musik" page (ha-music-card from Smart Home Cards) is part of Kontrolrum since 1.101.0: it is
// served from the copy in the image (public/vendor/ha-music-card + public/vendor/shared/keep-scroll.js, written by
// tools/sync-music-card.sh before a Kontrolrum release) and is updated only when Kontrolrum itself is updated.
// 1.99.0–1.100.x fetched released cards from GitHub into DATA_DIR/music-card (versions/<X.Y.Z>/, active.json). This only
// removes that folder, and only when it holds nothing but what that code wrote; anything else and it is left alone.
import fs from 'node:fs';
import path from 'node:path';

const KNOWN = /^(versions|active\.json|\.active\.json\.[A-Za-z0-9.]+\.tmp|\.dl-[0-9A-Za-z.+-]+)$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.-]{1,40})?$/;

/** Removes DATA_DIR/music-card left by 1.99.0–1.100.x. Returns true when it was removed. Never follows a symlink. */
export function removeOldMusicCard(dir, log = (m) => console.log(m)) {
  try {
    const st = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!st || !st.isDirectory()) return false;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      if (!KNOWN.test(e.name) || e.isSymbolicLink()) return false;
      if (e.name === 'versions') {
        if (!e.isDirectory()) return false;
        for (const v of fs.readdirSync(path.join(dir, 'versions'), { withFileTypes: true })) {
          if (!v.isDirectory() || v.isSymbolicLink() || !VERSION.test(v.name)) return false;
        }
      }
    }
    fs.rmSync(dir, { recursive: true, force: true });
    log(`Musikkort: den gamle mappe ${dir} er fjernet – kortet følger nu med Kontrolrum`);
    return true;
  } catch (e) {
    log(`Musikkort: kunne ikke fjerne ${dir}: ${e.message}`);
    return false;
  }
}
