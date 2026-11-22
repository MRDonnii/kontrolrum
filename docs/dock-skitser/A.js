// Option A "Flydende pille" (mockup, not built): a floating glass capsule above the home indicator. The glyphs stand free in
// their section colour; the current word is a filled capsule in its colour with the word in white. Injected on top of the
// real 1.77 dock (same markup, same icons) – render.mjs A.
const TI = { home: 'var(--k-heat)', styring: '#ffc300', musik: 'var(--k-music)', huset: 'var(--k-safe)', tjenester: 'var(--k-server)', drift: 'var(--k-people)', mere: 'var(--k-neutral)', apps: 'var(--k-media)' };
const CSS = Object.entries(TI).map(([k, c]) => `.cg-tab:has(.cg-ti[data-ti=${k}]){--ti:${c}}`).join('') + `
.cg-tabs{--dock-h:60px;padding-bottom:max(12px,calc(var(--safe-b) - 4px))!important;gap:8px!important}
.cg-dock-bar{display:none!important}
.cg-tabs .cg-dock:is(.cg-dock-phone,.cg-dock-main,.cg-dock-apps){flex:0 0 auto!important;height:60px!important;margin:0!important;padding:5px!important;gap:2px;border-radius:999px!important;background:var(--glass-bg)!important;-webkit-backdrop-filter:var(--glass-blur)!important;backdrop-filter:var(--glass-blur)!important;border:1px solid var(--glass-line)!important;box-shadow:var(--shadow-float)!important}
.cg-tabs .cg-dock-apps::before{display:none!important}
.cg-tabs .cg-tab{flex:0 0 auto!important;width:auto!important;max-width:none!important;min-width:52px;height:100%;flex-direction:row!important;gap:8px!important;padding:0 13px!important;border-radius:999px!important;transition:background-color .2s,padding .2s}
.cg-tabs .cg-tab .cg-tab-l{display:none}
.cg-tabs .cg-tab[aria-current=page] .cg-tab-l{display:block;color:#fff;font:680 15px/1 var(--sans)}
.cg-tabs .cg-tab[aria-current=page]{background:linear-gradient(165deg,color-mix(in srgb,var(--ti) 70%,#fff),var(--ti) 60%)!important;box-shadow:0 6px 16px -6px var(--ti)}
.cg-tabs .cg-ti{background:none!important;box-shadow:none!important;filter:none!important;transform:none!important;width:28px!important;height:28px!important}
.cg-tabs .cg-ti>svg{width:26px!important;height:26px!important;color:var(--ti)!important;filter:none!important;stroke-width:2.2!important}
.cg-tabs .cg-tab[aria-current=page] .cg-ti>svg{color:#fff!important}
.cg-tabs .cg-ti>.cg-badge{top:-7px!important;left:calc(100% - 10px)!important}
.cg-tabs .cg-tab-app .cg-tab-l{display:block!important;color:var(--tx-2)}
@media (max-width:599px){.cg-tabs .cg-dock-phone{flex:0 1 auto!important;max-width:calc(100% - 8px)}.cg-tabs .cg-tab{min-width:50px;padding:0 11px!important}}
@media (max-height:520px){.cg-tabs{--dock-h:48px}.cg-tabs .cg-dock{height:48px!important}}
.cg-npbar{bottom:calc(max(12px,calc(var(--safe-b) - 4px)) + 68px)!important}`;
export const variant = { inject: (css) => { const s = document.createElement('style'); s.textContent = css; document.head.append(s); }, arg: CSS };
