// Kontrolrum · car.js – the car's page and the front page's car card (Claude AI, 2026-11-18; owner: "Vi mangler også hele Bil fanen … hvis den er
// planlagt ladning, lader eller køre så skal der dukke noget op på forsiden ligesom i HA"). READ ONLY: the car is driven from Home Assistant's
// Tesla page and nowhere else. One template render (at most every 8 seconds) gives every figure; buildCar() applies the same rules as HA's card.
// The car's and the charger's entity names come from Indstillinger (settings.car.prefix / chargerPrefix, e.g. "minbil" ->
// sensor.minbil_battery, and "lader" -> sensor.lader_charger_mode). Nothing of a particular car is built in.
const SENSORS = ['battery', 'range', 'odometer', 'temperature_inside', 'temperature_outside', 'home_charging_power', 'charger_power', 'charging_rate', 'charging', 'time_charge_complete', 'shift_state', 'speed',
  'tpms_front_left', 'tpms_front_right', 'tpms_rear_left', 'tpms_rear_right', 'trips', 'last_trip', 'total_distance', 'monthly_performance', 'cost_per_km', 'battery_efficiency_score', 'charges', 'charges_needing_price',
  'last_charge', 'distance_today', 'plan_target_soc', 'planned_charge_cost', 'planned_charge_energy', 'home_charging_energy_today', 'home_charging_cost_today', 'home_charging_energy_this_month'];
const clean = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
/** The entity ids for one car: { E(x), ids, id: { … } }. */
export function carIds(cfg = {}) {
  const c = clean(cfg.prefix); const ch = clean(cfg.chargerPrefix);
  const E = (x) => `sensor.${c}_${x}`;
  const id = {
    charging: `binary_sensor.${c}_charging`, plugged: `binary_sensor.${c}_plugged_in`, chargerMode: `sensor.${ch}_charger_mode`, session: `sensor.${ch}_session_total_charge`,
    mode: `select.${c}_charge_mode`, lock: `lock.${c}_lock`, sentry: `switch.${c}_sentry_mode_2`, climate: `climate.${c}_climate`, limit: `number.${c}_charge_limit`,
    tracker: `device_tracker.${c}_location_tracker`, plan: `sensor.${c}_next_charge_start`, lastTrip: `sensor.${c}_last_trip`, lastCharge: `sensor.${c}_last_charge`,
  };
  const ids = SENSORS.map(E).concat([id.charging, id.plugged, id.chargerMode, id.session, id.mode, id.lock, id.sentry, id.climate, id.limit, id.tracker]);
  return { E, id, ids, configured: !!c };
}
const template = ({ ids, id }) => `{% set ns = namespace(o={}, b=[]) %}{% for i in ${JSON.stringify(ids)} %}{% set ns.o = dict(ns.o, **{i: states(i)}) %}{% endfor %}
{% set p = states['${id.plan}'] %}{% set t = states['${id.tracker}'] %}{% set lt = states['${id.lastTrip}'] %}{% set lc = states['${id.lastCharge}'] %}
{% set pa = p.attributes if p else {} %}{% set ta = t.attributes if t else {} %}{% set la = lt.attributes if lt else {} %}{% set ca = lc.attributes if lc else {} %}
{% for b in (pa.get('blocks') or []) %}{% set ns.b = ns.b + [{'start': b.start | string, 'end': b.end | string, 'kwh': b.kwh, 'cost': b.cost}] %}{% endfor %}
{{ {'s': ns.o, 'blocks': ns.b, 'deadline': pa.get('deadline') | string, 'priceLimit': pa.get('price_limit'), 'above': pa.get('above_limit_kwh'), 'lat': ta.get('latitude'), 'lon': ta.get('longitude'),
  'trip': {'at': la.get('ended_at') | string, 'from': la.get('start_battery_pct'), 'to': la.get('end_battery_pct')},
  'charge': {'at': ca.get('ended_at') | string, 'kwh': ca.get('kwh'), 'place': ca.get('location_name'), 'from': ca.get('start_battery_pct'), 'to': ca.get('end_battery_pct')}} | tojson }}`;

const num = (x) => { if (x == null || x === '' || typeof x === 'boolean') return null; const n = Number(x); return Number.isFinite(n) ? n : null; };
const time = (x) => { const t = Date.parse(x); return Number.isFinite(t) ? t : null; };
const bar = (x) => { const n = num(x); return n == null ? null : Math.round((n > 10 ? n / 14.5038 : n) * 10) / 10; };   // Tesla reports psi
const CHARGING = new Set(['on', 'charging', 'starting', 'true']);

