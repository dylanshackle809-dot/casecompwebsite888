import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  scoreTotal,
  cleanVals,
  normalizeTotals,
  rankRows,
  computeResults,
  parseTime,
  fromMinutes,
  toMinutes,
  round2,
} from '../public/js/lib/scoring.js';

const CRITERIA = [
  { key: 'empathy', name: 'Local empathy', weight: 25, min: 1, max: 10, tiebreak: 2 },
  { key: 'numbers', name: 'Clear numbers', weight: 25, min: 1, max: 10, tiebreak: 1 },
  { key: 'simplicity', name: 'Bold simplicity', weight: 20, min: 1, max: 10, tiebreak: 0 },
  { key: 'evidence', name: 'Use of evidence', weight: 20, min: 1, max: 10, tiebreak: 0 },
  { key: 'delivery', name: 'Delivery and Q&A', weight: 10, min: 1, max: 10, tiebreak: 0 },
];
const all = (n) => Object.fromEntries(CRITERIA.map((c) => [c.key, n]));

test('weighted total is out of 100', () => {
  assert.equal(scoreTotal(CRITERIA, all(10)).total, 100);
  assert.equal(scoreTotal(CRITERIA, all(1)).total, 10);
  const t = scoreTotal(CRITERIA, { empathy: 8, numbers: 6, simplicity: 7, evidence: 9, delivery: 5 });
  // 0.8*25 + 0.6*25 + 0.7*20 + 0.9*20 + 0.5*10 = 20 + 15 + 14 + 18 + 5 = 72
  assert.equal(round2(t.total), 72);
  assert.equal(t.complete, true);
});

test('partial scores report progress and count missing as zero', () => {
  const t = scoreTotal(CRITERIA, { empathy: 10, numbers: 10 });
  assert.equal(t.scored, 2);
  assert.equal(t.complete, false);
  assert.equal(t.total, 50);
});

test('weights that do not add to 100 are scaled', () => {
  const crit = [
    { key: 'a', weight: 30, max: 10 },
    { key: 'b', weight: 30, max: 10 },
  ];
  assert.equal(scoreTotal(crit, { a: 10, b: 10 }).total, 100);
  assert.equal(scoreTotal(crit, { a: 10, b: 5 }).total, 75);
});

test('cleanVals rejects out-of-range and unknown values', () => {
  const r = cleanVals(CRITERIA, { empathy: 11, numbers: 3, nope: 5, simplicity: 2.5 });
  assert.deepEqual(r.vals, { numbers: 3 });
  assert.equal(r.errors.length, 2);
});

test('normalization evens out a harsh and a generous judge', () => {
  // Judge 1 scores 60/70, judge 2 scores 80/90 for the same two teams.
  const list = [
    { id: 1, judgeId: 1, total: 60 },
    { id: 2, judgeId: 1, total: 70 },
    { id: 3, judgeId: 2, total: 80 },
    { id: 4, judgeId: 2, total: 90 },
  ];
  const m = normalizeTotals(list);
  assert.equal(round2(m.get(1)), round2(m.get(3)));
  assert.equal(round2(m.get(2)), round2(m.get(4)));
  assert.ok(m.get(2) > m.get(1));
});

test('normalization edge cases: one score, or no spread, only shifts', () => {
  const list = [
    { id: 1, judgeId: 1, total: 50 },
    { id: 2, judgeId: 2, total: 70 },
    { id: 3, judgeId: 2, total: 70 },
  ];
  const m = normalizeTotals(list);
  const overall = (50 + 70 + 70) / 3;
  assert.equal(round2(m.get(1)), round2(overall));
  assert.equal(round2(m.get(2)), round2(overall));
  assert.ok([...m.values()].every(Number.isFinite));
});

test('ties break on Clear numbers, then Local empathy, then manual order', () => {
  const rows = [
    { teamId: 1, name: 'Burnaby', score: 80, tb: [7, 8] },
    { teamId: 2, name: 'Surrey', score: 80, tb: [8, 6] },
    { teamId: 3, name: 'Richmond', score: 80, tb: [7, 9] },
    { teamId: 4, name: 'Delta', score: 90, tb: [5, 5] },
    { teamId: 5, name: 'Langley', score: 70, tb: [6, 6] },
    { teamId: 6, name: 'Coquitlam', score: 70, tb: [6, 6] },
    { teamId: 7, name: 'Unscored', score: null, tb: [] },
  ];
  const r = rankRows(rows.map((x) => ({ ...x })));
  assert.deepEqual(
    r.map((x) => x.name),
    ['Delta', 'Surrey', 'Richmond', 'Burnaby', 'Coquitlam', 'Langley', 'Unscored']
  );
  assert.equal(r[1].decidedBy, 0); // Surrey won on Clear numbers
  assert.equal(r[2].decidedBy, 0); // Richmond vs Surrey on Clear numbers, vs Burnaby on Local empathy
  // Langley and Coquitlam are level on everything: flagged for a manual decision
  assert.deepEqual(r[4].tie.ids.sort(), [5, 6]);
  assert.equal(r[4].tie.resolved, false);
  assert.equal(r[6].rank, null);

  const m = rankRows(rows.map((x) => ({ ...x })), [5, 6]);
  assert.equal(m[4].name, 'Langley');
  assert.equal(m[4].tie.resolved, true);
});

