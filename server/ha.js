// Home Assistant connection: websocket with subscribe_entities (push, only the entities we need)
// plus one render_template subscription for house-wide counts.
// Auth is either a long-lived token or an OAuth refresh token obtained via "Log ind med Home Assistant".
import { EventEmitter } from 'node:events';
import { request } from './http.js';
import { musicCardSettings } from './music.js';

const COUNTS_TEMPLATE = `{{ {
  "lights_on": states.light | selectattr('state','eq','on') | list | count,
  "lights": states.light | list | count,
  "unavailable": states | selectattr('state','eq','unavailable') | list | count,
  "automations_on": states.automation | selectattr('state','eq','on') | list | count,
  "updates": states.update | selectattr('state','eq','on') | map(attribute='attributes.friendly_name') | list,
  "notifications": states.persistent_notification | list | count,
  "entities": states | list | count
} | to_json }}`;

// Every pending update (state on, or one that is being installed), for the update page (server/updates.js).
const UPDATES_TEMPLATE = `[{%- for s in states.update if s.state == 'on' or s.attributes.get('in_progress') -%}
{{ {'id': s.entity_id, 'name': s.name, 'title': s.attributes.get('title'), 'model': device_attr(s.entity_id, 'model'),
  'installed': s.attributes.get('installed_version'), 'latest': s.attributes.get('latest_version'),
  'sf': s.attributes.get('supported_features', 0), 'busy': s.attributes.get('in_progress', false),
  'pct': s.attributes.get('update_percentage'), 'url': s.attributes.get('release_url')} | to_json }}{{ ',' if not loop.last }}
{%- endfor -%}]`;

const KEEP_ATTRS = ['friendly_name', 'unit_of_measurement', 'device_class', 'icon', 'temperature', 'humidity',
  'wind_speed', 'wind_bearing', 'pressure', 'installed_version', 'latest_version', 'title', 'entity_picture',
  'media_title', 'media_artist', 'media_album_name', 'media_series_title', 'media_content_type', 'app_name', 'source',
  'prices', // hourly price lists (electricity price today/tomorrow)
  'blocks', 'deadline', 'alternatives', 'mode', // EV Ledger's charge plan, for the price card
  // …and for the car strip: the plan's prices and level, the "Lad kun til" question, the plan select and the months
  'slot_minutes', 'deadline_target', 'above_limit_kwh', 'above_limit_cost', 'limit_ask', 'limit_soc', 'limit_cheaper',
  'price_limit', 'options', 'default_mode', 'months',
  // Music Assistant players: volume, shuffle/repeat, progress and what they can do
  'volume_level', 'is_volume_muted', 'shuffle', 'repeat', 'media_duration', 'media_position', 'media_position_updated_at',
  'supported_features', 'group_members', 'mass_player_type',
  // …and for the music player (public/vendor/ha-music-card): what is playing (its URI, for favourites) and the queue
  'media_content_id', 'active_queue',
  // Sundhed (server/health.js): the watchdogs' automations and their lists of rooms/devices/causes
  'last_triggered', 'id', 'enheder', 'aarsag', 'unavailable_weather_inputs', 'missing_valve_data', 'unavailable_external_heat_data',
  // the weather page (/ny/ Vejr): the weather entity's extra figures and units, the sun's times, the DMI sensors' station,
  // measuring time, warnings list, image times and hourly ensemble lists (`timer`; the page keeps only the ones it draws)
  'apparent_temperature', 'dew_point', 'uv_index', 'visibility', 'cloud_coverage', 'wind_gust_speed', 'wind_speed_unit',
  'elevation', 'azimuth', 'next_rising', 'next_setting', 'next_dawn', 'next_dusk', 'next_noon', 'rising',
  'station', 'målt', 'varsler', 'aktive', 'højeste_niveau', 'seneste_billede', 'udsnit_km', 'timer'];

