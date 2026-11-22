// Cards whose data lives in Home Assistant (no own API needed): Zigbee2MQTT, ESPHome, UniFi Protect, Uptime Kuma.
// Each renders one template through HA's REST API (globals.haTemplate).

// Right after a restart (of Kontrolrum or of Home Assistant) the websocket is not up yet. That is a short wait, not an API
// error: the adapter throws HaWaiting, and the server (haWaitResult) keeps the last figures or shows "Venter på Home
// Assistant" and tries again shortly. Only when HA has been away longer than HA_WAIT_MS is it the error it used to be.
export const HA_WAIT_MS = 3 * 60_000;
export const HA_RETRY_MS = 20_000;
export class HaWaiting extends Error {
  constructor() { super('Ikke forbundet til Home Assistant'); this.name = 'HaWaiting'; this.haWait = true; }
}
const need = (g) => { if (!g.haTemplate) throw new HaWaiting(); return g.haTemplate; };

/**
 * What to store when an adapter could not run because Home Assistant is not connected.
 * prev: the last stored result; downSince: when HA was last seen going away (or the server started); null = not waiting.
 * Returns the result to store, or null when the wait is over (store the plain error then).
 */
export function haWaitResult(prev, downSince, now = Date.now()) {
  if (downSince == null || now - downSince > HA_WAIT_MS) return null;
  if (prev?.ok && !prev.waiting) return { ...prev, waiting: true };       // keep the last figures while HA comes back
  if (prev?.ok && prev.waiting) return prev;
  return { ok: true, waiting: true, at: now, ms: 0, data: { metrics: [{ label: 'Home Assistant', value: 'venter …', tip: 'Venter på Home Assistant – prøver igen om lidt' }], note: 'Venter på Home Assistant' } };
}
const devName = "device_attr(d,'name_by_user') or device_attr(d,'name')";

export const z2m = {
  id: 'z2m',
  label: 'Zigbee2MQTT (via Home Assistant)',
  fields: [],
  async fetch({ globals }) {
    const t = need(globals);
    const d = await t(`{% set ids = integration_entities('mqtt') %}{% set devs = ids | map('device_id') | reject('none') | unique | list %}{% set ns = namespace(off=[], low=[], total=0) %}{% for d in devs %}{% set n = ${devName} %}{% if 'Bridge' not in (n or '') %}{% set ns.total = ns.total + 1 %}{% set ents = device_entities(d) %}{% if ents | count > 0 and (ents | reject('is_state','unavailable') | list | count) == 0 %}{% set ns.off = ns.off + [n] %}{% endif %}{% endif %}{% endfor %}{% for e in ids if e.startswith('sensor.') and state_attr(e,'device_class') == 'battery' and states(e) | is_number and states(e) | float < 25 %}{% set ns.low = ns.low + [{'name': device_attr(device_id(e),'name_by_user') or device_attr(device_id(e),'name'), 'pct': states(e) | float}] %}{% endfor %}{{ {'total': ns.total, 'offline': ns.off, 'low': ns.low, 'bridge': states('binary_sensor.zigbee2mqtt_bridge_connection_state'), 'version': states('sensor.zigbee2mqtt_bridge_version'), 'permit': states('switch.zigbee2mqtt_bridge_permit_join')} | tojson }}`);
    return {
      version: d.version !== 'unknown' ? d.version : undefined,
      metrics: [
        { label: 'Enheder', value: d.total },
        { label: 'Offline', value: d.offline.length, state: d.offline.length ? 'warning' : undefined },
        { label: 'Lavt batteri', value: d.low.length, state: d.low.length ? 'warning' : undefined },
        { label: 'Bro', value: d.bridge === 'on' ? 'forbundet' : 'afbrudt', state: d.bridge === 'on' ? undefined : 'critical' },
        { label: 'Nye enheder', value: d.permit === 'on' ? 'tilladt' : 'lukket' },
      ],
      alerts: [
        ...(d.bridge !== 'on' ? [{ level: 'critical', text: 'Zigbee2MQTT-broen er ikke forbundet' }] : []),
        ...(d.offline.length ? [{ level: 'warning', text: `${d.offline.length} Zigbee-enhed${d.offline.length > 1 ? 'er' : ''} offline: ${d.offline.slice(0, 4).join(', ')}` }] : []),
      ],
      lists: [
        { title: 'Offline', items: d.offline.map((n) => ({ title: n })) },
        { title: 'Lavt batteri', items: d.low.sort((a, b) => a.pct - b.pct).map((b) => ({ title: b.name, meta: `${Math.round(b.pct)} %` })) },
      ],
    };
  },
};

