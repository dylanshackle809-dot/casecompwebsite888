// End-to-end API checks against a running local server (npm run dev).
// WARNING: this clears the current event in your LOCAL database and loads the sample event.
// Run: node test/api.smoke.mjs   (reads SETUP_CODE and DEV_ADMIN_PASSWORD from .dev.vars)
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const vars = Object.fromEntries(
  readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])
);
const ADMIN = { email: process.env.ADMIN_EMAIL || 'admin@example.com', password: process.env.ADMIN_PASSWORD || vars.DEV_ADMIN_PASSWORD };

function client() {
  const jar = new Map();
  return async function call(path, { method = 'GET', body, origin } = {}) {
    const headers = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (method !== 'GET') headers['content-type'] = 'application/json';
    if (origin) headers.origin = origin;
    const res = await fetch(BASE + '/api' + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';');
      const [k, v] = pair.split('=');
      if (v) jar.set(k, v);
      else jar.delete(k);
    }
    let data = null;
    try {
      data = await res.json();
    } catch {}
    return { status: res.status, data };
  };
}

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log('ok   ' + name);
  } catch (e) {
    console.log('FAIL ' + name + '\n     ' + (e.message || e));
    process.exitCode = 1;
  }
}

const admin = client();
const anon = client();

// --- Admin setup ---
let r = await admin('/admin/status');
if (r.data.needsSetup) {
  r = await admin('/admin/setup', { method: 'POST', body: { setupCode: vars.SETUP_CODE, name: 'Test Admin', ...ADMIN } });
  assert.equal(r.status, 200, 'setup');
}
r = await admin('/admin/login', { method: 'POST', body: ADMIN });
assert.equal(r.status, 200, 'admin login: ' + JSON.stringify(r.data));
let st = (await admin('/admin/state')).data;
if (st.teams.length || st.judges.length || st.rooms.length) {
  r = await admin('/admin/reset', { method: 'POST', body: { confirm: st.event.name } });
  assert.equal(r.status, 200, 'reset');
}
r = await admin('/admin/sample', { method: 'POST', body: {} });
assert.equal(r.status, 200, 'sample');
st = (await admin('/admin/state')).data;
const round = (n) => st.rounds.find((x) => x.name === n);
const R1 = round('Round 1');
const judge = (n) => st.judges.find((j) => j.name === n);
const team = (n) => st.teams.find((t) => t.name === n);
const roomA = st.rooms.find((x) => x.name === 'Room A');
const priya = judge('Priya Natarajan'); // head judge, Room A in Round 1
const marcus = judge('Marcus Lee'); // Room A, conflict with Burnaby
const daniel = judge('Daniel Ruiz'); // Room B in Round 1
const roomATeams = st.slots.filter((s) => s.roundId === R1.id && s.roomId === roomA.id).map((s) => s.teamId);
const roomBTeam = st.slots.find((s) => s.roundId === R1.id && s.roomId !== roomA.id).teamId;

await check('admin API refuses anonymous callers', async () => {
  assert.equal((await anon('/admin/state')).status, 401);
  assert.equal((await anon('/admin/teams', { method: 'POST', body: { name: 'X' } })).status, 401);
});

await check('cross-site POST is blocked', async () => {
  const r2 = await admin('/admin/teams', { method: 'POST', body: { name: 'Evil' }, origin: 'https://evil.example' });
  assert.equal(r2.status, 403);
});

await check('bad judge code is refused', async () => {
  const j = client();
  assert.equal((await j('/judge/login', { method: 'POST', body: { code: 'AAAA-BBBB' } })).status, 401);
});

const jp = client();
const jm = client();
const jd = client();
await jp('/judge/login', { method: 'POST', body: { code: priya.code } });
await jm('/judge/login', { method: 'POST', body: { code: marcus.code.toLowerCase().replace(/(.{4})/, '$1-') } });
await jd('/judge/login', { method: 'POST', body: { code: daniel.code } });

await check('codes work with dashes and lower case', async () => {
  assert.equal((await jm('/judge/me')).status, 200);
});

await check('hidden rounds show the room but no teams', async () => {
  const me = (await jp('/judge/me')).data;
  const a = me.assignments.find((x) => x.round.id === R1.id);
  assert.equal(a.room.name, 'Room A');
  assert.equal(a.slots.length, 0);
});

await admin('/admin/rounds', { method: 'POST', body: { id: R1.id, status: 'open' } });

await check('a judge sees only their own room, in time order', async () => {
  const me = (await jp('/judge/me')).data;
  const a = me.assignments.find((x) => x.round.id === R1.id);
  assert.deepEqual(a.slots.map((s) => s.teamId).sort(), [...roomATeams].sort());
  const starts = a.slots.map((s) => s.start);
  assert.deepEqual(starts, [...starts].sort());
  assert.ok(!JSON.stringify(me).includes(daniel.code), 'no other judge codes leak');
});

