// Scoring, ranking and time helpers shared by the browser and the Worker.
// Pure functions only: no DOM, no network.

export const round1 = (n) => Math.round(n * 10) / 10;
export const round2 = (n) => Math.round(n * 100) / 100;

export function mean(xs) {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}

/** Population standard deviation (0 when there are fewer than 2 values). */
export function sd(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

export function weightSum(criteria) {
  return (criteria || []).reduce((s, c) => s + (Number(c.weight) || 0), 0);
}

/**
 * Weighted total out of 100: sum of (value / max) x weight.
 * If the weights don't add up to 100 the total is scaled so it is still out of 100.
 * Unscored criteria count as zero; `complete` says whether every criterion has a value.
 */
export function scoreTotal(criteria, vals) {
  const list = criteria || [];
  const wsum = weightSum(list) || 1;
  let t = 0;
  let scored = 0;
  for (const c of list) {
    const v = vals?.[c.key];
    if (v == null || v === '' || !Number.isFinite(Number(v))) continue;
    scored++;
    t += (Number(v) / (Number(c.max) || 10)) * (Number(c.weight) || 0);
  }
  return { total: (t * 100) / wsum, scored, count: list.length, complete: list.length > 0 && scored === list.length };
}

/** Keeps only known criteria with whole-number values inside each criterion's scale. */
export function cleanVals(criteria, vals) {
  const out = {};
  const errors = [];
  for (const c of criteria || []) {
    const v = vals?.[c.key];
    if (v == null || v === '') continue;
    const n = Number(v);
    const min = Number(c.min ?? 1);
    const max = Number(c.max ?? 10);
    if (!Number.isInteger(n) || n < min || n > max) errors.push(`${c.name} must be a whole number from ${min} to ${max}`);
    else out[c.key] = n;
  }
  return { vals: out, errors };
}

/** Criteria used as tie-breakers, in order (tiebreak 1 first). */
export function tiebreakCriteria(criteria) {
  return (criteria || []).filter((c) => Number(c.tiebreak) > 0).sort((a, b) => a.tiebreak - b.tiebreak);
}

/**
 * Per-judge normalization. Each judge's totals become z-scores against that judge's own mean and spread,
 * then are mapped back onto the overall mean and spread so they stay on the familiar 100-point scale.
 * A judge with only one score, or with identical scores, is only shifted by their mean.
 * Input: [{id, judgeId, total}]. Returns Map(id -> adjusted total).
 */
export function normalizeTotals(list) {
  const out = new Map();
  if (!list.length) return out;
  const all = list.map((s) => s.total);
  const M = mean(all);
  const S = sd(all);
  const byJudge = new Map();
  for (const s of list) {
    if (!byJudge.has(s.judgeId)) byJudge.set(s.judgeId, []);
    byJudge.get(s.judgeId).push(s);
  }
  for (const arr of byJudge.values()) {
    const ts = arr.map((s) => s.total);
    const mj = mean(ts);
    const sj = sd(ts);
    for (const s of arr) {
      out.set(s.id, arr.length >= 2 && sj > 0 ? M + (S * (s.total - mj)) / sj : s.total - mj + M);
    }
  }
  return out;
}

/**
 * Sorts rows by score, then each tie-breaker value, then the admin's manual order.
 * rows: [{teamId, name, score, tb: [values]}]; manual: [teamId, ...] in the admin's chosen order.
 * Adds: rank (1-based, null if unscored), tie ({ids, resolved} when still level after tie-breakers),
 * decidedBy (index of the tie-breaker that split an equal headline score, or null).
 */
export function rankRows(rows, manual = []) {
  const pos = new Map((manual || []).map((id, i) => [id, i]));
  const key = (r) => [r.score, ...(r.tb || [])].map((x) => (x == null || !Number.isFinite(x) ? null : round2(x)));
  const cmpKeys = (a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) {
      const x = ka[i];
      const y = kb[i];
      if (x === y) continue;
      if (x == null) return 1;
      if (y == null) return -1;
      return y - x;
    }
    return 0;
  };
  const isScored = (r) => r.score != null && Number.isFinite(r.score);
  const scored = rows.filter(isScored);
  const rest = rows.filter((r) => !isScored(r));
  scored.sort(
    (a, b) =>
      cmpKeys(a, b) ||
      (pos.has(a.teamId) && pos.has(b.teamId) ? pos.get(a.teamId) - pos.get(b.teamId) : 0) ||
      String(a.name).localeCompare(String(b.name))
  );
  for (let i = 0; i < scored.length; ) {
    let j = i + 1;
    while (j < scored.length && cmpKeys(scored[i], scored[j]) === 0) j++;
    const group = scored.slice(i, j);
    const tied = group.length > 1;
    const resolved = !tied || group.every((r) => pos.has(r.teamId));
    group.forEach((r, x) => {
      r.rank = i + x + 1;
      r.tie = tied ? { ids: group.map((g) => g.teamId), resolved } : null;
    });
    i = j;
  }
  for (let i = 0; i < scored.length; i++) {
    const r = scored[i];
    let by = null;
    for (const o of [scored[i - 1], scored[i + 1]]) {
      if (!o || round2(o.score) !== round2(r.score)) continue;
      const ka = key(r);
      const kb = key(o);
      for (let t = 1; t < ka.length; t++) {
        if (ka[t] !== kb[t]) {
          by = by == null ? t - 1 : Math.min(by, t - 1);
          break;
        }
      }
    }
    r.decidedBy = by;
  }
  rest.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  for (const r of rest) {
    r.rank = null;
    r.tie = null;
    r.decidedBy = null;
  }
  return [...scored, ...rest];
}

