// Indstillinger (1.103.0): the menu of six groups, its rights, deep links and search (public/settings-menu.js), and what the
// page does with it (public/app.js and the /ny/ modules): every old tab still lands, nothing that was set up in the
// service's side panel is left there, and the scattered places are gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MENU, OLD_TABS, menuFor, resolve, search, hashOf, segmentOf, defaultPath, typedFields } from '../public/settings-menu.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, 'public', f), 'utf8');

test('six groups in the agreed order, with the agreed sections', () => {
  assert.deepEqual(MENU.map((g) => g.label), ['Min konto', 'Udseende', 'Hjemmet', 'Tjenester', 'Personer og adgang', 'System']);
  const secs = Object.fromEntries(MENU.map((g) => [g.id, g.sections.map((s) => s.label)]));
  assert.deepEqual(secs.konto, ['Profil og login', 'Mine enheder', 'Denne skærm']);
  assert.deepEqual(secs.udseende, ['Tema og visning', 'Min forside']);
  assert.deepEqual(secs.hjemmet, ['Home Assistant', 'Overblik', 'Kameraer', 'Energi og elpris', 'Bil og opladning', 'Rum og styring', 'Musik']);
  assert.deepEqual(secs.tjenester, ['Tjenester', 'Topmenu', 'Grupper']);
  assert.deepEqual(secs.adgang, ['Brugere', 'Alle enheder', 'Adgang for programmer']);
  assert.deepEqual(secs.system, ['Advarsler', 'Spørg huset', 'Opdateringer', 'Installation', 'Avanceret', 'Om Kontrolrum']);
  // every section draws something in app.js
  const app = read('app.js');
  const body = app.slice(app.indexOf('function setBody(r)'), app.indexOf('function renderModal(tab)'));
  for (const g of MENU) for (const s of g.sections) if (s.tab !== 'about') assert.match(body, new RegExp(`case '${s.tab}'`), `${g.id}/${s.id}`);
});

test('rights as in 1.102: a user sees Min konto, Udseende and Om – nothing of the house', () => {
  const user = menuFor(false);
  assert.deepEqual(user.map((g) => g.id), ['konto', 'udseende', 'system']);
  assert.deepEqual(user.find((g) => g.id === 'system').sections.map((s) => s.id), ['om']);
  // a path the user may not see falls back to Profil og login
  for (const p of ['hjemmet/ha', 'tjenester/tjenester/sonarr/api', 'adgang/brugere', 'system/opdateringer', 'ha', 'services', 'notify', 'monitor']) {
    assert.equal(resolve(p, false).path, 'konto/profil', p);
  }
  assert.equal(resolve('system/om', false).path, 'system/om');
  assert.equal(resolve('devices', false).path, 'konto/enheder');
  assert.equal(resolve('devices', true).path, 'adgang/enheder');
  // the admin sees all six with every section
  assert.equal(menuFor(true).length, 6);
  assert.equal(menuFor(true).flatMap((g) => g.sections).length, MENU.flatMap((g) => g.sections).length);
  assert.equal(defaultPath(true), 'hjemmet/ha');
  assert.equal(defaultPath(false), 'konto/profil');
});

