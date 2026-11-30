// Teams, the schedule (round x room x time) and Deliverable/Spotlight entry links.
import { html, icon, on, openDialog, confirmDialog, fmtTime, $, $$, plural } from '../lib/ui.js';
import { toMinutes } from '../lib/scoring.js';
import { sortedSlots, KIND_LABEL, EXEC } from './model.js';
import { markEntry } from './scoredrawer.js';
import { openImport } from './importer.js';

let search = '';

const tabOf = (ctx) => ctx.q.get('tab') || 'teams';

function pickRound(ctx, kinds) {
  const list = ctx.ix.rounds.filter((r) => kinds.includes(r.kind));
  return ctx.ix.round.get(Number(ctx.q.get('round'))) && list.some((r) => r.id === Number(ctx.q.get('round')))
    ? ctx.ix.round.get(Number(ctx.q.get('round')))
    : list[0] || null;
}

function roundSeg(ctx, rounds, current) {
  return html`<div class="seg" role="group" aria-label="Round">${rounds.map(
    (r) => html`<button type="button" data-pick-round="${r.id}" aria-pressed="${r.id === current?.id}" data-fk="pr-${r.id}">${r.name}</button>`
  )}</div>`;
}

export function view(ctx) {
  const { st, ix, readOnly: ro } = ctx;
  const tab = tabOf(ctx);
  const tabs = [
    ['teams', 'Teams', st.teams.length],
    ['schedule', 'Schedule', null],
    ['entries', 'Deliverables', null],
  ];
  const importKind = tab === 'teams' ? 'teams' : 'schedule';
  return html`<div class="page-head">
      <div><h1>Teams</h1><p class="sub">${plural(st.teams.length, 'team')} · ${plural(ix.rooms.length, 'room')}</p></div>
      ${ro
        ? ''
        : html`<div class="row">
            <button type="button" class="btn btn-secondary" data-t="import" data-kind="${importKind}">${icon('upload')}${tab === 'teams' ? 'Import teams' : 'Import schedule'}</button>
            ${tab === 'teams' ? html`<button type="button" class="btn btn-primary" data-t="add-team">${icon('plus')}Add team</button>` : ''}
          </div>`}
    </div>
    <nav class="tabs" aria-label="Teams sections">${tabs.map(
      ([k, l, n]) => html`<a href="/admin/teams?tab=${k}" ${tab === k ? html`aria-current="page"` : ''}>${l}${n != null ? html`<span class="count">${n}</span>` : ''}</a>`
    )}</nav>
    ${tab === 'schedule' ? scheduleTab(ctx) : tab === 'entries' ? entriesTab(ctx) : teamsTab(ctx)}`;
}

// ---------- Teams ----------

