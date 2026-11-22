// Phones and tablets (1.23.0): the home-screen app (PWA) files, the phone/tablet markup, and a guard that keeps the
// wall/desk screens and desktops (>= 1280 px) unchanged: phone/tablet CSS may only live under max-width 1279 px or less.
// The browser side (no sideways scroll, navigation reachable, touch sizes) is tools/responsive-check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const pngSize = (f) => { const b = fs.readFileSync(path.join(PUB, f)); assert.equal(b.toString('latin1', 1, 4), 'PNG', `${f} is a PNG`); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test('index.html: viewport, home screen and theme colour', () => {
  const html = read('index.html');
  const vp = html.match(/<meta name="viewport" content="([^"]+)"/)[1];
  assert.match(vp, /width=device-width/);
  assert.match(vp, /viewport-fit=cover/);
  assert.doesNotMatch(vp, /user-scalable=no|maximum-scale=1\b/, 'zoom stays possible');
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png\?v=\d+">/);
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">/);
  assert.match(html, /<meta name="theme-color" content="#0a0c11" id="themeColor">/);
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  assert.deepEqual(pngSize('apple-touch-icon.png'), [180, 180]);
});

test('manifest: standalone with PNG and maskable icons that exist', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.id, '/');
  assert.equal(m.scope, '/');
  assert.equal(m.start_url, '/');
  const png = m.icons.filter((i) => i.type === 'image/png');
  for (const i of png) {
    const [w, h] = pngSize(i.src.replace(/^\//, '').replace(/\?.*$/, ''));
    assert.equal(`${w}x${h}`, i.sizes, `${i.src} is ${i.sizes}`);
  }
  assert.ok(png.some((i) => i.sizes === '192x192' && i.purpose === 'any'));
  assert.ok(png.some((i) => i.sizes === '512x512' && i.purpose === 'any'));
  assert.ok(png.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
});

test('phone/tablet markup: top bar, tab bar, swipe row and both search fields', () => {
  const html = read('index.html');
  for (const id of ['mbar', 'msearch', 'msearchBtn', 'mUserBtn', 'mSettingsBtn', 'barChips', 'tabBar', 'navScrim', 'search', 'sideNav']) assert.match(html, new RegExp(`id="${id}"`), `#${id}`);
  assert.match(html, /class="hero-cards"/);
  const app = read('app.js');
  for (const fn of ['renderTabBar', 'setNavOpen', 'setQuery', 'tapTip']) assert.match(app, new RegExp(`function ${fn}\\(`), fn);
});

test('desktop guard: no new media queries reach >= 1280 px', () => {
  const css = read('styles.css');
  const queries = [...css.matchAll(/@media([^{]+)\{/g)].map((m) => m[1].trim().replace(/\s+/g, ' '));
  // Queries that can match at >= 1280 px. These are the desktop/wall-screen layers (and the iPhone-only input size,
  // touch-only arrow and standalone status bar strip, which change no layout).
  const allowed = new Set([
    '(max-width: 1280px)', '(max-width: 1559px)', '(max-width: 1599px)', '(max-width: 1899px)',
    '(min-width: 1280px)', '(min-width: 1360px)', '(min-width: 1600px)', '(min-width: 2200px)',
    '(orientation: portrait) and (min-width: 700px)', '(orientation: portrait) and (min-width: 1300px)',
    '(prefers-reduced-motion: reduce)', '(hover: none)', '(display-mode: standalone)',
  ]);
  for (const q of queries) {
    const max = q.match(/max-width: (\d+)px/);
    if (max && Number(max[1]) < 1280) continue; // phones/tablets only
    assert.ok(allowed.has(q), `@media ${q} can change the >= 1280 px layout`);
  }
  // Exactly one inclusive 1280 rule (the old hero rule); new phone/tablet rules use 1279.
  assert.equal(queries.filter((q) => q === '(max-width: 1280px)').length, 1);
  // The phone/tablet chrome is hidden outside its media queries.
  assert.match(css, /\.mbar, \.tabbar, \.nav-scrim \{ display: none; \}/);
  assert.match(css, /\.hero-cards, \.cl-stats \{ display: contents; \}/);
});

test('inputs are >= 16 px on phones/tablets and on iOS (no zoom on focus)', () => {
  const css = read('styles.css');
  assert.match(css, /@supports \(-webkit-touch-callout: none\) \{\s*\.field input, \.field select, \.field textarea, \.search input, \.mu-search \{ font-size: 16px; \}/);
  assert.match(css, /\.search input, \.field input, \.field select, \.field textarea, \.mu-search \{ font-size: 16px; \}/);
});

// A new icon keeps the old file names, and browsers keep icons a day (max-age=86400) and installed apps keep theirs
// until the manifest changes. Every reference therefore carries the same ?v=N, which must be raised with each new icon.
test('app icons: every reference carries one shared version, and the files exist', () => {
  const ICON = /\/(favicon\.svg|apple-touch-icon\.png|icon-192\.png|icon-512\.png|icon-maskable-512\.png)(\?v=\d+)?(?=["'\s])/g;
  const versions = new Set();
  for (const f of ['index.html', 'ny/index.html', 'offline.html', 'app.js', 'manifest.webmanifest', 'ny/manifest.webmanifest']) {
    for (const [ref, name, v] of read(f).matchAll(ICON)) {
      assert.ok(v, `${f}: ${ref} has no ?v= (an installed app would keep the old icon)`);
      assert.ok(fs.existsSync(path.join(PUB, name)), `${f}: ${name} exists`);
      versions.add(v);
    }
  }
  assert.equal(versions.size, 1, `one icon version everywhere, found ${[...versions].join(', ')}`);
  for (const f of ['manifest.webmanifest', 'ny/manifest.webmanifest']) assert.ok(JSON.parse(read(f)).id, `${f} keeps its id`);
  assert.match(read('sw.js'), /cache: 'reload'/, 'the service worker fetches its shell past the HTTP cache');
});
