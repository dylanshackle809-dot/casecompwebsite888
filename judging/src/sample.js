// A fictional sample event for rehearsals and training. Every person and school here is made up.
import { newCode } from './auth.js';
import { all, nowIso } from './db.js';


const TEAMS = [
  'Burnaby', 'Surrey', 'Richmond', 'Coquitlam', 'Delta', 'Langley', 'North Vancouver', 'West Vancouver',
  'New Westminster', 'Port Moody', 'Port Coquitlam', 'Maple Ridge', 'Pitt Meadows', 'White Rock',
  'Tsawwassen', 'Ladner', 'Steveston', 'Kitsilano', 'Mount Pleasant', 'Strathcona', 'Hastings-Sunrise', 'Marpole',
];
const SCHOOLS = [
  'Cedar Ridge Secondary', 'Harbourview Secondary', 'Lakeside Collegiate', 'Maplewood Secondary',
  'Summit Academy', 'Westgate Secondary', 'Brookfield Secondary', 'Pinecrest Secondary',
];
const FIRST = [
  'Ava', 'Ben', 'Chloe', 'Daniel', 'Emma', 'Farhan', 'Grace', 'Hiro', 'Isla', 'Jaden', 'Kiara', 'Liam', 'Maya', 'Noah',
  'Olivia', 'Parker', 'Quinn', 'Riya', 'Sam', 'Tara', 'Uma', 'Victor', 'Wren', 'Xavier', 'Yara', 'Zane', 'Amir', 'Bea',
  'Caleb', 'Dina', 'Eli', 'Fiona', 'Gus', 'Hana', 'Ivan', 'Jas', 'Kai', 'Lena', 'Milo', 'Nina',
];
const LAST = [
  'Chen', 'Singh', 'Nguyen', 'Patel', 'Kim', 'Li', 'Wong', 'Martin', 'Brown', 'Gill', 'Dhillon', 'Tran', 'Lee', 'Park',
  'Sandhu', 'Wilson', 'Lam', 'Ho', 'Grewal', 'Fraser', 'Ng', 'Thompson', 'Leung', 'Sidhu', 'Cho', 'Reyes', 'Dubois',
];
const JUDGES = [
  ['Priya Natarajan', 'Harbourline Credit Union'],
  ['Marcus Lee', 'Northshore Analytics'],
  ['Hannah Okafor', 'Cedar & Pine Consulting'],
  ['Daniel Ruiz', 'Metro Food Network'],
  ['Sofia Marchetti', 'Brightwater Partners'],
  ['Kenji Watanabe', 'Harbourline Credit Union'],
  ['Amara Osei', 'Fraser Street Studio'],
  ['Liam Gallagher-Ng', 'Northshore Analytics'],
  ['Rosa Delgado', 'Commons Community Fund'],
  ['Arjun Mehta', 'Cedar & Pine Consulting'],
  ['Elena Petrova', 'Brightwater Partners'],
  ['Tom Whitford', 'Metro Food Network'],
  ['Grace Kim-Laurent', 'Fraser Street Studio'],
  ['Omar Haddad', 'Commons Community Fund'],
  ['Julia Santos', 'Harbourline Credit Union'],
  ['Victoria Chang', 'Sponsor: Tidewater Group'],
  ['Robert Ellis', 'Sponsor: Tidewater Group'],
  ['Naomi Fischer', 'Sponsor: Larkspur Media'],
  ['Samuel Adeyemi', 'Adopt Our Community alumni'],
];
const COMMENTS = [
  'Strong grasp of what residents actually need. Tighten the budget slide.',
  'Clear rollout plan. The funding source needs more detail.',
  'Great energy in Q&A. Use more of the case data to back up the main claim.',
  'Simple, focused idea. Show how you would measure success in the first 90 days.',
  'Well structured. Consider who might object and how you would respond.',
  'Thoughtful and realistic. Slides were a little text heavy.',
];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Loads the sample into an (empty) event: rooms A-E, 22 teams, both prelim rounds scheduled with each
 * team in a different room and in front of different judges each round, 19 judges with assignments and
 * two conflicts, and Deliverable/Spotlight entry links. With `withScores`, also fills submitted scores for
 * Round 1, Round 2, Deliverable and Spotlight so the results screens can be rehearsed.
 */
