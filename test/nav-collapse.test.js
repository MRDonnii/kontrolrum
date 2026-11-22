// The folding side menu (the owner's rule for all his apps: AI-Workspace Faelles-design/sammenklappelig-menu.md). Kontrolrum's
// only desktop side menu is Indstillinger's list (the shell is a top bar): the pure helpers in public/nav-collapse.js, the
// inline script that applies the saved choice before the first paint (it must read the key the same way), and the
// markup/CSS the rule asks for.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  NAV_KEY, SETTINGS_MIN, readCollapsed, writeCollapsed, isToggleShortcut, isTypingTarget, collapseScope, toggleLabel, railLabel, railCount,
} from '../public/nav-collapse.js';

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const store = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};

test('readCollapsed: the saved choice under kontrolrum.nav.collapsed, else null', () => {
  assert.equal(NAV_KEY, 'kontrolrum.nav.collapsed');
  assert.equal(readCollapsed(store()), null);
  assert.equal(readCollapsed(store({ [NAV_KEY]: '1' })), true);
  assert.equal(readCollapsed(store({ [NAV_KEY]: '0' })), false);
  assert.equal(readCollapsed(store({ [NAV_KEY]: 'true' })), true);
  assert.equal(readCollapsed(store({ [NAV_KEY]: 'false' })), false);
  assert.equal(readCollapsed(store({ [NAV_KEY]: 'nonsense' })), null);
  assert.equal(readCollapsed(store({ 'kr-side': 'collapsed' })), null, 'the retired classic page\'s key is not carried over');
  assert.equal(readCollapsed(null), null);
  assert.equal(readCollapsed({ getItem() { throw new Error('private'); } }), null);
});

test('writeCollapsed: "1" / "0"; a throwing storage is survived', () => {
  const s = store();
  assert.equal(writeCollapsed(s, true), true);
  assert.equal(s.m.get(NAV_KEY), '1');
  assert.equal(readCollapsed(s), true);
  writeCollapsed(s, false);
  assert.equal(s.m.get(NAV_KEY), '0');
  assert.equal(readCollapsed(s), false);
  assert.equal(writeCollapsed({ setItem() { throw new Error('quota'); } }, true), false);
});

test('isToggleShortcut: Ctrl+B and ⌘B only', () => {
  assert.equal(isToggleShortcut({ key: 'b', ctrlKey: true }), true);
  assert.equal(isToggleShortcut({ key: 'B', ctrlKey: true }), true); // caps lock
  assert.equal(isToggleShortcut({ key: 'b', metaKey: true }), true);
  assert.equal(isToggleShortcut({ code: 'KeyB', ctrlKey: true }), true);
  assert.equal(isToggleShortcut({ key: 'b' }), false);
  assert.equal(isToggleShortcut({ key: 'b', ctrlKey: true, shiftKey: true }), false); // bookmarks bar
  assert.equal(isToggleShortcut({ key: 'b', ctrlKey: true, altKey: true }), false);
  assert.equal(isToggleShortcut({ key: 'k', ctrlKey: true }), false);
  assert.equal(isToggleShortcut(null), false);
});

test('isTypingTarget: text fields keep the key, buttons and checkboxes do not', () => {
  assert.equal(isTypingTarget(null), false);
  assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'search' }), true);
  assert.equal(isTypingTarget({ tagName: 'INPUT' }), true);
  assert.equal(isTypingTarget({ tagName: 'input', type: 'password' }), true);
  assert.equal(isTypingTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTypingTarget({ tagName: 'SELECT' }), true);
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'range' }), false);
  assert.equal(isTypingTarget({ tagName: 'BUTTON' }), false);
  assert.equal(isTypingTarget({ tagName: 'BODY' }), false);
});

test('collapseScope: the key acts only while the list is on screen', () => {
  assert.equal(SETTINGS_MIN, 1000);
  assert.equal(collapseScope({ width: 1400, settingsOpen: true }), true);
  assert.equal(collapseScope({ width: 1000, settingsOpen: true }), true);
  assert.equal(collapseScope({ width: 999, settingsOpen: true }), false); // phone/tablet list: unchanged
  assert.equal(collapseScope({ width: 1400, settingsOpen: false }), false); // the top bar: nothing to fold, the browser keeps Ctrl+B
  assert.equal(collapseScope({ width: 1400, settingsOpen: true, locked: true }), false);
  assert.equal(collapseScope(), false);
});

