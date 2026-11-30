// Judge app: sign in, my room, scoring form, and (for head judges) room scores.
import {
  html,
  render,
  icon,
  $,
  $$,
  on,
  toast,
  openDialog,
  confirmDialog,
  fmtTime,
  fmtClock,
  nowMinutes,
  formatCode,
  announce,
  focusHeading,
  firstName,
  shortName,
} from '../lib/ui.js';
import { api } from '../lib/api.js';
import { scoreTotal, toMinutes, fromMinutes } from '../lib/scoring.js';
import * as store from './store.js';
import { guideView } from '../guide.js';

let root = null;
let navigate = null;
let route = { name: 'home' };
let unsub = null;
let clock = null;
let events = null; // AbortController for this mount's listeners
let selectedRound = null;
let wasOffline = false;
let scoreState = { locked: null };
let publicInfo = null;

const INFO_KEY = 'amj.public';

export async function mount(el, ctx) {
  root = el;
  navigate = ctx.navigate;
  document.body.className = 'judge';
  if (!events) {
    events = new AbortController();
    bind(events.signal);
  }
  store.start();
  if (!unsub) unsub = store.subscribe(onStore);
  if (!clock) clock = setInterval(() => route.name === 'home' && store.state.me && draw(), 30000);

  const m = ctx.path.match(/^\/j\/([^/]+)\/?$/);
  if (m) return codeLogin(decodeURIComponent(m[1]));
  route = parse(ctx.path);

  if (!store.state.me) {
    if (store.loadLocal()) {
      store.refresh().catch(() => {});
    } else {
      render(root, html`<div class="boot" role="status">Loading…</div>`);
      try {
        await store.refresh();
      } catch {
        /* handled below */
      }
      if (!store.state.me) {
        return showLogin(store.state.sync.offline ? "You're offline. Connect to wifi or data to sign in." : '');
      }
    }
  }
  draw();
  if (ctx.focus) focusHeading(root);
}

export function unmount() {
  unsub?.();
  unsub = null;
  clearInterval(clock);
  clock = null;
  events?.abort();
  events = null;
}

function parse(path) {
  let m = path.match(/^\/score\/(\d+)\/(\d+)\/?$/);
  if (m) return { name: 'score', roundId: Number(m[1]), teamId: Number(m[2]) };
  m = path.match(/^\/room\/(\d+)\/?$/);
  if (m) return { name: 'room', roundId: Number(m[1]) };
  if (/^\/home\/?$/.test(path)) return { name: 'guide' };
  return { name: 'home' };
}

const eventName = () => store.state.me?.event?.name || publicInfo?.name || 'Appertain Metro';
const findAssignment = (roundId) => store.state.me?.assignments.find((a) => a.round.id === roundId);
const scoreHref = (a, s) => `/score/${a.round.id}/${s.teamId}`;
const hasContent = (d) => d && (Object.keys(d.vals || {}).length || d.comment || d.note || d.speaker);

function onStore(st) {
  if (st.needsLogin && route.name !== 'login') {
    showLogin('Your sign-in has expired. Enter your code again. Your scores are still saved on this phone.');
    return;
  }
  const off = st.sync.offline;
  if (off !== wasOffline) {
    announce(off ? "You're offline. Keep going: scores are saved on this phone." : st.sync.pending ? 'Back online. Sending your scores.' : 'Back online.');
    wasOffline = off;
  }
  if (!st.me || route.name === 'login') return;
  if (route.name === 'score') {
    const d = store.draft(route.roundId, route.teamId);
    const locked = d?.status === 'submitted';
    if (locked !== scoreState.locked || (locked && !!d?.dirty !== scoreState.pending)) return drawScore();
    if (d && !d.dirty && !formMatches(d) && !isTyping()) return drawScore();
    return updateScoreChrome();
  }
  if (!isTyping()) draw();
}

function isTyping() {
  const a = document.activeElement;
  return !!a && root.contains(a) && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type === 'text'));
}

function draw() {
  if (route.name === 'score') return drawScore();
  if (route.name === 'room') {
    document.title = 'Room scores · Judging';
    return render(root, roomView());
  }
  if (route.name === 'guide') {
    document.title = 'Home · Judging';
    const me = store.state.me;
    return render(
      root,
      html`${topBar()}${navTabs('guide')}<main id="main" class="j-main guide" tabindex="-1">${guideView({ name: me.judge.name, event: me.event, rubric: me.rubric, assignments: me.assignments })}</main>`
    );
  }
  document.title = 'My room · Judging';
  render(root, homeView());
}

// ---------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------

function syncBadge() {
  const s = store.state.sync;
  let cls = 'sync-ok';
  let ic = 'saved';
  let text = 'Saved';
  if (s.offline) {
    cls = 'sync-off';
    ic = 'offline';
    text = s.pending ? `Offline · ${s.pending} to send` : 'Offline';
  } else if (s.pending || s.saving) {
    cls = 'sync-busy';
    ic = 'sync';
    text = 'Saving…';
  }
  return html`<span class="sync ${cls}" id="sync-badge">${icon(ic)}<span>${text}</span></span>`;
}

