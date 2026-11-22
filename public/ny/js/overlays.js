// Kontrolrum "ny" · overlays.js – AREA: dialogs, login, app view (small JS for css/overlays.css). Owner: the overlays engineer.
// Loaded from palette.js (the area's entry file). Every job is optional – if one fails the engine's markup stays:
//  1. X.modal   – tidy account and settings dialogs.
//  2. X.appBar  – the app strip says where you are: "Tjenester / <app>"
//  3. tidy()    – grouped forms (iOS): runs of fields / checks in a .form are wrapped in ONE .ov-group (a plate with ruled rows);
//                 a field with a short label and a single input/select becomes a row (label left, control right: .ov-row),
//                 the rest stack (.ov-stack). Buttons, notes and previews stay outside the group. Idempotent: the engine
//                 replaces the whole body on every render, nothing here keeps state. Runs on #modalBody and #auth.
//  4. the Elpris dialog: the dearest bars get .exp (muted red); the engine only marks now / cheapest / car / past
//  6. QA round 1: swipe down on a sheet's head closes it; a dialog opens scrolled to the top; Grupper = rows (name / colour / icon / order)
//     over the engine's textarea; Musik card skin (shadow DOM). (1.103.0: the label and the theme button are right in the engine.)
//  5. the Kameraer dialog: a camera without a picture (black / flat frame / error) gets .nopic (left out; one line says how many); rows
//     filled via --k; the fixed-camera buttons become a star; the big view gets a close button and the sheet scrolls up to it
import { $, $$, S, ent, num, kr2, hhmm, allPrices } from '/app.js';

const STAR_PATH = 'M12 3.6l2.55 5.17 5.7.83-4.12 4.02.97 5.68L12 16.62l-5.1 2.68.97-5.68L3.75 9.6l5.7-.83z';
const STAR = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="${STAR_PATH}"/></svg>`;
const STAR_ON = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${STAR_PATH}"/></svg>`;
const CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const FIELDISH = '.field,.field-row,.check,.perm-grid,.vis-tree,details.field';
// "a · b · c" that may wrap (home.css .dots): each part whole, no dot left hanging at a line end or opening the next line
const dots = (parts) => { const p = parts.filter(Boolean); return p.length ? `<span class="dots">${p.map((x) => `<span>${x}</span>`).join('')}</span>` : ''; };
// THE price now = the price sensor's own state: the current quarter, the figure Home Assistant's price card shows on Overblik.
// allPrices() averages the quarters per hour (the bars), which is not "now" – Energi, the Elpris sheet and Overblik say the same.
function priceNow() {
  const id = S.settings?.overview?.price; const e = ent(id); const v = e ? num(id) : null;
  if (v == null) return null;
  const n = Date.now();
  const q = (e.a?.prices || []).map((p) => ({ t: Date.parse(p.start), end: Date.parse(p.end) })).find((p) => n >= p.t && n < p.end);
  return { price: v, t: q ? q.t : null, end: q ? q.end : null };
}

const LABEL_MAX = 27;

function rowOrStack(f) {
  if (f.classList.contains('ov-row') || f.classList.contains('ov-stack')) return;
  const kids = [...f.children];
  const label = kids.find((k) => k.tagName === 'LABEL');
  const ctl = kids.find((k) => k.matches('input:not([type=checkbox]):not([type=radio]),select'));
  const other = kids.some((k) => k.matches('textarea,.perm-grid,.vis-tree,.list,details,pre'));
  const lt = (label?.textContent || '').trim();
  if (label && ctl && !other && lt.length <= LABEL_MAX) {
    f.classList.add('ov-row');
    if (label.querySelector('input[type=checkbox]')) f.classList.add('ov-chk');
    if ((ctl.value || '').length > 16) f.classList.add('ov-long');
  } else if (f.tagName !== 'DETAILS') f.classList.add('ov-stack');
}

function group(container) {
  if (!container || container.querySelector(':scope>.ov-group')) return;
  let run = [];
  const flush = () => {
    if (!run.length) return;
    const g = document.createElement('div');
    g.className = 'ov-group';
    run[0].before(g);
    for (const n of run) g.append(n);
    run = [];
  };
  for (const n of [...container.children]) {
    if (n.matches(FIELDISH) && !n.hidden) run.push(n);
    else flush();
  }
  flush();
  for (const f of container.querySelectorAll('.ov-group .field')) rowOrStack(f);
}

