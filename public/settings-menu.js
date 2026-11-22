// Indstillinger: the menu, its search and its deep links (1.103.0, the owner's wish "alt der er indstillinger … inde i
// Indstillinger-menuen og ikke spredt ud"; proposal AI-Workspace Kontrolrum/afventer/samlede-indstillinger). Pure data and
// functions – no DOM – so the server's tests can import it. public/app.js draws the menu and the sections.
//
// A section is addressed as "<group>/<section>" (#indstillinger/hjemmet/energi). After it may follow:
//   tjenester/tjenester/<service>[/<segment>]   (short form: tjenester/<service>[/<segment>])
//   adgang/brugere/<user>
//   <group>/<section>/<field>                   (the field is highlighted)
// The old tab ids of 1.102 (ha, users, devices, …) still open the right section.

const SVG = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

// admin: true = only administrators see it. A group is shown when one of its sections is.
export const MENU = [
  { id: 'konto', label: 'Min konto', color: '#0a84ff', icon: SVG('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'), sections: [
    { id: 'profil', tab: 'account', label: 'Profil og login', lede: 'Dit navn, din adgangskode, Face ID og hvor du er logget ind.',
      kw: ['adgangskode', 'password', 'face id', 'passkey', 'adgangsnøgle', 'log ud', 'konto'],
      fields: [['current', 'Nuværende adgangskode'], ['next', 'Ny adgangskode'], ['pk', 'Face ID / adgangsnøgler'], ['logout-all', 'Log ud på alle enheder']] },
    { id: 'enheder', tab: 'mydevices', label: 'Mine enheder', lede: 'Dine iPhone- og iPad-widgets og skrivebordsappen. Hver enhed har sin egen nøgle.',
      kw: ['widget', 'iphone', 'ipad', 'parring', 'qr', 'nøgle'], fields: [] },
    { id: 'skaerm', tab: 'screen', label: 'Denne skærm', lede: 'Valg der kun gælder denne browser eller skærm – fx kan væggens skærm vise et andet kamera end telefonen.',
      kw: ['kamera', 'autoskift', 'fast kamera', 'andet kamera', 'kalender', 'skrivebordsapp', 'ios', 'browser', 'kiosk'],
      fields: [['camAuto', 'Autoskift mellem kameraer'], ['camPin', 'Fast kamera i toppen'], ['camPin2', 'Andet kamera (store skærme)'], ['calHidden', 'Skjulte kalendere']] },
  ] },
  { id: 'udseende', label: 'Udseende', color: '#bf5af2', icon: SVG('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'), sections: [
    { id: 'tema', tab: 'theme', label: 'Tema og visning', lede: 'Lyst eller mørkt tema, og hvordan Styring-siden er vist.',
      kw: ['tema', 'lyst', 'mørkt', 'dark', 'light', 'farve', 'styring', 'visning', 'rum', 'scener', 'central'],
      fields: [['theme', 'Tema'], ['styring', 'Styring – visning']] },
    { id: 'forside', tab: 'home', label: 'Min forside', lede: 'De tjenester, du har som favoritter, og deres rækkefølge.',
      kw: ['favorit', 'favoritter', 'stjerne', 'rækkefølge', 'forside'], fields: [['fav', 'Favoritter']] },
  ] },
  { id: 'hjemmet', label: 'Hjemmet', color: '#ff9f0a', admin: true, icon: SVG('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>'), sections: [
    { id: 'ha', tab: 'ha', label: 'Home Assistant', lede: 'Forbindelsen til Home Assistant, som de fleste data kommer fra.',
      kw: ['home assistant', 'ha', 'token', 'websocket', 'forbindelse', 'login', 'familiens', 'familie', 'hus', 'huse', 'langtids-token'],
      fields: [['token', 'Long-lived token'], ['url', 'HA-adresse'], ['browserUrl', 'Login-adresse'], ['familyHa', 'Familiens Home Assistant – tokens'], ['familyHaItems', 'Familiens huse']] },
    { id: 'overblik', tab: 'overview', label: 'Overblik', lede: 'Forsidens titel, vejr, alarm og kalendere.',
      kw: ['titel', 'vejr', 'udetemperatur', 'alarm', 'kalender', 'kalendere', 'dage frem', 'ha core'],
      fields: [['title', 'Titel'], ['home.name', 'Husets navn'], ['weather', 'Vejr'], ['outdoorTemp', 'Udetemperatur'], ['alarm', 'Alarm'], ['haCore', 'HA core-opdatering'], ['calendars', 'Kalendere i I dag'], ['calendarDays', 'Dage frem']] },
    { id: 'kameraer', tab: 'cams', label: 'Kameraer', lede: 'Standardkameraerne i toppen af Overblik for alle. Den enkelte skærm kan vælge sit eget under Min konto › Denne skærm.',
      kw: ['kamera', 'kameraer', 'protect', 'køretøj', 'bil', 'fast kamera', '3d-printer', 'laser', 'betingelse'],
      fields: [['camFallback', 'Fast kamera i toppen'], ['camFallback2', 'Andet kamera i toppen'], ['vehicleCams', 'Køretøjer vises kun fra'], ['camWhen', 'Kameraer der kun er med, mens maskinen kører']] },
    { id: 'energi', tab: 'energy', label: 'Energi og elpris', lede: 'De sensorer fra Home Assistant, Kontrolrum bruger til elpris og forbrug. Gælder for alle.',
      kw: ['elpris', 'strøm', 'forbrug', 'energi', 'sensor', 'watt', 'kwh', 'pris', 'elpriskort', 'grupper'],
      fields: [['price', 'Elpris-sensor'], ['power', 'Husets forbrug'], ['energy', 'Energi-siden · grupper'], ['priceCard', 'Elpriskortet på Overblik']] },
    { id: 'bil', tab: 'car', label: 'Bil og opladning', lede: 'Bilens batteri, rækkevidde og opladning på forsiden.',
      kw: ['bil', 'elbil', 'opladning', 'lader', 'batteri', 'rækkevidde', 'kabel'],
      fields: [['carName', 'Bilens navn'], ['carBattery', 'Bil batteri'], ['carRange', 'Bil rækkevidde'], ['car', 'Bil & opladning på forsiden']] },
    { id: 'rum', tab: 'rooms', label: 'Rum og styring', lede: 'Rum, Gå hjemmefra og varme.',
      kw: ['rum', 'styring', 'gå hjemmefra', 'forlad huset', 'varme', 'skjulte rum', 'scener', 'termostat', 'varmepumpe', 'gulvvarme', 'ventilation'],
      fields: [['home.hideAreas', 'Skjulte rum'], ['leave.exclude', 'Gå hjemmefra – slukkes ikke'], ['heat', 'Varme']] },
    { id: 'musik', tab: 'music', label: 'Musik', lede: 'Standardhøjttaleren og familiens personer i Music Assistant.',
      kw: ['musik', 'music assistant', 'person', 'token', 'højttaler', 'standardhøjttaler', 'spotify'], fields: [['music.defaultPlayer', 'Standardhøjttaler'], ['mp', 'Personer']] },
  ] },
  { id: 'tjenester', label: 'Tjenester', color: '#5e5ce6', admin: true, icon: SVG('<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>'), sections: [
    { id: 'tjenester', tab: 'services', label: 'Tjenester', lede: '',
      kw: ['tjeneste', 'api-nøgle', 'nøgle', 'token', 'github', 'login', 'automatisk login', 'sso', 'adapter', 'overvåg', 'overvågning', 'statusmåling', 'ha-kort', 'links', 'faneblad', 'farve', 'ikon'],
      fields: [] },
    { id: 'topmenu', tab: 'topmenu', label: 'Topmenu', lede: 'Rækkefølgen i topmenuen. De to første kommer også i mobilens dock.',
      kw: ['topmenu', 'navigation', 'dock', 'rækkefølge'], fields: [] },
    { id: 'grupper', tab: 'groups', label: 'Grupper', lede: 'Grupperne på Tjenester-siden: navn, farve, ikon og rækkefølge.',
      kw: ['gruppe', 'grupper', 'kategori'], fields: [] },
  ] },
  { id: 'adgang', label: 'Personer og adgang', color: '#30d158', admin: true, icon: SVG('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.6-5.5 6.5-5.5s5.5 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.8c1.6.9 2.6 2.6 3 5.2"/>'), sections: [
    { id: 'brugere', tab: 'users', label: 'Brugere', lede: '', kw: ['bruger', 'brugere', 'administrator', 'rettigheder', 'adgang', 'familie'], fields: [] },
    { id: 'enheder', tab: 'devices', label: 'Alle enheder', lede: '', kw: ['enhed', 'widget', 'iphone', 'nøgle', 'tilbagekald'], fields: [] },
    { id: 'programmer', tab: 'apikeys', label: 'Adgang for programmer', lede: '', kw: ['api', 'api-nøgle', 'program', 'nøgle', 'integration'], fields: [] },
  ] },
  { id: 'system', label: 'System', color: '#8e8e93', icon: SVG('<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>'), sections: [
    { id: 'advarsler', tab: 'warnings', admin: true, label: 'Advarsler', lede: '',
      kw: ['advarsel', 'advarsler', 'ignorer', 'ignoreret', 'glem', 'glemt', 'container', 'fortryd'],
      fields: [['ignored', 'Ignorerede advarsler'], ['forgotten', 'Glemte containere']] },
    { id: 'spoerg', tab: 'ask', admin: true, label: 'Spørg huset', lede: 'Den lokale AI-model (Ollama), som svarer under Spørg huset.',
      kw: ['ai', 'ollama', 'model', 'spørg', 'qwen'], fields: [['model', 'Model til Spørg huset']] },
    { id: 'opdateringer', tab: 'updates', admin: true, label: 'Opdateringer', lede: '',
      kw: ['opdatering', 'version', 'beta', 'stabil', 'kanal', 'github', 'token', 'skrivebordsapp', 'repo'],
      fields: [['token', 'GitHub-token'], ['desktopRepo', 'Skrivebordsappens repo']] },
    { id: 'installation', tab: 'install', admin: true, label: 'Installation', lede: 'Det, der er særligt for dette hjem: navne, adresser og navnene i Home Assistant. Det gemmes kun lokalt i Kontrolrums datamappe – aldrig i programmet.',
      kw: ['installation', 'opsætning', 'første opsætning', 'lokal', 'husets navn', 'server', 'adresse', 'domæne', 'offentlig', 'ramme', 'iframe', 'netværk', 'unifi', 'unraid', 'adguard', 'container'],
      fields: [['home.name', 'Husets navn'], ['serverName', 'Serverens navn'], ['ha.url', 'HA-adresse'], ['ha.openUrl', 'Åbn Home Assistant'], ['passkeyHosts', 'Offentlig adresse'], ['appDomain', 'Domæne til apps'], ['embed.frameOrigins', 'Kontrolrums egne adresser'], ['network', 'Netværk']] },
    { id: 'avanceret', tab: 'advanced', admin: true, label: 'Avanceret', lede: 'Tekniske værdier, som sjældent skal ændres.',
      kw: ['interval', 'måling', 'sekunder', 'backup', 'cloudflare', 'widget', 'adresse', 'teknisk', 'sundhed', 'unraid', 'scrub', 'face id', 'passkey', 'domæne', 'tunnel', 'nulstil'],
      fields: [['probeIntervalSec', 'Statusmåling hvert'], ['adapterIntervalSec', 'API-data hvert'], ['health', 'Sundhed – adresser og scrub'], ['backups', 'Backup-regler'], ['cloudflare', 'Cloudflare-tærskler'], ['widget', 'Widget-adresser'], ['passkeys', 'Face ID og app-adresser']] },
    { id: 'om', tab: 'about', label: 'Om Kontrolrum', lede: '', kw: ['om', 'version', 'genveje', 'tastatur'], fields: [] },
  ] },
];

