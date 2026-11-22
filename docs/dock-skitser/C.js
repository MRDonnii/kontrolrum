// Option C "Kontrolhjul" (mockup, not built): the 1.77 bar with four tabs (Overblik · Styring · Huset · Mere – Musik is the
// now-playing strip and a row in Mere) and a raised round action button in the middle that opens a quick-action sheet:
// scenes, Forlad huset, Sluk alt lys, Lås alle. Injected on top of the real dock – render.mjs C [--sheet].
const CSS = `
.cg-dock-phone>.cg-tab[data-music]{display:none!important}
.mk-fab{position:relative;flex:1 1 0;display:grid;place-items:start center;pointer-events:auto}
.mk-fab button{position:relative;top:-16px;width:60px;height:60px;border-radius:50%;border:0;color:#fff;display:grid;place-items:center;
  background:radial-gradient(circle at 35% 28%,#ffd27a,#ff9f0a 45%,#ff5e1a 100%);box-shadow:0 0 0 5px var(--glass-solid),0 10px 24px -8px rgba(255,120,10,.8),inset 0 1px 0 rgba(255,255,255,.55)}
.mk-fab button svg{width:28px;height:28px;stroke:#fff;stroke-width:2.2;fill:none}
.mk-fab button:active{transform:scale(.9)}
.mk-qa{position:fixed;z-index:40;left:8px;right:8px;bottom:calc(var(--dock-h) + var(--dock-b) + 12px);padding:12px 12px 14px;border-radius:24px;background:var(--glass-bg);-webkit-backdrop-filter:var(--glass-blur);backdrop-filter:var(--glass-blur);border:1px solid var(--glass-line);box-shadow:var(--shadow-float);display:none}
html.mk-qa-open .mk-qa{display:block} html.mk-qa-open .cg-npbar{display:none} html.mk-qa-open{--np-h:0px}
html.mk-qa-open .cg-scrim{opacity:1}
.mk-qa h3{margin:2px 6px 10px;font:700 21px/1.1 var(--sans);color:var(--tx)}
.mk-qa h4{margin:12px 6px 8px;font:650 12px/1 var(--sans);letter-spacing:.06em;text-transform:uppercase;color:var(--tx-3)}
.mk-qa .g{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.mk-qa .g3{grid-template-columns:repeat(3,minmax(0,1fr))}
.mk-qa .q{display:flex;align-items:center;gap:10px;min-height:58px;padding:8px 10px;border-radius:16px;background:var(--tile-bg);color:var(--tx);font:620 15px/1.15 var(--sans)}
.mk-qa .g3 .q{flex-direction:column;justify-content:center;gap:7px;min-height:84px;font-size:13.5px}
.mk-qa .q i{flex:none;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:var(--c)}
.mk-qa .q i svg{width:19px;height:19px;stroke:#fff;stroke-width:2.1;fill:none}
.mk-qa small{display:block;font:500 12.5px/1.2 var(--sans);color:var(--tx-3)}
@media (min-width:600px){.mk-fab{flex:0 0 112px}.mk-qa{left:50%;right:auto;width:460px;margin-left:-230px}}`;
const SV = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
const BOLT = SV('<path d="M13 3 5.5 13.2H12L11 21l7.5-10.2H12z"/>');
const SC = SV('<path d="M12 3.5 14 9l5.5 2-5.5 2-2 5.5-2-5.5L4.5 11 10 9z"/>');
const HTML = `<h3>Hurtigt</h3><h4>Scener · Stue</h4><div class="g g3">
${[['Hygge', '#ff9f0a'], ['Film', '#bf5af2'], ['Godnat', '#5e5ce6']].map(([n, c]) => `<div class="q" style="--c:${c}"><i>${SC}</i>${n}</div>`).join('')}</div>
<h4>Huset</h4><div class="g">
<div class="q" style="--c:#30d158"><i>${SV('<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l-4 4 4 4M6 12h10"/>')}</i><span>Forlad huset<small>Tjek før I går</small></span></div>
<div class="q" style="--c:#ffc300"><i>${SV('<path d="M12 3v8M7 5.6a8 8 0 1 0 10 0"/>')}</i><span>Sluk alt lys<small>6 lys tændt</small></span></div>
<div class="q" style="--c:#0a84ff"><i>${SV('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>')}</i><span>Lås alle<small>Alt låst</small></span></div>
<div class="q" style="--c:#ff375f"><i>${SV('<path d="M9 17.4V6.3l10.2-2.1v11"/><circle cx="6.6" cy="17.5" r="2.5"/><circle cx="16.8" cy="15.3" r="2.5"/>')}</i><span>Musik<small>Northern Lights</small></span></div></div>`;
export const variant = {
  more: '.mk-fab button',
  inject: ([css, bolt, html]) => {
    const s = document.createElement('style'); s.textContent = css; document.head.append(s);
    const fab = () => `<div class="mk-fab"><button type="button" aria-label="Hurtigt" onclick="document.documentElement.classList.toggle('mk-qa-open')">${bolt}</button></div>`;
    for (const d of document.querySelectorAll('#tabBar .cg-dock-phone, #tabBar .cg-dock-main')) {
      const st = d.querySelector('[data-view=styring]'); if (st && !d.querySelector('.mk-fab')) st.insertAdjacentHTML('afterend', fab());
    }
    const q = document.createElement('div'); q.className = 'mk-qa'; q.innerHTML = html; document.body.append(q);
  },
};
variant.arg = [CSS, BOLT, HTML];
