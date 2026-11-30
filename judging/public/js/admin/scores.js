// Scores: every score in one filterable table, plus the change log.
import { html, icon, on, fmtTime, fmtDateTime, shortName, plural, $$ } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { roundCells, EXEC } from './model.js';
import { openScore, describeChange, ACTION_LABEL } from './scoredrawer.js';

let search = '';
let log = { rev: -1, eventId: null, entries: null, loading: false, error: '' };

function rows(ctx) {
  const { st, ix, nm, q } = ctx;
  const roundId = Number(q.get('round')) || null;
  const roomId = Number(q.get('room')) || null;
  const status = q.get('status') || 'all';
  const out = [];
  for (const r of ix.rounds) {
    if (roundId && r.id !== roundId) continue;
    for (const c of roundCells(st, ix, r, nm)) {
      if (c.status === 'recused') continue;
      if (roomId && c.slot.roomId !== roomId) continue;
      out.push({ round: r, ...c });
    }
  }
  // Scores that exist without a matching assignment (e.g. a judge moved rooms after scoring)
  for (const s of st.scores) {
    if (roundId && s.roundId !== roundId) continue;
    if (out.some((x) => x.score?.id === s.id)) continue;
    const slot = ix.slotOf(s.roundId, s.teamId);
    if (roomId && slot?.roomId !== roomId) continue;
    out.push({ round: ix.round.get(s.roundId), slot: slot || { roundId: s.roundId, teamId: s.teamId, roomId: null, start: null }, judgeId: s.judgeId, score: s, status: s.status === 'submitted' ? 'submitted' : 'draft', overdue: false, late: 0, orphan: true });
  }
  return out.filter((x) => {
    if (status === 'submitted' && x.status !== 'submitted') return false;
    if (status === 'draft' && x.status !== 'draft') return false;
    if (status === 'missing' && x.status !== 'none') return false;
    if (status === 'overdue' && !x.overdue) return false;
    return true;
  });
}

function statusCell(x) {
  if (x.status === 'submitted') return html`<span class="st st-ok">${icon('lock')}Submitted</span>`;
  if (x.overdue) return html`<span class="st st-bad">${icon('alert')}${x.status === 'draft' ? 'Draft, late' : 'Not started, late'}</span>`;
  if (x.status === 'draft') return html`<span class="st st-warn">${icon('edit')}Draft</span>`;
  return html`<span class="st st-muted">Not started</span>`;
}

function scoresTab(ctx) {
  const { ix, q } = ctx;
  const list = rows(ctx);
  const roundId = Number(q.get('round')) || null;
  const form = roundId ? ix.formOf(roundId) : null;
  const sq = search.trim().toLowerCase();
  const select = (name, label, options, value) =>
    html`<label class="small" style="display:flex;flex-direction:column;gap:4px"><span class="label" style="margin:0">${label}</span>
      <select class="input input-sm" data-filter="${name}" style="min-width:140px">${options.map(([v, l]) => html`<option value="${v}" ${String(value ?? '') === String(v) ? 'selected' : ''}>${l}</option>`)}</select></label>`;
  return html`<div class="row" style="gap:12px;align-items:flex-end;margin-bottom:12px">
      ${select('round', 'Round', [['', 'All rounds'], ...ix.rounds.map((r) => [r.id, r.name])], q.get('round'))}
      ${select('room', 'Room', [['', 'All rooms'], ...ix.rooms.map((r) => [r.id, r.name])], q.get('room'))}
      ${select('status', 'Status', [['all', 'Everything'], ['submitted', 'Submitted'], ['draft', 'Drafts'], ['missing', 'Not started'], ['overdue', 'Overdue']], q.get('status') || 'all')}
      <div class="search grow" style="max-width:300px">${icon('search')}<input class="input" id="score-search" type="search" placeholder="Team or judge" aria-label="Search by team or judge" value="${search}"></div>
      <span class="small muted" style="margin-left:auto">${plural(list.length, 'row')}</span>
    </div>
    ${list.length
      ? html`<div class="table-wrap"><table class="table">
          <thead><tr>
            ${roundId ? '' : html`<th scope="col">Round</th>`}<th scope="col">Room</th><th scope="col">Team</th><th scope="col">Judge</th><th scope="col">Status</th><th scope="col" class="num">Total</th>
            ${form ? form.criteria.map((c) => html`<th scope="col" class="num" title="${c.name}">${c.name.split(/\s+/)[0]}</th>`) : ''}
            <th scope="col">Speaker</th><th scope="col">Updated</th>
          </tr></thead>
          <tbody>${list.map((x) => {
            const t = ix.team.get(x.slot.teamId);
            const j = { name: x.judgeId === EXEC ? `Exec team${x.score?.scoredBy ? ' · ' + x.score.scoredBy : ''}` : ix.judge.get(x.judgeId)?.name };
            const hay = `${t?.name} ${j?.name}`.toLowerCase();
            const key = `${x.slot.roundId}:${x.slot.teamId}:${x.judgeId}`;
            return html`<tr class="clickable" data-open="${key}" ${sq && !hay.includes(sq) ? 'hidden' : ''} data-q="${hay}">
              ${roundId ? '' : html`<td>${x.round?.name}</td>`}
              <td>${ix.room.get(x.slot.roomId)?.name || html`<span class="muted">—</span>`}${x.slot.start ? html`<span class="t-sub" style="display:block">${fmtTime(x.slot.start)}</span>` : ''}</td>
              <td><button type="button" class="link-btn t-name" style="text-decoration:none;color:var(--text)" data-open="${key}" data-fk="o-${key}" aria-label="${t?.name}, ${j?.name}, ${x.round?.name}: open score">${t?.name}</button></td>
              <td>${j?.name}${x.orphan ? html` <span class="tag tag-warn" title="Not currently assigned to this team">Moved</span>` : ''}</td>
              <td>${statusCell(x)}</td>
              <td class="num strong">${x.score ? ix.total(x.score).toFixed(1) : html`<span class="muted">—</span>`}</td>
              ${form ? form.criteria.map((c) => html`<td class="num">${x.score?.vals[c.key] ?? html`<span class="muted">—</span>`}</td>`) : ''}
              <td class="small">${x.score?.speaker || ''}</td>
              <td class="small muted nowrap">${x.score ? fmtDateTime(x.score.updatedAt) : ''}</td>
            </tr>`;
          })}</tbody></table></div>`
      : html`<div class="card empty"><h3>Nothing matches</h3><p>Try another round, room or status.</p></div>`}`;
}