// The tab ids of 1.102 and before (and system/beskeder of 1.107 and before) -> the section they became.
export const OLD_TABS = {
  ha: 'hjemmet/ha', users: 'adgang/brugere', apikeys: 'adgang/programmer', notify: 'system/advarsler', 'system/beskeder': 'system/advarsler', monitor: 'tjenester/tjenester',
  overview: 'hjemmet/overblik', services: 'tjenester/tjenester', groups: 'tjenester/grupper', music: 'hjemmet/musik', account: 'konto/profil',
  updates: 'system/opdateringer', about: 'system/om', theme: 'udseende/tema', cams: 'hjemmet/kameraer', energy: 'hjemmet/energi', car: 'hjemmet/bil',
};

// The segments of a service in Tjenester (the panel), with the words a deep link may use for them.
export const SERVICE_SEGMENTS = [['general', 'Generelt'], ['api', 'API-nøgler'], ['login', 'Login'], ['view', 'Visning'], ['measure', 'Måling'], ['adv', 'Avanceret']];
const SEG_ALIAS = { generelt: 'general', nogler: 'api', noegler: 'api', 'api-nogler': 'api', visning: 'view', maaling: 'measure', maling: 'measure', avanceret: 'adv' };
export const segmentOf = (s) => { const k = String(s || '').toLowerCase(); return SERVICE_SEGMENTS.some(([id]) => id === k) ? k : SEG_ALIAS[k] || null; };
// Indstillinger → Tjenester (1.103.1): what was typed in the panel and must survive a redraw – "Gem og test" waits for the
// server's measurement, and meanwhile the admin may write in another segment; the live stream also redraws the panel.
// `fields` = the form's fields { name, kind: 'text'|'select'|'check'|'radio', value, initial, checked, initialChecked };
// `saved` = what a "Gem og test" has just sent ({ name: value }, as FormData gives it): that comes back from the server
// as the new value, so it is not kept – a key or a password that was saved is emptied, as before. -> { name: value }
// (a checkbox: true/false; a radio group: the value that is checked).
export function typedFields(fields, saved = null) {
  const out = {};
  const sent = (n, v) => !!saved && Object.hasOwn(saved, n) && saved[n] === v;
  for (const f of fields || []) {
    if (!f?.name) continue;
    if (f.kind === 'check') { if (!!f.checked !== !!f.initialChecked && !(saved && Object.hasOwn(saved, f.name) === !!f.checked)) out[f.name] = !!f.checked; continue; }
    if (f.kind === 'radio') { if (f.checked && !f.initialChecked && !sent(f.name, f.value)) out[f.name] = f.value; continue; }
    const v = String(f.value ?? '');
    if (v !== String(f.initial ?? '') && !sent(f.name, v)) out[f.name] = v;
  }
  return out;
}