// Styring (server/rooms.js): what a room's lamps, sensors and players show
for (const k of ['friendly_name', 'unit_of_measurement', 'device_class', 'brightness', 'rgb_color', 'supported_color_modes', 'percentage', 'current_temperature', 'temperature', 'hvac_action', 'battery_level', 'current_humidity', 'target_temp_step', 'min_temp', 'max_temp', 'calibration_balance', 'batteries', 'finishes_at', 'wind_speed', 'wind_speed_unit', 'wind_gust_speed', 'wind_bearing', 'uv_index', 'next_rising', 'next_setting']) if (!KEEP_ATTRS.includes(k)) KEEP_ATTRS.push(k);

function trim(s) {
  const a = {};
  for (const k of KEEP_ATTRS) if (s.a && s.a[k] !== undefined) a[k] = s.a[k];
  return { s: s.s, a, lc: s.lc };
}

// The login was changed or deleted while a call was waiting for HA: the answer is not used (fail() ignores HA_DISCONNECTED).
function loginChanged() { return Object.assign(new Error('Login til Home Assistant blev ændret undervejs'), { code: 'HA_DISCONNECTED' }); }
// Still the same browser login (another renewal may have stored a newer access token meanwhile, which is fine).
const sameLogin = (now, a) => !!now && now.mode === a.mode && now.refreshToken === a.refreshToken && now.clientId === a.clientId;

export class HomeAssistant extends EventEmitter {
  constructor({ getSettings, getAuth, setAuth, wantedEntities }) {
    super();
    this.getSettings = getSettings;
    this.getAuth = getAuth;
    this.setAuth = setAuth;
    this.wantedEntities = wantedEntities; // (allEntityIds) => Set
    this.states = new Map();
    this.counts = null;
    this.updateList = null; // pending updates (UPDATES_TEMPLATE); null while not connected
    this.platforms = new Map(); // update entity -> integration (entity registry)
    this.status = { connected: false, error: null, version: null, since: null };
    this.ws = null;
    this.msgId = 1;
    this.pending = new Map();
    this.subId = null;
    this.backoff = 2000;
    this.changed = new Set();
    this.flushTimer = null;
    this.gen = 0; // bumped by stop(): a connect() that was waiting for its token gives up
    // Watchdog: if we are configured but neither connected nor waiting to retry, start again.
    setInterval(() => {
      if (this.hasAuth() && !this.status.connected && !this.reconnectTimer && !this.ws) {
        console.log('[HA] vagthund: genstarter forbindelsen');
        this.start();
      }
    }, 60_000).unref?.();
  }

  get url() { return this.getSettings().ha.url.replace(/\/+$/, ''); }

  hasAuth() {
    const a = this.getAuth();
    return !!(a && (a.token || a.refreshToken));
  }

