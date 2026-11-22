// Sammenklappelig sidemenu (the owner's rule for all his apps, AI-Workspace Faelles-design/sammenklappelig-menu.md).
// Small pure helpers, shared by app.js and the tests (test/nav-collapse.test.js) – no DOM.
//
// Kontrolrum's shell is a top bar (public/ny/, the only page since 1.98.7 – "/" answers 302 to /ny/), so its one desktop
// side menu is the list at the left of Indstillinger (>= 1000 px). The page's main navigation and an app shown inside
// Kontrolrum (full width under the bar) have no side menu to fold. The choice is kept per browser in localStorage; the
// inline script at the top of public/ny/index.html reads it before the first paint (no flash) – keep it in step with
// readCollapsed below.

export const NAV_KEY = 'kontrolrum.nav.collapsed';
// From this width Indstillinger shows its list as a side menu; below it the phone/tablet list is unchanged.
export const SETTINGS_MIN = 1000;

// true / false = the saved choice, null = none saved (unfolded).
export function readCollapsed(storage) {
  let v = null;
  try { v = storage?.getItem(NAV_KEY); } catch { return null; }
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return null;
}
export function writeCollapsed(storage, on) {
  try { storage?.setItem(NAV_KEY, on ? '1' : '0'); return true; } catch { return false; } // private mode: this visit only
}

// Ctrl+B (⌘B on a Mac). Not with Alt or Shift (Ctrl+Shift+B is the browser's bookmarks bar).
export const isToggleShortcut = (e) => !!e && !!(e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
  && (e.key === 'b' || e.key === 'B' || (!e.key && e.code === 'KeyB'));

// Focus in a text field: the shortcut is left alone there (Ctrl+B = bold in a rich text field).
const TEXTLESS = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden']);
export function isTypingTarget(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return !TEXTLESS.has(String(el.type || 'text').toLowerCase());
  return false;
}

// Whether the shortcut has a side menu to act on now: only while Indstillinger is open on a wide screen. Elsewhere (the top
// bar, an app in the frame, phones, the lock screen) the key is not taken, so the browser keeps it.
export const collapseScope = ({ width = 0, settingsOpen = false, locked = false } = {}) => !locked && !!settingsOpen && width >= SETTINGS_MIN;

// The toggle at the bottom of the menu: its text (also aria-label and title) says what a click does.
export const toggleLabel = (collapsed) => (collapsed ? 'Fold menuen ud' : 'Klap menuen sammen');

// An item's name in the collapsed rail (title + aria-label), with what its counter says: "Tjenester – 3 kræver opmærksomhed".
export function railLabel(label, { count = 0, dot = false } = {}) {
  const name = String(label ?? '').replace(/­/g, '').trim();
  const n = Number(count);
  if (Number.isFinite(n) && n > 0) return `${name} – ${n} kræver opmærksomhed`;
  return dot ? `${name} – kræver opmærksomhed` : name;
}

// A counter on an icon in the rail: a small number, "99+" above 99, nothing for 0 / none.
export function railCount(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '';
  return v > 99 ? '99+' : String(Math.floor(v));
}
