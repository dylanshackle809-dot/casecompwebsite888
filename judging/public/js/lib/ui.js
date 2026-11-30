// UI helpers: escaped HTML templates, icons, dialogs, toasts, formatting.

// ---------- Safe HTML ----------
// html`...` escapes every interpolated value unless it is itself html`` / raw().
class Safe {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
export const raw = (s) => new Safe(String(s));
function flat(v) {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(flat).join('');
  return esc(v);
}
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    // Inside an attribute value (aria-pressed="${x}") a boolean must read "true"/"false";
    // elsewhere false/true render nothing, so `${cond && html`...`}` works.
    const inAttr = typeof v === 'boolean' && /=["']$/.test(strings[i]);
    out += (inAttr ? String(v) : flat(v)) + strings[i + 1];
  }
  return new Safe(out);
}
export const toHtml = flat;

/** Renders into an element, keeping keyboard focus on the same control when it still exists. */
export function render(el, content) {
  const active = document.activeElement;
  const key = active && el.contains(active) ? active.getAttribute('data-fk') || (active.id ? '#' + active.id : null) : null;
  el.innerHTML = flat(content);
  if (key) {
    const next = key.startsWith('#') ? el.querySelector(key) : el.querySelector(`[data-fk="${CSS.escape(key)}"]`);
    if (next) next.focus({ preventScroll: true });
  }
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Delegated event listener. Returns nothing; pass an AbortSignal to remove it. */
export function on(root, type, selector, fn, signal) {
  root.addEventListener(
    type,
    (e) => {
      const el = e.target.closest?.(selector);
      if (el && root.contains(el)) fn(e, el);
    },
    { signal }
  );
}

/**
 * After a page change, tell screen readers which page this is. Focus moves back to the page itself
 * rather than onto the heading, so browsers don't draw a text caret in the heading.
 */
export function focusHeading(root) {
  const h = root.querySelector('h1');
  if (h) announce(h.textContent.trim());
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
}

export function announce(text) {
  const el = document.getElementById('announcer');
  if (!el) return;
  el.textContent = '';
  setTimeout(() => (el.textContent = text), 60);
}

// ---------- Icons (simple stroke icons drawn for this site) ----------
const P = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  alert: '<path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/>',
  offline: '<path d="m3 3 18 18M8.5 16.4a5 5 0 0 1 6.2-.6M5 12.9a10 10 0 0 1 4.2-2.6M14.6 10.3A10 10 0 0 1 19 12.9M2 9a15 15 0 0 1 4.3-2.7M10.7 5.1A15 15 0 0 1 22 9M12 20h.01"/>',
  saved: '<path d="M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19.5 10 4 4 0 0 1 18 18z"/><path d="m9.5 13.5 2 2 3.5-3.5"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.3-4.9M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9M20 20v-4h-4"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  print: '<path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><path d="M7 14h10v7H7z"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  live: '<circle cx="12" cy="12" r="2.5"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2"/>',
  trophy: '<path d="M8 4h8v6a4 4 0 0 1-8 0zM8 6H4v1a4 4 0 0 0 4 4M16 6h4v1a4 4 0 0 1-4 4M12 14v4M8 21h8M9.5 18h5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.6A6.5 6.5 0 0 1 21.5 20"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  logout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l-5-5 5-5M5 12h11"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.6 3.5M6.6 6.6C3.6 8.4 2 12 2 12s3.5 7 10 7a9.8 9.8 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  door: '<path d="M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17M3 21h18M14 12h.01"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  dots: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
};
export const icon = (name, cls = '') =>
  raw(
    `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[name] || ''}</svg>`
  );

/** A password input with a show/hide button. */
export function passwordField({ id, name, autocomplete = 'current-password', attrs = '' }) {
  return html`<div class="pw">
    <input class="input" id="${id}" name="${name}" type="password" autocomplete="${autocomplete}" ${raw(attrs)}>
    <button type="button" class="icon-btn" data-pw-toggle="${id}" aria-label="Show password" aria-pressed="false">${icon('eye')}</button>
  </div>`;
}

document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-pw-toggle]');
  if (!b) return;
  const input = document.getElementById(b.dataset.pwToggle);
  if (!input) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.setAttribute('aria-pressed', String(show));
  b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  b.innerHTML = icon(show ? 'eyeOff' : 'eye').toString();
  input.focus();
});

// ---------- Toasts ----------
export function toast(message, kind = '') {
  const box = document.getElementById('toasts');
  if (!box) return;
  const t = document.createElement('div');
  t.className = 'toast' + (kind ? ' toast-' + kind : '');
  if (kind === 'bad') t.setAttribute('role', 'alert');
  t.textContent = message;
  box.append(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 300);
  }, kind === 'bad' ? 6500 : 3200);
}

// ---------- Dialogs ----------
let dialogSeq = 0;