// Account actions are laid out as rows of an action group.
const ACTIONS = '[data-action=logout-all],[data-action=toggle-theme]';
function actions(root) {
  for (const row of root.querySelectorAll('form.form>div,.m-body>p')) {
    const bs = [...row.children].filter((b) => b.matches(ACTIONS));
    if (bs.length < 2 && !(bs.length && row.querySelector('.btn.primary'))) continue;
    const g = document.createElement('div');
    g.className = 'ov-actions';
    row.after(g);
    for (const b of bs) g.append(b);
    if (!row.children.length) row.remove();
  }
}


// ---- Grupper: rows instead of "id | navn | farve | ikon" lines. The textarea stays (the engine saves from it); the rows write back into it ----
const ICONS = ['', 'home', 'server', 'wifi', 'play', 'cloud', 'pin', 'cube', 'shield', 'bolt', 'grid'];
const ICON_NAMES = { '': 'Intet ikon', home: 'Hus', server: 'Server', wifi: 'Netværk', play: 'Medier', cloud: 'Sky', pin: 'Sted', cube: 'Kasse', shield: 'Skjold', bolt: 'Lyn', grid: 'Gitter', fan: 'Ventilator', code: 'Kode', db: 'Database', key: 'Nøgle', cam: 'Kamera', lock: 'Lås', globe: 'Globus', box: 'Kasse', music: 'Musik', film: 'Film' };
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function groupRows(root) {
  const form = root.querySelector('form[data-form=groups]');
  const ta = form?.querySelector('textarea[name=groups]');
  if (!ta || form.querySelector('.ov-grp')) return;
  const rows = ta.value.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0])
    .map(([id, name, accent, icon]) => ({ id, name: name || id, accent: accent || '#7e8494', icon: icon || '' }));
  const box = document.createElement('div'); box.className = 'ov-grp';
  const write = () => {
    ta.value = [...box.querySelectorAll('.ov-grow')].map((r) => {
      const ic = r.querySelector('select').value;
      return `${r.dataset.id} | ${r.querySelector('.g-name').value.trim() || r.dataset.id} | ${r.dataset.accent}${ic ? ` | ${ic}` : ''}`;
    }).join('\n');
  };
  const hex = (a) => (/^#[0-9a-f]{6}$/i.test(a) ? a : '#7e8494');
  // a group in use cannot be removed (its services would have no group): the button says how many use it
  const used = (id) => (S.services || []).filter((x) => x.group === id).length;
  const row = (g) => {
    const r = document.createElement('div'); r.className = 'ov-grow'; r.dataset.id = g.id; r.dataset.accent = g.accent;
    const icons = ICONS.includes(g.icon) ? ICONS : [...ICONS, g.icon];
    r.innerHTML = `<input type="color" value="${hex(g.accent)}" aria-label="Farve"><div style="min-width:0"><input class="g-name" value="${esc(g.name)}" aria-label="Navn"><span class="g-id">${esc(g.id)}</span></div>`
      + `<select class="g-ic" aria-label="Ikon">${icons.map((i) => `<option value="${esc(i)}"${i === g.icon ? ' selected' : ''}>${esc(ICON_NAMES[i] || i)}</option>`).join('')}</select>`
      + '<div class="g-mv"><button type="button" data-mv="-1" aria-label="Op">↑</button><button type="button" data-mv="1" aria-label="Ned">↓</button>'
      + (n => `<button type="button" class="g-del" data-del${n ? ` disabled title="Bruges af ${n} ${n === 1 ? 'tjeneste' : 'tjenester'} – flyt ${n === 1 ? 'den' : 'dem'} først"` : ' title="Fjern gruppen"'} aria-label="Fjern ${esc(g.name)}">×</button>`)(used(g.id)) + '</div>';
    return r;
  };
  for (const g of rows) box.append(row(g));
  // a new group: name → id (lowercase letters, digits and -), unique
  const add = document.createElement('div'); add.className = 'ov-gadd';
  add.innerHTML = '<input class="g-new" placeholder="Ny gruppe, fx Kontor" aria-label="Navn på ny gruppe" maxlength="40"><button type="button" class="btn sm" data-add>Tilføj gruppe</button>';
  const slug = (t) => t.toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'gruppe';
  const addGroup = () => {
    const inp = add.querySelector('.g-new'); const name = inp.value.trim(); if (!name) { inp.focus(); return; }
    const ids = new Set([...box.querySelectorAll('.ov-grow')].map((r) => r.dataset.id));
    let id = slug(name); for (let i = 2; ids.has(id); i++) id = `${slug(name).slice(0, 36)}-${i}`;
    box.append(row({ id, name, accent: '#7e8494', icon: '' })); inp.value = ''; write();
  };
  add.addEventListener('click', (e) => { if (e.target.closest('[data-add]')) addGroup(); });
  add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addGroup(); } });
  box.addEventListener('input', (e) => { const r = e.target.closest('.ov-grow'); if (r && e.target.type === 'color') r.dataset.accent = e.target.value; write(); });
  box.addEventListener('change', write);
  box.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del && !del.disabled) { if (box.querySelectorAll('.ov-grow').length > 1) { del.closest('.ov-grow').remove(); write(); } return; }
    const b = e.target.closest('[data-mv]'); if (!b) return;
    const r = b.closest('.ov-grow'); const d = Number(b.dataset.mv);
    if (d < 0 && r.previousElementSibling) r.previousElementSibling.before(r); else if (d > 0 && r.nextElementSibling) r.nextElementSibling.after(r);
    write();
  });
  const fld = ta.closest('.field'); fld.hidden = true; fld.before(box); box.after(add);
  const p = form.previousElementSibling;
  if (p?.tagName === 'P') p.textContent = 'Navn, farve og ikon for hver gruppe. Pilene flytter en gruppe op eller ned: rækkefølgen her er rækkefølgen på siden. × fjerner en gruppe, der ikke bruges. Husk Gem grupper.';
}

