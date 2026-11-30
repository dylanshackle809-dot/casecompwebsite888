// Appertain Metro judging site: API Worker.
// Serves /api/*; every other path is a static file from ./public (index.html for app routes).
import { ensureSchema, all, first, run, nowIso, parseJson, activeEvent, eventOut, createEvent, DEFAULT_SETTINGS, ENTRY_KINDS } from './db.js';
import {
  newToken,
  sha256,
  hashPassword,
  verifyPassword,
  safeEqual,
  newCode,
  normCode,
  setCookie,
  readCookie,
  ADMIN_COOKIE,
  JUDGE_COOKIE,
  tooManyAttempts,
  recordFailure,
} from './auth.js';
import { loadSample } from './sample.js';
import { scoreTotal, cleanVals, conflictSet, slotJudges, parseTime, toMinutes, fromMinutes } from '../public/js/lib/scoring.js';

class HttpError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}
const fail = (status, message, data) => {
  throw new HttpError(status, message, data);
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...extra,
    },
  });
}

const ADMIN_TTL = 7 * 24 * 3600; // seconds
const JUDGE_TTL = 4 * 24 * 3600;
const KINDS = ['prelim', 'finals', 'deliverable', 'spotlight'];
const STATUSES = ['hidden', 'open', 'closed'];

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      await ensureSchema(env.DB);
      return await handle(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...(e.data || {}) }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong on the server. Try again.' }, 500);
    }
  },
};

// ---------- Routing ----------

const routes = [];
const route = (method, path, auth, fn) => routes.push({ method, parts: path.split('/'), auth, fn });

