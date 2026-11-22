// Styring = the house's own room control (owner 2026-11-18: "jeg bruger kun det der er i rum styring i HA … det skal matche det
// med knapper styring og info"). Read live from the Home Assistant dashboard itself (Hjem Overblik → Alle Rum): the room overview
// card names the rooms and their facts, each room's pop-up holds its light profile, lamps, info, media and control buttons. A change
// in that dashboard shows here by itself. Only what the pop-ups offer can be pressed: every command is checked against this list.
const TOGGLE = new Set(['light', 'switch', 'fan', 'input_boolean', 'automation', 'valve', 'cover']);
// Never from here, whatever a dashboard button says: restarts and shutdowns of the house's systems.
const NEVER = /restart|genstart|shut_?down|reboot/i;
const domainOf = (id) => String(id || '').split('.')[0];
const plain = (x) => (typeof x === 'string' && x && !x.includes('[[[') ? x.trim() : '');
const isId = (x) => typeof x === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(x);
const list = (x) => (Array.isArray(x) ? x : []);

function tapOf(c) {
  const t = c.tap_action;
  if (t && typeof t === 'object' && t.action) return t;
  return { action: c.type === 'custom:button-card' ? 'toggle' : 'more-info' };   // each card type's own default
}
function pushOnce(arr, item) { if (!arr.some((x) => x.id === item.id)) arr.push(item); }

// One pop-up, in the order it is drawn. The sections: its Lys / Info / Media panes (local-conditional cards named <room>_lys,
// _enheter, _media, _playstation); outside them the buttons above a "Styring" heading are the room's modes, the ones below its controls.
export function parsePopup(popup) {
  const out = { profile: null, lights: [], modes: [], controls: [], info: [], media: [], vacuums: [], status: null };
  let below = false;
  const seen = (c, pane) => {
    const type = c.type || ''; const id = isId(c.entity) ? c.entity : ''; const dom = domainOf(id);
    const name = plain(c.variables?.name) || plain(c.name); const icon = plain(c.variables?.icon) || plain(c.icon);
    if (c.name === 'Rumstatus' && c.variables) { out.status = c.variables; return; }
    if (type === 'custom:button-card' && !id && /^(styr|scener)/i.test(name)) { below = true; return; }
    if (id && NEVER.test(id)) return;
    if (type === 'custom:mini-media-player' || type === 'custom:firemote-card' || type === 'media-control') { if (dom === 'media_player') pushOnce(out.media, { id, name }); return; }
    if (dom === 'vacuum') { pushOnce(out.vacuums, { id, name }); return; }
    if (!id || (type !== 'custom:button-card' && type !== 'tile')) return;
    const tap = tapOf(c); const act = tap.action; const svc = tap.perform_action || tap.service;
    if ((act === 'perform-action' || act === 'call-service') && svc === 'input_select.select_option') {
      const value = (tap.data || tap.service_data)?.option; const ent = (tap.target?.entity_id) || (tap.data || tap.service_data)?.entity_id || id;
      if (typeof value === 'string' && isId(ent)) { out.profile ||= { id: ent, options: [] }; if (out.profile.id === ent && !out.profile.options.some((o) => o.value === value)) out.profile.options.push({ label: name || value, value, icon }); }
      return;
    }
    const toggles = act === 'toggle' && c.template !== 'sensor_big' && TOGGLE.has(dom);
    // a lamp in the Lys pane – or, in a small room without panes, simply above the controls
    if (dom === 'light' && (pane === 'lights' || (!pane && !below && toggles))) { pushOnce(out.lights, { id, name, icon }); return; }
    if (pane === 'info' || pane === 'gaming' || !toggles) {
      if (toggles && dom === 'switch') pushOnce(out.controls, { id, name, icon });
      else if (pane === 'info' || c.template === 'sensor_big' || type === 'tile') pushOnce(out.info, { id, name, icon });
      return;
    }
    pushOnce(below ? out.controls : out.modes, { id, name, icon });
  };
  const walk = (c, pane) => {
    if (Array.isArray(c)) { for (const x of c) walk(x, pane); return; }
    if (!c || typeof c !== 'object') return;
    let p = pane;
    if (c.type === 'custom:local-conditional-card') { const m = /_(lys|enheter|media|playstation)$/.exec(String(c.id || '')); p = m ? { lys: 'lights', enheter: 'info', media: 'media', playstation: 'gaming' }[m[1]] : pane; }
    seen(c, p);
    for (const k of ['card', 'cards']) if (c[k]) walk(c[k], p);
  };
  walk(popup.cards || popup.card || [], '');
  return out;
}

