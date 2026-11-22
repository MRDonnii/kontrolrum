// Kontrolrum "ny" · bil.js – AREA: the car (Claude AI, 2026-11-18; owner: "Vi mangler også hele Bil fanen, den skal have en knap for sig selv i bunden"
// and "hvis den er planlagt ladning, lader eller køre så skal der dukke noget op på forsiden ligesom i HA"). Two things from one source (/api/x/car):
// the page Bil, and a card on Overblik that is only there while the car charges, has a charging plan or drives.
// Read only, on purpose: the car is controlled on Home Assistant's Tesla page and nowhere else.
import { S, esc, api, nf, TOOL_PAGES, TOOL_PATH } from '/app.js';

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5 6.8 7.4A2 2 0 0 1 8.7 6h6.6a2 2 0 0 1 1.9 1.4l1.8 5.1"/><path d="M4 16.5v-2a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z"/><path d="M6.5 17.5v1.2M17.5 17.5v1.2M7.5 15h.01M16.5 15h.01"/></svg>';
const BOLT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13.4 2.6 5.2 13.2c-.3.4 0 1 .5 1h4.6l-1.6 7.1c-.1.6.6 1 1 .5l8.2-10.6c.3-.4 0-1-.5-1h-4.6l1.6-7.1c.1-.6-.6-1-1-.5Z"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.2V12l3.2 2"/></svg>';
const MODE = { smart: 'Smart', fixed: 'Fast tid', now: 'Lad nu', price_cap: 'Prisloft', off: 'Fra', manual: 'Manuel' };
const GEAR = { D: 'Kører', R: 'Bakker', N: 'Neutral' };
const TS = 256;

let D = null; let busy = false; let last = 0;
const two = (n) => String(n).padStart(2, '0');
const hm = (t) => { const d = new Date(t); return `${two(d.getHours())}.${two(d.getMinutes())}`; };
const dayHm = (t) => { const d = new Date(t); const a = new Date(); const b = new Date(a); b.setDate(a.getDate() + 1); return d.toDateString() === a.toDateString() ? hm(t) : d.toDateString() === b.toDateString() ? `i morgen ${hm(t)}` : `${d.toLocaleDateString('da-DK', { weekday: 'short' }).replace('.', '')} ${hm(t)}`; };
const until = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `om ${Math.floor(m / 60)} t ${m % 60} min` : `om ${m} min`; };
const ago = (t) => { const d = new Date(t); return d.toDateString() === new Date().toDateString() ? `i dag ${hm(t)}` : `${d.toLocaleDateString('da-DK', { day: 'numeric', month: 'short' })} ${hm(t)}`; };
const val = (x, d = 0, u = '') => (x == null ? '–' : `${nf(x, d)}${u ? ` ${u}` : ''}`);
const pct = (x) => Math.max(0, Math.min(100, x ?? 0));
const placeOf = (c) => (c.home ? 'Hjemme' : c.place === 'not_home' ? 'Ude' : c.place && !['unknown', 'unavailable'].includes(c.place) ? c.place : '');
const aim = (c) => c.target ?? c.limit;
// the car's state in a word and a tone
function stateOf(c) {
  if (c.kind === 'charge') return { t: 'Lader nu', k: 'charge' };
  if (c.kind === 'plan') return { t: `Ladeplan · ${MODE[c.mode] || c.mode}`, k: 'plan' };
  if (c.kind === 'drive') return { t: GEAR[c.gear], k: 'drive' };
  return { t: c.plugged ? 'Tilsluttet' : 'Parkeret', k: '' };
}
const firstBlock = (c) => c.plan.blocks[0] || null;
function track(c) {
  const b = c.plan.blocks; if (!b.length) return ''; const now = Date.now(); const end = Math.max(c.plan.deadline || 0, ...b.map((x) => x.e), now + 3600e3); const X = (t) => pct(((t - now) / (end - now)) * 100);
  return `<div class="car-tl"><div class="car-tr">${b.map((x) => `<i style="left:${X(x.t).toFixed(2)}%;width:${Math.max(1, X(x.e) - X(Math.max(x.t, now))).toFixed(2)}%" title="${esc(`${hm(x.t)}–${hm(x.e)}${x.kwh != null ? ` · ${nf(x.kwh, 1)} kWh` : ''}${x.cost != null ? ` · ${nf(x.cost, 2)} kr` : ''}`)}"></i>`).join('')}</div><div class="car-tk"><span>Nu</span><span>${esc(c.plan.deadline ? `Klar ${dayHm(c.plan.deadline)}` : dayHm(end))}</span></div></div>`;
}
const socBar = (c) => `<div class="car-bar" style="--b:${pct(c.battery)}%${aim(c) != null ? `;--t:${pct(aim(c))}%` : ''}" role="img" aria-label="${esc(`Batteri ${val(c.battery)} %${aim(c) != null ? `, mål ${val(aim(c))} %` : ''}`)}"><i></i>${aim(c) != null ? '<u></u>' : ''}</div>`;