function teamsTab(ctx) {
  const { st, ix, readOnly: ro } = ctx;
  if (!st.teams.length) {
    return html`<div class="card empty"><h3>No teams yet</h3><p>Import the team list from the team platform as a CSV, or add teams one at a time.</p>
      ${ro ? '' : html`<button type="button" class="btn btn-primary" data-t="import" data-kind="teams">${icon('upload')}Import teams</button>`}</div>`;
  }
  const prelims = ix.roundsOf('prelim');
  const q = search.trim().toLowerCase();
  return html`<div class="row-between" style="margin-bottom:12px">
      <div class="search" style="width:min(320px,100%)">${icon('search')}<input class="input" id="team-search" type="search" placeholder="Search teams, schools, students" aria-label="Search teams" value="${search}"></div>
      <span class="small muted" id="team-count" aria-live="polite"></span>
    </div>
    <div class="table-wrap"><table class="table">
      <thead><tr><th scope="col">Team</th><th scope="col">Members</th>${prelims.map((r) => html`<th scope="col">${r.name}</th>`)}<th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${st.teams.map((t) => {
        const hay = [t.name, t.school, ...t.members].join(' ').toLowerCase();
        return html`<tr data-q="${hay}" ${q && !hay.includes(q) ? 'hidden' : ''}>
          <td><span class="t-name">${t.name}</span><span class="t-sub" style="display:block">${t.school || '—'}</span></td>
          <td class="small">${t.members.length ? t.members.join(', ') : html`<span class="st st-warn">No members listed</span>`}</td>
          ${prelims.map((r) => {
            const s = ix.slotOf(r.id, t.id);
            return html`<td class="small nowrap">${s ? html`${ix.room.get(s.roomId)?.name || 'No room'}${s.start ? html` <span class="muted">· ${fmtTime(s.start)}</span>` : ''}` : html`<span class="st st-bad">Not scheduled</span>`}</td>`;
          })}
          <td class="actions">${ro ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-edit-team="${t.id}" aria-label="Edit ${t.name}">Edit</button>`}</td>
        </tr>`;
      })}</tbody>
    </table></div>`;
}

function teamDialog(ctx, team) {
  return openDialog({
    title: team ? `Edit ${team.name}` : 'Add a team',
    body: html`<div class="field"><label class="label" for="t-name">Team name</label><input class="input" id="t-name" name="name" value="${team?.name || ''}" required maxlength="80" placeholder="e.g. Burnaby"></div>
      <div class="field"><label class="label" for="t-school">School(s)</label><input class="input" id="t-school" name="school" value="${team?.school || ''}" maxlength="160"></div>
      <div class="field"><label class="label" for="t-members">Members</label><textarea class="input" id="t-members" name="members" rows="4" placeholder="One name per line">${(team?.members || []).join('\n')}</textarea>
        <p class="help">Judges pick the Best Speaker from this list.</p></div>`,
    actions: [
      ...(team ? [{ label: 'Delete team', value: 'delete', kind: 'btn-danger-ghost', novalidate: true }, { spacer: true }] : []),
      { label: 'Cancel', value: 'cancel' },
      { label: team ? 'Save' : 'Add team', value: 'save', kind: 'btn-primary' },
    ],
    onAction: async (v, d) => {
      if (v === 'delete') {
        if (!(await confirmDialog(`${team.name} will be removed from the schedule and any draft scores deleted.`, { title: `Delete ${team.name}?`, ok: 'Delete team', danger: true }))) return false;
        return ctx.call(`/admin/teams/${team.id}`, {}, { method: 'DELETE', ok: 'Team deleted' });
      }
      return ctx.call('/admin/teams', { id: team?.id, name: d.name, school: d.school, members: d.members.split('\n').map((x) => x.trim()).filter(Boolean) }, { ok: 'Saved' });
    },
  });
}

// ---------- Schedule ----------

function scheduleTab(ctx) {
  const { st, ix, readOnly: ro } = ctx;
  const round = pickRound(ctx, ['prelim', 'finals']);
  if (!round) return html`<div class="card empty"><h3>No rounds</h3><p>Add rounds in Setup first.</p></div>`;
  const slots = sortedSlots(ix, round.id);
  const scheduled = new Set(slots.map((s) => s.teamId));
  const missing = st.teams.filter((t) => !scheduled.has(t.id));
  const usesRooms = round.kind === 'prelim' || slots.some((s) => s.roomId != null);

  const toolbar = html`<div class="row-between" style="margin-bottom:12px">
    ${roundSeg(ctx, ix.judgeRounds, round)}
    ${ro
      ? ''
      : html`<div class="row">
          ${slots.some((s) => s.start) ? html`<button type="button" class="btn btn-secondary btn-sm" data-t="shift" data-round="${round.id}">${icon('clock')}Shift times</button>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" data-t="add-slot" data-round="${round.id}">${icon('plus')}Add to ${round.name}</button>
        </div>`}
  </div>`;

  let body;
  if (!slots.length) {
    body = html`<div class="card empty"><h3>Nothing scheduled in ${round.name}</h3>
      <p>${round.kind === 'finals' ? 'Finalists are added from Results once you confirm them.' : 'Import a schedule CSV, or add teams one at a time.'}</p>
      ${ro || round.kind === 'finals' ? '' : html`<button type="button" class="btn btn-primary" data-t="import" data-kind="schedule">${icon('upload')}Import schedule</button>`}</div>`;
  } else if (usesRooms) {
    const times = [...new Set(slots.map((s) => s.start || ''))].sort((a, b) => (a || '99').localeCompare(b || '99'));
    const rooms = ix.rooms.filter((r) => slots.some((s) => s.roomId === r.id) || round.kind === 'prelim');
    body = html`<div class="table-wrap"><table class="table sched">
      <thead><tr><th scope="col">Time</th>${rooms.map((r) => html`<th scope="col">${r.name}</th>`)}${slots.some((s) => s.roomId == null) ? html`<th scope="col">No room</th>` : ''}</tr></thead>
      <tbody>${times.map(
        (t) => html`<tr><th scope="row" class="tabular nowrap" style="text-transform:none;font-size:0.875rem;color:var(--text-2);position:static">${t ? fmtTime(t) : 'No time'}</th>
          ${rooms.map((r) => {
            const s = slots.find((x) => x.roomId === r.id && (x.start || '') === t);
            return html`<td class="slot-cell">${s
              ? html`<button type="button" class="slot-btn" data-slot="${s.id}" ${ro ? 'disabled' : ''} aria-label="${ix.team.get(s.teamId)?.name}, ${r.name}${t ? ', ' + fmtTime(t) : ''}. Edit">${ix.team.get(s.teamId)?.name}</button>`
              : ro
                ? ''
                : html`<button type="button" class="slot-btn empty" data-new-slot="${round.id}|${r.id}|${t}" aria-label="Add a team to ${r.name}${t ? ' at ' + fmtTime(t) : ''}">${icon('plus', 'ic-sm')}</button>`}</td>`;
          })}
          ${slots.some((s) => s.roomId == null)
            ? html`<td>${slots.filter((x) => x.roomId == null && (x.start || '') === t).map((s) => html`<button type="button" class="slot-btn" data-slot="${s.id}">${ix.team.get(s.teamId)?.name}</button>`)}</td>`
            : ''}
        </tr>`
      )}</tbody></table></div>`;
  } else {
    body = html`<div class="table-wrap"><table class="table">
      <thead><tr><th scope="col">Team</th><th scope="col">Time</th><th scope="col">Link</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${slots.map(
        (s) => html`<tr><td class="t-name">${ix.team.get(s.teamId)?.name}</td><td class="tabular">${s.start ? fmtTime(s.start) : html`<span class="muted">—</span>`}</td>
          <td class="small">${s.link ? html`<a href="${s.link}" target="_blank" rel="noopener noreferrer">Open ${icon('external', 'ic-sm')}</a>` : html`<span class="muted">—</span>`}</td>
          <td class="actions">${ro ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-slot="${s.id}">Edit</button>`}</td></tr>`
      )}</tbody></table></div>`;
  }

  return html`${toolbar}${body}
    ${slots.length && missing.length && round.kind !== 'finals'
      ? html`<div class="notice notice-warn mt-3">${icon('alert')}<span><b>${plural(missing.length, 'team')} not in ${round.name}:</b> ${missing.map((t) => t.name).join(', ')}</span></div>`
      : ''}
    ${round.kind === 'prelim' && slots.length ? html`<p class="help mt-3">Select a team to move it to another room or time. Two teams can't share a room at the same time.</p>` : ''}`;
}

function slotDialog(ctx, { slot, roundId, roomId, start }) {
  const { st, ix } = ctx;
  const round = ix.round.get(slot?.roundId ?? roundId);
  const taken = new Set((ix.slotsByRound.get(round.id) || []).filter((s) => s.id !== slot?.id).map((s) => s.teamId));
  const teams = st.teams.filter((t) => !taken.has(t.id) || t.id === slot?.teamId);
  const isEntry = round.kind === 'deliverable' || round.kind === 'spotlight';
  const hasScores = slot && st.scores.some((s) => s.roundId === round.id && s.teamId === slot.teamId);
  return openDialog({
    title: slot ? `${ix.team.get(slot.teamId)?.name} · ${round.name}` : `Add to ${round.name}`,
    body: html`<div class="field"><label class="label" for="sl-team">Team</label>
        <select class="input" id="sl-team" name="teamId" required ${hasScores ? 'disabled' : ''}>
          <option value="">Choose a team…</option>
          ${teams.map((t) => html`<option value="${t.id}" ${slot?.teamId === t.id ? 'selected' : ''}>${t.name}</option>`)}
        </select>${hasScores ? html`<input type="hidden" name="teamId" value="${slot.teamId}"><p class="help">This slot has scores, so the team can't be swapped.</p>` : ''}</div>
      <div class="grid-2">
        ${!isEntry
          ? html`<div class="field"><label class="label" for="sl-room">Room</label><select class="input" id="sl-room" name="roomId" ${round.kind === 'prelim' ? 'required' : ''}>
              ${round.kind === 'prelim' ? html`<option value="">Choose a room…</option>` : html`<option value="">No room</option>`}
              ${ix.rooms.map((r) => html`<option value="${r.id}" ${(slot?.roomId ?? roomId) === r.id ? 'selected' : ''}>${r.name}</option>`)}</select></div>
            <div class="field"><label class="label" for="sl-start">Start time</label><input class="input" id="sl-start" name="start" type="time" value="${slot?.start ?? start ?? ''}" ${round.kind === 'prelim' ? 'required' : ''}></div>`
          : ''}
      </div>
      ${isEntry || slot?.link
        ? html`<div class="field"><label class="label" for="sl-link">Link to the ${round.kind === 'spotlight' ? 'video' : 'file'}</label><input class="input" id="sl-link" name="link" type="url" value="${slot?.link || ''}" placeholder="https://">
            <p class="help">Judges open this from their scoresheet.</p></div>`
        : ''}`,
    actions: [
      ...(slot && !hasScores ? [{ label: 'Remove from round', value: 'delete', kind: 'btn-danger-ghost', novalidate: true }, { spacer: true }] : []),
      { label: 'Cancel', value: 'cancel' },
      { label: 'Save', value: 'save', kind: 'btn-primary' },
    ],
    onAction: (v, d) => {
      if (v === 'delete') return ctx.call(`/admin/slots/${slot.id}`, {}, { method: 'DELETE', ok: 'Removed' });
      return ctx.call(
        '/admin/slots',
        { id: slot?.id, roundId: round.id, teamId: Number(d.teamId), roomId: d.roomId ? Number(d.roomId) : null, start: d.start || null, link: d.link ?? slot?.link ?? '' },
        { ok: 'Saved' }
      );
    },
  });
}

function shiftDialog(ctx, round) {
  const rooms = ctx.ix.rooms.filter((r) => (ctx.ix.slotsByRound.get(round.id) || []).some((s) => s.roomId === r.id));
  return openDialog({
    title: `Shift ${round.name} times`,
    body: html`<p class="small">Running late? Move every start time at once. Judges see the new times straight away.</p>
      <div class="grid-2 mt-3">
        <div class="field"><label class="label" for="sh-min">Minutes</label><input class="input" id="sh-min" name="minutes" type="number" min="-240" max="240" value="10" required>
          <p class="help">Use a negative number to move earlier.</p></div>
        <div class="field"><label class="label" for="sh-room">Rooms</label><select class="input" id="sh-room" name="roomId"><option value="">All rooms</option>${rooms.map((r) => html`<option value="${r.id}">${r.name} only</option>`)}</select></div>
      </div>`,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Shift times', value: 'save', kind: 'btn-primary' }],
    onAction: (v, d) => {
      const minutes = Number(d.minutes);
      if (!minutes) throw new Error('Enter a number of minutes other than 0.');
      return ctx.call('/admin/slots/shift', { roundId: round.id, minutes, roomId: d.roomId ? Number(d.roomId) : null }, { ok: `Times moved ${minutes > 0 ? 'later' : 'earlier'} by ${Math.abs(minutes)} min` });
    },
  });
}

// ---------- Entry links ----------

function entriesTab(ctx) {
  const { st, ix, readOnly: ro } = ctx;
  const round = pickRound(ctx, ['deliverable', 'spotlight']);
  if (!round) return html`<div class="card empty"><h3>No Deliverable or Spotlight round</h3><p>Add one in Setup.</p></div>`;
  const rounds = ix.rounds.filter((r) => r.kind === 'deliverable' || r.kind === 'spotlight');
  const slots = sortedSlots(ix, round.id);
  const missing = st.teams.filter((t) => !slots.some((s) => s.teamId === t.id));
  const withLink = slots.filter((s) => s.link).length;
  const markOf = (s) => ix.score.get(`${round.id}:${s.teamId}:${EXEC}`);
  const marked = slots.filter((s) => markOf(s)?.status === 'submitted').length;
  return html`<div class="row-between" style="margin-bottom:12px">
      ${roundSeg(ctx, rounds, round)}
      <span class="small muted">${marked} of ${slots.length} marked · ${withLink} have a link</span>
    </div>
    ${missing.length && !ro
      ? html`<div class="notice mt-0" style="margin-bottom:12px">${icon('info')}<span class="grow">${plural(missing.length, 'team')} ${missing.length === 1 ? "isn't" : "aren't"} in ${round.name} yet.</span>
          <button type="button" class="btn btn-secondary btn-sm" data-t="fill" data-round="${round.id}">Add all teams</button></div>`
      : ''}
    ${slots.length
      ? html`<div class="table-wrap"><table class="table">
          <thead><tr><th scope="col">Team</th><th scope="col" style="width:45%">Link to the ${round.kind === 'spotlight' ? 'video' : 'file'}</th><th scope="col"><span class="sr-only">Open</span></th><th scope="col" class="num">Mark</th><th scope="col"><span class="sr-only">Mark it</span></th></tr></thead>
          <tbody>${slots.map((s) => {
            const t = ix.team.get(s.teamId);
            return html`<tr><td class="t-name">${t?.name}</td>
              <td><input class="input input-sm" type="url" value="${s.link}" placeholder="https://" data-link="${s.id}" aria-label="${t?.name} link" ${ro ? 'disabled' : ''}></td>
              <td class="actions">${s.link ? html`<a class="btn btn-ghost btn-sm" href="${s.link}" target="_blank" rel="noopener noreferrer">Open ${icon('external', 'ic-sm')}</a>` : ''}</td>
              <td class="num">${(() => { const m = markOf(s); return m ? (m.status === 'submitted' ? html`<span class="st st-ok">${icon('check')}${ix.total(m).toFixed(1)}</span>` : html`<span class="st st-warn">Unfinished</span>`) : html`<span class="muted">—</span>`; })()}</td>
              <td class="actions">${ro ? '' : html`<button type="button" class="btn ${markOf(s) ? 'btn-ghost' : 'btn-secondary'} btn-sm" data-mark="${round.id}:${s.teamId}" aria-label="Mark ${t?.name}">${markOf(s) ? 'Edit' : 'Mark'}</button>`}</td></tr>`;
          })}</tbody></table></div>
          <p class="help mt-2">Paste each link from the team platform (it saves when you leave the box), then mark the entry. The exec team marks these; judges never see them. The highest mark wins Top ${round.name}.</p>`
      : html`<div class="card empty"><h3>No entries yet</h3><p>Add all teams, then paste each team's link. Or import a schedule CSV with a Link column.</p></div>`}`;
}

// ---------------------------------------------------------------------

export function bind(main, getCtx, signal) {
  on(main, 'click', '[data-t]', async (e, b) => {
    const ctx = getCtx();
    const round = ctx.ix.round.get(Number(b.dataset.round));
    switch (b.dataset.t) {
      case 'import':
        return openImport(ctx, b.dataset.kind);
      case 'add-team':
        return teamDialog(ctx, null);
      case 'add-slot':
        return slotDialog(ctx, { roundId: round.id });
      case 'shift':
        return shiftDialog(ctx, round);
      case 'fill':
        return ctx.mutate('/admin/slots/fill', { roundId: round.id }, { ok: 'Teams added' });
    }
  }, signal);
  on(main, 'click', '[data-edit-team]', (e, b) => {
    const ctx = getCtx();
    teamDialog(ctx, ctx.ix.team.get(Number(b.dataset.editTeam)));
  }, signal);
  on(main, 'click', '[data-mark]', (e, b) => {
    const [roundId, teamId] = b.dataset.mark.split(':').map(Number);
    markEntry(getCtx(), { roundId, teamId });
  }, signal);
  on(main, 'click', '[data-pick-round]', (e, b) => getCtx().setQuery({ round: b.dataset.pickRound }), signal);
  on(main, 'click', '[data-slot]', (e, b) => {
    const ctx = getCtx();
    const slot = ctx.st.slots.find((s) => s.id === Number(b.dataset.slot));
    if (slot) slotDialog(ctx, { slot });
  }, signal);
  on(main, 'click', '[data-new-slot]', (e, b) => {
    const [roundId, roomId, start] = b.dataset.newSlot.split('|');
    slotDialog(getCtx(), { roundId: Number(roundId), roomId: Number(roomId), start });
  }, signal);
  on(main, 'change', '[data-link]', async (e, input) => {
    const ctx = getCtx();
    const s = ctx.st.slots.find((x) => x.id === Number(input.dataset.link));
    if (!s || s.link === input.value.trim()) return;
    await ctx.mutate('/admin/slots', { id: s.id, roundId: s.roundId, teamId: s.teamId, roomId: s.roomId, start: s.start, link: input.value.trim() }, { ok: 'Link saved' });
  }, signal);
  on(main, 'input', '#team-search', (e, input) => {
    search = input.value;
    const q = search.trim().toLowerCase();
    let n = 0;
    for (const tr of $$('tr[data-q]', main)) {
      const show = !q || tr.dataset.q.includes(q);
      tr.hidden = !show;
      if (show) n++;
    }
    const c = $('#team-count', main);
    if (c) c.textContent = q ? `${n} shown` : '';
  }, signal);
}
