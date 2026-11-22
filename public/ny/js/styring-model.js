// Kontrolrum "ny" · styring-model.js – the pure part of Styring (1.74.0): no DOM, no engine, so test/styring.test.js runs it
// in node. js/styring.js draws the three views (A Rum og grupper · B Scener først · C Kommandocentral) from this model.
//   placeRooms  pseudo-rooms ("Lys grupper") are not rooms: their things go to the room their name names, the rest to "Hele huset"
//   build       one model for all three views – each thing ONCE: a light GROUP (moved in from a pseudo-room, or a group over
//               lamps that have rows of their own) is never a row next to its lamps; it becomes part of the room's "Alle lys"
//               control (and is listed under it in the room's sheet). Groups that name no room are house-wide.
//   kindOf      what a thing is for a person: lys · apparat · klima · laas · gardin · robot
//   part/split  the markers that let styring.js patch a drawn page in place (only the parts whose markup changed)

export const fold = (t) => String(t || '').toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa').replace(/[^a-z0-9]+/g, ' ').trim();

// the room a text names – the longest room name wins ("Spots spisestue" → Spisestue, not Stue)
export function roomFor(names, text) {
  const hay = ` ${fold(text)} `; let best = null;
  for (const n of names) { const f = fold(n); if (f && hay.includes(` ${f}`) && (!best || f.length > fold(best).length)) best = n; }
  return best;
}

// floors = GET /api/x/home floors; hide = Set of lower-case pseudo-room names (Indstillinger → home.hideAreas)
export function placeRooms(floors, hide) {
  const real = floors.map((g) => ({ floor: g.floor, areas: g.areas.filter((a) => !hide.has(String(a.name).toLowerCase())).map((a) => ({ ...a, entities: [...a.entities] })) }));
  const areas = real.flatMap((g) => g.areas); const byName = new Map(areas.map((a) => [a.name, a]));
  const rest = [];
  for (const a of floors.flatMap((g) => g.areas).filter((x) => hide.has(String(x.name).toLowerCase()))) {
    for (const e of a.entities) {
      const r = roomFor(byName.keys(), `${e.name} ${e.id.split(',')[0].split('.')[1] || ''}`);
      if (!r) { rest.push(e); continue; }
      // a group with the same name as a lamp already in that room ("Lille Wc" beside "lille wc") is that lamp again: left out
      const list = byName.get(r).entities; const dom = e.id.split('.')[0];
      if (dom !== 'scene' && list.some((x) => x.id.split('.')[0] === dom && x.name.toLowerCase() === e.name.toLowerCase())) continue;
      list.push({ ...e, moved: true });               // moved: the room's own "Sluk" (an HA area command) does not reach it
    }
  }
  const out = real.filter((g) => g.areas.length);
  if (rest.length) out.push({ floor: '', areas: [{ id: 'hele-huset', name: 'Hele huset', entities: rest, virt: true }] });
  return out;
}

const dom = (e) => e.id.split('.')[0];
// a light GROUP switch, by the rule of the shared count (nav.js lights()): moved in from a pseudo-room, in "Hele huset", or a
// group whose member lamps are rows of their own (learnt by nav.js: top[id] === 'top')
export const isGroup = (e, a, top = {}) => dom(e) === 'light' && (!!a.virt || !!e.moved || top[e.id] === 'top');

const CLIMATE = /qlima|bl(æ|ae)ser|br(æ|ae)ndeovn|varmepumpe|aircon|affugter|ventilat|luftrens/i;
const LIGHTISH = /lys\b|lys$|lampe|lamper|k(æ|ae)de|stjernehimmel|lanterne|belysning|spot|\bled\b|p(æ|ae)re|lamp|light/i;
export function kindOf(e) {
  const d = dom(e);
  if (d === 'light') return 'lys';
  if (d === 'lock') return 'laas';
  if (d === 'cover') return 'gardin';
  if (d === 'vacuum') return 'robot';
  if (d === 'fan' || CLIMATE.test(e.name)) return 'klima';
  if (d === 'switch' && LIGHTISH.test(e.name)) return 'lys';      // a Christmas chain, a star sky: light on a plug
  return 'apparat';
}
export const KINDS = {
  lys: { label: 'Lys', c: 'c-light' }, apparat: { label: 'Apparater og stik', c: 'c-people' }, klima: { label: 'Klima og luft', c: 'c-water' },
  laas: { label: 'Låse og døre', c: 'c-safe' }, gardin: { label: 'Gardiner', c: 'c-server' }, robot: { label: 'Robotter', c: 'c-media' },
};
export const ON = new Set(['on', 'open', 'opening', 'unlocked', 'cleaning']);
export const dead = (e) => e.s === 'unavailable' || e.s === 'unknown';
export const unsafe = (e) => dom(e) === 'lock' && !dead(e) && (e.s === 'unlocked' || e.s === 'open' || e.s === 'jammed');
// "on" for a person: a lamp lit, a plug running, a blind open, a robot cleaning – a lock is not "on" (unsafe() says it)
export const isOn = (e) => !dead(e) && dom(e) !== 'lock' && ON.has(e.s);

