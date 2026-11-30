// Lookups and derived data for the admin screens.
import { conflictSet, slotJudges, toMinutes, scoreTotal } from '../lib/scoring.js';

export const byOrd = (a, b) => (a.ord ?? 0) - (b.ord ?? 0) || a.id - b.id;
export const KIND_LABEL = { prelim: 'Preliminary', finals: 'Finals', deliverable: 'Deliverable', spotlight: 'Spotlight' };
export const STATUS_LABEL = { hidden: 'Not open', open: 'Open', closed: 'Closed' };
/** Deliverable and Spotlight entries are marked once per team by the exec team (stored as judge 0). */
export const isEntry = (round) => round?.kind === 'deliverable' || round?.kind === 'spotlight';
export const EXEC = 0;
export const scorerName = (ix, judgeId) => (judgeId === EXEC ? 'Exec team' : ix.judge.get(judgeId)?.name || '');

export function indexState(st) {
  const map = (arr) => new Map(arr.map((x) => [x.id, x]));
  const group = (arr, key) => {
    const m = new Map();
    for (const x of arr) {
      if (!m.has(x[key])) m.set(x[key], []);
      m.get(x[key]).push(x);
    }
    return m;
  };
  const ix = {
    team: map(st.teams),
    room: map(st.rooms),
    round: map(st.rounds),
    form: map(st.forms),
    judge: map(st.judges),
    cset: conflictSet(st.conflicts),
    score: new Map(st.scores.map((s) => [s.roundId + ':' + s.teamId + ':' + s.judgeId, s])),
    scoreById: map(st.scores),
    slotsByRound: group(st.slots, 'roundId'),
    slotsByTeam: group(st.slots, 'teamId'),
    asgByRound: group(st.assignments, 'roundId'),
    asgByJudge: group(st.assignments, 'judgeId'),
    rounds: [...st.rounds].sort(byOrd),
    rooms: [...st.rooms].sort(byOrd),
  };
  ix.formOf = (roundId) => ix.form.get(ix.round.get(roundId)?.formId) || null;
  ix.slotOf = (roundId, teamId) => (ix.slotsByRound.get(roundId) || []).find((s) => s.teamId === teamId) || null;
  ix.asg = (judgeId, roundId) => (ix.asgByJudge.get(judgeId) || []).find((a) => a.roundId === roundId) || null;
  ix.total = (sc) => scoreTotal(ix.formOf(sc.roundId)?.criteria || [], sc.vals).total;
  ix.roundsOf = (kind) => ix.rounds.filter((r) => r.kind === kind);
  ix.judgeRounds = ix.rounds.filter((r) => !isEntry(r)); // rounds judges score (not Deliverable/Spotlight)
  ix.usesRooms = (round) => round.kind === 'prelim' || (ix.slotsByRound.get(round.id) || []).some((s) => s.roomId != null);
  return ix;
}

export function sortedSlots(ix, roundId) {
  return [...(ix.slotsByRound.get(roundId) || [])].sort(
    (a, b) =>
      (a.start || '99:99').localeCompare(b.start || '99:99') ||
      (ix.room.get(a.roomId)?.ord ?? 99) - (ix.room.get(b.roomId)?.ord ?? 99) ||
      String(ix.team.get(a.teamId)?.name).localeCompare(String(ix.team.get(b.teamId)?.name))
  );
}

/** One entry per (slot, expected judge) with its status: none, draft, submitted or recused, plus overdue. */
export function roundCells(st, ix, round, nm) {
  const len = st.event.settings.slotMinutes;
  const grace = st.event.settings.graceMinutes;
  const out = [];
  for (const slot of sortedSlots(ix, round.id)) {
    const scorers = isEntry(round) ? [{ judgeId: EXEC, conflict: false }] : slotJudges(slot, st.assignments, ix.cset);
    for (const j of scorers) {
      const score = ix.score.get(round.id + ':' + slot.teamId + ':' + j.judgeId) || null;
      const status = j.conflict ? 'recused' : score?.status === 'submitted' ? 'submitted' : score ? 'draft' : 'none';
      const start = toMinutes(slot.start);
      const end = start == null ? null : start + len;
      const overdue = round.status === 'open' && end != null && (status === 'none' || status === 'draft') && nm > end + grace;
      out.push({ slot, judgeId: j.judgeId, score, status, overdue, late: overdue ? Math.round(nm - end) : 0 });
    }
  }
  return out;
}

export function progress(cells) {
  const counted = cells.filter((c) => c.status !== 'recused');
  return {
    expected: counted.length,
    submitted: counted.filter((c) => c.status === 'submitted').length,
    drafts: counted.filter((c) => c.status === 'draft').length,
    overdue: counted.filter((c) => c.overdue).length,
  };
}

export function overdueCount(st, ix, nm) {
  let n = 0;
  for (const r of ix.rounds) if (r.status === 'open' && !isEntry(r)) n += progress(roundCells(st, ix, r, nm)).overdue;
  return n;
}

/**
 * Setup checklist for the Live page, plus warnings about the schedule and panels.
 * Each item: {level: 'ok' | 'todo' | 'warn', title, detail, href}
 */
