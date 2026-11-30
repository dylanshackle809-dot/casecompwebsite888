// Local-first store for the judge app.
// Every change is saved on the device straight away, then sent to the server in the background.
// If the wifi drops, changes wait on the device and are sent automatically once it's back.
import { api } from '../lib/api.js';

const CURRENT = 'amj.judge.current';
const keyFor = (id) => 'amj.judge.' + id;
export const dkey = (roundId, teamId) => roundId + ':' + teamId;

export const state = {
  judgeId: null,
  me: null,
  drafts: {},
  needsLogin: false,
  sync: { pending: 0, offline: false, saving: false, lastOk: null },
};

const listeners = new Set();
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  state.sync.pending = Object.values(state.drafts).filter((d) => d.dirty).length;
  for (const fn of listeners) fn(state);
}

function persist() {
  if (!state.judgeId) return;
  try {
    localStorage.setItem(keyFor(state.judgeId), JSON.stringify({ me: state.me, drafts: state.drafts, savedAt: Date.now() }));
    localStorage.setItem(CURRENT, String(state.judgeId));
  } catch {
    // Storage is full or blocked (private mode). The server copy still works while online.
  }
}

function readSaved(id) {
  try {
    return JSON.parse(localStorage.getItem(keyFor(id)) || 'null');
  } catch {
    return null;
  }
}

/** Loads the last saved copy from this device. Returns true when there is one. */
export function loadLocal() {
  const id = Number(localStorage.getItem(CURRENT));
  if (!id) return false;
  const saved = readSaved(id);
  if (!saved?.me) return false;
  state.judgeId = id;
  state.me = saved.me;
  state.drafts = saved.drafts || {};
  emit();
  return true;
}

export function draft(roundId, teamId) {
  return state.drafts[dkey(roundId, teamId)] || null;
}

function fromServer(s) {
  return {
    roundId: s.roundId,
    teamId: s.teamId,
    vals: s.vals || {},
    comment: s.comment || '',
    note: s.note || '',
    speaker: s.speaker || '',
    status: s.status,
    submittedAt: s.submittedAt || null,
    updatedAt: s.updatedAt || null,
    clientAt: s.clientAt || 0,
    dirty: false,
    error: '',
  };
}

/** Fetches the judge's assignments and scores, merging them with anything not yet sent from this device. */
export async function refresh() {
  try {
    const me = await api('/judge/me', { timeout: 12000 });
    if (state.judgeId !== me.judge.id) {
      state.drafts = readSaved(me.judge.id)?.drafts || {};
    }
    state.judgeId = me.judge.id;
    state.me = me;
    state.needsLogin = false;
    const seen = new Set();
    for (const s of me.scores) {
      const k = dkey(s.roundId, s.teamId);
      seen.add(k);
      const local = state.drafts[k];
      if (s.status === 'submitted') {
        // A locked score on the server always wins (submitted from here earlier, or locked by an organizer).
        const lockedElsewhere = local?.dirty && local.status !== 'submitted';
        state.drafts[k] = { ...fromServer(s), notice: lockedElsewhere ? 'locked' : '' };
      } else if (!local || !local.dirty) {
        state.drafts[k] = fromServer(s);
      }
    }
    // Drop local copies the server no longer has (an organizer deleted them), unless they have unsent edits.
    for (const k of Object.keys(state.drafts)) if (!seen.has(k) && !state.drafts[k].dirty) delete state.drafts[k];
    state.sync.offline = false;
    state.sync.lastOk = Date.now();
    persist();
    emit();
    if (Object.values(state.drafts).some((d) => d.dirty)) schedulePush(300);
    return true;
  } catch (e) {
    if (e.status === 401) {
      state.needsLogin = true;
      emit();
      return false;
    }
    if (e.offline || e.retry) {
      state.sync.offline = !!e.offline;
      emit();
      return false;
    }
    throw e;
  }
}

/** Records a change on this device and queues it for the server. Locked scores can't change. */
export function edit(roundId, teamId, patch, delay = 800) {
  const k = dkey(roundId, teamId);
  const d = state.drafts[k] || { roundId, teamId, vals: {}, comment: '', note: '', speaker: '', status: 'draft' };
  if (d.status === 'submitted') return false;
  state.drafts[k] = {
    ...d,
    ...patch,
    vals: patch.vals ? { ...d.vals, ...patch.vals } : d.vals,
    status: 'draft',
    dirty: true,
    clientAt: Date.now(),
    error: '',
    notice: '',
  };
  persist();
  emit();
  schedulePush(delay);
  return true;
}