// ---------- the card on Overblik: only while something is going on ----------
function liveHtml(c) {
  const soc = `${val(c.battery)} %${aim(c) != null && c.kind !== 'drive' ? ` → ${val(aim(c))} %` : ''}`;
  if (c.kind === 'charge') {
    const nums = [c.added != null ? `<span><b>+${nf(c.added, 1)}</b> kWh ladet</span>` : '', c.plan.cost != null && c.plan.blocks.length ? `<span><b>${nf(c.plan.cost, 2)}</b> kr i planen</span>` : ''].join('');
    return `<span class="car-li">${BOLT}</span><span class="car-lt"><b>Lader nu${c.power != null ? ` · ${nf(c.power, 1)} kW` : ''}</b><small>${esc(c.name)}${c.home ? '' : ' · ude'} · ${esc(soc)}</small></span>
      <span class="car-lr"><small>${c.finish ? 'Færdig kl.' : 'Batteri'}</small><b>${c.finish ? esc(hm(c.finish)) : `${val(c.battery)} %`}</b>${c.finish && c.finish > Date.now() ? `<em>${esc(until(c.finish - Date.now()))}</em>` : ''}</span>
      <span class="car-lb">${c.plan.blocks.length > 1 ? track(c) : socBar(c)}${nums ? `<span class="car-ln">${nums}</span>` : ''}</span>`;
  }
  if (c.kind === 'plan') {
    const f = firstBlock(c); const run = f && f.t <= Date.now(); const nums = [c.plan.kwh != null ? `<span><b>${nf(c.plan.kwh, 1)}</b> kWh</span>` : '', c.plan.cost != null ? `<span><b>${nf(c.plan.cost, 2)}</b> kr</span>` : ''].join('');
    return `<span class="car-li">${CLOCK}</span><span class="car-lt"><b>Ladeplan · ${esc(MODE[c.mode] || c.mode)}</b><small>${esc(c.name)} · ${esc(soc)}</small></span>
      <span class="car-lr"><small>${!f ? 'Venter' : run ? 'I gang' : 'Starter'}</small><b>${!f ? 'over prisgrænsen' : run ? 'nu' : esc(dayHm(f.t))}</b>${f && !run ? `<em>${esc(until(f.t - Date.now()))}</em>` : ''}</span>
      <span class="car-lb">${track(c) || socBar(c)}${nums ? `<span class="car-ln">${nums}</span>` : ''}</span>`;
  }
  const sub = [c.name, placeOf(c)].filter(Boolean).join(' · ');
  return `<span class="car-li">${ICON}</span><span class="car-lt"><b>${esc(GEAR[c.gear])}${c.speed != null ? ` · ${nf(c.speed, 0)} km/t` : ''}</b><small>${esc(sub)}</small></span>
    <span class="car-lr"><small>Batteri</small><b>${val(c.battery)} %</b><em>${val(c.range, 0, 'km')}</em></span>
    <span class="car-lb">${socBar(c)}${c.today.km != null ? `<span class="car-ln"><span><b>${nf(c.today.km, 1)}</b> km i dag</span></span>` : ''}</span>`;
}
function drawLive() {
  const el = document.getElementById('cgCarLive'); if (!el) return; const c = S.pages?.car ? D : null; const show = !!c?.kind; if (el.hidden === show) el.hidden = !show; if (!show) return;
  el.dataset.k = c.kind; put(el, `<button type="button" class="car-live" data-view="car" aria-label="${esc(`${c.name}: ${stateOf(c).t}. Åbn Bil`)}">${liveHtml(c)}</button>`);
}