// ---- JSON boxes as rows (public install, 1.106+): the lists that were only a JSON text box get a row per item with add
// and remove; the engine's textarea stays the one that is saved (hidden, rewritten on every change), and "Redigér som JSON"
// shows it again for anything the rows don't cover. Fields a row doesn't show are kept as they were.
const JROWS = {
  'familyHa.items': { add: 'Tilføj hus', id: true, hide: (x) => x.own, cols: [['name', 'Navn', 'text', 'Mormor'], ['place', 'Sted', 'text', 'Odense'], ['url', 'Adresse til HA', 'url', 'https://ha.example.com'], ['updates', 'Opdateringer', 'bool']] },
  'backups.items': { add: 'Tilføj regel', id: true, cols: [['name', 'Navn', 'text', 'Fotos'], ['entity', 'HA-sensor', 'text', 'sensor.x'], ['glob', 'eller filmønster', 'text', '^fotos-.*\\.tar$'], ['warnH', 'Gul efter (t)', 'num'], ['critH', 'Rød efter (t)', 'num']] },
  'heat.floors': { add: 'Tilføj gulvvarme', cols: [['name', 'Navn', 'text', 'Bad'], ['entity', 'Styring', 'text', 'input_number.x'], ['temp', 'Temperatur', 'text', 'sensor.y']] },
  'heat.pumps': { add: 'Tilføj varmepumpe', cols: [['entity', 'Varmepumpe', 'text', 'climate.x'], ['use', 'Bruges (til/fra)', 'text', 'input_boolean.y']] },
  'health.watch': { add: 'Tilføj vagt', map: true, cols: [['key', 'Rolle', 'text', 'fx arr'], ['value', 'Entitet', 'text', 'sensor.x']] },
};
const jslug = (t) => String(t).toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'x';
function jsonRows(root) {
  for (const [name, cfg] of Object.entries(JROWS)) {
    const ta = root?.querySelector(`textarea.set-json[name="${name}"]`);
    if (!ta || ta.dataset.rows) continue;
    let val; try { val = JSON.parse(ta.value || (cfg.map ? '{}' : '[]')); } catch { continue; }
    const items = cfg.map ? Object.entries(val || {}).map(([key, value]) => ({ key, value })) : Array.isArray(val) ? val : null;
    if (!items) continue;
    ta.dataset.rows = '1';
    const kept = items.filter((x) => cfg.hide?.(x)); // e.g. the own house: not a row, always saved back
    const box = document.createElement('div'); box.className = 'ov-jrows'; box.dataset.for = name;
    const row = (x = {}) => {
      const r = document.createElement('div'); r.className = 'ov-jrow'; r._orig = x;
      r.innerHTML = cfg.cols.map(([k, label, t, ph]) => (t === 'bool'
        ? `<label class="j-f j-b"><input type="checkbox" data-k="${k}"${x[k] ? ' checked' : ''}><span>${esc(label)}</span></label>`
        : `<label class="j-f"><span>${esc(label)}</span><input data-k="${k}" ${t === 'num' ? 'type="number" min="1" inputmode="numeric"' : t === 'url' ? 'type="url"' : 'type="text"'} spellcheck="false" autocomplete="off" value="${esc(x[k] ?? '')}"${ph ? ` placeholder="${esc(ph)}"` : ''}></label>`)).join('')
        + `<button type="button" class="j-del" data-jdel aria-label="Fjern">×</button>`;
      return r;
    };
    for (const x of items) if (!cfg.hide?.(x)) box.append(row(x));
    const write = () => {
      const used = new Set(kept.map((x) => x.id));
      const out = [...box.querySelectorAll('.ov-jrow')].map((r) => {
        const o = { ...r._orig };
        for (const inp of r.querySelectorAll('[data-k]')) {
          const k = inp.dataset.k;
          if (inp.type === 'checkbox') o[k] = inp.checked;
          else if (inp.type === 'number') { if (inp.value === '') delete o[k]; else o[k] = Number(inp.value); } else { const v = inp.value.trim(); if (v) o[k] = v; else delete o[k]; }
        }
        return o;
      }).filter((o) => cfg.cols.some(([k, , t]) => t !== 'bool' && o[k] !== undefined && o[k] !== ''));
      if (cfg.id) for (const o of out) {
        if (o.id && !used.has(o.id)) { used.add(o.id); continue; }
        let id = jslug(o.name || 'x'); for (let i = 2; used.has(id); i++) id = `${jslug(o.name || 'x').slice(0, 45)}-${i}`;
        o.id = id; used.add(id);
      }
      const all = [...kept, ...out];
      ta.value = JSON.stringify(cfg.map ? Object.fromEntries(all.filter((o) => o.key).map((o) => [o.key, o.value || ''])) : all, null, 2);
    };
    const bar = document.createElement('div'); bar.className = 'ov-jbar';
    bar.innerHTML = `<button type="button" class="btn sm" data-jadd>${esc(cfg.add)}</button><button type="button" class="linkish" data-jraw>Redigér som JSON</button>`;
    box.addEventListener('input', write); box.addEventListener('change', write);
    box.addEventListener('click', (e) => { if (e.target.closest('[data-jdel]')) { e.target.closest('.ov-jrow').remove(); write(); } });
    bar.addEventListener('click', (e) => {
      if (e.target.closest('[data-jadd]')) { const r = row(); box.append(r); r.querySelector('input')?.focus(); }
      if (e.target.closest('[data-jraw]')) { write(); box.remove(); bar.remove(); ta.hidden = false; ta.focus(); }
    });
    const fld = ta.closest('.field'); const lab = fld?.querySelector('label'); const hint = fld?.querySelector('.hint');
    if (lab) lab.textContent = lab.textContent.replace(/\s*\(JSON\)\s*$/, '');
    if (hint) hint.hidden = true;
    bar.addEventListener('click', (e) => { if (e.target.closest('[data-jraw]') && hint) hint.hidden = false; });
    ta.hidden = true; ta.before(box); box.after(bar);
  }
}

