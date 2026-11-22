// Styring: the house's everyday controls by floor and room, straight from Home Assistant's own areas – lights (on/off,
// brightness, white temperature and colour where the lamp has them), switches, covers, fans, locks, vacuums and scenes. Only entities placed in a room (themselves or via their
// device) are shown; hidden and config/diagnostic entities are left out, and so are platforms that must never be
// switched from here (the cars, UniFi's status LEDs). Every command is checked against that same list.

const DOMAINS = ['light', 'switch', 'cover', 'fan', 'lock', 'vacuum', 'scene'];
// Never from Kontrolrum: the family's cars and their chargers (only on HA's Tesla page), UniFi LEDs and PoE ports.
const SKIP_PLATFORMS = new Set(['unifi', 'tesla_fleet', 'tesla_custom', 'teslemetry', 'tessie', 'tesla_ble', 'ev_ledger', 'evledger', 'zaptec', 'monta', 'unifiprotect',
  'bambu_lab']); // the printer's own fans/lights: not mid-print from here
// Switches that are settings and belong elsewhere (Varme, Containere, the robot's own options …).
const SKIP_SWITCH_PLATFORMS = new Set(['adaptive_lighting', 'wavin_calefa', 'better_thermostat', 'qlima_control', 'adguard', 'unraid', 'roborock', 'dantherm', 'kiosk_warden']);
// Switches that are settings, not things in the room (TRV options, modes, schedules) – by entity id.
const SKIP_SWITCH = /thermostat|smart_temperature|_mode$|(^|_)skema|standby|child_lock|_led$|indicator|ubrugt/;
// Power to the house's own infrastructure: never switched from here (server, kiosk, network rack, ventilation).
// Power switches of machines that are not things in a room (the server, the wall screen …): a pattern from Indstillinger
// (home.skipPower) – the names differ from home to home.
const skipPowerRe = (p) => { try { return p ? new RegExp(p) : null; } catch { return null; } };
// Turning these off needs a confirmation (food in them, a print running, heat pumps, the pool).
export const CONFIRM_OFF = /fryser|koleskab|køleskab|kolesk|bambulab|printer|qlima|pool/;
// Opening these needs a confirmation (1.77, the iOS app asks for Face ID on it: "Åbn <navn>?"): a gate or a garage door –
// by its device class, else by its name/id. Blinds and curtains open without asking.
export const GATE_DC = new Set(['gate', 'garage']);
export const GATE_NAME = /port|garage|låge|gate/i;
const NOT_GATE_DC = new Set(['awning', 'blind', 'curtain', 'shade', 'shutter', 'window', 'damper']);
export const isGate = (id, name, dc) => id.startsWith('cover.') && !NOT_GATE_DC.has(dc) && (GATE_DC.has(dc) || GATE_NAME.test(id) || GATE_NAME.test(name || ''));
const LAYOUT_TTL = 5 * 60_000;

const OPS = {
  light: { toggle: ['light', 'toggle'], on: ['light', 'turn_on'], off: ['light', 'turn_off'], brightness: ['light', 'turn_on'], color_temp: ['light', 'turn_on'], color: ['light', 'turn_on'] },
  switch: { toggle: ['switch', 'toggle'], on: ['switch', 'turn_on'], off: ['switch', 'turn_off'] },
  fan: { toggle: ['fan', 'toggle'], on: ['fan', 'turn_on'], off: ['fan', 'turn_off'] },
  cover: { open: ['cover', 'open_cover'], close: ['cover', 'close_cover'], stop: ['cover', 'stop_cover'], position: ['cover', 'set_cover_position'] },
  lock: { lock: ['lock', 'lock'], unlock: ['lock', 'unlock'] },
  vacuum: { start: ['vacuum', 'start'], home: ['vacuum', 'return_to_base'] },
  scene: { activate: ['scene', 'turn_on'] },
};

// Room name off the front of an entity name ("Køkken Loft" in Køkken → "Loft").
export function shortName(name, area) {
  const n = String(name || '').trim();
  const a = String(area || '').trim();
  if (a && n.toLowerCase().startsWith(a.toLowerCase()) && n.length > a.length + 1) {
    const rest = n.slice(a.length).replace(/^[\s\-–:·_]+/, '');
    if (rest) return rest[0].toUpperCase() + rest.slice(1);
  }
  return n;
}

