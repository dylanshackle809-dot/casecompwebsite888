// Live: who has scored what, per room, with overdue alerts. Refreshes every few seconds.
import { html, icon, on, fmtTime, shortName, confirmDialog } from '../lib/ui.js';
import { roundCells, progress, setupChecks, sortedSlots, STATUS_LABEL, isEntry } from './model.js';
import { openScore } from './scoredrawer.js';

function pickRound(ctx) {
  const { ix, q } = ctx;
  const id = Number(q.get('round'));
  const r = ix.round.get(id);
  return (r && !isEntry(r) ? r : null) || ix.judgeRounds.find((x) => x.status === 'open') || ix.roundsOf('prelim')[0] || ix.judgeRounds[0] || null;
}

function cellButton(c, ix) {
  const j = ix.judge.get(c.judgeId);
  const team = ix.team.get(c.slot.teamId);
  const label = c.status === 'submitted' ? 'submitted' : c.status === 'draft' ? 'in progress' : c.status === 'recused' ? 'recused' : 'not started';
  let cls = 'cell-none';
  let content = html`<span aria-hidden="true">—</span>`;
  if (c.status === 'submitted') {
    cls = 'cell-submitted';
    content = html`${icon('check')}${ix.total(c.score).toFixed(1)}`;
  } else if (c.status === 'recused') {
    cls = 'cell-recused';
    content = html`Recused`;
  } else if (c.overdue) {
    cls = 'cell-late';
    content = html`${icon('alert')}${c.status === 'draft' ? 'Draft' : 'Late'}`;
  } else if (c.status === 'draft') {
    cls = 'cell-draft';
    content = html`Draft`;
  }
  return html`<button type="button" class="cell ${cls}" data-cell="${c.slot.roundId}:${c.slot.teamId}:${c.judgeId}"
    aria-label="${team?.name}, ${j?.name}: ${label}${c.overdue ? `, ${c.late} minutes late` : ''}" data-fk="cell-${c.slot.teamId}-${c.judgeId}">${content}</button>`;
}

function roomCard(ctx, round, room, cells, nm) {
  const { ix, st } = ctx;
  const len = st.event.settings.slotMinutes;
  const judgeIds = [...new Set(cells.map((c) => c.judgeId))].sort((a, b) => String(ix.judge.get(a)?.name).localeCompare(String(ix.judge.get(b)?.name)));
  const slots = [...new Map(cells.map((c) => [c.slot.id, c.slot])).values()];
  // Slots with no judges assigned still show up, so a missing panel is visible.
  for (const s of sortedSlots(ix, round.id)) if ((s.roomId ?? null) === (room?.id ?? null) && !slots.some((x) => x.id === s.id)) slots.push(s);
  slots.sort((a, b) => (a.start || '99').localeCompare(b.start || '99'));
  const p = progress(cells);
  const statusText = !judgeIds.length
    ? html`<span class="st st-bad">${icon('alert')}No judges</span>`
    : p.overdue
      ? html`<span class="st st-bad">${icon('alert')}${p.overdue} overdue</span>`
      : p.expected && p.submitted === p.expected
        ? html`<span class="st st-ok">${icon('check')}Done</span>`
        : html`<span class="st st-muted">On track</span>`;
  return html`<section class="card room-card" aria-labelledby="room-${room?.id ?? 'panel'}">
    <div class="card-head">
      <div><h2 id="room-${room?.id ?? 'panel'}">${room ? room.name : 'Panel'}</h2>${room?.location ? html`<span class="xs muted">${room.location}</span>` : ''}</div>
      <div class="row" style="gap:12px"><span class="small tabular muted">${p.submitted}/${p.expected}</span>${statusText}</div>
    </div>
    <div style="overflow-x:auto">
      <table class="table">
        <thead><tr><th scope="col">Team</th>${judgeIds.map((id) => html`<th scope="col" class="center"><span class="jcol" title="${ix.judge.get(id)?.name}">${shortName(ix.judge.get(id)?.name)}</span></th>`)}</tr></thead>
        <tbody>
          ${slots.map((s) => {
            const t = ix.team.get(s.teamId);
            const st0 = s.start ? Number(s.start.slice(0, 2)) * 60 + Number(s.start.slice(3)) : null;
            const isNow = st0 != null && nm >= st0 && nm < st0 + len && round.status === 'open';
            return html`<tr class="${isNow ? 'is-now' : ''}">
              <td><span class="t-name">${t?.name}</span><span class="t-sub" style="display:block">${s.start ? fmtTime(s.start) : ''}${isNow ? ' · now' : ''}</span></td>
              ${judgeIds.map((jid) => {
                const c = cells.find((x) => x.slot.id === s.id && x.judgeId === jid);
                return html`<td class="center">${c ? cellButton(c, ix) : html`<span class="muted xs">n/a</span>`}</td>`;
              })}
            </tr>`;
          })}
        </tbody>
      </table>
    </div>
  </section>`;
}