function navTabs(active) {
  return html`<nav class="j-tabs" aria-label="Judging">
    <a href="/home" ${active === 'guide' ? html`aria-current="page"` : ''}>${icon('home')}Home</a>
    <a href="/" ${active === 'home' ? html`aria-current="page"` : ''}>${icon('door')}My room</a>
  </nav>`;
}

function topBar(back) {
  return html`<header class="j-bar">
    ${back
      ? html`<a class="back" href="${back.href}">${icon('left')}<span>${back.label}</span></a>`
      : html`<a class="brand" href="/home" aria-label="${eventName()} judging: Home"><span class="brand-text">${eventName()}<small>Judging</small></span></a>`}
    <div class="j-bar-right">
      ${syncBadge()}
      <button class="icon-btn" type="button" data-j="menu" aria-label="Your account and help">${icon('user')}</button>
    </div>
  </header>`;
}

function offlineNote() {
  const s = store.state.sync;
  if (!s.offline) return '';
  return html`<div class="notice notice-bad mt-0" style="margin-bottom:16px">${icon('offline')}<span><b>You're offline.</b> Keep scoring. Everything is saved on this phone and sends by itself when you reconnect.</span></div>`;
}

function helpFoot() {
  const t = store.state.me?.event?.settings?.helpText;
  return t ? html`<p class="help-foot">${t}</p>` : '';
}

// ---------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------

function loadPublicInfo() {
  try {
    publicInfo = JSON.parse(localStorage.getItem(INFO_KEY) || 'null');
  } catch {}
  api('/public/info')
    .then((info) => {
      publicInfo = info;
      localStorage.setItem(INFO_KEY, JSON.stringify(info));
      const el = $('#login-event');
      if (el) el.textContent = info.name;
    })
    .catch(() => {});
}

function showLogin(message = '', code = '') {
  route = { name: 'login' };
  document.title = 'Sign in · Judging';
  if (!publicInfo) loadPublicInfo();
  render(
    root,
    html`<main id="main" class="login" tabindex="-1">
      <div class="login-card">
        <span class="brand"><span class="brand-text"><span id="login-event">${eventName()}</span><small>Judging</small></span></span>
        <h1>Sign in to judge</h1>
        <p class="lead">Enter the code from your judge card or invite email.</p>
        ${message ? html`<div class="notice notice-accent" style="margin-bottom:16px">${icon('info')}<span>${message}</span></div>` : ''}
        <form id="login-form" novalidate>
          <label class="label" for="code">Access code</label>
          <input id="code" name="code" class="input input-code" value="${formatCode(code)}" autocomplete="off" autocapitalize="characters"
            autocorrect="off" spellcheck="false" maxlength="11" placeholder="ABCD-2345" required aria-describedby="code-err">
          <p id="code-err" class="field-error" role="alert"></p>
          <button class="btn btn-primary btn-lg btn-block mt-3" type="submit">Sign in</button>
        </form>
        <p class="login-foot">No code? Ask an organizer.</p>
        <div class="login-admin"><span>Organizer?</span><a class="btn btn-secondary btn-block" href="/admin">Go to the admin panel${icon("arrowRight")}</a></div>
      </div>
    </main>`
  );
  $('#code', root)?.focus();
}