/** Submits and locks a score. It locks on this device straight away, even when offline. */
export function submit(roundId, teamId) {
  const k = dkey(roundId, teamId);
  const d = state.drafts[k];
  if (!d) return;
  state.drafts[k] = { ...d, status: 'submitted', submittedAt: new Date().toISOString(), dirty: true, clientAt: Date.now(), error: '' };
  persist();
  emit();
  return push();
}

let timer = null;
let pushing = null;
let again = false;
let retryDelay = 4000;

export function schedulePush(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => push(), ms);
}

export function push() {
  if (pushing) {
    again = true;
    return pushing;
  }
  clearTimeout(timer);
  const wasOffline = state.sync.offline;
  pushing = (async () => {
    const dirty = Object.keys(state.drafts).filter((k) => state.drafts[k].dirty);
    if (!dirty.length) return;
    state.sync.saving = true;
    emit();
    for (const k of dirty) {
      const d = state.drafts[k];
      if (!d?.dirty) continue;
      const sentAt = d.clientAt;
      try {
        const res = await api('/judge/score', {
          method: 'PUT',
          timeout: 12000,
          body: {
            roundId: d.roundId,
            teamId: d.teamId,
            vals: d.vals,
            comment: d.comment,
            note: d.note,
            speaker: d.speaker,
            submit: d.status === 'submitted',
            clientAt: d.clientAt,
          },
        });
        const cur = state.drafts[k];
        // Only mark it clean if nothing changed while the request was in flight.
        if (cur && cur.clientAt === sentAt) state.drafts[k] = fromServer(res.score);
        state.sync.offline = false;
        state.sync.lastOk = Date.now();
        retryDelay = 4000;
      } catch (e) {
        if (e.status) {
          // Any answer from the server means we're online, even a refusal.
          state.sync.offline = false;
          state.sync.lastOk = Date.now();
        }
        if (e.status === 409 && e.data?.locked) {
          state.drafts[k] = { ...fromServer(e.data.score), notice: d.status === 'submitted' ? '' : 'locked' };
          continue;
        }
        if (e.status === 401) {
          state.needsLogin = true;
          break;
        }
        if (e.status && e.status < 500 && e.status !== 429) {
          // The server refused it (round closed, recused...). Keep it on the device and show why.
          state.drafts[k] = { ...state.drafts[k], error: e.message };
          continue;
        }
        state.sync.offline = !!e.offline;
        schedulePush(retryDelay);
        retryDelay = Math.min(retryDelay * 2, 30000);
        break;
      }
    }
  })().finally(() => {
    state.sync.saving = false;
    pushing = null;
    persist();
    emit();
    if (again) {
      again = false;
      schedulePush(50);
    } else if (wasOffline && !state.sync.offline) {
      refresh().catch(() => {}); // back online: pick up anything that changed meanwhile
    }
  });
  return pushing;
}

/** Best-effort send when the page is being closed. Anything that doesn't make it is sent next time. */
function flushOnExit() {
  for (const d of Object.values(state.drafts)) {
    if (!d.dirty) continue;
    try {
      fetch('/api/judge/score', {
        method: 'PUT',
        keepalive: true,
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...d, submit: d.status === 'submitted' }),
      }).catch(() => {});
    } catch {}
  }
}

let started = false;
export function start() {
  if (started) return;
  started = true;
  window.addEventListener('online', () => push().then(() => refresh()));
  window.addEventListener('offline', () => {
    state.sync.offline = true;
    emit();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') push().then(() => refresh().catch(() => {}));
  });
  window.addEventListener('pagehide', flushOnExit);
  // Another tab on this device saved something: take its copy of anything this tab isn't editing.
  window.addEventListener('storage', (e) => {
    if (!state.judgeId || e.key !== keyFor(state.judgeId) || !e.newValue) return;
    try {
      const saved = JSON.parse(e.newValue);
      for (const [k, d] of Object.entries(saved.drafts || {})) if (!state.drafts[k]?.dirty) state.drafts[k] = d;
      emit();
    } catch {}
  });
  setInterval(() => {
    if (state.sync.pending) push();
  }, 15000);
  // Check for organizer changes (round opened, schedule moved, score unlocked) once a minute while visible.
  setInterval(() => {
    if (document.visibilityState === 'visible' && !state.sync.pending) refresh().catch(() => {});
  }, 60000);
}

export async function login(code) {
  const r = await api('/judge/login', { method: 'POST', body: { code } });
  return r;
}

/** Signs out and removes this judge's copy from the device. */
export async function logout() {
  try {
    await api('/judge/logout', { method: 'POST', body: {} });
  } catch {}
  if (state.judgeId) localStorage.removeItem(keyFor(state.judgeId));
  localStorage.removeItem(CURRENT);
  state.judgeId = null;
  state.me = null;
  state.drafts = {};
  emit();
}