// ---------- the page ----------
const put = (el, html) => { if (el && el._car !== html) { el.innerHTML = html; el._car = html; } };
const fact = (l, v, cls = '') => `<div class="car-f ${cls}"><span>${esc(l)}</span><b>${esc(v)}</b></div>`;
const plate = (cls, title, body, side = '') => `<section class="car-p ${cls}"><div class="car-ph"><h2>${title}</h2>${side}</div>${body}</section>`;
function pHero(c) {
  const s = stateOf(c); const where = placeOf(c);
  return `<section class="car-p car-hero" data-k="${s.k}"><div class="car-h1"><span class="car-hi">${ICON}</span><div><h2>${esc(c.name)}</h2><small>${esc(where || 'Sted ukendt')}</small></div><span class="car-pill">${esc(s.t)}${c.kind === 'drive' && c.speed != null ? ` · ${nf(c.speed, 0)} km/t` : ''}</span></div>
    <div class="car-soc"><b>${val(c.battery)}<small>%</small></b><span>${val(c.range, 0, 'km')} rækkevidde</span></div>${socBar(c)}
    <div class="car-fs">${fact('Inde', c.inside == null ? '–' : `${nf(c.inside, 1)}°`)}${fact('Ude', c.outside == null ? '–' : `${nf(c.outside, 1)}°`)}${fact('Kilometertal', val(c.odometer, 0, 'km'))}${fact('Døre', c.locked == null ? '–' : c.locked ? 'Låst' : 'Ulåst', c.locked === false ? 'warn' : '')}${fact('Vagttilstand', c.sentry ? 'Til' : 'Fra')}${fact('Klima', c.climate ? 'Til' : 'Fra')}</div></section>`;
}
function pMap(c) {
  if (c.lat == null || c.lon == null) return plate('car-mapp', 'Hvor er bilen', '<p class="car-q">Bilens position er ikke kendt lige nu.</p>');
  const z = 15; const n = TS * 2 ** z; const s = Math.sin((Math.max(-85, Math.min(85, c.lat)) * Math.PI) / 180); const cx = ((c.lon + 180) / 360) * n; const cy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n; const tx = Math.floor(cx / TS); const ty = Math.floor(cy / TS); const tiles = [];
  for (let x = tx - 2; x <= tx + 2; x += 1) for (let y = ty - 1; y <= ty + 1; y += 1) tiles.push(`<img alt="" draggable="false" loading="lazy" src="/api/x/tiles/${z}/${x}/${y}" style="left:calc(50% + ${Math.round(x * TS - cx)}px);top:calc(50% + ${Math.round(y * TS - cy)}px)">`);
  return plate('car-mapp', 'Hvor er bilen', `<div class="car-map" role="img" aria-label="${esc(`Kort: ${c.name} er ${placeOf(c) || 'her'}`)}"><div class="car-tiles">${tiles.join('')}</div><span class="car-pin">${ICON}</span></div>`, `<span class="car-s">${esc(placeOf(c))}</span>`);
}
function pCharge(c) {
  const f = firstBlock(c); const run = f && f.t <= Date.now();
  const state = c.charging ? 'Lader nu' : c.plugged ? 'Tilsluttet' : 'Ikke tilsluttet';
  const figs = [fact('Effekt', val(c.power, 1, 'kW')), fact('Ladet nu', val(c.added, 1, 'kWh')), fact('Hastighed', val(c.rate, 0, 'km/t')), fact('Ladegrænse', val(c.limit, 0, '%')), c.finish ? fact('Færdig', dayHm(c.finish)) : '', fact('I dag', `${val(c.today.kwh, 1, 'kWh')}`), fact('Pris i dag', val(c.today.cost, 2, 'kr')), fact('Denne måned', val(c.month.kwh, 0, 'kWh'))].join('');
  const plan = c.plan.blocks.length ? `<div class="car-plan"><div class="car-pl"><b>${esc(run ? 'Ladeplanen er i gang' : `Starter ${dayHm(f.t)}`)}</b><span>${[c.plan.kwh != null ? `${nf(c.plan.kwh, 1)} kWh` : '', c.plan.cost != null ? `${nf(c.plan.cost, 2)} kr` : ''].filter(Boolean).join(' · ')}</span></div>${track(c)}</div>` : '<p class="car-q">Ingen ladeplan lige nu.</p>';
  return plate('car-chg', 'Opladning', `<div class="car-fs">${figs}</div>${plan}`, `<span class="car-s${c.charging ? ' on' : ''}">${esc(state)} · ${esc(MODE[c.mode] || c.mode || '–')}</span>`);
}
function pTyres(c) {
  const t = c.tyres; const cell = (l, x) => `<div class="car-ty"><span>${l}</span><b>${x == null ? '–' : nf(x, 1)}</b><small>bar</small></div>`;
  return plate('car-typ', 'Dæktryk', `<div class="car-tys">${cell('Venstre for', t.fl)}${cell('Højre for', t.fr)}<span class="car-tyi">${ICON}</span>${cell('Venstre bag', t.rl)}${cell('Højre bag', t.rr)}</div>`);
}
function pDrive(c) {
  const d = c.drive; const trip = d.lastAt ? `${ago(d.lastAt)}${d.from != null && d.to != null ? ` · ${nf(d.from, 0)} → ${nf(d.to, 0)} %` : ''}` : '';
  return plate('car-drp', 'Kørsel', `<div class="car-fs">${fact('I dag', val(c.today.km, 1, 'km'))}${fact('Seneste tur', val(d.lastKm, 1, 'km'))}${fact('Ture i alt', val(d.trips))}${fact('Kørt i alt', val(d.total, 0, 'km'))}${fact('Effektivitet', val(d.monthly, 0, '%'))}</div>${trip ? `<p class="car-q">Seneste tur ${esc(trip)}</p>` : ''}`);
}
function pEcon(c) {
  const e = c.econ; const l = c.lastCharge; const line = l.at ? [ago(l.at), l.place, l.kwh != null ? `${nf(l.kwh, 1)} kWh` : '', l.from != null && l.to != null ? `${nf(l.from, 0)} → ${nf(l.to, 0)} %` : ''].filter(Boolean).join(' · ') : '';
  return plate('car-ecp', 'Økonomi', `<div class="car-fs">${fact('Pris pr. km', val(e.costKm, 2, 'kr'))}${fact('Batteriscore', val(e.score, 0, '%'))}${fact('Opladninger', val(e.charges))}${fact('Mangler pris', val(e.needPrice), e.needPrice ? 'warn' : '')}${fact('Seneste opladning', val(l.cost, 2, 'kr'))}</div>${line ? `<p class="car-q">Seneste opladning ${esc(line)}</p>` : ''}`);
}
const PARTS = { hero: pHero, map: pMap, charge: pCharge, tyres: pTyres, drive: pDrive, econ: pEcon };
function draw() {
  drawLive(); const root = document.getElementById('carRoot'); if (!root) return;
  if (!D) { if (!root.firstChild) root.innerHTML = '<p class="car-q">Henter bilen …</p>'; return; }
  if (!root.querySelector('.car-grid')) root.innerHTML = `<div class="car-grid">${Object.keys(PARTS).map((k) => `<div class="car-c car-c-${k}" data-car="${k}"></div>`).join('')}</div><p class="car-foot">Bilen styres fra Tesla-siden i Home Assistant. Her kan du se, hvordan den har det.</p>`;
  root.dataset.k = stateOf(D).k;
  for (const [k, fn] of Object.entries(PARTS)) put(root.querySelector(`[data-car="${k}"]`), fn(D));
}

// ---------- data ----------
async function load(force) {
  if (busy || document.hidden || !S.pages?.car) return; const onPage = S.view === 'car'; const onHome = !S.view || S.view === 'home'; if (!onPage && !onHome) return;
  if (!force && Date.now() - last < (onPage ? 5000 : 15000)) return; busy = true; last = Date.now();
  try { D = await api('/api/x/car'); draw(); } catch { /* the last figures stay until the next try */ } finally { busy = false; }
}

export function init(cg) {
  if (!TOOL_PAGES.some(([k]) => k === 'car')) TOOL_PAGES.push(['car', 'Bil', ICON, '#22b8cf']);
  TOOL_PATH.car = '/api/x/car';
  cg.tool('car', () => `${cg.pageHead({ view: 'car', title: 'Bil', meta: '' })}<div class="car-root" id="carRoot"></div>`);
  cg.toolDone((view) => { if (view === 'car') { draw(); load(true); } });
  cg.afterRender(() => { drawLive(); load(); });
  setInterval(() => load(), 5000);
}