// Registry lists -> [{ floor, areas: [{ id, name, entities: [ids] }] }] and the allowed ids. Pure, for the tests.
export function buildLayout({ floors = [], areas = [], devices = [], entities = [], skipPower = '' }) {
  const SKIP_POWER = skipPowerRe(skipPower);
  const devArea = new Map(devices.filter((d) => !d.disabled_by).map((d) => [d.id, d.area_id]));
  const byArea = new Map();
  for (const e of entities) {
    const id = e.ei; const domain = id?.split('.')[0];
    if (!DOMAINS.includes(domain)) continue;
    if (e.hb || e.ec != null || SKIP_PLATFORMS.has(e.pl)) continue;
    if (domain === 'light' && /^hps_/.test(id.slice(6))) continue; // the radars' status LEDs
    if (domain === 'switch' && (SKIP_SWITCH_PLATFORMS.has(e.pl) || SKIP_SWITCH.test(id.slice(7)) || SKIP_POWER?.test(id))) continue;
    const area = e.ai || (e.di ? devArea.get(e.di) : null);
    if (!area) continue;
    (byArea.get(area) || byArea.set(area, []).get(area)).push(id);
  }
  const floorOf = new Map(floors.map((f) => [f.floor_id, f]));
  const groups = new Map();
  for (const a of areas) {
    const ids = byArea.get(a.area_id);
    if (!ids?.length) continue;
    const key = a.floor_id && floorOf.has(a.floor_id) ? a.floor_id : '';
    (groups.get(key) || groups.set(key, []).get(key)).push({ id: a.area_id, name: a.name, entities: ids.sort() });
  }
  const order = [...floors].sort((x, y) => (y.level ?? 0) - (x.level ?? 0) || x.name.localeCompare(y.name, 'da'));
  const out = order.filter((f) => groups.has(f.floor_id)).map((f) => ({ floor: f.name, areas: groups.get(f.floor_id) }));
  if (groups.has('')) out.push({ floor: out.length ? 'Andre rum' : '', areas: groups.get('') });
  for (const g of out) g.areas.sort((x, y) => x.name.localeCompare(y.name, 'da'));
  return { floors: out, ids: new Set(out.flatMap((g) => g.areas.flatMap((a) => a.entities))) };
}

const STATE_TPL = (ids) => `{% set ns = namespace(o={}) %}{% for i in ${JSON.stringify(ids)} %}{% set s = states[i] %}{% if s %}{% set a = s.attributes %}{% set ns.o = dict(ns.o, **{i: {
  's': s.state, 'n': a.get('friendly_name', i), 'b': a.get('brightness'), 'dim': (a.get('supported_color_modes') or []) | reject('in', ['onoff']) | list | count > 0,
  'pos': a.get('current_position'), 'sf': a.get('supported_features', 0), 'dc': a.get('device_class'), 'm': a.get('entity_id') if a.get('entity_id') is list else none,
  'ct': [a.get('min_color_temp_kelvin'), a.get('max_color_temp_kelvin')] if 'color_temp' in (a.get('supported_color_modes') or []) else none,
  'col': (a.get('supported_color_modes') or []) | select('in', ['hs', 'xy', 'rgb', 'rgbw', 'rgbww']) | list | count > 0,
  'k': a.get('color_temp_kelvin'), 'hs': a.get('hs_color')}}) %}{% endif %}{% endfor %}{{ ns.o | tojson }}`;

const domain = (id) => id.split('.')[0];

// Bulbs that share a name in a room (a lamp's single bulbs next to its group) become one tile: on when any is on,
// the brightest one's brightness, and every command goes to all of them. id = the ids joined with ",".
// The single bulbs of a light group in the same room are left out – the group's tile switches them all.
export function leavesOut(ids, states) {
  const members = new Set(ids.flatMap((id) => (Array.isArray(states[id]?.m) ? states[id].m : [])));
  return ids.filter((id) => !(members.has(id) && !Array.isArray(states[id]?.m)));
}

// Colour (1.74.0): what a lamp can do beyond brightness – a white temperature range (kelvin) and/or full colour – and what it
// shows now. Only the fields a lamp has are sent.
export function colorOf(s) {
  const o = {};
  const ct = Array.isArray(s?.ct) ? s.ct.map(Number) : null;
  if (ct && ct.every((x) => Number.isFinite(x) && x > 0) && ct[1] > ct[0]) o.ct = ct;
  if (s?.col) o.col = true;
  if (Number.isFinite(Number(s?.k)) && s.k != null) o.k = Math.round(Number(s.k));
  if (Array.isArray(s?.hs) && s.hs.length === 2 && s.hs.every((x) => Number.isFinite(Number(x)))) o.hs = s.hs.map((x) => Math.round(Number(x)));
  return o;
}

export function mergeSameName(list) {
  const out = []; const seen = new Map();
  for (const e of list) {
    const k = `${domain(e.id)}|${e.name.toLowerCase()}`;
    const m = seen.get(k);
    if (!m || domain(e.id) === 'scene') { const x = { ...e, n: 1 }; seen.set(k, x); out.push(x); continue; }
    m.id += `,${e.id}`; m.n += 1;
    if (e.s === 'on' && m.s !== 'on') m.s = 'on';
    if (e.s === 'on' && e.b != null) m.b = Math.max(m.b ?? 0, e.b);
    m.dim = m.dim || e.dim; m.confirm = m.confirm || e.confirm;
    if (!m.ct && e.ct) m.ct = e.ct;
    if (e.col) m.col = true;
  }
  return out;
}

