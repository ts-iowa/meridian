// Helpers shared by the jet lag and shift work pages: DOM shortcuts, storage, time formatting
// (12/24 h), the header's theme and clock buttons, the tooltip, toasts and the city combobox.

import { HOUR, offsetHours, formatOffset } from './tz.js';
import { searchPlaces } from './cities.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const icon = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;

export const store = {
  get(k, fallback = null) { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  remove(k) { try { localStorage.removeItem(k); } catch { /* storage unavailable */ } },
};

// ---------------------------------------------------------------------------
// Formatting

export const prefs = { clock24: store.get('meridian-clock24', null) };
if (prefs.clock24 == null) {
  try { prefs.clock24 = !/h1[12]/.test(new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle || ''); } catch { prefs.clock24 = true; }
}
const fmtCache = new Map();
export function fmt(tz, opts) {
  const key = tz + JSON.stringify(opts) + prefs.clock24;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(prefs.clock24 ? 'en-GB' : 'en-US', { timeZone: tz, ...opts, ...(opts.hour ? { hourCycle: prefs.clock24 ? 'h23' : 'h12' } : {}) });
    fmtCache.set(key, f);
  }
  return f;
}
export const fTime = (tz, t) => fmt(tz, { hour: prefs.clock24 ? '2-digit' : 'numeric', minute: '2-digit' }).format(new Date(t)).replace(/\s?([AP]M)/, (m, p) => ' ' + p.toLowerCase());
export const fD = (tz, t) => fmt(tz, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(t));
export const fDiso = (iso) => fD('UTC', Date.parse(iso + 'T12:00:00Z'));
export const fRange = (tz, a, b) => `${fTime(tz, a)}–${fTime(tz, b)}`;
// A clock time given as minutes after midnight (e.g. 1380 → "23:00" or "11:00 pm")
export const fClock = (m) => fTime('UTC', Date.UTC(2000, 0, 1) + ((((Math.round(m) % 1440) + 1440) % 1440) * 60000));
export function fBodyClock(hour) {
  const h = ((Math.round(hour * 4) / 4) % 24 + 24) % 24;
  return fTime('UTC', Date.UTC(2000, 0, 1) + h * HOUR);
}
export function fDur(min) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m} m`;
  return `${h} h${m ? ` ${m} m` : ''}`;
}
export function fHours(h) {
  const a = Math.abs(h);
  const s = Number.isInteger(a) ? String(a) : a.toFixed(a * 4 % 2 === 0 ? 1 : 2).replace(/0$/, '');
  return `${s} h`;
}
export const placeLabel = (p) => (p ? (p.id.startsWith('tz:') ? `${p.name} (${p.tz})` : `${p.name}, ${p.country}`) : '');
export const shortName = (p) => p.name.replace(/\s*\(.*\)$/, '');
export const fmtHM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------------------
// Toast, tooltip, header buttons

export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}

export function setupTooltip() {
  const tip = $('#tooltip');
  const show = (el, x, y) => {
    tip.textContent = el.dataset.tip; // plain text; line breaks come from "\n" (white-space: pre-line)
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let left = x + 12; let top = y + 14;
    if (left + r.width > innerWidth - 8) left = x - r.width - 12;
    if (top + r.height > innerHeight - 8) top = y - r.height - 12;
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${Math.max(8, top)}px`;
  };
  document.addEventListener('pointermove', (e) => {
    const el = e.target.closest?.('[data-tip]');
    if (el) show(el, e.clientX, e.clientY); else tip.hidden = true;
  });
  document.addEventListener('focusin', (e) => {
    const el = e.target.closest?.('[data-tip]');
    if (el) { const r = el.getBoundingClientRect(); show(el, r.left + r.width / 2, r.top); }
  });
  document.addEventListener('focusout', () => { tip.hidden = true; });
  document.addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });
}

// The light/dark and 12/24 h buttons. onClock runs after the clock format changes, to redraw times.
export function setupHeaderTools({ onClock } = {}) {
  const label = () => { const l = $('#clock-label'); if (l) l.textContent = prefs.clock24 ? '24h' : '12h'; };
  label();
  $('#theme-toggle')?.addEventListener('click', () => {
    const root = document.documentElement;
    const cur = root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    $$('meta[name="theme-color"]').forEach((m) => { m.content = next === 'dark' ? '#0e1424' : '#f6f4ef'; });
    try { localStorage.setItem('meridian-theme', next); } catch { /* ignore */ }
  });
  $('#clock-toggle')?.addEventListener('click', () => {
    prefs.clock24 = !prefs.clock24;
    store.set('meridian-clock24', prefs.clock24);
    fmtCache.clear();
    label();
    onClock?.();
  });
}

// One service worker serves the whole site; `root` is the path from this page to the site root.
export function registerServiceWorker(root = './') {
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register(`${root}sw.js`, { scope: root }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// City combobox. `getSelected()` says whether a place is chosen; `onPick(place)` chooses one;
// `onType()` runs when the text is edited (the choice is cleared).

export function setupCombo({ input, list, idPrefix, getSelected, onPick, onType }) {
  let items = [];
  let active = -1;

  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; input.removeAttribute('aria-activedescendant'); };
  const render = () => {
    if (!items.length) {
      list.innerHTML = '<li class="c-empty" role="option" aria-disabled="true">No match. Try a nearby major city or an airport code.</li>';
    } else {
      list.innerHTML = items.map((p, i) => {
        const off = offsetHours(p.tz, Date.now());
        const meta = p.id.startsWith('tz:') ? `UTC${formatOffset(off)}` : `${esc(p.country)} · UTC${formatOffset(off)}`;
        const codes = p.codes.length ? ` <small class="muted">${esc(p.codes.slice(0, 2).join(' '))}</small>` : '';
        return `<li id="${idPrefix}-opt-${i}" role="option" aria-selected="${i === active}" data-i="${i}"><span class="c-name">${esc(p.name)}${codes}</span><span class="c-meta">${meta}</span></li>`;
      }).join('');
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', `${idPrefix}-opt-${active}`);
  };
  const choose = (i) => { if (items[i]) { onPick(items[i]); close(); } };

  input.addEventListener('input', () => {
    onType?.();
    const q = input.value.trim();
    if (!q) { close(); return; }
    items = searchPlaces(q, 8);
    active = items.length ? 0 : -1;
    render();
  });
  input.addEventListener('focus', () => { if (!getSelected() && input.value.trim()) input.dispatchEvent(new Event('input')); else if (getSelected()) input.select(); });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(items.length - 1, active + 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); render(); }
    else if (e.key === 'Enter') { if (active >= 0) { e.preventDefault(); choose(active); } }
    else if (e.key === 'Escape') { close(); }
  });
  input.addEventListener('blur', () => setTimeout(() => {
    if (!getSelected() && items.length === 1) choose(0);
    close();
  }, 150));
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) choose(Number(li.dataset.i)); });
}

// Download a text file (used for calendar exports)
export function downloadText(text, filename, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
