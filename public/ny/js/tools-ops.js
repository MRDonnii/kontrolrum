// Kontrolrum "ny" (Apple Hjem-stil) · tools-ops.js – AREA: Hændelser, Containere, Kamera-hændelser, Backup, Sundhed, Familie-HA,
// Hvad skal vi se, Spørg huset, Opdateringer (#updatesView) and Problemer. Owner: the tools-ops engineer.
// The engine renders each page into #toolView[data-page=<key>]; styles: css/tools-ops.css.
// Every page is the engine's own markup, re-laid out by a small DOM pass on the string it produced (all data-attributes, ids and
// hooks stay exactly as they were; nothing is stored on nodes, so the periodic re-render stays safe):
//   events      status digest -> one quiet group; one filter row; one grouped list PER DAY (heading on the wallpaper)
//   containers  column labels; Danish uptime
//   cameras     filter capsules + camera select in one row; one section per day with a grid that ends without a hole
//   backup      rows without a date lose the "–" placeholder
//   health      four status words in one slim row; the areas packed in two columns of equal height (cg.masonry)
//   familyha    versions as capsules; opened lists titled; bare (offline / no token) houses paired; fact + actions in one row
//   watch       only shelves with pictures; sources that failed become one quiet line each
//   toolDone    the engine's error line gets .cg-err

// Glances' pretty_date: "just now", "a minute", "an hour", "yesterday", "3 days", "2 months" …
const DA_UNITS = [[/\bjust now\b/g, () => 'lige startet'], [/\byesterday\b/g, () => '1 dag'], [/\ban? (day|week|hour|minute|month|year)\b/g, (m, u) => `1 ${u}`],
  [/\ba few seconds\b/g, () => 'få sek'], [/(\d+)\s*months?/g, (m, n) => `${n} ${n === '1' ? 'måned' : 'måneder'}`], [/(\d+)\s*years?/g, (m, n) => `${n} år`],
  [/(\d+)\s*days?/g, (m, n) => `${n} ${n === '1' ? 'dag' : 'dage'}`], [/(\d+)\s*weeks?/g, (m, n) => `${n} ${n === '1' ? 'uge' : 'uger'}`],
  [/(\d+)\s*hours?/g, (m, n) => `${n} ${n === '1' ? 'time' : 'timer'}`], [/(\d+)\s*mins?(utes?)?/g, (m, n) => `${n} min`], [/(\d+)\s*secs?(onds?)?/g, (m, n) => `${n} sek`]];
