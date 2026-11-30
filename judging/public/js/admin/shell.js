// Admin app shell: sign-in, first-run setup, navigation, live data and page routing.
import { html, render, icon, passwordField, $, on, toast, focusHeading, fmtDate, fmtAgo, nowMinutes, confirmDialog } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { indexState, overdueCount } from './model.js';

const PAGES = [
  { key: 'home', label: 'Home', icon: 'home', load: () => import('./home.js') },
  { key: 'live', label: 'Live', icon: 'live', load: () => import('./live.js') },
  { key: 'results', label: 'Results', icon: 'trophy', load: () => import('./results.js') },
  { key: 'scores', label: 'Scores', icon: 'list', load: () => import('./scores.js') },
  { key: 'teams', label: 'Teams', icon: 'users', load: () => import('./teams.js') },
  { key: 'judges', label: 'Judges', icon: 'user', load: () => import('./judges.js') },
  { key: 'setup', label: 'Setup', icon: 'settings', load: () => import('./setup.js') },
  { key: 'export', label: 'Export', icon: 'download', load: () => import('./export.js') },
];

let root = null;
let navigate = null;
let me = null;
let st = null;
let ix = null;
let viewEvent = null; // null = the current event; otherwise an archived event id
let rev = -1;
let srev = -1;
let lastLoad = 0;
let lastDraw = 0;
let connected = true;
let poll = null;
let page = null; // {key, mod}
let pageAbort = null;
let shellAbort = null;
let pendingDraw = false;

export async function mount(el, ctx) {
  root = el;
  navigate = ctx.navigate;
  document.body.className = 'admin';
  const path = ctx.path.replace(/\/+$/, '') || '/admin';

  if (!me) {
    let s;
    try {
      s = await api('/admin/status');
    } catch (e) {
      return failScreen(e);
    }
    if (!s.admin) {
      teardownShell();
      return s.needsSetup ? setupScreen(s) : loginScreen();
    }
    me = s.admin;
  }
  if (!st) {
    try {
      await load();
    } catch (e) {
      if (e.status === 401) return signedOut();
      return failScreen(e);
    }
  }

  if (path.startsWith('/admin/print/')) {
    teardownShell();
    stopPolling();
    const mod = await import('./print.js');
    return mod.mount(root, ctxFor(), path);
  }

  const key = path.split('/')[2] || 'live'; // /admin opens Live; Home is one click away
  const def = PAGES.find((p) => p.key === key) || PAGES[0];
  ensureShell();
  if (page?.key !== def.key) {
    pageAbort?.abort();
    pageAbort = new AbortController();
    page = { key: def.key, label: def.label, mod: null };
    drawNav();
    render(main(), html`<div class="boot" role="status">Loading…</div>`);
    const mod = await def.load();
    page.mod = mod;
    drawPage();
    // Pages get a function rather than a snapshot, so handlers always see the latest data.
    mod.bind?.(main(), ctxFor, pageAbort.signal);
  } else {
    drawPage();
  }
  closeNav();
  if (ctx.focus) focusHeading(main());
  startPolling();
}

export function unmount() {
  stopPolling();
  teardownShell();
}

const main = () => document.getElementById('main');

// ---------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------

async function load() {
  const data = await api('/admin/state' + (viewEvent ? `?event=${viewEvent}` : ''));
  st = data;
  ix = indexState(st);
  rev = st.event.rev;
  srev = st.event.srev;
  lastLoad = Date.now();
  connected = true;
}

/** Folds in scores that changed since the last poll, without reloading everything. */
function mergeScores(list) {
  const byId = new Map(st.scores.map((s) => [s.id, s]));
  for (const s of list) byId.set(s.id, s);
  st.scores = [...byId.values()];
  ix = indexState(st);
}

function startPolling() {
  if (poll) return;
  poll = setInterval(tick, 4000);
  document.addEventListener('visibilitychange', onVisible);
}
function stopPolling() {
  clearInterval(poll);
  poll = null;
  document.removeEventListener('visibilitychange', onVisible);
}
function onVisible() {
  if (document.visibilityState === 'visible') tick();
}