/** The groups with only the sections this user may see. */
export function menuFor(admin) {
  return MENU.map((g) => ({ ...g, sections: g.sections.filter((s) => admin || !(s.admin ?? g.admin)) })).filter((g) => g.sections.length);
}
export const defaultPath = (admin) => (admin ? 'hjemmet/ha' : 'konto/profil');

/**
 * A path (new, short or an old tab id) -> { group, section, path, service?, seg?, user?, field? } for this user, or null
 * for '' (the list on phones). A section the user may not see falls back to the default.
 */
export function resolve(raw, admin) {
  let p = String(raw || '').replace(/^#?\/?(indstillinger\/?)?/, '').replace(/\/+$/, '');
  if (!p) return null;
  if (OLD_TABS[p]) p = OLD_TABS[p];
  if (p === 'devices') p = admin ? 'adgang/enheder' : 'konto/enheder';
  const parts = p.split('/').map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  const menu = menuFor(admin);
  const g = menu.find((x) => x.id === parts[0]);
  if (!g) return resolve(defaultPath(admin), admin);
  let s = g.sections.find((x) => x.id === parts[1]);
  let rest = parts.slice(2);
  // tjenester/<service>[/<segment>]: the second part is a service, not a section
  if (!s && g.id === 'tjenester' && parts[1]) { s = g.sections.find((x) => x.id === 'tjenester'); rest = parts.slice(1); }
  // a section that exists but is not this user's: the default, never a neighbour
  if (!s && MENU.find((x) => x.id === g.id).sections.some((x) => x.id === parts[1])) return resolve(defaultPath(admin), admin);
  if (!s) s = g.sections[0];
  const out = { group: g.id, section: s.id, path: `${g.id}/${s.id}`, tab: s.tab };
  if (s.tab === 'services' && rest[0]) { out.service = rest[0]; const seg = segmentOf(rest[1]); if (seg) out.seg = seg; }
  else if (s.tab === 'users' && rest[0]) out.user = rest[0];
  else if (rest[0]) out.field = rest[0];
  return out;
}
export function sectionOf(path, admin) {
  const r = resolve(path, admin); if (!r) return null;
  const g = MENU.find((x) => x.id === r.group);
  return { group: g, section: g.sections.find((x) => x.id === r.section) };
}
export const hashOf = (path) => `#indstillinger${path ? `/${path}` : ''}`;

// Search: Danish letters kept, case and accents (é, ü …) ignored.
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
/**
 * Hits for a query: sections (by name, lede, words), fields (by label) and – for administrators – services and users.
 * Each hit: { kind, path, label, group, section, field? }. Sections first, then fields, services, users; at most `max`.
 */
export function search(q, { admin = false, services = [], users = [], max = 30 } = {}) {
  const n = norm(q);
  if (!n) return [];
  const words = n.split(' ');
  const has = (txt) => { const t = norm(txt); return words.every((w) => t.includes(w)); };
  const secs = []; const fields = []; const svcs = []; const ppl = [];
  for (const g of menuFor(admin)) {
    for (const s of g.sections) {
      const path = `${g.id}/${s.id}`;
      const base = { group: g.label, groupId: g.id, section: s.label };
      if (has(`${s.label} ${g.label}`) || words.every((w) => [s.label, g.label, s.lede, ...s.kw].some((x) => norm(x).includes(w)))) secs.push({ kind: 'section', path, label: s.label, ...base });
      for (const [key, label] of s.fields) if (has(label)) fields.push({ kind: 'field', path: `${path}/${key}`, field: key, label, ...base });
    }
  }
  if (admin) {
    for (const s of services) if (has(`${s.name} ${s.navLabel || ''}`)) svcs.push({ kind: 'service', path: `tjenester/tjenester/${s.id}`, label: s.name, group: 'Tjenester', groupId: 'tjenester', section: 'Tjenester', service: s.id });
    for (const u of users) if (has(`${u.name} ${u.username || ''}`)) ppl.push({ kind: 'user', path: `adgang/brugere/${u.id}`, label: u.name, group: 'Personer og adgang', groupId: 'adgang', section: 'Brugere', user: u.id });
  }
  return [...secs, ...fields, ...svcs, ...ppl].slice(0, max);
}