/**
 * Opens a modal dialog. Resolves with {value, data, form} for the button pressed, or null if dismissed.
 * actions: [{label, value, kind, novalidate}]; the first non-cancel action is the default for Enter.
 * onAction(value, data, form): optional; return false to keep the dialog open, throw to show the error inside it.
 */
export function openDialog({ title, subtitle = '', body, actions = [], wide = false, drawer = false, onAction, onOpen, className = '' }) {
  return new Promise((resolve) => {
    const id = 'dlg' + ++dialogSeq;
    const d = document.createElement('dialog');
    d.className = ['dlg', wide && 'dlg-wide', drawer && 'dlg-drawer', className].filter(Boolean).join(' ');
    d.setAttribute('aria-labelledby', id + '-t');
    const prev = document.activeElement;
    d.innerHTML = flat(html`<form class="dlg-form" method="dialog" novalidate>
      <div class="dlg-head">
        <div><h2 id="${id}-t">${title}</h2>${subtitle ? html`<p class="dlg-sub">${subtitle}</p>` : ''}</div>
        <button type="button" class="icon-btn" data-dlg-close aria-label="Close">${icon('x')}</button>
      </div>
      <div class="dlg-body">${body}</div>
      <div class="dlg-error notice notice-bad" role="alert" hidden></div>
      ${actions.length
        ? html`<div class="dlg-foot">${actions.map((a) =>
            a.spacer
              ? html`<span class="spacer"></span>`
              : html`<button type="submit" class="btn ${a.kind || 'btn-secondary'}" value="${a.value}" ${a.novalidate || a.value === 'cancel' ? 'formnovalidate' : ''} ${a.autofocus ? 'autofocus' : ''}>${a.icon ? icon(a.icon) : ''}${a.label}</button>`
          )}</div>`
        : ''}
    </form>`);
    document.body.append(d);
    const form = d.querySelector('form');
    const errBox = d.querySelector('.dlg-error');
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      d.close();
      d.remove();
      if (prev && document.contains(prev)) prev.focus({ preventScroll: true });
      resolve(result);
    };
    d.querySelector('[data-dlg-close]').addEventListener('click', () => finish(null));
    d.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish(null);
    });
    d.addEventListener('click', (e) => {
      if (e.target === d) finish(null); // click on the backdrop
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const value = e.submitter?.value || actions.find((a) => a.value && a.value !== 'cancel' && !a.spacer)?.value || 'ok';
      if (value === 'cancel') return finish(null);
      const submitter = e.submitter;
      if (!submitter?.hasAttribute('formnovalidate') && !form.reportValidity()) return;
      const data = Object.fromEntries(new FormData(form));
      if (onAction) {
        errBox.hidden = true;
        const buttons = [...form.querySelectorAll('.dlg-foot button')];
        buttons.forEach((b) => (b.disabled = true));
        try {
          const keep = await onAction(value, data, form, d);
          if (keep === false) {
            buttons.forEach((b) => (b.disabled = false));
            return;
          }
        } catch (err) {
          errBox.textContent = err?.message || String(err);
          errBox.hidden = false;
          buttons.forEach((b) => (b.disabled = false));
          return;
        }
      }
      finish({ value, data, form });
    });
    d.showModal();
    const auto = d.querySelector('[autofocus]') || d.querySelector('.dlg-body input:not([type=hidden]), .dlg-body select, .dlg-body textarea');
    if (auto) auto.focus();
    if (onOpen) onOpen(d, form);
  });
}

export async function confirmDialog(message, { title = 'Are you sure?', ok = 'Confirm', danger = false, body } = {}) {
  const r = await openDialog({
    title,
    body: body || html`<p>${message}</p>`,
    actions: [
      { label: 'Cancel', value: 'cancel' },
      { label: ok, value: 'ok', kind: danger ? 'btn-danger' : 'btn-primary', autofocus: !danger },
    ],
  });
  return r?.value === 'ok';
}

// ---------- Formatting ----------
export function fmtTime(hhmm) {
  if (!hhmm) return '';
  const [h, m] = String(hhmm).split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
export function fmtClock(when) {
  if (!when) return '';
  const d = new Date(when);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function fmtDateTime(when) {
  if (!when) return '';
  const d = new Date(when);
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
export function fmtDate(ymd) {
  if (!ymd) return '';
  const [y, m, d] = String(ymd).split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}
export function fmtAgo(ms) {
  if (!ms) return '';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : fmtDateTime(ms);
}
export const fmtScore = (n, d = 1) => (n == null || !Number.isFinite(n) ? '—' : n.toFixed(d));
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const formatCode = (c) => (c ? String(c).replace(/(.{4})(?=.)/g, '$1-') : '');
export const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
};
export const firstName = (n) => String(n || '').split(/\s+/)[0];
export const shortName = (n) => {
  const p = String(n || '').trim().split(/\s+/);
  return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || '';
};

// ---------- Files and clipboard ----------
export function download(filename, text, type = 'text/csv') {
  const blob = new Blob([text], { type: type + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.dataset.native = '';
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {}
    ta.remove();
    return ok;
  }
}

export const slug = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
