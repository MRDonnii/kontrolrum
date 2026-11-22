// Kontrolrum's music with the direct connection to Music Assistant (server/mass.js). The pages keep working with Home
// Assistant's format – media_player.* entities with their attributes, and the music card's service calls – so everything
// that checks rights and allowlists (server/music.js, the entity rights in server/index.js) holds unchanged. This file:
// - gives each Music Assistant player its Home Assistant entity id (learned from HA's entity registry and remembered, so
//   it also works while HA is down); a player HA doesn't know gets an id of its own,
// - turns players and queues into HA-shaped states,
// - carries out the card's already checked messages as Music Assistant commands,
// - serves artwork through Kontrolrum (signed addresses, only Music Assistant's own image proxy is ever fetched),
// - keeps what the card reads (library lists, playlists, albums, recommendations, searches) and answers from it at once,
//   asking Music Assistant again behind the scenes when it has grown old (stale-while-revalidate). Music Assistant keeps
//   a playlist for only 15 minutes, and fetching it again from Spotify takes 5-35 s, so without this an opened playlist
//   often waited longer than the page would. A whole playlist is fetched once and its pages are served from it; the same
//   list asked for twice at once is fetched once; the kept lists are saved, so a restart starts warm; and right after
//   connecting, the start page's lists and the latest playlists are fetched before anyone asks.
// While `active` is false nothing here is used: the callers go through Home Assistant as before.
// By Claude AI.
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';

// The config entry the card is told about while the direct connection is in use (no HA integration behind it).
export const DIRECT_ENTRY = 'kontrolrum-direct';
const MAP_FILE = 'mass-map.json';
const CACHE_FILE = 'mass-cache.json';
// How long a kept answer counts as fresh; after that it is still served, and asked for again behind the scenes.
const FRESH = { lib: 60_000, tracks: 10 * 60_000, item: 60 * 60_000, recs: 5 * 60_000, search: 2 * 60_000 };
const KEEP_MS = 7 * 24 * 3600_000; // older answers are forgotten
// A kept track is about 1.4 kB (measured on a real playlist): at most ~15 MB in memory and ~4 MB on disk.
const MAX_ENTRIES = 300; const MAX_ITEMS = 10_000; const SAVE_ENTRIES = 120; const SAVE_ITEMS = 3000;
const PAGE = 50; const WHOLE = 500; // the card asks for playlist pages of 50, at most 10 of them
// What the card reads at start (ha-music-card's home view), so the same lists can be fetched before it asks.
const HOME = [['playlists', { limit: 12, offset: 0, order_by: 'last_played_desc' }], ['albums', { limit: 16, offset: 0, order_by: 'last_played_desc' }],
  ['radios', { limit: 16, offset: 0, order_by: 'last_played_desc' }], ['playlists', { limit: 30, offset: 0, order_by: 'last_played_desc', favorite: true }],
  ['podcasts', { limit: 16, offset: 0, order_by: 'last_played_desc' }], ['playlists', { limit: 500, offset: 0, order_by: 'last_played_desc' }]];
const TRACK_KINDS = { 'music/item_by_uri': 'item', 'music/albums/album_tracks': 'item', 'music/podcasts/podcast_episodes': 'tracks',
  'music/artists/artist_tracks': 'item', 'music/artists/artist_albums': 'item', 'music/playlists/playlist_tracks': 'tracks' };