const LOCK = { locked: 'Låst', unlocked: 'Ulåst', locking: 'Låser…', unlocking: 'Låser op…', jammed: 'Sidder fast', open: 'Åben', opening: 'Åbner…' };
const VAC = { cleaning: 'Støvsuger', docked: 'I dock', returning: 'Kører hjem', idle: 'Venter', paused: 'Pause', error: 'Fejl' };
const COVER = { open: 'Åben', closed: 'Lukket', opening: 'Åbner…', closing: 'Lukker…' };
// the state in words; busy = the word of a command on its way ("Tænder…") – it wins
export function stateText(e, busy) {
  if (busy) return busy;
  if (dead(e)) return 'Ikke tilgængelig';
  const d = dom(e);
  if (d === 'lock') return LOCK[e.s] || e.s;
  if (d === 'vacuum') return VAC[e.s] || e.s;
  if (d === 'cover') return e.pos != null && !/ing$/.test(e.s) ? (e.pos >= 100 ? 'Åben' : e.pos <= 0 ? 'Lukket' : `${e.pos} % åben`) : COVER[e.s] || e.s;
  if (d === 'scene') return 'Scene';
  if (e.s === 'on') return d === 'light' && e.b != null ? `Tændt · ${e.b} %` : 'Tændt';
  return 'Slukket';
}
// states HA itself reports while something moves – shown with the spinner like our own commands
export const moving = (e) => ['locking', 'unlocking', 'opening', 'closing', 'returning'].includes(e.s);

// placed = placeRooms(…); ent(e) = the engine's hcEnt (pending patches applied); top = learnt groups; lit = cg.lights() (the
// shared count: { on, roomsLit, rooms: [{ id, on }] }); temps = { 'room name lower-case': °C }
export function build({ placed, ent = (e) => e, top = {}, lit = null, temps = {} }) {
  const roomOn = new Map((lit?.rooms || []).map((r) => [r.id, r.on]));
  const rooms = []; const houseGroups = []; const byId = new Map();
  for (const g of placed) {
    for (const a of g.areas) {
      const all = a.entities.map(ent);
      const scenes = all.filter((e) => dom(e) === 'scene');
      const groups = all.filter((e) => dom(e) !== 'scene' && isGroup(e, a, top));
      const things = all.filter((e) => dom(e) !== 'scene' && !isGroup(e, a, top)).map((e) => ({ ...e, kind: kindOf(e) }));
      if (a.virt) houseGroups.push(...groups.map((e) => ({ ...e, kind: 'lys', group: true })));
      const lamps = things.filter((e) => dom(e) === 'light');
      const r = {
        id: a.id, name: a.name, floor: g.floor, virt: !!a.virt, things, scenes, scenesN: scenes.length,
        groups: a.virt ? [] : groups.map((e) => ({ ...e, kind: 'lys', group: true })),
        lamps, lit: a.virt ? 0 : (roomOn.get(a.id) ?? lamps.filter((e) => e.s === 'on').length),
        temp: temps[String(a.name).toLowerCase()] ?? null,
      };
      r.locksOpen = things.filter(unsafe).length;
      r.on = things.filter(isOn).length;
      r.dead = things.filter(dead).length;
      r.apps = things.filter((e) => e.kind === 'apparat');
      r.appsOn = r.apps.filter(isOn).length;
      if (!things.length && !r.groups.length && !scenes.length) continue;
      if (a.virt && !things.length && !scenes.length) continue;     // only house groups: they are quick actions, not a room
      rooms.push(r);
      for (const e of [...things, ...r.groups, ...scenes]) byId.set(e.id, { e, room: r });
    }
  }
  for (const e of houseGroups) byId.set(e.id, { e, room: null });
  const all = rooms.flatMap((r) => r.things);
  const kinds = Object.fromEntries(Object.keys(KINDS).map((k) => [k, all.filter((e) => e.kind === k)]));
  return {
    rooms, byId, houseGroups, all, kinds,
    lightsOn: lit ? lit.on : rooms.reduce((n, r) => n + r.lit, 0),
    roomsLit: lit ? lit.roomsLit : rooms.filter((r) => r.lit).length,
    locks: kinds.laas, locksOpen: kinds.laas.filter(unsafe).length,
    on: all.filter(isOn), dead: all.filter(dead),
    scenes: rooms.flatMap((r) => r.scenes.map((s) => ({ ...s, room: r.name, roomId: r.id }))),
  };
}

// the ids "Alle lys" in a room switches: its lamps (light.*), each a tile id that may stand for several bulbs ("a,b")
export const lampIds = (r) => r.lamps.filter((e) => !dead(e)).map((e) => e.id);

// a room's scenes, the most used first (counted per browser), then HA's order; top = the used ones (at most n)
export function sceneOrder(scenes, use = {}, n = 6) {
  const idx = new Map(scenes.map((s, i) => [s.id, i]));
  const sorted = [...scenes].sort((a, b) => (use[b.id] || 0) - (use[a.id] || 0) || idx.get(a.id) - idx.get(b.id));
  return { top: sorted.filter((s) => use[s.id] > 0).slice(0, n), all: scenes };
}
// a search: every word must be in the text, with or without the Danish letters ("kok" and "køk" find "Køkken")
const loose = (t) => String(t || '').toLowerCase().replace(/æ/g, 'a').replace(/ø/g, 'o').replace(/å/g, 'a').replace(/[^a-z0-9]+/g, ' ').trim();
export const matches = (q, ...texts) => {
  const w = loose(q).split(' ').filter(Boolean); if (!w.length) return true;
  const h = loose(texts.join(' ')); const f = fold(texts.join(' ')); const wf = fold(q).split(' ').filter(Boolean);
  return w.every((x, i) => h.includes(x) || f.includes(wf[i] ?? x));
};

// ---- patch markers: part(key, html) wraps ONE element; split(html) gives the page without the parts' contents (the skeleton)
// and each part's markup. Same skeleton = same structure, so only parts whose markup changed are replaced in the DOM.
export const part = (key, html) => `<!--p:${key}-->${html}<!--/p-->`;
export function split(html) {
  const map = new Map();
  const skel = html.replace(/<!--p:([^>]*?)-->([\s\S]*?)<!--\/p-->/g, (_, k, h) => { map.set(k, h); return `<!--p:${k}-->`; });
  return { skel, map };
}
