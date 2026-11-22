// Kontrolrum "ny" · people.js – the popup behind "Hjemme" on Overblik (Claude AI, 2026-11-18; owner: "hvem der er hjemme og hvis de ikke
// er hvor de er på kort og alt det"). A list of the household and a map drawn here from plain tiles (no map library): drag, pinch,
// wheel, +/−. The data comes from /api/x/people every 15 seconds while it is open; a person's marker glides to the new place.
import { esc, api, toast, nf } from '/app.js';

const TS = 256; const MAXZ = 17; const MINZ = 4;
const rad = (d) => (d * Math.PI) / 180;
const toPx = (lat, lon, z) => { const n = TS * 2 ** z; const s = Math.sin(rad(Math.max(-85, Math.min(85, lat)))); return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
const toLL = (x, y, z) => { const n = TS * 2 ** z; return [(Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI, (x / n) * 360 - 180]; };
const mPerPx = (lat, z) => (156543.03 * Math.cos(rad(lat))) / 2 ** z;

let box = null; let D = null; let timer = 0; let back = null; let sel = null; let moved = false;
const M = { lat: 56.4, lon: 10, z: 12, w: 0, h: 0, tiles: new Map(), ro: null };

// ---------- words ----------
const ACT = { stationary: 'Står stille', walking: 'Går', running: 'Løber', automotive: 'Kører bil', cycling: 'Cykler', driving: 'Kører bil' };
const DIR = { towards: 'På vej hjem', away_from: 'På vej væk', stationary: 'Holder stille' };
const ago = (t) => { if (!t) return ''; const m = Math.max(0, Math.round((Date.now() - t) / 60000)); if (m < 1) return 'lige nu'; if (m < 60) return `${m} min`; const h = Math.floor(m / 60); if (h < 24) return `${h} t${h < 6 && m % 60 ? ` ${m % 60} min` : ''}`; const d = Math.floor(h / 24); return `${d} ${d === 1 ? 'dag' : 'dage'}`; };
const placeOf = (p) => p.place || p.address || (p.where === 'unknown' ? 'Ukendt' : 'Ude');
const sinceOf = (p) => { const a = ago(p.since); if (!a) return ''; return a === 'lige nu' ? (p.where === 'home' ? 'Kom hjem lige nu' : 'Lige nu') : p.where === 'home' ? `Hjemme i ${a}` : p.where === 'zone' ? `Her i ${a}` : `Ude i ${a}`; };
const IC = {
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>', plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>', minus: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
  fit: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>', pin: '<svg viewBox="0 0 24 24"><path d="M12 21s7-6.3 7-11.5A7 7 0 0 0 5 9.5C5 14.7 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  bat: '<svg viewBox="0 0 24 24"><rect x="3" y="8" width="16" height="9" rx="2"/><path d="M22 11v3"/></svg>', car: '<svg viewBox="0 0 24 24"><path d="M5 16h14M6 16l1.5-6h9L18 16M7 19v-3M17 19v-3"/></svg>', clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>', road: '<svg viewBox="0 0 24 24"><path d="M8 4 4 20M16 4l4 16M12 5v3M12 11v3M12 17v2"/></svg>', walk: '<svg viewBox="0 0 24 24"><circle cx="13" cy="5" r="2"/><path d="m9 21 2-6-2-3 1-4 4 2 3 1M14 21l-1-5"/></svg>',
};
const avatar = (p, cls = '') => `<span class="pp-av ${p.where} ${cls}"><i>${esc((p.first || '?')[0])}</i>${p.pic ? `<img src="/api/x/people/pic/${encodeURIComponent(p.id)}" alt="" loading="lazy">` : ''}</span>`;
const chip = (ic, t, cls = '') => `<span class="pp-chip ${cls}">${ic}${esc(t)}</span>`;

function row(p) {
  const c = [];
  if (p.minutes != null && p.where !== 'home') c.push(chip(IC.clock, `${nf(Math.round(p.minutes), 0)} min hjem`));
  if (p.km != null && p.km > 0.05) c.push(chip(IC.road, `${nf(p.km, p.km < 10 ? 1 : 0)} km hjemmefra`));
  if (p.dir && DIR[p.dir]) c.push(chip(IC.pin, DIR[p.dir], p.dir === 'towards' ? 'good' : ''));
  const act = ACT[String(p.activity || '').toLowerCase()]; if (act && p.where !== 'home') c.push(chip(/bil/.test(act) ? IC.car : IC.walk, act));
  if (p.battery != null) c.push(chip(IC.bat, `${nf(p.battery, 0)} %${p.charging ? ' · lader' : ''}`, p.battery <= 15 && !p.charging ? 'low' : ''));
  const addr = p.address && p.address !== p.place && p.where !== 'home' ? p.address : '';
  return `<button type="button" class="pp-p${sel === p.id ? ' sel' : ''}" data-pp="${esc(p.id)}" ${p.lat == null ? 'disabled' : ''} aria-pressed="${sel === p.id}">${avatar(p)}<span class="pp-t"><b>${esc(p.first)}</b><strong class="${p.where}">${esc(placeOf(p))}</strong>${addr && p.place ? `<small>${esc(addr)}</small>` : ''}<small>${esc(sinceOf(p))}</small>${c.length ? `<span class="pp-chips">${c.join('')}</span>` : ''}</span></button>`;
}
function listHtml() {
  const home = D.people.filter((p) => p.where === 'home'); const out = D.people.filter((p) => p.where !== 'home');
  const g = (t, a) => (a.length ? `<h3>${t} <em>${a.length}</em></h3>${a.map(row).join('')}` : '');
  return g('Hjemme', home) + g('Ude', out);
}

// ---------- the map ----------
const located = () => D.people.filter((p) => p.lat != null && p.lon != null);
function fit() {
  const pts = [...located().map((p) => [p.lat, p.lon]), ...D.zones.filter((z) => z.home).map((z) => [z.lat, z.lon])]; if (!pts.length || !M.w) return;
  let z = MAXZ - 1; const pad = 76;
  for (; z > MINZ; z--) { const P = pts.map(([a, o]) => toPx(a, o, z)); const dx = Math.max(...P.map((p) => p[0])) - Math.min(...P.map((p) => p[0])); const dy = Math.max(...P.map((p) => p[1])) - Math.min(...P.map((p) => p[1])); if (dx <= M.w - pad * 2 && dy <= M.h - pad * 2) break; }
  const P = pts.map(([a, o]) => toPx(a, o, z)); const [lat, lon] = toLL((Math.max(...P.map((p) => p[0])) + Math.min(...P.map((p) => p[0]))) / 2, (Math.max(...P.map((p) => p[1])) + Math.min(...P.map((p) => p[1]))) / 2, z);
  M.lat = lat; M.lon = lon; M.z = z; moved = false; sel = null; drawMap(); drawList();
}
function drawTiles() {
  const lay = box.querySelector('.pp-tiles'); const [cx, cy] = toPx(M.lat, M.lon, M.z); const left = cx - M.w / 2; const top = cy - M.h / 2; const n = 2 ** M.z; const want = new Set();
  for (let x = Math.floor(left / TS); x <= Math.floor((left + M.w) / TS); x++) for (let y = Math.max(0, Math.floor(top / TS)); y <= Math.min(n - 1, Math.floor((top + M.h) / TS)); y++) {
    const X = ((x % n) + n) % n; const k = `${M.z}/${x}/${y}`; want.add(k); let im = M.tiles.get(k);
    if (!im) { im = new Image(); im.alt = ''; im.draggable = false; im.className = 'pp-tile'; im.onload = () => im.classList.add('in'); im.src = `/api/x/tiles/${M.z}/${X}/${y}`; M.tiles.set(k, im); lay.appendChild(im); }
    im.style.transform = `translate3d(${Math.round(x * TS - left)}px,${Math.round(y * TS - top)}px,0)`;
  }
  for (const [k, im] of M.tiles) if (!want.has(k)) { im.remove(); M.tiles.delete(k); }
}
function drawMarks() {
  const lay = box.querySelector('.pp-marks'); const [cx, cy] = toPx(M.lat, M.lon, M.z); const at = (a, o) => { const [x, y] = toPx(a, o, M.z); return [x - cx + M.w / 2, y - cy + M.h / 2]; };
  const pts = located().map((p) => ({ p, xy: at(p.lat, p.lon) })); const groups = [];   // people standing together fan out around the spot
  for (const m of pts) { const g = groups.find((x) => Math.hypot(x[0].xy[0] - m.xy[0], x[0].xy[1] - m.xy[1]) < 46); if (g) g.push(m); else groups.push([m]); }
  for (const g of groups) if (g.length > 1) { const [ox, oy] = g[0].xy; const r = 26 / Math.sin(Math.PI / g.length); g.forEach((m, i) => { const a = (i / g.length) * Math.PI * 2 - Math.PI / 2; m.xy = [ox + Math.cos(a) * r, oy + Math.sin(a) * r]; }); }
  const zones = D.zones.map((z) => { const [x, y] = at(z.lat, z.lon); const r = Math.max(9, z.r / mPerPx(z.lat, M.z)); return `<i class="pp-zone${z.home ? ' home' : ''}" style="transform:translate3d(${x}px,${y}px,0);width:${r * 2}px;height:${r * 2}px;margin:${-r}px 0 0 ${-r}px"></i>${z.home ? '' : `<em class="pp-zl" style="transform:translate3d(${x}px,${y + r + 4}px,0) translateX(-50%)">${esc(z.name)}</em>`}`; }).join('');
  lay.querySelector('.pp-zs').innerHTML = zones;
  const have = new Set();
  for (const { p, xy } of pts) { have.add(p.id); let el = lay.querySelector(`[data-mk="${CSS.escape(p.id)}"]`);
    if (!el) { el = document.createElement('button'); el.type = 'button'; el.className = 'pp-mk'; el.dataset.mk = p.id; el.dataset.pp = p.id; el.setAttribute('aria-label', p.first); lay.appendChild(el); }
    const html = avatar(p); if (el._h !== html) { el.innerHTML = html; el._h = html; } el.classList.toggle('sel', sel === p.id); el.style.transform = `translate3d(${xy[0]}px,${xy[1]}px,0)`; }
  for (const el of lay.querySelectorAll('.pp-mk')) if (!have.has(el.dataset.mk)) el.remove();
}
let raf = 0; const drawMap = () => { if (raf || !box) return; raf = requestAnimationFrame(() => { raf = 0; if (!box) return; drawTiles(); drawMarks(); }); };
function zoomAt(dz, px = M.w / 2, py = M.h / 2) {
  const z = Math.max(MINZ, Math.min(MAXZ, M.z + dz)); if (z === M.z) return; const [cx, cy] = toPx(M.lat, M.lon, M.z); const [lat, lon] = toLL(cx + px - M.w / 2, cy + py - M.h / 2, M.z); const [ax, ay] = toPx(lat, lon, z);
  [M.lat, M.lon] = toLL(ax - (px - M.w / 2), ay - (py - M.h / 2), z); M.z = z; moved = true; for (const im of M.tiles.values()) im.remove(); M.tiles.clear(); drawMap();
}
function bindMap(el) {
  const ptrs = new Map(); let pinch = 0; let wheel = 0;
  el.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; el.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; el.classList.add('drag'); });
  el.addEventListener('pointermove', (e) => { const o = ptrs.get(e.pointerId); if (!o) return;
    if (ptrs.size === 2) { ptrs.set(e.pointerId, [e.clientX, e.clientY]); const [a, b] = [...ptrs.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (!pinch) pinch = d; else if (d / pinch > 1.45) { pinch = d; zoomAt(1); } else if (d / pinch < 0.68) { pinch = d; zoomAt(-1); } return; }
    const [cx, cy] = toPx(M.lat, M.lon, M.z); [M.lat, M.lon] = toLL(cx - (e.clientX - o[0]), cy - (e.clientY - o[1]), M.z); ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = true; drawMap(); });
  const end = (e) => { ptrs.delete(e.pointerId); if (!ptrs.size) el.classList.remove('drag'); }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('wheel', (e) => { e.preventDefault(); const now = Date.now(); if (now - wheel < 220) return; wheel = now; const r = el.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  el.addEventListener('dblclick', (e) => { if (e.target.closest('button')) return; const r = el.getBoundingClientRect(); zoomAt(1, e.clientX - r.left, e.clientY - r.top); });
}

// ---------- the popup ----------
function drawList() { const l = box?.querySelector('.pp-list'); if (!l || !D) return; const h = listHtml(); if (l._h !== h) { const t = l.scrollTop; l.innerHTML = h; l._h = h; l.scrollTop = t; } const n = D.people.filter((p) => p.where === 'home').length; const s = box.querySelector('.pp-sum'); if (s) s.textContent = !D.people.length ? '' : n === D.people.length ? 'Alle er hjemme' : !n ? 'Ingen er hjemme' : `${n} hjemme · ${D.people.length - n} ude`; }
async function load(first) {
  try { D = await api('/api/x/people'); if (!box) return; drawList(); if (first || !moved) fit(); else drawMap(); }
  catch (e) { if (first) { close(); toast(e.message); } }
}
function close() { clearInterval(timer); timer = 0; M.ro?.disconnect(); M.ro = null; M.tiles.clear(); box?.remove(); box = null; document.documentElement.classList.remove('rm-lock'); back?.focus?.({ preventScroll: true }); back = null; sel = null; moved = false; }
function focusOn(id) { const p = D.people.find((x) => x.id === id); if (!p || p.lat == null) return; sel = id; M.lat = p.lat; M.lon = p.lon; if (M.z < 15) { for (const im of M.tiles.values()) im.remove(); M.tiles.clear(); M.z = 15; } moved = true; drawMap(); drawList(); }
export function openPeople(from) {
  if (box) return; back = from || null;
  box = document.createElement('div'); box.className = 'pp-back'; box.id = 'ppBack';
  box.innerHTML = `<section class="pp-sheet" role="dialog" aria-modal="true" aria-labelledby="ppTitle" tabindex="-1"><header class="pp-top"><div><h2 id="ppTitle">Hjemme</h2><p class="pp-sum"></p></div><button type="button" class="pp-x" data-pp-close aria-label="Luk">${IC.x}</button></header>
    <div class="pp-body"><div class="pp-map" aria-label="Kort over hvor alle er"><div class="pp-tiles"></div><div class="pp-marks"><div class="pp-zs"></div></div><div class="pp-ctl"><button type="button" data-pp-z="1" aria-label="Zoom ind">${IC.plus}</button><button type="button" data-pp-z="-1" aria-label="Zoom ud">${IC.minus}</button><button type="button" data-pp-fit aria-label="Vis alle">${IC.fit}</button></div><small class="pp-attr">© OpenStreetMap-bidragydere</small></div><div class="pp-list"><p class="pp-wait">Henter …</p></div></div></section>`;
  document.body.appendChild(box); document.documentElement.classList.add('rm-lock');
  const map = box.querySelector('.pp-map'); bindMap(map);
  const size = () => { M.w = map.clientWidth; M.h = map.clientHeight; if (D) { if (moved) drawMap(); else fit(); } }; size();
  if (typeof ResizeObserver !== 'undefined') { M.ro = new ResizeObserver(size); M.ro.observe(map); }
  box.addEventListener('click', (e) => { const t = e.target; if (t === box || t.closest('[data-pp-close]')) { close(); return; } const z = t.closest('[data-pp-z]'); if (z) { zoomAt(Number(z.dataset.ppZ)); return; } if (t.closest('[data-pp-fit]')) { fit(); return; } const p = t.closest('[data-pp]'); if (p) focusOn(p.dataset.pp); });
  box.addEventListener('error', (e) => { if (e.target.matches?.('.pp-av img')) e.target.remove(); }, true);
  box.querySelector('.pp-sheet').focus({ preventScroll: true });
  load(true); timer = setInterval(() => { if (!document.hidden) load(false); }, 15000);
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && box) { e.preventDefault(); e.stopPropagation(); close(); } }, true);