function logTab(ctx) {
  const { st, ix } = ctx;
  if (log.eventId !== st.event.id || log.rev !== st.event.rev) {
    if (!log.loading) {
      log.loading = true;
      api(`/admin/audit?limit=1000&event=${st.event.id}`)
        .then((r) => {
          log = { rev: st.event.rev, eventId: st.event.id, entries: r.entries, loading: false, error: '' };
          ctx.rerender();
        })
        .catch((e) => {
          log = { ...log, loading: false, error: e.message, rev: st.event.rev, eventId: st.event.id };
          ctx.rerender();
        });
    }
    if (!log.entries || log.eventId !== st.event.id) return html`<div class="card empty" role="status">Loading the change log…</div>`;
  }
  if (log.error) return html`<div class="notice notice-bad">${icon('alert')}<span>${log.error}</span></div>`;
  const sq = search.trim().toLowerCase();
  return html`<div class="row-between" style="margin-bottom:12px">
      <div class="search" style="width:min(320px,100%)">${icon('search')}<input class="input" id="score-search" type="search" placeholder="Search the log" aria-label="Search the change log" value="${search}"></div>
      <span class="small muted">Every score change, unlock and admin action, newest first.</span>
    </div>
    ${log.entries.length
      ? html`<div class="table-wrap"><table class="table">
          <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Item</th><th scope="col">Change</th></tr></thead>
          <tbody>${log.entries.map((e) => {
            const change = describeChange(e, ix);
            const hay = `${e.actor} ${e.detail} ${change} ${ACTION_LABEL[e.action] || e.action}`.toLowerCase();
            return html`<tr data-q="${hay}" ${sq && !hay.includes(sq) ? 'hidden' : ''}>
              <td class="small nowrap">${fmtDateTime(e.at)}</td><td class="small">${e.actor}</td>
              <td><span class="tag ${e.action.startsWith('score.') ? 'tag-accent' : ''}">${ACTION_LABEL[e.action] || e.action}</span></td>
              <td class="small">${e.detail}</td><td class="small muted">${change}</td></tr>`;
          })}</tbody></table></div>`
      : html`<div class="card empty"><h3>No changes yet</h3></div>`}`;
}

export function view(ctx) {
  const tab = ctx.q.get('tab') || 'scores';
  const submitted = ctx.st.scores.filter((s) => s.status === 'submitted').length;
  return html`<div class="page-head"><div><h1>Scores</h1><p class="sub">${submitted} submitted · ${ctx.st.scores.length - submitted} drafts</p></div></div>
    <nav class="tabs" aria-label="Scores sections">
      <a href="/admin/scores" ${tab === 'scores' ? html`aria-current="page"` : ''}>All scores</a>
      <a href="/admin/scores?tab=log" ${tab === 'log' ? html`aria-current="page"` : ''}>Change log</a>
    </nav>
    ${tab === 'log' ? logTab(ctx) : scoresTab(ctx)}`;
}

export function bind(main, getCtx, signal) {
  on(main, 'change', '[data-filter]', (e, sel) => getCtx().setQuery({ [sel.dataset.filter]: sel.value }), signal);
  const open = (el) => {
    const [roundId, teamId, judgeId] = el.dataset.open.split(':').map(Number);
    openScore(getCtx(), { roundId, teamId, judgeId });
  };
  on(main, 'click', '[data-open]', (e, el) => open(el), signal);
  on(main, 'input', '#score-search', (e, input) => {
    search = input.value;
    const q = search.trim().toLowerCase();
    for (const tr of $$('tr[data-q]', main)) tr.hidden = !!q && !tr.dataset.q.includes(q);
  }, signal);
}