  // The fixed connection (owner 2026-11-18: "altid forbindelse uden jeg skal logge ind"): a browser login can end (HA drops a
  // login that is signed out or unused), so the first time Kontrolrum is connected that way it makes itself a long-lived access
  // token in Home Assistant and uses that from then on. The browser login stays as the reserve: should the token ever be refused
  // (deleted under Sikkerhed in HA's profile), Kontrolrum goes back to the reserve and makes a new one, without anyone logging in.
  async secureLogin() {
    const a = this.getAuth();
    if (a?.mode !== 'oauth' || !a.refreshToken) return false;
    const base = this.url;
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const token = await this.send({ type: 'auth/long_lived_access_token', client_name: `Kontrolrum (fast forbindelse) ${stamp}`, lifespan: 3650 });
    if (typeof token !== 'string' || token.length < 40) throw new Error('HA gav ingen nøgle');
    // the new key goes only to the HA that made it, and is kept only if the login was not changed or deleted meanwhile
    if (this.url !== base || !sameLogin(this.getAuth(), a)) throw loginChanged();
    const r = await request(`${base}/api/`, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(`HA afviste den nye nøgle (${r.status ?? r.error})`);
    if (!sameLogin(this.getAuth(), a)) throw loginChanged();
    this.setAuth({ mode: 'token', token, lasting: true, createdAt: Date.now(), reserve: { mode: 'oauth', clientId: a.clientId, refreshToken: a.refreshToken } });
    console.log('[HA] fast forbindelse oprettet – Kontrolrum logger selv ind fra nu af');
    return true;
  }

  // base: the address the caller will use the token against, read before any await (a new address saved meanwhile must not
  // get a token meant for the old one). A renewal that answers after the login was changed or deleted is thrown away, so it
  // can never bring a deleted login back.
  async accessToken(base = this.url) {
    const a = this.getAuth();
    if (!a) throw new Error('Ikke forbundet');
    if (a.token) return a.token;
    if (a.accessToken && a.expiresAt > Date.now() + 60_000) return a.accessToken;
    const r = await request(`${base}/auth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: a.refreshToken, client_id: a.clientId }).toString(),
    });
    if (!r.ok || !r.json?.access_token) throw new Error(`Token-fornyelse fejlede (${r.status ?? r.error})`);
    const now = this.getAuth();
    if (!sameLogin(now, a)) throw loginChanged();
    this.setAuth({ ...now, accessToken: r.json.access_token, expiresAt: Date.now() + r.json.expires_in * 1000 });
    return r.json.access_token;
  }

  async exchangeCode(code, clientId) {
    const r = await request(`${this.url}/auth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId }).toString(),
    });
    if (!r.ok || !r.json?.refresh_token) throw new Error(`Login fejlede (${r.status ?? r.error})`);
    this.setAuth({
      mode: 'oauth', clientId, refreshToken: r.json.refresh_token,
      accessToken: r.json.access_token, expiresAt: Date.now() + r.json.expires_in * 1000,
    });
    this.restart();
  }

  start() {
    if (!this.hasAuth()) {
      this.setStatus({ connected: false, error: 'Ikke forbundet til Home Assistant' });
      return;
    }
    this.connect().catch((e) => this.fail(e));
  }

  restart() {
    this.stop();
    this.backoff = 2000;
    this.start();
  }

  stop() {
    this.gen++;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    clearTimeout(this.connectTimer);
    clearInterval(this.pingTimer);
    clearInterval(this.rescanTimer);
    clearTimeout(this.regTimer);
    if (this.ws) { this.ws.onclose = null; try { this.ws.close(); } catch { /* ignore */ } }
    this.ws = null;
    // Calls still waiting for an answer get one (an update that restarts HA waits for exactly this).
    for (const p of this.pending.values()) { const e = new Error('Forbindelsen til Home Assistant blev afbrudt'); e.code = 'HA_DISCONNECTED'; p.reject(e); }
    this.pending.clear();
    if (this.updateList) { this.updateList = null; this.emit('updates', null); }
    this.subId = null;
  }

  setStatus(patch) {
    this.status = { ...this.status, ...patch };
    this.emit('status', this.status);
  }

  fail(e) {
    // A call cut off by our own stop()/restart(): the connection is already handled, maybe a new one is starting.
    if (e?.code === 'HA_DISCONNECTED') return;
    console.log(`[HA] forbindelse tabt: ${e.message || e} – prøver igen om ${this.backoff / 1000} s`);
    this.setStatus({ connected: false, error: e.message || String(e) });
    this.stop();
    clearTimeout(this.reconnectTimer);
    if (!this.hasAuth()) return;
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.start(); }, this.backoff);
    this.backoff = Math.min(this.backoff * 2, 60_000);
  }

  async connect() {
    const gen = this.gen, base = this.url;
    const token = await this.accessToken(base);
    if (gen !== this.gen) return; // stopped (or restarted) while the token was on its way: that call owns the connection now
    const ws = new WebSocket(base.replace(/^http/, 'ws') + '/api/websocket');
    this.ws = ws;
    // HA that is still booting can accept the socket and never answer; don't wait forever.
    clearTimeout(this.connectTimer);
    this.connectTimer = setTimeout(() => {
      if (this.ws === ws && !this.status.connected) this.fail(new Error('HA svarede ikke på forbindelsen (timeout)'));
    }, 20_000);
    ws.onmessage = (ev) => this.onMessage(JSON.parse(ev.data), token);
    ws.onerror = () => {};
    ws.onclose = (ev) => this.fail(new Error(`Forbindelsen til Home Assistant blev lukket (kode ${ev.code}${ev.reason ? ', ' + ev.reason : ''})`));
  }

  send(msg, timeout = 20_000) {
    // Kontrolrum never sends notifications to phones: no notify.* service is ever called, whoever asks.
    if (msg?.type === 'call_service' && String(msg.domain || '').trim().toLowerCase() === 'notify') return Promise.reject(Object.assign(new Error('Kontrolrum sender ikke beskeder til telefoner'), { code: 'NOTIFY_REFUSED' }));
    if (!this.ws) return Promise.reject(Object.assign(new Error('Ikke forbundet til Home Assistant'), { code: 'HA_DISCONNECTED' }));
    const id = this.msgId++;
    this.ws.send(JSON.stringify({ id, ...msg }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('HA svarede ikke')); }
      }, timeout);
    });
  }

  async onMessage(m, token) {
    if (m.type === 'auth_required') return this.ws.send(JSON.stringify({ type: 'auth', access_token: token }));
    if (m.type === 'auth_invalid') {
      const au = this.getAuth();
      if (au?.mode === 'oauth') this.setAuth({ ...au, accessToken: null, expiresAt: 0 });
      else if (au?.reserve) { console.log('[HA] den faste nøgle blev afvist – bruger reserven og laver en ny'); this.setAuth({ ...au.reserve, accessToken: null, expiresAt: 0 }); }
      return this.fail(new Error('HA afviste login – forbind igen'));
    }
    if (m.type === 'auth_ok') {
      clearTimeout(this.connectTimer);
      this.backoff = 2000;
      console.log(`[HA] forbundet (${m.ha_version})`);
      this.setStatus({ connected: true, error: null, version: m.ha_version, since: Date.now() });
      this.afterAuth().catch((e) => this.fail(e));
      setTimeout(() => { if (this.status.connected) this.secureLogin().catch((e) => console.log(`[HA] kunne ikke lave den faste forbindelse: ${e.message}`)); }, 3000).unref?.();
      return;
    }
    if (m.type === 'result' && this.pending.has(m.id)) {
      const p = this.pending.get(m.id); this.pending.delete(m.id);
      return m.success ? p.resolve(m.result) : p.reject(new Error(m.error?.message || 'HA-fejl'));
    }
    if (m.type === 'event' && m.id === this.subId) return this.applyCompressed(m.event);
    // A saved dashboard only drops the cached music card settings (read again on the next request). Only a media player
    // that is added, removed or renamed in the entity registry rebuilds the subscription: HA reports small registry
    // updates all the time, and each rebuild re-renders every open page.
    if (m.type === 'event' && m.id === this.lovId) { this.musicCard = null; return; }
    if (m.type === 'event' && m.id === this.regId) {
      const d = m.event?.data || {};
      const ids = [d.entity_id, d.old_entity_id].filter(Boolean);
      const relevant = ids.some((id) => id.startsWith('media_player.')) && (d.action === 'create' || d.action === 'remove' || 'entity_id' in (d.changes || {}));
      if (!relevant) return;
      clearTimeout(this.regTimer);
      this.regTimer = setTimeout(() => this.subscribe().catch(() => {}), 5000);
      return;
    }
    if (m.type === 'event' && m.id === this.tplId && m.event?.result !== undefined) {
      try { this.counts = typeof m.event.result === 'string' ? JSON.parse(m.event.result) : m.event.result; } catch { /* ignore */ }
      this.emit('counts', this.counts);
    }
    if (m.type === 'event' && m.id === this.updTplId && m.event?.result !== undefined) {
      try {
        const list = typeof m.event.result === 'string' ? JSON.parse(m.event.result) : m.event.result;
        if (Array.isArray(list)) { this.updateList = list; this.emit('updates', list); }
      } catch { /* ignore */ }
    }
    if (m.type === 'pong' && this.pending.has(m.id)) { this.pending.get(m.id).resolve(); this.pending.delete(m.id); }
  }

  async afterAuth() {
    await this.subscribe();
    const tplId = this.msgId;
    this.tplId = tplId;
    this.send({ type: 'render_template', template: COUNTS_TEMPLATE, report_errors: false }).catch(() => {});
    this.updTplId = this.msgId;
    this.send({ type: 'render_template', template: UPDATES_TEMPLATE, report_errors: false }).catch(() => {});
    this.pingTimer = setInterval(() => this.send({ type: 'ping' }).catch((e) => this.fail(e.code === 'HA_DISCONNECTED' ? e : new Error('HA ping timeout'))), 30_000);
    this.rescanTimer = setInterval(() => this.subscribe().catch(() => {}), 15 * 60_000);
    // A new or changed entity (e.g. a speaker Music Assistant just exposed) rebuilds the subscription within seconds, and a
    // saved dashboard re-reads the music card's speaker list, instead of waiting for the rescan and the cache.
    this.regId = this.msgId;
    this.send({ type: 'subscribe_events', event_type: 'entity_registry_updated' }).catch(() => {});
    this.lovId = this.msgId;
    this.send({ type: 'subscribe_events', event_type: 'lovelace_updated' }).catch(() => {});
  }

  // (Re)build the entity subscription from what the catalog and overview need.
  async subscribe() {
    if (!this.ws || !this.status.connected) return;
    const all = await this.send({ type: 'get_states' });
    // Which media players belong to Music Assistant (platform from the entity registry).
    const reg = await this.send({ type: 'config/entity_registry/list_for_display' }).catch(() => null);
    this.maPlayers = (reg?.entities || []).filter((e) => e.pl === 'music_assistant' && e.ei?.startsWith('media_player.') && !e.hb).map((e) => e.ei);   // hidden in HA = gone here too
    // The music player needs the registry's view of them (hidden, device) and each player's "favorite current song" button.
    if (reg?.entities) {
      const devs = new Map(reg.entities.filter((e) => e.pl === 'music_assistant' && e.ei?.startsWith('media_player.')).map((e) => [e.ei, e]));
      const favButtons = new Map();
      for (const [id, e] of devs) {
        const b = e.di && reg.entities.find((x) => x.di === e.di && /^button\..*favorite_current_song(_\d+)?$/.test(x.ei || ''));
        if (b) favButtons.set(id, b.ei);
      }
      this.maInfo = { players: new Map([...devs].map(([id, e]) => [id, { hidden: !!e.hb, device: e.di || null }])), favButtons };
      // The Music Assistant player behind each entity (its unique id), for the direct connection (server/massbridge.js).
      const entries = devs.size ? await this.send({ type: 'config/entity_registry/get_entries', entity_ids: [...devs.keys()] }).catch(() => null) : null;
      if (entries) this.maUnique = new Map(Object.values(entries).filter((e) => e?.entity_id && e.unique_id).map((e) => [e.entity_id, e.unique_id]));
    }
    if (reg?.entities) this.platforms = new Map(reg.entities.filter((e) => e.ei?.startsWith('update.')).map((e) => [e.ei, e.pl]));
    const ids = [...this.wantedEntities(all.map((s) => s.entity_id), all)];
    if (this.subId) { await this.send({ type: 'unsubscribe_events', subscription: this.subId }).catch(() => {}); }
    this.states.clear();
    this.subId = this.msgId;
    await this.send({ type: 'subscribe_entities', entity_ids: ids });
    this.emit('full');
  }

  applyCompressed(ev) {
    if (ev.a) for (const [id, s] of Object.entries(ev.a)) { this.states.set(id, trim(s)); this.changed.add(id); }
    if (ev.c) {
      for (const [id, d] of Object.entries(ev.c)) {
        const cur = this.states.get(id);
        if (!cur) continue;
        const before = JSON.stringify(cur);
        const plus = d['+'] || {};
        if (plus.s !== undefined) cur.s = plus.s;
        if (plus.lc !== undefined) cur.lc = plus.lc;
        if (plus.a) for (const k of KEEP_ATTRS) if (plus.a[k] !== undefined) cur.a[k] = plus.a[k];
        if (d['-']?.a) for (const k of d['-'].a) delete cur.a[k];
        if (JSON.stringify(cur) !== before) this.changed.add(id);
      }
    }
    if (ev.r) for (const id of ev.r) { this.states.delete(id); this.changed.add(id); }
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        const delta = {};
        for (const id of this.changed) delta[id] = this.states.get(id) || null;
        this.changed.clear();
        this.emit('delta', delta);
      }, 1000);
    }
  }

  // Events from HA calendars (REST), cached briefly.
  async calendarEvents(ids, days) {
    const key = `${ids.join(',')}|${days}`;
    if (this.calCache?.key === key && Date.now() - this.calCache.at < 5 * 60_000) return this.calCache.events;
    const base = this.url;
    const token = await this.accessToken(base);
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + days * 86400e3);
    const q = `start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`;
    const lists = await Promise.all(ids.map(async (id) => {
      const r = await request(`${base}/api/calendars/${id}?${q}`, { headers: { Authorization: `Bearer ${token}` }, timeout: 10_000 });
      return r.ok && Array.isArray(r.json) ? r.json.map((e) => ({ ...e, calendar: id })) : [];
    }));
    const events = lists.flat();
    this.calCache = { key, at: Date.now(), events };
    return events;
  }

  // Daily + hourly forecast through weather.get_forecasts (response data), cached 20 minutes.
  async forecast(entity) {
    if (this.fcCache?.entity === entity && Date.now() - this.fcCache.at < 20 * 60_000) return this.fcCache.data;
    if (!this.status.connected) return this.fcCache?.data || null;
    const get = async (type) => {
      const r = await this.send({ type: 'call_service', domain: 'weather', service: 'get_forecasts', target: { entity_id: entity }, service_data: { type }, return_response: true });
      return r?.response?.[entity]?.forecast || [];
    };
    const [daily, hourly] = await Promise.all([get('daily').catch(() => []), get('hourly').catch(() => [])]);
    const data = { daily, hourly };
    this.fcCache = { entity, at: Date.now(), data };
    return data;
  }

  // Music Assistant through Home Assistant's music_assistant integration: its config entry, the favourites per media
  // type (cached 10 minutes) and a search.
  async maEntry() {
    if (this.maEntryId && Date.now() - this.maEntryAt < 30 * 60_000) return this.maEntryId;
    const list = await this.send({ type: 'config_entries/get', domain: 'music_assistant' });
    const e = (list || []).find((x) => x.state === 'loaded') || (list || [])[0];
    if (!e) throw new Error('Music Assistant er ikke sat op i Home Assistant');
    this.maEntryId = e.entry_id; this.maEntryAt = Date.now();
    return e.entry_id;
  }

  // The mass_queue custom integration (queue editing, raw Music Assistant commands), if it is installed; null if not.
  async mqEntry() {
    if (this.mqEntryAt && Date.now() - this.mqEntryAt < 30 * 60_000) return this.mqEntryId;
    const list = await this.send({ type: 'config_entries/get', domain: 'mass_queue' }).catch(() => []);
    const e = (list || []).find((x) => x.state === 'loaded') || (list || [])[0];
    this.mqEntryId = e?.entry_id || null; this.mqEntryAt = Date.now();
    return this.mqEntryId;
  }

  // The settings of the ha-music-card on the user's dashboards (see musicCardSettings), cached for 10 minutes.
  async musicCardConfig() {
    if (this.musicCard && Date.now() - this.musicCard.t < 600_000) return this.musicCard.v;
    let v = null;
    const dashboards = await this.send({ type: 'lovelace/dashboards/list' }).catch(() => []);
    for (const url_path of [null, ...(dashboards || []).map((d) => d.url_path)]) {
      const cfg = await this.send({ type: 'lovelace/config', url_path }).catch(() => null);
      v = musicCardSettings(cfg);
      if (v) break;
    }
    this.musicCard = { t: Date.now(), v };
    return v;
  }

  async maService(service, data) {
    if (!this.status.connected) throw new Error('Ikke forbundet til Home Assistant');
    const r = await this.send({ type: 'call_service', domain: 'music_assistant', service, service_data: { config_entry_id: await this.maEntry(), ...data }, return_response: true });
    return r?.response || {};
  }

  async maLibrary(mediaType) {
    this.maLib = this.maLib || new Map();
    const hit = this.maLib.get(mediaType);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.items;
    const r = await this.maService('get_library', { media_type: mediaType, favorite: true });
    const items = r.items || [];
    this.maLib.set(mediaType, { at: Date.now(), items });
    return items;
  }

  snapshot() {
    return Object.fromEntries(this.states);
  }

  // One-off template render through the REST API (no subscription). Returns the rendered text.
  async template(tpl, timeout = 15_000) {
    const base = this.url;
    const token = await this.accessToken(base);
    const r = await request(`${base}/api/template`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: { template: tpl }, timeout, maxBytes: 4_000_000 });
    if (!r.ok) throw new Error(`HA-skabelon fejlede (HTTP ${r.status}${r.text ? `: ${r.text.slice(0, 120)}` : ''})`);
    return r.text;
  }
  async templateJson(tpl, timeout) {
    const t = await this.template(tpl, timeout);
    try { return JSON.parse(t); } catch { throw new Error('HA-skabelonen gav ikke gyldig JSON'); }
  }
  // Current state + a few attributes for entities that are not streamed (REST, one template render).
  async statesOf(ids) {
    if (!ids.length) return {};
    const list = JSON.stringify([...new Set(ids)]);
    return this.templateJson(`{% set ns = namespace(o={}) %}{% for i in ${list} %}{% set s = states[i] %}{% if s %}{% set ns.o = dict(ns.o, **{i: {'s': s.state, 'u': s.attributes.get('unit_of_measurement'), 'n': s.attributes.get('friendly_name'), 'lc': as_timestamp(s.last_changed) | int(0)}}) %}{% endif %}{% endfor %}{{ ns.o | tojson }}`);
  }
  // Long-term statistics (hourly/daily) from the recorder.
  async statistics(ids, start, end, period = 'hour', types = ['change', 'sum', 'mean', 'state']) {
    if (!this.status.connected) throw new Error('Ikke forbundet til Home Assistant');
    return this.send({ type: 'recorder/statistics_during_period', start_time: new Date(start).toISOString(), end_time: new Date(end).toISOString(), statistic_ids: ids, period, types });
  }
  // A service call without an entity target (scene.turn_on with data, a script …).
  async callRaw(domain, service, data = {}, target = undefined) {
    if (!this.status.connected) throw new Error('Ikke forbundet til Home Assistant');
    return this.send({ type: 'call_service', domain, service, service_data: data, ...(target ? { target } : {}) });
  }
  async callService(domain, service, entityId, data = undefined) {
    if (!this.status.connected) throw new Error('Ikke forbundet til Home Assistant');
    return this.send({ type: 'call_service', domain, service, target: { entity_id: entityId }, ...(data ? { service_data: data } : {}) });
  }
}