export const esphome = {
  id: 'esphome',
  label: 'ESPHome (via Home Assistant)',
  fields: [],
  async fetch({ globals }) {
    const t = need(globals);
    const d = await t(`{% set ids = integration_entities('esphome') %}{% set devs = ids | map('device_id') | reject('none') | unique | list %}{% set ns = namespace(off=[], upd=[], all=[]) %}{% for d in devs %}{% set ents = device_entities(d) %}{% set n = ${devName} %}{% set ns.all = ns.all + [n] %}{% if ents | count > 0 and (ents | reject('is_state','unavailable') | list | count) == 0 %}{% set ns.off = ns.off + [n] %}{% endif %}{% endfor %}{% for e in ids if e.startswith('update.') and is_state(e,'on') %}{% set ns.upd = ns.upd + [{'name': device_attr(device_id(e),'name_by_user') or device_attr(device_id(e),'name'), 'from': state_attr(e,'installed_version'), 'to': state_attr(e,'latest_version')}] %}{% endfor %}{{ {'total': devs | count, 'offline': ns.off, 'updates': ns.upd, 'all': ns.all} | tojson }}`);
    return {
      metrics: [
        { label: 'Enheder', value: d.total },
        { label: 'Online', value: d.total - d.offline.length },
        { label: 'Offline', value: d.offline.length, state: d.offline.length ? 'warning' : undefined },
        { label: 'Opdateringer', value: d.updates.length, state: d.updates.length ? 'warning' : undefined },
      ],
      alerts: d.offline.length ? [{ level: 'warning', text: `ESPHome offline: ${d.offline.join(', ')}` }] : [],
      lists: [
        { title: 'Enheder', items: d.all.sort().map((n) => ({ title: n, meta: d.offline.includes(n) ? 'offline' : 'online', done: !d.offline.includes(n) })) },
        { title: 'Firmware klar', items: d.updates.map((u) => ({ title: u.name, sub: `${u.from || '?'} → ${u.to || '?'}` })) },
      ],
    };
  },
};

export const protect = {
  id: 'protect',
  label: 'UniFi Protect (via Home Assistant)',
  fields: [],
  async fetch({ globals }) {
    const t = need(globals);
    const d = await t(`{% set p = integration_entities('unifiprotect') %}{% set cams = p | select('match','camera\\\\..*_high_resolution_channel$') | list %}{% set start = today_at('00:00') %}{% set det = p | select('match','binary_sensor\\\\..*_(person|vehicle|animal|package)_detected$') | list %}{{ {'cams': cams | count, 'online': cams | reject('is_state','unavailable') | list | count, 'storage': (p | select('match','sensor\\\\..*storage_utilization$') | map('states') | list | first) or none, 'off': cams | select('is_state','unavailable') | map('state_attr','friendly_name') | list, 'active': det | select('is_state','on') | map('state_attr','friendly_name') | list, 'doorbells': p | select('match','event\\\\..*_doorbell$') | list | count} | tojson }}`);
    const storage = d.storage != null && !isNaN(parseFloat(d.storage)) ? parseFloat(d.storage) : null;
    return {
      metrics: [
        { label: 'Kameraer', value: d.cams },
        { label: 'Online', value: d.online, state: d.online < d.cams ? 'warning' : undefined },
        { label: 'Aktive nu', value: d.active.length },
        ...(storage != null ? [{ label: 'Lager', value: Math.round(storage), unit: '%', tip: 'Protect optager i ring – fuldt lager er normalt' }] : []),
        ...(d.doorbells ? [{ label: 'Ringeklokker', value: d.doorbells }] : []),
      ],
      alerts: d.off.length ? [{ level: 'warning', text: `Kamera offline: ${d.off.join(', ')}` }] : [],
      lists: [{ title: 'Registrerer lige nu', items: d.active.map((n) => ({ title: n })) }],
    };
  },
};

export const kuma = {
  id: 'kuma',
  label: 'Uptime Kuma (via Home Assistant)',
  fields: [],
  async fetch({ globals }) {
    const t = need(globals);
    const list = await t(`{% set ns = namespace(o=[]) %}{% for s in states.sensor if s.entity_id.endswith('_monitor_type') %}{% set p = s.entity_id[7:-13] %}{% set ns.o = ns.o + [{'p': p, 'name': (state_attr('sensor.' ~ p ~ '_status','friendly_name') or p) | replace(' Status',''), 'status': states('sensor.' ~ p ~ '_status'), 'ms': states('sensor.' ~ p ~ '_response_time'), 'up': states('sensor.' ~ p ~ '_uptime_30_days'), 'type': s.state}] %}{% endfor %}{{ ns.o | tojson }}`);
    const down = list.filter((m) => m.status !== 'up');
    return {
      metrics: [
        { label: 'Målinger', value: list.length },
        { label: 'Oppe', value: list.length - down.length },
        { label: 'Nede', value: down.length, state: down.length ? 'critical' : undefined },
      ],
      alerts: down.map((m) => ({ level: 'critical', text: `Uptime Kuma: ${m.name} er ${m.status}` })),
      lists: [{ title: 'Målinger', items: list.map((m) => ({ title: m.name, sub: `${m.type}${m.up && m.up !== 'unknown' ? ` · ${Number(m.up).toLocaleString('da-DK', { maximumFractionDigits: 2 })} % oppe 30 d` : ''}`, meta: m.status === 'up' ? `${m.ms} ms` : m.status, done: m.status === 'up' })) }],
    };
  },
};