export function conflictSet(conflicts) {
  return new Set((conflicts || []).map((c) => c.judgeId + ':' + c.teamId));
}

/**
 * Judges expected to score a slot: everyone assigned to the slot's round and room
 * (an assignment with no room covers every slot in the round). Conflicted judges are marked.
 */
export function slotJudges(slot, assignments, cset) {
  return (assignments || [])
    .filter((a) => a.roundId === slot.roundId && (a.roomId == null || a.roomId === slot.roomId))
    .map((a) => ({ judgeId: a.judgeId, conflict: cset.has(a.judgeId + ':' + slot.teamId) }));
}

const byOrd = (a, b) => (a.ord ?? 0) - (b.ord ?? 0) || a.id - b.id;

/**
 * Computes every ranking from submitted scores.
 * data: {teams, rounds, forms, scores, settings, decisions}
 * Returns {prelim, finals, deliverable, spotlight, speakers}; each group has
 * {rounds, form, criteria, tiebreak, rows, normalized}.
 */
export function computeResults({ teams, rounds, forms, scores, settings = {}, decisions = {} }) {
  const formById = new Map(forms.map((f) => [f.id, f]));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const roundById = new Map(rounds.map((r) => [r.id, r]));
  const manual = decisions.manual || {};

  const submitted = scores
    .filter((s) => s.status === 'submitted' && roundById.has(s.roundId) && teamById.has(s.teamId))
    .map((s) => {
      const f = formById.get(roundById.get(s.roundId).formId);
      return { ...s, total: f ? scoreTotal(f.criteria, s.vals).total : 0 };
    });

  function group(kind) {
    const rs = rounds.filter((r) => r.kind === kind).sort(byOrd);
    if (!rs.length) return null;
    const form = formById.get(rs[0].formId) || null;
    const criteria = form?.criteria || [];
    const tb = tiebreakCriteria(criteria);
    const ids = new Set(rs.map((r) => r.id));
    const list = submitted.filter((s) => ids.has(s.roundId));
    const normalize = kind === 'prelim';
    const adjMap = normalize ? normalizeTotals(list) : null;

    const base = teams.map((t) => {
      const byRound = {};
      let wsum = 0;
      let raw = 0;
      let adj = 0;
      let n = 0;
      const acc = {};
      for (const r of rs) {
        const mine = list.filter((s) => s.teamId === t.id && s.roundId === r.id);
        if (!mine.length) continue;
        const rawAvg = mean(mine.map((s) => s.total));
        const adjAvg = adjMap ? mean(mine.map((s) => adjMap.get(s.id))) : rawAvg;
        byRound[r.id] = { raw: rawAvg, adj: adjAvg, n: mine.length };
        n += mine.length;
        const w = kind === 'prelim' ? Math.max(0, Number(r.weight ?? 1)) : 1;
        if (!w) continue;
        wsum += w;
        raw += w * rawAvg;
        adj += w * adjAvg;
        for (const c of criteria) {
          const vs = mine.map((s) => Number(s.vals?.[c.key])).filter(Number.isFinite);
          if (!vs.length) continue;
          acc[c.key] ??= { s: 0, w: 0 };
          acc[c.key].s += w * mean(vs);
          acc[c.key].w += w;
        }
      }
      const crit = {};
      for (const k in acc) crit[k] = acc[k].s / acc[k].w;
      return { teamId: t.id, name: t.name, school: t.school, n, byRound, raw: wsum ? raw / wsum : null, adj: wsum ? adj / wsum : null, crit };
    });

    const tbVals = (r) => tb.map((c) => r.crit[c.key] ?? null);
    const rawRanked = rankRows(base.map((r) => ({ ...r, score: r.raw, tb: tbVals(r) })), manual[kind]);
    const rawRank = new Map(rawRanked.map((r) => [r.teamId, r.rank]));
    let rows = rawRanked;
    let adjRank = null;
    if (normalize) {
      const adjRanked = rankRows(base.map((r) => ({ ...r, score: r.adj, tb: tbVals(r) })), manual[kind]);
      adjRank = new Map(adjRanked.map((r) => [r.teamId, r.rank]));
      if (settings.normalize) rows = adjRanked;
    }
    for (const r of rows) {
      r.rawRank = rawRank.get(r.teamId);
      r.adjRank = adjRank ? adjRank.get(r.teamId) : null;
    }
    return { kind, rounds: rs, form, criteria, tiebreak: tb, rows, normalized: normalize && !!settings.normalize };
  }

  // Best Speaker nominations, counted from submitted scores on forms that allow them.
  const tally = new Map();
  for (const s of submitted) {
    const name = String(s.speaker || '').trim();
    if (!name) continue;
    const f = formById.get(roundById.get(s.roundId).formId);
    if (!f?.speaker) continue;
    const k = s.teamId + '|' + name.toLowerCase();
    if (!tally.has(k)) tally.set(k, { teamId: s.teamId, student: name, count: 0, judgeIds: [], roundIds: [] });
    const e = tally.get(k);
    e.count++;
    e.judgeIds.push(s.judgeId);
    if (!e.roundIds.includes(s.roundId)) e.roundIds.push(s.roundId);
  }
  const speakers = [...tally.values()].sort((a, b) => b.count - a.count || a.student.localeCompare(b.student));

  return {
    prelim: group('prelim'),
    finals: group('finals'),
    deliverable: group('deliverable'),
    spotlight: group('spotlight'),
    speakers,
  };
}

// ---------- Time helpers (slot times are "HH:MM", 24-hour, local to the venue) ----------

/**
 * Parses "13:15", "1:15 PM", "1:15pm", "13.15" or "13:15:00" into "HH:MM".
 * Returns null for blank input and undefined when it can't be read.
 * A bare hour from 1 to 7 with no am/pm is treated as afternoon, since this is a daytime event.
 */
export function parseTime(input) {
  const s = String(input ?? '').trim().toLowerCase();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})(?:[:.h](\d{2}))?(?::\d{2})?\s*(am|pm|a\.m\.|p\.m\.|a|p)?$/);
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const ap = m[3];
  if (min > 59) return undefined;
  if (ap) {
    if (h < 1 || h > 12) return undefined;
    if (ap[0] === 'p' && h !== 12) h += 12;
    if (ap[0] === 'a' && h === 12) h = 0;
  } else {
    if (h > 23) return undefined;
    if (h >= 1 && h <= 7) h += 12;
  }
  return String(h).padStart(2, '0') + ':' + String(min).padStart(2, '0');
}

export function toMinutes(hhmm) {
  if (!hhmm) return null;
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

export function fromMinutes(total) {
  const t = ((Math.round(total) % 1440) + 1440) % 1440;
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}