async function tick() {
  if (document.hidden || !st || !page) return;
  try {
    const r = await api(`/admin/changes?since=${rev}&srev=${srev}${viewEvent ? `&event=${viewEvent}` : ''}`, { timeout: 8000 });
    connected = true;
    lastLoad = Date.now();
    if (r.full || r.activeEventId !== st.activeEventId) {
      await load();
      redraw();
    } else if (r.scores.length) {
      mergeScores(r.scores);
      rev = st.event.rev = r.rev;
      redraw();
    } else {
      rev = st.event.rev = r.rev;
      if (Date.now() - lastDraw > 30000) redraw(); // overdue flags depend on the clock
      else updateFreshness();
    }
  } catch (e) {
    if (e.status === 401) return signedOut();
    connected = false;
    updateFreshness();
  }
}

function isTyping() {
  const a = document.activeElement;
  const m = main();
  return !!a && !!m && m.contains(a) && (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(a.type)));
}

/** Re-draws the page with fresh data, unless someone is typing in it (then it waits until they leave the field). */
function redraw() {
  if (isTyping()) {
    pendingDraw = true;
    updateFreshness();
    return;
  }
  drawPage();
}

function updateFreshness() {
  for (const el of document.querySelectorAll('[data-fresh]')) {
    el.textContent = connected ? `Live · updated ${fmtAgo(lastLoad)}` : 'Connection lost · retrying';
    el.classList.toggle('st-bad', !connected);
  }
}

// ---------------------------------------------------------------------
// Context passed to pages
// ---------------------------------------------------------------------

function ctxFor() {
  return {
    st,
    ix,
    me,
    readOnly: !!st?.event.archived,
    q: new URLSearchParams(location.search),
    nm: nowMinutes(),
    navigate,
    rerender: drawPage,
    reload: async () => {
      await load();
      drawPage();
    },
    setQuery(obj) {
      const q = new URLSearchParams(location.search);
      for (const [k, v] of Object.entries(obj)) {
        if (v == null || v === '') q.delete(k);
        else q.set(k, v);
      }
      const s = q.toString();
      history.replaceState(null, '', location.pathname + (s ? '?' + s : ''));
      drawPage();
    },
    /** Calls the API and refreshes. Shows a toast on error and returns null. */
    async mutate(path, body = {}, { method = 'POST', ok } = {}) {
      try {
        const data = await api(path, { method, body });
        await load();
        drawPage();
        if (ok) toast(ok);
        return data || {};
      } catch (e) {
        if (e.status === 401) {
          signedOut();
          return null;
        }
        toast(e.message, 'bad');
        return null;
      }
    },
    /** Like mutate, but throws so a dialog can show the error. */
    async call(path, body = {}, { method = 'POST', ok } = {}) {
      const data = await api(path, { method, body });
      await load();
      drawPage();
      if (ok) toast(ok);
      return data || {};
    },
    async switchEvent(id) {
      viewEvent = id && id !== st.activeEventId ? id : null;
      await load();
      navigate('/admin/live');
    },
  };
}

// ---------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------

function ensureShell() {
  if (main() && $('#a-side', root)) return;
  shellAbort?.abort();
  shellAbort = new AbortController();
  render(
    root,
    html`<div class="a-app">
      <div class="a-scrim" data-a="close-nav"></div>
      <aside class="a-side" id="a-side" aria-label="Admin">
        <a class="brand" href="/admin/home"><span class="brand-text">Appertain Metro<small>Judging admin</small></span></a>
        <div class="a-event" id="a-event"></div>
        <nav class="a-nav" id="a-nav" aria-label="Sections"></nav>
        <div class="a-me" id="a-me"></div>
      </aside>
      <div class="a-body">
        <header class="a-top">
          <button class="icon-btn" type="button" data-a="open-nav" aria-label="Open menu" aria-controls="a-side" aria-expanded="false">${icon('menu')}</button>
          <span class="title" id="a-top-title"></span>
        </header>
        <main id="main" class="a-main" tabindex="-1"></main>
      </div>
    </div>`
  );
  const signal = shellAbort.signal;
  on(root, 'click', '[data-a=open-nav]', () => openNav(), signal);
  on(root, 'click', '[data-a=close-nav]', () => closeNav(), signal);
  on(root, 'click', '[data-a=logout]', () => logout(), signal);
  on(root, 'click', '[data-a=view-current]', () => ctxFor().switchEvent(null), signal);
  root.addEventListener(
    'focusout',
    () => {
      setTimeout(() => {
        if (pendingDraw && !isTyping()) drawPage();
      }, 0);
    },
    { signal }
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && $('#a-side', root)?.classList.contains('open')) closeNav(true);
    },
    { signal }
  );
}