// ---- swipe down on a sheet's head (the grabber area) closes it (touch portrait + phones only; the head is touch-action:none) ----
const SHEET_MQ = '(max-width:999px), (max-width:1279px) and (orientation:portrait) and (hover:none), (max-width:1279px) and (orientation:portrait) and (any-pointer:coarse)';
function swipeClose() {
  let st = null;
  const zone = (t) => {
    const m = t.closest('#modal .modal-panel'); if (m) return t.closest('.m-head') || m.scrollTop <= 0 ? m : null;
    const d = t.closest('#drawer .drawer-panel'); return d && d.scrollTop <= 0 ? d : null;
  };
  document.addEventListener('touchstart', (e) => {
    st = null;
    if (e.touches.length !== 1 || !matchMedia(SHEET_MQ).matches) return;
    const t = e.target; const p = zone(t); if (!p) return;
    const r = p.getBoundingClientRect(); const y = e.touches[0].clientY;
    if (y - r.top > (p.closest('#modal') ? 84 : 44)) return;
    if (t.closest('button,a,input,select,textarea')) return;
    st = { p, y, dy: 0 };
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!st) return;
    st.dy = Math.max(0, e.touches[0].clientY - st.y);
    st.p.style.transition = 'none'; st.p.style.transform = `translateY(${st.dy}px)`;
  }, { passive: true });
  const end = () => {
    if (!st) return;
    const { p, dy } = st; st = null;
    p.style.transition = ''; p.style.transform = '';
    if (dy > 110) (p.querySelector('[data-close]') || document.querySelector('[data-close]'))?.click();
  };
  document.addEventListener('touchend', end); document.addEventListener('touchcancel', end);
}

