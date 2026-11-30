// Export: CSV downloads and links to the printable feedback sheets and judge cards.
import { html, icon, on, download, toast, fmtTime, formatCode, slug } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { toCSV } from '../lib/csv.js';
import { normalizeTotals, round2 } from '../lib/scoring.js';
import { results } from './results.js';
import { judgeLink, scorerName, EXEC } from './model.js';
import { describeChange, ACTION_LABEL } from './scoredrawer.js';

const ITEMS = [
  ['raw', 'Raw scores', 'Every score: each criterion, the weighted total, the normalized total, comments and private notes. Admins only.'],
  ['rankings', 'Rankings', 'Preliminary (raw and normalized), Finals, Deliverable and Spotlight, with tie-break averages.'],
  ['comments', 'Comments to teams', 'Only the feedback meant for teams, by round. No private notes.'],
  ['speakers', 'Best Speaker nominations', 'Each nominated student, how many judges nominated them, and who.'],
  ['judges', 'Judges and links', 'Names, emails, access codes, links and rooms. Handy for a mail merge.'],
  ['log', 'Change log', 'Every submit, edit, unlock and admin action, with who and when.'],
];

export { judgesCsv };

export function view(ctx) {
  const { st } = ctx;
  return html`<div class="page-head"><div><h1>Export</h1><p class="sub">Spreadsheet-ready CSV files, plus printable sheets. Files download to this computer.</p></div></div>
    <div class="stack-lg">
      <section class="card" aria-labelledby="csv-h">
        <div class="card-head"><h2 id="csv-h">CSV files</h2><span class="xs muted">Open in Excel, Numbers or Google Sheets</span></div>
        <ul class="checklist">${ITEMS.map(
          ([k, t, d]) => html`<li><span class="mark" style="background:var(--surface-2);color:var(--text-2)">${icon('file')}</span>
            <div class="grow"><b>${t}</b><p>${d}</p></div>
            <button type="button" class="btn btn-secondary btn-sm" data-export="${k}">${icon('download')}Download</button></li>`
        )}</ul>
      </section>
      <section class="card" aria-labelledby="pr-h">
        <div class="card-head"><h2 id="pr-h">Print or save as PDF</h2></div>
        <ul class="checklist">
          <li><span class="mark" style="background:var(--surface-2);color:var(--text-2)">${icon('print')}</span>
            <div class="grow"><b>Feedback sheets</b><p>One page per team with its average on each criterion and the judges' comments. Judges are shown as Judge A, B, C. Private notes are never included.</p></div>
            <a class="btn btn-secondary btn-sm" href="/admin/print/feedback">Open</a></li>
          <li><span class="mark" style="background:var(--surface-2);color:var(--text-2)">${icon('print')}</span>
            <div class="grow"><b>Judge cards</b><p>A card per judge with a QR code, their access code and where they're judging.</p></div>
            <a class="btn btn-secondary btn-sm" href="/admin/print/cards">Open</a></li>
        </ul>
      </section>
      <p class="small muted">${st.scores.length} scores in ${st.event.name}.</p>
    </div>`;
}

function prefix(st) {
  return slug(st.event.name) || 'judging';
}

function rawCsv(ctx) {
  const { st, ix } = ctx;
  const crit = [];
  for (const f of st.forms) for (const c of f.criteria) if (!crit.includes(c.name)) crit.push(c.name);
  const prelimIds = new Set(ix.roundsOf('prelim').map((r) => r.id));
  const adj = normalizeTotals(st.scores.filter((s) => s.status === 'submitted' && prelimIds.has(s.roundId)).map((s) => ({ id: s.id, judgeId: s.judgeId, total: ix.total(s) })));
  const rows = [['Round', 'Room', 'Start', 'Team', 'School', 'Judge', 'Organization', 'Status', ...crit, 'Weighted total', 'Normalized total', 'Best Speaker nomination', 'Comment to team', 'Private note', 'Started', 'Last change', 'Submitted']];
  const sorted = [...st.scores].sort((a, b) => (ix.round.get(a.roundId)?.ord ?? 0) - (ix.round.get(b.roundId)?.ord ?? 0) || String(ix.team.get(a.teamId)?.name).localeCompare(String(ix.team.get(b.teamId)?.name)));
  for (const s of sorted) {
    const form = ix.formOf(s.roundId);
    const slot = ix.slotOf(s.roundId, s.teamId);
    const byName = Object.fromEntries((form?.criteria || []).map((c) => [c.name, s.vals[c.key] ?? '']));
    rows.push([
      ix.round.get(s.roundId)?.name,
      ix.room.get(slot?.roomId)?.name || '',
      slot?.start ? fmtTime(slot.start) : '',
      ix.team.get(s.teamId)?.name,
      ix.team.get(s.teamId)?.school,
      scorerName(ix, s.judgeId),
      s.judgeId === EXEC ? s.scoredBy : ix.judge.get(s.judgeId)?.org,
      s.status === 'submitted' ? 'Submitted' : 'Draft',
      ...crit.map((n) => byName[n] ?? ''),
      round2(ix.total(s)),
      adj.has(s.id) ? round2(adj.get(s.id)) : '',
      s.speaker,
      s.comment,
      s.note,
      s.createdAt,
      s.updatedAt,
      s.submittedAt || '',
    ]);
  }
  download(`${prefix(st)}-raw-scores.csv`, toCSV(rows));
}