function teardownShell() {
  shellAbort?.abort();
  shellAbort = null;
  pageAbort?.abort();
  pageAbort = null;
  page = null;
}

function openNav() {
  $('#a-side', root).classList.add('open');
  $('.a-scrim', root).classList.add('open');
  $('[data-a=open-nav]', root).setAttribute('aria-expanded', 'true');
  $('#a-nav a', root)?.focus();
}
function closeNav(returnFocus = false) {
  const side = $('#a-side', root);
  if (!side?.classList.contains('open')) return;
  side.classList.remove('open');
  $('.a-scrim', root).classList.remove('open');
  const b = $('[data-a=open-nav]', root);
  b.setAttribute('aria-expanded', 'false');
  if (returnFocus) b.focus();
}

function drawNav() {
  const nav = $('#a-nav', root);
  if (!nav) return;
  const overdue = st.event.archived ? 0 : overdueCount(st, ix, nowMinutes());
  render(
    nav,
    PAGES.map(
      (p) => html`<a href="/admin/${p.key}" ${page?.key === p.key ? html`aria-current="page"` : ''} data-fk="nav-${p.key}">
        ${icon(p.icon)}<span>${p.label}</span>
        ${p.key === 'live' && overdue ? html`<span class="badge" aria-label="${overdue} overdue">${overdue}</span>` : ''}
      </a>`
    )
  );
  const ev = st.event;
  render(
    $('#a-event', root),
    html`<b>${ev.name}</b>
      ${ev.date ? html`<span class="muted">${fmtDate(ev.date)}</span>` : html`<span class="muted">Date not set</span>`}
      <div class="row">
        ${ev.archived
          ? html`<span class="tag tag-warn">Archived</span>`
          : ev.published
            ? html`<span class="tag tag-ok">${icon('check', 'ic-sm')}Winners published</span>`
            : html`<span class="tag">Results private</span>`}
      </div>`
  );
  render(
    $('#a-me', root),
    html`<span class="grow"><b>${me.name}</b><span>${me.email}</span></span>
      <button class="icon-btn" type="button" data-a="logout" aria-label="Sign out" title="Sign out">${icon('logout')}</button>`
  );
  const t = $('#a-top-title', root);
  if (t) t.textContent = page?.label || '';
}

function drawPage() {
  if (!page?.mod || !st) return;
  pendingDraw = false;
  lastDraw = Date.now();
  const c = ctxFor();
  render(
    main(),
    html`${st.event.archived
        ? html`<div class="archived-bar">${icon('lock')}<span>You're viewing ${st.event.name}, an archived event. It's read-only.</span><button type="button" class="link-btn" data-a="view-current">Back to the current event</button></div>`
        : ''}
      ${page.mod.view(c)}`
  );
  document.title = `${page.label} · Judging admin`;
  drawNav();
  updateFreshness();
}

// ---------------------------------------------------------------------
// Sign in, first-run setup, errors
// ---------------------------------------------------------------------

function authCard(inner) {
  render(
    root,
    html`<main id="main" class="login" tabindex="-1"><div class="login-card">
      <span class="brand"><span class="brand-text">Appertain Metro<small>Judging admin</small></span></span>
      ${inner}
    </div></main>`
  );
}