test('prelim score averages the two rounds equally and respects round weight', () => {
  const teams = [
    { id: 1, name: 'Burnaby', school: '' },
    { id: 2, name: 'Surrey', school: '' },
  ];
  const forms = [{ id: 1, criteria: CRITERIA, speaker: true }];
  const rounds = [
    { id: 10, kind: 'prelim', ord: 1, formId: 1, weight: 1 },
    { id: 11, kind: 'prelim', ord: 2, formId: 1, weight: 1 },
  ];
  let id = 0;
  const sc = (roundId, teamId, judgeId, n, extra = {}) => ({ id: ++id, roundId, teamId, judgeId, vals: all(n), status: 'submitted', ...extra });
  const scores = [
    // Burnaby: R1 three judges at 80, R2 one judge at 60 -> round averages 80 and 60 -> 70
    sc(10, 1, 1, 8),
    sc(10, 1, 2, 8),
    sc(10, 1, 3, 8),
    sc(11, 1, 4, 6, { speaker: 'Ava Chen' }),
    // Surrey: 75 both rounds
    sc(10, 2, 1, 7.5),
    sc(11, 2, 4, 7.5, { speaker: 'Ava Chen' }),
    // drafts are ignored
    { id: 99, roundId: 10, teamId: 2, judgeId: 2, vals: all(1), status: 'draft' },
  ];
  const res = computeResults({ teams, rounds, forms, scores, settings: {}, decisions: {} });
  const b = res.prelim.rows.find((r) => r.teamId === 1);
  const s = res.prelim.rows.find((r) => r.teamId === 2);
  assert.equal(round2(b.raw), 70);
  assert.equal(round2(s.raw), 75);
  assert.equal(res.prelim.rows[0].teamId, 2);

  // Weight Round 2 at zero and Burnaby's Round 1 average decides
  const res2 = computeResults({ teams, rounds: [rounds[0], { ...rounds[1], weight: 0 }], forms, scores });
  assert.equal(round2(res2.prelim.rows.find((r) => r.teamId === 1).raw), 80);

  // Speaker tally counts per student per team
  assert.equal(res.speakers.length, 2);
  assert.equal(res.speakers[0].count, 1);
});

test('normalized ranking can be switched on and raw rank is kept', () => {
  const teams = [
    { id: 1, name: 'A', school: '' },
    { id: 2, name: 'B', school: '' },
    { id: 3, name: 'C', school: '' },
  ];
  const forms = [{ id: 1, criteria: CRITERIA }];
  const rounds = [{ id: 10, kind: 'prelim', ord: 1, formId: 1, weight: 1 }];
  let id = 0;
  const sc = (teamId, judgeId, n) => ({ id: ++id, roundId: 10, teamId, judgeId, vals: all(n), status: 'submitted' });
  // Judge 1 (harsh) scores A and B; judge 2 (generous) scores C only plus B.
  const scores = [sc(1, 1, 5), sc(2, 1, 4), sc(2, 2, 9), sc(3, 2, 10)];
  const off = computeResults({ teams, rounds, forms, scores, settings: { normalize: false } });
  const on = computeResults({ teams, rounds, forms, scores, settings: { normalize: true } });
  assert.equal(off.prelim.normalized, false);
  assert.equal(on.prelim.normalized, true);
  for (const r of on.prelim.rows) {
    assert.ok(r.rawRank != null && r.adjRank != null);
  }
  assert.equal(on.prelim.rows[0].rank, on.prelim.rows[0].adjRank);
});

test('parseTime reads common formats', () => {
  assert.equal(parseTime('13:15'), '13:15');
  assert.equal(parseTime('1:15 PM'), '13:15');
  assert.equal(parseTime('1:15pm'), '13:15');
  assert.equal(parseTime('9:00 am'), '09:00');
  assert.equal(parseTime('12:00 pm'), '12:00');
  assert.equal(parseTime('12:30 am'), '00:30');
  assert.equal(parseTime('1:15'), '13:15');
  assert.equal(parseTime('13.45'), '13:45');
  assert.equal(parseTime('14:00:00'), '14:00');
  assert.equal(parseTime(''), null);
  assert.equal(parseTime('25:00'), undefined);
  assert.equal(parseTime('soon'), undefined);
  assert.equal(fromMinutes(toMinutes('13:15') + 50), '14:05');
  assert.equal(fromMinutes(-10), '23:50');
});
