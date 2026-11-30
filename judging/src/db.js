// Database schema and helpers (Cloudflare D1 / SQLite).
// The schema creates itself on the first request, so there is no migration step to run.

export const SCHEMA_VERSION = 3;

// Deliverable and Spotlight entries are marked by the exec team, once per team. Those scores use
// judge_id 0 and record which admin scored them in scored_by.
export const ENTRY_KINDS = ['deliverable', 'spotlight'];

// Changes to the schema after the first release. Each runs once, in order, on existing databases.
const MIGRATIONS = {
  2: [
    // Lets admin screens fetch only the scores that changed (keeps database reads low on event day).
    `ALTER TABLE scores ADD COLUMN rev INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE events ADD COLUMN srev INTEGER NOT NULL DEFAULT 0`,
    `CREATE INDEX IF NOT EXISTS idx_scores_rev ON scores (event_id, rev)`,
    `CREATE INDEX IF NOT EXISTS idx_scores_judge ON scores (judge_id)`,
    `CREATE INDEX IF NOT EXISTS idx_assign_round ON assignments (round_id)`,
  ],
  3: [
    `ALTER TABLE scores ADD COLUMN scored_by TEXT NOT NULL DEFAULT ''`,
    `DELETE FROM assignments WHERE round_id IN (SELECT id FROM rounds WHERE kind IN ('deliverable', 'spotlight'))`,
  ],
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    date TEXT NOT NULL DEFAULT '',
    venue TEXT NOT NULL DEFAULT '',
    settings TEXT NOT NULL DEFAULT '{}',
    decisions TEXT NOT NULL DEFAULT '{}',
    published TEXT,
    published_at TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    subject INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    ord INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    school TEXT NOT NULL DEFAULT '',
    members TEXT NOT NULL DEFAULT '[]'
  )`,
  `CREATE TABLE IF NOT EXISTS forms (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    criteria TEXT NOT NULL DEFAULT '[]',
    speaker INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS rounds (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    ord INTEGER NOT NULL DEFAULT 0,
    form_id INTEGER,
    weight REAL NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'hidden'
  )`,
  `CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL,
    round_id INTEGER NOT NULL,
    room_id INTEGER,
    team_id INTEGER NOT NULL,
    start TEXT,
    link TEXT NOT NULL DEFAULT '',
    UNIQUE (round_id, team_id)
  )`,
  `CREATE TABLE IF NOT EXISTS judges (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    org TEXT NOT NULL DEFAULT '',
    code TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'judge',
    invited_at TEXT,
    last_seen TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS assignments (
    judge_id INTEGER NOT NULL,
    round_id INTEGER NOT NULL,
    room_id INTEGER,
    event_id INTEGER NOT NULL,
    PRIMARY KEY (judge_id, round_id)
  )`,
  `CREATE TABLE IF NOT EXISTS conflicts (
    judge_id INTEGER NOT NULL,
    team_id INTEGER NOT NULL,
    event_id INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (judge_id, team_id)
  )`,
  `CREATE TABLE IF NOT EXISTS scores (
    id INTEGER PRIMARY KEY,
    event_id INTEGER NOT NULL,
    round_id INTEGER NOT NULL,
    team_id INTEGER NOT NULL,
    judge_id INTEGER NOT NULL,
    vals TEXT NOT NULL DEFAULT '{}',
    comment TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    speaker TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    client_at INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    submitted_at TEXT,
    UNIQUE (round_id, team_id, judge_id)
  )`,
  `CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY,
    event_id INTEGER,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    entity TEXT NOT NULL DEFAULT '',
    entity_id INTEGER,
    detail TEXT NOT NULL DEFAULT '',
    old TEXT,
    new TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rooms_event ON rooms (event_id)`,
  `CREATE INDEX IF NOT EXISTS idx_teams_event ON teams (event_id)`,
  `CREATE INDEX IF NOT EXISTS idx_slots_event ON slots (event_id)`,
  `CREATE INDEX IF NOT EXISTS idx_judges_event ON judges (event_id)`,
  `CREATE INDEX IF NOT EXISTS idx_assign_event ON assignments (event_id)`,
  `CREATE INDEX IF NOT EXISTS idx_conflicts_event ON conflicts (event_id)`,
  `CREATE INDEX IF NOT EXISTS idx_scores_event ON scores (event_id)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_event ON audit (event_id, id)`,
  `CREATE INDEX IF NOT EXISTS idx_attempts ON login_attempts (ip, kind, at)`,
];

let ready = null;

/** Creates or upgrades the schema once per Worker instance. */
export function ensureSchema(db) {
  if (!ready) {
    ready = (async () => {
      let v = 0;
      try {
        const row = await db.prepare(`SELECT value FROM meta WHERE key = 'schema'`).first();
        v = Number(row?.value || 0);
      } catch {
        v = 0;
      }
      if (v < SCHEMA_VERSION) {
        if (v < 1) await db.batch(SCHEMA.map((s) => db.prepare(s)));
        for (let n = Math.max(v, 1) + 1; n <= SCHEMA_VERSION; n++) {
          if (MIGRATIONS[n]?.length) await db.batch(MIGRATIONS[n].map((s) => db.prepare(s)));
        }
        await db
          .prepare(`INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`)
          .bind(String(SCHEMA_VERSION))
          .run();
      }
    })().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

export const nowIso = () => new Date().toISOString();

export async function all(db, sql, ...args) {
  const r = await db.prepare(sql).bind(...args).all();
  return r.results || [];
}
export async function first(db, sql, ...args) {
  return (await db.prepare(sql).bind(...args).first()) || null;
}
export async function run(db, sql, ...args) {
  return db.prepare(sql).bind(...args).run();
}

export function parseJson(s, fallback) {
  if (s == null || s === '') return fallback;
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
}

// ---------- Defaults for a new event ----------

export const DEFAULT_SETTINGS = {
  slotMinutes: 15,
  graceMinutes: 10,
  finalists: 3,
  finalsStart: '17:00',
  normalize: false,
  helpText: 'Need help? Find an organizer at the registration desk.',
  caseTitle: '',
  caseSummary: '',
};

export const DEFAULT_FORMS = [
  {
    tag: 'presentation',
    name: 'Presentation rubric',
    speaker: 1,
    criteria: [
      { key: 'empathy', name: 'Local empathy', weight: 25, min: 1, max: 10, tiebreak: 2, hint: 'The idea is grounded in what real residents need' },
      { key: 'numbers', name: 'Clear numbers', weight: 25, min: 1, max: 10, tiebreak: 1, hint: 'An honest budget, a named funding source and a 90-day rollout' },
      { key: 'simplicity', name: 'Bold simplicity', weight: 20, min: 1, max: 10, tiebreak: 0, hint: 'The idea removes friction instead of adding process' },
      { key: 'evidence', name: 'Use of evidence', weight: 20, min: 1, max: 10, tiebreak: 0, hint: 'Case data is used accurately' },
      { key: 'delivery', name: 'Delivery and Q&A', weight: 10, min: 1, max: 10, tiebreak: 0, hint: 'Clear presentation and honest answers' },
    ],
  },
  {
    tag: 'deliverable',
    name: 'Deliverable rubric',
    speaker: 0,
    criteria: [
      { key: 'insight', name: 'Insight', weight: 40, min: 1, max: 10, tiebreak: 1, hint: 'A sharp read of the problem and who it affects' },
      { key: 'numbers', name: 'Clear numbers', weight: 30, min: 1, max: 10, tiebreak: 2, hint: 'Costs, funding and timeline add up' },
      { key: 'clarity', name: 'Clarity and design', weight: 30, min: 1, max: 10, tiebreak: 0, hint: 'Easy to follow and well organized' },
    ],
  },
  {
    tag: 'spotlight',
    name: 'Spotlight rubric',
    speaker: 0,
    criteria: [
      { key: 'story', name: 'Storytelling', weight: 40, min: 1, max: 10, tiebreak: 1, hint: 'A clear, memorable story' },
      { key: 'community', name: 'Community connection', weight: 30, min: 1, max: 10, tiebreak: 2, hint: 'Real people and places, shown with care' },
      { key: 'production', name: 'Production', weight: 30, min: 1, max: 10, tiebreak: 0, hint: 'Sound, pacing and visuals' },
    ],
  },
];

export const DEFAULT_ROUNDS = [
  { name: 'Round 1', kind: 'prelim', form: 'presentation' },
  { name: 'Round 2', kind: 'prelim', form: 'presentation' },
  { name: 'Finals', kind: 'finals', form: 'presentation' },
  { name: 'Deliverable', kind: 'deliverable', form: 'deliverable' },
  { name: 'Spotlight', kind: 'spotlight', form: 'spotlight' },
];

/**
 * Creates an event with default forms and rounds, or copies rooms/forms/rounds/settings from another event.
 * Returns the new event id.
 */
export async function createEvent(db, { name, date = '', venue = '', copyFrom = null, copy = {} }) {
  let settings = { ...DEFAULT_SETTINGS };
  let src = null;
  if (copyFrom) {
    src = await first(db, `SELECT * FROM events WHERE id = ?`, copyFrom);
    if (src && copy.settings) settings = { ...DEFAULT_SETTINGS, ...parseJson(src.settings, {}) };
  }
  const ev = await first(
    db,
    `INSERT INTO events (name, date, venue, settings, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id`,
    name,
    date,
    venue,
    JSON.stringify(settings),
    nowIso()
  );
  const eventId = ev.id;

  if (src && copy.rooms) {
    await run(db, `INSERT INTO rooms (event_id, name, location, ord) SELECT ?, name, location, ord FROM rooms WHERE event_id = ?`, eventId, src.id);
  }

  const formIds = {}; // tag or old id -> new id
  if (src && copy.forms) {
    const oldForms = await all(db, `SELECT * FROM forms WHERE event_id = ? ORDER BY id`, src.id);
    for (const f of oldForms) {
      const r = await first(db, `INSERT INTO forms (event_id, name, criteria, speaker) VALUES (?, ?, ?, ?) RETURNING id`, eventId, f.name, f.criteria, f.speaker);
      formIds['id:' + f.id] = r.id;
    }
    const oldRounds = await all(db, `SELECT * FROM rounds WHERE event_id = ? ORDER BY ord, id`, src.id);
    if (oldRounds.length) {
      await db.batch(
        oldRounds.map((r) =>
          db
            .prepare(`INSERT INTO rounds (event_id, name, kind, ord, form_id, weight, status) VALUES (?, ?, ?, ?, ?, ?, 'hidden')`)
            .bind(eventId, r.name, r.kind, r.ord, formIds['id:' + r.form_id] ?? null, r.weight)
        )
      );
      return eventId;
    }
  }

  for (const f of DEFAULT_FORMS) {
    const r = await first(
      db,
      `INSERT INTO forms (event_id, name, criteria, speaker) VALUES (?, ?, ?, ?) RETURNING id`,
      eventId,
      f.name,
      JSON.stringify(f.criteria),
      f.speaker
    );
    formIds[f.tag] = r.id;
  }
  await db.batch(
    DEFAULT_ROUNDS.map((r, i) =>
      db
        .prepare(`INSERT INTO rounds (event_id, name, kind, ord, form_id, weight, status) VALUES (?, ?, ?, ?, ?, 1, 'hidden')`)
        .bind(eventId, r.name, r.kind, i + 1, formIds[r.form])
    )
  );
  return eventId;
}

/** The event currently being run: the newest one that isn't archived. Creates one if none exist. */
export async function activeEvent(db, { create = true } = {}) {
  let ev = await first(db, `SELECT * FROM events WHERE archived = 0 ORDER BY id DESC LIMIT 1`);
  if (!ev && create) {
    const id = await createEvent(db, { name: 'Appertain Metro 2027', venue: 'UBC Sauder School of Business' });
    ev = await first(db, `SELECT * FROM events WHERE id = ?`, id);
  }
  return ev;
}

export function eventOut(ev) {
  return {
    id: ev.id,
    name: ev.name,
    date: ev.date,
    venue: ev.venue,
    settings: { ...DEFAULT_SETTINGS, ...parseJson(ev.settings, {}) },
    decisions: parseJson(ev.decisions, {}),
    published: parseJson(ev.published, null),
    publishedAt: ev.published_at,
    archived: !!ev.archived,
    rev: ev.rev,
    srev: ev.srev ?? 0,
  };
}