function loginScreen(message = '') {
  document.title = 'Admin sign-in · Judging';
  authCard(html`<h1>Admin sign-in</h1>
    <p class="lead">For the organizing team. Judges use their own code on the <a href="/">judge sign-in</a>.</p>
    ${message ? html`<div class="notice notice-accent" style="margin-bottom:16px">${icon('info')}<span>${message}</span></div>` : ''}
    <form id="admin-login" novalidate>
      <div class="field"><label class="label" for="a-email">Email</label><input class="input" id="a-email" name="email" type="email" autocomplete="username" required></div>
      <div class="field"><label class="label" for="a-pass">Password</label>${passwordField({ id: "a-pass", name: "password", attrs: "required" })}</div>
      <p class="field-error" id="a-err" role="alert"></p>
      <button class="btn btn-primary btn-lg btn-block mt-2" type="submit">Sign in</button>
    </form>`);
  const form = $('#admin-login', root);
  $('#a-email', form).focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button', form);
    btn.disabled = true;
    try {
      await api('/admin/login', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
      me = null;
      st = null;
      await mount(root, { path: location.pathname, navigate, focus: true });
    } catch (err) {
      $('#a-err', form).textContent = err.message;
      btn.disabled = false;
    }
  });
}

function setupScreen(s) {
  document.title = 'Set up · Judging admin';
  authCard(html`<h1>Set up the judging site</h1>
    <p class="lead">Create the first admin account. You'll add the rest of the team after this.</p>
    ${!s.setupConfigured
      ? html`<div class="notice notice-bad" style="margin-bottom:16px">${icon('alert')}<span>The <b>SETUP_CODE</b> secret isn't set on the server yet. Follow the README, then reload this page.</span></div>`
      : ''}
    <form id="admin-setup" novalidate>
      <div class="field"><label class="label" for="s-code">Setup code</label><input class="input" id="s-code" name="setupCode" autocomplete="off" required>
        <p class="help">The SETUP_CODE you chose when deploying.</p></div>
      <div class="field"><label class="label" for="s-name">Your name</label><input class="input" id="s-name" name="name" autocomplete="name" required></div>
      <div class="field"><label class="label" for="s-email">Email</label><input class="input" id="s-email" name="email" type="email" autocomplete="username" required></div>
      <div class="field"><label class="label" for="s-pass">Password</label>${passwordField({ id: "s-pass", name: "password", autocomplete: "new-password", attrs: "minlength=10 required" })}
        <p class="help">At least 10 characters.</p></div>
      <p class="field-error" id="s-err" role="alert"></p>
      <button class="btn btn-primary btn-lg btn-block mt-2" type="submit">Create admin account</button>
    </form>`);
  const form = $('#admin-setup', root);
  $('#s-code', form).focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button', form);
    btn.disabled = true;
    try {
      await api('/admin/setup', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
      me = null;
      st = null;
      await mount(root, { path: '/admin/live', navigate, focus: true });
      history.replaceState(null, '', '/admin/live');
    } catch (err) {
      $('#s-err', form).textContent = err.message;
      btn.disabled = false;
    }
  });
}

function failScreen(e) {
  authCard(html`<h1>Can't load the admin</h1>
    <p class="lead">${e.message}</p>
    <button class="btn btn-primary" type="button" id="retry">Try again</button>`);
  $('#retry', root).addEventListener('click', () => mount(root, { path: location.pathname, navigate }));
}

function signedOut() {
  me = null;
  st = null;
  stopPolling();
  teardownShell();
  loginScreen('Your session ended. Sign in again.');
}

async function logout() {
  if (!(await confirmDialog('You will need your email and password to get back in.', { title: 'Sign out?', ok: 'Sign out' }))) return;
  try {
    await api('/admin/logout', { method: 'POST', body: {} });
  } catch {}
  me = null;
  st = null;
  viewEvent = null;
  stopPolling();
  teardownShell();
  loginScreen('Signed out.');
}