// ---- Musik: the card's own hover fills / chips / tabs, as a style sheet inside its shadow root (colours come from the host's variables) ----
const MUSIC_CSS = `
.nav-item:hover{background:rgba(var(--ov-w),.06)} .nav-item.on{background:rgba(var(--ov-w),.1)}
.side-pl:hover,.sp:hover,.tile:hover,.tr:hover,.qi:hover,.mini-btn:hover,.tr .dots:hover{background:rgba(var(--ov-w),.07)}
.qt,.chip,.filter,.sort,.best-tile{background:rgba(var(--ov-w),.08)} .qt:hover,.chip:hover,.best-tile:hover{background:rgba(var(--ov-w),.14)}
.search-box{background:var(--mc-surface-3)} .search-box:focus-within{border-color:var(--mc-accent);background:var(--mc-surface-3)}
.round,.chip-player,.tile .more,.touch .tile .more,.tag{background:var(--ov-chip);color:var(--mc-text)} .round:not(:disabled):hover{background:var(--ov-chip-h)}
.chip-player{max-width:none;flex:none} .chip-player span{overflow:visible;text-overflow:clip}
.spk-btn{flex:none;max-width:none} .spk-btn span{overflow:visible;text-overflow:clip;white-space:nowrap}
.top.solid{background:color-mix(in srgb,var(--mc-bg) 92%,transparent)!important}
.menu{background:var(--sheet-bg,var(--mc-bg));border:1px solid var(--mc-line)}
.mi:hover{background:rgba(var(--ov-w),.09)}
.rng::-webkit-slider-runnable-track{background:linear-gradient(90deg,var(--mc-text) var(--p),rgba(var(--ov-w),.22) var(--p))}
.rng:hover::-webkit-slider-runnable-track{background:linear-gradient(90deg,var(--mc-accent) var(--p),rgba(var(--ov-w),.22) var(--p))}
.rng::-webkit-slider-thumb{background:var(--mc-text)}
.hero{background:linear-gradient(180deg,rgba(var(--mc-hero-rgb,82,82,91),.85),rgba(var(--mc-hero-rgb,82,82,91),var(--ov-hero-a,.35)))}
.mini .np-a{color:var(--mc-dim)!important}
.mini{background:var(--mc-surface-3)!important;color:var(--mc-text)!important;border:1px solid var(--mc-line)}
.sp-badge,.grp{border-color:rgba(var(--ov-w),.3)}
.shell.narrow{grid-template-rows:auto minmax(0,1fr) auto;grid-template-areas:"tabs" "main" "mini"}
.narrow .tabs{display:grid;grid-template-columns:repeat(4,1fr);gap:2px;margin:10px 12px 8px;padding:3px;border-radius:12px;background:rgba(var(--ov-w),.1)}
.narrow .tab{flex-direction:row;justify-content:center;gap:0;padding:8px 0;border-radius:9px;font-size:13px;color:var(--mc-dim)}
.narrow .tab .ic{display:none}
.narrow .tab.on{background:var(--on-bg,#fff);color:var(--on-ink,#1c1c1e);box-shadow:0 1px 4px rgba(0,0,0,.18)}
`;
function musicSkin(view) {
  const card = view.querySelector('ha-music-card');
  const root = card?.shadowRoot;
  if (!root || root.querySelector('#ov-music')) return;
  const st = document.createElement('style'); st.id = 'ov-music'; st.textContent = MUSIC_CSS;
  root.append(st);
  new MutationObserver(() => { if (!root.querySelector('#ov-music')) root.append(st); }).observe(root, { childList: true });
}