async function doLogin(form) {
  const input = $('#code', form);
  const err = $('#code-err', form);
  const btn = $('button[type=submit]', form);
  const code = input.value.replace(/[^a-z0-9]/gi, '');
  if (code.length < 6) {
    err.textContent = 'Enter the full code. It has 8 letters and numbers.';
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Signing in…';
  try {
    await store.login(code);
    await store.refresh();
    if (!store.state.me) throw new Error("Signed in, but your room couldn't load. Check your connection.");
    route = { name: 'home' };
    if (location.pathname !== '/') history.replaceState(null, '', '/');
    draw();
    focusHeading(root);
  } catch (e) {
    err.textContent = e.message;
    input.setAttribute('aria-invalid', 'true');
    btn.disabled = false;
    btn.textContent = 'Sign in';
    input.focus();
  }
}

async function codeLogin(code) {
  // Take the code out of the address bar and history straight away.
  history.replaceState(null, '', '/');
  route = { name: 'home' };
  render(root, html`<div class="boot" role="status">Signing you in…</div>`);
  try {
    await store.login(code);
    await store.refresh();
    if (!store.state.me) throw new Error("Your room couldn't load. Check your connection and try again.");
    draw();
    focusHeading(root);
  } catch (e) {
    showLogin(e.offline ? "You're offline. Connect to wifi or data, then sign in." : e.message, code);
  }
}

// ---------------------------------------------------------------------
// Home: my room
// ---------------------------------------------------------------------

function slotInfo(a) {
  const set = store.state.me.event.settings;
  const nm = nowMinutes();
  const len = set.slotMinutes || 15;
  const grace = set.graceMinutes ?? 10;
  return a.slots.map((s) => {
    const d = store.draft(a.round.id, s.teamId);
    const start = toMinutes(s.start);
    const phase = start == null ? 'none' : nm < start ? 'upcoming' : nm < start + len ? 'now' : 'past';
    const status = s.conflict
      ? 'recused'
      : d?.status === 'submitted'
        ? d.dirty
          ? 'pending'
          : 'submitted'
        : hasContent(d)
          ? 'draft'
          : 'none';
    const overdue = a.round.status === 'open' && start != null && (status === 'none' || status === 'draft') && nm > start + len + grace;
    return { s, d, start, end: start == null ? null : start + len, phase, status, overdue, error: d?.error || '' };
  });
}

function statusLabel(x) {
  if (x.error && x.status !== 'submitted') return html`<span class="st st-bad">${icon('alert')}Not sent</span>`;
  switch (x.status) {
    case 'submitted':
      return html`<span class="st st-ok">${icon('check')}Submitted</span>`;
    case 'pending':
      return html`<span class="st st-warn">${icon('sync')}${store.state.sync.offline ? 'Saved on phone' : 'Sending…'}</span>`;
    case 'recused':
      return html`<span class="st st-muted">Recused</span>`;
    case 'draft':
      return x.overdue ? html`<span class="st st-bad">${icon('alert')}Finish</span>` : html`<span class="st st-warn">${icon('edit')}Draft</span>`;
    default:
      if (x.overdue) return html`<span class="st st-bad">${icon('alert')}Not scored</span>`;
      return html`<span class="st st-muted">${x.phase === 'upcoming' ? 'Upcoming' : 'Not started'}</span>${icon('right', 'ic-sm muted')}`;
  }
}

function hero(a, info) {
  if (a.round.status === 'closed') {
    return html`<div class="notice" style="margin-bottom:18px">${icon('lock')}<span><b>${a.round.name} is closed.</b> You can review your scores but not change them.</span></div>`;
  }
  const scorable = info.filter((x) => x.status !== 'recused');
  const done = scorable.filter((x) => x.status === 'submitted' || x.status === 'pending').length;
  if (scorable.length && done === scorable.length) {
    return html`<section class="hero hero-done" aria-label="Progress">
      <p class="overline">${icon('check', 'ic-sm')}All done</p>
      <h2>All ${scorable.length} teams submitted</h2>
      <p class="hero-sub">Thank you. You can still open any team to review your score.</p>
    </section>`;
  }
  const now = info.find((x) => x.phase === 'now');
  if (now) {
    if (now.status === 'recused') {
      return html`<section class="hero hero-next" aria-label="Presenting now">
        <p class="overline">Presenting now · until ${fmtTime(fromMinutes(now.end))}</p>
        <h2>${now.s.name}</h2>
        <p class="hero-sub muted">You're recused from this team, so sit this one out.</p>
      </section>`;
    }
    const sub = now.status === 'submitted' || now.status === 'pending';
    return html`<section class="hero hero-now" aria-label="Presenting now">
      <p class="overline"><span class="live-dot" aria-hidden="true"></span>Presenting now · ${fmtTime(now.s.start)}–${fmtTime(fromMinutes(now.end))}</p>
      <h2>${now.s.name}</h2>
      ${now.s.school ? html`<p class="hero-sub">${now.s.school}</p>` : ''}
      <a class="btn btn-dark btn-lg btn-block" href="${scoreHref(a, now.s)}" data-fk="hero">
        ${sub ? html`${icon('check')}Submitted · review` : html`Score ${now.s.name}${icon('arrowRight')}`}
      </a>
    </section>`;
  }
  const late = scorable.filter((x) => x.overdue);
  const next = late[0] || info.find((x) => x.phase === 'upcoming' && x.status !== 'recused') || scorable.find((x) => x.status !== 'submitted' && x.status !== 'pending');
  if (!next) return '';
  const label = next.overdue ? 'Still to score' : next.phase === 'upcoming' ? `Up next${next.s.start ? ' · ' + fmtTime(next.s.start) : ''}` : 'Next to score';
  return html`<section class="hero hero-next" aria-label="${label}">
    <p class="overline" style="${next.overdue ? 'color:var(--danger)' : ''}">${label}</p>
    <h2>${next.s.name}</h2>
    ${next.s.school ? html`<p class="hero-sub muted">${next.s.school}</p>` : ''}
    <a class="btn ${next.overdue ? 'btn-primary' : 'btn-secondary'} btn-block" href="${scoreHref(a, next.s)}" data-fk="hero">${next.status === 'draft' ? 'Finish scoring' : 'Open scoresheet'}</a>
  </section>`;
}

function laterList(list) {
  return html`<section class="later" aria-label="Later today">
    <h2 class="overline">Later today</h2>
    <ul>${list.map((a) => html`<li><b>${a.round.name}</b> · ${a.room ? html`${a.room.name}${a.room.location ? ' · ' + a.room.location : ''}` : 'Scoring panel'}</li>`)}</ul>
  </section>`;
}

function homeView() {
  const me = store.state.me;
  const visible = me.assignments.filter((a) => a.round.status !== 'hidden');
  const later = me.assignments.filter((a) => a.round.status === 'hidden');
  if (!visible.length) {
    return html`${topBar()}${navTabs('home')}
      <main id="main" class="j-main" tabindex="-1">
        ${offlineNote()}
        <p class="overline">Hi ${firstName(me.judge.name)}</p>
        <h1 class="mt-1">No round is open yet</h1>
        <p class="sub mt-2">Your teams will show up here as soon as the organizers open your round. Keep this page open.</p>
        ${later.length ? laterList(later) : html`<div class="notice mt-4">${icon('info')}<span>You don't have an assignment yet. Check in with an organizer.</span></div>`}
        ${helpFoot()}
      </main>`;
  }
  const a = visible.find((x) => x.round.id === selectedRound) || visible.find((x) => x.round.status === 'open') || visible[0];
  selectedRound = a.round.id;
  const info = slotInfo(a);
  const scorable = info.filter((x) => x.status !== 'recused');
  const done = scorable.filter((x) => x.status === 'submitted' || x.status === 'pending').length;
  const pct = scorable.length ? Math.round((done / scorable.length) * 100) : 0;
  const title = a.room ? a.room.name : a.round.name;
  const meta = a.room ? [a.round.name, a.room.location].filter(Boolean).join(' · ') : a.round.kind === 'finals' ? 'Finals panel' : 'Scoring panel';

  return html`${topBar()}${navTabs('home')}
    <main id="main" class="j-main" tabindex="-1">
      ${offlineNote()}
      ${visible.length > 1
        ? html`<div class="assign-tabs"><div class="seg" role="group" aria-label="Your assignments">
            ${visible.map((x) => html`<button type="button" data-j="tab" data-round="${x.round.id}" aria-pressed="${x.round.id === a.round.id}" data-fk="tab${x.round.id}">${x.round.name}</button>`)}
          </div></div>`
        : ''}
      <header class="room-head">
        <p class="overline">${a.round.status === 'open' ? 'Now judging' : a.round.name}</p>
        <h1>${title}</h1>
        <p class="meta">${meta}</p>
        ${a.panel.length ? html`<p class="panel">With ${a.panel.join(', ')}</p>` : ''}
        ${scorable.length
          ? html`<div class="progress-row"><div class="progress" role="progressbar" aria-label="Teams submitted" aria-valuemin="0" aria-valuemax="${scorable.length}" aria-valuenow="${done}"><span style="width:${pct}%"></span></div><span class="tabular">${done} of ${scorable.length} submitted</span></div>`
          : ''}
      </header>
      ${hero(a, info)}
      <div class="list-title"><h2>${a.room ? 'Teams in ' + a.room.name : 'Teams to score'}</h2>${a.slots.some((s) => s.start) ? html`<span class="muted small">In time order</span>` : ''}</div>
      ${info.length
        ? html`<ol class="team-list">
            ${info.map((x) => {
              const cls = ['team-row', x.phase === 'now' && 'is-now', x.status === 'recused' && 'is-recused', !x.s.start && 'no-time'].filter(Boolean).join(' ');
              const inner = html`${x.s.start ? html`<span class="time">${fmtTime(x.s.start)}</span>` : ''}
                <span class="grow"><span class="tname">${x.s.name}</span><span class="tsub">${x.phase === 'now' ? 'Presenting now' : x.s.school || ''}</span></span>
                <span class="row" style="gap:4px">${statusLabel(x)}</span>`;
              return html`<li>${x.status === 'recused' ? html`<div class="${cls}">${inner}</div>` : html`<a class="${cls}" href="${scoreHref(a, x.s)}" data-fk="t${x.s.teamId}">${inner}</a>`}</li>`;
            })}
          </ol>`
        : html`<div class="card empty"><h3>No teams yet</h3><p>The organizers haven't added teams to ${title}.</p></div>`}
      ${a.roomScores
        ? a.roomScores.ready
          ? html`<a class="btn btn-secondary btn-block mt-4" href="/room/${a.round.id}">${icon('eye')}Room scores (head judge)</a>`
          : html`<p class="help mt-4 row">${icon('lock', 'ic-sm')}Room scores unlock for you once all ${a.roomScores.expected} scores in ${title} are in (${a.roomScores.done} so far).</p>`
        : ''}
      ${later.length ? laterList(later) : ''}
      ${helpFoot()}
    </main>`;
}

// ---------------------------------------------------------------------
// Scoring form
// ---------------------------------------------------------------------

function range(min, max) {
  const out = [];
  for (let n = min; n <= max; n++) out.push(n);
  return out;
}

function nextTeam(a, teamId) {
  const info = slotInfo(a);
  const i = info.findIndex((x) => x.s.teamId === teamId);
  const after = [...info.slice(i + 1), ...info.slice(0, Math.max(0, i))];
  return after.find((x) => x.status !== 'recused' && x.status !== 'submitted' && x.status !== 'pending') || null;
}

function scoreView(a, s, d) {
  const form = a.form;
  const crit = form?.criteria || [];
  const locked = d?.status === 'submitted';
  const closed = a.round.status === 'closed';
  const disabled = locked || closed;
  const vals = d?.vals || {};
  const backLabel = a.room ? a.room.name : a.round.name;
  const min = Math.min(...crit.map((c) => c.min ?? 1));
  const max = Math.max(...crit.map((c) => c.max ?? 10));
  const next = locked ? nextTeam(a, s.teamId) : null;

  return html`${topBar({ href: '/', label: backLabel })}
    <main id="main" class="j-main has-bar" tabindex="-1">
      ${offlineNote()}
      <header class="score-head">
        <p class="overline">${[a.round.name, s.start ? fmtTime(s.start) : '', a.room?.name].filter(Boolean).join(' · ')}</p>
        <h1>${s.name}</h1>
        ${s.school ? html`<p class="sub">${s.school}</p>` : ''}
        ${s.members.length ? html`<p class="members">${s.members.join(' · ')}</p>` : ''}
      </header>
      ${s.link
        ? html`<a class="btn btn-secondary btn-block mt-3" href="${s.link}" target="_blank" rel="noopener noreferrer">${icon('external')}Open ${a.round.kind === 'spotlight' ? 'Spotlight video' : 'submission'}</a>`
        : ''}
      ${locked ? lockedCard(d, next, a) : ''}
      ${closed && !locked ? html`<div class="notice mt-4">${icon('lock')}<span><b>${a.round.name} is closed.</b> Ask an organizer if you still need to score this team.</span></div>` : ''}
      ${d?.error && !locked ? html`<div class="notice notice-bad mt-4" id="score-error">${icon('alert')}<span><b>Not sent yet.</b> ${d.error} It's saved on this phone.</span></div>` : ''}
      ${d?.notice === 'locked' ? html`<div class="notice notice-accent mt-4">${icon('info')}<span>An organizer locked this score, so it shows the saved version.</span></div>` : ''}

      <form id="score-form" novalidate data-round="${a.round.id}" data-team="${s.teamId}">
        ${crit.length ? html`<p class="scale-key">Score each from ${min} (weak) to ${max} (outstanding).</p>` : html`<div class="notice mt-4">This round has no scoring form yet. Tell an organizer.</div>`}
        ${crit.map((c) => {
          const vs = range(c.min ?? 1, c.max ?? 10);
          return html`<fieldset class="crit" id="crit-${c.key}" ${disabled ? 'disabled' : ''} ${c.hint ? html`aria-describedby="hint-${c.key}"` : ''}>
            <legend><span class="crit-name">${c.name}</span><span class="crit-w">${c.weight}%</span></legend>
            ${c.hint ? html`<p class="crit-hint" id="hint-${c.key}">${c.hint}</p>` : ''}
            ${vs.length <= 12
              ? html`<div class="scale">${vs.map((n) => html`<label><input type="radio" name="c:${c.key}" value="${n}" ${vals[c.key] === n ? 'checked' : ''} data-fk="${c.key}-${n}"><span>${n}</span></label>`)}</div>`
              : html`<select class="input" name="c:${c.key}" aria-label="${c.name} score" data-fk="${c.key}"><option value="">Choose…</option>${vs.map((n) => html`<option value="${n}" ${vals[c.key] === n ? 'selected' : ''}>${n}</option>`)}</select>`}
            <p class="crit-missing" hidden>${icon('alert', 'ic-sm')}Needs a score</p>
          </fieldset>`;
        })}
        <div class="fields">
          <div class="field">
            <label class="label" for="f-comment">Feedback for the team <span class="opt">Optional</span></label>
            <textarea id="f-comment" class="input" name="comment" rows="3" maxlength="3000" aria-describedby="f-comment-help" ${disabled ? 'disabled' : ''}>${d?.comment || ''}</textarea>
            <p class="help" id="f-comment-help">The team sees this after the event.</p>
          </div>
          <div class="field">
            <label class="label" for="f-note">Private note for organizers <span class="opt">Optional</span></label>
            <textarea id="f-note" class="input" name="note" rows="2" maxlength="3000" aria-describedby="f-note-help" ${disabled ? 'disabled' : ''}>${d?.note || ''}</textarea>
            <p class="help" id="f-note-help">Only organizers see this. It's never shown to the team.</p>
          </div>
          ${form?.speaker
            ? html`<fieldset class="speaker" ${disabled ? 'disabled' : ''}>
                <legend>Best Speaker</legend>
                <label class="check"><input type="checkbox" id="f-spk-on" ${d?.speaker ? 'checked' : ''}>Nominate someone from this team</label>
                ${s.members.length
                  ? html`<div class="chips" id="spk-list" ${d?.speaker ? '' : 'hidden'} role="radiogroup" aria-label="Who to nominate">
                      ${s.members.map((m) => html`<label class="chip"><input type="radio" name="speaker" value="${m}" ${d?.speaker === m ? 'checked' : ''} data-fk="spk-${m}"><span>${m}</span></label>`)}
                    </div>`
                  : html`<div id="spk-list" ${d?.speaker ? '' : 'hidden'} class="mt-2"><label class="label" for="f-spk">Student's name</label><input id="f-spk" class="input" name="speaker" value="${d?.speaker || ''}" maxlength="120" autocomplete="off"></div>`}
              </fieldset>`
            : ''}
        </div>
      </form>
    </main>
    <div class="sbar" role="region" aria-label="Total and submit">
      <div class="sbar-in" id="sbar-in">${sbarInner(a, s, d, next)}</div>
    </div>`;
}

function lockedCard(d, next, a) {
  const pending = d.dirty;
  return html`<div class="locked-card ${pending ? 'pending' : ''}" role="status">
    ${icon(pending ? 'sync' : 'lock')}
    <div class="grow">
      <p><b>${pending ? 'Submitted on this phone' : `Submitted${d.submittedAt ? ' at ' + fmtClock(d.submittedAt) : ''}`}</b></p>
      <p>${pending
        ? store.state.sync.offline
          ? "It sends by itself when you're back online. Don't sign out."
          : 'Sending now…'
        : 'Locked. Ask an organizer if something needs to change.'}</p>
    </div>
  </div>`;
}

function sbarInner(a, s, d, next) {
  const crit = a.form?.criteria || [];
  const t = scoreTotal(crit, d?.vals || {});
  const locked = d?.status === 'submitted';
  const left = t.count - t.scored;
  const totalBlock = html`<div class="total">
    <span class="total-n"><b id="total-n">${t.scored ? t.total.toFixed(1) : '—'}</b><span>/100</span></span>
    <small id="total-sub">${locked ? 'Final score' : left ? `${t.scored} of ${t.count} scored` : 'All criteria scored'}</small>
  </div>`;
  if (locked) {
    return html`${totalBlock}${next
      ? html`<a class="btn btn-primary btn-lg" href="${scoreHref(a, next.s)}" data-j="next" data-fk="next">Next: ${next.s.name}${icon('arrowRight')}</a>`
      : html`<a class="btn btn-secondary btn-lg" href="/" data-fk="next">Back to ${a.room ? a.room.name : 'list'}</a>`}`;
  }
  if (a.round.status === 'closed') return html`${totalBlock}<a class="btn btn-secondary btn-lg" href="/">Back</a>`;
  return html`${totalBlock}<button type="button" class="btn btn-primary btn-lg" data-j="submit" data-fk="submit">Submit</button>`;
}

function drawScore() {
  const a = findAssignment(route.roundId);
  const s = a?.slots.find((x) => x.teamId === route.teamId);
  if (!a || !s || a.round.status === 'hidden') {
    document.title = 'Team not found · Judging';
    render(
      root,
      html`${topBar({ href: '/', label: 'Back' })}<main id="main" class="j-main" tabindex="-1">
        <h1>Team not found</h1><p class="sub mt-2">This team isn't on your list right now.</p>
        <a class="btn btn-secondary mt-4" href="/">Back to your room</a></main>`
    );
    scoreState = { locked: null };
    return;
  }
  if (s.conflict) {
    render(
      root,
      html`${topBar({ href: '/', label: a.room?.name || 'Back' })}<main id="main" class="j-main" tabindex="-1">
        <p class="overline">${a.round.name}</p><h1>${s.name}</h1>
        <div class="notice mt-4">${icon('shield')}<span>You're recused from scoring this team because of a conflict of interest. You don't need to do anything.</span></div>
        <a class="btn btn-secondary mt-4" href="/">Back to your room</a></main>`
    );
    scoreState = { locked: null };
    return;
  }
  const d = store.draft(a.round.id, s.teamId);
  document.title = `${s.name} · Score · Judging`;
  render(root, scoreView(a, s, d));
  scoreState = { locked: d?.status === 'submitted', pending: !!d?.dirty };
}

function formValues() {
  const form = $('#score-form', root);
  if (!form) return null;
  const vals = {};
  for (const el of form.querySelectorAll('input[type=radio]:checked, select')) {
    if (!el.name.startsWith('c:') || el.value === '') continue;
    vals[el.name.slice(2)] = Number(el.value);
  }
  const spkOn = $('#f-spk-on', form)?.checked;
  const spk = spkOn ? form.querySelector('input[name=speaker]:checked')?.value || $('#f-spk', form)?.value || '' : '';
  return { vals, comment: $('#f-comment', form)?.value || '', note: $('#f-note', form)?.value || '', speaker: spk };
}

function formMatches(d) {
  const f = formValues();
  if (!f) return true;
  const a = d.vals || {};
  const keys = new Set([...Object.keys(a), ...Object.keys(f.vals)]);
  for (const k of keys) if (a[k] !== f.vals[k]) return false;
  return (d.comment || '') === f.comment && (d.note || '') === f.note && (d.speaker || '') === (f.speaker || '');
}

function updateScoreChrome() {
  const a = findAssignment(route.roundId);
  const s = a?.slots.find((x) => x.teamId === route.teamId);
  if (!a || !s) return;
  const d = store.draft(a.round.id, s.teamId);
  const badge = $('#sync-badge', root);
  if (badge) badge.outerHTML = syncBadge().toString();
  const t = scoreTotal(a.form?.criteria || [], d?.vals || {});
  const n = $('#total-n', root);
  if (n) n.textContent = t.scored ? t.total.toFixed(1) : '—';
  const sub = $('#total-sub', root);
  if (sub && d?.status !== 'submitted') sub.textContent = t.count - t.scored ? `${t.scored} of ${t.count} scored` : 'All criteria scored';
  const err = $('#score-error', root);
  if (err && !d?.error) err.remove();
}

function markMissing(crit, vals) {
  let firstMissing = null;
  for (const c of crit) {
    const fs = $('#crit-' + CSS.escape(c.key), root);
    if (!fs) continue;
    const miss = vals[c.key] == null;
    fs.classList.toggle('is-missing', miss);
    fs.querySelector('.crit-missing').hidden = !miss;
    if (miss && !firstMissing) firstMissing = fs;
  }
  return firstMissing;
}

async function onSubmit() {
  const a = findAssignment(route.roundId);
  const s = a?.slots.find((x) => x.teamId === route.teamId);
  if (!a || !s) return;
  const crit = a.form?.criteria || [];
  // Save whatever is on screen first, in case the last change hasn't registered yet.
  const f = formValues();
  store.edit(a.round.id, s.teamId, f);
  const d = store.draft(a.round.id, s.teamId);
  const t = scoreTotal(crit, d.vals);
  if (!t.complete) {
    const fs = markMissing(crit, d.vals);
    const left = t.count - t.scored;
    toast(`Score ${left} more ${left === 1 ? 'criterion' : 'criteria'} to submit.`, 'bad');
    if (fs) {
      fs.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      fs.querySelector('input, select')?.focus({ preventScroll: true });
    }
    return;
  }
  const r = await openDialog({
    title: `Submit score for ${s.name}?`,
    body: html`<p class="big-total">${t.total.toFixed(1)}<span>/ 100</span></p>
      <ul class="summary-list">${crit.map((c) => html`<li><span>${c.name}</span><b>${d.vals[c.key]}</b></li>`)}</ul>
      ${d.speaker ? html`<p class="mt-2">Best Speaker nomination: <b>${d.speaker}</b></p>` : ''}
      <p class="muted mt-2">Once submitted, the score locks. Only an organizer can unlock it.</p>`,
    actions: [
      { label: 'Keep editing', value: 'cancel' },
      { label: 'Submit and lock', value: 'ok', kind: 'btn-primary', icon: 'lock', autofocus: true },
    ],
  });
  if (r?.value !== 'ok') return;
  const p = store.submit(a.round.id, s.teamId);
  drawScore();
  toast(store.state.sync.offline ? 'Submitted. It will send when you reconnect.' : 'Score submitted');
  $('[data-fk=next]', root)?.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
  await p;
}

// ---------------------------------------------------------------------
// Head judge: room scores
// ---------------------------------------------------------------------

function roomView() {
  const a = findAssignment(route.roundId);
  const rs = a?.roomScores;
  const back = { href: '/', label: a?.room?.name || 'Back' };
  if (!rs?.ready) {
    return html`${topBar(back)}<main id="main" class="j-main" tabindex="-1">
      <h1>Room scores</h1>
      <p class="sub mt-2">These unlock once every judge in your room has submitted every team.</p>
      ${rs ? html`<p class="mt-2 strong">${rs.done} of ${rs.expected} scores in.</p>` : ''}
      <a class="btn btn-secondary mt-4" href="/">Back to your room</a></main>`;
  }
  const judges = [...new Set(rs.teams.flatMap((t) => t.scores.map((x) => x.judge)))];
  return html`${topBar(back)}<main id="main" class="j-main" tabindex="-1">
    <p class="overline">${a.round.name} · Head judge</p>
    <h1>${a.room.name} scores</h1>
    <p class="sub mt-2">Totals out of 100. A wide range between judges may be worth a quick chat.</p>
    <div class="table-wrap mt-4">
      <table class="table">
        <thead><tr><th scope="col">Team</th>${judges.map((j) => html`<th scope="col" class="num" title="${j}">${shortName(j)}</th>`)}<th scope="col" class="num">Avg</th><th scope="col" class="num">Range</th></tr></thead>
        <tbody>${rs.teams.map((t) => {
          const totals = t.scores.map((x) => x.total);
          const avg = totals.reduce((p, q) => p + q, 0) / (totals.length || 1);
          const spread = totals.length ? Math.max(...totals) - Math.min(...totals) : 0;
          return html`<tr><td><span class="t-name">${t.name}</span>${t.start ? html`<span class="t-sub"> ${fmtTime(t.start)}</span>` : ''}</td>
            ${judges.map((j) => {
              const x = t.scores.find((y) => y.judge === j);
              return html`<td class="num">${x ? x.total.toFixed(1) : html`<span class="muted">—</span>`}</td>`;
            })}
            <td class="num strong">${avg.toFixed(1)}</td>
            <td class="num">${spread >= 15 ? html`<span class="st st-bad">${spread.toFixed(1)}</span>` : spread.toFixed(1)}</td></tr>`;
        })}</tbody>
      </table>
    </div>
    <p class="help mt-2">Ranges of 15 points or more are shown in red.</p>
  </main>`;
}

// ---------------------------------------------------------------------
// Account menu
// ---------------------------------------------------------------------

async function openMenu() {
  const me = store.state.me;
  if (!me) return;
  const pending = store.state.sync.pending;
  const r = await openDialog({
    title: me.judge.name,
    subtitle: [me.judge.role === 'head' ? 'Head judge' : 'Judge', me.judge.org].filter(Boolean).join(' · '),
    body: html`
      ${me.assignments.length
        ? html`<dl class="kv">${me.assignments.map((a) => html`<dt>${a.round.name}</dt><dd>${a.room ? html`${a.room.name}${a.room.location ? html` <span class="muted">· ${a.room.location}</span>` : ''}` : 'Panel'}</dd>`)}</dl>`
        : html`<p class="muted">No assignments yet.</p>`}
      ${pending ? html`<div class="notice notice-warn mt-4">${icon('sync')}<span>${pending === 1 ? '1 score hasn’t' : `${pending} scores haven’t`} been sent yet. Stay signed in until they are.</span></div>` : ''}
      ${me.event.settings.helpText ? html`<p class="help mt-4">${me.event.settings.helpText}</p>` : ''}`,
    actions: [
      { label: 'Sign out', value: 'logout', kind: 'btn-danger-ghost', icon: 'logout' },
      { spacer: true },
      { label: 'Done', value: 'cancel', kind: 'btn-primary' },
    ],
  });
  if (r?.value !== 'logout') return;
  if (store.state.sync.pending) {
    const ok = await confirmDialog('Some scores are only on this phone. If you sign out now, they will be lost.', {
      title: 'Sign out with unsent scores?',
      ok: 'Sign out anyway',
      danger: true,
    });
    if (!ok) return;
  }
  await store.logout();
  showLogin('You signed out. Use your code to sign back in.');
}

// ---------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------

function bind(signal) {
  on(root, 'submit', '#login-form', (e, form) => {
    e.preventDefault();
    doLogin(form);
  }, signal);
  on(root, 'input', '#code', (e, input) => {
    // A pasted sign-in link (…/j/ABCD2345) counts as its code.
    const link = input.value.match(/\/j\/([A-Za-z0-9-]+)/);
    const raw = (link ? link[1] : input.value).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    input.value = formatCode(raw);
    input.removeAttribute('aria-invalid');
    $('#code-err', root).textContent = '';
  }, signal);
  on(root, 'click', '[data-j=menu]', () => openMenu(), signal);
  on(root, 'click', '[data-j=tab]', (e, b) => {
    selectedRound = Number(b.dataset.round);
    draw();
  }, signal);
  on(root, 'click', '[data-j=submit]', () => onSubmit(), signal);

  const ids = () => {
    const f = $('#score-form', root);
    return f ? [Number(f.dataset.round), Number(f.dataset.team)] : null;
  };
  on(root, 'change', '#score-form input[type=radio], #score-form select', (e, el) => {
    const x = ids();
    if (!x) return;
    if (el.name.startsWith('c:')) {
      const key = el.name.slice(2);
      store.edit(x[0], x[1], { vals: { [key]: Number(el.value) } });
      const fs = el.closest('fieldset');
      if (fs?.classList.contains('is-missing')) {
        fs.classList.remove('is-missing');
        fs.querySelector('.crit-missing').hidden = true;
      }
    } else if (el.name === 'speaker') {
      store.edit(x[0], x[1], { speaker: el.value });
    }
  }, signal);
  on(root, 'input', '#f-comment, #f-note, #f-spk', (e, el) => {
    const x = ids();
    if (!x) return;
    const field = el.id === 'f-comment' ? 'comment' : el.id === 'f-note' ? 'note' : 'speaker';
    store.edit(x[0], x[1], { [field]: el.value }, 1500); // typing: wait for a pause before sending
  }, signal);
  on(root, 'change', '#f-spk-on', (e, box) => {
    const x = ids();
    const list = $('#spk-list', root);
    if (list) list.hidden = !box.checked;
    if (!box.checked && x) {
      store.edit(x[0], x[1], { speaker: '' });
      for (const r of $$('input[name=speaker]', root)) r.checked = false;
      const t = $('#f-spk', root);
      if (t) t.value = '';
    } else {
      list?.querySelector('input')?.focus();
    }
  }, signal);
}