export async function loadSample(db, eventId, { withScores = false } = {}) {
  const rand = rng(2027);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const rounds = await all(db, `SELECT * FROM rounds WHERE event_id = ? ORDER BY ord, id`, eventId);
  const forms = await all(db, `SELECT * FROM forms WHERE event_id = ?`, eventId);
  const byKind = (k) => rounds.filter((r) => r.kind === k);
  const [r1, r2] = byKind('prelim');
  const finals = byKind('finals')[0];
  const deliverable = byKind('deliverable')[0];
  const spotlight = byKind('spotlight')[0];
  if (!r1 || !r2) throw new Error('The sample needs two preliminary rounds.');

  // Rooms
  const roomNames = ['Room A', 'Room B', 'Room C', 'Room D', 'Room E'];
  const roomRows = roomNames.map((name, i) => ({ name, location: `Floor ${i < 3 ? 1 : 2} · Room ${i < 3 ? 110 + i * 10 : 210 + (i - 3) * 10}`, ord: i + 1 }));
  await db
    .prepare(
      `INSERT INTO rooms (event_id, name, location, ord)
       SELECT ?, json_extract(value, '$.name'), json_extract(value, '$.location'), json_extract(value, '$.ord') FROM json_each(?)`
    )
    .bind(eventId, JSON.stringify(roomRows))
    .run();

  // Teams with 3-4 members each
  const used = new Set();
  const person = () => {
    for (;;) {
      const n = pick(FIRST) + ' ' + pick(LAST);
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
  };
  const teamRows = TEAMS.map((name, i) => ({
    name,
    school: SCHOOLS[i % SCHOOLS.length],
    members: Array.from({ length: i % 5 === 4 ? 3 : 4 }, person),
  }));
  await db
    .prepare(
      `INSERT INTO teams (event_id, name, school, members)
       SELECT ?, json_extract(value, '$.name'), json_extract(value, '$.school'), json_extract(value, '$.members') FROM json_each(?)`
    )
    .bind(eventId, JSON.stringify(teamRows.map((t) => ({ ...t, members: JSON.stringify(t.members) }))))
    .run();

  // Schedule. Judges in room k during Round 1 move to room k+1 in Round 2,
  // so a team in room k for Round 1 goes to room k+3 for Round 2 and meets a new panel.
  const start1 = 13 * 60 + 15;
  const start2 = 14 * 60 + 45;
  const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const slotRows = [];
  TEAMS.forEach((team, i) => {
    const room = i % 5;
    const slot = Math.floor(i / 5);
    slotRows.push({ round: r1.id, room: roomNames[room], team, start: hhmm(start1 + slot * 15), link: '' });
    slotRows.push({ round: r2.id, room: roomNames[(room + 3) % 5], team, start: hhmm(start2 + slot * 15), link: '' });
    const slug = team.toLowerCase().replace(/[^a-z]+/g, '-');
    if (deliverable) slotRows.push({ round: deliverable.id, room: null, team, start: null, link: `https://example.org/deliverables/${slug}.pdf` });
    if (spotlight) slotRows.push({ round: spotlight.id, room: null, team, start: null, link: `https://example.org/spotlight/${slug}` });
  });
  await db
    .prepare(
      `INSERT INTO slots (event_id, round_id, room_id, team_id, start, link)
       SELECT ?1, json_extract(j.value, '$.round'),
         (SELECT id FROM rooms WHERE event_id = ?1 AND name = json_extract(j.value, '$.room')),
         (SELECT id FROM teams WHERE event_id = ?1 AND name = json_extract(j.value, '$.team')),
         json_extract(j.value, '$.start'), json_extract(j.value, '$.link')
       FROM json_each(?2) j`
    )
    .bind(eventId, JSON.stringify(slotRows))
    .run();

  // Judges: 15 room judges (3 per room), plus 4 for the finals, Deliverable and Spotlight panels.
  const judgeRows = JUDGES.map(([name, org], i) => ({
    name,
    org,
    email: name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/\.$/, '') + '@example.com',
    code: newCode(),
    role: i < 15 && i % 3 === 0 ? 'head' : 'judge',
  }));
  await db
    .prepare(
      `INSERT INTO judges (event_id, name, email, org, code, role)
       SELECT ?, json_extract(value, '$.name'), json_extract(value, '$.email'), json_extract(value, '$.org'),
         json_extract(value, '$.code'), json_extract(value, '$.role') FROM json_each(?)`
    )
    .bind(eventId, JSON.stringify(judgeRows))
    .run();

  const asg = [];
  judgeRows.forEach((j, i) => {
    if (i < 15) {
      const room = Math.floor(i / 3);
      asg.push({ code: j.code, round: r1.id, room: roomNames[room] });
      asg.push({ code: j.code, round: r2.id, room: roomNames[(room + 1) % 5] });
    } else {
      if (finals) asg.push({ code: j.code, round: finals.id, room: null });
    }
  });
  // The extended finals panel also includes the first head judge.
  if (finals) asg.push({ code: judgeRows[0].code, round: finals.id, room: null });
  await db
    .prepare(
      `INSERT INTO assignments (judge_id, round_id, room_id, event_id)
       SELECT (SELECT id FROM judges WHERE code = json_extract(j.value, '$.code')), json_extract(j.value, '$.round'),
         (SELECT id FROM rooms WHERE event_id = ?1 AND name = json_extract(j.value, '$.room')), ?1
       FROM json_each(?2) j WHERE true
       ON CONFLICT (judge_id, round_id) DO UPDATE SET room_id = excluded.room_id`
    )
    .bind(eventId, JSON.stringify(asg))
    .run();

  // Two conflicts of interest: judge 2 knows a Round 1 team in their room; judge 8 works at a team's school.
  const conflicts = [
    { code: judgeRows[1].code, team: TEAMS[0], note: 'Coaches this team' },
    { code: judgeRows[7].code, team: TEAMS[12], note: 'Works at the school' },
  ];
  await db
    .prepare(
      `INSERT OR IGNORE INTO conflicts (judge_id, team_id, event_id, note)
       SELECT (SELECT id FROM judges WHERE code = json_extract(j.value, '$.code')),
         (SELECT id FROM teams WHERE event_id = ?1 AND name = json_extract(j.value, '$.team')), ?1, json_extract(j.value, '$.note')
       FROM json_each(?2) j`
    )
    .bind(eventId, JSON.stringify(conflicts))
    .run();

  if (withScores) await fillScores(db, eventId, { rounds: [r1, r2, deliverable, spotlight].filter(Boolean), forms, rand, pick });
}