export function view(ctx) {
  const { st, ix, nm, readOnly } = ctx;
  const round = pickRound(ctx);
  const checks = setupChecks(st, ix);
  const empty = !st.teams.length || !st.judges.length;

  const header = html`<div class="page-head">
    <div><h1>Live</h1><p class="sub"><span data-fresh class="st st-muted">Live</span></p></div>
    ${ix.judgeRounds.length
      ? html`<div class="seg" role="group" aria-label="Round">${ix.judgeRounds.map(
          (r) => html`<button type="button" data-live-round="${r.id}" aria-pressed="${r.id === round?.id}" data-fk="lr-${r.id}">${r.status === 'open' ? html`<span class="dot" style="color:var(--success)" aria-hidden="true"></span>` : ''}${r.name}<span class="sr-only"> (${STATUS_LABEL[r.status]})</span></button>`
        )}</div>`
      : ''}
  </div>`;

  const checklist = html`<section class="card ${empty ? '' : 'mt-6'}" aria-labelledby="ck-h">
    <div class="card-head"><h2 id="ck-h">${empty ? 'Get the event ready' : 'Setup checks'}</h2>${checks.ready && !checks.warnings.length ? html`<span class="st st-ok">${icon('check')}Ready</span>` : ''}</div>
    <ul class="checklist">${checks.items.map(
      (it, i) => html`<li class="is-${it.level}"><span class="mark">${it.level === 'ok' ? icon('check') : it.level === 'warn' ? icon('alert') : i + 1}</span>
        <div class="grow"><b>${it.title}</b><p>${it.detail}</p></div>
        ${it.level !== 'ok' ? html`<a class="btn btn-secondary btn-sm" href="${it.href}">Fix</a>` : ''}</li>`
    )}</ul>
    ${checks.warnings.length
      ? html`<div class="card-foot"><details class="disclose" ${empty ? '' : ''}><summary>${icon('alert', 'ic-sm')}${checks.warnings.length} schedule ${checks.warnings.length === 1 ? 'warning' : 'warnings'}${icon('down', 'ic-sm')}</summary>
          <ul class="explain">${checks.warnings.slice(0, 40).map((w) => html`<li><a href="${w.href}">${w.text}</a></li>`)}</ul></details></div>`
      : ''}
    ${empty && !readOnly ? html`<div class="card-foot row"><span class="muted small grow">Want to practise first?</span><a class="btn btn-secondary btn-sm" href="/admin/setup#practice">Load sample event</a></div>` : ''}
  </section>`;

  if (empty || !round) return html`${header}${checklist}`;

  const cells = roundCells(st, ix, round, nm);
  const p = progress(cells);
  const late = cells.filter((c) => c.overdue).sort((a, b) => b.late - a.late);
  const usesRooms = ix.usesRooms(round);
  const groups = usesRooms
    ? ix.rooms.map((room) => ({ room, cells: cells.filter((c) => c.slot.roomId === room.id) })).filter((g) => g.cells.length || (ix.slotsByRound.get(round.id) || []).some((s) => s.roomId === g.room.id))
    : [{ room: null, cells }];

  return html`${header}
    <section class="card round-bar" aria-label="${round.name} progress">
      <div class="stats">
        <div class="stat"><b>${p.submitted}<small> / ${p.expected}</small></b><span>submitted</span></div>
        <div class="stat"><b>${p.drafts}</b><span>in progress</span></div>
        <div class="stat ${p.overdue ? 'is-bad' : ''}"><b>${p.overdue}</b><span>overdue</span></div>
      </div>
      <div class="row">
        <span class="small"><b>${round.name}</b> is <b>${STATUS_LABEL[round.status].toLowerCase()}</b>${round.status === 'hidden' ? ' to judges' : ''}</span>
        ${readOnly
          ? ''
          : round.status === 'hidden'
            ? html`<button type="button" class="btn btn-primary btn-sm" data-round-status="open">${icon('play')}Open ${round.name}</button>`
            : round.status === 'open'
              ? html`<button type="button" class="btn btn-secondary btn-sm" data-round-status="closed">${icon('lock')}Close round</button>`
              : html`<button type="button" class="btn btn-secondary btn-sm" data-round-status="open">Reopen</button>`}
      </div>
    </section>

    ${late.length
      ? html`<section class="card mt-4" aria-labelledby="late-h" style="border-color:var(--danger)">
          <div class="card-head"><h2 id="late-h" class="st st-bad" style="font-size:1rem">${icon('alert')}${late.length} ${late.length === 1 ? 'score is' : 'scores are'} overdue</h2>
            <span class="xs muted">Not submitted ${st.event.settings.graceMinutes} min after the slot ended</span></div>
          <ul class="alerts">${late.slice(0, 8).map((c) => {
            const t = ix.team.get(c.slot.teamId);
            const j = ix.judge.get(c.judgeId);
            const room = ix.room.get(c.slot.roomId);
            return html`<li>${icon('clock')}<span class="grow"><b>${j?.name}</b> hasn't submitted <b>${t?.name}</b>${room ? ` · ${room.name}` : ''} · ${c.late} min late${c.status === 'draft' ? ' (draft started)' : ''}</span>
              <button type="button" class="btn btn-secondary btn-sm" data-cell="${c.slot.roundId}:${c.slot.teamId}:${c.judgeId}">View</button></li>`;
          })}</ul>
          ${late.length > 8 ? html`<div class="card-foot small muted">${late.length - 8} more in the grid below.</div>` : ''}
        </section>`
      : ''}

    <div class="rooms mt-4">${groups.map((g) => roomCard(ctx, round, g.room, g.cells, nm))}</div>
    <p class="help mt-3">Select any cell to see the score, its history, and to edit, unlock or enter it.</p>
    ${checklist}`;
}

export function bind(main, getCtx, signal) {
  on(main, 'click', '[data-live-round]', (e, b) => getCtx().setQuery({ round: b.dataset.liveRound }), signal);
  on(main, 'click', '[data-cell]', (e, b) => {
    const [roundId, teamId, judgeId] = b.dataset.cell.split(':').map(Number);
    openScore(getCtx(), { roundId, teamId, judgeId });
  }, signal);
  on(main, 'click', '[data-round-status]', async (e, b) => {
    const ctx = getCtx();
    const round = pickRound(ctx);
    const status = b.dataset.roundStatus;
    if (status === 'closed') {
      const ok = await confirmDialog(`Judges can still see their ${round.name} scores but can't change or submit them. You can reopen it any time.`, {
        title: `Close ${round.name}?`,
        ok: 'Close round',
      });
      if (!ok) return;
    }
    await ctx.mutate('/admin/rounds', { id: round.id, status }, { ok: `${round.name} is ${status === 'open' ? 'open' : 'closed'}` });
  }, signal);
}