test('deep links: every old tab lands on its section, services and users can be named, a field is passed on', () => {
  for (const [old, now] of Object.entries(OLD_TABS)) assert.equal(resolve(old, true).path, now, old);
  assert.equal(resolve('', true), null, 'empty = the list (phones)');
  assert.equal(resolve('#indstillinger', true), null);
  assert.deepEqual(resolve('#indstillinger/hjemmet/energi', true), { group: 'hjemmet', section: 'energi', path: 'hjemmet/energi', tab: 'energy' });
  assert.equal(resolve('hjemmet/kameraer/camFallback', true).field, 'camFallback');
  // tjenester/<service>/<segment> (short) and the long form
  for (const p of ['tjenester/sonarr/api', 'tjenester/tjenester/sonarr/api', 'tjenester/sonarr/nogler']) {
    const r = resolve(p, true);
    assert.equal(r.path, 'tjenester/tjenester', p); assert.equal(r.service, 'sonarr', p); assert.equal(r.seg, 'api', p);
  }
  assert.equal(resolve('tjenester/topmenu', true).path, 'tjenester/topmenu');
  assert.equal(resolve('tjenester/sonarr/maaling', true).seg, 'measure');
  assert.equal(resolve('tjenester/sonarr/ukendt', true).seg, undefined);
  assert.equal(resolve('adgang/brugere/u1', true).user, 'u1');
  assert.equal(resolve('ukendt/noget', true).path, 'hjemmet/ha');
  assert.equal(resolve('hjemmet/ukendt', true).path, 'hjemmet/ha', 'an unknown section = the group\'s first');
  assert.equal(hashOf('hjemmet/energi'), '#indstillinger/hjemmet/energi');
  assert.equal(segmentOf('Visning'), 'view');
});

test('search: field names, sections by their words, services and users – the latter only for administrators', () => {
  const services = [{ id: 'sonarr', name: 'Sonarr' }, { id: 'kamera-nvr', name: 'Kamera NVR' }];
  const users = [{ id: 'u1', name: 'Gæst Eksempel', username: 'gaest' }];
  const kam = search('kamera', { admin: true, services, users });
  assert.ok(kam.some((h) => h.kind === 'section' && h.path === 'hjemmet/kameraer'));
  assert.ok(kam.some((h) => h.kind === 'section' && h.path === 'konto/skaerm'), 'Denne skærm has the word kamera');
  assert.ok(kam.some((h) => h.kind === 'field' && h.path === 'hjemmet/kameraer/camFallback'));
  assert.ok(kam.some((h) => h.kind === 'service' && h.path === 'tjenester/tjenester/kamera-nvr'));
  assert.ok(kam.findIndex((h) => h.kind === 'section') < kam.findIndex((h) => h.kind === 'field'), 'sections first');
  assert.ok(search('github token', { admin: true }).some((h) => h.path === 'system/opdateringer/token'));
  assert.ok(search('api-nøgle', { admin: true }).some((h) => h.path === 'tjenester/tjenester'));
  assert.ok(search('ELPRIS', { admin: true }).some((h) => h.path === 'hjemmet/energi/price'), 'case does not matter');
  assert.deepEqual(search('gæst', { admin: true, users }).map((h) => h.path), ['adgang/brugere/u1']);
  assert.deepEqual(search('sonarr', { admin: false, services }), [], 'a user gets no services');
  assert.deepEqual(search('elpris', { admin: false }), [], 'nor the house');
  assert.ok(search('tema', { admin: false }).some((h) => h.path === 'udseende/tema'));
  assert.deepEqual(search('   ', { admin: true }), []);
});

