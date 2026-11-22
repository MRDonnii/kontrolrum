// Kontrolrum "ny" · services.js – AREA: the service index, the gallery, favourites and the detail ("opslag").
// Owner: the services engineer (Claude AI). Markup: #listView, #favorites (cards), aside#drawer. Styles: css/services.css.
//
// ONE card markup (X.card) serves every place a service is drawn; CSS lays it out per place:
//   #listView.sv-index    one plate of ruled rows (sticky column head, compact rows without figures, problems first)
//   #listView.sv-gallery  tiles; media-rich services (cameras, posters) first and larger
//   #favorites            compact tiles on Overblik
//   html.sv-docked        (desktop, a detail open inside a category) the index folds to a spine beside the detail
// The card stays <article class="card" data-id> with [data-fav], [data-info], svg.spark[data-spark] and
// .card-cam[data-cams] (patchCards, the engine's click chain and hydrateCams depend on them). Nothing is kept on the
// rendered nodes: patchCards swaps a card's outerHTML whenever its string changes.
// Click targets: the card body = open the service (engine rule), ☆ = favourite, ⓘ = details. button.sv-hit[data-info]
// covers the whole row only where CSS shows it (spine, phone index, a service that is down) – no width checks here.
import {
  S, $, esc, I, STATUS_ICON, render, statusOf, iconHtml, hostOf, metricsOf, metersOf, meterRow, camBlock, nowRow,
  hasLogin, linkOf, historyOf, sparkSvg, isFav, isProblem, groupsList, isAdminUser, canControl, ent, st, num, nf, hours,
  bambuPrinting, bp, haOk, ago,
} from '/app.js';

const root = document.documentElement;
const MODE_KEY = 'kr-svc-view';
let mode = 'index';
try { if (localStorage.getItem(MODE_KEY) === 'gallery') mode = 'gallery'; } catch { /* private window: index */ }