// The view "Alle Rum" → the rooms, in the overview card's order.
const GENERIC = { switch: 'Tænder og slukker enheden', input_boolean: 'Slår funktionen til og fra', automation: 'Automatik, der kører af sig selv, når den er slået til', light: 'Tænder og slukker lyset', fan: 'Tænder og slukker ventilatoren', valve: 'Åbner og lukker', cover: 'Åbner og lukker' };
// the room's list under "Automatik & enheder": the pop-up's buttons, the overview's actions, then the room's automatics – as Home Assistant's room card does it
function automatics(r, v, actions) {
  const out = r.controls.map((x) => ({ ...x, desc: GENERIC[domainOf(x.id)] || 'Slår til og fra' }));
  const lamps = new Set(r.lights.map((x) => x.id)); const has = (id) => out.some((x) => x.id === id) || r.modes.some((x) => x.id === id);
  const add = (id, name, icon, desc, role) => { if (isId(id) && TOGGLE.has(domainOf(id)) && !NEVER.test(id) && !lamps.has(id) && !has(id)) out.push({ id, name, icon, desc, role }); };
  for (const a of actions) add(a.entity, a.name, a.icon, GENERIC[domainOf(a.entity)]);
  add(v.automation, 'Presence-automatik', 'mdi:motion-sensor', '', 'presence'); add(v.ambient, 'Ambient lys', 'mdi:lamp-outline', 'Holder et dæmpet stemningslys, når rummet er tomt');
  for (const id of list(v.al)) add(id, 'Adaptive Lighting', 'mdi:theme-light-dark', 'Lysets farve og styrke følger døgnets rytme');
  add(v.persistent, 'Kræv vedvarende presence', 'mdi:account-clock-outline', 'Lyset tændes først ved vedvarende bevægelse – ikke når nogen bare går forbi'); add(v.luxKrav, 'Lux-krav', 'mdi:brightness-auto', 'Lyset tændes kun, når det er mørkt nok i rummet');
  for (const x of out) if (x.id === v.automation) { x.role = 'presence'; x.desc = 'Tænder og slukker lyset efter bevægelse i rummet'; }
  return out;
}
const same = (a, b) => { const f = (x) => String(x || '').toLowerCase().replace(/(et|en)$/, ''); return f(a) === f(b); };