test('the page: one theme place, no Overvågning tab, Spørg huset in System, camera choice per screen in Denne skærm', () => {
  const app = read('app.js');
  const nav = read('ny/js/nav.js');
  const styring = read('ny/js/styring.js');
  // theme: Udseende only (the account menu and Min konto had one, Om had one)
  const acct = nav.slice(nav.indexOf('function acctHtml()'), nav.indexOf('// Live data must not rebuild'));
  assert.ok(!acct.includes('data-set-theme'), 'the account menu has no theme row');
  assert.match(acct, /row\('data-cg="settings"', IC\.gear, 'Indstillinger'\)/, 'Indstillinger for everybody');
  assert.equal((app.match(/data-set-theme="auto"/g) || []).length, 1);
  assert.doesNotMatch(app.slice(app.indexOf("case 'account':"), app.indexOf("case 'screen':")), /toggle-theme/);
  // Styring's view: a link to Udseende, the choice itself is in Indstillinger
  assert.ok(!styring.includes('class="st-viewsw"'));
  assert.match(styring, /data-settings="udseende\/tema\/styring"/);
  assert.match(styring, /tab === 'udseende\/tema'\) settingsField\(\)/);
  // the Overvågning tab is gone; its flag is the chip "Overvåges ikke" and the switch in the panel
  assert.ok(!app.includes("['monitor', 'Overvågning']"));
  assert.match(app, /\['unmon', 'Overvåges ikke'/);
  assert.match(app, /\['key', 'Mangler nøgle'/);
  // Spørg huset left Beskeder (now Advarsler, without any phone notifications)
  const warn = app.slice(app.indexOf('function renderWarningsTab'), app.indexOf('// ---------- clicks, forms and live events for the tool pages'));
  assert.ok(warn.length > 100);
  assert.doesNotMatch(warn, /data-form="ask"/);
  assert.doesNotMatch(app, /data-form="notify"|renderNotifyTab|Send også beskeder til telefonen|\/api\/x\/notify/);
  assert.match(app, /case 'ask':\s*\n\s*return `<form class="form" data-form="ask">/);
  // the camera: no Autoskift switch on Overblik, no fixed-camera stars in the Kameraer window
  assert.ok(!read('ny/index.html').includes('heroCamAuto'));
  assert.ok(!app.includes('data-camfb'));
  assert.match(app, /data-settings="konto\/skaerm\/camPin"/);
  // the dead reference "Indstillinger → Energi" is a link now
  assert.ok(!read('ny/js/tools-house.js').includes('Sensorerne vælges under Indstillinger → Energi.'));
  assert.ok(!app.includes('Indstillinger → Energi (settings.energy)'));
});

test('the side panel keeps only its status and the row to Indstillinger (administrators); the panel has the six segments', () => {
  const app = read('app.js');
  const forms = app.slice(app.indexOf('function renderDrawerForms()'), app.indexOf('// ---------- Indstillinger → Tjenester (1.101.0'));
  for (const gone of ['data-form="secrets"', 'data-form="login"', 'data-form="logintype"', 'serviceForm(', 'Rediger tjeneste']) assert.ok(!forms.includes(gone), gone);
  assert.match(forms, /if \(isAdminUser\(\)\) \{\s*parts\.push\(`<button type="button" class="d-setrow" data-action="sa-from-drawer"/);
  assert.match(forms, /Indstillinger for \$\{esc\(svc\.name\)\}/);
  const live = app.slice(app.indexOf('function renderDrawerLive('), app.indexOf('function drawerSetSummary('));
  assert.ok(!live.includes('fav-toggle') && !live.includes('toggle-monitor'));
  // the card's star stays as a shortcut
  assert.match(read('ny/js/services.js'), /class="fav-btn /);
  const panel = app.slice(app.indexOf('function saPanel()'), app.indexOf('function saHtml()'));
  for (const seg of ['general', 'api', 'login', 'view', 'measure', 'adv']) assert.match(panel, new RegExp(`data-seg="${seg}"`), seg);
  for (const name of ['name="key.', 'name="adapter"', 'name="probe"', 'name="hacard"', 'name="links"', '${saLoginPart(svc)}', "tg('monitor'", "tg('fav'"]) assert.ok(panel.includes(name), name);
  assert.ok(!panel.includes('sa-drawer'));
  // keys: a password field that never gets a value, only the "gemt" mark
  assert.match(panel, /<input name="key\.\$\{esc\(f\.key\)\}" type="\$\{f\.secret \? 'password' : 'text'\}" autocomplete="off" spellcheck="false" placeholder=/);
});

test('trin 3: the settings that only lived in settings.json are found by the search and drawn in their section', () => {
  // the first hit is the section or a field in it
  const first = (q) => search(q, { admin: true })[0]?.path.split('/').slice(0, 2).join('/');
  assert.equal(first('standardhøjttaler'), 'hjemmet/musik');
  assert.equal(first('glemte containere'), 'system/advarsler');
  assert.equal(first('ignorerede'), 'system/advarsler');
  assert.equal(first('skjulte rum'), 'hjemmet/rum');
  assert.equal(first('elpriskort'), 'hjemmet/energi');
  assert.equal(first('cloudflare'), 'system/avanceret');
  assert.ok(search('face id', { admin: true }).some((h) => h.path === 'system/avanceret/passkeys'));
  assert.ok(search('familiens', { admin: true }).some((h) => h.path === 'hjemmet/ha/familyHa'));
  assert.equal(search('cloudflare', { admin: false }).length, 0, 'not for a user');
  // every block the menu names is drawn, and nothing says "settings.json"/"en kommende version" any more
  const app = read('app.js');
  for (const k of ['energy', 'priceCard', 'camWhen', 'heat', 'intervals', 'health', 'backups', 'cloudflare', 'widget', 'passkeys', 'familyHaItems']) assert.match(app, new RegExp(`setAdv\\('${k}'`), k);
  for (const n of ['home.hideAreas', 'home.name', 'music.defaultPlayer', 'priceCard.config', 'overview.camWhen', 'familyHa.items', 'passkeyHosts', 'appDomain']) assert.ok(app.includes(`'${n}'`) || app.includes(`"${n}"`), n);
  const body = app.slice(app.indexOf('function setBody(r)'), app.indexOf('function renderModal(tab)'));
  assert.doesNotMatch(app.slice(app.indexOf('function overviewHtml'), app.indexOf('function setBody(r)')) + body, /kommende version|indtil videre (i settings\.json|på siden Drift)/);
  // the family's tokens are set in Indstillinger only: the Drift page links there
  assert.doesNotMatch(app, /data-fh-token=/);
  assert.match(app, /data-settings="hjemmet\/ha\/fh-/);
});

test('Tjenester: what is typed in another segment while "Gem og test" waits survives the redraw; what was saved comes from the server', () => {
  const f = (name, value, initial, kind = 'text') => ({ name, kind, value, initial });
  // typed after the save was sent (another segment): kept; sent and saved: not kept; a saved key: emptied as before
  const saved = { name: 'Ny', url: 'http://a/', 'key.apiKey': 'hemmelig', note: '' };
  const fields = [f('name', 'Ny', 'Gammel'), f('url', 'http://a/', 'http://a/'), f('key.apiKey', 'hemmelig', ''), f('note', 'skrevet imens', ''), f('container', 'app', 'gammel'), f('kuma', 'x', 'x'),
    f('group', 'medier', 'hjem', 'select'), { name: 'color', kind: 'radio', value: 'red', checked: true, initialChecked: false }, { name: 'color', kind: 'radio', value: 'blue', checked: false, initialChecked: true },
    { name: 'flag', kind: 'check', checked: true, initialChecked: false }];
  assert.deepEqual(typedFields(fields, saved), { note: 'skrevet imens', container: 'app', group: 'medier', color: 'red', flag: true });
  // a redraw from the live stream (nothing saved): everything that differs from the drawn value is kept
  assert.deepEqual(typedFields(fields), { name: 'Ny', 'key.apiKey': 'hemmelig', note: 'skrevet imens', container: 'app', group: 'medier', color: 'red', flag: true });
  assert.deepEqual(typedFields([]), {});
  // the page: "Gem og test" no longer empties the whole form, and the panel's redraw keeps what is typed
  const app = read('app.js');
  const save = app.slice(app.indexOf('async function saSave(form)'), app.indexOf('async function saAction('));
  assert.doesNotMatch(save, /form\.reset\(\)/);
  assert.match(save, /S\.sa\.saved = sent/);
  assert.match(app, /const kept = saTyped\(p\); p\.dataset\.seg = S\.sa\.seg; p\.innerHTML = saPanel\(\); saRestore\(p, kept\);/);
  // a new address asks before a stored login follows (the server's 409 keepLogin), wherever an address is saved
  assert.match(save, /apiKeep\(`\/api\/services\/\$\{svc\.id\}`/);
  for (const k of ["kind === 'ha-urls'", "kind === 'edit'", "action === 'set-reset'"]) { const i = app.indexOf(k); assert.match(app.slice(i, i + 400), /apiKeep\(/, k); }
});