async function handle(req, env, url) {
  const method = req.method;
  if (method !== 'GET') {
    // Only same-origin JSON is accepted for changes, which blocks cross-site form posts.
    if (!(req.headers.get('content-type') || '').includes('application/json')) fail(415, 'Expected JSON.');
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) fail(403, 'Cross-site request blocked.');
  }
  const parts = url.pathname.split('/');
  for (const r of routes) {
    if (r.method !== method || r.parts.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      const p = r.parts[i];
      if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(parts[i]);
      else if (p !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const ctx = {
      req,
      env,
      url,
      db: env.DB,
      params,
      ip: req.headers.get('cf-connecting-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local',
      secure: url.protocol === 'https:',
      body: {},
    };
    if (method !== 'GET') {
      const text = await req.text();
      if (text.length > 2_000_000) fail(413, 'That upload is too large.');
      try {
        ctx.body = text ? JSON.parse(text) : {};
      } catch {
        fail(400, 'Invalid JSON.');
      }
      if (!ctx.body || typeof ctx.body !== 'object') ctx.body = {};
    }
    if (r.auth === 'admin') await requireAdmin(ctx);
    if (r.auth === 'judge') await requireJudge(ctx);
    return r.fn(ctx);
  }
  fail(404, 'Not found.');
}

// ---------- Sessions ----------

async function getSession(ctx, kind) {
  const tok = readCookie(ctx.req, kind === 'admin' ? ADMIN_COOKIE : JUDGE_COOKIE);
  if (!tok) return null;
  const s = await first(ctx.db, `SELECT * FROM sessions WHERE token = ? AND kind = ?`, await sha256(tok), kind);
  if (!s || s.expires_at < Date.now()) return null;
  return s;
}

async function requireAdmin(ctx) {
  const s = await getSession(ctx, 'admin');
  const admin = s && (await first(ctx.db, `SELECT id, name, email FROM admins WHERE id = ?`, s.subject));
  if (!admin) fail(401, 'Please sign in.');
  ctx.admin = admin;
  ctx.actor = 'Admin · ' + admin.name;
  ctx.event = await activeEvent(ctx.db);
}

async function requireJudge(ctx) {
  const s = await getSession(ctx, 'judge');
  const judge = s && (await first(ctx.db, `SELECT * FROM judges WHERE id = ?`, s.subject));
  if (!judge) fail(401, 'Your sign-in has expired. Enter your access code again.');
  const ev = await first(ctx.db, `SELECT * FROM events WHERE id = ?`, judge.event_id);
  if (!ev || ev.archived) fail(401, 'This event has finished.');
  ctx.judge = judge;
  ctx.event = ev;
  ctx.actor = 'Judge · ' + judge.name;
}

async function startSession(ctx, kind, subject) {
  const tok = newToken();
  const ttl = kind === 'admin' ? ADMIN_TTL : JUDGE_TTL;
  await ctx.db.batch([
    ctx.db
      .prepare(`INSERT INTO sessions (token, kind, subject, expires_at) VALUES (?, ?, ?, ?)`)
      .bind(await sha256(tok), kind, subject, Date.now() + ttl * 1000),
    ctx.db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).bind(Date.now()),
  ]);
  return setCookie(kind === 'admin' ? ADMIN_COOKIE : JUDGE_COOKIE, tok, ttl, ctx.secure);
}

async function logout(ctx, kind) {
  const name = kind === 'admin' ? ADMIN_COOKIE : JUDGE_COOKIE;
  const tok = readCookie(ctx.req, name);
  if (tok) await run(ctx.db, `DELETE FROM sessions WHERE token = ?`, await sha256(tok));
  return json({ ok: true }, 200, { 'set-cookie': setCookie(name, '', 0, ctx.secure) });
}

// ---------- Helpers ----------

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const int = (v) => {
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
};
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Every change bumps the event's `rev`. Changes to anything other than score values also bump `srev`,
// which tells admin screens to reload everything; otherwise they fetch only the scores that changed.
const bumpStmt = (ctx, eventId = ctx.event.id) => ctx.db.prepare(`UPDATE events SET rev = rev + 1, srev = srev + 1 WHERE id = ?`).bind(eventId);
const bump = (ctx) => bumpStmt(ctx).run();
const scoreBumpStmt = (ctx) => ctx.db.prepare(`UPDATE events SET rev = rev + 1 WHERE id = ?`).bind(ctx.event.id);
const REV = `(SELECT rev FROM events WHERE id = ?)`;

function auditStmt(ctx, action, entity, entityId, detail, oldV, newV) {
  return ctx.db
    .prepare(`INSERT INTO audit (event_id, at, actor, action, entity, entity_id, detail, old, new) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(
      ctx.event.id,
      nowIso(),
      ctx.actor,
      action,
      entity,
      entityId ?? null,
      detail || '',
      oldV == null ? null : JSON.stringify(oldV),
      newV == null ? null : JSON.stringify(newV)
    );
}

function writable(ctx) {
  if (ctx.event.archived) fail(409, 'This event is archived and read-only.');
}

// `table` is always a constant from this file, never user input.
async function own(ctx, table, id) {
  const row = id == null ? null : await first(ctx.db, `SELECT * FROM ${table} WHERE id = ? AND event_id = ?`, id, ctx.event.id);
  if (!row) fail(404, 'That item no longer exists. Refresh and try again.');
  return row;
}

function validUrl(s) {
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

function splitList(v) {
  return String(v ?? '')
    .split(/[;|\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

const mapTeam = (t) => ({ id: t.id, name: t.name, school: t.school, members: parseJson(t.members, []) });
const mapRoom = (r) => ({ id: r.id, name: r.name, location: r.location, ord: r.ord });
const mapForm = (f) => ({ id: f.id, name: f.name, criteria: parseJson(f.criteria, []), speaker: !!f.speaker });
const mapRound = (r) => ({ id: r.id, name: r.name, kind: r.kind, ord: r.ord, formId: r.form_id, weight: r.weight, status: r.status });
const mapSlot = (s) => ({ id: s.id, roundId: s.round_id, roomId: s.room_id, teamId: s.team_id, start: s.start, link: s.link });
const mapJudge = (j) => ({
  id: j.id,
  name: j.name,
  email: j.email,
  org: j.org,
  code: j.code,
  role: j.role,
  invitedAt: j.invited_at,
  lastSeen: j.last_seen,
});
const mapAsg = (a) => ({ judgeId: a.judge_id, roundId: a.round_id, roomId: a.room_id });
const mapConflict = (c) => ({ judgeId: c.judge_id, teamId: c.team_id, note: c.note });
const mapScore = (s) => ({
  id: s.id,
  roundId: s.round_id,
  teamId: s.team_id,
  judgeId: s.judge_id,
  vals: parseJson(s.vals, {}),
  comment: s.comment,
  note: s.note,
  speaker: s.speaker,
  status: s.status,
  clientAt: s.client_at,
  createdAt: s.created_at,
  updatedAt: s.updated_at,
  submittedAt: s.submitted_at,
  scoredBy: s.scored_by || '',
});

async function loadEventData(db, eventId) {
  const q = (sql) => db.prepare(sql).bind(eventId);
  const res = await db.batch([
    q(`SELECT * FROM rooms WHERE event_id = ? ORDER BY ord, name`),
    q(`SELECT * FROM teams WHERE event_id = ? ORDER BY name COLLATE NOCASE`),
    q(`SELECT * FROM forms WHERE event_id = ? ORDER BY id`),
    q(`SELECT * FROM rounds WHERE event_id = ? ORDER BY ord, id`),
    q(`SELECT * FROM slots WHERE event_id = ? ORDER BY start, id`),
    q(`SELECT * FROM judges WHERE event_id = ? ORDER BY name COLLATE NOCASE`),
    q(`SELECT * FROM assignments WHERE event_id = ?`),
    q(`SELECT * FROM conflicts WHERE event_id = ?`),
    q(`SELECT * FROM scores WHERE event_id = ? ORDER BY id`),
  ]);
  const [rooms, teams, forms, rounds, slots, judges, asg, conf, scores] = res.map((r) => r.results || []);
  return {
    rooms: rooms.map(mapRoom),
    teams: teams.map(mapTeam),
    forms: forms.map(mapForm),
    rounds: rounds.map(mapRound),
    slots: slots.map(mapSlot),
    judges: judges.map(mapJudge),
    assignments: asg.map(mapAsg),
    conflicts: conf.map(mapConflict),
    scores: scores.map(mapScore),
  };
}

const bySlot = (a, b) => (a.start || '99:99').localeCompare(b.start || '99:99') || String(a.name).localeCompare(String(b.name));

// =====================================================================
// Public
// =====================================================================

route('GET', '/api/public/info', null, async (ctx) => {
  const ev = await activeEvent(ctx.db);
  return json({ name: ev.name, date: ev.date, venue: ev.venue });
});

route('GET', '/api/winners', null, async (ctx) => {
  const ev = await activeEvent(ctx.db, { create: false });
  const pub = ev && parseJson(ev.published, null);
  return json(pub ? { published: true, summary: pub, publishedAt: ev.published_at } : { published: false });
});

// =====================================================================
// Judges
// =====================================================================

route('POST', '/api/judge/login', null, async (ctx) => {
  if (await tooManyAttempts(ctx.db, ctx.ip, 'judge')) fail(429, 'Too many tries. Wait a few minutes, then try again.');
  const typed = String(ctx.body.code || '');
  const code = normCode(typed.match(/\/j\/([A-Za-z0-9-]+)/)?.[1] ?? typed); // a pasted sign-in link works too
  const judge =
    code.length >= 6 &&
    (await first(ctx.db, `SELECT j.* FROM judges j JOIN events e ON e.id = j.event_id WHERE j.code = ? AND e.archived = 0`, code));
  if (!judge) {
    await recordFailure(ctx.db, ctx.ip, 'judge');
    fail(401, "That code didn't work. Check it and try again.");
  }
  const cookie = await startSession(ctx, 'judge', judge.id);
  await run(ctx.db, `UPDATE judges SET last_seen = ? WHERE id = ?`, nowIso(), judge.id);
  return json({ ok: true, judge: { id: judge.id, name: judge.name } }, 200, { 'set-cookie': cookie });
});

route('POST', '/api/judge/logout', null, (ctx) => logout(ctx, 'judge'));

/** Only what one judge's screen needs, so their frequent refreshes stay cheap on database reads. */
async function loadJudgeData(db, eventId, judge) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  const mine = `SELECT round_id FROM assignments WHERE judge_id = ?`;
  const res = await db.batch([
    q(`SELECT * FROM rooms WHERE event_id = ?`, eventId),
    q(`SELECT * FROM teams WHERE event_id = ?`, eventId),
    q(`SELECT * FROM forms WHERE event_id = ?`, eventId),
    q(`SELECT * FROM rounds WHERE event_id = ? ORDER BY ord, id`, eventId),
    q(`SELECT * FROM slots WHERE round_id IN (${mine})`, judge.id),
    q(`SELECT id, name FROM judges WHERE id IN (SELECT judge_id FROM assignments WHERE round_id IN (${mine}))`, judge.id),
    q(`SELECT * FROM assignments WHERE round_id IN (${mine})`, judge.id),
    q(`SELECT * FROM conflicts WHERE event_id = ?`, eventId),
    judge.role === 'head'
      ? q(`SELECT * FROM scores WHERE round_id IN (SELECT round_id FROM assignments WHERE judge_id = ? AND room_id IS NOT NULL) OR judge_id = ?`, judge.id, judge.id)
      : q(`SELECT * FROM scores WHERE judge_id = ?`, judge.id),
  ]);
  const [rooms, teams, forms, rounds, slots, judges, asg, conf, scores] = res.map((r) => r.results || []);
  return {
    rooms: rooms.map(mapRoom),
    teams: teams.map(mapTeam),
    forms: forms.map(mapForm),
    rounds: rounds.map(mapRound),
    slots: slots.map(mapSlot),
    judges: judges.map((j) => ({ id: j.id, name: j.name })),
    assignments: asg.map(mapAsg),
    conflicts: conf.map(mapConflict),
    scores: scores.map(mapScore),
  };
}

route('GET', '/api/judge/me', 'judge', async (ctx) => {
  const { judge, event } = ctx;
  const d = await loadJudgeData(ctx.db, event.id, judge);
  const cset = conflictSet(d.conflicts);
  const judgeName = new Map(d.judges.map((j) => [j.id, j.name]));
  const roomById = new Map(d.rooms.map((r) => [r.id, r]));
  const teamById = new Map(d.teams.map((t) => [t.id, t]));
  const formById = new Map(d.forms.map((f) => [f.id, f]));
  const mine = d.assignments.filter((a) => a.judgeId === judge.id);

  const assignments = [];
  for (const round of d.rounds) {
    if (ENTRY_KINDS.includes(round.kind)) continue; // marked by the exec team, not judges
    const a = mine.find((x) => x.roundId === round.id);
    if (!a) continue;
    const room = a.roomId != null ? roomById.get(a.roomId) : null;
    const out = {
      round: { id: round.id, name: round.name, kind: round.kind, status: round.status },
      room: room ? { id: room.id, name: room.name, location: room.location } : null,
      panel: d.assignments
        .filter((x) => x.roundId === round.id && x.roomId === a.roomId && x.judgeId !== judge.id)
        .map((x) => judgeName.get(x.judgeId))
        .filter(Boolean)
        .sort(),
      form: null,
      slots: [],
      roomScores: null,
    };
    if (round.status !== 'hidden') {
      const f = formById.get(round.formId);
      out.form = f ? { id: f.id, name: f.name, criteria: f.criteria, speaker: f.speaker } : null;
      out.slots = d.slots
        .filter((s) => s.roundId === round.id && (a.roomId == null || s.roomId === a.roomId))
        .map((s) => {
          const t = teamById.get(s.teamId);
          const conflict = cset.has(judge.id + ':' + s.teamId);
          return {
            teamId: s.teamId,
            name: t?.name || 'Unknown team',
            school: t?.school || '',
            members: conflict ? [] : t?.members || [],
            start: s.start,
            link: conflict ? '' : s.link,
            conflict,
          };
        })
        .sort(bySlot);
      if (judge.role === 'head' && a.roomId != null && f) out.roomScores = headView(round, a.roomId, f, d, cset, judgeName, teamById);
    }
    assignments.push(out);
  }

  if (!judge.last_seen || Date.now() - Date.parse(judge.last_seen) > 120000) {
    await run(ctx.db, `UPDATE judges SET last_seen = ? WHERE id = ?`, nowIso(), judge.id);
  }
  const settings = { ...DEFAULT_SETTINGS, ...parseJson(event.settings, {}) };
  return json({
    judge: { id: judge.id, name: judge.name, role: judge.role, org: judge.org },
    event: {
      id: event.id,
      name: event.name,
      date: event.date,
      venue: event.venue,
      settings: {
        slotMinutes: settings.slotMinutes,
        graceMinutes: settings.graceMinutes,
        helpText: settings.helpText,
        caseTitle: settings.caseTitle,
        caseSummary: settings.caseSummary,
      },
    },
    // The presentation rubric, for the judge's Home guide (shown even before a round opens).
    rubric: (() => {
      const rounds = d.rounds.filter((r) => !ENTRY_KINDS.includes(r.kind));
      const r = rounds.find((x) => mine.some((a) => a.roundId === x.id)) || rounds.find((x) => x.kind === 'prelim');
      const f = r && d.forms.find((x) => x.id === r.formId);
      return f ? { name: f.name, criteria: f.criteria, speaker: f.speaker } : null;
    })(),
    assignments,
    scores: d.scores
      .filter((s) => s.judgeId === judge.id)
      .map((s) => ({
        roundId: s.roundId,
        teamId: s.teamId,
        vals: s.vals,
        comment: s.comment,
        note: s.note,
        speaker: s.speaker,
        status: s.status,
        clientAt: s.clientAt,
        updatedAt: s.updatedAt,
        submittedAt: s.submittedAt,
      })),
    serverTime: Date.now(),
  });
});

/** Head judges see their room's totals only once every expected score in the room is submitted. */
function headView(round, roomId, form, d, cset, judgeName, teamById) {
  const roomSlots = d.slots.filter((s) => s.roundId === round.id && s.roomId === roomId);
  let expected = 0;
  let done = 0;
  const rows = roomSlots.map((s) => {
    const entries = slotJudges(s, d.assignments, cset)
      .filter((x) => !x.conflict)
      .map((x) => {
        expected++;
        const sc = d.scores.find((z) => z.roundId === round.id && z.teamId === s.teamId && z.judgeId === x.judgeId);
        if (sc?.status === 'submitted') done++;
        return { judgeId: x.judgeId, sc };
      });
    return { s, entries };
  });
  if (!expected || done < expected) return { ready: false, done, expected };
  return {
    ready: true,
    done,
    expected,
    teams: rows
      .map(({ s, entries }) => ({
        teamId: s.teamId,
        name: teamById.get(s.teamId)?.name || '',
        start: s.start,
        scores: entries.map((e) => ({ judge: judgeName.get(e.judgeId) || '', total: scoreTotal(form.criteria, e.sc.vals).total, vals: e.sc.vals })),
      }))
      .sort(bySlot),
  };
}

route('PUT', '/api/judge/score', 'judge', async (ctx) => {
  const { judge, event, body, db } = ctx;
  const roundId = int(body.roundId);
  const teamId = int(body.teamId);
  const round = await first(db, `SELECT * FROM rounds WHERE id = ? AND event_id = ?`, roundId, event.id);
  if (!round) fail(404, 'Round not found.');
  if (ENTRY_KINDS.includes(round.kind)) fail(403, 'Deliverables are marked by the exec team.');
  const a = await first(db, `SELECT * FROM assignments WHERE judge_id = ? AND round_id = ?`, judge.id, roundId);
  if (!a) fail(403, "You're not assigned to this round.");
  const slot = await first(db, `SELECT * FROM slots WHERE round_id = ? AND team_id = ?`, roundId, teamId);
  if (!slot || (a.room_id != null && slot.room_id !== a.room_id)) fail(403, "This team isn't on your list.");
  if (await first(db, `SELECT 1 AS x FROM conflicts WHERE judge_id = ? AND team_id = ?`, judge.id, teamId)) fail(403, "You're recused from scoring this team.");

  const existing = await first(db, `SELECT * FROM scores WHERE round_id = ? AND team_id = ? AND judge_id = ?`, roundId, teamId, judge.id);
  if (existing?.status === 'submitted') return json({ error: 'This score is submitted and locked.', locked: true, score: mapScore(existing) }, 409);
  if (round.status !== 'open') {
    fail(409, round.status === 'closed' ? 'This round is closed. Ask an organizer to reopen it.' : "This round isn't open yet.", { closed: true });
  }

  const formRow = await first(db, `SELECT * FROM forms WHERE id = ?`, round.form_id);
  const criteria = parseJson(formRow?.criteria, []);
  const { vals, errors } = cleanVals(criteria, body.vals);
  if (errors.length) fail(400, errors[0]);
  const team = await first(db, `SELECT name, members FROM teams WHERE id = ?`, teamId);
  const members = parseJson(team?.members, []);
  let speaker = str(body.speaker, 120);
  if (speaker && !formRow?.speaker) speaker = '';
  if (speaker && members.length && !members.some((m) => m.toLowerCase() === speaker.toLowerCase())) fail(400, 'Pick the Best Speaker from the team list.');
  const submit = !!body.submit;
  const t = scoreTotal(criteria, vals);
  if (submit && !t.complete) fail(400, 'Score every criterion before submitting.');

  const now = nowIso();
  await db.batch([
    scoreBumpStmt(ctx),
    db
      .prepare(
        `INSERT INTO scores (event_id, round_id, team_id, judge_id, vals, comment, note, speaker, status, client_at, created_at, updated_at, submitted_at, rev)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${REV})
         ON CONFLICT (round_id, team_id, judge_id) DO UPDATE SET
           vals = excluded.vals, comment = excluded.comment, note = excluded.note, speaker = excluded.speaker,
           status = excluded.status, client_at = excluded.client_at, updated_at = excluded.updated_at, submitted_at = excluded.submitted_at,
           rev = excluded.rev
         WHERE scores.status = 'draft'`
      )
      .bind(
        event.id,
        roundId,
        teamId,
        judge.id,
        JSON.stringify(vals),
        str(body.comment, 3000),
        str(body.note, 3000),
        speaker,
        submit ? 'submitted' : 'draft',
        Number(body.clientAt) || Date.now(),
        now,
        now,
        submit ? now : null,
        event.id
      ),
  ]);
  const saved = await first(db, `SELECT * FROM scores WHERE round_id = ? AND team_id = ? AND judge_id = ?`, roundId, teamId, judge.id);
  if (submit) {
    await auditStmt(ctx, 'score.submit', 'score', saved.id, `${team?.name || ''} · ${round.name}`, null, {
      vals,
      total: Math.round(t.total * 100) / 100,
      speaker,
    }).run();
  }
  return json({ score: mapScore(saved) });
});

// =====================================================================
// Admin sign-in
// =====================================================================

function adminInput(b, { password = true } = {}) {
  const name = str(b.name, 80);
  const email = str(b.email, 120).toLowerCase();
  const pw = String(b.password || '');
  if (!name) fail(400, 'Name is required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address.');
  if (password && pw.length < 10) fail(400, 'Use a password of at least 10 characters.');
  return { name, email, password: pw };
}

route('GET', '/api/admin/status', null, async (ctx) => {
  const n = await first(ctx.db, `SELECT COUNT(*) AS n FROM admins`);
  const s = await getSession(ctx, 'admin');
  const admin = s && (await first(ctx.db, `SELECT id, name, email FROM admins WHERE id = ?`, s.subject));
  return json({ needsSetup: !n?.n, admin: admin || null, setupConfigured: !!ctx.env.SETUP_CODE });
});

route('POST', '/api/admin/setup', null, async (ctx) => {
  const n = await first(ctx.db, `SELECT COUNT(*) AS n FROM admins`);
  if (n?.n) fail(409, 'Setup is already done. Sign in instead.');
  if (!ctx.env.SETUP_CODE) fail(503, 'The SETUP_CODE secret is not set yet. See the README.');
  if (await tooManyAttempts(ctx.db, ctx.ip, 'admin')) fail(429, 'Too many tries. Wait 15 minutes, then try again.');
  if (!safeEqual(String(ctx.body.setupCode || '').trim(), String(ctx.env.SETUP_CODE).trim())) {
    await recordFailure(ctx.db, ctx.ip, 'admin');
    fail(401, "That setup code isn't right.");
  }
  const { name, email, password } = adminInput(ctx.body);
  const r = await first(ctx.db, `INSERT INTO admins (name, email, pass, created_at) VALUES (?, ?, ?, ?) RETURNING id`, name, email, await hashPassword(password), nowIso());
  await activeEvent(ctx.db);
  return json({ ok: true }, 200, { 'set-cookie': await startSession(ctx, 'admin', r.id) });
});

route('POST', '/api/admin/login', null, async (ctx) => {
  if (await tooManyAttempts(ctx.db, ctx.ip, 'admin')) fail(429, 'Too many tries. Wait 15 minutes, then try again.');
  const email = str(ctx.body.email, 120).toLowerCase();
  const admin = await first(ctx.db, `SELECT * FROM admins WHERE email = ?`, email);
  const ok = admin && (await verifyPassword(String(ctx.body.password || ''), admin.pass));
  if (!ok) {
    await recordFailure(ctx.db, ctx.ip, 'admin');
    fail(401, 'Email or password is wrong.');
  }
  return json({ ok: true }, 200, { 'set-cookie': await startSession(ctx, 'admin', admin.id) });
});

route('POST', '/api/admin/logout', null, (ctx) => logout(ctx, 'admin'));

route('POST', '/api/admin/password', 'admin', async (ctx) => {
  const row = await first(ctx.db, `SELECT * FROM admins WHERE id = ?`, ctx.admin.id);
  if (!(await verifyPassword(String(ctx.body.current || ''), row.pass))) fail(400, 'Your current password is wrong.');
  const next = String(ctx.body.next || '');
  if (next.length < 10) fail(400, 'Use a password of at least 10 characters.');
  await run(ctx.db, `UPDATE admins SET pass = ? WHERE id = ?`, await hashPassword(next), ctx.admin.id);
  return json({ ok: true });
});

route('POST', '/api/admin/admins', 'admin', async (ctx) => {
  const { name, email, password } = adminInput(ctx.body);
  if (await first(ctx.db, `SELECT id FROM admins WHERE email = ?`, email)) fail(409, 'An admin with that email already exists.');
  await run(ctx.db, `INSERT INTO admins (name, email, pass, created_at) VALUES (?, ?, ?, ?)`, name, email, await hashPassword(password), nowIso());
  await ctx.db.batch([auditStmt(ctx, 'admin.add', 'admin', null, `${name} <${email}>`), bumpStmt(ctx)]);
  return json({ ok: true });
});

route('DELETE', '/api/admin/admins/:id', 'admin', async (ctx) => {
  const id = int(ctx.params.id);
  if (id === ctx.admin.id) fail(400, "You can't remove yourself.");
  const row = await first(ctx.db, `SELECT * FROM admins WHERE id = ?`, id);
  if (!row) fail(404, 'Admin not found.');
  await ctx.db.batch([
    ctx.db.prepare(`DELETE FROM admins WHERE id = ?`).bind(id),
    ctx.db.prepare(`DELETE FROM sessions WHERE kind = 'admin' AND subject = ?`).bind(id),
    auditStmt(ctx, 'admin.remove', 'admin', id, `${row.name} <${row.email}>`),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

// =====================================================================
// Admin: state
// =====================================================================

const eventParam = (ctx) => int(ctx.url.searchParams.get('event')) || ctx.event.id;

route('GET', '/api/admin/rev', 'admin', async (ctx) => {
  const id = eventParam(ctx);
  const ev = await first(ctx.db, `SELECT rev FROM events WHERE id = ?`, id);
  return json({ rev: ev?.rev ?? 0, eventId: id, activeEventId: ctx.event.id });
});

// Cheap polling for admin screens: returns only the scores changed since `since`,
// or {full: true} when something other than a score changed (then the screen reloads /state).
route('GET', '/api/admin/changes', 'admin', async (ctx) => {
  const id = eventParam(ctx);
  const q = ctx.url.searchParams;
  const since = int(q.get('since')) ?? -1;
  const srev = int(q.get('srev')) ?? -1;
  const ev = await first(ctx.db, `SELECT rev, srev FROM events WHERE id = ?`, id);
  if (!ev) fail(404, 'Event not found.');
  const head = { rev: ev.rev, srev: ev.srev, activeEventId: ctx.event.id };
  if (srev !== ev.srev || since > ev.rev) return json({ ...head, full: true });
  if (since === ev.rev) return json({ ...head, scores: [] });
  const rows = await all(ctx.db, `SELECT * FROM scores WHERE event_id = ? AND rev > ?`, id, since);
  return json({ ...head, scores: rows.map(mapScore) });
});

route('GET', '/api/admin/state', 'admin', async (ctx) => {
  const id = eventParam(ctx);
  const ev = await first(ctx.db, `SELECT * FROM events WHERE id = ?`, id);
  if (!ev) fail(404, 'Event not found.');
  const d = await loadEventData(ctx.db, id);
  const events = await all(ctx.db, `SELECT id, name, date, archived FROM events ORDER BY id DESC`);
  const admins = await all(ctx.db, `SELECT id, name, email FROM admins ORDER BY name COLLATE NOCASE`);
  return json({
    me: ctx.admin,
    event: eventOut(ev),
    activeEventId: ctx.event.id,
    events: events.map((e) => ({ id: e.id, name: e.name, date: e.date, archived: !!e.archived })),
    admins,
    ...d,
    serverTime: Date.now(),
  });
});

route('GET', '/api/admin/audit', 'admin', async (ctx) => {
  const id = eventParam(ctx);
  const q = ctx.url.searchParams;
  const limit = Math.min(int(q.get('limit')) || 500, 5000);
  const scoreId = int(q.get('score'));
  const rows = scoreId
    ? await all(ctx.db, `SELECT * FROM audit WHERE event_id = ? AND entity = 'score' AND entity_id = ? ORDER BY id DESC LIMIT ?`, id, scoreId, limit)
    : await all(ctx.db, `SELECT * FROM audit WHERE event_id = ? ORDER BY id DESC LIMIT ?`, id, limit);
  return json({
    entries: rows.map((r) => ({
      id: r.id,
      at: r.at,
      actor: r.actor,
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id,
      detail: r.detail,
      old: parseJson(r.old, null),
      new: parseJson(r.new, null),
    })),
  });
});

// =====================================================================
// Admin: event, settings and decisions
// =====================================================================

function cleanSetting(k, v) {
  switch (k) {
    case 'slotMinutes':
      return Math.min(60, Math.max(5, int(v) ?? DEFAULT_SETTINGS.slotMinutes));
    case 'graceMinutes':
      return Math.min(120, Math.max(0, int(v) ?? DEFAULT_SETTINGS.graceMinutes));
    case 'finalists':
      return Math.min(10, Math.max(1, int(v) ?? DEFAULT_SETTINGS.finalists));
    case 'finalsStart':
      return parseTime(v) || DEFAULT_SETTINGS.finalsStart;
    case 'normalize':
      return !!v;
    case 'helpText':
      return str(v, 200);
    case 'caseTitle':
      return str(v, 160);
    case 'caseSummary':
      return str(v, 1500);
    default:
      return v;
  }
}

route('POST', '/api/admin/event', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const ev = ctx.event;
  const before = { ...DEFAULT_SETTINGS, ...parseJson(ev.settings, {}) };
  const settings = { ...before };
  if (b.settings && typeof b.settings === 'object') {
    for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in b.settings) settings[k] = cleanSetting(k, b.settings[k]);
  }
  const name = b.name != null ? str(b.name, 120) || ev.name : ev.name;
  const date = b.date != null ? str(b.date, 20) : ev.date;
  const venue = b.venue != null ? str(b.venue, 160) : ev.venue;
  const changed = Object.keys(settings).filter((k) => settings[k] !== before[k]);
  const stmts = [
    ctx.db.prepare(`UPDATE events SET name = ?, date = ?, venue = ?, settings = ? WHERE id = ?`).bind(name, date, venue, JSON.stringify(settings), ev.id),
    bumpStmt(ctx),
  ];
  if (changed.length) {
    stmts.push(
      auditStmt(
        ctx,
        'settings.update',
        'event',
        ev.id,
        changed.join(', '),
        Object.fromEntries(changed.map((k) => [k, before[k]])),
        Object.fromEntries(changed.map((k) => [k, settings[k]]))
      )
    );
  }
  await ctx.db.batch(stmts);
  return json({ ok: true });
});

route('POST', '/api/admin/decisions', 'admin', async (ctx) => {
  writable(ctx);
  const dec = parseJson(ctx.event.decisions, {});
  const b = ctx.body;
  if (b.manual && typeof b.manual === 'object') {
    dec.manual ??= {};
    for (const k of KINDS) {
      if (Array.isArray(b.manual[k])) dec.manual[k] = b.manual[k].map(Number).filter(Number.isInteger).slice(0, 500);
    }
  }
  if ('bestSpeaker' in b) {
    dec.bestSpeaker = b.bestSpeaker ? { teamId: int(b.bestSpeaker.teamId), student: str(b.bestSpeaker.student, 120) } : null;
  }
  await ctx.db.batch([
    ctx.db.prepare(`UPDATE events SET decisions = ? WHERE id = ?`).bind(JSON.stringify(dec), ctx.event.id),
    auditStmt(ctx, 'results.decision', 'event', ctx.event.id, Object.keys(b).join(', '), null, b),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

// =====================================================================
// Admin: rooms, teams, forms, rounds
// =====================================================================

route('POST', '/api/admin/rooms', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const name = str(b.name, 60);
  if (!name) fail(400, 'Room name is required.');
  const id = int(b.id);
  const dup = await first(ctx.db, `SELECT id FROM rooms WHERE event_id = ? AND lower(name) = lower(?) AND id != ?`, ctx.event.id, name, id || 0);
  if (dup) fail(409, `There is already a room called ${name}.`);
  if (id) {
    await own(ctx, 'rooms', id);
    await run(ctx.db, `UPDATE rooms SET name = ?, location = ? WHERE id = ?`, name, str(b.location, 120), id);
  } else {
    const max = await first(ctx.db, `SELECT COALESCE(MAX(ord), 0) AS m FROM rooms WHERE event_id = ?`, ctx.event.id);
    await run(ctx.db, `INSERT INTO rooms (event_id, name, location, ord) VALUES (?, ?, ?, ?)`, ctx.event.id, name, str(b.location, 120), max.m + 1);
  }
  await bump(ctx);
  return json({ ok: true });
});

route('DELETE', '/api/admin/rooms/:id', 'admin', async (ctx) => {
  writable(ctx);
  const room = await own(ctx, 'rooms', int(ctx.params.id));
  const used = await first(
    ctx.db,
    `SELECT (SELECT COUNT(*) FROM slots WHERE room_id = ?1) + (SELECT COUNT(*) FROM assignments WHERE room_id = ?1) AS n`,
    room.id
  );
  if (used.n) fail(409, `Move teams and judges out of ${room.name} first.`);
  await ctx.db.batch([ctx.db.prepare(`DELETE FROM rooms WHERE id = ?`).bind(room.id), bumpStmt(ctx)]);
  return json({ ok: true });
});

route('POST', '/api/admin/teams', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const name = str(b.name, 80);
  if (!name) fail(400, 'Team name is required.');
  const id = int(b.id);
  const members = (Array.isArray(b.members) ? b.members : splitList(b.members)).map((m) => str(m, 80)).filter(Boolean).slice(0, 8);
  const dup = await first(ctx.db, `SELECT id FROM teams WHERE event_id = ? AND lower(name) = lower(?) AND id != ?`, ctx.event.id, name, id || 0);
  if (dup) fail(409, `There is already a team called ${name}.`);
  if (id) {
    await own(ctx, 'teams', id);
    await run(ctx.db, `UPDATE teams SET name = ?, school = ?, members = ? WHERE id = ?`, name, str(b.school, 160), JSON.stringify(members), id);
  } else {
    await run(ctx.db, `INSERT INTO teams (event_id, name, school, members) VALUES (?, ?, ?, ?)`, ctx.event.id, name, str(b.school, 160), JSON.stringify(members));
  }
  await bump(ctx);
  return json({ ok: true });
});

route('DELETE', '/api/admin/teams/:id', 'admin', async (ctx) => {
  writable(ctx);
  const team = await own(ctx, 'teams', int(ctx.params.id));
  const sub = await first(ctx.db, `SELECT COUNT(*) AS n FROM scores WHERE team_id = ? AND status = 'submitted'`, team.id);
  if (sub.n) fail(409, `${team.name} has submitted scores. Delete those scores first if the team really withdrew.`);
  await ctx.db.batch([
    ctx.db.prepare(`DELETE FROM scores WHERE team_id = ?`).bind(team.id),
    ctx.db.prepare(`DELETE FROM slots WHERE team_id = ?`).bind(team.id),
    ctx.db.prepare(`DELETE FROM conflicts WHERE team_id = ?`).bind(team.id),
    ctx.db.prepare(`DELETE FROM teams WHERE id = ?`).bind(team.id),
    auditStmt(ctx, 'team.delete', 'team', team.id, team.name),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

function cleanCriteria(list) {
  if (!Array.isArray(list) || !list.length) fail(400, 'Add at least one criterion.');
  if (list.length > 12) fail(400, 'Use 12 criteria or fewer.');
  const keys = new Set();
  return list.map((c, i) => {
    const name = str(c.name, 60);
    if (!name) fail(400, `Criterion ${i + 1} needs a name.`);
    let key = str(c.key, 30).toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!key) key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'c' + (i + 1);
    let k = key;
    let n = 2;
    while (keys.has(k)) k = key + '_' + n++;
    keys.add(k);
    const weight = Number(c.weight);
    if (!Number.isFinite(weight) || weight < 0 || weight > 100) fail(400, `${name}: weight must be between 0 and 100.`);
    const min = int(c.min) ?? 1;
    const max = int(c.max) ?? 10;
    if (min < 0 || max <= min || max > 100) fail(400, `${name}: the scale must go from a low number up to at most 100.`);
    return { key: k, name, weight, min, max, hint: str(c.hint, 200), tiebreak: Math.min(5, Math.max(0, int(c.tiebreak) || 0)) };
  });
}

route('POST', '/api/admin/forms', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const name = str(b.name, 80);
  if (!name) fail(400, 'Form name is required.');
  const criteria = cleanCriteria(b.criteria);
  const id = int(b.id);
  if (id) {
    const before = await own(ctx, 'forms', id);
    await ctx.db.batch([
      ctx.db.prepare(`UPDATE forms SET name = ?, criteria = ?, speaker = ? WHERE id = ?`).bind(name, JSON.stringify(criteria), b.speaker ? 1 : 0, id),
      auditStmt(ctx, 'form.update', 'form', id, name, { criteria: parseJson(before.criteria, []), speaker: !!before.speaker }, { criteria, speaker: !!b.speaker }),
      bumpStmt(ctx),
    ]);
  } else {
    await ctx.db.batch([
      ctx.db.prepare(`INSERT INTO forms (event_id, name, criteria, speaker) VALUES (?, ?, ?, ?)`).bind(ctx.event.id, name, JSON.stringify(criteria), b.speaker ? 1 : 0),
      bumpStmt(ctx),
    ]);
  }
  return json({ ok: true });
});

route('POST', '/api/admin/rounds', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const id = int(b.id);
  const cur = id ? await own(ctx, 'rounds', id) : { name: '', kind: 'prelim', ord: 99, form_id: null, weight: 1, status: 'hidden' };
  const name = b.name != null ? str(b.name, 60) : cur.name;
  if (!name) fail(400, 'Round name is required.');
  const kind = b.kind != null ? String(b.kind) : cur.kind;
  if (!KINDS.includes(kind)) fail(400, 'Unknown round type.');
  const status = b.status != null ? String(b.status) : cur.status;
  if (!STATUSES.includes(status)) fail(400, 'Unknown status.');
  let formId = b.formId !== undefined ? int(b.formId) : cur.form_id;
  if (formId) await own(ctx, 'forms', formId);
  const weight = b.weight != null ? Math.min(10, Math.max(0, Number(b.weight) || 0)) : cur.weight;
  const stmts = [];
  if (id) {
    stmts.push(ctx.db.prepare(`UPDATE rounds SET name = ?, kind = ?, form_id = ?, weight = ?, status = ? WHERE id = ?`).bind(name, kind, formId, weight, status, id));
    if (status !== cur.status) stmts.push(auditStmt(ctx, 'round.status', 'round', id, name, { status: cur.status }, { status }));
    if (weight !== cur.weight) stmts.push(auditStmt(ctx, 'round.weight', 'round', id, name, { weight: cur.weight }, { weight }));
  } else {
    if (!formId) {
      const f = await first(ctx.db, `SELECT id FROM forms WHERE event_id = ? ORDER BY id LIMIT 1`, ctx.event.id);
      formId = f?.id ?? null;
    }
    const max = await first(ctx.db, `SELECT COALESCE(MAX(ord), 0) AS m FROM rounds WHERE event_id = ?`, ctx.event.id);
    stmts.push(
      ctx.db
        .prepare(`INSERT INTO rounds (event_id, name, kind, ord, form_id, weight, status) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind(ctx.event.id, name, kind, max.m + 1, formId, weight, status)
    );
  }
  stmts.push(bumpStmt(ctx));
  await ctx.db.batch(stmts);
  return json({ ok: true });
});