// Settings: height of the sheet = natural height of the current tab (capped by max-height), glided between tabs
function fit(pn, animate) {
  if (!pn) return;
  if (!pn.querySelector('.set')) { pn.style.height = ''; return; }
  const prev = pn.getBoundingClientRect().height;
  pn.style.transition = 'none'; pn.style.height = 'auto';
  const next = pn.getBoundingClientRect().height;
  if (!animate || Math.abs(prev - next) < 2 || matchMedia('(prefers-reduced-motion:reduce)').matches) { pn.style.height = ''; pn.style.transition = ''; return; }
  pn.style.height = prev + 'px'; void pn.offsetHeight;
  pn.style.transition = ''; pn.style.height = next + 'px';
  clearTimeout(pn._fit); pn._fit = setTimeout(() => { pn.style.height = ''; }, 340);
}

export function tidy(root) {
  if (!root) return;
  for (const f of root.querySelectorAll('form.form, .user-perms')) group(f);
  actions(root);
}

export function initOverlays(cg) {
  let lastTab = null;
  cg.X.tidy = tidy; // Indstillinger → Tjenester re-renders its panel on its own (the new-service form)
  cg.X.modal = (tab) => {
    const mb = $('#modalBody');
    groupRows(mb);
    try { jsonRows(mb); } catch (e) { console.warn('jsonRows', e); }
    tidy(mb);
    const pn0 = mb?.closest('.modal-panel');
    if (tab !== lastTab) { const first = lastTab === null; lastTab = tab; if (pn0) pn0.scrollTop = 0; fit(pn0, !first); } else fit(pn0, false);
  };
  swipeClose();
  addEventListener('resize', () => { const pn = $('#modal .modal-panel'); if (pn && !$('#modal').hidden) fit(pn, false); });
  cg.X.appBar = (box) => {
    const name = box.querySelector('.app-name');
    if (name && !box.querySelector('.app-crumb')) name.insertAdjacentHTML('beforebegin', '<span class="app-crumb">Tjenester&nbsp;/</span>');
  };

  // ---- cameras: which ones have a picture (same measure as the home page; remembered across the dialog's rebuilds) ----
  let requeue = null;
  const pic = new Map();
  const shown = new Map(); // camera -> URL of its last good still (in the browser's cache)
  const measure = (img) => {
    try {
      const cv = document.createElement('canvas'); cv.width = 32; cv.height = 18;
      const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 32, 18);
      const d = x.getImageData(0, 0, 32, 18).data; let s = 0; let s2 = 0; const n = d.length / 4;
      for (let k = 0; k < d.length; k += 4) { const l = 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]; s += l; s2 += l * l; }
      const m = s / n; const sd = Math.sqrt(Math.max(0, s2 / n - m * m));
      return m >= 12 && sd >= 6;
    } catch { return true; }
  };
  const markCam = (tile) => {
    const base = tile.dataset.tile;
    if (pic.has(base) && tile.classList.contains('nopic') === pic.get(base)) { tile.classList.toggle('nopic', !pic.get(base)); if (typeof requeue === 'function') requeue(); }
  };
  document.addEventListener('load', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.camimg) return;
    const ok = img.naturalWidth > 0 && measure(img);
    pic.set(img.dataset.camimg, ok);
    if (ok) shown.set(img.dataset.camimg, img.currentSrc || img.src);
    const t = img.closest('[data-tile]'); if (t) markCam(t);
  }, true);
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.camimg) return;
    pic.set(img.dataset.camimg, false);
    const t = img.closest('[data-tile]'); if (t) markCam(t);
  }, true);

  // a dialog always opens scrolled to the top (Elpris used to reopen where it was left)
  const modal = $('#modal');
  if (modal) new MutationObserver(() => { if (!modal.hidden) { lastTab = null; const pn = modal.querySelector('.modal-panel'); if (pn) pn.scrollTop = 0; } }).observe(modal, { attributes: true, attributeFilter: ['hidden'] });
  const mv = $('#musicView');
  if (mv) { new MutationObserver(() => musicSkin(mv)).observe(mv, { childList: true }); musicSkin(mv); }

  const body = $('#modalBody');
  let queued = false;
  let lastBig = null;
  // the big view's close button: the engine closes the big view when the picked tile is tapped again
  body?.addEventListener('click', (e) => { if (e.target.closest('.ov-bigx')) $('#modalBody .cam-tile.sel .ct-img')?.click(); });
  // every row full (13 cameras at 4 across -> 4+3+3+3): js gives each tile --k = the number of tiles in its row (a wrapping flex row).
  // A phone shows two across; an odd count makes the fixed camera (or the first) a full-width tile at the top instead of a lone half.
  // With a camera in the big view a phone shows the others as a strip (scrolled so the picked one is in view once per build).
  const stripSeen = new WeakSet();
  const fillCams = (cg) => {
    if (!cg) return;
    const vis = [...cg.querySelectorAll('.cam-tile:not(.nopic)')];
    const n = vis.length, w = cg.clientWidth;
    if (!n || !w) return;
    const narrow = w < 600;
    const strip = narrow && !!cg.parentElement?.querySelector(':scope>.cam-big');
    if (cg.classList.contains('cam-strip') !== strip) cg.classList.toggle('cam-strip', strip);
    if (cg.classList.contains('cam-fill') === strip) cg.classList.toggle('cam-fill', !strip);
    const feat = narrow && !strip && n % 2 ? vis.find((t) => t.querySelector('[data-camfb].primary')) || vis[0] : null;
    for (const t of vis) if (t.classList.contains('cam-feat') !== (t === feat)) t.classList.toggle('cam-feat', t === feat);
    if (strip) {
      for (const t of vis) { t.style.removeProperty('--k'); t.style.removeProperty('order'); }
      if (!stripSeen.has(cg)) { stripSeen.add(cg); const s = cg.querySelector('.cam-tile.sel:not(.nopic)'); if (s) cg.scrollLeft = s.offsetLeft - parseFloat(getComputedStyle(cg).paddingLeft || 0); }
      return;
    }
    const set = (t, k, o) => { if (t.style.getPropertyValue('--k') !== String(k)) t.style.setProperty('--k', k); if (t.style.order !== o) t.style.order = o; };
    if (narrow) { for (const t of vis) set(t, t === feat ? 1 : 2, t === feat ? '-1' : ''); return; }
    const tmin = innerHeight > innerWidth ? 290 : 236; // a portrait screen has the height: fewer, larger pictures
    const cmax = Math.max(2, Math.min(6, Math.floor((w + 12) / (tmin + 12))));
    const rows = Math.ceil(n / cmax), base = Math.floor(n / rows), extra = n % rows;
    let i = 0;
    for (let r = 0; r < rows; r++) { const k = base + (r < extra ? 1 : 0); for (let j = 0; j < k; j++, i++) set(vis[i], k, ''); }
  };
  window.addEventListener('resize', () => fillCams(document.querySelector('#modalBody .cam-grid')));
  const decorate = () => {
    queued = false;
    for (const t of $$('#modalBody [data-tile]')) markCam(t);
    const cg = body?.querySelector('.cam-grid');
    if (cg) {
      const n = cg.querySelectorAll('.cam-tile.nopic').length;
      const txt = n ? (n === 1 ? '1 kamera uden billede' : n + ' kameraer uden billede') : '';
      if (txt) { if (cg.dataset.nopic !== txt) cg.dataset.nopic = txt; } else if (cg.dataset.nopic) delete cg.dataset.nopic;
    }
    if (cg) {
      for (const b of cg.querySelectorAll('[data-camfb]:not(:has(svg))')) {
        const on = b.classList.contains('primary');
        b.innerHTML = on ? `${STAR_ON}<span>Fast</span>` : STAR;
        b.setAttribute('aria-label', on ? 'Fast kamera' : 'Brug som fast kamera');
      }
      // a rebuilt tile (the engine redraws all of them on every pick) shows its last still until the new one is in
      for (const img of cg.querySelectorAll('img[data-camimg]')) {
        const u = !img.complete || !img.naturalWidth ? shown.get(img.dataset.camimg) : null;
        const b = img.parentElement;
        if (u && !b.style.backgroundImage) b.style.backgroundImage = `url("${u}")`;
      }
      const big = body.querySelector('.cam-big');
      const selBase = cg.querySelector('.cam-tile.sel')?.dataset.tile;
      if (big && selBase && shown.get(selBase) && !big.style.backgroundImage) big.style.backgroundImage = `url("${shown.get(selBase)}")`;
      // back to the grid: a labelled "Alle" pill at the picture's top left – never a second × beside the sheet's own close
      if (big && !big.querySelector('.ov-bigx')) big.insertAdjacentHTML('beforeend', `<button type="button" class="ov-bigx" aria-label="Tilbage til alle kameraer"><svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/></svg><span>Alle</span></button>`);
      const bb = big?.querySelector('img[data-big]')?.dataset.big || null;
      if (bb !== lastBig) {
        const pn = body.closest('.modal-panel');
        if (bb && pn && pn.scrollTop > 0) pn.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
        lastBig = bb;
      }
    }
    fillCams(cg);
    tidy($('#modalBody'));
    tidy($('#auth'));
    const chart = body?.querySelector('.pz-chart');
    if (!chart) return;
    const bars = [...chart.querySelectorAll('.pz-col i')];
    const h = (i) => parseFloat(i.style.height) || 0;
    const max = Math.max(0, ...bars.map(h));
    for (const i of bars) {
      const hot = max > 0 && h(i) >= max * 0.84 && !i.classList.contains('cheap') && !i.classList.contains('cur');
      if (hot !== i.classList.contains('exp')) i.classList.toggle('exp', hot);
    }
    const legend = body.querySelector('.pz-legend');
    if (legend && !legend.querySelector('i.exp') && bars.some((i) => i.classList.contains('exp'))) {
      legend.insertAdjacentHTML('beforeend', '<span><i class="exp"></i>Dyreste timer</span>');
    }
    // "Lige nu" = this quarter's price (the sensor's state, as Overblik's price card and Energi): the engine shows the hour's
    // mean, which differed from them in the same minute (2,57 against 2,67). The level word follows the engine's rule.
    const pn = priceNow();
    const nowK = pn && [...body.querySelectorAll('.pz-kpis .pz-kpi')].find((k) => k.querySelector('.k')?.textContent.trim() === 'Lige nu');
    if (nowK) {
      const v = nowK.querySelector('.v'); const vh = `${kr2(pn.price)}<small>kr</small>`;
      if (v && v.innerHTML !== vh) v.innerHTML = vh;
      const ps = allPrices(); const avg = ps.length ? ps.reduce((a, p) => a + p.price, 0) / ps.length : null;
      const lvl = avg == null ? '' : pn.price <= avg * 0.8 ? 'Billig' : pn.price >= avg * 1.25 ? 'Dyr' : 'Normal';
      const sub = nowK.querySelector('.s');
      const sh = `${lvl ? `<span class="pz-lvl ${lvl.toLowerCase()}">${lvl}</span> ` : ''}${pn.t != null ? `${hhmm(pn.t)}–${hhmm(pn.end)}` : ''}`;
      if (sub && sh.trim() && sub.innerHTML !== sh) sub.innerHTML = sh;
    }
    // the cards' quiet lines ("1,78 kl. 23.00 · 3,01 kl. 18.00") wrap between their facts, never leaving a dot at a line's end
    for (const s2 of body.querySelectorAll('.pz-kpi>.s')) {
      if (!s2.querySelector('.dots') && s2.innerHTML.includes(' · ')) s2.innerHTML = dots(s2.innerHTML.split(' · '));
    }
  };
  requeue = () => { if (!queued) { queued = true; requestAnimationFrame(decorate); } };
  const mo = new MutationObserver(requeue);
  if (body) mo.observe(body, { childList: true, subtree: true });
  const auth = $('#auth'); if (auth) mo.observe(auth, { childList: true });
  decorate(); // the login form may already be on screen (it renders before the areas load)
}