async function fillScores(db, eventId, { rounds, forms, rand, pick }) {
  const slots = await all(db, `SELECT * FROM slots WHERE event_id = ?`, eventId);
  const asg = await all(db, `SELECT * FROM assignments WHERE event_id = ?`, eventId);
  const conf = new Set((await all(db, `SELECT * FROM conflicts WHERE event_id = ?`, eventId)).map((c) => c.judge_id + ':' + c.team_id));
  const teams = await all(db, `SELECT * FROM teams WHERE event_id = ?`, eventId);
  const quality = new Map(teams.map((t) => [t.id, 5.5 + rand() * 3.5]));
  const bias = new Map();
  const formById = new Map(forms.map((f) => [f.id, { ...f, criteria: JSON.parse(f.criteria) }]));
  const now = nowIso();
  const rows = [];
  for (const round of rounds) {
    const form = formById.get(round.form_id);
    if (!form) continue;
    for (const slot of slots.filter((s) => s.round_id === round.id)) {
      const team = teams.find((t) => t.id === slot.team_id);
      const entry = round.kind === 'deliverable' || round.kind === 'spotlight';
      const scorers = entry ? [{ judge_id: 0 }] : asg.filter((x) => x.round_id === round.id && (x.room_id == null || x.room_id === slot.room_id));
      for (const a of scorers) {
        if (conf.has(a.judge_id + ':' + slot.team_id)) continue;
        if (!bias.has(a.judge_id)) bias.set(a.judge_id, (rand() - 0.5) * 2.4);
        const vals = {};
        for (const c of form.criteria) {
          const v = quality.get(slot.team_id) + bias.get(a.judge_id) + (rand() - 0.5) * 2.2;
          vals[c.key] = Math.max(c.min ?? 1, Math.min(c.max ?? 10, Math.round(v)));
        }
        const members = JSON.parse(team.members || '[]');
        rows.push({
          round: round.id,
          team: slot.team_id,
          judge: a.judge_id,
          by: entry ? 'Exec team (sample)' : '',
          vals: JSON.stringify(vals),
          comment: rand() < 0.8 ? pick(COMMENTS) : '',
          note: rand() < 0.15 ? 'Felt rushed at the end; nerves rather than content.' : '',
          speaker: form.speaker && members.length && rand() < 0.35 ? pick(members) : '',
        });
      }
    }
  }
  if (!rows.length) return;
  await db
    .prepare(
      `INSERT OR IGNORE INTO scores (event_id, round_id, team_id, judge_id, vals, comment, note, speaker, status, client_at, created_at, updated_at, submitted_at, scored_by)
       SELECT ?1, json_extract(value, '$.round'), json_extract(value, '$.team'), json_extract(value, '$.judge'),
         json_extract(value, '$.vals'), json_extract(value, '$.comment'), json_extract(value, '$.note'), json_extract(value, '$.speaker'),
         'submitted', 0, ?2, ?2, ?2, json_extract(value, '$.by')
       FROM json_each(?3)`
    )
    .bind(eventId, now, JSON.stringify(rows))
    .run();
}
