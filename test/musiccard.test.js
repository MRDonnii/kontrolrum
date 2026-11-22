// server/musiccard.js: since 1.101.0 the music card is part of Kontrolrum (public/vendor). All that is left is removing the
// folder 1.99.0–1.100.x downloaded cards into (DATA_DIR/music-card) – only when it holds nothing but what that code wrote.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeOldMusicCard } from '../server/musiccard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kr-mc-'));
const quiet = () => {};
function oldLayout(data) {
  const dir = path.join(data, 'music-card');
  const v = path.join(dir, 'versions', '0.5.276');
  fs.mkdirSync(path.join(v, 'ha-music-card'), { recursive: true });
  fs.mkdirSync(path.join(v, 'shared'), { recursive: true });
  fs.writeFileSync(path.join(v, 'ha-music-card', 'ha-music-card.js'), 'export const x = 1;\n');
  fs.writeFileSync(path.join(v, 'shared', 'keep-scroll.js'), 'export const k = 1;\n');
  fs.writeFileSync(path.join(v, 'manifest.json'), '{}');
  fs.writeFileSync(path.join(dir, 'active.json'), '{"version":"0.5.276"}');
  fs.mkdirSync(path.join(dir, '.dl-0.5.277-abc123'));
  return dir;
}

test('the folder left by 1.99.0–1.100.x is removed, and nothing next to it', () => {
  const data = tmp();
  try {
    const dir = oldLayout(data);
    fs.writeFileSync(path.join(data, 'services.json'), '[]');
    assert.equal(removeOldMusicCard(dir, quiet), true);
    assert.equal(fs.existsSync(dir), false);
    assert.equal(fs.readFileSync(path.join(data, 'services.json'), 'utf8'), '[]');
    assert.equal(removeOldMusicCard(dir, quiet), false, 'nothing to do the next time');
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});

test('a folder with anything unexpected in it is left alone', () => {
  const data = tmp();
  try {
    const a = oldLayout(path.join(data, 'a'));
    fs.writeFileSync(path.join(a, 'notes.txt'), 'mine');
    assert.equal(removeOldMusicCard(a, quiet), false);
    assert.equal(fs.readFileSync(path.join(a, 'notes.txt'), 'utf8'), 'mine');

    const b = oldLayout(path.join(data, 'b'));
    fs.mkdirSync(path.join(b, 'versions', 'not-a-version'));
    assert.equal(removeOldMusicCard(b, quiet), false);
    assert.ok(fs.existsSync(path.join(b, 'active.json')));

    // a symlink is never followed or removed
    const target = path.join(data, 'elsewhere');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'keep.txt'), 'x');
    fs.symlinkSync(target, path.join(data, 'link'));
    assert.equal(removeOldMusicCard(path.join(data, 'link'), quiet), false);
    const c = oldLayout(path.join(data, 'c'));
    fs.symlinkSync(target, path.join(c, 'versions', '0.5.277'));
    assert.equal(removeOldMusicCard(c, quiet), false);
    assert.equal(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'x');

    // a file instead of a folder, and no folder at all
    fs.writeFileSync(path.join(data, 'file'), 'x');
    assert.equal(removeOldMusicCard(path.join(data, 'file'), quiet), false);
    assert.equal(removeOldMusicCard(path.join(data, 'missing'), quiet), false);
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});

test('the copy in the image is the whole card: every file has the sync header of one version, and imports stay inside', () => {
  const vendor = path.join(ROOT, 'public', 'vendor');
  const card = fs.readdirSync(path.join(vendor, 'ha-music-card')).filter((f) => f.endsWith('.js')).map((f) => `ha-music-card/${f}`);
  assert.ok(card.includes('ha-music-card/ha-music-card.js'));
  const versions = new Set();
  for (const rel of [...card, 'shared/keep-scroll.js']) {
    const text = fs.readFileSync(path.join(vendor, rel), 'utf8');
    const m = text.split('\n', 1)[0].match(/^\/\/ Copied from Smart Home Cards v(\d+\.\d+\.\d+) \(src\/cards\/[\w/.-]+, [0-9a-f]{7,}\) by tools\/sync-music-card\.sh/);
    assert.ok(m, `${rel} has the header of tools/sync-music-card.sh`);
    versions.add(m[1]);
    for (const [, spec] of text.matchAll(/\bimport\s*(?:[^'"()]*?\bfrom\s*)?["']([^"']+)["']/g)) {
      assert.match(spec, /^\.\.?\//, `${rel} imports only relative files (${spec})`);
      const resolved = path.relative(vendor, path.resolve(path.dirname(path.join(vendor, rel)), spec));
      assert.ok(card.includes(resolved) || resolved === 'shared/keep-scroll.js', `${rel}: ${spec} is part of the copy`);
    }
  }
  assert.equal(versions.size, 1, 'all files from one Smart Home Cards version');
  assert.match(fs.readFileSync(path.join(vendor, 'ha-music-card', 'ha-music-card.js'), 'utf8'), /recentlyPlayed/);
});