test('labels: the toggle text and the rail\'s names and counters', () => {
  assert.equal(toggleLabel(false), 'Klap menuen sammen');
  assert.equal(toggleLabel(true), 'Fold menuen ud');
  assert.equal(railLabel('Min konto'), 'Min konto');
  assert.equal(railLabel('Tjenester', { count: 3 }), 'Tjenester – 3 kræver opmærksomhed');
  assert.equal(railLabel('Hjemmet', { dot: true }), 'Hjemmet – kræver opmærksomhed');
  assert.equal(railLabel('Hjemmet', { count: 0 }), 'Hjemmet');
  assert.equal(railLabel('Opdate­ringer'), 'Opdateringer'); // a soft hyphen is not read out
  assert.equal(railCount(0), '');
  assert.equal(railCount(null), '');
  assert.equal(railCount(7), '7');
  assert.equal(railCount(140), '99+');
});

test('the page applies the saved choice before the first paint, read like readCollapsed', () => {
  const html = read('ny/index.html');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length, 'an inline script in <head>');
  for (const ls of [{}, { [NAV_KEY]: '1' }, { [NAV_KEY]: '0' }, { [NAV_KEY]: 'true' }, { [NAV_KEY]: 'x' }, { 'kr-side': 'collapsed' }]) {
    const cls = new Set();
    const ctx = {
      localStorage: { getItem: (k) => (k in ls ? ls[k] : null) },
      location: { pathname: '/ny/', search: '', hash: '' },
      document: { cookie: '', documentElement: { classList: { add: (c) => cls.add(c) }, dataset: {} }, getElementById: () => ({ setAttribute() {} }) },
      window: { matchMedia: () => ({ matches: false }) },
    };
    vm.createContext(ctx);
    for (const s of scripts) vm.runInContext(s, ctx);
    assert.equal(cls.has('kr-nav-collapsed'), readCollapsed(store(ls)) === true, JSON.stringify(ls));
  }
});

test('CSS: a 64 px rail on wide screens only, a 150–200 ms transition, none with reduced motion', () => {
  const css = read('ny/css/overlays.css');
  const at = css.indexOf('#modal .set-qbtn,#modal .set-collapse,#modal .set-subs,#modal .set-gb{display:none}');
  assert.ok(at > 0, 'the extra controls are hidden by default (phones keep their list unchanged)');
  const block = css.slice(at);
  const wide = block.slice(block.indexOf('@media (min-width:1000px){'));
  assert.match(wide, /html\.kr-nav-collapsed #modal \.set\{grid-template-columns:64px minmax\(0,1fr\)\}/);
  assert.match(wide, /html\.nav-anim #modal \.set\{transition:grid-template-columns \.18s/);
  assert.match(wide, /html\.kr-nav-collapsed #modal \.set-subs\{display:flex/);
  assert.match(block, /@media \(prefers-reduced-motion:reduce\)\{html\.nav-anim #modal \.set,html\.nav-anim #modal \.set-collapse svg\{transition:none\}\}/);
});

test('app.js: the toggle at the bottom of the list, Ctrl+B before the shell\'s own keys, sections still reachable', () => {
  const js = read('app.js');
  assert.match(js, /from '\.\/nav-collapse\.js'/);
  assert.match(js, /if \(navCollapseKey\(e\)\) return;\n\s*if \(X\.keydown && X\.keydown\(e\)\) return;/);
  const nav = js.slice(js.indexOf('function setNavHtml('), js.indexOf('function setSubsHtml('));
  assert.ok(nav.indexOf('data-navcollapse') > nav.indexOf('id="setList"'), 'the toggle comes after the list');
  assert.match(nav, /aria-expanded="\$\{!folded\}"/);
  assert.match(js, /\$\{setSubsHtml\(group, r\)\}/, 'folded, the open group\'s sections are tabs under the title');
  assert.match(read('sw.js'), /'\/nav-collapse\.js'/, 'the service worker keeps the new module with the shell');
});