export class HomeControl {
  constructor(ha, getSettings = () => ({})) { this.ha = ha; this.getSettings = getSettings; this.layout = null; this.layoutAt = 0; }

  async getLayout(force = false) {
    if (!force && this.layout && Date.now() - this.layoutAt < LAYOUT_TTL) return this.layout;
    if (!this.ha.status.connected) throw new Error('Ikke forbundet til Home Assistant');
    const [floors, areas, devices, disp] = await Promise.all([
      this.ha.send({ type: 'config/floor_registry/list' }).catch(() => []),
      this.ha.send({ type: 'config/area_registry/list' }),
      this.ha.send({ type: 'config/device_registry/list' }),
      this.ha.send({ type: 'config/entity_registry/list_for_display' }),
    ]);
    this.layout = buildLayout({ floors, areas, devices, entities: disp.entities || [], skipPower: this.getSettings()?.home?.skipPower || '' });
    this.layoutAt = Date.now();
    return this.layout;
  }

  async view(force = false) {
    const l = await this.getLayout(force);
    const ids = [...l.ids];
    const states = ids.length ? await this.ha.templateJson(STATE_TPL(ids), 30_000) : {};
    const floors = l.floors.map((g) => ({ floor: g.floor, areas: g.areas.map((a) => ({ id: a.id, name: a.name,
      entities: mergeSameName(leavesOut(a.entities.filter((id) => states[id]), states).map((id) => {
        const s = states[id];
        return { id, name: shortName(s.n, a.name), s: s.s, confirm: domain(id) === 'lock' || (domain(id) === 'switch' && CONFIRM_OFF.test(id)) || isGate(id, s.n, s.dc) || undefined, b: s.b == null ? null : Math.round((s.b / 255) * 100), dim: !!s.dim, pos: s.pos ?? null, sf: s.sf || 0, dc: s.dc || null, ...colorOf(s) };
      })) })).filter((a) => a.entities.length) })).filter((g) => g.areas.length);
    return { floors, at: Date.now() };
  }

  // One command on an entity from the list (or several of one kind: a tile that stands for bulbs with the same name).
  // value: brightness/position 0–100.
  async set(idList, op, value) {
    const l = await this.getLayout();
    const ids = [...new Set(String(idList).split(',').filter(Boolean))];
    if (!ids.length || ids.some((x) => !l.ids.has(x))) throw new Error('Den må ikke styres herfra');
    const domain = ids[0].split('.')[0];
    if (ids.some((x) => !x.startsWith(`${domain}.`))) throw new Error('Den må ikke styres herfra');
    const id = ids.length === 1 ? ids[0] : ids;
    const svc = OPS[domain]?.[op];
    if (!svc) throw new Error('Ukendt handling');
    let data;
    if (op === 'brightness') {
      const v = Math.round(Number(value));
      if (!Number.isFinite(v) || v < 0 || v > 100) throw new Error('Lysstyrke skal være 0–100');
      if (v === 0) return this.ha.callService('light', 'turn_off', id);
      data = { brightness_pct: v };
    }
    if (op === 'color_temp') {
      const v = Math.round(Number(value));
      if (!Number.isFinite(v) || v < 1000 || v > 12000) throw new Error('Farvetemperatur skal være 1000–12000 K');
      data = { color_temp_kelvin: v };
    }
    if (op === 'color') {
      const hs = Array.isArray(value) ? value.map(Number) : [];
      if (hs.length !== 2 || !(hs[0] >= 0 && hs[0] <= 360) || !(hs[1] >= 0 && hs[1] <= 100)) throw new Error('Farve skal være [nuance 0–360, mætning 0–100]');
      data = { hs_color: [Math.round(hs[0]), Math.round(hs[1])] };
    }
    if (op === 'position') {
      const v = Math.round(Number(value));
      if (!Number.isFinite(v) || v < 0 || v > 100) throw new Error('Position skal være 0–100');
      data = { position: v };
    }
    return this.ha.callService(svc[0], svc[1], id, data);
  }

  // "Sluk alt": every light in a room (or the whole house).
  async allOff(areaId) {
    const l = await this.getLayout();
    const areas = l.floors.flatMap((g) => g.areas).filter((a) => !areaId || a.id === areaId);
    if (areaId && !areas.length) throw new Error('Ukendt rum');
    const lights = areas.flatMap((a) => a.entities).filter((id) => id.startsWith('light.'));
    if (lights.length) await this.ha.callService('light', 'turn_off', lights);
    return lights.length;
  }
}
