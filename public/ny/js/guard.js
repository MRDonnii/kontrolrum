// Kontrolrum "ny" · guard.js – the page must not jump when a control is used (Claude AI, 2026-11-12; user: "Hver gang jeg
// trykker på en termostat for at skrue op eller ned rykker hele siden op").
// In WebKit (Safari, the iPhone/iPad apps) a redraw that replaces the control just tapped (the engine redraws a page with
// innerHTML: Varme's − / +, a mode, a lamp, a scene, the heat sheet on Overblik …) scrolls the page to the redrawn block;
// Chrome keeps the place, so desktop tests never see it. After a tap on such an in-place control, the page's (and an open
// sheet's) scroll position is held for a moment – put back on every scroll event and in the next frames – unless the person
// scrolls (wheel, finger, keys) or the page changes (another view, an app). Controls that navigate are never armed.
import { S } from '/app.js';

const IN_PLACE = '[data-ht-step],[data-ht-opt],[data-ht-tog],[data-ht-press],[data-hc-op],[data-hc-alloff],[data-hc-dim],[data-pg-scene],[data-switch],[data-home-heat],[data-home-sw],.h-hp-tog,.h-room-l,.h-clim-pw';
const HOLD_MS = 2500;
let held = null;      // { y, x, panel, panelTop, view, app, until }

function arm(t) {
  const pn = document.querySelector('#modal:not([hidden]) .modal-panel');
  held = { y: window.scrollY, x: window.scrollX, panel: pn, panelTop: pn ? pn.scrollTop : 0, view: S.view, app: S.app, until: Date.now() + HOLD_MS };
}
function hold() {
  const h = held; if (!h) return;
  if (Date.now() > h.until || S.view !== h.view || S.app !== h.app) { held = null; return; }
  if (Math.abs(window.scrollY - h.y) > 2 || Math.abs(window.scrollX - h.x) > 2) window.scrollTo(h.x, h.y);
  if (h.panel?.isConnected && Math.abs(h.panel.scrollTop - h.panelTop) > 2) h.panel.scrollTop = h.panelTop;
}
// a few frames after the tap (the redraw comes in the same frame or the next) and again when the data lands (~1.5 s)
function watch() {
  let n = 0; const tick = () => { hold(); if (held && ++n < 12) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

export function init() {
  document.addEventListener('pointerdown', (e) => { if (e.target.closest?.(IN_PLACE)) arm(e.target); }, true);
  document.addEventListener('click', (e) => { if (!e.target.closest?.(IN_PLACE)) return; if (!held) arm(e.target); held.until = Date.now() + HOLD_MS; watch(); setTimeout(watch, 1500); }, true);
  // the person moves the page: never fight them
  for (const ev of ['wheel', 'touchmove', 'keydown']) window.addEventListener(ev, (e) => { if (ev === 'keydown' && !/^(Arrow|Page|Home|End| )/.test(e.key)) return; held = null; }, { capture: true, passive: true });
  window.addEventListener('scroll', hold, { passive: true });
  document.addEventListener('scroll', (e) => { if (held?.panel && e.target === held.panel) hold(); }, { capture: true, passive: true });
}