export function buildCar(raw, now = Date.now(), cfg = {}) {
  const { E, id } = carIds(cfg);
  const s = raw?.s || {}; const g = (x) => s[E(x)]; const n = (x) => num(g(x));
  const place = s[id.tracker]; const home = place === 'home'; const away = place != null && !home && place !== 'unknown' && place !== 'unavailable';
  const homePower = n('home_charging_power'); const carPower = n('charger_power'); const power = away ? carPower : homePower ?? carPower;
  // the charger decides at home: the car's own sensor can stay "charging" while it sleeps after a short charge
  const said = CHARGING.has(String(g('charging')).toLowerCase()) || s[id.charging] === 'on';
  const charging = power != null && !away ? power > 0.1 : said || (power != null && power > 0.1);
  const plugged = s[id.plugged] === 'on'; const chargerMode = s[id.chargerMode]; const mode = s[id.mode];
  const blocks = (raw?.blocks || []).map((b) => ({ t: time(b.start), e: time(b.end), kwh: num(b.kwh), cost: num(b.cost) })).filter((b) => b.t != null && b.e != null && b.e > now);
  const held = mode === 'smart' && num(raw?.priceLimit) != null && (num(raw?.above) ?? 0) >= 0.5;
  const planned = plugged && home && chargerMode !== 'disconnected' && !!mode && !['off', 'manual', 'unknown', 'unavailable'].includes(mode) && (blocks.length > 0 || held);
  const gear = ['D', 'R', 'N'].includes(String(g('shift_state')).toUpperCase()) ? String(g('shift_state')).toUpperCase() : null;
  const kind = charging ? 'charge' : planned ? 'plan' : gear ? 'drive' : null;
  const sum = (k) => blocks.reduce((a, b) => a + (b[k] || 0), 0); const last = blocks.length ? blocks[blocks.length - 1].e : null;
  const finish = blocks.length > 1 ? last : time(g('time_charge_complete'));
  return { name: cfg.name || '', at: now, kind, gear, place: place ?? null, home, lat: num(raw?.lat), lon: num(raw?.lon), battery: n('battery'), range: n('range'), odometer: n('odometer'), inside: n('temperature_inside'), outside: n('temperature_outside'), speed: n('speed'),
    locked: s[id.lock] === 'locked' ? true : s[id.lock] === 'unlocked' ? false : null, sentry: s[id.sentry] === 'on', climate: !['off', 'unknown', 'unavailable', undefined].includes(s[id.climate]),
    plugged, charging, chargerMode: chargerMode ?? null, power, rate: n('charging_rate'), added: num(s[id.session]), finish, target: n('plan_target_soc'), limit: num(s[id.limit]), mode: mode ?? null,
    plan: { active: planned, blocks, kwh: n('planned_charge_energy') ?? sum('kwh'), cost: n('planned_charge_cost') ?? sum('cost'), deadline: time(raw?.deadline) },
    today: { km: n('distance_today'), kwh: n('home_charging_energy_today'), cost: n('home_charging_cost_today') }, month: { kwh: n('home_charging_energy_this_month') },
    tyres: { fl: bar(g('tpms_front_left')), fr: bar(g('tpms_front_right')), rl: bar(g('tpms_rear_left')), rr: bar(g('tpms_rear_right')) },
    drive: { trips: n('trips'), lastKm: n('last_trip'), total: n('total_distance'), monthly: n('monthly_performance'), lastAt: time(raw?.trip?.at), from: num(raw?.trip?.from), to: num(raw?.trip?.to) },
    econ: { costKm: n('cost_per_km'), score: n('battery_efficiency_score'), charges: n('charges'), needPrice: n('charges_needing_price') },
    lastCharge: { cost: n('last_charge'), kwh: num(raw?.charge?.kwh), at: time(raw?.charge?.at), place: raw?.charge?.place || null, from: num(raw?.charge?.from), to: num(raw?.charge?.to) } };
}

export class CarView {
  // getCfg() -> settings.car ({ name, prefix, chargerPrefix }); no prefix = no car set up (nothing is asked of HA)
  constructor(ha, getCfg = () => ({})) { this.ha = ha; this.getCfg = getCfg; this.cache = null; }
  async view() {
    const cfg = this.getCfg() || {}; const key = `${cfg.prefix}|${cfg.chargerPrefix}|${cfg.name}`;
    if (this.cache && this.cacheKey === key && Date.now() - this.cache.at < 8000) return this.cache;
    const ids = carIds(cfg);
    const raw = ids.configured ? await this.ha.templateJson(template(ids), 15_000) : null;
    this.cacheKey = key; this.cache = { ...buildCar(raw, Date.now(), cfg), configured: ids.configured }; return this.cache;
  }
}