const daUptime = (s) => DA_UNITS.reduce((t, [re, fn]) => t.replace(re, fn), s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// run fn on a detached copy of the engine's markup and give back its HTML
function dom(html, fn) {
  const d = document.createElement('div');
  d.innerHTML = html;
  fn(d);
  return d.innerHTML;
}

// wrap the chips of a `.pg-filters` row (everything before `endMarker`) in one strip
function stripChips(html, endMarker) {
  const open = '<div class="pg-filters">';
  const a = html.indexOf(open);
  if (a < 0) return html;
  const b = html.indexOf(endMarker, a);
  if (b < 0) return html;
  return `${html.slice(0, a)}<div class="pg-filters ops-fbar"><div class="ops-chips">${html.slice(a + open.length, b)}</div>${html.slice(b)}`;
}

// one wording for the backup state, shared by the Backup page lede and the line on Sundhed: "1 OK · 1 for gammel · 8 ikke sat op"
// html:true = the same words with the bad parts coloured (only those: "1 OK" is not red because another job is)
const bkSummary = (items, html = false) => {
  const n = { good: 0, warning: 0, critical: 0, unknown: 0 };
  for (const b of items) n[b.level in n ? b.level : 'unknown']++;
  const part = (k, t, cls) => (n[k] ? (html && cls ? `<span class="${cls}">${n[k]} ${t}</span>` : `${n[k]} ${t}`) : '');
  return [part('good', 'OK'), part('warning', 'lidt gammel', 'warn'), part('critical', 'for gammel', 'crit'), part('unknown', 'ikke sat op')].filter(Boolean).join(' · ');
};
const FH_LIST_TITLES = { net: 'Netværk (UniFi)', upd: 'Opdateringer', off: 'Offline enheder', rep: 'Reparationer', log: 'Nye fejl i loggen', ign: 'Ignoreret' };
const FH_ORDER = Object.keys(FH_LIST_TITLES);

export function init(cg) {
  cg.tool('events', (classic) => dom(stripChips(classic(), '<input class="pg-search"'), (d) => {
    const dg = d.querySelector('.ev-digest');
    if (dg) {
      // short rows: label | value. "Nede" already names what "Container stoppet" names, so the second one is dropped.
      const lines = [...dg.querySelectorAll('span')].map((s) => s.textContent.trim()).filter(Boolean);
      const rows = [];
      let downNames = '';
      for (const l of lines) {
        let m;
        if ((m = /^Nede:\s*(.+)$/i.exec(l))) { downNames = m[1].toLowerCase(); rows.push({ k: 'Nede', v: m[1].split(/,\s*/).length <= 4 ? m[1] : `${m[1].split(/,\s*/).length} nede`, more: m[1].split(/,\s*/).length <= 4 ? '' : m[1], bad: true }); }
        else if ((m = /^(\d+) udfald i nat\s*(?:\((.*)\))?$/i.exec(l))) rows.push({ k: 'Udfald i nat', v: m[1], more: m[2] || '', bad: true });
        else if ((m = /^Container stoppet:\s*(.+)$/i.exec(l))) { if (!m[1].toLowerCase().split(/,\s*/).every((n) => downNames.includes(n))) rows.push({ k: 'Containere stoppet', v: m[1], more: '' }); }
        else if ((m = /^([^:]+):\s*(.+)$/.exec(l))) rows.push({ k: m[1], v: m[2], more: '' });
        else if ((m = /^(\d+) (opdatering(?:er)?) klar$/i.exec(l))) rows.push({ k: 'Opdateringer', v: `${m[1]} klar`, more: '' });
        else rows.push({ k: '', v: l, more: '' });
      }
      if (rows.length) {
        const row = (r) => `<div class="cg-row ev-dr${r.bad ? ' bad' : ''}"><span class="ev-dk">${esc(r.k)}</span>${r.more && r.more !== r.v
          ? `<details class="ev-dv"><summary>${esc(r.v)}</summary><span>${esc(r.more)}</span></details>` : `<span class="ev-dv">${esc(r.v)}</span>`}</div>`;
        dg.outerHTML = `<section class="cg-plate ev-dg"><div class="cg-plate-h"><h3>Status lige nu</h3></div><div class="cg-rows">${rows.map(row).join('')}</div></section>`;
      } else dg.remove();
    }
    const list = d.querySelector('.ev-list');
    if (!list || !list.querySelector('.ev-row')) return;
    const groups = [];
    for (const k of list.children) {
      if (k.classList.contains('ev-day')) { const l = k.textContent.trim(); groups.push({ day: l.charAt(0).toUpperCase() + l.slice(1), rows: [] }); }
      else if (k.classList.contains('ev-row')) (groups[groups.length - 1] || groups[groups.push({ day: '', rows: [] }) - 1]).rows.push(k);
    }
    // bursts: three or more rows of one kind within ten minutes become one row (names behind a disclosure)
    const BURST = [[/^Container (.+) er ikke tilgængelig i HA$/, (n) => `${n} containere ikke tilgængelige i HA`],
      [/^Container (.+) findes ikke længere på Unraid$/, (n) => `${n} containere findes ikke længere på Unraid`],
      [/^(.+) er nede$/, (n) => `${n} tjenester nede`], [/^(.+) er oppe igen$/, (n) => `${n} tjenester oppe igen`]];
    const mins = (r) => { const m = /(\d+)[.:](\d+)/.exec(r.querySelector('.ev-t')?.textContent || ''); return m ? +m[1] * 60 + +m[2] : null; };
    for (const g of groups) {
      const used = new Set(); const out = [];
      g.rows.forEach((r, i) => {
        if (used.has(r)) return;
        const txt = r.querySelector('.ev-txt b')?.textContent.trim() || '';
        const bi = BURST.findIndex(([re]) => re.test(txt));
        if (bi < 0) { out.push(r.outerHTML); return; }
        const kind = r.querySelector('.ev-kind')?.textContent;
        const t0 = mins(r);
        const mates = g.rows.filter((x, j) => j >= i && !used.has(x) && BURST[bi][0].test(x.querySelector('.ev-txt b')?.textContent.trim() || '')
          && x.querySelector('.ev-kind')?.textContent === kind && t0 != null && mins(x) != null && Math.abs(t0 - mins(x)) <= 10);
        if (mates.length < 3) { out.push(r.outerHTML); return; }
        mates.forEach((x) => used.add(x));
        const names = mates.map((x) => BURST[bi][0].exec(x.querySelector('.ev-txt b').textContent.trim())[1]);
        const lvl = [...r.classList].find((c) => c.startsWith('lvl-')) || '';
        out.push(`<div class="ev-row ${lvl} ev-burst"><span class="ev-t">${esc(r.querySelector('.ev-t')?.textContent || '')}</span><span class="ev-ic">${r.querySelector('.ev-ic')?.innerHTML || ''}</span>`
          + `<details class="ev-txt"><summary><b>${esc(BURST[bi][1](mates.length))}</b></summary><small>${esc(names.join(', '))}</small></details><span class="ev-kind">${esc(kind || '')}</span></div>`);
      });
      g.html = out;
    }
    list.outerHTML = `<div class="ev-days">${groups.map((g) => `<section class="cg-sec ev-grp"><div class="cg-sec-h"><h2>${esc(g.day)}</h2><small>${g.rows.length}</small></div><div class="ev-list">${g.html.join('')}</div></section>`).join('')}</div>`;
  }));

  cg.tool('cameras', (classic) => dom(stripChips(classic(), '<select class="pg-select"'), (d) => {
    // the engine's one stream (a day label between the stills) -> one section per day: its heading on the wallpaper (as on
    // Hændelser) and its own grid. The CSS knows the column count (2 / 3 / 4 / 5 by width); the classes say how THIS day ends
    // without a hole at each count: ce-f<k> = the newest still becomes a 2×2 feature, ce-k<k>a<a> = the last a stills share the
    // last row(s) evenly (e.g. 7 at 4 across: 4 + 3 larger; 13 at 5 across: 5 + 4 + 4)
    const grid = d.querySelector('.ce-grid');
    const days = [];
    for (const n of grid ? [...grid.children] : []) {
      if (n.classList.contains('ce-day')) { const l = n.textContent.trim(); days.push({ label: l.charAt(0).toUpperCase() + l.slice(1), tiles: [] }); }
      else if (n.classList.contains('ce-tile')) { if (!days.length) days.push({ label: '', tiles: [] }); days[days.length - 1].tiles.push(n.outerHTML); }
    }
    if (!days.length) return;
    const fill = (n) => {
      const c = n % 2 ? ['ce-f2'] : [];
      const r3 = n % 3, r4 = n % 4, r5 = n % 5;
      if (r3 === 1 && n > 3) c.push('ce-k3a4'); else if (r3 === 2) c.push('ce-k3a2');
      if (r4 === 1 && n > 4) c.push('ce-f4'); else if (r4 === 2) c.push(n > 4 ? 'ce-k4a6' : 'ce-k4a2'); else if (r4 === 3) c.push('ce-k4a3');
      // 5 across: the rows near the end take one fewer (4 instead of 5) rather than a few much larger stills
      if (r5 === 1 && n > 5) c.push(n >= 16 ? 'ce-k5a16' : n === 11 ? 'ce-k5a11' : 'ce-k5a6');
      else if (r5 === 2) c.push(n > 5 ? 'ce-f5' : 'ce-k5a2');
      else if (r5 === 3) c.push(n >= 8 ? 'ce-k5a8' : 'ce-k5a3');
      else if (r5 === 4) c.push('ce-k5a4');
      return c.join(' ');
    };
    grid.outerHTML = `<div class="ce-days">${days.map((g) => `<section class="cg-sec ce-grp">${g.label ? `<div class="cg-sec-h"><h2>${esc(g.label)}</h2><small>${g.tiles.length}</small></div>` : ''}`
      + `<div class="ce-grid ${fill(g.tiles.length)}">${g.tiles.join('')}</div></section>`).join('')}</div>`;
    // the head says today and yesterday in figures ("2 i dag · 195 i går"; "Ingen i dag" when the stream starts earlier)
    const lede = d.querySelector('.cg-lede');
    const cnt = (l) => days.find((g) => g.label === l)?.tiles.length || 0;
    if (lede) lede.textContent = [cnt('I dag') ? `${cnt('I dag')} i dag` : 'Ingen i dag', cnt('I går') && `${cnt('I går')} i går`].filter(Boolean).join(' · ');
  }));

  cg.tool('containers', (classic) => {
    const out = classic();
    if (out == null) return out;
    const A = cg.app;
    const slug = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    return dom(out, (d) => {
      d.querySelectorAll('.chip').forEach((c) => { c.textContent = daUptime(c.textContent); });
      const list = d.querySelector('.ct-list');
      if (list) list.insertAdjacentHTML('afterbegin', '<div class="ct-head" aria-hidden="true"><span>Container</span><span>Status</span><span>CPU</span><span>RAM</span><span></span></div>');
      // the same list Unraid shows: every container with a switch counts, the ones Glances does not see are stopped
      const seen = new Set([...d.querySelectorAll('.ct-name b')].map((b) => slug(b.textContent)));
      const known = new Set([...d.querySelectorAll('.pg-alert-line>span')].map((s) => slug(s.textContent.split(' · ')[0])));
      const ghosts = [];
      for (const k of A.containerSwitches()) {
        const nm = (A.ent(k)?.a?.friendly_name || k).replace(/^(?:[\w-]+ ){0,2}?Container /i, '');
        if (seen.has(slug(nm)) || ghosts.some((g) => slug(g.name) === slug(nm))) continue;
        ghosts.push({ name: nm, state: A.st(k) });
      }
      const total = seen.size + ghosts.length;
      // THE containers count (cg.containers() – the Drift menu's and the palette's); the page's own tally only without it
      const C = cg.containers?.(); const on = C?.total ? C : null;
      const lede = d.querySelector('.cg-lede');
      if (lede) lede.innerHTML = lede.innerHTML.replace(/(\d+) af \d+ kører/, (m, n) => (on ? `${on.on} af ${on.total} kører` : `${n} af ${total} kører`));
      const add = ghosts.filter((g) => !known.has(slug(g.name)));
      if (add.length) {
        const adm = A.isAdminUser();
        const line = (g) => `<div class="pg-alert-line"><span>${esc(g.name)} · ${g.state === 'unavailable' ? 'ikke tilgængelig i HA' : 'stoppet'}</span>${adm && g.state === 'off' ? `<button class="btn primary" data-pg-ct="start" data-name="${esc(g.name)}">Start</button>` : ''}</div>`;
        const box = d.querySelector('.pg-alert.warn > div');
        if (box) box.insertAdjacentHTML('beforeend', add.map(line).join(''));
        else (d.querySelector('.pg-alert.crit') || d.querySelector('.cg-headbar'))?.insertAdjacentHTML('afterend',
          `<div class="pg-alert warn">${A.STATUS_ICON.warn}<div><b>Stoppet</b><small>Findes stadig på Unraid, men kører ikke.</small>${add.map(line).join('')}</div></div>`);
      }
      // fixed action slots: Kort | Genstart | Stop, so the buttons line up row by row. Kort is the same secondary capsule as
      // Genstart (the engine's ghost button read as bare text beside two buttons); Stop stays the one destructive capsule.
      for (const act of d.querySelectorAll('.ct-act')) {
        const has = (re) => [...act.children].find((b) => re.test(b.textContent));
        const kort = has(/^Kort$/); const re = has(/Genstart|^Start$/); const st = has(/^Stop$/);
        kort?.classList.remove('ghost');
        act.innerHTML = `<span class="slot">${kort?.outerHTML || ''}</span><span class="slot">${re?.outerHTML || ''}</span><span class="slot">${st?.outerHTML || ''}</span>`;
      }
      // the bars are named in the row
      for (const m of d.querySelectorAll('.ct-meter')) m.setAttribute('role', 'group');
    });
  });

  cg.tool('backup', (classic) => dom(classic(), (d) => {
    for (const w of d.querySelectorAll('.bk-when')) if (/^\s*–?\s*$/.test(w.textContent)) w.remove();
    for (const s of d.querySelectorAll('.bk-name small')) if (!s.textContent.trim()) s.remove();
    // jobs that have never reported (no date) are one quiet line, not rows without data
    const list = d.querySelector('.bk-list');
    if (!list) return;
    const idle = [...list.querySelectorAll('.bk-row.lvl-unknown')].filter((r) => !r.querySelector('.bk-when'));
    if (idle.length) {
      const names = idle.map((r) => r.querySelector('.bk-name b')?.textContent.trim()).filter(Boolean);
      idle.forEach((r) => r.remove());
      const line = `<p class="cg-quiet bk-quiet"><b>${idle.length === 1 ? '1 job er' : `${idle.length} job er`} ikke sat op endnu</b><span>${esc(names.join(' · '))}</span></p>`;
      if (list.querySelector('.bk-row')) list.insertAdjacentHTML('afterend', line); else list.outerHTML = line;
    }
    // the two small groups under the list share a row on wide screens (css), not two thin full-width bands
    const q = d.querySelector('.bk-quiet'); const u = d.querySelector('.bk-usage');
    if (q && u && q.nextElementSibling === u) { const pair = document.createElement('div'); pair.className = 'bk-pair'; q.before(pair); pair.append(q, u); }
    const all = cg.app.PG.backup?.data?.items;
    const lede = d.querySelector('.cg-lede');
    if (lede && all?.length) lede.textContent = bkSummary(all);
  }));

  cg.tool('health', (classic) => dom(classic(), (d) => {
    const sum = d.querySelector('.hl-sum');
    if (sum) {
      const chips = [...sum.querySelectorAll('.hl-n')].map((n) => {
        const num = n.querySelector('b')?.textContent.trim() || '0';
        if (num === '0') return '';
        const lvl = [...n.classList].find((c) => c.startsWith('lvl-')) || '';
        return `<span class="hl-c ${lvl}"><b>${esc(num)}</b>${esc(n.querySelector('span')?.textContent || '')}</span>`;
      }).join('');
      const at = sum.querySelector('small')?.textContent.trim();
      sum.outerHTML = `<div class="hl-chips">${chips}${at ? `<small>${esc(at)}</small>` : ''}</div>`;
    }
    // a row without a status says what the Backup page says; one wording for the OS updates (1 item = n packages)
    d.querySelectorAll('.bk-row.lvl-unknown .chip').forEach((c) => { if (/^Ukendt$/i.test(c.textContent.trim())) c.textContent = 'Ikke sat op'; });
    d.querySelectorAll('.bk-name small').forEach((sm) => { sm.textContent = sm.textContent.replace(/Ubuntu: (\d+) opdateringer?/, (m, n) => `1 opdatering klar (${n} ${n === '1' ? 'pakke' : 'pakker'})`); });
    const blocks = []; let bk = '';
    for (const h of [...d.querySelectorAll(':scope>.section-head')]) {
      const list = h.nextElementSibling;
      if (!list?.classList.contains('bk-list')) { h.remove(); continue; }
      const rows = list.querySelectorAll('.bk-row');
      const title = h.textContent.trim();
      if (/^Backup/i.test(title) && rows.length) {
        // the Backup page has the jobs; here one line says how they are
        const cnt = { critical: 0, warning: 0, good: 0, unknown: 0 };
        const pageItems = cg.app.PG.backup?.data?.items;
        if (!pageItems) cg.app.pgLoad('backup', '/api/x/backups', 30000);   // same data as the Backup page; the page re-renders when it arrives
        (pageItems || []).forEach((b) => { if (b.level in cnt) cnt[b.level]++; else cnt.unknown++; });
        if (!pageItems) rows.forEach((r) => { const l = ['critical', 'warning', 'good', 'unknown'].find((x) => r.classList.contains(`lvl-${x}`)); if (l) cnt[l]++; });
        const sumHtml = bkSummary([...Array(cnt.good).fill({ level: 'good' }), ...Array(cnt.warning).fill({ level: 'warning' }), ...Array(cnt.critical).fill({ level: 'critical' }), ...Array(cnt.unknown).fill({ level: 'unknown' })], true);
        const lv = cnt.critical ? 'crit' : cnt.warning ? 'warn' : '';
        bk = `<div class="cg-quiet hl-bk ${lv}"><b>Backup</b><span>${sumHtml}</span><button class="btn sm" data-view="backup">Åbn Backup</button></div>`;
      } else if (rows.length) blocks.push({ html: `<section class="cg-sec"><div class="cg-sec-h"><h2>${esc(title)}</h2><small>${rows.length}</small></div>${list.outerHTML}</section>`, w: 0.4 + rows.length, long: rows.length >= 5 });
      h.remove(); list.remove();
    }
    blocks.sort((a, b) => (b.long ? 1 : 0) - (a.long ? 1 : 0));   // the long group leads: the two columns then end on the same line
    const foot = d.querySelector('.upd-foot');
    const html = cg.masonry(blocks, 'hl-mas');
    const t = document.createElement('div'); t.innerHTML = html + bk;
    for (const el of [...t.children]) (foot ? foot.before(el) : d.append(el));
  }));

  cg.tool('familyha', (classic, box) => {
    const out = classic();
    if (out == null) return out;
    return dom(out.replace(/(\d+) nye fejl i loggen/g, '$1 slags nye fejl i loggen'), (d) => {
      const cards = [...d.querySelectorAll('.fh-card')];
      for (const c of cards) {
        const open = [...c.querySelectorAll('[data-fh-tog]')].filter((b) => b.textContent.includes('▴')).map((b) => b.dataset.fhTog.split(':')[1]).sort((a, b) => FH_ORDER.indexOf(a) - FH_ORDER.indexOf(b));
        [...c.querySelectorAll('.fh-list')].forEach((l, i) => { if (FH_LIST_TITLES[open[i]]) l.insertAdjacentHTML('afterbegin', `<div class="fh-list-h">${FH_LIST_TITLES[open[i]]}</div>`); });
        const at = c.querySelector('.fh-at'); const acts = c.querySelector('.fh-actions');
        if (at && acts) acts.append(at);
        if (!c.querySelector('.fh-grid')) c.classList.add('fh-bare');
        if (c.classList.contains('stale')) c.classList.add('fh-off');
        // a count the house did not send is left out, not shown as "–"
        for (const sm of c.querySelectorAll('.fh-cell small')) {
          const t = sm.firstChild;
          if (t?.nodeType === 3 && /^–\s/.test(t.textContent)) t.textContent = t.textContent.replace(/^–\s[^·]*(·\s*)?/, '');
        }
        // no token yet: how to get one is said once in the line above the field; field, Gem and Åbn share one row
        const form = c.querySelector('.fh-token');
        const inp = form?.querySelector('input[name=token]');
        const how = /^Langtids-token fra (.+?) \((.+)\)$/.exec(inp?.placeholder || '');
        if (how) {
          inp.placeholder = 'Indsæt token';
          const err = c.querySelector('.fh-err');
          const tip = `lav et langtids-token i ${esc(how[1])} under ${esc(how[2])}`;
          if (err) err.innerHTML = `<b>${esc(err.textContent.trim())}</b> · ${tip}`;
          else form.insertAdjacentHTML('beforebegin', `<p class="fh-why fh-how">${tip.charAt(0).toUpperCase()}${tip.slice(1)}</p>`);
        }
        if (form && acts && c.classList.contains('fh-bare')) { const row = document.createElement('div'); row.className = 'fh-tokrow'; form.before(row); row.append(form, acts); }
      }
      const bare = cards.filter((c) => c.classList.contains('fh-bare'));
      if (bare.length % 2) bare[bare.length - 1].classList.add('fh-solo');
    });
  });

  cg.tool('watch', (classic) => dom(classic(), (d) => {
    const quiet = [];
    const q = d.querySelector('.w-search input'); if (q) q.placeholder = 'Søg film og serier';
    for (const src of [...d.querySelectorAll('.w-src')]) {
      // only items with a picture; shelves and sources without items are left out
      for (const it of src.querySelectorAll('.w-item')) {
        const p = it.querySelector('.w-poster');
        if (!p?.querySelector('img')) { it.remove(); continue; }
        p.classList.add('cg-media'); p.style.setProperty('--ar', '2/3');
      }
      // one poster per series: "Season 3" … "Season 5" become "5 sæsoner"; a series already under Fortsæt is not "new" again
      const inProgress = new Set();
      for (const sec of src.querySelectorAll('.w-sec')) {
        const head = sec.querySelector('h4')?.textContent.trim();
        const seen = new Map();
        for (const it of [...sec.querySelectorAll('.w-item')]) {
          const title = it.querySelector('b')?.textContent.trim() || '';
          const sub = it.querySelector('small');
          const m = /^Season (\d+)$/i.exec(sub?.textContent.trim() || '');
          if (head === 'Nyt' && inProgress.has(title.toLowerCase())) { it.remove(); continue; }
          if (head !== 'Nyt') inProgress.add(title.toLowerCase());
          if (!m) { if (sub) sub.textContent = sub.textContent.replace(/\bSeason (\d+)/g, 'Sæson $1'); continue; }
          if (seen.has(title)) { seen.get(title).n++; it.remove(); continue; }
          seen.set(title, { n: 1, sub, first: +m[1], it });
        }
        for (const v of seen.values()) { v.sub.textContent = v.n > 1 ? `${v.n} sæsoner` : `Sæson ${v.first}`; v.it.dataset.tip = `${v.it.querySelector('b').textContent} · ${v.sub.textContent}`; }
      }
      for (const s of src.querySelectorAll('.w-sec')) if (!s.querySelector('.w-item')) s.remove();
      // a short "Nyt" shelf joins the "Fortsæt" row (new ones first): no row with two posters and a hole
      const secs = [...src.querySelectorAll('.w-sec')];
      const nyt = secs.find((x) => x.querySelector('h4')?.textContent.trim() === 'Nyt');
      const fort = secs.find((x) => x !== nyt && x.querySelector('.w-row'));
      if (nyt && fort && nyt.querySelectorAll('.w-item').length < 5) {
        fort.querySelector('.w-row').prepend(...nyt.querySelectorAll('.w-item'));
        fort.querySelector('h4').textContent = 'Nyt og igangværende';
        nyt.remove();
      }
      // a mouse has no swipe: each shelf gets ‹ › at the end of its heading (shown with a fine pointer, when the shelf overflows)
      for (const sec of src.querySelectorAll('.w-sec')) {
        if (!sec.querySelector('.w-row') || sec.querySelectorAll('.w-item').length < 5) continue;
        sec.querySelector('h4')?.insertAdjacentHTML('afterend', `<div class="w-navs">${[[-1, 'Tilbage', 'm15 6-6 6 6 6'], [1, 'Frem', 'm9 6 6 6-6 6']].map(([dir, lbl, path]) =>
          `<button type="button" class="btn sm w-nav" data-w-nav="${dir}" aria-label="${lbl}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></button>`).join('')}</div>`);
      }
      const name = src.querySelector('h3')?.textContent.trim() || '';
      if (!src.querySelector('.w-sec')) {
        const why = src.querySelector('.tile-note')?.textContent.trim();
        const named = why && name && why.toLowerCase().startsWith(name.toLowerCase());
        quiet.push(named ? `<p class="cg-quiet w-err">${esc(why)}</p>` : `<p class="cg-quiet w-err"><b>${esc(name)}</b>${why ? ` · ${esc(why)}` : ' · intet nyt at vise'}</p>`);
        src.remove();
      } else {
        src.querySelector('h3')?.remove();
        src.className = 'cg-sec w-src';
        src.insertAdjacentHTML('afterbegin', `<div class="cg-sec-h"><h2>${esc(name)}</h2></div>`);
      }
    }
    // Opdater sits in the search row, not alone above it
    const wf = d.querySelector('.w-search'); const rf = d.querySelector('.cg-head-acts [data-pg-reload]');
    if (wf && rf) {
      wf.insertBefore(rf, wf.querySelector('button[type=submit]'));
      // its word can give way to the icon on a phone (the search field keeps the row)
      rf.setAttribute('aria-label', 'Opdater'); rf.dataset.tip = 'Opdater';
      for (const n of [...rf.childNodes]) if (n.nodeType === 3 && n.textContent.trim()) { const t = document.createElement('span'); t.className = 'w-rl-t'; t.textContent = n.textContent.trim(); n.replaceWith(t); }
    }
    // a source that failed is said in the page's lede line
    const wl = d.querySelector('.cg-lede');
    if (quiet.length && wl && !wl.textContent.trim()) {
      wl.textContent = quiet.map((q) => q.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')).join(' · ');
    } else if (quiet.length) d.insertAdjacentHTML('beforeend', `<div class="w-errs">${quiet.join('')}</div>`);
  }));

  cg.tool('ask', (classic) => {
    const out = classic();
    if (out == null) return out;
    const A = cg.app;
    const svc = A.svcById('ollama');
    const down = !!svc && A.statusOf(svc).state === 'down';
    return dom(out, (d) => {
      const lede = d.querySelector('.cg-lede');
      if (lede) lede.textContent = lede.textContent.replace(/^lokal/, 'Lokal');
      // the empty chat opens with the assistant's own mark above the invitation
      if (!down) { d.querySelector('.ask-empty')?.insertAdjacentHTML('afterbegin', `<span class="ask-av ask-hero" aria-hidden="true">${A.TI?.chat || ''}</span>`); return; }
      // the AI is not there: say so once, offer the start, switch the input off
      const adm = A.isAdminUser();
      const empty = d.querySelector('.ask-empty');
      const warn = `<div class="ask-down"><span class="ask-dot"></span><div><b>Ollama er nede</b><small>Svar virker først, når containeren kører igen.</small></div>${adm ? '<button class="btn primary" data-pg-ct="start" data-name="ollama">Start containeren</button>' : ''}</div>`;
      if (empty) empty.outerHTML = warn; else d.querySelector('.ask-msgs')?.insertAdjacentHTML('afterbegin', warn);
      d.querySelector('.ask-form textarea')?.setAttribute('disabled', '');
      d.querySelector('.ask-form textarea')?.setAttribute('placeholder', 'Ollama er nede');
      d.querySelector('.ask-form button[type=submit]')?.setAttribute('disabled', '');
    });
  });

  // #updatesView is rendered outside the tool pages: a small observer keeps its wording short (idempotent, paused while it edits)
  const updBox = document.getElementById('updatesView');
  if (updBox) {
    let busy = false;
    const fix = () => {
      if (busy) return; busy = true; mo.disconnect();
      try {
        for (const main of updBox.querySelectorAll('.upd-main')) {
          const t = main.querySelector('.t')?.textContent.trim(); const v = main.querySelector('.v');
          if (!v || !t) continue;
          let x = v.textContent.trim();
          if (x.startsWith(`${t} → `)) x = x.slice(t.length + 3);
          x = x.replace(/^(\d+) opdateringer?$/, (m, n) => `${n} pakker klar`);
          if (x !== v.textContent.trim()) v.textContent = x;
        }
        // an unreachable house: one line with the reason in the heading, no second sentence under it
        for (const g of updBox.querySelectorAll('.fam-upd')) {
          const off = g.querySelector('.fam-upd-h .meta')?.textContent.includes('kan ikke nås');
          if (off) { g.classList.add('fam-off'); g.querySelectorAll(':scope>p.empty').forEach((p) => p.remove()); }
        }
      } catch (e) { console.error('[ny] tools-ops: updates', e); }
      mo.observe(updBox, { childList: true, subtree: true, characterData: true }); busy = false;
    };
    const mo = new MutationObserver(fix);
    fix();
  }

  cg.toolDone((view, box) => {
    for (const p of box.querySelectorAll(':scope>p.empty')) if (/^Kunne ikke/.test(p.textContent)) p.classList.add('cg-err');
    // shelf arrows only where there is something to scroll to
    if (view === 'watch') for (const n of box.querySelectorAll('.w-navs')) { const r = n.parentElement.querySelector('.w-row'); n.hidden = !r || r.scrollWidth <= r.clientWidth + 4; }
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('#toolView[data-page=watch] [data-w-nav]');
    const row = b?.closest('.w-sec')?.querySelector('.w-row');
    if (row) row.scrollBy({ left: Number(b.dataset.wNav) * Math.max(160, row.clientWidth - 160), behavior: 'smooth' });
  });
}