export function parseRooms(view, climateRooms = []) {
  const cards = list(view?.cards);
  const over = cards.find((c) => c.type === 'custom:ha-home-room-overview-card-v3');
  const pops = new Map(cards.filter((c) => c.type === 'custom:bubble-card' && c.card_type === 'pop-up' && c.hash).map((c) => [c.hash, c]));
  return list(over?.rooms).map((r) => {
    const pop = pops.get(r.popup); const p = pop ? parsePopup(pop) : parsePopup({}); const v = p.status || {};
    const { status: _skip, ...rest } = p;
    const vc = climateRooms.find((x) => (r.outdoor && x.outdoor) || (r.climate && x.climate === r.climate) || (r.temperature && x.temperature === r.temperature) || same(x.name, r.name)) || {};
    const actions = list(r.actions).filter((x) => isId(x?.entity) && !NEVER.test(x.entity)); const key = plain(v.room_key);
    rest.controls = automatics(p, v, actions);
    return { id: String(r.popup || r.name).replace(/^#/, ''), key, name: r.name, icon: r.icon, accent: r.accent, outdoor: !!r.outdoor, comfort: vc.comfort || '', mould: vc.mould || '', sun: vc.sun || '',
      override: v.override || '', ambient: v.ambient || '', automation: v.automation || '', timer: v.timer || '', luxLimit: v.luxThreshold || '', lock: key ? `timer.scene_las_${key}` : '',
      quick: actions.filter((x) => TOGGLE.has(domainOf(x.entity)) || domainOf(x.entity) === 'media_player').slice(0, 2).map((x) => ({ id: x.entity, name: x.name, icon: x.icon })),
      temp: (r.outdoor && vc.temperature) || r.temperature || v.temp || '', hum: (r.outdoor && vc.humidity) || r.humidity || v.humidity || '', weather: vc.weather || '', observed: vc.observed || '', rainToday: vc.rain_today || '', degreeDays: vc.degree_days || '', co2: vc.co2 || r.co2 || v.co2 || '', light: r.light || '', presence: r.presence || v.presence || '',
      opening: r.opening || '', openings: list(v.openings).filter(isId), climate: r.climate || v.climate || '', lux: v.lux || '', alert: r.alert || null,
      status: list(r.status).filter((x) => isId(x?.entity)), ...rest };
  });
}

// every entity a room shows
export function idsOf(rooms) {
  const s = new Set();
  for (const r of rooms) {
    for (const k of ['temp', 'hum', 'co2', 'light', 'presence', 'opening', 'climate', 'lux', 'comfort', 'mould', 'sun', 'override', 'ambient', 'automation', 'timer', 'luxLimit', 'lock', 'weather', 'observed', 'rainToday', 'degreeDays']) if (isId(r[k])) s.add(r[k]);
    if (r.outdoor) s.add('sun.sun');
    for (const x of r.quick || []) s.add(x.id);
    if (r.profile) s.add(r.profile.id); if (isId(r.alert?.entity)) s.add(r.alert.entity);
    for (const x of r.openings) s.add(x); for (const x of r.status) s.add(x.entity);
    for (const k of ['lights', 'modes', 'controls', 'info', 'media', 'vacuums']) for (const x of r[k]) s.add(x.id);
  }
  return [...s];
}

// what may be pressed: id → the kind of control it is
export function controlsOf(rooms) {
  const m = new Map();
  for (const r of rooms) {
    if (isId(r.light)) m.set(r.light, { kind: 'light' });
    if (isId(r.climate)) m.set(r.climate, { kind: 'climate' });
    for (const x of r.quick || []) if (!m.has(x.id)) { const d = domainOf(x.id); if (d === 'media_player') m.set(x.id, { kind: 'media' }); else if (TOGGLE.has(d)) m.set(x.id, { kind: d === 'light' ? 'light' : 'toggle' }); }
    if (r.profile) m.set(r.profile.id, { kind: 'profile', options: r.profile.options.map((o) => o.value) });
    for (const x of r.lights) m.set(x.id, { kind: 'light' });
    for (const x of [...r.modes, ...r.controls]) if (!m.has(x.id)) m.set(x.id, { kind: domainOf(x.id) === 'light' ? 'light' : 'toggle' });
    for (const x of r.media) m.set(x.id, { kind: 'media' });
    for (const x of r.vacuums) m.set(x.id, { kind: 'vacuum' });
  }
  return m;
}

// Better Thermostat keeps these two as JSON text: the radiator valves and the batteries of its thermostats
const json = (x) => { if (x && typeof x === 'object') return x; try { return JSON.parse(x); } catch { return {}; } };
export function valveOf(a) { const v = Object.values(json(a.calibration_balance) || {}).map((x) => Number(x?.['valve%'] ?? x?.valve ?? x?.position)).filter(Number.isFinite); return v.length ? Math.max(...v) : null; }
export function batteryOf(a, states) { const v = Object.entries(json(a.batteries) || {}).filter(([k]) => k.startsWith('climate.')).map(([, x]) => { const n = Number(x?.battery); if (x?.battery != null && Number.isFinite(n)) return n; const s = Number(states?.get?.(x?.battery_id)?.s); return Number.isFinite(s) ? s : NaN; }).filter(Number.isFinite); return v.length ? Math.min(...v) : null; }

const TTL = 5 * 60_000;
export class RoomControl {
  constructor(ha, cfg = () => ({}), onIds = null) { this.ha = ha; this.cfg = cfg; this.onIds = onIds; this.rooms = null; this.at = 0; this.ctl = new Map(); this.error = null; this.key = ''; this.hist = {}; this.histAt = 0; this.histBusy = false; }
  // what Home Assistant must stream to Kontrolrum for the rooms to show their state
  wanted() { return this.rooms ? idsOf(this.rooms) : []; }
  async load(force = false) {
    if (!force && this.rooms && Date.now() - this.at < TTL) return this.rooms;
    const { dashboard = 'hjem-overblik', view = 'cards' } = this.cfg() || {};
    try {
      const conf = await this.ha.send({ type: 'lovelace/config', url_path: dashboard });
      const heat = await this.ha.send({ type: 'lovelace/config', url_path: 'energi-overblik' }).catch(() => null);   // the Varme Center's rooms: feels-like, mould, CO₂
      let climateRooms = []; const seek = (o) => { if (Array.isArray(o)) o.forEach(seek); else if (o && typeof o === 'object') { if (o.type === 'custom:ha-room-climate-card' && Array.isArray(o.rooms)) climateRooms = o.rooms; else Object.values(o).forEach(seek); } }; seek(heat?.views);
      const rooms = parseRooms(list(conf?.views).find((v) => v.path === view), climateRooms);
      if (rooms.length) { if (!this.rooms) console.log(`[styring] ${rooms.length} rum læst fra Home Assistant (${idsOf(rooms).length} enheder, ${controlsOf(rooms).size} kan styres)`); this.rooms = rooms; this.ctl = controlsOf(rooms); this.error = null; const key = idsOf(rooms).sort().join(); if (key !== this.key) { this.key = key; this.onIds?.(); setTimeout(() => { const ids = idsOf(rooms); console.log(`[styring] ${ids.filter((id) => this.ha.states.has(id)).length} af ${ids.length} enheder har en tilstand`); }, 12_000).unref?.(); } } else this.error = 'Fandt ingen rum på HA-siden';
    } catch (e) { if (this.error !== e.message) console.log(`[styring] kunne ikke læse rummene fra Home Assistant: ${e.message}`); this.error = e.message; }
    this.at = Date.now();
    return this.rooms;
  }
  // the rooms (only while they change: "rev") and the state of everything in them
  async view() {
    const rooms = await this.load(); if (!rooms) return { rooms: [], states: {}, error: this.error };
    const states = {};
    for (const id of idsOf(rooms)) {
      const e = this.ha.states.get(id); if (!e) continue; const a = e.a || {};
      states[id] = { s: e.s, n: a.friendly_name, u: a.unit_of_measurement, dc: a.device_class, b: a.brightness, rgb: a.rgb_color, cm: a.supported_color_modes, v: a.volume_level, t: a.media_title, ar: a.media_artist, app: a.app_name, pct: a.percentage, lc: e.lc ? Math.round(e.lc * 1000) : null, fin: a.finishes_at };
      if (id.startsWith('weather.')) Object.assign(states[id], { wind: a.wind_speed, wu: a.wind_speed_unit, gust: a.wind_gust_speed, dir: a.wind_bearing, uv: a.uv_index });
      if (id === 'sun.sun') Object.assign(states[id], { rise: a.next_rising, set: a.next_setting });
      if (id.startsWith('climate.')) Object.assign(states[id], { cur: a.current_temperature, tgt: a.temperature, act: a.hvac_action, hum: a.current_humidity, step: a.target_temp_step, min: a.min_temp, max: a.max_temp, valve: valveOf(a), bat: batteryOf(a, this.ha.states) });
    }
    this.history(rooms);
    return { rooms, states, hist: this.hist, at: Date.now() };
  }
  // the last 24 hours of each room's temperature, hour by hour (read again every 15 minutes)
  history(rooms) {
    if (this.histBusy || Date.now() - this.histAt < 15 * 60_000 || !this.ha.statistics) return; this.histBusy = true;
    const ids = rooms.map((r) => r.temp).filter(isId); const now = Date.now();
    this.ha.statistics(ids, now - 24 * 3600e3, now, 'hour', ['mean']).then((st) => { const h = {}; for (const r of rooms) { const v = list(st?.[r.temp]).map((x) => Number(x.mean)).filter(Number.isFinite); if (v.length) h[r.id] = v.map((x) => Math.round(x * 100) / 100); } this.hist = h; this.histAt = Date.now(); }).catch(() => { this.histAt = Date.now() - 12 * 60_000; }).finally(() => { this.histBusy = false; });
  }
  // the room's own buttons: the same scripts and timers as the room card in Home Assistant
  async roomAct(room, op) {
    const r = this.rooms?.find((x) => x.id === room); if (!r) throw new Error('Ukendt rum'); const ha = this.ha; const lamps = r.lights.map((x) => x.id);
    if (op === 'lightson' || op === 'lightsoff') { if (!lamps.length) throw new Error('Rummet har ingen lamper'); return ha.callRaw('light', op === 'lightson' ? 'turn_on' : 'turn_off', {}, { entity_id: lamps }); }
    if (!r.key) throw new Error('Rummet har ikke den funktion');
    if (op === 'off') return ha.callRaw('script', 'rum_sluk_midlertidigt', { room: r.key });
    if (op === 'reset') return ha.callRaw('script', 'rum_nulstil_automatisk', { room: r.key });
    if ((op === 'lock' || op === 'unlock') && !ha.states.get(r.lock)) throw new Error('Rummet har ingen scenelås');
    if (op === 'lock') { await ha.callRaw('timer', 'start', { duration: '03:00:00' }, { entity_id: r.lock }); if (r.automation) await ha.callRaw('automation', 'turn_off', { stop_actions: false }, { entity_id: r.automation }); return null; }
    if (op === 'unlock') { await ha.callRaw('timer', 'cancel', {}, { entity_id: r.lock }); return ha.callRaw('script', 'rum_nulstil_automatisk', { room: r.key }); }
    throw new Error('Ukendt handling');
  }
  // one press, checked against what the pop-ups offer
  async act(id, op, value) {
    await this.load(); if (id.startsWith('room:')) return this.roomAct(id.slice(5), op);
    const c = this.ctl.get(id); if (!c) throw new Error('Den må ikke styres herfra');
    const dom = domainOf(id); const call = (svc, data = {}) => this.ha.callRaw(dom, svc, data, { entity_id: id });
    if (c.kind === 'profile') { if (op !== 'option' || !c.options.includes(value)) throw new Error('Ukendt lysprofil'); return call('select_option', { option: value }); }
    if (c.kind === 'light' && op === 'brightness') { const n = Math.round(Number(value)); if (!(n >= 1 && n <= 100)) throw new Error('Ugyldig lysstyrke'); return call('turn_on', { brightness_pct: n }); }
    if ((c.kind === 'light' || c.kind === 'toggle') && op === 'toggle') return call('toggle');
    if (c.kind === 'climate') { const e = this.ha.states.get(id)?.a || {}; const n = Number(value); if (op !== 'temp' || !Number.isFinite(n) || n < Number(e.min_temp ?? 5) || n > Number(e.max_temp ?? 35)) throw new Error('Ugyldig temperatur'); return call('set_temperature', { temperature: n }); }
    if (c.kind === 'media') {
      if (op === 'toggle') return call('toggle');
      if (op === 'playpause') return call('media_play_pause'); if (op === 'next') return call('media_next_track'); if (op === 'prev') return call('media_previous_track');
      if (op === 'volume') { const n = Number(value); if (!(n >= 0 && n <= 1)) throw new Error('Ugyldig lydstyrke'); return call('volume_set', { volume_level: n }); }
    }
    if (c.kind === 'vacuum') { if (op === 'start') return call('start'); if (op === 'pause') return call('pause'); if (op === 'home') return call('return_to_base'); }
    throw new Error('Ukendt handling');
  }
}
