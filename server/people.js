// "Hjemme" on Overblik: who is home, and where the others are (owner 2026-11-18). Everything is read from Home Assistant when the
// popup asks and is never part of the live stream: exact positions go only to the household (pages.people in server/index.js).
const TPL = `{% set ns = namespace(p=[], z=[], s={}) %}
{% for x in states.person %}{% set a = x.attributes %}{% set ns.p = ns.p + [{'id': x.entity_id, 'name': a.get('friendly_name') or x.name, 's': x.state, 'lat': a.get('latitude'), 'lon': a.get('longitude'), 'acc': a.get('gps_accuracy'), 'src': a.get('source'), 'pic': a.get('entity_picture') is not none, 'lc': x.last_changed.isoformat()}] %}{% endfor %}
{% for x in states.zone %}{% set ns.z = ns.z + [{'id': x.entity_id, 'name': x.name, 'lat': x.attributes.get('latitude'), 'lon': x.attributes.get('longitude'), 'r': x.attributes.get('radius')}] %}{% endfor %}
{% for x in states.sensor if x.entity_id is search('(geocoded_location|_activity|_battery_level|_battery_state|_battery|_proximity_.*_(distance|direction_of_travel)|waze_travel_time)$') %}{% set ns.s = dict(ns.s, **{x.entity_id: [x.state, x.attributes.get('unit_of_measurement')]}) %}{% endfor %}
{{ {'people': ns.p, 'zones': ns.z, 'sensors': ns.s} | tojson }}`;

const FOLD = { æ: 'ae', ø: 'o', å: 'a' };
const slug = (x) => String(x || '').toLowerCase().replace(/[æøå]/g, (c) => FOLD[c]).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const good = (v) => (v == null || ['unknown', 'unavailable', 'none', ''].includes(String(v).toLowerCase()) ? null : v);
const number = (v) => { const x = Number(good(v)); return good(v) != null && Number.isFinite(x) ? x : null; };

// raw template answer → what the popup shows. Pure, for the tests.
export function buildPeople(raw, now = Date.now()) {
  const S = raw?.sensors || {}; const val = (id) => good(S[id]?.[0]);
  const zones = (raw?.zones || []).filter((z) => number(z.lat) != null && number(z.lon) != null);
  const people = (raw?.people || []).map((p) => {
    const base = String(p.src || '').split('.')[1]?.replace(/_(location|tracker)$/, '') || ''; const who = slug(p.name); const first = who.split('_')[0];
    const near = (end) => Object.keys(S).find((k) => k.endsWith(`_proximity_${who}_${end}`));
    const kmId = near('distance'); let km = kmId ? number(S[kmId][0]) : null; if (km != null && /^m$/i.test(S[kmId][1] || '')) km /= 1000;
    const home = p.s === 'home'; const zone = !home && p.s !== 'not_home' && good(p.s) ? p.s : null;
    const addr = base ? val(`sensor.${base}_geocoded_location`) : null;
    const minutes = number(val(`sensor.${first}_waze_travel_time`) ?? val(`sensor.waze_${first}_waze_travel_time`));
    const known = good(p.s) != null;
    return { id: p.id, name: p.name, first: String(p.name || '').split(' ')[0], where: !known ? 'unknown' : home ? 'home' : zone ? 'zone' : 'away', place: home ? 'Hjemme' : zone || null,
      address: addr ? String(addr).split('\n').slice(0, 2).join(', ') : null, lat: number(p.lat), lon: number(p.lon), acc: number(p.acc), since: Date.parse(p.lc) || null, pic: !!p.pic,
      activity: base ? val(`sensor.${base}_activity`) : null, battery: base ? number(val(`sensor.${base}_battery_level`) ?? val(`sensor.${base}_battery`)) : null, charging: base ? /^charging|^full/i.test(val(`sensor.${base}_battery_state`) || '') : false,
      km: home ? null : km, dir: home ? null : (near('direction_of_travel') ? val(near('direction_of_travel')) : null), minutes: home ? null : minutes };
  });
  // the map shows home and the places someone is at – never the list of friends' addresses
  const used = new Set(people.filter((p) => p.where === 'zone').map((p) => p.place));
  return { people, zones: zones.filter((z) => z.id === 'zone.home' || used.has(z.name)).map((z) => ({ name: z.name, home: z.id === 'zone.home', lat: Number(z.lat), lon: Number(z.lon), r: number(z.r) || 60 })), at: now };
}

// OpenStreetMap's own tiles: few requests (one household, cached here and in the browser), named client as its usage policy asks
export function tilePath(z, x, y) {
  const Z = Number(z); const X = Number(x); const Y = Number(y); const n = 2 ** Z;
  if (!Number.isInteger(Z) || !Number.isInteger(X) || !Number.isInteger(Y) || Z < 2 || Z > 18 || X < 0 || Y < 0 || X >= n || Y >= n) return null;
  return `https://tile.openstreetmap.org/${Z}/${X}/${Y}.png`;
}

export class PeopleView {
  constructor(ha, request) { this.ha = ha; this.request = request; this.cache = null; this.pics = new Map(); this.tiles = new Map(); }
  async view() {
    if (this.cache && Date.now() - this.cache.at < 8000) return this.cache;
    this.cache = buildPeople(await this.ha.templateJson(TPL, 15_000)); return this.cache;
  }
  // a person's own picture from Home Assistant (its address carries a token, so the browser never sees it)
  async picture(id) {
    const hit = this.pics.get(id); if (hit && Date.now() - hit.at < 3600_000) return hit;
    const e = this.ha.states.get(id); const url = id.startsWith('person.') ? e?.a?.entity_picture : null; if (!url) return null;
    const r = await this.request(`${this.ha.url}${url}`, { headers: { Authorization: `Bearer ${await this.ha.accessToken()}` }, timeout: 8000, maxBytes: 4_000_000 });
    if (!r.ok || !/^image\//.test(r.headers['content-type'] || '')) return null;
    const out = { at: Date.now(), type: r.headers['content-type'], body: r.raw }; this.pics.set(id, out); return out;
  }
  // map tiles through the server: one cache for the household, and the browser only ever talks to Kontrolrum
  async tile(z, x, y) {
    const url = tilePath(z, x, y); if (!url) return null; const hit = this.tiles.get(url); if (hit) return hit;
    const r = await this.request(url, { headers: { 'User-Agent': 'Kontrolrum/1.0 (private home dashboard)' }, timeout: 8000, maxBytes: 1_500_000 });
    if (!r.ok) return null; const out = { type: r.headers['content-type'] || 'image/png', body: r.raw };
    this.tiles.set(url, out); if (this.tiles.size > 500) this.tiles.delete(this.tiles.keys().next().value); return out;
  }
}