const ART_SIZE = 512;
const ART_PATH = /^\/imageproxy(\/[0-9a-f]{64})?\?[^\s#]{1,2000}$/;
const PLURAL = { track: 'tracks', album: 'albums', artist: 'artists', playlist: 'playlists', radio: 'radios', podcast: 'podcasts', audiobook: 'audiobooks' };

// Home Assistant's MediaPlayerEntityFeature bits, as its Music Assistant integration sets them.
const F = { PAUSE: 1, SEEK: 2, VOLUME_SET: 4, VOLUME_MUTE: 8, PREVIOUS: 16, NEXT: 32, TURN_ON: 128, TURN_OFF: 256, PLAY_MEDIA: 512, VOLUME_STEP: 1024,
  SELECT_SOURCE: 2048, STOP: 4096, CLEAR: 8192, PLAY: 16384, SHUFFLE: 32768, SOUND_MODE: 65536, BROWSE: 131072, REPEAT: 262144, GROUPING: 524288,
  ANNOUNCE: 1048576, ENQUEUE: 2097152, SEARCH: 4194304 };
const BASE_FEATURES = F.PLAY | F.PAUSE | F.STOP | F.PREVIOUS | F.NEXT | F.SHUFFLE | F.REPEAT | F.SEEK | F.PLAY_MEDIA | F.BROWSE | F.ENQUEUE | F.ANNOUNCE | F.CLEAR | F.SEARCH;

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : isObj(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v));
// A kept answer holds only what the card shows (ha-music-card's normItem and the folders of recommendations): the plain
// fields, artists, album, items, the search groups, and from the metadata the plain fields and one picture of each kind.
// A Music Assistant track is about 6 kB as it arrives; kept like this about 1 kB, so many playlists fit in memory and on disk.
const KEEP = new Set(['artists', 'album', 'items', 'media_item', 'image', 'tracks', 'albums', 'playlists', 'radio', 'radios', 'podcasts', 'audiobooks']);
const plain = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== null && x !== undefined && typeof x !== 'object'));
const META = ['description', 'year', 'release_date', 'explicit'];
const slim = (v, depth = 0) => {
  if (depth > 6) return null;
  if (Array.isArray(v)) return v.map((x) => slim(x, depth + 1));
  if (!isObj(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (x === null || x === undefined) continue;
    if (typeof x !== 'object') out[k] = x;
    else if (k === 'metadata') out.metadata = slimMeta(x);
    // an item's artists and album: only their names and addresses (the album with its cover)
    else if (k === 'artists' && depth > 0 && Array.isArray(x)) out.artists = x.filter(isObj).map(plain);
    else if (k === 'album' && isObj(x)) out.album = { ...plain(x), ...(isObj(x.image) ? { image: plain(x.image) } : {}), ...(isObj(x.metadata) ? { metadata: slimMeta(x.metadata, ['thumb']) } : {}) };
    else if (KEEP.has(k)) out[k] = slim(x, depth + 1);
  }
  return out;
};
const slimMeta = (m, kinds = ['thumb', 'fanart']) => {
  const out = {};
  if (kinds.length > 1) for (const k of META) if (m[k] !== null && m[k] !== undefined && typeof m[k] !== 'object') out[k] = m[k];
  if (Array.isArray(m.images)) {
    const pick = kinds.map((t) => m.images.find((i) => i?.type === t)).filter(Boolean);
    out.images = (pick.length ? pick : m.images.slice(0, 1)).filter(isObj).map(plain);
  }
  return out;
};
const sizeOf = (v) => (Array.isArray(v) ? v.length : isObj(v) ? Object.values(v).reduce((n, x) => n + (Array.isArray(x) ? x.length : 1), 0) : 1);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const slug = (s) => String(s || '').toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa')
  .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'afspiller';

export class MassBridge extends EventEmitter {
  constructor({ client, load = () => null, save = () => {}, opts = {} }) {
    super();
    this.client = client;
    this.save = save;
    const warm = Number(process.env.KR_MASS_WARM_MS ?? 3000);
    // waitMs: the longest a page waits for a list it has never had (Music Assistant keeps working, and the list is kept
    // for the next ask); fetchMs: how long Music Assistant may take to put a list together.
    this.opts = { waitMs: 40_000, fetchMs: 120_000, warmMs: Number.isFinite(warm) ? warm : 3000, warmPlaylists: 5, saveMs: 60_000, ...opts };
    this.lib = new MassLibrary({ client, load, save, opts: this.opts }); // the kept answers of the server's own user ("Fælles")
    const stored = load(MAP_FILE, null) || {};
    this.map = new Map((Array.isArray(stored.entities) ? stored.entities : []).filter((e) => e?.player_id && e?.entity_id).map((e) => [e.player_id, e]));
    this.card = stored.card || null;
    this.artKey = crypto.randomBytes(32);
    this.cache = new Map(); // entity id -> { json, state }
    this.ids_ = []; this.byEntity = new Map(); this.entityByPlayer = new Map();
    this.dirty = new Set();
    this.wasActive = false;
    this.client.on('state', () => this.onState());
    this.client.on('change', (c) => this.onChange(c));
  }

  get reads() { return this.lib.reads; }
  get warming() { return this.lib.warming; }
  warm() { return this.lib.warm(); }

  get active() { return this.client.connected; }
  configure(cfg) { this.client.configure(cfg); }
  settled(ms) { return this.client.settled(ms); }

  onState() {
    const on = this.active;
    if (on === this.wasActive) return;
    this.wasActive = on;
    clearTimeout(this.flushTimer); this.flushTimer = null; this.dirty.clear();
    clearTimeout(this.warmTimer);
    if (on) {
      this.rebuild();
      if (this.opts.warmMs > 0) { this.warmTimer = setTimeout(() => this.warm().catch(() => {}), this.opts.warmMs); this.warmTimer.unref?.(); }
    } else { this.cache.clear(); this.ids_ = []; this.byEntity.clear(); }
    this.emit('mode', on);
  }

  // ---------- which entity is which player ----------
  // entities: [{ entity_id, player_id, hidden, name }] from HA's entity registry.
  learn(entities) {
    const next = new Map(entities.filter((e) => e.player_id && e.entity_id).map((e) => [e.player_id, { player_id: e.player_id, entity_id: e.entity_id, hidden: !!e.hidden, name: e.name || this.map.get(e.player_id)?.name || null }]));
    if (JSON.stringify([...next]) === JSON.stringify([...this.map])) return;
    this.map = next;
    this.persist();
    if (this.active) { this.rebuild(); this.emit('mode', true); }
  }

  // The speakers of the user's music card in HA (their order and names), remembered for when HA is down.
  rememberCard(card) {
    if (!card || JSON.stringify(card) === JSON.stringify(this.card)) return;
    this.card = card;
    this.persist();
  }

  persist() {
    try { this.save(MAP_FILE, { entities: [...this.map.values()], card: this.card }); } catch (e) { console.log(`[Music Assistant] kunne ikke gemme afspillerne: ${e.message}`); }
  }

  shown(p) {
    if (p.enabled === false) return false;
    const known = this.map.get(p.player_id);
    if (known) return !known.hidden;
    return p.hide_in_ui !== true && p.expose_to_ha !== false && p.type !== 'protocol';
  }

  entityOf(p, taken) {
    const known = this.map.get(p.player_id);
    if (known) return known.entity_id;
    const name = p.display_name || p.name || '';
    const desk = name.match(/^Kontrolrum [–-] (.+)$/);
    const wanted = desk ? `media_player.kontrolrum_${slug(desk[1])}` : `media_player.mass_${slug(p.player_id)}`;
    let id = wanted; let n = 2;
    while (taken.has(id)) id = `${wanted}_${n++}`;
    return id;
  }

  // New list of players and all their states.
  rebuild() {
    const list = [...this.client.players.values()].filter((p) => this.shown(p));
    const rank = new Map([...this.map.keys()].map((id, i) => [id, i]));
    list.sort((a, b) => (rank.get(a.player_id) ?? 1e6) - (rank.get(b.player_id) ?? 1e6) || String(a.name).localeCompare(String(b.name), 'da'));
    const taken = new Set(list.map((p) => this.map.get(p.player_id)?.entity_id).filter(Boolean));
    this.byEntity = new Map();
    this.entityByPlayer = new Map();
    for (const p of list) {
      const id = this.entityOf(p, taken); taken.add(id);
      this.byEntity.set(id, p.player_id); this.entityByPlayer.set(p.player_id, id);
    }
    this.ids_ = [...this.byEntity.keys()];
    const fresh = new Map();
    for (const id of this.ids_) fresh.set(id, this.buildState(id, this.cache.get(id)));
    this.cache = fresh;
  }

  ids() { return this.ids_; }
  has(id) { return this.byEntity.has(id); }
  state(id) { return this.cache.get(id)?.state || null; }
  states() { return Object.fromEntries([...this.cache].map(([id, c]) => [id, c.state])); }
  player(id) { const pid = this.byEntity.get(id); return pid ? this.client.players.get(pid) || null : null; }
  queueIds(ids) { return new Set(ids.map((id) => this.state(id)?.a?.active_queue).filter(Boolean)); }
  // A delta from HA without the players that come from here.
  strip(delta) { return Object.fromEntries(Object.entries(delta).filter(([id]) => !this.byEntity.has(id))); }

  queueOf(p) {
    if (!p) return null;
    const q = this.client.queues;
    if (p.active_source && q.has(p.active_source)) return q.get(p.active_source);
    return p.active_source ? null : q.get(p.player_id) || null;
  }

  // ---------- live changes ----------
  onChange(c) {
    if (!this.active) return;
    if (c.all) return;
    if (c.player) {
      const p = this.client.players.get(c.player);
      const known = this.entityByPlayer?.get(c.player);
      if (!p || !known !== !(p && this.shown(p))) { this.rebuild(); this.emit('mode', true); return; }
      if (known) this.dirty.add(known);
      // a group's members show the group's state
      for (const [pid, id] of this.entityByPlayer || []) if (pid !== c.player && this.client.players.get(pid)?.synced_to === c.player) this.dirty.add(id);
    }
    if (c.queue) for (const [pid, id] of this.entityByPlayer || []) if (this.queueOf(this.client.players.get(pid))?.queue_id === c.queue) this.dirty.add(id);
    if (this.dirty.size && !this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), 300); this.flushTimer.unref?.();
    }
  }

  flush() {
    this.flushTimer = null;
    const delta = {};
    for (const id of this.dirty) {
      if (!this.byEntity.has(id)) continue;
      const old = this.cache.get(id);
      const next = this.buildState(id, old);
      if (old?.json !== next.json) { this.cache.set(id, next); delta[id] = next.state; }
    }
    this.dirty.clear();
    if (Object.keys(delta).length) this.emit('delta', delta);
  }

  // ---------- a player as a Home Assistant state ----------
  buildState(id, old) {
    const p = this.player(id) || {};
    const q = this.queueOf(p);
    const cm = isObj(p.current_media) ? p.current_media : null;
    const qItem = q?.current_item || null;
    let s;
    if (p.available === false) s = 'unavailable';
    else if (p.powered === false) s = 'off';
    else s = ['playing', 'paused', 'idle'].includes(p.playback_state) ? p.playback_state : 'idle';
    const known = this.map.get(p.player_id);
    const a = { friendly_name: known?.name || p.display_name || p.name || id, icon: 'mdi:speaker', mass_player_type: p.type || 'player',
      active_queue: q?.queue_id || null, supported_features: this.features(p) };
    const isGroup = p.type === 'group';
    const vol = isGroup ? p.group_volume ?? p.volume_level : p.volume_level;
    if (typeof vol === 'number') a.volume_level = vol / 100;
    if (typeof p.volume_muted === 'boolean') a.is_volume_muted = p.volume_muted;
    if (q) { a.shuffle = !!q.shuffle_enabled; a.repeat = ['off', 'one', 'all'].includes(q.repeat_mode) ? q.repeat_mode : 'off'; }
    const parent = p.synced_to ? this.client.players.get(p.synced_to) : null;
    const members = (parent?.group_members?.length ? parent.group_members : p.group_members) || [];
    a.group_members = members.map((m) => this.entityByPlayer?.get(m)).filter(Boolean);
    const title = cm?.title ?? (s === 'off' ? null : qItem?.media_item?.name ?? qItem?.name ?? null);
    if (title) {
      a.media_title = title;
      const artist = cm?.artist ?? (qItem?.media_item?.artists || []).map((x) => x?.name).filter(Boolean).join(', ');
      if (artist) a.media_artist = artist;
      const album = cm?.album ?? qItem?.media_item?.album?.name; if (album) a.media_album_name = album;
      const uri = cm?.uri ?? qItem?.media_item?.uri; if (uri) a.media_content_id = uri;
      const dur = cm?.duration ?? qItem?.duration; if (typeof dur === 'number') a.media_duration = dur;
      const pos = typeof cm?.elapsed_time === 'number' ? cm.elapsed_time : typeof q?.elapsed_time === 'number' ? q.elapsed_time : null;
      const at = cm?.elapsed_time_last_updated ?? q?.elapsed_time_last_updated;
      if (pos !== null) { a.media_position = Math.floor(pos); a.media_position_updated_at = new Date((typeof at === 'number' ? at : Date.now() / 1000) * 1000).toISOString(); }
      const pic = this.artUrl(this.pictureOf(p, q));
      if (pic) a.entity_picture = pic;
    }
    const json = JSON.stringify([s, a]);
    const lc = old?.s === s ? old.lc : Date.now() / 1000;
    return { json, s, lc, state: { s, a, lc } };
  }

  features(p) {
    let f = BASE_FEATURES;
    const sup = Array.isArray(p.supported_features) ? p.supported_features : [];
    if (sup.includes('set_members')) f |= F.GROUPING;
    if (p.mute_control !== 'none') f |= F.VOLUME_MUTE;
    if (p.volume_control !== 'none') f |= F.VOLUME_SET | F.VOLUME_STEP;
    if (p.power_control !== 'none') f |= F.TURN_ON | F.TURN_OFF;
    if (sup.includes('select_source')) f |= F.SELECT_SOURCE;
    if (sup.includes('select_sound_mode')) f |= F.SOUND_MODE;
    return f;
  }

  // ---------- artwork ----------
  // The address on Music Assistant's own image proxy for an image record or a picture address.
  imagePath(img) {
    if (!img) return null;
    if (typeof img === 'string') {
      if (img.startsWith('/imageproxy')) return this.sized(img);
      let u; try { u = new URL(img); } catch { return null; }
      if (!/^https?:$/.test(u.protocol)) return null;
      if (u.pathname.startsWith('/imageproxy') && this.isOwnHost(u)) return this.sized(u.pathname + u.search);
      return `/imageproxy?path=${encodeURIComponent(encodeURIComponent(img))}&provider=builtin&size=${ART_SIZE}`;
    }
    if (!isObj(img) || typeof img.path !== 'string' || !img.path) return null;
    if (/^[0-9a-f]{64}$/.test(img.proxy_id || '')) return `/imageproxy/${img.proxy_id}?size=${ART_SIZE}`;
    return `/imageproxy?path=${encodeURIComponent(encodeURIComponent(img.path))}&provider=${encodeURIComponent(img.provider || 'builtin')}&size=${ART_SIZE}`;
  }

  isOwnHost(u) {
    return [this.client.url, this.client.baseUrl].some((b) => { try { return b && new URL(b).host === u.host; } catch { return false; } });
  }

  sized(path) {
    return /[?&]size=\d+/.test(path) ? path.replace(/([?&]size=)\d+/, `$1${ART_SIZE}`) : `${path}${path.includes('?') ? '&' : '?'}size=${ART_SIZE}`;
  }

  sign(path) { return crypto.createHmac('sha256', this.artKey).update(path).digest('base64url').slice(0, 32); }

  artUrl(img) {
    const path = this.imagePath(img);
    if (!path || !ART_PATH.test(path)) return null;
    return `/api/music/art?p=${Buffer.from(path).toString('base64url')}&s=${this.sign(path)}`;
  }

  pictureOf(p, q) {
    if (p.current_media?.image_url) return p.current_media.image_url;
    return this.itemImage(q?.current_item?.media_item) || this.itemImage(q?.current_item) || null;
  }

  itemImage(it, type = 'thumb') {
    if (!isObj(it)) return null;
    if (type === 'thumb' && it.image) return it.image;
    const list = it.metadata?.images;
    if (Array.isArray(list) && list.length) return list.find((i) => i?.type === type) || (type === 'thumb' ? list[0] : null);
    return null;
  }

  // A signed address from artUrl → the picture.
  async serveArt(res, params) {
    const sig = String(params.get('s') || '');
    let path = '';
    try { path = Buffer.from(String(params.get('p') || ''), 'base64url').toString(); } catch { /* bad */ }
    const want = Buffer.from(this.sign(path));
    const got = Buffer.from(sig);
    if (!ART_PATH.test(path) || want.length !== got.length || !crypto.timingSafeEqual(want, got)) { res.writeHead(404); return res.end(); }
    return this.pipeArt(res, path, 'private, max-age=86400');
  }

  // The picture of what a player plays now (the address the pages use for "now playing").
  servePlayerArt(res, entity) {
    const p = this.player(entity);
    const path = p && this.imagePath(this.pictureOf(p, this.queueOf(p)));
    if (!path || !ART_PATH.test(path)) { res.writeHead(404); return res.end(); }
    return this.pipeArt(res, path, 'private, max-age=25');
  }

  async pipeArt(res, path, cache) {
    const base = this.client.url;
    if (!base) { res.writeHead(503); return res.end(); }
    try {
      const r = await fetch(base + path, { headers: this.client.token ? { authorization: `Bearer ${this.client.token}` } : {}, redirect: 'error', signal: AbortSignal.timeout(10_000) });
      const type = r.headers.get('content-type') || '';
      if (!r.ok || !/^image\//.test(type)) { res.writeHead(404); return res.end(); }
      const body = Buffer.from(await r.arrayBuffer());
      if (body.length > 8_000_000) { res.writeHead(502); return res.end(); }
      res.writeHead(200, { 'content-type': type, 'cache-control': cache, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
      return res.end(body);
    } catch {
      res.writeHead(502); return res.end();
    }
  }

  // Item data for the browser: pictures become Kontrolrum addresses, Music Assistant's internals stay out.
  art(x) {
    if (Array.isArray(x)) return x.map((i) => this.art(i));
    if (!isObj(x)) return x;
    const out = { ...x };
    const img = this.itemImage(x);
    const fan = this.itemImage(x, 'fanart');
    delete out.provider_mappings; delete out.streamdetails;
    if (isObj(out.metadata)) { out.metadata = { ...out.metadata }; delete out.metadata.images; }
    for (const k of ['album', 'media_item', 'current_item', 'next_item']) if (isObj(out[k])) out[k] = this.art(out[k]);
    for (const k of ['artists', 'items']) if (Array.isArray(out[k])) out[k] = this.art(out[k]);
    if ('image' in x || img) out.image = img ? this.artUrl(img) : null;
    if (fan) out.fanart_image = this.artUrl(fan);
    return out;
  }

  // ---------- library and search ----------
  // lib: whose library (a person's MassLibrary from server/masspeople.js); the server's own user when left out.
  async library(type, lib) {
    const r = await this.execute({ domain: 'music_assistant', service: 'get_library', service_data: { media_type: type, favorite: true, limit: 200, order_by: 'name' } }, lib);
    return r.response.items;
  }

  async search(name, limit, lib) {
    return (await this.execute({ domain: 'music_assistant', service: 'search', service_data: { name, limit } }, lib)).response;
  }

  // ---------- the card's messages (already checked by server/music.js) as Music Assistant commands ----------
  need(id) {
    const p = this.player(id);
    if (!p) throw bad('Ukendt afspiller');
    return p;
  }

  needQueue(id) {
    const q = this.queueOf(this.need(id));
    if (!q) throw bad('Afspilleren har ingen aktiv kø');
    return q;
  }

  // lib: the library of the person the music is for (server/masspeople.js), else the server's own user ("Fælles").
  // The speakers are shared: media_player.* (transport, volume, power, grouping) always goes on the server's own connection.
  // Everything of music_assistant.* and mass_queue.* goes on the person's connection (as the Kiosk's ma-direct.js does), so
  // the library, search, recommendations and favourites are theirs, and what they start is played as them. Which queue a
  // speaker has is read from the server's own connection's live state (the queues are the same for every user).
  async execute(msg, lib = this.lib) {
    const { domain, service } = msg;
    const data = msg.service_data || {};
    const target = msg.target?.entity_id;
    const done = (response) => ({ context: { id: '' }, ...(response !== undefined ? { response } : {}) });
    const c = domain === 'media_player' ? this.client : lib.client;

    if (domain === 'media_player') {
      const p = this.need(target); const pid = p.player_id;
      const cmd = (name, args = {}) => c.call(`players/cmd/${name}`, { player_id: pid, ...args }).then(() => done());
      switch (service) {
        case 'media_play_pause': return cmd('play_pause');
        case 'media_play': return cmd('play');
        case 'media_pause': return cmd('pause');
        case 'media_stop': return cmd('stop');
        case 'media_next_track': return cmd('next');
        case 'media_previous_track': return cmd('previous');
        case 'turn_on': return cmd('power', { powered: true });
        case 'turn_off': return cmd('power', { powered: false });
        case 'toggle': return cmd('power', { powered: p.powered === false });
        case 'volume_set': return cmd('volume_set', { volume_level: Math.round(data.volume_level * 100) });
        case 'volume_mute': return cmd('volume_mute', { muted: !!data.is_volume_muted });
        case 'media_seek': return cmd('seek', { position: Math.floor(data.seek_position) });
        case 'unjoin': return cmd('ungroup');
        case 'join': {
          const kids = data.group_members.map((id) => this.need(id).player_id).filter((id) => id !== pid);
          await c.call('players/cmd/group_many', { target_player: pid, child_player_ids: kids });
          return done();
        }
        case 'shuffle_set': { const q = this.queueOf(p); if (q) await c.call('player_queues/shuffle', { queue_id: q.queue_id, shuffle_enabled: !!data.shuffle }); return done(); }
        case 'repeat_set': { const q = this.queueOf(p); if (q) await c.call('player_queues/repeat', { queue_id: q.queue_id, repeat_mode: data.repeat }); return done(); }
        default: throw bad('Den handling er ikke tilladt');
      }
    }

    if (domain === 'music_assistant') {
      switch (service) {
        case 'get_library': {
          const plural = PLURAL[data.media_type];
          if (!plural) return done({ items: [], media_type: data.media_type });
          const args = { limit: data.limit ?? 50, offset: data.offset ?? 0, order_by: data.order_by || 'name' };
          if (data.favorite) args.favorite = true;
          if (data.search) args.search = data.search;
          if (data.album_artists_only && plural === 'artists') args.album_artists_only = true;
          const items = await lib.read('lib', `music/${plural}/library_items`, args);
          return done({ items: this.art(Array.isArray(items) ? items : []), limit: args.limit, offset: args.offset, order_by: args.order_by, media_type: data.media_type });
        }
        case 'search': {
          const args = { search_query: data.name, limit: data.limit ?? 5 };
          if (data.media_type) args.media_types = [].concat(data.media_type);
          if (data.library_only) args.library_only = true;
          const r = (await lib.read('search', 'music/search', args)) || {};
          const out = {};
          for (const k of ['artists', 'albums', 'tracks', 'playlists', 'audiobooks', 'podcasts']) out[k] = this.art(Array.isArray(r[k]) ? r[k] : []);
          out.radio = this.art(Array.isArray(r.radio) ? r.radio : Array.isArray(r.radios) ? r.radios : []);
          return done(out);
        }
        case 'get_queue': {
          const q = this.queueOf(this.need(target));
          return done({ [target]: q ? this.queueDetails(q) : null });
        }
        case 'play_media': {
          const p = this.need(target);
          const args = { queue_id: this.queueOf(p)?.queue_id || p.player_id, media: [].concat(data.media_id) };
          if (data.enqueue) args.option = data.enqueue;
          if (data.radio_mode) args.radio_mode = true;
          // Music Assistant allows up to 60 s to resolve media before it starts playback.
          await c.call('player_queues/play_media', args, 75_000);
          return done();
        }
        case 'transfer_queue': {
          const to = this.need(target); const from = this.need(data.source_player);
          await c.call('player_queues/transfer', { source_queue_id: this.queueOf(from)?.queue_id || from.player_id, target_queue_id: this.queueOf(to)?.queue_id || to.player_id, auto_play: data.auto_play !== false });
          return done();
        }
        default: throw bad('Den handling er ikke tilladt');
      }
    }

    if (domain === 'mass_queue') return this.massQueue(service, data, done, lib);
    throw bad('Den handling er ikke tilladt');
  }

  queueDetails(q) {
    const playing = q.state === 'playing' && typeof q.elapsed_time_last_updated === 'number';
    const elapsed = (q.elapsed_time || 0) + (playing ? Math.max(0, Date.now() / 1000 - q.elapsed_time_last_updated) : 0);
    return this.art({ queue_id: q.queue_id, active: !!q.active, name: q.display_name, items: q.items || 0, shuffle_enabled: !!q.shuffle_enabled,
      repeat_mode: q.repeat_mode || 'off', current_index: q.current_index ?? 0, elapsed_time: elapsed, current_item: q.current_item || null, next_item: q.next_item || null });
  }

  queueRow(i) {
    const m = isObj(i?.media_item) ? i.media_item : {};
    const img = this.itemImage(m) || this.itemImage(i);
    return { queue_item_id: i.queue_item_id, media_title: m.name || i.name || '', media_album_name: m.album?.name || '',
      media_artist: (Array.isArray(m.artists) ? m.artists : []).map((a) => a?.name).filter(Boolean).join(', '),
      media_content_id: m.uri || '', media_image: img ? this.artUrl(img) || '' : '', favorite: m.favorite === true, duration: i.duration ?? m.duration ?? 0 };
  }

  async massQueue(service, data, done, lib = this.lib) {
    const c = lib.client;
    switch (service) {
      case 'get_recommendations': {
        const r = await lib.read('recs', 'music/recommendations', {}).catch(() => []);
        return done(this.art(Array.isArray(r) ? r : []));
      }
      case 'get_queue_items': {
        const q = this.queueOf(this.need(data.entity));
        if (!q) return done({ [data.entity]: [] });
        const idx = q.current_index || 0;
        const before = data.limit_before ?? 0; const after = data.limit_after ?? 100;
        const rows = await c.call('player_queues/items', { queue_id: q.queue_id, limit: before + after + 1, offset: Math.max(0, idx - before) }, 30_000);
        return done({ [data.entity]: (Array.isArray(rows) ? rows : []).filter((i) => i?.queue_item_id).map((i) => this.queueRow(i)) });
      }
      case 'move_queue_item_up': case 'move_queue_item_down': case 'move_queue_item_next': {
        const q = this.needQueue(data.entity);
        const pos_shift = service.endsWith('_up') ? -1 : service.endsWith('_down') ? 1 : 0;
        await c.call('player_queues/move_item', { queue_id: q.queue_id, queue_item_id: data.queue_item_id, pos_shift });
        return done();
      }
      case 'remove_queue_item': await c.call('player_queues/delete_item', { queue_id: this.needQueue(data.entity).queue_id, item_id_or_index: data.queue_item_id }); return done();
      case 'play_queue_item': await c.call('player_queues/play_index', { queue_id: this.needQueue(data.entity).queue_id, index: data.queue_item_id }); return done();
      case 'clear_queue_from_here': {
        const q = this.needQueue(data.entity);
        const rows = await c.call('player_queues/items', { queue_id: q.queue_id, limit: 500, offset: (q.current_index || 0) + 1 }, 30_000);
        const ids = (Array.isArray(rows) ? rows : []).map((i) => i?.queue_item_id).filter(Boolean);
        for (let i = 0; i < ids.length; i += 8) await Promise.all(ids.slice(i, i + 8).map((id) => c.call('player_queues/delete_item', { queue_id: q.queue_id, item_id_or_index: id })));
        return done();
      }
      case 'unfavorite_current_item': {
        const uri = this.need(data.entity).current_media?.uri || '';
        const m = uri.match(/^library:\/\/([a-z_]+)\/(.+)$/);
        if (!m) throw bad('Kun numre fra biblioteket kan fjernes fra favoritter');
        await c.call('music/favorites/remove_item', { media_type: m[1], library_item_id: m[2] });
        lib.favouritesChanged();
        return done();
      }
      case 'send_command': {
        const args = { ...(data.data || {}) };
        // The card pages playlists by number; the whole playlist is fetched once and the page is cut from it.
        let r;
        if (data.command.startsWith('music/favorites/')) { r = await c.call(data.command, args, 30_000); lib.favouritesChanged(); }
        // The person's own history (Music Assistant answers for the user of the connection): the kinds a home page shows.
        else if (data.command === 'music/recently_played_items') r = await c.call(data.command, { limit: Math.min(50, Math.max(1, Number(args.limit) || 30)), media_types: ['playlist', 'album', 'artist', 'radio', 'podcast', 'audiobook'], fully_played_only: false, user_initiated_only: true }, 30_000);
        else r = await lib.readCommand(data.command, args);
        return done({ response: this.art(r ?? null) });
      }
      default: throw bad('Den handling er ikke tilladt');
    }
  }
}


// The kept answers of one Music Assistant user (stale-while-revalidate), on that user's own connection: the server's
// own user ("Fælles") is kept on disk and warmed, a person's (server/masspeople.js) only in memory and with lower limits.
// Each user has a store of its own, so no one is ever answered from another user's library.
export class MassLibrary {
  constructor({ client, load = () => null, save = () => {}, file = CACHE_FILE, opts = {}, limits = {} }) {
    this.client = client; this.save = save; this.file = file;
    this.opts = opts; // shared with the bridge, so a test that changes its opts changes these
    this.limits = { entries: MAX_ENTRIES, items: MAX_ITEMS, ...limits };
    this.reads = new Map(); // stable key -> { kind, command, args, value, at, used, stale, inflight }
    this.warming = false;
    if (file) this.loadReads(load);
    this.onLib = (ev) => this.onLibrary(ev);
    client.on('library', this.onLib);
  }

  get active() { return this.client.connected; }

  dispose() { this.client.off('library', this.onLib); clearTimeout(this.saveTimer); this.saveTimer = null; this.reads.clear(); }

  // ---------- the kept answers (stale-while-revalidate) ----------
  // A kept answer comes back at once; an old or outdated one is asked for again behind the scenes. Without one the
  // caller waits for Music Assistant, at most waitMs.
  async read(kind, command, args) {
    const key = `${command} ${stable(args)}`;
    const e = this.reads.get(key);
    if (e && 'value' in e) {
      e.used = Date.now();
      if (e.stale || Date.now() - e.at > (FRESH[e.kind] ?? 60_000)) this.fetchRead(key, kind, command, args).catch(() => {});
      return e.value;
    }
    return this.deadline(this.fetchRead(key, kind, command, args), this.opts.waitMs);
  }

  fetchRead(key, kind, command, args) {
    let e = this.reads.get(key);
    if (e?.inflight) return e.inflight;
    if (!e) { e = { kind, command, args, used: Date.now() }; this.reads.set(key, e); }
    const p = this.client.call(command, args, this.opts.fetchMs).then((r) => {
      e.value = slim(r ?? null); e.n = sizeOf(e.value); e.at = Date.now(); e.stale = false;
      this.trimReads(); this.saveSoon();
      return e.value;
    });
    e.inflight = p;
    p.catch(() => {}).finally(() => {
      if (e.inflight === p) e.inflight = null;
      if (!('value' in e) && this.reads.get(key) === e) this.reads.delete(key);
    });
    return p;
  }

  deadline(p, ms) {
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(bad('Music Assistant henter stadig listen – prøv igen om et øjeblik', 504)), ms);
      timer.unref?.();
    });
    return Promise.race([p, late]).finally(() => clearTimeout(timer));
  }

  // Changes in Music Assistant's library: the lists are asked for again on their next use (still served meanwhile);
  // a changed playlist's tracks too. Tracks changing (Music Assistant analyses them all the time) touch only the lists.
  onLibrary(ev = {}) {
    const m = String(ev.uri || '').match(/^([^:]+):\/\/([a-z_]+)\/(.+)$/);
    const playlist = ev.type === 'playlist' || m?.[2] === 'playlist';
    for (const e of this.reads.values()) {
      if (e.kind === 'lib') e.stale = true;
      else if (playlist && m && e.command === 'music/playlists/playlist_tracks' && e.args?.item_id === m[3]) e.stale = true;
    }
  }

  // After a favourite was set or removed: the lists are fetched anew before they are shown, the tracks behind the scenes.
  favouritesChanged() {
    for (const [k, e] of this.reads) {
      if (e.kind === 'lib' || e.kind === 'recs') { if (!e.inflight) this.reads.delete(k); else e.stale = true; }
      else if (e.kind === 'tracks' || e.kind === 'item') e.stale = true;
    }
  }

  // The least used go first when there are too many lists or too many items in them.
  trimReads() {
    let items = 0;
    for (const e of this.reads.values()) items += e.n || 0;
    if (this.reads.size <= this.limits.entries && items <= this.limits.items) return;
    const old = [...this.reads].filter(([, e]) => !e.inflight).sort((a, b) => a[1].used - b[1].used);
    for (const [k, e] of old) {
      if (this.reads.size <= this.limits.entries && items <= this.limits.items) break;
      this.reads.delete(k); items -= e.n || 0;
    }
  }

  loadReads(load) {
    const stored = load(this.file, null);
    if (!isObj(stored) || stored.v !== 1 || typeof stored.entries !== 'string') return;
    let list; try { list = JSON.parse(stored.entries); } catch { return; }
    if (!Array.isArray(list)) return;
    const now = Date.now();
    for (const x of list) {
      if (!isObj(x) || typeof x.key !== 'string' || !FRESH[x.kind] || typeof x.at !== 'number' || now - x.at > KEEP_MS) continue;
      this.reads.set(x.key, { kind: x.kind, command: x.command, args: x.args, value: x.value, n: sizeOf(x.value), at: x.at, used: x.used || x.at, stale: false });
    }
  }

  saveSoon() {
    if (this.saveTimer || !this.file) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.saveReads(); }, this.opts.saveMs);
    this.saveTimer.unref?.();
  }

  // The most used lists (no searches), up to a size that keeps the file small.
  saveReads() {
    const list = [...this.reads].filter(([, e]) => 'value' in e && e.kind !== 'search').sort((a, b) => b[1].used - a[1].used);
    const entries = []; let items = 0;
    for (const [key, e] of list) {
      const n = sizeOf(e.value);
      if (entries.length >= SAVE_ENTRIES || items + n > SAVE_ITEMS) continue;
      items += n;
      entries.push({ key, kind: e.kind, command: e.command, args: e.args, at: e.at, used: e.used, value: e.value });
    }
    // as one compact text: the store writes indented JSON, which would double the file
    try { this.save(this.file, { v: 1, saved: new Date().toISOString(), entries: JSON.stringify(entries) }); } catch (err) { console.log(`[Music Assistant] kunne ikke gemme listerne: ${err.message}`); }
  }

  // Right after connecting: the start page's lists and the latest playlists, one at a time, so the page finds them ready.
  // Playlists that were fetched within the hour are left alone (no needless trips to Spotify).
  async warm() {
    if (this.warming || !this.active) return;
    this.warming = true;
    try {
      let all = null;
      for (const [plural, args] of HOME) {
        const r = await this.read('lib', `music/${plural}/library_items`, args).catch(() => null);
        if (plural === 'playlists' && args.limit === WHOLE) all = r;
      }
      for (const p of (Array.isArray(all) ? all : []).slice(0, this.opts.warmPlaylists)) {
        if (!this.active || !p?.item_id || !p.provider) continue;
        const args = this.wholePlaylist({ item_id: p.item_id, provider_instance_id_or_domain: p.provider });
        const key = `music/playlists/playlist_tracks ${stable(args)}`;
        const e = this.reads.get(key);
        if (e && 'value' in e && Date.now() - e.at < 3600_000) continue;
        await this.fetchRead(key, 'tracks', 'music/playlists/playlist_tracks', args).catch(() => {});
      }
    } finally { this.warming = false; }
  }

  wholePlaylist(args) {
    const out = { ...args, limit: WHOLE, offset: 0 };
    delete out.page;
    return out;
  }

  // A raw read command from the card; a playlist page is cut from the whole playlist.
  async readCommand(command, args) {
    const kind = TRACK_KINDS[command];
    if (!kind || args.force_refresh) return this.client.call(command, args, 30_000);
    if (command === 'music/playlists/playlist_tracks' && args.page !== undefined) {
      const page = Number(args.page) || 0;
      if (page * PAGE < WHOLE) {
        const all = await this.read(kind, command, this.wholePlaylist(args));
        return Array.isArray(all) ? all.slice(page * PAGE, page * PAGE + PAGE) : all;
      }
      const paged = { ...args, limit: PAGE, offset: page * PAGE }; delete paged.page;
      return this.read(kind, command, paged);
    }
    return this.read(kind, command, args);
  }
}