function rankingsCsv(ctx) {
  const { st } = ctx;
  const res = results(st);
  const rows = [['Group', 'Rank', 'Team', 'School', 'Score used', 'Raw average', 'Normalized', 'Raw rank', 'Normalized rank', 'Tie-break 1', 'Tie-break 2', 'Scores counted', 'Tie']];
  const add = (label, g) => {
    if (!g) return;
    for (const r of g.rows) {
      const tb = g.tiebreak.map((c) => (r.crit[c.key] != null ? `${c.name}: ${round2(r.crit[c.key])}` : ''));
      rows.push([
        label,
        r.rank ?? '',
        r.name,
        r.school,
        g.normalized ? 'Normalized' : 'Raw',
        r.raw != null ? round2(r.raw) : '',
        r.adj != null && g.kind === 'prelim' ? round2(r.adj) : '',
        r.rawRank ?? '',
        r.adjRank ?? '',
        tb[0] || '',
        tb[1] || '',
        r.n,
        r.tie ? (r.tie.resolved ? 'Tie, decided by admin' : 'Tie, undecided') : '',
      ]);
    }
  };
  add('Preliminary', res.prelim);
  add('Finals', res.finals);
  add('Deliverable', res.deliverable);
  add('Spotlight', res.spotlight);
  download(`${prefix(st)}-rankings.csv`, toCSV(rows));
}

function commentsCsv(ctx) {
  const { st, ix } = ctx;
  const rows = [['Team', 'Round', 'Judge', 'Comment to team']];
  const list = st.scores.filter((s) => s.status === 'submitted' && s.comment.trim());
  list.sort((a, b) => String(ix.team.get(a.teamId)?.name).localeCompare(String(ix.team.get(b.teamId)?.name)) || (ix.round.get(a.roundId)?.ord ?? 0) - (ix.round.get(b.roundId)?.ord ?? 0));
  for (const s of list) rows.push([ix.team.get(s.teamId)?.name, ix.round.get(s.roundId)?.name, scorerName(ix, s.judgeId), s.comment]);
  download(`${prefix(st)}-comments-to-teams.csv`, toCSV(rows));
}

function speakersCsv(ctx) {
  const { st, ix } = ctx;
  const res = results(st);
  const bs = st.event.decisions.bestSpeaker;
  const rows = [['Student', 'Team', 'Nominations', 'Nominated by', 'Chosen']];
  for (const s of res.speakers) {
    const chosen = bs && bs.teamId === s.teamId && bs.student.toLowerCase() === s.student.toLowerCase();
    rows.push([s.student, ix.team.get(s.teamId)?.name, s.count, s.judgeIds.map((id) => ix.judge.get(id)?.name).join('; '), chosen ? 'Yes' : '']);
  }
  download(`${prefix(st)}-best-speaker.csv`, toCSV(rows));
}

function judgesCsv(ctx) {
  const { st, ix } = ctx;
  const rows = [['Name', 'Email', 'Organization', 'Role', 'Access code', 'Link', ...ix.judgeRounds.map((r) => r.name), 'Conflicts']];
  for (const j of st.judges) {
    rows.push([
      j.name,
      j.email,
      j.org,
      j.role === 'head' ? 'Head judge' : 'Judge',
      formatCode(j.code),
      judgeLink(j.code),
      ...ix.judgeRounds.map((r) => {
        const a = ix.asg(j.id, r.id);
        return a ? (a.roomId != null ? ix.room.get(a.roomId)?.name : 'Panel') : '';
      }),
      st.conflicts.filter((c) => c.judgeId === j.id).map((c) => ix.team.get(c.teamId)?.name).join('; '),
    ]);
  }
  download(`${prefix(st)}-judges-and-links.csv`, toCSV(rows));
}

async function logCsv(ctx) {
  const { st, ix } = ctx;
  const r = await api(`/admin/audit?limit=5000&event=${st.event.id}`);
  const rows = [['When', 'Who', 'Action', 'Item', 'Change', 'Before (raw)', 'After (raw)']];
  for (const e of [...r.entries].reverse()) {
    rows.push([e.at, e.actor, ACTION_LABEL[e.action] || e.action, e.detail, describeChange(e, ix), e.old ? JSON.stringify(e.old) : '', e.new ? JSON.stringify(e.new) : '']);
  }
  download(`${prefix(st)}-change-log.csv`, toCSV(rows));
}

export function bind(main, getCtx, signal) {
  on(main, 'click', '[data-export]', async (e, b) => {
    const ctx = getCtx();
    try {
      const k = b.dataset.export;
      if (k === 'raw') rawCsv(ctx);
      else if (k === 'rankings') rankingsCsv(ctx);
      else if (k === 'comments') commentsCsv(ctx);
      else if (k === 'speakers') speakersCsv(ctx);
      else if (k === 'judges') judgesCsv(ctx);
      else if (k === 'log') await logCsv(ctx);
      toast('Download started');
    } catch (err) {
      toast(err.message, 'bad');
    }
  }, signal);
}