await check('a judge cannot score a team in another room', async () => {
  const r2 = await jp('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: roomBTeam, vals: { empathy: 5 } } });
  assert.equal(r2.status, 403);
});

await check('a recused judge cannot score that team, and sees no roster for it', async () => {
  const burnaby = team('Burnaby');
  const r2 = await jm('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: burnaby.id, vals: { empathy: 5 } } });
  assert.equal(r2.status, 403);
  const me = (await jm('/judge/me')).data;
  const s = me.assignments.find((x) => x.round.id === R1.id).slots.find((x) => x.teamId === burnaby.id);
  assert.equal(s.conflict, true);
  assert.deepEqual(s.members, []);
});

const full = { empathy: 8, numbers: 6, simplicity: 7, evidence: 9, delivery: 8 };
const t1 = roomATeams[0];

await check('out-of-range values are rejected', async () => {
  const r2 = await jp('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: t1, vals: { empathy: 11 } } });
  assert.equal(r2.status, 400);
});

await check('drafts save; submitting needs every criterion', async () => {
  let r2 = await jp('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: t1, vals: { empathy: 8 }, note: 'PRIVATE-NOTE-XYZ', comment: 'Nice work' } });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.score.status, 'draft');
  r2 = await jp('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: t1, vals: { empathy: 8 }, submit: true } });
  assert.equal(r2.status, 400);
});

await check('submitting locks the score for the judge', async () => {
  let r2 = await jp('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: t1, vals: full, note: 'PRIVATE-NOTE-XYZ', comment: 'Nice work', submit: true } });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.score.status, 'submitted');
  r2 = await jp('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: t1, vals: { ...full, empathy: 1 } } });
  assert.equal(r2.status, 409);
  assert.equal(r2.data.locked, true);
  assert.equal(r2.data.score.vals.empathy, 8);
});

await check("other judges never see someone else's scores or notes", async () => {
  const me = (await jm('/judge/me')).data;
  assert.ok(!JSON.stringify(me).includes('PRIVATE-NOTE-XYZ'));
  assert.ok(me.scores.every((s) => s.teamId !== t1 || false));
});

await check('head judge room scores stay locked until the room is complete', async () => {
  const me = (await jp('/judge/me')).data;
  const rs = me.assignments.find((x) => x.round.id === R1.id).roomScores;
  assert.equal(rs.ready, false);
  assert.ok(!('teams' in rs));
});

await check('admin can unlock; the judge can then edit; both are logged', async () => {
  st = (await admin('/admin/state')).data;
  const sc = st.scores.find((s) => s.teamId === t1 && s.judgeId === priya.id);
  assert.equal(sc.note, 'PRIVATE-NOTE-XYZ', 'admins see private notes');
  let r2 = await admin(`/admin/scores/${sc.id}`, { method: 'POST', body: { action: 'unlock' } });
  assert.equal(r2.status, 200);
  r2 = await jp('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: t1, vals: { ...full, numbers: 7 } } });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.score.status, 'draft');
  const log = (await admin(`/admin/audit?score=${sc.id}`)).data.entries.map((e) => e.action);
  assert.ok(log.includes('score.submit') && log.includes('score.unlock'), log.join(','));
});

await check('closed rounds refuse judge changes', async () => {
  await admin('/admin/rounds', { method: 'POST', body: { id: R1.id, status: 'closed' } });
  const r2 = await jp('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: t1, vals: full, submit: true } });
  assert.equal(r2.status, 409);
  await admin('/admin/rounds', { method: 'POST', body: { id: R1.id, status: 'open' } });
});

await check('head judge sees room scores once every expected score is in', async () => {
  // Fill Room A: every non-recused judge submits every team.
  for (const [cl, j] of [
    [jp, priya],
    [jm, marcus],
  ]) {
    for (const t of roomATeams) {
      if (j.id === marcus.id && t === team('Burnaby').id) continue;
      await cl('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: t, vals: full, submit: true } });
    }
  }
  const hannah = judge('Hannah Okafor');
  const jh = client();
  await jh('/judge/login', { method: 'POST', body: { code: hannah.code } });
  for (const t of roomATeams) await jh('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: t, vals: full, submit: true } });
  const rs = (await jp('/judge/me')).data.assignments.find((x) => x.round.id === R1.id).roomScores;
  assert.equal(rs.ready, true, JSON.stringify({ done: rs.done, expected: rs.expected }));
  assert.equal(rs.teams.length, roomATeams.length);
  // A regular judge never gets room scores
  const mine = (await jm('/judge/me')).data.assignments.find((x) => x.round.id === R1.id).roomScores;
  assert.equal(mine, null);
});

await check('admin polling gets only changed scores, or a full reload after setup changes', async () => {
  st = (await admin('/admin/state')).data;
  const { rev, srev } = st.event;
  let c = (await admin(`/admin/changes?since=${rev}&srev=${srev}`)).data;
  assert.deepEqual(c.scores, []);
  const t2 = roomATeams[1];
  await admin(`/admin/scores/${st.scores.find((s) => s.teamId === t2 && s.judgeId === priya.id).id}`, { method: 'POST', body: { action: 'unlock' } });
  await jp('/judge/score', { method: 'PUT', body: { roundId: R1.id, teamId: t2, vals: { ...full, delivery: 3 } } });
  c = (await admin(`/admin/changes?since=${rev}&srev=${srev}`)).data;
  assert.ok(!c.full, 'score edits are not a full reload');
  assert.equal(c.scores.length, 1);
  assert.equal(c.scores[0].vals.delivery, 3);
  await admin('/admin/rooms', { method: 'POST', body: { name: 'Room Z' } });
  c = (await admin(`/admin/changes?since=${c.rev}&srev=${srev}`)).data;
  assert.equal(c.full, true);
});

await check('a judge refresh only carries their own slice of the event', async () => {
  const me = (await jm('/judge/me')).data;
  assert.ok(me.scores.every((s) => s.teamId && !('judgeId' in s)));
  const rounds = me.assignments.map((a) => a.round.id);
  assert.ok(rounds.every((id) => st.assignments.some((a) => a.judgeId === marcus.id && a.roundId === id)));
});

await check('Deliverable and Spotlight: exec team marks once per team; judges cannot', async () => {
  const del = st.rounds.find((x) => x.kind === 'deliverable');
  const t = st.teams[0];
  assert.ok(!st.assignments.some((a) => a.roundId === del.id), 'no judge panels for entries');
  let r2 = await jp('/judge/score', { method: 'PUT', body: { roundId: del.id, teamId: t.id, vals: { insight: 5 } } });
  assert.equal(r2.status, 403);
  r2 = await admin('/admin/entry-score', { method: 'PUT', body: { roundId: del.id, teamId: t.id, vals: { insight: 8, numbers: 7, clarity: 9 }, comment: 'Clear paper' } });
  assert.equal(r2.status, 200);
  r2 = await admin('/admin/entry-score', { method: 'PUT', body: { roundId: del.id, teamId: t.id, vals: { insight: 9, numbers: 7, clarity: 9 } } });
  const mine = (await admin('/admin/state')).data.scores.filter((s) => s.roundId === del.id && s.teamId === t.id);
  assert.equal(mine.length, 1, 'one score per team');
  assert.equal(mine[0].vals.insight, 9);
  assert.equal(mine[0].status, 'submitted');
  assert.equal(mine[0].scoredBy, 'Test Admin');
  assert.equal((await admin('/admin/assignments', { method: 'POST', body: { judgeId: priya.id, roundId: del.id, assign: true } })).status, 400);
});

await check('nothing is public until published', async () => {
  let w = (await anon('/winners')).data;
  assert.equal(w.published, false);
  await admin('/admin/publish', { method: 'POST', body: { summary: { event: { name: st.event.name }, awards: [{ key: 'place1', label: 'First Place', team: 'Burnaby' }] } } });
  w = (await anon('/winners')).data;
  assert.equal(w.published, true);
  assert.ok(!JSON.stringify(w).match(/vals|total|comment|note/), 'winners carry no scores');
  await admin('/admin/unpublish', { method: 'POST', body: {} });
  w = (await anon('/winners')).data;
  assert.equal(w.published, false);
});

await check('regenerating a code signs the judge out', async () => {
  await admin(`/admin/judges/${daniel.id}/code`, { method: 'POST', body: {} });
  assert.equal((await jd('/judge/me')).status, 401);
});

await check('CSV import previews without writing, then applies', async () => {
  const rows = [
    { Team: 'Test Team One', School: 'Test School', Members: 'A One; B Two' },
    { Team: '', School: 'Nope' },
  ];
  let r2 = await admin('/admin/import', { method: 'POST', body: { kind: 'teams', rows, apply: false } });
  assert.deepEqual(r2.data.summary, { new: 1, update: 0, error: 1 });
  st = (await admin('/admin/state')).data;
  assert.ok(!st.teams.some((t) => t.name === 'Test Team One'));
  r2 = await admin('/admin/import', { method: 'POST', body: { kind: 'teams', rows, apply: true } });
  st = (await admin('/admin/state')).data;
  const tt = st.teams.find((t) => t.name === 'Test Team One');
  assert.deepEqual(tt.members, ['A One', 'B Two']);
  const sched = await admin('/admin/import', {
    method: 'POST',
    body: { kind: 'schedule', apply: false, rows: [{ Round: 'R1', Room: 'A', Start: '1:15 PM', Team: 'Test Team One' }] },
  });
  assert.equal(sched.data.summary.error, 1, 'room/time clash is caught');
  await admin(`/admin/teams/${tt.id}`, { method: 'DELETE', body: {} });
});

console.log(`\n${passed} checks passed${process.exitCode ? ', some failed' : ''}.`);