// ---------- words (SPEC D10: factual; number words only up to twelve) ----------
const WORDS = ['ingen', 'én', 'to', 'tre', 'fire', 'fem', 'seks', 'syv', 'otte', 'ni', 'ti', 'elleve', 'tolv'];
const nw = (n) => (n <= 12 ? WORDS[n] : nf(n));
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const tj = (n) => (n === 1 ? 'tjeneste' : 'tjenester');
const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} og ${xs[xs.length - 1]}`);
const CHEV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

// "nextrmnl er nede", "to er nede" – the problem clauses of a sentence, coloured by state.
function problemClauses(list, capFirst = false) {
  const down = list.filter((s) => statusOf(s).state === 'down');
  const other = list.filter((s) => isProblem(s) && statusOf(s).state !== 'down');
  const who = (xs) => (xs.length <= 2 ? and(xs.map((s) => esc(s.name))) : nw(xs.length));
  const out = [];
  if (down.length) out.push(`<span class="crit">${who(down)} er nede</span>`);
  if (other.length) out.push(`<span class="warn">${who(other)} ${other.length === 1 ? 'har en fejl' : 'har fejl'}</span>`);
  // a number word that opens a sentence gets its capital; a service's own name keeps its spelling
  if (capFirst && out[0]) out[0] = out[0].replace(/^(<span class="\w+">)([a-zæøå])(?=[a-zæøå]* (er|har) )/, (m, a, b) => (WORDS.includes(out[0].slice(a.length).split(' ')[0]) ? a + b.toUpperCase() : m));
  return out;
}
function msAvg(list) {
  const v = list.map((s) => statusOf(s)).filter((x) => x.state === 'up' && x.p?.ms != null).map((x) => x.p.ms);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
}
// The category's status sentence: what the figures say, nothing more.
function catSentence(list) {
  const n = list.length;
  if (!n) return 'Ingen tjenester her.';
  const sts = list.map(statusOf);
  const measured = sts.filter((x) => x.state !== 'unknown').length;
  const up = sts.filter((x) => x.state === 'up').length;
  const probs = problemClauses(list);
  let txt = `${cap(nw(n))} ${tj(n)}.`;
  if (!measured) txt += ' Ingen af dem måles.';
  else if (!probs.length) {
    txt += up === n ? (n === 1 ? ' Den er oppe.' : n === 2 ? ' Begge er oppe.' : ' Alle er oppe.') : ` ${cap(nw(up))} er oppe, ${nw(n - up)} måles ikke.`;
  } else txt += ` ${up ? `${cap(nw(up))} er oppe, ${probs.join(', ')}` : problemClauses(list, true).join(', ')}.`;
  const avg = msAvg(list);
  if (avg != null) txt += ` Svartid i snit <b>${avg} ms</b>.`;
  return txt + sharedErrLine(list);
}
// An API error that three or more services of one category share (GitHub's rate limit on "Mine projekter") is said once,
// in the category's sentence – not on every row.
function sharedErr(svc) {
  const e = svc.adapterResult && !svc.adapterResult.ok ? svc.adapterResult.error : '';
  return !!e && S.services.filter((x) => x.group === svc.group && x.adapterResult && !x.adapterResult.ok && x.adapterResult.error === e).length >= 3;
}
function sharedErrLine(list) {
  const errs = new Map();
  for (const x of list) if (sharedErr(x)) errs.set(x.adapterResult.error, (errs.get(x.adapterResult.error) || 0) + 1);
  return [...errs].map(([e, k]) => ` <span class="warn">${esc(cap(e))}</span> (${k === list.length ? (k === 2 ? 'begge' : 'alle') : nw(k)}).`).join('');
}
function problemsSentence(list) {
  if (!list.length) return 'Ingen problemer lige nu.';
  return `${cap(nw(list.length))} ${tj(list.length)} kræver opmærksomhed: ${problemClauses(list).join(', ')}.`;
}

// ---------- the list head (X.listHead): eyebrow, title, sentence, Indeks | Galleri, + Tilføj, category tabs ----------
function modeSwitch() {
  const b = (m, label) => `<button type="button" data-sv-mode="${m}" class="${mode === m ? 'on' : ''}" aria-pressed="${mode === m}">${label}</button>`;
  return `<div class="cg-seg sv-mode" role="group" aria-label="Visning">${b('index', 'Indeks')}${b('gallery', 'Galleri')}</div>`;
}
function tabs() {
  const gs = groupsList().filter((g) => S.services.some((s) => s.group === g.id));
  const items = gs.map((g) => {
    const list = S.services.filter((s) => s.group === g.id);
    const probs = list.filter(isProblem);
    const crit = probs.some((s) => statusOf(s).state === 'down');
    const cur = S.view === g.id;
    return `<button type="button" class="chip sv-tab${cur ? ' on' : ''}" data-view="${esc(g.id)}" ${cur ? 'aria-current="page"' : ''}>${esc(g.name)}<span class="n">${list.length}</span>${probs.length ? `<span class="cg-badge ${crit ? 'crit' : ''}" aria-label="${probs.length} med problemer">${probs.length}</span>` : ''}</button>`;
  });
  const p = S.services.filter(isProblem).length;
  const cur = S.view === 'problems';
  if (p || cur) items.push(`<button type="button" class="chip sv-tab sv-tab-p${cur ? ' on' : ''}" data-view="problems" ${cur ? 'aria-current="page"' : ''}>Problemer${p ? `<span class="cg-badge crit">${p}</span>` : ''}</button>`);
  return `<nav class="sv-tabs" aria-label="Kategorier">${items.join('')}</nav>`;
}
function listHead(cg, { count, group }) {
  if (S.query) {
    return cg.pageHead({ view: 'search', title: 'Søgning', eyebrow: '<span>Tjenester</span><i>/</i><span>Søgning</span>',
      meta: `${count} resultat${count === 1 ? '' : 'er'} for <b>“${esc(S.query)}”</b>.`, actions: modeSwitch() });
  }
  if (S.view === 'problems') {
    return cg.pageHead({ view: 'problems', title: 'Problemer', meta: problemsSentence(S.services.filter(isProblem)), actions: modeSwitch() }) + tabs();
  }
  const list = S.services.filter((s) => s.group === S.view);
  return cg.pageHead({ view: S.view, title: group?.name || '', meta: catSentence(list),
    actions: modeSwitch() + (isAdminUser() ? `<button class="btn" data-action="add-service" aria-label="Tilføj tjeneste">${I.plus}<span class="sv-add-l">Tilføj</span></button>` : '') }) + tabs();
}

// ---------- what a service HAS (SPEC D15.4: nothing is drawn for data that is not there) ----------
const REQ = new Set(['overseerr', 'jellyseerr', 'ombi']);
const isReq = (svc) => REQ.has(svc.adapter);
const blank = (v) => v == null || v === '' || v === '–' || v === '-' || v === '—';
// Ombi's "API svarer": a working API is silence, a failing one is the figure (SPEC D13). `api` is the adapter's new flag;
// the label test covers a server that still runs the adapter without it.
const apiOk = (svc, m) => (m.api || (svc.adapter === 'ombi' && m.label === 'API')) && (m.state === 'good' || m.value === 'svarer');
const ONWAY = /^(Behandles|Godkendt)$/;
// one duration format across the app (the engine's since(): "2 t 53 min", "3 d 4 t") – Glances sends "2:53:32" / "3 days, 4:05:06"
function dur(v) {
  const m = /^(?:(\d+) ?(?:days?|d),? )?(\d+):(\d\d):(\d\d)(?:\.\d+)?$/.exec(String(v).trim());
  if (!m) return v;
  const [d, h, mi] = [Number(m[1] || 0), Number(m[2]), Number(m[3])];
  return d ? `${d} d ${h} t` : `${h} t ${mi} min`;
}
const isZero = (v) => /^0(?:[.,]0+)?$/.test(String(v).trim());
// figures of a service. Request apps: Afventer, På vej, Tilgængelige, I alt – digits, the same order for every app (SPEC D13);
// Ombi has no total, so I alt is the sum of its three counts. card:true = a row/tile: a zero says nothing there (D10), except
// for the request apps' four.
function figsOf(svc, withGauges, cardMode = false) {
  const req = isReq(svc);
  let out = metricsOf(svc).filter((m) => !blank(m.value) && !apiOk(svc, m) && (withGauges || m.gauge == null))
    .map((m) => (req && ONWAY.test(m.label) ? { ...m, label: 'På vej' } : m))
    .map((m) => (req && m.label === 'Afventer' ? { ...m, state: Number(m.value) > 0 ? 'warning' : undefined } : m))
    .map((m) => ({ ...m, value: dur(m.value) }));
  if (req) {
    const at = (l) => out.find((m) => m.label === l);
    if (!at('I alt') && at('Tilgængelige')) {
      const sum = ['Afventer', 'På vej', 'Tilgængelige'].reduce((a, l) => a + (Number(at(l)?.value) || 0), 0);
      out.push({ label: 'I alt', value: sum, tip: 'Afventer + På vej + Tilgængelige' });
    }
    const ORDER = ['Afventer', 'På vej', 'Tilgængelige', 'I alt'];
    out = [...ORDER.map(at).filter(Boolean), ...out.filter((m) => !ORDER.includes(m.label))];
    // a row shows three: Afventer only when someone waits (the sentence says "ingen venter"); CSS puts it first in Galleri
    if (cardMode) out = [...out.filter((m) => m.label !== 'Afventer'), ...out.filter((m) => m.label === 'Afventer')]
      .map((m) => (m.label === 'Afventer' ? { ...m, cls: 'sv-pend' } : m));
    if (cardMode && Number(at('Afventer')?.value) > 0) out = [out.at(-1), ...out.slice(0, -1)];
    return out;
  }
  // one machine's uptime once per category: Unraid and Glances on the same host both say "Oppe 6 t 37 min" – the first keeps it
  if (cardMode && out.some((m) => m.label === 'Oppe')) {
    const mach = (x) => (hostOf(x.url) || '').split('/')[0].split(':')[0];
    const first = mach(svc) && S.services.find((o) => o.group === svc.group && mach(o) === mach(svc) && o.monitor !== false
      && metricsOf(o).some((m) => m.label === 'Oppe' && !blank(m.value)));
    if (first && first !== svc) out = out.filter((m) => m.label !== 'Oppe');
  }
  // a row/tile says "Oppe" already: a Status figure that only repeats it ("online") is left out there
  return cardMode ? out.filter((m) => !isZero(m.value) && !(m.label === 'Status' && /^(online|ok|running|kører|oppe)$/i.test(String(m.value)))
    && !/^OK\b/.test(String(m.value)) && !/^ikke nødvendig$/i.test(String(m.value))) : out;   // "Genstart ikke nødvendig" is no news                          // "Visning OK: HA Smartdash" – all is well, the row says Oppe
}
function reqCounts(svc) {
  const v = (re) => { const m = metricsOf(svc).find((x) => re.test(x.label)); return m && !blank(m.value) ? Number(m.value) : null; };
  return { pending: v(/^Afventer$/), onway: v(ONWAY), avail: v(/^Tilgængelige$/), total: v(/^I alt$/) };
}
// One request per poster: Overseerr makes a request per season, so a series asked for four times is one poster with "S1–S4"
// (or "4 ønsker"). The most pressing state wins (afventer > på vej > tilgængelig > afvist).
const RANK = { pending: 0, processing: 1, partial: 1, available: 2, declined: 3 };
function mergeReqs(items) {
  const by = new Map();
  for (const it of items) {
    const r = reqItem(it);
    const k = `${it.img || it.title}|${r.kind || ''}`;
    const had = by.get(k);
    if (!had) { by.set(k, { ...it, ...r, n: 1, seasons: [...(it.seasons || [])] }); continue; }
    had.n++;
    had.seasons.push(...(it.seasons || []));
    if ((RANK[r.state] ?? 9) < (RANK[had.state] ?? 9)) had.state = r.state;
  }
  return [...by.values()].map((it) => {
    const ss = [...new Set(it.seasons)].sort((a, b) => a - b);
    const note = ss.length > 1 ? (ss.at(-1) - ss[0] === ss.length - 1 ? `S${ss[0]}–S${ss.at(-1)}` : ss.map((x) => `S${x}`).join(', ')) : ss.length ? `S${ss[0]}` : it.n > 1 ? `${it.n} ønsker` : '';
    return { ...it, note };
  });
}
const sea = (s) => String(s || '').replace(/\bSeason (\d+)/g, 'Sæson $1').replace(/\bSpecials\b/g, 'Ekstra');
// one request item: state key, film/serie, who asked – from the adapter's new fields, else from its `sub` text
const REQ_WORD = { afventer: 'pending', behandles: 'processing', godkendt: 'processing', delvist: 'partial', tilgængelig: 'available', afvist: 'declined' };
const REQ_STATE = { pending: ['Afventer', 'warn'], processing: ['På vej', 'way'], partial: ['Delvist', 'way'], available: ['Tilgængelig', 'good'], declined: ['Afvist', 'crit'] };
function reqItem(it) {
  if (it.state) return { state: it.state, kind: it.kind, by: it.by };
  const p = String(it.sub || '').split(' · ').map((x) => x.trim());
  if (REQ_WORD[p[0]]) return { state: REQ_WORD[p[0]], by: p[1] || undefined };            // Overseerr/Jellyseerr: "afventer · Navn"
  if (REQ_WORD[p[1]]) return { state: REQ_WORD[p[1]], kind: p[0] || undefined };          // Ombi: "film · godkendt"
  return { state: it.done ? 'available' : undefined };
}
const MARK = {
  good: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.6 6.3 5 8.6l4.4-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  way: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.2v6.2M3.3 5.9 6 8.6l2.7-2.7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warn: '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="3.2" fill="currentColor"/></svg>',
  crit: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.4 3.4l5.2 5.2M8.6 3.4 3.4 8.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
};
// a request app's gallery is merged per title (mergeReqs); the others as the adapter sends them
// Plex/Jellyfin "Senest tilføjet" lists each new season on its own ("The Wire · Season 3", "Season 2" …): one poster per
// series, as Hvad skal vi se does – "N sæsoner", or the one season; the first (newest) entry keeps its place and picture.
function mergeSeasons(items) {
  const by = new Map(); const out = [];
  for (const it of items) {
    const m = /^(?:Season|Sæson) (\d+)$/i.exec(String(it.sub || '').trim());
    const k = String(it.title || '').trim().toLowerCase();
    const had = k && by.get(k);
    if (had) { if (m) had.ss.add(+m[1]); else had.other = true; had.done = had.done || it.done; continue; }
    const v = { ...it, ss: new Set(m ? [+m[1]] : []), other: !m };
    if (k) by.set(k, v);
    out.push(v);
  }
  return out.map(({ ss, other, ...it }) => (ss.size > 1 ? { ...it, sub: `${ss.size} sæsoner` } : it));
}
const fixGal = (svc, g) => (!g?.items?.length || g.wide ? g : { ...g, items: isReq(svc) ? mergeReqs(g.items) : mergeSeasons(g.items) });
const galOf = (svc) => (svc.monitor === false || !svc.adapterResult?.ok ? null : fixGal(svc, svc.adapterResult.data.gallery));
const galsOf = (svc) => {
  if (svc.monitor === false || !svc.adapterResult?.ok) return [];
  const d = svc.adapterResult.data;
  return (d.galleries?.length ? d.galleries : d.gallery ? [d.gallery] : []).filter((g) => g.items?.length).map((g) => fixGal(svc, g));
};
// "a · b · c" that may wrap (home.css .dots): each part whole, no dot left hanging at a line end or opening the next line
const dots = (parts) => { const p = parts.filter(Boolean); return p.length ? `<span class="dots">${p.map((x) => `<span>${x}</span>`).join('')}</span>` : ''; };

// THE shelf (SPEC D13): real posters 2:3 (covers 1:1), title, a quiet line, the state as mark + word. Every poster strip of
// /ny/ is this one component (request apps, Plex/Jellyfin "Senest tilføjet", Sonarr/Radarr).
function posterHtml(svc, it, req) {
  const r = req ? reqItem(it) : { state: it.done ? 'available' : undefined };
  const [word, tone] = REQ_STATE[r.state] || [];
  const line = req ? [r.kind ? cap(r.kind) : '', it.note || it.year || '', r.by || ''].filter(Boolean) : sea(it.sub).split(' · ').filter(Boolean);
  const t = esc(it.title || '');
  return `<figure class="sv-pos${tone ? ` st-${tone}` : ''}"><span class="sv-pos-i">${it.img ? `<img src="${esc(imgUrlOf(svc, it.img))}" alt="${t}" loading="lazy">` : `<span class="sv-pos-ph">${t}</span>`}${tone && !req ? `<i class="sv-mk">${MARK[tone]}</i>` : ''}</span>
    <figcaption lang="da"><span class="sv-pos-t"><b>${t}</b>${line.length ? `<small>${dots(line.map((x) => esc(String(x))))}</small>` : ''}</span>${req && word ? `<span class="sv-stw">${MARK[tone]}${word}</span>` : ''}</figcaption></figure>`;
}
const imgUrlOf = (svc, ref) => `/api/img/${encodeURIComponent(svc.id)}?r=${encodeURIComponent(ref)}`;
function shelfHtml(svc, g, items = g.items) {
  return `<div class="sv-shelf${g.square ? ' square' : ''}">${items.map((it) => posterHtml(svc, it, isReq(svc))).join('')}</div>`;
}
// the compact strip of an index row: as many posters as fit on one line (≥ 44 px), each with its state mark
function stripHtml(svc, g) {
  const req = isReq(svc);
  const items = g.items.filter((it) => it.img).slice(0, 10);
  if (!items.length) return '';
  return `<div class="sv-strip${g.square ? ' square' : ''}" data-tip="${esc(g.title)}">${items.map((it) => {
    const tone = (REQ_STATE[req ? reqItem(it).state : it.done ? 'available' : ''] || [])[1];
    const sub = req ? [REQ_STATE[reqItem(it).state]?.[0], it.note].filter(Boolean).join(' · ') : sea(it.sub);
    return `<span class="sv-strip-i" data-tip="${esc(it.title)}${sub ? ` · ${esc(sub)}` : ''}"><img src="${esc(imgUrlOf(svc, it.img))}" alt="${esc(it.title)}" loading="lazy">${tone ? `<i class="sv-mk st-${tone}">${MARK[tone]}</i>` : ''}</span>`;
  }).join('')}</div>`;
}

// camera thumbnails of a gallery (go2rtc): up to six, so a black one can drop out and the 2 × 2 of the gallery card stays full
function camsHtml(svc, items) {
  const bust = `&t=${Math.floor(Date.now() / 30000)}`;
  return `<div class="card-cams">${items.slice(0, 6).map((it) => `<img src="${esc(imgUrlOf(svc, it.img))}${bust}" alt="${esc(it.title)}" data-tip="${esc(it.title)}" loading="lazy">`).join('')}</div>`;
}

// ---------- one service (X.card) ----------
function fig(m) {
  if (m.gap) return '<div class="sv-fig sv-gap" aria-hidden="true"></div>';
  // words and versions ('v0.9.0-beta.2', 'man. 9. nov.') are not tabular: tabular figures space the hyphen out
  const sv = String(m.value);
  const isDur = /^\d+\s*(d|t|min|m|s)(\s+\d+\s*(d|t|min|m|s))*$/.test(sv);
  const txt = /[a-zæøå-]/i.test(sv) && !isDur ? ` sv-txt${sv.length >= 11 ? ' sv-long' : ''}` : '';
  const quiet = /^ingen /i.test(String(m.value)) ? ' sv-quiet' : '';
  const sev = m.state === 'critical' || m.state === 'warning' ? `<i class="sv-sev ${m.state}" aria-label="${m.state === 'critical' ? 'kritisk' : 'advarsel'}"></i>` : '';
  return `<div class="sv-fig${sev ? ` ${m.state}` : ''}${m.cls ? ` ${m.cls}` : ''}${txt}${quiet}" ${m.tip ? `data-tip="${esc(m.tip)}"` : ''}><span class="k">${esc(m.label)}</span><b class="v">${sev}${esc(String(m.value))}${m.unit ? `<small>${esc(m.unit)}</small>` : ''}</b></div>`;
}
// Mine projekter (GitHub): every row has the same kinds of figures, so each kind keeps its own column down the list
// (Installeret | Seneste | Udgivet/Stabil | CI | Issues) – a missing one leaves its cell empty instead of shifting the rest
const SLOTS = [/^Installeret/, /^Seneste/, /^(Udgivet|Stabil)$/, /^CI$/, /^Issues$/];
const slotOf = (m) => SLOTS.findIndex((re) => re.test(m.label));
function slotFigs(svc, figs) {
  if (svc.adapter !== 'github' || figs.some((m) => slotOf(m) < 0)) return null;
  // the column count is the widest row of the category, so all rows share one grid
  let n = 1;
  for (const o of S.services || []) {
    if (o.adapter !== 'github' || o.group !== svc.group) continue;
    for (const m of figsOf(o, true, true)) n = Math.max(n, slotOf(m) + 1);
  }
  const out = Array.from({ length: n }, () => ({ gap: true }));
  for (const m of figs) out[slotOf(m)] = m;
  return { n, figs: out };
}
function card(svc) {
  const s = statusOf(svc);
  const meters = metersOf(svc);
  const req = isReq(svc);
  const r = svc.adapterResult;
  const c = linkOf(svc).container;
  const stopped = !!(c && ent(c) && svc.monitor !== false && st(c) !== 'on');
  const hist = historyOf(svc);
  const msTxt = s.state === 'up' && /^\d+\s?ms$/.test(s.label) ? s.label : '';
  // a figure that is also a bar is shown once – as the bar (Vægskærm: CPU, Temp)
  const figs = figsOf(svc, !meters.length, true).filter((m) => !meters.some((x) => x.label === m.label));
  // the printer's camera only while it prints: idle or "Færdig" it is a black picture of a dark chamber (SPEC D15.4)
  const cam = svc.special === 'bambu' && !bambuPrinting(svc) ? '' : camBlock(svc, []);
  const now = nowRow(svc).replace(/ · 0?0:00:00 tilbage/g, '');      // Sonarr's placeholder ETA says nothing
  const g = galOf(svc);
  const items = g?.items?.filter((it) => it.img) || [];
  // pictures: a camera, the camera thumbnails of a gallery, or the shelf (the strip in the index – CSS shows one of the two)
  let pic = cam;
  if (!pic && items.length && !now) pic = g.wide ? camsHtml(svc, items) : `${stripHtml(svc, g)}<div class="sv-shelf-w">${shelfHtml(svc, g)}</div>`;
  const quick = stopped && canControl() && haOk()
    ? `<button type="button" class="btn sm sv-quick" data-switch="${esc(c)}" data-to="turn_on" data-name="${esc(svc.name)}">Start container</button>` : '';
  const more = [];
  if (s.state === 'down' && s.detail) more.push(`<span class="sv-why">${STATUS_ICON.down}${esc(s.detail)}</span>`);
  if (stopped) more.push(`<span class="sv-why">${STATUS_ICON.down}Docker stoppet</span>`);
  // an adapter's open warnings that count as problems (FleetDeck): the first three, critical first
  if (r?.ok && r.data?.problem) for (const a of (r.data.alerts || []).slice(0, 3)) more.push(`<span class="sv-why">${STATUS_ICON[a.level === 'critical' ? 'down' : 'warn']}${esc(a.text)}</span>`);
  // …and its plain warnings, told quietly (no problem, no red): the first two and how many more
  const wn = r?.ok && Array.isArray(r.data?.warnings) ? r.data.warnings : [];
  // each its own line where the row is narrow (a phone), like the reasons of a service that is down – not one sentence that wraps
  wn.slice(0, 2).forEach((a, i) => more.push(`<span class="sv-note">${STATUS_ICON.warn}${esc(a.text)}${i === 1 && wn.length > 2 ? ` · +${wn.length - 2}` : ''}</span>`));
  if (r && !r.ok && s.state !== 'down' && !sharedErr(svc)) more.push(`<span class="sv-err">${STATUS_ICON.warn}API: ${esc(r.error)}</span>`);
  if (svc.special === 'bambu' && haOk() && bambuPrinting(svc)) {
    const p = num(bp(svc, 'print_progress'));
    more.push(`<span class="sv-prog"><span>Printer ${nf(p)} % · ${hours(num(bp(svc, 'remaining_time')))} tilbage</span><span class="meter"><i style="width:${nf(p)}%"></i></span></span>`);
  }
  // idle printer: the last print's model (image.<prefix>_cover_image) and its name – the picture of a favourite card on Overblik
  // (user 2026-11-11: "info om og billedet"); the Tjenester index and gallery leave it out (services.css)
  const coverId = svc.special === 'bambu' && svc.haPrefix && haOk() && !bambuPrinting(svc) ? `image.${svc.haPrefix}_cover_image` : '';
  const task = coverId ? String(st(`sensor.${svc.haPrefix}_task_name`) || '').replace(/_/g, ' ').trim() : '';
  const cover = coverId && ent(coverId)
    ? `<div class="sv-pic is-cover"><figure class="sv-cover"><span class="sv-cover-i"><img src="/api/ha/image?entity=${encodeURIComponent(coverId)}&v=${encodeURIComponent(st(coverId))}" alt="" loading="lazy"></span>${task && !/^(unknown|unavailable)$/.test(task) ? `<figcaption><small>Sidste print</small><b>${esc(task)}</b></figcaption>` : ''}</figure></div>` : '';
  const slots = figs.length ? slotFigs(svc, figs) : null;
  const facts = [
    // data-n = the figures it really shows (a slot row's empty cells not counted): the gallery pairs four as 2 × 2 by it
    slots ? `<div class="sv-figs sv-slots" data-n="${slots.figs.filter((m) => !m.gap).length}" style="--slots:${Math.min(slots.n, 3)}">${slots.figs.map(fig).join('')}</div>`
      : figs.length ? `<div class="sv-figs" data-n="${Math.min(figs.length, 6)}">${figs.slice(0, 6).map(fig).join('')}</div>` : '',
    meters.length && !quick ? `<div class="sv-meters">${meters.map((m) => meterRow(m.label, m.value, m.max, m.unit)).join('')}</div>` : '',
    quick,
    pic ? `<div class="sv-pic${cam ? ' is-cam' : g?.wide ? ' is-cams' : ''}">${pic}</div>` : '',
    cover,
  ].filter(Boolean).join('');
  // the status word, unless a figure already says it (GitHub: the version is both); the host without its path (the detail has the URL)
  // one status vocabulary: a service that answers is "Oppe" (not OK / Online / Live / a version); a shared error says it once in the head
  const word = s.state === 'up' ? 'Oppe' : figs.some((m) => String(m.value) === s.label) || (sharedErr(svc) && s.label === 'Ingen data') ? '' : s.label;
  const tip = s.detail || (msTxt ? `Oppe · svarer på ${msTxt}` : s.label);
  const host = (hostOf(svc.url) || '').split('/')[0];
  const sub = `<span class="status ${s.state}" ${tip ? `data-tip="${esc(tip)}"` : ''}>${STATUS_ICON[s.state]}${word ? `<span class="w">${esc(word)}</span>` : `<span class="sr">${esc(s.label)}</span>`}</span>${host ? `<span class="host">${esc(host)}</span>` : ''}${hasLogin(svc) ? '<span class="sv-al" data-tip="Åbn logger automatisk ind via Kontrolrum">Auto-login</span>' : ''}`;
  const rt = `${hist.length > 1 ? sparkSvg(svc) : ''}${msTxt ? `<span class="ms" data-tip="Svartid ved seneste måling">${esc(msTxt)}</span>` : ''}`;
  const cls = ['card', 'sv', s.state === 'down' ? 'is-down' : '', svc.url ? '' : 'no-link', S.openId === svc.id ? 'is-selected' : '',
    isProblem(svc) ? 'sv-prob' : '', facts ? '' : 'sv-bare', s.state === 'unknown' ? 'sv-off' : '', pic && !cam && !g?.wide ? 'sv-posters' : '', req ? 'sv-req' : ''].filter(Boolean).join(' ');
  return `<article class="${cls}" tabindex="0" data-id="${esc(svc.id)}">
    <button type="button" class="sv-hit" data-info="${esc(svc.id)}" tabindex="-1" aria-label="Detaljer om ${esc(svc.name)}"></button>
    <div class="sv-id">${iconHtml(svc)}<div class="sv-name"><h3>${esc(svc.name)}</h3><div class="sv-sub">${sub}</div></div></div>
    ${facts ? `<div class="sv-facts">${facts}</div>` : ''}
    ${now || more.length ? `<div class="sv-more">${now}${more.join('')}</div>` : ''}
    <div class="card-foot">${rt ? `<span class="sv-rt">${rt}</span>` : ''}<button type="button" class="fav-btn ${isFav(svc.id) ? 'on' : ''}" data-fav="${esc(svc.id)}" aria-pressed="${isFav(svc.id)}" aria-label="${isFav(svc.id) ? 'Fjern fra favoritter' : 'Tilføj til favoritter'}">${I.star}</button><button type="button" class="info-btn" data-info="${esc(svc.id)}" aria-label="Detaljer om ${esc(svc.name)}">${I.info}</button></div>
  </article>`;
}

// A camera thumbnail that is black (a camera without a picture) is left out (SPEC D15.4). Measured once per camera on a
// 12×7 canvas (same-origin image): dark and flat = no picture. Remembered by its name; the 30 s refresh keeps the verdict.
const black = new Map();
function darkFrame(im, loose = false) {
  const c = document.createElement('canvas'); c.width = 12; c.height = 7;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 12, 7);
  const d = x.getImageData(0, 0, 12, 7).data; const v = [];
  for (let i = 0; i < d.length; i += 4) v.push((d[i] + d[i + 1] + d[i + 2]) / 3);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
  return (mean < 48 && sd < 5) || (loose && mean < 22);                  // dark AND flat: no picture (a night view has contrast)
}
// A service's own camera (.card-cam, hydrated by the engine, its src renewed every 30 s): tested on every load; when all of its
// frames are (nearly) black the picture is left out and the card collapses to its figures.
function camPass() {
  for (const im of document.querySelectorAll('#listView .card-cam img[data-cam]')) {
    const k = `cam:${im.dataset.cam}`;
    if (!im.dataset.svChk) {
      im.dataset.svChk = '1';
      const test = () => { try { black.set(k, darkFrame(im, true)); } catch { black.set(k, false); } markCams(); };
      im.addEventListener('load', test);
      im.addEventListener('error', () => { black.set(k, true); markCams(); });
      if (im.complete && im.naturalWidth) test();
    }
  }
  markCams();
}
function markCams() {
  for (const box of document.querySelectorAll('#listView .card-cam[data-cams]')) {
    const imgs = [...box.querySelectorAll('img[data-cam]')];
    const none = imgs.length > 0 && imgs.every((im) => black.get(`cam:${im.dataset.cam}`) === true);
    box.closest('.sv-pic')?.classList.toggle('sv-nopic', none);
  }
}
function blackPass() {
  for (const im of document.querySelectorAll('#listView .card-cams img')) {
    const k = im.alt || im.getAttribute('data-tip') || '';
    if (black.has(k)) { im.classList.toggle('sv-black', black.get(k)); continue; }
    if (im.dataset.svChk) continue;
    im.dataset.svChk = '1';
    const test = () => {
      try {
        const isBlack = darkFrame(im);
        black.set(k, isBlack);
        im.classList.toggle('sv-black', isBlack);
      } catch { black.set(k, false); }
    };
    if (im.complete && im.naturalWidth) test(); else im.addEventListener('load', test, { once: true });
  }
}

// Galleri: a masonry of the cards. The engine patches cards in place (patchCards finds them as descendants and swaps
// outerHTML in place), so the columns are built here, in the same frame: as many columns as --card-min allows, each card
// (problems first, then the engine's order) into the column that is shortest so far – the columns end close together.
// Nothing is stored on the cards; the column wrappers are rebuilt whenever the engine rewrites the list.
function colsFor(box, compact = false) {
  const cs = getComputedStyle(box);
  const min = cs.getPropertyValue('--card-min').trim();
  if (!min || min.endsWith('%')) return 1;
  // a category of small cards only (a name, a line, the response curve – Seedhost) packs them three across instead of
  // stretching one card of a two-column pair to the height of the other two (D15.4: no plate that is mostly air)
  if (compact) return Math.max(1, Math.floor((box.clientWidth + (parseFloat(cs.columnGap) || 14)) / (340 + (parseFloat(cs.columnGap) || 14))));
  const gap = parseFloat(cs.columnGap) || 14;
  return Math.max(1, Math.floor((box.clientWidth + gap) / (parseFloat(min) + gap)));
}
function galleryPass() {
  const on = mode === 'gallery' && !root.classList.contains('sv-docked');
  for (const box of document.querySelectorAll('#groups .cards')) {
    const order = String(box._key || '').split(',').filter(Boolean);
    const byId = new Map([...box.querySelectorAll('.card[data-id]')].map((c) => [c.dataset.id, c]));
    const cards = order.map((id) => byId.get(id)).filter(Boolean);
    const cols = [...box.querySelectorAll(':scope > .sv-gcol')];
    // a card on the full width of a wide section – a service alone in it (Problemer: nextrmnl, Home Assistant · Mols), or small
    // cards stacked (below) – is the compact row: name, why, action and its curve on one line, instead of a full-width card that
    // is mostly air (D15.4). One with pictures or bars stays a card. Set once the column count is known (setLone).
    const plain = (c) => !c.querySelector('.sv-pic:not(.is-cover),.sv-meters,.card-cams,.card-cam');
    const setLone = (one) => { const l = on && one && colsFor(box) > 1 && cards.every(plain); for (const c of cards) if (c.classList.contains('sv-lone') !== l) c.classList.toggle('sv-lone', l); };
    if (!on) setLone(false);
    if (!on) {
      if (cols.length) { box.append(...cards); cols.forEach((c) => c.remove()); }
      continue;
    }
    for (const c of cols) c.classList.remove('sv-fill');
    const compact = cards.length > 2 && cards.every((c) => !c.querySelector(':scope > .sv-facts'));   // no figures, no pictures
    let n = Math.max(1, Math.min(colsFor(box, compact), cards.length));
    // small cards that do not fit one per column stack full width instead of one stretched beside two (the Kiosk's Seedhost)
    if (compact && n < cards.length && cards.length <= 4) n = 1;        // 1 card = the full width, 2 = two halves (D15: no empty column)
    // a pair far from even (Home Assistant's figures and bars beside ESPHome's two figures – a search, a printing printer) is
    // stacked: a hole beside the short card or a stretched, mostly empty one are both wrong (D15.4/5). Measured side by side
    // once per pair and width and remembered, so a render neither flips it back nor moves the cards (a shelf keeps its scroll).
    // (what each card holds is part of the key: a printer that starts printing gets its camera and is measured again)
    const sig = (c) => `${c.querySelector(':scope > .sv-facts')?.childElementCount || 0}${c.querySelector(':scope > .sv-more') ? 'm' : ''}`;
    const pairKey = n === 2 && cards.length === 2 ? `${order.join(',')}|${cards.map(sig).join('.')}|${box.clientWidth}` : '';
    if (pairKey && box._svPair?.key === pairKey && box._svPair.one) n = 1;
    setLone(n === 1);
    if (cols.length !== n) {
      cols.forEach((c) => c.remove());
      cols.length = 0;
      for (let i = 0; i < n; i++) { const c = document.createElement('div'); c.className = 'sv-gcol'; cols.push(c); }
      cards.forEach((c, i) => cols[i % n].append(c));
      box.append(...cols);
    }
    const list = [...cards.filter((c) => c.classList.contains('sv-prob')), ...cards.filter((c) => !c.classList.contains('sv-prob'))];
    cols.forEach((c) => c.classList.remove('sv-fill'));
    const hs = list.map((c) => c.offsetHeight);
    // how much shorter a column may be and still let its cards take the rest (more would be a hole inside a card)
    const slack = (h) => Math.max(60, Math.min(160, 0.3 * h));
    if (pairKey && box._svPair?.key !== pairKey) {
      const lo = Math.min(...hs);                                         // stacked when the short one could not be filled
      box._svPair = { key: pairKey, one: Math.max(...hs) - lo > slack(lo) };
      if (box._svPair.one) {
        cols.forEach((c) => c.remove());
        const c1 = document.createElement('div'); c1.className = 'sv-gcol';
        c1.append(...list); box.append(c1);
        continue;
      }
    }
    const want = balance(hs, n);
    // the columns end together: a column at most 160 px short lets its last card take the rest (more would be a hole in a card)
    const sums = cols.map((col, k) => hs.reduce((a, h, i) => a + (want[i] === k ? h : 0), 0));
    const top = Math.max(...sums);
    // the short column's cards share the difference (CSS), so no single card turns into a mostly empty plate (D15.4)
    cols.forEach((col, k) => col.classList.toggle('sv-fill', n > 1 && top - sums[k] <= slack(sums[k])));
    if (list.some((c, i) => c.parentElement !== cols[want[i]])
      || cols.some((col, k) => { const kids = [...col.children]; const w = list.filter((c, i) => want[i] === k); return kids.length !== w.length || kids.some((c, i) => c !== w[i]); })) {
      list.forEach((c, i) => cols[want[i]].append(c));
    }
  }
}
// Which column each card goes to: the tallest first into the shortest column, then swaps between the tallest and the
// shortest column while they bring the ends closer. Inside a column the cards keep the list's order (problems first).
function balance(hs, n) {
  const want = hs.map(() => 0);
  if (n < 2) return want;
  const sum = new Array(n).fill(0);
  [...hs.keys()].sort((a, b) => hs[b] - hs[a] || a - b).forEach((i) => { let k = 0; for (let j = 1; j < n; j++) if (sum[j] < sum[k]) k = j; want[i] = k; sum[k] += hs[i]; });
  for (let round = 0; round < 40; round++) {
    let hi = 0; let lo = 0;
    for (let j = 1; j < n; j++) { if (sum[j] > sum[hi]) hi = j; if (sum[j] < sum[lo]) lo = j; }
    const spread = sum[hi] - sum[lo];
    let best = null;
    hs.forEach((h, i) => {
      if (want[i] !== hi) return;
      const m = Math.abs(spread - 2 * h);                                   // move i from hi to lo
      if (m < spread - 1 && (!best || m < best.m)) best = { m, i, j: -1 };
      hs.forEach((h2, j) => { if (want[j] !== lo || h2 >= h) return; const d = h - h2; const m2 = Math.abs(spread - 2 * d); if (m2 < spread - 1 && (!best || m2 < best.m)) best = { m: m2, i, j }; });
    });
    if (!best) break;
    want[best.i] = lo; sum[hi] -= hs[best.i]; sum[lo] += hs[best.i];
    if (best.j >= 0) { want[best.j] = hi; sum[lo] -= hs[best.j]; sum[hi] += hs[best.j]; }
  }
  return want;
}
// A poster title that two lines cannot hold ends in a clean ellipsis: no Danish hyphen right before it ("hemmelighe-…"); a
// title that fits keeps its hyphenation ("Mordkommis-/sionen"). Marked once per node (a patched card starts again).
function titlePass() {
  for (const b of document.querySelectorAll(':is(#listView,#drawer,#favorites) .sv-pos figcaption b:not(.sv-cut)')) {
    if (b.scrollHeight > b.clientHeight + 1) b.classList.add('sv-cut');
  }
}
// a shelf that scrolls fades at the side where more is hidden
function shelfFade(el) {
  el.classList.toggle('sv-fade-r', el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  el.classList.toggle('sv-fade-l', el.scrollLeft > 2);
}

// Per list: a column no row uses is not drawn (has-facts / has-rt on .cards), the group meta reads right for one.
function listPass() {
  for (const box of document.querySelectorAll('#groups .cards')) {
    const cards = [...box.children];
    box.classList.toggle('sv-has-facts', cards.some((c) => c.querySelector(':scope > .sv-facts')));
    box.classList.toggle('sv-has-rt', cards.some((c) => c.querySelector(':scope > .card-foot > .sv-rt')));
    // rows with posters: the figures take the width of the widest row's figures (not a fixed 300 px), so every strip of the
    // list starts in one column AND gets the rest of the row – on the Kiosk the fixed width left room for one poster
    const pf = [...box.querySelectorAll(':scope > .card.sv-posters > .sv-facts > .sv-figs')];
    if (pf.length) {
      const gap = parseFloat(getComputedStyle(pf[0]).columnGap) || 20;
      const w = Math.max(...pf.map((f) => {
        const shown = [...f.children].filter((c) => c.getClientRects().length);
        return shown.reduce((a, c) => a + c.scrollWidth, 0) + gap * Math.max(0, shown.length - 1);
      }));
      const v = `${Math.ceil(w)}px`;
      if (w > 0 && box.style.getPropertyValue('--sv-figw') !== v) box.style.setProperty('--sv-figw', v);
    }
    // three or more rows with only a name (no figures, no curve – Mine projekter while GitHub's limit is hit) pack into a
    // compact list of short cells (CSS), instead of wide rows whose right half is empty (D15.4)
    const bare = cards.filter((c) => c.classList.contains('sv-bare') && !c.querySelector(':scope > .card-foot > .sv-rt')).length;
    box.classList.toggle('sv-bare-grid', bare >= 3);
    if (bare >= 3) {
      // as many columns as fit (≥ 280 px a cell), but the count that leaves the fewest empty cells in the last row (10 → 2 × 5)
      const max = Math.max(2, Math.min(4, Math.floor(box.clientWidth / 280)));
      let n = max; let best = Infinity;
      for (let k = max; k >= 2; k--) { const empty = (k - (bare % k)) % k; if (empty < best) { best = empty; n = k; } }
      if (box.style.getPropertyValue('--bare-cols') !== String(n)) box.style.setProperty('--bare-cols', String(n));
    }
  }
  for (const sec of document.querySelectorAll('#groups > section.group')) {
    const meta = sec.querySelector('.group-head .meta');
    if (!meta) continue;
    const ids = [...sec.querySelectorAll('.cards .card[data-id]')].map((c) => c.dataset.id);   // Galleri: inside .sv-gcol
    const list = S.services.filter((x) => ids.includes(x.id));
    const up = list.filter((x) => statusOf(x).state === 'up').length;
    const t = `${list.length} ${tj(list.length)}${up === list.length ? '' : ` · ${nw(up)} oppe`}`;
    if (meta.textContent !== t) meta.textContent = t;
  }
}

// The category capsules scroll sideways where they do not fit (phone, Kiosk): a new page brings its own capsule into view
// (the last ones – Mine projekter, Problemer – sat outside the screen); a re-render of the same page keeps where it was.
let tabsEl = null; let tabsView = null; let tabsLeft = 0;
function tabsPass() {
  const nav = document.querySelector('#listView .sv-tabs');
  if (!nav || !nav.clientWidth) { tabsEl = null; return; }             // hidden: placed again when it shows
  if (nav === tabsEl) return;
  const same = tabsView === S.view;
  tabsEl = nav; tabsView = S.view;
  if (nav.scrollWidth > nav.clientWidth + 1) {
    const on = nav.querySelector('.sv-tab.on');
    if (same) nav.scrollLeft = tabsLeft;
    else if (on) {
      const a = on.getBoundingClientRect(); const b = nav.getBoundingClientRect();
      nav.scrollLeft = Math.max(0, nav.scrollLeft + a.left - b.left - (b.width - a.width) / 2);
    }
  }
  tabsLeft = nav.scrollLeft;
  nav.addEventListener('scroll', () => { tabsLeft = nav.scrollLeft; }, { passive: true });
}
// The detail's name row stays pinned while the sheet scrolls (services.css); once content runs under it, it gets its hairline.
function headStuck(panel = document.querySelector('#drawer .drawer-panel')) {
  const row = panel?.querySelector('.d-head-row');
  if (!row) return;
  document.getElementById('drawer')?.classList.toggle('d-stuck', panel.scrollTop > row.offsetHeight);
}

// ---------- the detail (opslag) ----------
function detailSay(svc) {
  const s = statusOf(svc);
  const hist = historyOf(svc);
  const n = hist.length;
  const pct = n ? Math.round((hist.filter((x) => x.s === 'up').length / n) * 1000) / 10 : null;
  const of = n ? ` ${nf(pct, 1)} % af de sidste ${n} målinger.` : '';
  const c = linkOf(svc).container;
  const docker = c && ent(c) && st(c) !== 'on' ? ' <span class="crit">Docker-containeren er stoppet.</span>' : '';
  // request apps: the figures Afventer · På vej · Tilgængelige · I alt say it (D13) – no sentence repeats them (D14)
  if (s.state === 'up') return `<span class="good">Oppe</span>${s.p?.ms != null ? ` og svarer på <b>${s.p.ms} ms</b>` : ''}.${of}${docker}`;
  if (s.state === 'down') {
    const last = [...hist].reverse().find((x) => x.s === 'up');
    return `<span class="crit">Nede${s.detail ? ` – ${esc(s.detail)}` : ''}.</span>${last ? ` Sidst oppe ${esc(ago(last.t))}.` : ''}${docker}`;
  }
  if (s.state === 'warn') return `<span class="warn">${esc(s.label)}${s.detail ? ` – ${esc(s.detail)}` : ''}.</span>${of}`;
  const txt = { Link: 'Måles ikke – et link.', 'Måler…': 'Måles fra browseren …', 'Ikke overvåget': 'Overvåges ikke.', Deaktiveret: 'Deaktiveret.', 'Ingen data': `Ingen data${s.detail ? ` – ${esc(s.detail)}` : ''}.` }[s.label];
  return (txt || `${esc(s.label)}.`) + docker;
}
const ROWS = /class="(toggle-row|list-item|meter-row|upd-row|k)"/g;
// a shelf of up to three posters fits a column; a longer one spans both
const shelfCls = (n) => (n > 3 ? ' d-wide d-shelf' : ' d-shelf');
const sec = (title, body, cls = '') => `<div class="d-section${cls}"><h4>${title}</h4>${body}</div>`;
// The request app's shelves (SPEC D13), each the full width of the sheet: grouped "Venter på godkendelse" · "På vej" ·
// "Senest tilgængelige" when every group fills a shelf's row (5+); otherwise ONE shelf "Seneste ønsker" in that order, where
// the state word under each poster tells the groups apart – no wide plate holding one poster.
// The adapter lists the latest ten requests; when the app counts more on their way, a footnote says how many are shown.
function reqShelves(svc) {
  const out = [];
  const c = reqCounts(svc);
  for (const g of galsOf(svc)) {
    const by = { pending: [], way: [], avail: [], other: [] };
    for (const it of g.items) {
      const st2 = reqItem(it).state;
      (st2 === 'pending' ? by.pending : st2 === 'processing' || st2 === 'partial' ? by.way : st2 === 'available' ? by.avail : by.other).push(it);
    }
    const wayReqs = by.way.reduce((a, it) => a + (it.n || 1), 0);
    const note = c.onway > wayReqs ? `<p class="sv-note">${wayReqs ? `Viser ${nf(wayReqs)} af de ${nf(c.onway)} ønsker, der er på vej` : `${nf(c.onway)} ønsker er på vej`} – listen rummer kun de ti seneste.</p>` : '';
    const groups = [['Venter på godkendelse', by.pending], ['På vej', by.way], ['Senest tilgængelige', by.avail], ['Afviste', by.other]].filter(([, xs]) => xs.length);
    if (groups.length > 1 && groups.every(([, xs]) => xs.length >= 5)) {
      groups.forEach(([t, xs]) => out.push(sec(t, shelfHtml(svc, g, xs) + (t === 'På vej' ? note : ''), ' d-wide d-shelf')));
    } else {
      out.push(sec(esc(g.title || 'Seneste ønsker'), shelfHtml(svc, g, [...by.pending, ...by.way, ...by.avail, ...by.other]) + note, ' d-wide d-shelf'));
    }
  }
  return out;
}
// facts the Nøgletal figures (or the head sentence) already say are not repeated in the other groups (D14: every fact once)
const DUP_KV = { 'Oppe i': 'Oppe', 'CPU-effekt': 'Effekt', Notifikationer: 'Notifikationer', Oppetid: 'Oppe', Version: 'Version' };
function dropDupKv(p, figs, svc) {
  const has = new Set(figs.map((m) => m.label));
  let q = p.replace(/<span class="k">([^<]+)<\/span><span class="v">[^<]*<\/span>\s*/g, (m, k) => (DUP_KV[k] && has.has(DUP_KV[k]) ? '' : m));
  // Unraid's Server plate: "Docker: CPU 393 % · RAM 86 GiB" sums per-core % and counts GiB, while Containere counts share of the
  // machine and GB – one fact, two figures. Nøgletal says "Docker 20/27"; the resource figures live on Containere (D14).
  q = q.replace(/<span class="k">Docker<\/span><span class="v">CPU [^<]*<\/span>\s*/g, '');
  // the response time is in the head sentence
  if (statusOf(svc).p?.ms != null) q = q.replace(/<span class="k">Svartid<\/span><span class="v">[^<]*<\/span>\s*/g, '');
  return q.replace(/<div class="kv"[^>]*>\s*<\/div>/g, '');
}
function drawerLive(parts, svc) {
  if (!parts.length) return;
  let head = parts[0]
    .replace('<div class="d-actions">', `<p class="d-say">${detailSay(svc)}</p><div class="d-actions">`)
    .replace('class="btn fav-toggle"', `class="btn fav-toggle${isFav(svc.id) ? ' is-fav' : ''}" aria-pressed="${isFav(svc.id)}"`)
    .replace(/>[★☆] Favorit</, `>${I.star}Favorit<`)
    .replace('>● Overvåges<', '><i class="d-dot on"></i>Overvåges<')
    .replace('>○ Overvåges ikke<', '><i class="d-dot"></i>Overvåges ikke<');
  const s = statusOf(svc);
  // a link is not measured: no "Overvåges" switch under "Måles ikke – et link."
  if (s.label === 'Link' && svc.monitor !== false) head = head.replace(/<button class="btn" data-action="toggle-monitor"[^>]*>[\s\S]*?<\/button>/, '');
  head = head.replace('<div class="d-head">', `<div class="d-head st-${s.state}${svc.url ? '' : ' no-link'}">`)
    .replace('<div class="host">', `<div class="host"${svc.url ? ` data-tip="${esc(svc.url)}"` : ''}>`);    // one line in the pinned row (CSS)
  const gals = galsOf(svc);
  const figs = figsOf(svc, true);
  let secs = parts.slice(1).join('')
    .replace(/<div class="s">(?:switch|light|input_boolean|button)\.[a-z0-9_]+<\/div>/g, '')
    .replace(/class="btn (danger)?\s*" data-switch=/g, (m, d) => `class="btn sm${d ? ' d-stop' : ''}" data-switch=`)
    .replace(/ · 0?0:00:00 tilbage/g, '')
    .replace(/<h4>Containere \(\d+\/\d+ kører\)<\/h4>/, '<h4>Containere</h4>')       // the Docker figure says it
    .replace(/<span class="k">[^<]*<\/span><span class="v">\s*(?:–|-|—)?\s*<\/span>\s*/g, '')   // no row without a value ("Måles af –")
    .split(/(?=<div class="d-section)/).map((p) => p.trim()).filter(Boolean);
  // the API plate repeats the error the head sentence already says ("Ingen data – GitHub-grænse nået …"): said once, in the head
  const say = detailSay(svc);
  const apiErr = svc.adapterResult && !svc.adapterResult.ok ? esc(svc.adapterResult.error || '') : '';
  if (apiErr && say.includes(apiErr)) secs = secs.filter((p) => !p.startsWith('<div class="d-section"><h4>API</h4>'));
  // Status: the head sentence already says the state and the uptime
  secs = secs.map((p) => (p.startsWith('<div class="d-section"><h4>Status</h4>')
    ? p.replace(/<span class="k">Status<\/span><span class="v">[^<]*<\/span>/, '').replace(/<span class="k">Oppetid<\/span><span class="v">[^<]*<\/span>/, '') : p));
  // Nøgletal: only figures that have a value (no "–", no "API svarer"); the other groups drop what it says
  secs = secs.map((p) => (p.startsWith('<div class="d-section"><h4>Nøgletal</h4>')
    ? (figs.length ? sec('Nøgletal', `<div class="d-figs">${figs.map(fig).join('')}</div>`) : '') : dropDupKv(p, figs, svc))).filter(Boolean)
    .filter((p) => !/^<div class="d-section[^"]*"><h4>[^<]*<\/h4>\s*<\/div>$/.test(p));
  // poster galleries → THE shelf (camera galleries keep the engine's live markup); request apps: grouped shelves
  const posterGals = gals.filter((g) => !g.wide);
  if (posterGals.length) {
    let i = 0;
    const repl = isReq(svc) ? reqShelves(svc) : null;
    secs = secs.flatMap((p) => {
      if (!p.includes('class="gallery ') || p.includes('class="gallery wide')) return [p];
      const g = posterGals[i++];
      if (!g) return [p];
      if (repl) return i === 1 ? repl : [];
      return [sec(esc(g.title), shelfHtml(svc, g), shelfCls(g.items.length))];
    });
  }
  // each section = a small grey caps header above a grouped list (.d-grp)
  secs = secs.map((p) => {
    const wide = (p.match(ROWS) || []).length > 12 || p.includes('class="gallery');
    let q = p.replace(/^<div class="d-section([^"]*)"><h4>([\s\S]*?)<\/h4>/, (m, c2, t) => `<div class="d-section${c2}${wide && !c2.includes('d-wide') ? ' d-wide' : ''}"><h4>${t}</h4><div class="d-grp">`);
    if (q !== p) q = q.replace(/<\/div>\s*$/, '</div></div>');
    else q = q.replace(/^<div class="d-section([^"]*)">/, '<div class="d-section$1"><div class="d-grp">').replace(/<\/div>\s*$/, '</div></div>');
    return q;
  });
  // data first (D10): the technical Status plate (HTTP, Måles af, Sidst tjekket, Kilde + the response chart) leaves the columns
  // and closes the sheet as one quiet, compact group under everything the service IS
  const isStatus = (p) => /^<div class="d-section[^"]*"><h4>Status<\/h4>/.test(p);
  const tech = secs.filter(isStatus).map((p) => p.replace(/^<div class="d-section([^"]*)"><h4>Status<\/h4>/, '<div class="d-section d-tech$1"><h4>Teknisk status</h4>'));
  secs = secs.filter((p) => !isStatus(p));
  // a poster shelf across the sheet comes right under the head, with the Nøgletal above it (request apps: counts, then titles)
  const top = [];
  if (secs.some((p) => /^<div class="d-section[^"]*d-wide[^"]*d-shelf/.test(p))) {
    const isFigs = (p) => /^<div class="d-section[^"]*"><h4>Nøgletal<\/h4>/.test(p);
    top.push(...secs.filter(isFigs), ...secs.filter((p) => /^<div class="d-section[^"]*d-wide[^"]*d-shelf/.test(p)));
    secs = secs.filter((p) => !top.includes(p));
  }
  // Two columns, balanced by an estimated height in px read from the markup (the same LPT + swaps as the gallery; each column
  // keeps the sections' order, so Nøgletal stays on top and Status at the end); a wide section spans both, after them.
  const wide = secs.filter((p) => /^<div class="d-section[^"]*d-wide/.test(p));
  const narrow = secs.filter((p) => !wide.includes(p));
  const cnt = (p, re) => (p.match(re) || []).length;
  const hs = narrow.map((p) => {
    const nFig = cnt(p, /class="sv-fig/g);                                // a figure's and a meter's label is a class="k" too – not a row
    const nMet = cnt(p, /class="meter-row"/g);
    return 60 + Math.max(0, cnt(p, /class="k"/g) - nFig - nMet) * 52 + cnt(p, /class="(toggle-row|list-item|upd-row)"/g) * 57
      + nMet * 26 + (p.includes('chart-bars') ? 110 : 0) + Math.ceil(nFig / 3) * 56
      + cnt(p, /now-tile/g) * 70 + (p.includes('sv-shelf') ? 300 : 0);
  });
  let want = balance(hs, narrow.length > 1 ? 2 : 1);
  if (narrow.length > 2 && narrow.length <= 14) {                        // few sections: the best split of all (2^n, n ≤ 14)
    const tot = hs.reduce((a, h) => a + h, 0);
    let best = Infinity; let bm = 0;
    for (let m = 1; m < (1 << narrow.length) - 1; m += 2) {               // section 0 always in the first column
      let a = 0;
      for (let i = 0; i < hs.length; i++) if (m & (1 << i)) a += hs[i];
      const d = Math.abs(tot - 2 * a);
      if (d < best) { best = d; bm = m; }
    }
    want = hs.map((h, i) => (bm & (1 << i) ? 0 : 1));
  }
  const cols = [narrow.filter((p, i) => want[i] === 0), narrow.filter((p, i) => want[i] === 1)];
  const w = [0, 1].map((k) => hs.reduce((acc, h, i) => acc + (want[i] === k ? h : 0), 0));
  if (cols[1].length && narrow.indexOf(cols[1][0]) < narrow.indexOf(cols[0][0])) { cols.reverse(); w.reverse(); }
  if (!cols[0].length && cols[1].length) cols.reverse();
  // two columns only when they come out about even – otherwise the short one would be a mostly empty group (D15.4/5)
  if (cols[1].length && Math.min(...w) / Math.max(...w) < 0.6) { cols[0] = secs.filter((p) => !/^<div class="d-section[^"]*d-wide/.test(p)); cols[1] = []; }
  const colHtml = cols[1].length ? `<div class="d-cols"><div class="d-col">${cols[0].join('')}</div><div class="d-col">${cols[1].join('')}</div></div>`
    : cols[0].length ? `<div class="d-cols one"><div class="d-col">${cols[0].join('')}</div></div>` : '';
  parts.splice(0, parts.length, head, (top.length ? `<div class="d-wides d-top">${top.join('')}</div>` : '') + colHtml + (wide.length ? `<div class="d-wides">${wide.join('')}</div>` : '')
    + (tech.length ? `<div class="d-wides d-tail">${tech.join('')}</div>` : ''));
}
// The forms as disclosure rows (#dForms is only written on open and after a save, so typed text survives live updates).
const discOpen = new Set();
function discMeta(title, svc) {
  if (/^API-adgang/.test(title)) return svc.secretsSet?.length ? 'Nøgler gemt' : 'Ingen nøgler';
  if (/^Automatisk login/.test(title)) {
    if (svc.loginType === 'none') return 'Browseren husker login';
    if (svc.loginStatus) return svc.loginStatus.ok ? 'Virker' : '<span class="warn">Fejlede</span>';
  }
  return '';
}
function drawerForms(parts, svc) {
  for (let i = 0; i < parts.length; i++) {
    if (!/^\s*<div class="d-section"><h4>/.test(parts[i])) continue;   // 1.103.0: the one row "Indstillinger for …" stays a row
    parts[i] = parts[i].replace(/^\s*<div class="d-section"><h4>([\s\S]*?)<\/h4>/, (m, t) => {
      const plain = t.replace(/<[^>]*>/g, '').trim();
      const k = `${svc.id}|${plain}`;
      const meta = discMeta(plain, svc);
      return `<details class="d-disc" data-k="${esc(k)}"${discOpen.has(k) ? ' open' : ''}><summary><span class="t">${t}</span>${meta ? `<span class="m">${meta}</span>` : ''}${CHEV}</summary><div class="d-disc-b">`;
    }).replace(/<\/div>\s*$/, '</div></details>');
  }
}

// ---------- init ----------
// docked = a detail open inside a category on the DESKTOP (≥1280, the width services.css docks at). Below it the detail is a
// sheet over the page, and the list (and the gallery's masonry) must stay exactly as it was behind the scrim.
const DOCK_MQ = typeof matchMedia === 'function' ? matchMedia('(min-width:1280px)') : null;
function setDocked() {
  const lv = $('#listView');
  const on = !!DOCK_MQ?.matches && !!S.openId && !!lv && !lv.hidden && !S.query && S.view !== 'problems';
  if (root.classList.contains('sv-docked') === on) return false;
  root.classList.toggle('sv-docked', on);
  return true;
}
function applyMode() {
  const lv = $('#listView');
  if (!lv) return;
  lv.classList.toggle('sv-index', mode === 'index');
  lv.classList.toggle('sv-gallery', mode === 'gallery');
}
export function init(cg) {
  cg.X.card = card;
  cg.X.listHead = (o) => listHead(cg, o);
  cg.X.drawerLive = drawerLive;
  cg.X.drawerForms = drawerForms;
  applyMode();
  cg.afterRender(() => {
    applyMode();
    setDocked();
    listPass();
    tabsPass();
    headStuck();
    blackPass();
    camPass();
    galleryPass();
    titlePass();
    for (const el of document.querySelectorAll('#listView .sv-shelf, #drawer .sv-shelf')) shelfFade(el);
  });
  // Indeks | Galleri – remembered per device. The engine's click chain has nothing for [data-sv-mode].
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-sv-mode]');
    if (!b || b.dataset.svMode === mode) return;
    try {
      mode = b.dataset.svMode === 'gallery' ? 'gallery' : 'index';
      try { localStorage.setItem(MODE_KEY, mode); } catch { /* not remembered */ }
      applyMode();
      render();
    } catch (err) { console.error('[ny] services: mode switch failed –', err); }
  });
  DOCK_MQ?.addEventListener?.('change', () => { try { if (setDocked()) galleryPass(); } catch (err) { console.error('[ny] services: dock –', err); } });
  // the gallery's columns follow the canvas width (no render on resize), shelves fade while they scroll
  try {
    let t = 0;
    new ResizeObserver(() => { cancelAnimationFrame(t); t = requestAnimationFrame(() => { try { galleryPass(); for (const el of document.querySelectorAll('#listView .sv-shelf')) shelfFade(el); } catch (err) { console.error('[ny] services: gallery –', err); } }); }).observe($('#groups'));
  } catch { /* no ResizeObserver: the columns follow on the next render */ }
  document.addEventListener('scroll', (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.matches('.sv-shelf')) shelfFade(e.target);
    else if (e.target.matches('#drawer .drawer-panel')) headStuck(e.target);
  }, true);
  // Remember which disclosure rows of the detail are open (toggle does not bubble: capture).
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!(d instanceof HTMLDetailsElement) || !d.matches('#drawer details.d-disc')) return;
    if (d.open) discOpen.add(d.dataset.k); else discOpen.delete(d.dataset.k);
  }, true);
}