route('DELETE', '/api/admin/rounds/:id', 'admin', async (ctx) => {
  writable(ctx);
  const round = await own(ctx, 'rounds', int(ctx.params.id));
  const n = await first(ctx.db, `SELECT COUNT(*) AS n FROM scores WHERE round_id = ?`, round.id);
  if (n.n) fail(409, `${round.name} already has scores, so it can't be deleted.`);
  await ctx.db.batch([
    ctx.db.prepare(`DELETE FROM slots WHERE round_id = ?`).bind(round.id),
    ctx.db.prepare(`DELETE FROM assignments WHERE round_id = ?`).bind(round.id),
    ctx.db.prepare(`DELETE FROM rounds WHERE id = ?`).bind(round.id),
    auditStmt(ctx, 'round.delete', 'round', round.id, round.name),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

// =====================================================================
// Admin: schedule (slots)
// =====================================================================

route('POST', '/api/admin/slots', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const round = await own(ctx, 'rounds', int(b.roundId));
  const team = await own(ctx, 'teams', int(b.teamId));
  const roomId = b.roomId == null || b.roomId === '' ? null : (await own(ctx, 'rooms', int(b.roomId))).id;
  const start = parseTime(b.start);
  if (start === undefined) fail(400, 'Enter the time like 1:30 PM or 13:30.');
  const link = validUrl(str(b.link, 500));
  if (link === null) fail(400, 'Links must start with https://');
  const id = int(b.id);
  const clash = await first(ctx.db, `SELECT id FROM slots WHERE round_id = ? AND team_id = ? AND id != ?`, round.id, team.id, id || 0);
  if (id) {
    const cur = await own(ctx, 'slots', id);
    if (clash) fail(409, `${team.name} is already scheduled in ${round.name}.`);
    if (cur.team_id !== team.id) {
      const n = await first(ctx.db, `SELECT COUNT(*) AS n FROM scores WHERE round_id = ? AND team_id = ?`, round.id, cur.team_id);
      if (n.n) fail(409, 'This slot already has scores, so the team can’t be swapped.');
    }
  }
  if (roomId && start) {
    const busy = await first(
      ctx.db,
      `SELECT t.name FROM slots s JOIN teams t ON t.id = s.team_id WHERE s.round_id = ? AND s.room_id = ? AND s.start = ? AND s.team_id != ? AND s.id != ?`,
      round.id,
      roomId,
      start,
      team.id,
      id || 0
    );
    if (busy) fail(409, `${busy.name} is already in that room at that time.`);
  }
  if (id) {
    await run(ctx.db, `UPDATE slots SET round_id = ?, team_id = ?, room_id = ?, start = ?, link = ? WHERE id = ?`, round.id, team.id, roomId, start, link, id);
  } else {
    await run(
      ctx.db,
      `INSERT INTO slots (event_id, round_id, room_id, team_id, start, link) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (round_id, team_id) DO UPDATE SET room_id = excluded.room_id, start = excluded.start, link = excluded.link`,
      ctx.event.id,
      round.id,
      roomId,
      team.id,
      start,
      link
    );
  }
  await bump(ctx);
  return json({ ok: true });
});

route('DELETE', '/api/admin/slots/:id', 'admin', async (ctx) => {
  writable(ctx);
  const slot = await own(ctx, 'slots', int(ctx.params.id));
  const n = await first(ctx.db, `SELECT COUNT(*) AS n FROM scores WHERE round_id = ? AND team_id = ?`, slot.round_id, slot.team_id);
  if (n.n) fail(409, 'This slot already has scores. Delete them first.');
  await ctx.db.batch([ctx.db.prepare(`DELETE FROM slots WHERE id = ?`).bind(slot.id), bumpStmt(ctx)]);
  return json({ ok: true });
});

route('POST', '/api/admin/slots/shift', 'admin', async (ctx) => {
  writable(ctx);
  const round = await own(ctx, 'rounds', int(ctx.body.roundId));
  const minutes = int(ctx.body.minutes);
  if (!minutes || Math.abs(minutes) > 240) fail(400, 'Shift by between 1 and 240 minutes.');
  const roomId = int(ctx.body.roomId);
  const slots = await all(ctx.db, `SELECT id, start FROM slots WHERE round_id = ? AND start IS NOT NULL${roomId ? ' AND room_id = ?' : ''}`, ...[round.id, ...(roomId ? [roomId] : [])]);
  if (!slots.length) fail(400, 'No timed slots to shift.');
  const rows = slots.map((s) => ({ id: s.id, start: fromMinutes(toMinutes(s.start) + minutes) }));
  await ctx.db.batch([
    ctx.db
      .prepare(
        `UPDATE slots SET start = (SELECT json_extract(value, '$.start') FROM json_each(?1) WHERE json_extract(value, '$.id') = slots.id)
         WHERE id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))`
      )
      .bind(JSON.stringify(rows)),
    auditStmt(ctx, 'schedule.shift', 'round', round.id, `${round.name}${roomId ? ' (one room)' : ''} ${minutes > 0 ? '+' : ''}${minutes} min`),
    bumpStmt(ctx),
  ]);
  return json({ ok: true, shifted: rows.length });
});

route('POST', '/api/admin/slots/fill', 'admin', async (ctx) => {
  writable(ctx);
  const round = await own(ctx, 'rounds', int(ctx.body.roundId));
  const r = await ctx.db
    .prepare(
      `INSERT INTO slots (event_id, round_id, room_id, team_id, start, link)
       SELECT ?1, ?2, NULL, t.id, NULL, '' FROM teams t
       WHERE t.event_id = ?1 AND NOT EXISTS (SELECT 1 FROM slots s WHERE s.round_id = ?2 AND s.team_id = t.id)`
    )
    .bind(ctx.event.id, round.id)
    .run();
  await bump(ctx);
  return json({ ok: true, added: r.meta?.changes ?? 0 });
});

// =====================================================================
// Admin: judges, assignments, conflicts
// =====================================================================

async function insertJudge(ctx, j) {
  for (let i = 0; i < 4; i++) {
    try {
      return await first(
        ctx.db,
        `INSERT INTO judges (event_id, name, email, org, code, role) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
        ctx.event.id,
        j.name,
        j.email,
        j.org,
        newCode(),
        j.role
      );
    } catch (e) {
      if (!String(e?.message || e).includes('UNIQUE')) throw e;
    }
  }
  fail(500, 'Could not create a unique access code. Try again.');
}

function judgeInput(b) {
  const name = str(b.name, 80);
  if (!name) fail(400, 'Judge name is required.');
  const email = str(b.email, 120).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'That email address looks wrong.');
  return { name, email, org: str(b.org, 120), role: b.role === 'head' ? 'head' : 'judge' };
}

route('POST', '/api/admin/judges', 'admin', async (ctx) => {
  writable(ctx);
  const j = judgeInput(ctx.body);
  const id = int(ctx.body.id);
  if (id) {
    await own(ctx, 'judges', id);
    await run(ctx.db, `UPDATE judges SET name = ?, email = ?, org = ?, role = ? WHERE id = ?`, j.name, j.email, j.org, j.role, id);
    await bump(ctx);
    return json({ ok: true, id });
  }
  const r = await insertJudge(ctx, j);
  await bump(ctx);
  return json({ ok: true, id: r.id });
});

route('DELETE', '/api/admin/judges/:id', 'admin', async (ctx) => {
  writable(ctx);
  const judge = await own(ctx, 'judges', int(ctx.params.id));
  const sub = await first(ctx.db, `SELECT COUNT(*) AS n FROM scores WHERE judge_id = ? AND status = 'submitted'`, judge.id);
  if (sub.n) fail(409, `${judge.name} has submitted scores. Remove their assignments instead, or delete those scores first.`);
  await ctx.db.batch([
    ctx.db.prepare(`DELETE FROM scores WHERE judge_id = ?`).bind(judge.id),
    ctx.db.prepare(`DELETE FROM assignments WHERE judge_id = ?`).bind(judge.id),
    ctx.db.prepare(`DELETE FROM conflicts WHERE judge_id = ?`).bind(judge.id),
    ctx.db.prepare(`DELETE FROM sessions WHERE kind = 'judge' AND subject = ?`).bind(judge.id),
    ctx.db.prepare(`DELETE FROM judges WHERE id = ?`).bind(judge.id),
    auditStmt(ctx, 'judge.delete', 'judge', judge.id, judge.name),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

route('POST', '/api/admin/judges/:id/code', 'admin', async (ctx) => {
  writable(ctx);
  const judge = await own(ctx, 'judges', int(ctx.params.id));
  for (let i = 0; i < 4; i++) {
    try {
      await ctx.db.batch([
        ctx.db.prepare(`UPDATE judges SET code = ?, invited_at = NULL WHERE id = ?`).bind(newCode(), judge.id),
        ctx.db.prepare(`DELETE FROM sessions WHERE kind = 'judge' AND subject = ?`).bind(judge.id),
        auditStmt(ctx, 'judge.code', 'judge', judge.id, `New access code for ${judge.name}`),
        bumpStmt(ctx),
      ]);
      return json({ ok: true });
    } catch (e) {
      if (!String(e?.message || e).includes('UNIQUE')) throw e;
    }
  }
  fail(500, 'Could not create a unique access code. Try again.');
});

route('POST', '/api/admin/judges/:id/invited', 'admin', async (ctx) => {
  const judge = await own(ctx, 'judges', int(ctx.params.id));
  await ctx.db.batch([ctx.db.prepare(`UPDATE judges SET invited_at = ? WHERE id = ?`).bind(nowIso(), judge.id), bumpStmt(ctx)]);
  return json({ ok: true });
});

route('POST', '/api/admin/assignments', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const judge = await own(ctx, 'judges', int(b.judgeId));
  const round = await own(ctx, 'rounds', int(b.roundId));
  if (ENTRY_KINDS.includes(round.kind)) fail(400, 'Deliverable and Spotlight are marked by the exec team, not judges.');
  if (!b.assign) {
    await ctx.db.batch([ctx.db.prepare(`DELETE FROM assignments WHERE judge_id = ? AND round_id = ?`).bind(judge.id, round.id), bumpStmt(ctx)]);
    return json({ ok: true });
  }
  const roomId = b.roomId == null || b.roomId === '' ? null : (await own(ctx, 'rooms', int(b.roomId))).id;
  if (round.kind === 'prelim' && roomId == null) fail(400, 'Pick a room for this round.');
  await ctx.db.batch([
    ctx.db
      .prepare(
        `INSERT INTO assignments (judge_id, round_id, room_id, event_id) VALUES (?, ?, ?, ?)
         ON CONFLICT (judge_id, round_id) DO UPDATE SET room_id = excluded.room_id`
      )
      .bind(judge.id, round.id, roomId, ctx.event.id),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

route('POST', '/api/admin/conflicts', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const judge = await own(ctx, 'judges', int(b.judgeId));
  const team = await own(ctx, 'teams', int(b.teamId));
  if (b.on) {
    await ctx.db.batch([
      ctx.db
        .prepare(`INSERT INTO conflicts (judge_id, team_id, event_id, note) VALUES (?, ?, ?, ?) ON CONFLICT (judge_id, team_id) DO UPDATE SET note = excluded.note`)
        .bind(judge.id, team.id, ctx.event.id, str(b.note, 120)),
      ctx.db.prepare(`DELETE FROM scores WHERE judge_id = ? AND team_id = ? AND status = 'draft'`).bind(judge.id, team.id),
      auditStmt(ctx, 'conflict.add', 'judge', judge.id, `${judge.name} recused from ${team.name}`),
      bumpStmt(ctx),
    ]);
    const sub = await first(ctx.db, `SELECT COUNT(*) AS n FROM scores WHERE judge_id = ? AND team_id = ? AND status = 'submitted'`, judge.id, team.id);
    return json({ ok: true, warning: sub.n ? `${judge.name} already submitted a score for ${team.name}. Delete it in Scores if it shouldn't count.` : '' });
  }
  await ctx.db.batch([
    ctx.db.prepare(`DELETE FROM conflicts WHERE judge_id = ? AND team_id = ?`).bind(judge.id, team.id),
    auditStmt(ctx, 'conflict.remove', 'judge', judge.id, `${judge.name} no longer recused from ${team.name}`),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

// =====================================================================
// Admin: CSV import (the browser parses the file; the server checks and applies it)
// =====================================================================

function rowGetter(raw) {
  const m = new Map();
  for (const [k, v] of Object.entries(raw || {})) m.set(norm(k), String(v ?? '').trim());
  return (...aliases) => {
    for (const a of aliases) {
      const v = m.get(a);
      if (v) return v;
    }
    return '';
  };
}

function roundMatcher(rounds) {
  const map = new Map();
  for (const r of rounds) {
    const n = norm(r.name);
    map.set(n, r);
    map.set(n.replace(/ /g, ''), r);
    const digit = n.match(/(\d+)/);
    if (digit && r.kind === 'prelim') {
      map.set(digit[1], r);
      map.set('r' + digit[1], r);
      map.set('r ' + digit[1], r);
    }
  }
  return (v) => map.get(norm(v)) || map.get(norm(v).replace(/ /g, '')) || null;
}

function roomMatcher(rooms) {
  const map = new Map();
  for (const r of rooms) {
    const n = norm(r.name);
    map.set(n, r);
    map.set(n.replace(/^room /, ''), r);
  }
  return (v) => map.get(norm(v)) || map.get(norm(v).replace(/^room /, '')) || null;
}

function planTeams(rows, d) {
  const existing = new Map(d.teams.map((t) => [t.name.toLowerCase(), t]));
  const seen = new Set();
  return rows.map((raw, i) => {
    const get = rowGetter(raw);
    const line = i + 2;
    const name = str(get('team', 'team name', 'name'), 80);
    if (!name) return { line, status: 'error', message: 'Missing team name' };
    if (seen.has(name.toLowerCase())) return { line, name, status: 'error', message: 'This team appears twice in the file' };
    seen.add(name.toLowerCase());
    const members = splitList(get('members', 'students', 'roster', 'team members', 'member names', 'member', 'student'));
    for (let k = 1; k <= 6; k++) {
      const v = get(`member ${k}`, `student ${k}`);
      if (v) members.push(v);
    }
    const ex = existing.get(name.toLowerCase());
    const school = str(get('school', 'schools', 'school s'), 160);
    return {
      line,
      name,
      school: school || ex?.school || '',
      members: (members.length ? members : ex?.members || []).map((m) => str(m, 80)).slice(0, 8),
      id: ex?.id,
      status: ex ? 'update' : 'new',
      message: '',
    };
  });
}

function planSchedule(rows, d) {
  const findRound = roundMatcher(d.rounds);
  const findRoom = roomMatcher(d.rooms);
  const teams = new Map(d.teams.map((t) => [t.name.toLowerCase(), t]));
  const newRooms = new Map();
  const newTeams = new Map();
  const taken = new Map(); // round|room|start -> team name
  const inFile = new Set();
  const replaced = new Set(); // round|team being rewritten by this file
  const plans = rows.map((raw, i) => {
    const get = rowGetter(raw);
    const line = i + 2;
    const roundV = get('round', 'round name');
    const teamV = str(get('team', 'team name'), 80);
    const roomV = str(get('room', 'room name'), 60);
    const startV = get('start', 'time', 'start time', 'slot', 'slot time');
    const linkV = str(get('link', 'url', 'entry', 'file', 'video'), 500);
    const round = findRound(roundV);
    if (!round) return { line, status: 'error', message: roundV ? `Unknown round "${roundV}"` : 'Missing round' };
    if (!teamV) return { line, status: 'error', message: 'Missing team' };
    const key = round.id + '|' + teamV.toLowerCase();
    if (inFile.has(key)) return { line, status: 'error', message: `${teamV} is listed twice for ${round.name}` };
    inFile.add(key);
    const notes = [];
    let room = null;
    if (roomV) {
      room = findRoom(roomV);
      if (!room) {
        const k = roomV.toLowerCase();
        if (!newRooms.has(k)) newRooms.set(k, { name: /^[a-z0-9]$/i.test(roomV) ? 'Room ' + roomV.toUpperCase() : roomV });
        room = newRooms.get(k);
        notes.push(`New room ${room.name}`);
      }
    } else if (round.kind === 'prelim') return { line, status: 'error', message: `${round.name} needs a room` };
    const start = parseTime(startV);
    if (start === undefined) return { line, status: 'error', message: `Can't read the time "${startV}"` };
    if (!start && round.kind === 'prelim') notes.push('No time');
    const link = validUrl(linkV);
    if (link === null) return { line, status: 'error', message: 'Link must start with https://' };
    let team = teams.get(teamV.toLowerCase());
    if (!team) {
      if (!newTeams.has(teamV.toLowerCase())) newTeams.set(teamV.toLowerCase(), { name: teamV });
      team = newTeams.get(teamV.toLowerCase());
      notes.push('New team');
    }
    if (room && start) {
      const k = round.id + '|' + room.name.toLowerCase() + '|' + start;
      if (taken.has(k)) return { line, status: 'error', message: `${taken.get(k)} is already in ${room.name} at that time` };
      taken.set(k, team.name);
    }
    if (team.id) replaced.add(round.id + '|' + team.id);
    const exists = team.id && d.slots.some((s) => s.roundId === round.id && s.teamId === team.id);
    return { line, status: exists ? 'update' : 'new', round: round.id, roundName: round.name, room: room?.name ?? null, team: team.name, start, link: link || '', message: notes.join(' · ') };
  });
  // Clashes with slots already saved that this file doesn't rewrite
  const roomName = new Map(d.rooms.map((r) => [r.id, r.name.toLowerCase()]));
  const teamName = new Map(d.teams.map((t) => [t.id, t.name]));
  for (const s of d.slots) {
    if (!s.roomId || !s.start || replaced.has(s.roundId + '|' + s.teamId)) continue;
    const k = s.roundId + '|' + roomName.get(s.roomId) + '|' + s.start;
    const p = plans.find((x) => x.status !== 'error' && x.room && x.round + '|' + x.room.toLowerCase() + '|' + x.start === k);
    if (p) Object.assign(p, { status: 'error', message: `${teamName.get(s.teamId)} is already in ${p.room} at that time` });
  }
  return { plans, newRooms: [...newRooms.values()], newTeams: [...newTeams.values()] };
}

function planJudges(rows, d) {
  const findRoom = roomMatcher(d.rooms);
  const teams = new Map(d.teams.map((t) => [t.name.toLowerCase(), t]));
  const byEmail = new Map(d.judges.filter((j) => j.email).map((j) => [j.email.toLowerCase(), j]));
  const byName = new Map(d.judges.map((j) => [j.name.toLowerCase(), j]));
  // Match columns to rounds: "Round 1", "Round 1 room", "R1", "Finals", "Deliverable panel"...
  const headers = new Set();
  for (const r of rows) for (const k of Object.keys(r || {})) headers.add(k);
  const roundCols = [];
  for (const h of headers) {
    const n = norm(h).replace(/ (room|panel|assignment)$/, '');
    const r = d.rounds.filter((x) => !ENTRY_KINDS.includes(x.kind)).find((x) => {
      const rn = norm(x.name);
      const digit = rn.match(/(\d+)/);
      return n === rn || n === rn.replace(/ /g, '') || (digit && x.kind === 'prelim' && (n === 'r' + digit[1] || n === 'r ' + digit[1]));
    });
    if (r && !roundCols.some((c) => c.round.id === r.id)) roundCols.push({ header: h, round: r });
  }
  const seen = new Set();
  const plans = rows.map((raw, i) => {
    const get = rowGetter(raw);
    const line = i + 2;
    const name = str(get('name', 'judge', 'judge name', 'full name'), 80);
    if (!name) return { line, status: 'error', message: 'Missing name' };
    const email = str(get('email', 'email address', 'e mail'), 120).toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { line, name, status: 'error', message: 'Email looks wrong' };
    const id = (email || name).toLowerCase();
    if (seen.has(id)) return { line, name, status: 'error', message: 'This judge appears twice in the file' };
    seen.add(id);
    const ex = (email && byEmail.get(email)) || byName.get(name.toLowerCase());
    const notes = [];
    const assign = [];
    for (const c of roundCols) {
      const v = String(raw[c.header] ?? '').trim();
      if (!v || /^(no|n|0|false|-|—)$/i.test(v)) {
        assign.push({ round: c.round.id, remove: true });
        continue;
      }
      const room = findRoom(v);
      if (room) assign.push({ round: c.round.id, room: room.id });
      else if (/^(yes|y|x|1|true|✓|✔|panel|all)$/i.test(v) && c.round.kind !== 'prelim') assign.push({ round: c.round.id, room: null });
      else return { line, name, status: 'error', message: `Unknown room "${v}" for ${c.round.name}` };
    }
    const conflicts = [];
    for (const t of splitList(get('conflicts', 'conflict', 'conflicts of interest', 'coi', 'recuse', 'recused from'))) {
      const team = teams.get(t.toLowerCase());
      if (team) conflicts.push(team.id);
      else notes.push(`Unknown team "${t}" skipped`);
    }
    const roleV = get('role', 'type');
    return {
      line,
      name,
      email: email || ex?.email || '',
      org: str(get('organization', 'organisation', 'org', 'company', 'employer'), 120) || ex?.org || '',
      role: roleV ? (/head/i.test(roleV) ? 'head' : 'judge') : ex?.role || 'judge',
      id: ex?.id,
      assign,
      conflicts,
      status: ex ? 'update' : 'new',
      message: notes.join(' · '),
    };
  });
  return { plans, roundCols: roundCols.map((c) => ({ header: c.header, round: c.round.name })) };
}

route('POST', '/api/admin/import', 'admin', async (ctx) => {
  writable(ctx);
  const { kind, rows, apply } = ctx.body;
  if (!Array.isArray(rows)) fail(400, 'No rows to import.');
  if (rows.length > 1000) fail(400, 'Import up to 1000 rows at a time.');
  const d = await loadEventData(ctx.db, ctx.event.id);
  const db = ctx.db;
  const ev = ctx.event.id;
  let plans;
  let extra = {};

  if (kind === 'teams') {
    plans = planTeams(rows, d);
    if (apply) {
      const ok = plans.filter((p) => p.status !== 'error');
      const add = ok.filter((p) => p.status === 'new').map((p) => ({ name: p.name, school: p.school, members: JSON.stringify(p.members) }));
      const upd = ok.filter((p) => p.status === 'update').map((p) => ({ id: p.id, school: p.school, members: JSON.stringify(p.members) }));
      await db.batch([
        db
          .prepare(
            `INSERT INTO teams (event_id, name, school, members)
             SELECT ?, json_extract(value, '$.name'), json_extract(value, '$.school'), json_extract(value, '$.members') FROM json_each(?)`
          )
          .bind(ev, JSON.stringify(add)),
        db
          .prepare(
            `UPDATE teams SET
               school = (SELECT json_extract(value, '$.school') FROM json_each(?1) WHERE json_extract(value, '$.id') = teams.id),
               members = (SELECT json_extract(value, '$.members') FROM json_each(?1) WHERE json_extract(value, '$.id') = teams.id)
             WHERE id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))`
          )
          .bind(JSON.stringify(upd)),
        auditStmt(ctx, 'import.teams', 'event', ev, `${add.length} new, ${upd.length} updated`),
        bumpStmt(ctx),
      ]);
    }
  } else if (kind === 'schedule') {
    const p = planSchedule(rows, d);
    plans = p.plans;
    if (apply) {
      const ok = plans.filter((x) => x.status !== 'error');
      const usedRooms = new Set(ok.map((x) => x.room?.toLowerCase()).filter(Boolean));
      const usedTeams = new Set(ok.map((x) => x.team.toLowerCase()));
      const rooms = p.newRooms.filter((r) => usedRooms.has(r.name.toLowerCase()));
      const teams = p.newTeams.filter((t) => usedTeams.has(t.name.toLowerCase()));
      const maxOrd = d.rooms.reduce((m, r) => Math.max(m, r.ord || 0), 0);
      await db.batch([
        db
          .prepare(
            `INSERT INTO rooms (event_id, name, location, ord)
             SELECT ?, json_extract(value, '$.name'), '', ? + key + 1 FROM json_each(?)`
          )
          .bind(ev, maxOrd, JSON.stringify(rooms)),
        db
          .prepare(`INSERT INTO teams (event_id, name, school, members) SELECT ?, json_extract(value, '$.name'), '', '[]' FROM json_each(?)`)
          .bind(ev, JSON.stringify(teams)),
        db
          .prepare(
            `INSERT INTO slots (event_id, round_id, room_id, team_id, start, link)
             SELECT ?1, json_extract(j.value, '$.round'),
               (SELECT id FROM rooms WHERE event_id = ?1 AND lower(name) = lower(json_extract(j.value, '$.room'))),
               (SELECT id FROM teams WHERE event_id = ?1 AND lower(name) = lower(json_extract(j.value, '$.team'))),
               json_extract(j.value, '$.start'), json_extract(j.value, '$.link')
             FROM json_each(?2) j WHERE true
             ON CONFLICT (round_id, team_id) DO UPDATE SET room_id = excluded.room_id, start = excluded.start,
               link = CASE WHEN excluded.link != '' THEN excluded.link ELSE slots.link END`
          )
          .bind(ev, JSON.stringify(ok.map((x) => ({ round: x.round, room: x.room, team: x.team, start: x.start, link: x.link })))),
        auditStmt(ctx, 'import.schedule', 'event', ev, `${ok.length} slots`),
        bumpStmt(ctx),
      ]);
    }
  } else if (kind === 'judges') {
    const p = planJudges(rows, d);
    plans = p.plans;
    extra = { roundCols: p.roundCols };
    if (apply) {
      const ok = plans.filter((x) => x.status !== 'error');
      const add = ok.filter((x) => x.status === 'new').map((x) => ({ name: x.name, email: x.email, org: x.org, role: x.role, code: newCode() }));
      const upd = ok.filter((x) => x.status === 'update').map((x) => ({ id: x.id, name: x.name, email: x.email, org: x.org, role: x.role }));
      await db.batch([
        db
          .prepare(
            `INSERT INTO judges (event_id, name, email, org, code, role)
             SELECT ?, json_extract(value, '$.name'), json_extract(value, '$.email'), json_extract(value, '$.org'),
               json_extract(value, '$.code'), json_extract(value, '$.role') FROM json_each(?)`
          )
          .bind(ev, JSON.stringify(add)),
        db
          .prepare(
            `UPDATE judges SET
               name = (SELECT json_extract(value, '$.name') FROM json_each(?1) WHERE json_extract(value, '$.id') = judges.id),
               email = (SELECT json_extract(value, '$.email') FROM json_each(?1) WHERE json_extract(value, '$.id') = judges.id),
               org = (SELECT json_extract(value, '$.org') FROM json_each(?1) WHERE json_extract(value, '$.id') = judges.id),
               role = (SELECT json_extract(value, '$.role') FROM json_each(?1) WHERE json_extract(value, '$.id') = judges.id)
             WHERE id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))`
          )
          .bind(JSON.stringify(upd)),
      ]);
      // Map every planned row to a judge id (new judges are found by their fresh code).
      const codes = new Map(add.map((a, i) => [ok.filter((x) => x.status === 'new')[i], a.code]));
      const judges = await all(db, `SELECT id, code FROM judges WHERE event_id = ?`, ev);
      const idByCode = new Map(judges.map((j) => [j.code, j.id]));
      const setRows = [];
      const delRows = [];
      const confRows = [];
      for (const x of ok) {
        const jid = x.id || idByCode.get(codes.get(x));
        if (!jid) continue;
        for (const a of x.assign) {
          if (a.remove) delRows.push({ judge: jid, round: a.round });
          else setRows.push({ judge: jid, round: a.round, room: a.room });
        }
        for (const t of x.conflicts) confRows.push({ judge: jid, team: t });
      }
      await db.batch([
        db
          .prepare(
            `DELETE FROM assignments WHERE event_id = ?1 AND EXISTS (SELECT 1 FROM json_each(?2) j
               WHERE json_extract(j.value, '$.judge') = assignments.judge_id AND json_extract(j.value, '$.round') = assignments.round_id)`
          )
          .bind(ev, JSON.stringify(delRows)),
        db
          .prepare(
            `INSERT INTO assignments (judge_id, round_id, room_id, event_id)
             SELECT json_extract(value, '$.judge'), json_extract(value, '$.round'), json_extract(value, '$.room'), ?1 FROM json_each(?2) WHERE true
             ON CONFLICT (judge_id, round_id) DO UPDATE SET room_id = excluded.room_id`
          )
          .bind(ev, JSON.stringify(setRows)),
        db
          .prepare(
            `INSERT OR IGNORE INTO conflicts (judge_id, team_id, event_id, note)
             SELECT json_extract(value, '$.judge'), json_extract(value, '$.team'), ?1, 'From import' FROM json_each(?2)`
          )
          .bind(ev, JSON.stringify(confRows)),
        auditStmt(ctx, 'import.judges', 'event', ev, `${add.length} new, ${upd.length} updated`),
        bumpStmt(ctx),
      ]);
    }
  } else {
    fail(400, 'Unknown import type.');
  }

  const summary = {
    new: plans.filter((p) => p.status === 'new').length,
    update: plans.filter((p) => p.status === 'update').length,
    error: plans.filter((p) => p.status === 'error').length,
  };
  return json({
    rows: plans.map((p) => ({ line: p.line, status: p.status, label: p.name || p.team || '', detail: p.roundName ? `${p.roundName}${p.room ? ' · ' + p.room : ''}${p.start ? ' · ' + p.start : ''}` : '', message: p.message || '' })),
    summary,
    applied: !!apply,
    ...extra,
  });
});

// =====================================================================
// Admin: scores
// =====================================================================

async function scoreContext(ctx, roundId) {
  const round = await own(ctx, 'rounds', roundId);
  const form = await first(ctx.db, `SELECT * FROM forms WHERE id = ?`, round.form_id);
  return { round, form, criteria: parseJson(form?.criteria, []) };
}

async function checkSpeaker(ctx, form, teamId, speaker) {
  const s = str(speaker, 120);
  if (!s || !form?.speaker) return '';
  const team = await first(ctx.db, `SELECT members FROM teams WHERE id = ?`, teamId);
  const members = parseJson(team?.members, []);
  if (members.length && !members.some((m) => m.toLowerCase() === s.toLowerCase())) fail(400, 'Pick the Best Speaker from the team list.');
  return s;
}

const scoreLabel = async (ctx, sc, round) => {
  const t = await first(ctx.db, `SELECT name FROM teams WHERE id = ?`, sc.team_id);
  const j = sc.judge_id ? await first(ctx.db, `SELECT name FROM judges WHERE id = ?`, sc.judge_id) : null;
  return `${t?.name || '?'} · ${j?.name || 'Exec team'} · ${round.name}`;
};

route('POST', '/api/admin/scores', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const { round, form, criteria } = await scoreContext(ctx, int(b.roundId));
  const team = await own(ctx, 'teams', int(b.teamId));
  const judge = await own(ctx, 'judges', int(b.judgeId));
  const a = await first(ctx.db, `SELECT * FROM assignments WHERE judge_id = ? AND round_id = ?`, judge.id, round.id);
  const slot = await first(ctx.db, `SELECT * FROM slots WHERE round_id = ? AND team_id = ?`, round.id, team.id);
  if (!a || !slot || (a.room_id != null && a.room_id !== slot.room_id)) fail(400, `${judge.name} isn't assigned to ${team.name} in ${round.name}.`);
  if (await first(ctx.db, `SELECT 1 AS x FROM conflicts WHERE judge_id = ? AND team_id = ?`, judge.id, team.id)) fail(400, `${judge.name} is recused from ${team.name}.`);
  if (await first(ctx.db, `SELECT 1 AS x FROM scores WHERE round_id = ? AND team_id = ? AND judge_id = ?`, round.id, team.id, judge.id)) {
    fail(409, 'A score already exists. Edit it instead.');
  }
  const { vals, errors } = cleanVals(criteria, b.vals);
  if (errors.length) fail(400, errors[0]);
  const submit = !!b.submit;
  if (submit && !scoreTotal(criteria, vals).complete) fail(400, 'Score every criterion before submitting.');
  const speaker = await checkSpeaker(ctx, form, team.id, b.speaker);
  const now = nowIso();
  await scoreBumpStmt(ctx).run();
  const r = await first(
    ctx.db,
    `INSERT INTO scores (event_id, round_id, team_id, judge_id, vals, comment, note, speaker, status, client_at, created_at, updated_at, submitted_at, rev)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${REV}) RETURNING id`,
    ctx.event.id,
    round.id,
    team.id,
    judge.id,
    JSON.stringify(vals),
    str(b.comment, 3000),
    str(b.note, 3000),
    speaker,
    submit ? 'submitted' : 'draft',
    Date.now(),
    now,
    now,
    submit ? now : null,
    ctx.event.id
  );
  await ctx.db.batch([
    auditStmt(ctx, 'score.create', 'score', r.id, `${team.name} · ${judge.name} · ${round.name}${str(b.reason) ? ' · ' + str(b.reason) : ''}`, null, {
      vals,
      comment: str(b.comment, 3000),
      speaker,
      status: submit ? 'submitted' : 'draft',
    }),
  ]);
  return json({ ok: true, id: r.id });
});

/** The exec team marks a Deliverable or Spotlight entry: one score per team, saved as submitted once complete. */
route('PUT', '/api/admin/entry-score', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const { round, criteria } = await scoreContext(ctx, int(b.roundId));
  if (!ENTRY_KINDS.includes(round.kind)) fail(400, 'Only Deliverable and Spotlight entries are marked here.');
  const team = await own(ctx, 'teams', int(b.teamId));
  const slot = await first(ctx.db, `SELECT id FROM slots WHERE round_id = ? AND team_id = ?`, round.id, team.id);
  if (!slot) fail(400, `${team.name} isn't in ${round.name}. Add it on Teams → Deliverables.`);
  const { vals, errors } = cleanVals(criteria, b.vals);
  if (errors.length) fail(400, errors[0]);
  const complete = scoreTotal(criteria, vals).complete;
  const before = await first(ctx.db, `SELECT * FROM scores WHERE round_id = ? AND team_id = ? AND judge_id = 0`, round.id, team.id);
  const now = nowIso();
  const comment = str(b.comment, 3000);
  const note = str(b.note, 3000);
  await scoreBumpStmt(ctx).run();
  const r = await first(
    ctx.db,
    `INSERT INTO scores (event_id, round_id, team_id, judge_id, vals, comment, note, speaker, status, client_at, created_at, updated_at, submitted_at, rev, scored_by)
     VALUES (?, ?, ?, 0, ?, ?, ?, '', ?, ?, ?, ?, ?, ${REV}, ?)
     ON CONFLICT (round_id, team_id, judge_id) DO UPDATE SET vals = excluded.vals, comment = excluded.comment, note = excluded.note,
       status = excluded.status, updated_at = excluded.updated_at, submitted_at = COALESCE(scores.submitted_at, excluded.submitted_at),
       rev = excluded.rev, scored_by = excluded.scored_by
     RETURNING id`,
    ctx.event.id, round.id, team.id, JSON.stringify(vals), comment, note, complete ? 'submitted' : 'draft', Date.now(), now, now, complete ? now : null, ctx.event.id, ctx.admin.name
  );
  await auditStmt(ctx, before ? 'score.edit' : 'score.create', 'score', r.id, `${team.name} · Exec team · ${round.name}`,
    before ? { vals: parseJson(before.vals, {}), comment: before.comment, note: before.note } : null, { vals, comment, note }).run();
  return json({ ok: true, id: r.id });
});

route('POST', '/api/admin/scores/:id', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const sc = await own(ctx, 'scores', int(ctx.params.id));
  const { round, form, criteria } = await scoreContext(ctx, sc.round_id);
  const before = mapScore(sc);
  const reason = str(b.reason, 200);
  const label = (await scoreLabel(ctx, sc, round)) + (reason ? ' · ' + reason : '');
  const now = nowIso();
  const stmts = [];
  switch (b.action) {
    case 'edit': {
      const { vals, errors } = cleanVals(criteria, b.vals ?? before.vals);
      if (errors.length) fail(400, errors[0]);
      if (sc.status === 'submitted' && !scoreTotal(criteria, vals).complete) fail(400, 'A submitted score needs every criterion.');
      const comment = b.comment != null ? str(b.comment, 3000) : sc.comment;
      const note = b.note != null ? str(b.note, 3000) : sc.note;
      const speaker = b.speaker != null ? await checkSpeaker(ctx, form, sc.team_id, b.speaker) : sc.speaker;
      stmts.push(
        ctx.db.prepare(`UPDATE scores SET vals = ?, comment = ?, note = ?, speaker = ?, updated_at = ?, rev = ${REV} WHERE id = ?`).bind(JSON.stringify(vals), comment, note, speaker, now, ctx.event.id, sc.id),
        auditStmt(ctx, 'score.edit', 'score', sc.id, label, { vals: before.vals, comment: before.comment, note: before.note, speaker: before.speaker }, { vals, comment, note, speaker })
      );
      break;
    }
    case 'unlock':
      if (sc.status !== 'submitted') fail(409, 'This score is not locked.');
      stmts.push(
        ctx.db.prepare(`UPDATE scores SET status = 'draft', submitted_at = NULL, updated_at = ?, rev = ${REV} WHERE id = ?`).bind(now, ctx.event.id, sc.id),
        auditStmt(ctx, 'score.unlock', 'score', sc.id, label, { status: 'submitted' }, { status: 'draft' })
      );
      break;
    case 'lock':
      if (sc.status === 'submitted') fail(409, 'This score is already locked.');
      if (!scoreTotal(criteria, before.vals).complete) fail(400, 'Every criterion needs a score before it can be locked.');
      stmts.push(
        ctx.db.prepare(`UPDATE scores SET status = 'submitted', submitted_at = ?, updated_at = ?, rev = ${REV} WHERE id = ?`).bind(now, now, ctx.event.id, sc.id),
        auditStmt(ctx, 'score.lock', 'score', sc.id, label, { status: 'draft' }, { status: 'submitted' })
      );
      break;
    case 'delete':
      stmts.push(ctx.db.prepare(`DELETE FROM scores WHERE id = ?`).bind(sc.id), auditStmt(ctx, 'score.delete', 'score', sc.id, label, before, null));
      break;
    default:
      fail(400, 'Unknown action.');
  }
  // A deleted score can't be sent as a change, so deleting refreshes admin screens fully.
  await ctx.db.batch(b.action === 'delete' ? [...stmts, bumpStmt(ctx)] : [scoreBumpStmt(ctx), ...stmts]);
  return json({ ok: true });
});

// =====================================================================
// Admin: finalists and publishing
// =====================================================================

route('POST', '/api/admin/finalists', 'admin', async (ctx) => {
  writable(ctx);
  const ids = [...new Set((ctx.body.teamIds || []).map(Number).filter(Number.isInteger))];
  if (ids.length > 10) fail(400, 'Pick 10 finalists or fewer.');
  const round = ctx.body.roundId
    ? await own(ctx, 'rounds', int(ctx.body.roundId))
    : await first(ctx.db, `SELECT * FROM rounds WHERE event_id = ? AND kind = 'finals' ORDER BY ord, id LIMIT 1`, ctx.event.id);
  if (!round) fail(400, 'Add a Finals round in Setup first.');
  const teams = await all(ctx.db, `SELECT id, name FROM teams WHERE event_id = ?`, ctx.event.id);
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  for (const id of ids) if (!teamName.has(id)) fail(400, 'One of those teams no longer exists.');
  const current = await all(ctx.db, `SELECT * FROM slots WHERE round_id = ?`, round.id);
  for (const s of current.filter((s) => !ids.includes(s.team_id))) {
    const n = await first(ctx.db, `SELECT COUNT(*) AS n FROM scores WHERE round_id = ? AND team_id = ?`, round.id, s.team_id);
    if (n.n) fail(409, `${teamName.get(s.team_id)} already has finals scores, so it can't be removed.`);
  }
  const settings = { ...DEFAULT_SETTINGS, ...parseJson(ctx.event.settings, {}) };
  const t0 = toMinutes(settings.finalsStart) ?? 17 * 60;
  const rows = ids.map((id, i) => ({ team: id, start: fromMinutes(t0 + i * settings.slotMinutes) }));
  const dec = parseJson(ctx.event.decisions, {});
  dec.finalists = ids;
  await ctx.db.batch([
    ctx.db
      .prepare(`DELETE FROM slots WHERE round_id = ?1 AND team_id NOT IN (SELECT json_extract(value, '$.team') FROM json_each(?2))`)
      .bind(round.id, JSON.stringify(rows)),
    ctx.db
      .prepare(
        `INSERT INTO slots (event_id, round_id, room_id, team_id, start, link)
         SELECT ?1, ?2, NULL, json_extract(value, '$.team'), json_extract(value, '$.start'), '' FROM json_each(?3) WHERE true
         ON CONFLICT (round_id, team_id) DO UPDATE SET start = excluded.start`
      )
      .bind(ctx.event.id, round.id, JSON.stringify(rows)),
    ctx.db.prepare(`UPDATE events SET decisions = ? WHERE id = ?`).bind(JSON.stringify(dec), ctx.event.id),
    auditStmt(ctx, 'finalists.set', 'round', round.id, ids.map((id) => teamName.get(id)).join(', ') || 'none'),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

function cleanSummary(s) {
  if (!s || typeof s !== 'object' || !Array.isArray(s.awards)) fail(400, 'Nothing to publish.');
  return {
    event: { name: str(s.event?.name, 120), date: str(s.event?.date, 40), venue: str(s.event?.venue, 160) },
    awards: s.awards.slice(0, 12).map((a) => ({
      key: str(a.key, 30),
      label: str(a.label, 60),
      team: str(a.team, 80),
      school: str(a.school, 160),
      student: str(a.student, 120),
    })),
  };
}

route('POST', '/api/admin/publish', 'admin', async (ctx) => {
  writable(ctx);
  const summary = cleanSummary(ctx.body.summary);
  await ctx.db.batch([
    ctx.db.prepare(`UPDATE events SET published = ?, published_at = ? WHERE id = ?`).bind(JSON.stringify(summary), nowIso(), ctx.event.id),
    auditStmt(ctx, 'results.publish', 'event', ctx.event.id, 'Winners summary published', parseJson(ctx.event.published, null), summary),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

route('POST', '/api/admin/unpublish', 'admin', async (ctx) => {
  writable(ctx);
  await ctx.db.batch([
    ctx.db.prepare(`UPDATE events SET published = NULL, published_at = NULL WHERE id = ?`).bind(ctx.event.id),
    auditStmt(ctx, 'results.unpublish', 'event', ctx.event.id, 'Winners summary taken down'),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

// =====================================================================
// Admin: sample data, reset and archive
// =====================================================================

route('POST', '/api/admin/sample', 'admin', async (ctx) => {
  writable(ctx);
  const n = await first(
    ctx.db,
    `SELECT (SELECT COUNT(*) FROM teams WHERE event_id = ?1) + (SELECT COUNT(*) FROM judges WHERE event_id = ?1) + (SELECT COUNT(*) FROM rooms WHERE event_id = ?1) AS n`,
    ctx.event.id
  );
  if (n.n) fail(409, 'The sample can only be loaded into an empty event. Clear the event first.');
  await loadSample(ctx.db, ctx.event.id, { withScores: !!ctx.body.withScores });
  await ctx.db.batch([auditStmt(ctx, 'event.sample', 'event', ctx.event.id, ctx.body.withScores ? 'Sample with scores' : 'Sample'), bumpStmt(ctx)]);
  return json({ ok: true });
});

route('POST', '/api/admin/reset', 'admin', async (ctx) => {
  writable(ctx);
  if (str(ctx.body.confirm, 200) !== ctx.event.name) fail(400, 'Type the event name exactly to confirm.');
  const ev = ctx.event.id;
  const p = (sql) => ctx.db.prepare(sql).bind(ev);
  await ctx.db.batch([
    p(`DELETE FROM sessions WHERE kind = 'judge' AND subject IN (SELECT id FROM judges WHERE event_id = ?)`),
    p(`DELETE FROM scores WHERE event_id = ?`),
    p(`DELETE FROM slots WHERE event_id = ?`),
    p(`DELETE FROM assignments WHERE event_id = ?`),
    p(`DELETE FROM conflicts WHERE event_id = ?`),
    p(`DELETE FROM judges WHERE event_id = ?`),
    p(`DELETE FROM teams WHERE event_id = ?`),
    p(`DELETE FROM rooms WHERE event_id = ?`),
    p(`UPDATE rounds SET status = 'hidden' WHERE event_id = ?`),
    p(`UPDATE events SET decisions = '{}', published = NULL, published_at = NULL WHERE id = ?`),
    auditStmt(ctx, 'event.reset', 'event', ev, 'Cleared rooms, teams, judges, schedule and scores'),
    bumpStmt(ctx),
  ]);
  return json({ ok: true });
});

route('POST', '/api/admin/archive', 'admin', async (ctx) => {
  writable(ctx);
  const b = ctx.body;
  const name = str(b.name, 120);
  if (!name) fail(400, 'Name the new event.');
  const old = ctx.event;
  await ctx.db.batch([
    auditStmt(ctx, 'event.archive', 'event', old.id, `Archived; started ${name}`),
    ctx.db.prepare(`UPDATE events SET archived = 1, rev = rev + 1 WHERE id = ?`).bind(old.id),
    ctx.db.prepare(`DELETE FROM sessions WHERE kind = 'judge' AND subject IN (SELECT id FROM judges WHERE event_id = ?)`).bind(old.id),
  ]);
  const id = await createEvent(ctx.db, {
    name,
    date: str(b.date, 20),
    venue: str(b.venue, 160) || old.venue,
    copyFrom: old.id,
    copy: { rooms: !!b.copyRooms, forms: !!b.copyForms, settings: !!b.copySettings },
  });
  return json({ ok: true, id });
});