export function setupChecks(st, ix) {
  const items = [];
  const warnings = [];
  const prelims = ix.roundsOf('prelim');
  items.push(
    st.event.date
      ? { level: 'ok', title: 'Event details', detail: st.event.name, href: '/admin/setup' }
      : { level: 'todo', title: 'Add the event date', detail: 'Name, date and venue', href: '/admin/setup' }
  );
  items.push(
    st.rooms.length
      ? { level: 'ok', title: `${st.rooms.length} rooms`, detail: ix.rooms.map((r) => r.name).join(', '), href: '/admin/setup' }
      : { level: 'todo', title: 'Add rooms', detail: 'Rooms A to E, with where they are', href: '/admin/setup' }
  );
  items.push(
    st.teams.length
      ? { level: 'ok', title: `${st.teams.length} teams`, detail: 'Names, schools and members', href: '/admin/teams' }
      : { level: 'todo', title: 'Import teams', detail: 'From the team platform as a CSV, or add them by hand', href: '/admin/teams' }
  );
  if (st.teams.length) {
    const gaps = prelims
      .map((r) => {
        const have = new Set((ix.slotsByRound.get(r.id) || []).map((s) => s.teamId));
        return { r, missing: st.teams.filter((t) => !have.has(t.id)).length };
      })
      .filter((x) => x.missing);
    items.push(
      gaps.length
        ? { level: 'todo', title: 'Finish the schedule', detail: gaps.map((g) => `${g.r.name}: ${g.missing} not scheduled`).join(' · '), href: '/admin/teams?tab=schedule' }
        : { level: 'ok', title: 'Schedule ready', detail: prelims.map((r) => `${r.name}: ${(ix.slotsByRound.get(r.id) || []).length} slots`).join(' · '), href: '/admin/teams?tab=schedule' }
    );
  }
  const assigned = new Set(st.assignments.map((a) => a.judgeId));
  items.push(
    !st.judges.length
      ? { level: 'todo', title: 'Add judges', detail: 'Import a CSV or add them one at a time', href: '/admin/judges' }
      : assigned.size < st.judges.length
        ? { level: 'todo', title: 'Assign every judge', detail: `${st.judges.length - assigned.size} of ${st.judges.length} judges have no room yet`, href: '/admin/judges' }
        : { level: 'ok', title: `${st.judges.length} judges assigned`, detail: 'Rooms and panels set', href: '/admin/judges' }
  );
  if (st.judges.length) {
    const invited = st.judges.filter((j) => j.invitedAt).length;
    items.push(
      invited < st.judges.length
        ? { level: 'todo', title: 'Send judges their links', detail: `${invited} of ${st.judges.length} sent. Email them or print cards.`, href: '/admin/judges' }
        : { level: 'ok', title: 'Every judge has a link', detail: `${invited} sent`, href: '/admin/judges' }
    );
  }

  // Warnings
  for (const r of prelims) {
    const slots = ix.slotsByRound.get(r.id) || [];
    const roomsWithTeams = new Set(slots.map((s) => s.roomId).filter((x) => x != null));
    for (const roomId of roomsWithTeams) {
      const n = (ix.asgByRound.get(r.id) || []).filter((a) => a.roomId === roomId).length;
      if (!n) warnings.push({ text: `${r.name} · ${ix.room.get(roomId)?.name}: no judges assigned`, href: '/admin/judges' });
    }
    for (const s of slots) {
      if (s.roomId == null) warnings.push({ text: `${r.name} · ${ix.team.get(s.teamId)?.name}: no room`, href: '/admin/teams?tab=schedule' });
      else if (!s.start) warnings.push({ text: `${r.name} · ${ix.team.get(s.teamId)?.name}: no start time`, href: '/admin/teams?tab=schedule' });
      const js = slotJudges(s, st.assignments, ix.cset);
      const active = js.filter((j) => !j.conflict).length;
      if (js.length && active < 2) {
        warnings.push({ text: `${r.name} · ${ix.team.get(s.teamId)?.name}: only ${active} judge${active === 1 ? '' : 's'} can score (conflicts)`, href: '/admin/judges' });
      }
    }
  }
  // A judge who would see the same team in two preliminary rounds
  if (prelims.length > 1) {
    for (const j of st.judges) {
      const seen = new Map();
      for (const r of prelims) {
        const a = ix.asg(j.id, r.id);
        if (!a) continue;
        for (const s of ix.slotsByRound.get(r.id) || []) {
          if (a.roomId != null && s.roomId !== a.roomId) continue;
          if (ix.cset.has(j.id + ':' + s.teamId)) continue;
          if (seen.has(s.teamId)) {
            warnings.push({ text: `${j.name} judges ${ix.team.get(s.teamId)?.name} in both ${seen.get(s.teamId)} and ${r.name}`, href: '/admin/judges' });
          } else seen.set(s.teamId, r.name);
        }
      }
    }
  }
  return { items, warnings, ready: items.every((i) => i.level === 'ok') };
}

export function judgeLink(code) {
  return `${location.origin}/j/${code}`;
}

export function assignmentText(st, ix, judgeId) {
  return ix.rounds
    .filter((r) => !isEntry(r))
    .map((r) => {
      const a = ix.asg(judgeId, r.id);
      if (!a) return null;
      const room = a.roomId != null ? ix.room.get(a.roomId) : null;
      return { round: r.name, where: room ? room.name + (room.location ? ` (${room.location})` : '') : 'Panel' };
    })
    .filter(Boolean);
}
