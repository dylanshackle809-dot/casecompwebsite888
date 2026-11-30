// Setup: event details, rounds, rooms, scoring forms, rules, admins, archive and practice data.
import { html, raw, icon, passwordField, on, openDialog, confirmDialog, fmtDate, toHtml, $ } from '../lib/ui.js';
import { weightSum } from '../lib/scoring.js';
import { KIND_LABEL, STATUS_LABEL, isEntry } from './model.js';

const notSet = html`<span class="muted">Not set</span>`;

function weightText(r, ix) {
  const prelims = ix.roundsOf('prelim');
  const sum = prelims.reduce((s, x) => s + (Number(x.weight) || 0), 0);
  if (!sum) return '0%';
  return Math.round(((Number(r.weight) || 0) / sum) * 100) + '%';
}

export function view(ctx) {
  const { st, ix, readOnly: ro } = ctx;
  const ev = st.event;
  const s = ev.settings;
  const empty = !st.teams.length && !st.judges.length && !st.rooms.length;
  const scoresByForm = (fid) => st.scores.filter((x) => ix.round.get(x.roundId)?.formId === fid).length;

  return html`<div class="page-head"><div><h1>Setup</h1><p class="sub">Event details, rounds, rooms, rubrics and who can sign in as an admin.</p></div></div>
  <div class="stack-lg">

  <section class="card" aria-labelledby="ev-h">
    <div class="card-head"><h2 id="ev-h">Event</h2>${ro ? '' : html`<button type="button" class="btn btn-secondary btn-sm" data-s="event">${icon('edit')}Edit</button>`}</div>
    <div class="card-pad"><dl class="kv">
      <dt>Name</dt><dd>${ev.name}</dd>
      <dt>Date</dt><dd>${ev.date ? fmtDate(ev.date) : notSet}</dd>
      <dt>Venue</dt><dd>${ev.venue || notSet}</dd>
      <dt>Help line for judges</dt><dd>${s.helpText || notSet}</dd>
      <dt>Case</dt><dd>${s.caseTitle || html`<span class="muted">Not set (judges see a placeholder)</span>`}</dd>
    </dl></div>
  </section>

  <section class="card" aria-labelledby="rd-h">
    <div class="card-head"><h2 id="rd-h">Rounds</h2>${ro ? '' : html`<button type="button" class="btn btn-secondary btn-sm" data-s="add-round">${icon('plus')}Add round</button>`}</div>
    <div style="overflow-x:auto"><table class="table">
      <thead><tr><th scope="col">Round</th><th scope="col">Type</th><th scope="col">Scoring form</th><th scope="col" class="num">Counts as</th><th scope="col">Judges can score</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${ix.rounds.map(
        (r) => html`<tr>
          <td class="t-name">${r.name}</td>
          <td>${KIND_LABEL[r.kind]}</td>
          <td>${ix.form.get(r.formId)?.name || html`<span class="st st-bad">None</span>`}</td>
          <td class="num">${r.kind === 'prelim' ? weightText(r, ix) : html`<span class="muted">—</span>`}</td>
          <td>${isEntry(r)
            ? html`<span class="small muted">Marked by the exec team on <a href="/admin/teams?tab=entries">Teams → Deliverables</a></span>`
            : html`<div class="seg" role="group" aria-label="${r.name}: who can score">${['hidden', 'open', 'closed'].map(
                (v) => html`<button type="button" data-round-status="${r.id}:${v}" aria-pressed="${r.status === v}" ${ro ? 'disabled' : ''} data-fk="rs-${r.id}-${v}">${STATUS_LABEL[v]}</button>`
              )}</div>`}</td>
          <td class="actions">${ro ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-edit-round="${r.id}">Edit</button>`}</td>
        </tr>`
      )}</tbody>
    </table></div>
    <div class="card-foot small muted">Judges only see a round once it's open. When a round is closed, judges can read their scores but not change them. "Counts as" is each preliminary round's share of the preliminary score.</div>
  </section>

  <section class="card" aria-labelledby="rm-h">
    <div class="card-head"><h2 id="rm-h">Rooms</h2>${ro ? '' : html`<button type="button" class="btn btn-secondary btn-sm" data-s="add-room">${icon('plus')}Add room</button>`}</div>
    ${ix.rooms.length
      ? html`<table class="table"><thead><tr><th scope="col">Room</th><th scope="col">Where</th><th scope="col" class="num">Teams</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>${ix.rooms.map(
            (r) => html`<tr><td class="t-name">${r.name}</td><td>${r.location || html`<span class="muted">—</span>`}</td>
              <td class="num">${st.slots.filter((x) => x.roomId === r.id).length}</td>
              <td class="actions">${ro ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-edit-room="${r.id}">Edit</button>`}</td></tr>`
          )}</tbody></table>`
      : html`<div class="empty"><h3>No rooms yet</h3><p>Add Rooms A to E, or import a schedule and they're created for you.</p></div>`}
  </section>

  <section aria-labelledby="fm-h">
    <div class="section-head"><h2 id="fm-h">Scoring forms</h2><span class="muted small">Weights are percentages of the total out of 100.</span></div>
    <div class="stack">${st.forms.map((f) => {
      const sum = weightSum(f.criteria);
      const used = ix.rounds.filter((r) => r.formId === f.id).map((r) => r.name);
      return html`<section class="card" aria-label="${f.name}">
        <div class="card-head"><div><h3>${f.name}</h3><span class="xs muted">${used.length ? 'Used by ' + used.join(', ') : 'Not used by any round'} · ${scoresByForm(f.id)} scores</span></div>
          ${ro ? '' : html`<button type="button" class="btn btn-secondary btn-sm" data-edit-form="${f.id}">${icon('edit')}Edit rubric</button>`}</div>
        <table class="table table-compact"><thead><tr><th scope="col">Criterion</th><th scope="col" class="num">Weight</th><th scope="col">Scale</th><th scope="col">Tie-break</th><th scope="col">What judges look for</th></tr></thead>
          <tbody>${f.criteria.map(
            (c) => html`<tr><td class="t-name">${c.name}</td><td class="num">${c.weight}%</td><td class="tabular">${c.min}–${c.max}</td>
              <td>${c.tiebreak ? ['', '1st', '2nd', '3rd', '4th', '5th'][c.tiebreak] : html`<span class="muted">—</span>`}</td><td class="small">${c.hint}</td></tr>`
          )}</tbody></table>
        <div class="card-foot small row">${sum === 100 ? html`<span class="st st-ok">${icon('check')}Weights add up to 100%</span>` : html`<span class="st st-warn">${icon('alert')}Weights add up to ${sum}%. Totals are scaled to 100.</span>`}
          ${f.speaker ? html`<span class="muted">· Best Speaker nominations on</span>` : ''}</div>
      </section>`;
    })}</div>
  </section>

  <section class="card" aria-labelledby="ru-h">
    <div class="card-head"><h2 id="ru-h">Timing and rules</h2>${ro ? '' : html`<button type="button" class="btn btn-secondary btn-sm" data-s="rules">${icon('edit')}Edit</button>`}</div>
    <div class="card-pad"><dl class="kv">
      <dt>Presentation slot</dt><dd>${s.slotMinutes} minutes (7 min pitch, 3 min Q&A, changeover)</dd>
      <dt>Flag a score as overdue</dt><dd>${s.graceMinutes} minutes after its slot ends</dd>
      <dt>Finalists</dt><dd>Top ${s.finalists}, starting at ${s.finalsStart}</dd>
      <dt>Judge normalization</dt><dd>${s.normalize ? 'On' : 'Off'} <span class="muted">(change on Results)</span></dd>
    </dl></div>
  </section>

  <section class="card" aria-labelledby="ad-h">
    <div class="card-head"><h2 id="ad-h">Admins</h2>
      <div class="row"><button type="button" class="btn btn-ghost btn-sm" data-s="password">Change my password</button>
      <button type="button" class="btn btn-secondary btn-sm" data-s="add-admin">${icon('plus')}Add admin</button></div></div>
    <table class="table"><tbody>${st.admins.map(
      (a) => html`<tr><td class="t-name">${a.name}${a.id === ctx.me.id ? html` <span class="tag">You</span>` : ''}</td><td>${a.email}</td>
        <td class="actions">${a.id === ctx.me.id ? '' : html`<button type="button" class="btn btn-danger-ghost btn-sm" data-del-admin="${a.id}">Remove</button>`}</td></tr>`
    )}</tbody></table>
    <div class="card-foot small muted">Admins can see every score and private note. Judges never sign in here.</div>
  </section>

  <section class="card" aria-labelledby="ar-h">
    <div class="card-head"><h2 id="ar-h">Events</h2>${ro ? '' : html`<button type="button" class="btn btn-secondary btn-sm" data-s="archive">Archive and start next year</button>`}</div>
    <table class="table"><tbody>${st.events.map(
      (e) => html`<tr><td class="t-name">${e.name}</td><td>${e.date ? fmtDate(e.date) : ''}</td>
        <td>${e.archived ? html`<span class="tag">Archived</span>` : html`<span class="tag tag-ok">Current</span>`}</td>
        <td class="actions">${e.id === st.event.id ? html`<span class="muted small">Viewing</span>` : html`<button type="button" class="btn btn-ghost btn-sm" data-view-event="${e.id}">View</button>`}</td></tr>`
    )}</tbody></table>
    <div class="card-foot small muted">Archiving keeps every score and export, read-only. The new event can reuse rooms, rubrics and settings.</div>
  </section>

  ${ro
    ? ''
    : html`<section class="card" id="practice" aria-labelledby="pr-h" tabindex="-1">
    <div class="card-head"><h2 id="pr-h">Practice data</h2></div>
    <div class="card-pad stack">
      <p class="small">Load a made-up event (22 teams, 5 rooms, 19 judges) to rehearse. Every person in it is fictional. Clear it before importing your real teams.</p>
      <div class="row">
        <button type="button" class="btn btn-secondary btn-sm" data-sample="0" ${empty ? '' : 'disabled'}>Load sample event</button>
        <button type="button" class="btn btn-secondary btn-sm" data-sample="1" ${empty ? '' : 'disabled'}>Load sample with scores</button>
        ${empty ? '' : html`<span class="xs muted">Only works on an empty event.</span>`}
      </div>
      <hr class="divider">
      <div class="row-between"><p class="small"><b>Clear this event.</b> Deletes rooms, teams, judges, the schedule and every score. Rounds and rubrics stay.</p>
        <button type="button" class="btn btn-danger-ghost btn-sm" data-s="reset">${icon('trash')}Clear event data</button></div>
    </div>
  </section>`}
  </div>`;
}

// ---------------------------------------------------------------------

function eventDialog(ctx) {
  const { event: ev } = ctx.st;
  return openDialog({
    title: 'Event details',
    body: html`<div class="field"><label class="label" for="ev-name">Event name</label><input class="input" id="ev-name" name="name" value="${ev.name}" required maxlength="120"></div>
      <div class="grid-2">
        <div class="field"><label class="label" for="ev-date">Date</label><input class="input" id="ev-date" name="date" type="date" value="${ev.date}"></div>
        <div class="field"><label class="label" for="ev-venue">Venue</label><input class="input" id="ev-venue" name="venue" value="${ev.venue}" maxlength="160"></div>
      </div>
      <div class="field"><label class="label" for="ev-help">Help line for judges</label><input class="input" id="ev-help" name="helpText" value="${ev.settings.helpText}" maxlength="200">
        <p class="help">Shown at the bottom of every judge's screen.</p></div>
      <div class="field"><label class="label" for="ev-case">Case title</label><input class="input" id="ev-case" name="caseTitle" value="${ev.settings.caseTitle}" maxlength="160" placeholder="e.g. Rethinking the corner store"></div>
      <div class="field"><label class="label" for="ev-summary">What the case is about</label><textarea class="input" id="ev-summary" name="caseSummary" rows="4" maxlength="1500">${ev.settings.caseSummary}</textarea>
        <p class="help">Judges read this on their Home page. A short paragraph is plenty. Line breaks are kept.</p></div>`,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Save', value: 'save', kind: 'btn-primary' }],
    onAction: (v, d) => ctx.call('/admin/event', { name: d.name, date: d.date, venue: d.venue, settings: { helpText: d.helpText, caseTitle: d.caseTitle, caseSummary: d.caseSummary } }, { ok: 'Saved' }),
  });
}

function roundDialog(ctx, round) {
  const { st, ix } = ctx;
  const hasScores = round && st.scores.some((s) => s.roundId === round.id);
  return openDialog({
    title: round ? `Edit ${round.name}` : 'Add a round',
    body: html`<div class="field"><label class="label" for="r-name">Name</label><input class="input" id="r-name" name="name" value="${round?.name || ''}" required maxlength="60"></div>
      <div class="grid-2">
        <div class="field"><label class="label" for="r-kind">Type</label><select class="input" id="r-kind" name="kind" ${hasScores ? 'disabled' : ''}>
          ${Object.entries(KIND_LABEL).map(([k, l]) => html`<option value="${k}" ${round?.kind === k ? 'selected' : ''}>${l}</option>`)}</select>
          ${hasScores ? html`<input type="hidden" name="kind" value="${round.kind}">` : ''}
          <p class="help">Preliminary rounds are averaged together. Finals decide the places.</p></div>
        <div class="field"><label class="label" for="r-form">Scoring form</label><select class="input" id="r-form" name="formId">
          ${st.forms.map((f) => html`<option value="${f.id}" ${round?.formId === f.id ? 'selected' : ''}>${f.name}</option>`)}</select></div>
      </div>
      <div class="field"><label class="label" for="r-weight">Weight (preliminary rounds only)</label><input class="input" id="r-weight" name="weight" type="number" min="0" max="10" step="0.5" value="${round?.weight ?? 1}" style="max-width:120px">
        <p class="help">Rounds with the same weight count equally. Use 2 to make a round count double, 0 to leave it out.</p></div>`,
    actions: [
      ...(round && !hasScores ? [{ label: 'Delete round', value: 'delete', kind: 'btn-danger-ghost', novalidate: true }, { spacer: true }] : []),
      { label: 'Cancel', value: 'cancel' },
      { label: round ? 'Save' : 'Add round', value: 'save', kind: 'btn-primary' },
    ],
    onAction: async (v, d) => {
      if (v === 'delete') {
        if (!(await confirmDialog(`Delete ${round.name} and its schedule and assignments?`, { title: 'Delete round?', ok: 'Delete', danger: true }))) return false;
        return ctx.call(`/admin/rounds/${round.id}`, {}, { method: 'DELETE', ok: 'Round deleted' });
      }
      return ctx.call('/admin/rounds', { id: round?.id, name: d.name, kind: d.kind, formId: Number(d.formId), weight: Number(d.weight) }, { ok: 'Saved' });
    },
  });
}

function roomDialog(ctx, room) {
  return openDialog({
    title: room ? `Edit ${room.name}` : 'Add a room',
    body: html`<div class="field"><label class="label" for="rm-name">Name</label><input class="input" id="rm-name" name="name" value="${room?.name || ''}" placeholder="Room A" required maxlength="60"></div>
      <div class="field"><label class="label" for="rm-loc">Where it is</label><input class="input" id="rm-loc" name="location" value="${room?.location || ''}" placeholder="Floor 1 · Room 110" maxlength="120">
        <p class="help">Judges see this under the room name.</p></div>`,
    actions: [
      ...(room ? [{ label: 'Delete room', value: 'delete', kind: 'btn-danger-ghost', novalidate: true }, { spacer: true }] : []),
      { label: 'Cancel', value: 'cancel' },
      { label: room ? 'Save' : 'Add room', value: 'save', kind: 'btn-primary' },
    ],
    onAction: async (v, d) => {
      if (v === 'delete') return ctx.call(`/admin/rooms/${room.id}`, {}, { method: 'DELETE', ok: 'Room deleted' });
      return ctx.call('/admin/rooms', { id: room?.id, name: d.name, location: d.location }, { ok: 'Saved' });
    },
  });
}

function rulesDialog(ctx) {
  const s = ctx.st.event.settings;
  return openDialog({
    title: 'Timing and rules',
    body: html`<div class="grid-2">
        <div class="field"><label class="label" for="ru-slot">Slot length (minutes)</label><input class="input" id="ru-slot" name="slotMinutes" type="number" min="5" max="60" value="${s.slotMinutes}" required>
          <p class="help">Used for "Presenting now" and overdue alerts.</p></div>
        <div class="field"><label class="label" for="ru-grace">Overdue after (minutes)</label><input class="input" id="ru-grace" name="graceMinutes" type="number" min="0" max="120" value="${s.graceMinutes}" required>
          <p class="help">How long after a slot ends before a missing score shows as overdue.</p></div>
        <div class="field"><label class="label" for="ru-fin">Number of finalists</label><input class="input" id="ru-fin" name="finalists" type="number" min="1" max="10" value="${s.finalists}" required></div>
        <div class="field"><label class="label" for="ru-fs">Finals start time</label><input class="input" id="ru-fs" name="finalsStart" type="time" value="${s.finalsStart}" required></div>
      </div>`,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Save', value: 'save', kind: 'btn-primary' }],
    onAction: (v, d) =>
      ctx.call('/admin/event', { settings: { slotMinutes: Number(d.slotMinutes), graceMinutes: Number(d.graceMinutes), finalists: Number(d.finalists), finalsStart: d.finalsStart } }, { ok: 'Saved' }),
  });
}

// ---------- Rubric editor ----------

function critRow(c, i, n) {
  return html`<div class="crit-edit" data-row="${i}">
    <input type="hidden" name="key_${i}" value="${c.key || ''}">
    <input class="input input-sm" name="name_${i}" value="${c.name}" aria-label="Criterion ${i + 1} name" required maxlength="60">
    <input class="input input-sm" name="weight_${i}" value="${c.weight}" type="number" min="0" max="100" step="1" aria-label="${c.name || 'Criterion ' + (i + 1)} weight in percent" required data-weight>
    <input class="input input-sm" name="hint_${i}" value="${c.hint || ''}" aria-label="${c.name || 'Criterion ' + (i + 1)}: what judges look for" maxlength="200">
    <input class="input input-sm" name="max_${i}" value="${c.max ?? 10}" type="number" min="2" max="100" aria-label="${c.name || 'Criterion ' + (i + 1)}: top of scale" required>
    <select class="input input-sm" name="tiebreak_${i}" aria-label="${c.name || 'Criterion ' + (i + 1)}: tie-break order">
      ${[0, 1, 2, 3].map((t) => html`<option value="${t}" ${Number(c.tiebreak) === t ? 'selected' : ''}>${['None', '1st', '2nd', '3rd'][t]}</option>`)}
    </select>
    <span class="row" style="gap:0;flex-wrap:nowrap">
      <button type="button" class="icon-btn" data-move="${i}:-1" aria-label="Move ${c.name || 'criterion'} up" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
      <button type="button" class="icon-btn" data-move="${i}:1" aria-label="Move ${c.name || 'criterion'} down" ${i === n - 1 ? 'disabled' : ''}>${icon('down')}</button>
      <button type="button" class="icon-btn" data-del-crit="${i}" aria-label="Remove ${c.name || 'criterion'}" ${n <= 1 ? 'disabled' : ''}>${icon('trash')}</button>
    </span>
  </div>`;
}

function editForm(ctx, form) {
  const used = ctx.st.scores.filter((x) => ctx.ix.round.get(x.roundId)?.formId === form.id).length;
  let rows = form.criteria.map((c) => ({ ...c }));
  const read = (f) =>
    rows.map((c, i) => ({
      key: f.elements['key_' + i]?.value || '',
      name: f.elements['name_' + i]?.value || '',
      weight: Number(f.elements['weight_' + i]?.value || 0),
      hint: f.elements['hint_' + i]?.value || '',
      min: c.min ?? 1,
      max: Number(f.elements['max_' + i]?.value || 10),
      tiebreak: Number(f.elements['tiebreak_' + i]?.value || 0),
    }));
  const sumText = (list) => {
    const s = weightSum(list);
    return s === 100 ? toHtml(html`<span class="st st-ok">${icon('check')}Weights add up to 100%</span>`) : toHtml(html`<span class="st st-warn">${icon('alert')}Weights add up to ${s}%. They should add up to 100.</span>`);
  };
  const drawRows = (f) => {
    $('#crit-rows', f).innerHTML = toHtml(rows.map((c, i) => critRow(c, i, rows.length)));
    $('#wsum', f).innerHTML = sumText(rows);
  };
  return openDialog({
    wide: true,
    title: `Edit ${form.name}`,
    body: html`
      ${used ? html`<div class="notice notice-warn" style="margin-bottom:14px">${icon('alert')}<span>${used} scores already use this form. Totals are recalculated with the new weights. Removing a criterion drops its scores from the totals.</span></div>` : ''}
      <div class="field"><label class="label" for="fm-name">Form name</label><input class="input" id="fm-name" name="name" value="${form.name}" required maxlength="80"></div>
      <div class="crit-edit crit-edit-head" aria-hidden="true"><span>Criterion</span><span>Weight %</span><span>What judges look for</span><span>Out of</span><span>Tie-break</span><span></span></div>
      <div id="crit-rows">${rows.map((c, i) => critRow(c, i, rows.length))}</div>
      <div class="row-between mt-3"><button type="button" class="btn btn-secondary btn-sm" data-add-crit>${icon('plus')}Add criterion</button><span id="wsum" aria-live="polite">${raw(sumText(rows))}</span></div>
      <label class="check mt-3"><input type="checkbox" name="speaker" ${form.speaker ? 'checked' : ''}>Judges can nominate a Best Speaker on this form</label>
      <p class="help">Tie-breaks: when two teams have the same total, the one with the higher average on the 1st tie-break criterion ranks higher, then the 2nd.</p>`,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Save rubric', value: 'save', kind: 'btn-primary' }],
    onOpen: (d, f) => {
      f.addEventListener('click', (e) => {
        const add = e.target.closest('[data-add-crit]');
        const del = e.target.closest('[data-del-crit]');
        const mv = e.target.closest('[data-move]');
        if (!add && !del && !mv) return;
        rows = read(f);
        if (add) rows.push({ key: '', name: '', weight: 0, hint: '', min: 1, max: 10, tiebreak: 0 });
        if (del) rows.splice(Number(del.dataset.delCrit), 1);
        if (mv) {
          const [i, dir] = mv.dataset.move.split(':').map(Number);
          const j = i + dir;
          if (j >= 0 && j < rows.length) [rows[i], rows[j]] = [rows[j], rows[i]];
        }
        drawRows(f);
        if (add) f.elements['name_' + (rows.length - 1)]?.focus();
      });
      f.addEventListener('input', (e) => {
        if (e.target.matches('[data-weight]')) $('#wsum', f).innerHTML = sumText(read(f));
      });
    },
    onAction: (v, d, f) => {
      const criteria = read(f);
      return ctx.call('/admin/forms', { id: form.id, name: d.name, speaker: !!d.speaker, criteria }, { ok: 'Rubric saved' });
    },
  });
}

// ---------- Admins ----------

function addAdmin(ctx) {
  return openDialog({
    title: 'Add an admin',
    body: html`<div class="field"><label class="label" for="ad-name">Name</label><input class="input" id="ad-name" name="name" required autocomplete="off"></div>
      <div class="field"><label class="label" for="ad-email">Email</label><input class="input" id="ad-email" name="email" type="email" required autocomplete="off"></div>
      <div class="field"><label class="label" for="ad-pass">Temporary password</label><input class="input" id="ad-pass" name="password" type="text" minlength="10" required autocomplete="new-password">
        <p class="help">At least 10 characters. Share it with them privately; they can change it under Setup.</p></div>`,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Add admin', value: 'save', kind: 'btn-primary' }],
    onAction: (v, d) => ctx.call('/admin/admins', d, { ok: 'Admin added' }),
  });
}

function changePassword(ctx) {
  return openDialog({
    title: 'Change your password',
    body: html`<div class="field"><label class="label" for="pw-cur">Current password</label>${passwordField({ id: "pw-cur", name: "current", attrs: "required" })}</div>
      <div class="field"><label class="label" for="pw-new">New password</label>${passwordField({ id: "pw-new", name: "next", autocomplete: "new-password", attrs: "minlength=10 required" })}<p class="help">At least 10 characters.</p></div>`,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Change password', value: 'save', kind: 'btn-primary' }],
    onAction: (v, d) => ctx.call('/admin/password', d, { ok: 'Password changed' }),
  });
}

// ---------- Archive / reset ----------

function archiveDialog(ctx) {
  const year = (Number((ctx.st.event.date || '').slice(0, 4)) || new Date().getFullYear()) + 1;
  return openDialog({
    title: 'Archive and start a new event',
    body: html`<p>${ctx.st.event.name} becomes read-only. Its scores, results and exports stay available here. Judges' links stop working.</p>
      <div class="field mt-4"><label class="label" for="ar-name">New event name</label><input class="input" id="ar-name" name="name" value="${ctx.st.event.name.replace(/\d{4}/, String(year)) || 'Appertain Metro ' + year}" required></div>
      <div class="field"><label class="label" for="ar-date">Date</label><input class="input" id="ar-date" name="date" type="date"></div>
      <fieldset class="plain"><legend class="label">Copy to the new event</legend>
        <label class="check"><input type="checkbox" name="copyRooms" checked>Rooms</label>
        <label class="check"><input type="checkbox" name="copyForms" checked>Rounds and rubrics</label>
        <label class="check"><input type="checkbox" name="copySettings" checked>Timing and rules</label>
      </fieldset>
      <p class="help">Teams, judges and scores are never copied.</p>`,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Archive and start', value: 'save', kind: 'btn-primary' }],
    onAction: async (v, d) => {
      await ctx.call('/admin/archive', { name: d.name, date: d.date, copyRooms: !!d.copyRooms, copyForms: !!d.copyForms, copySettings: !!d.copySettings }, { ok: 'New event started' });
      ctx.navigate('/admin/live');
    },
  });
}

function resetDialog(ctx) {
  const name = ctx.st.event.name;
  return openDialog({
    title: 'Clear this event?',
    body: html`<p>This permanently deletes every room, team, judge, schedule slot and score in <b>${name}</b>. Rounds, rubrics and admins stay. It can't be undone.</p>
      <div class="field mt-4"><label class="label" for="rs-confirm">Type the event name to confirm</label><input class="input" id="rs-confirm" name="confirm" autocomplete="off" required placeholder="${name}"></div>`,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Clear event data', value: 'save', kind: 'btn-danger' }],
    onAction: (v, d) => {
      if (d.confirm !== name) throw new Error('The name doesn’t match.');
      return ctx.call('/admin/reset', { confirm: d.confirm }, { ok: 'Event cleared' });
    },
  });
}

// ---------------------------------------------------------------------

export function bind(main, getCtx, signal) {
  on(main, 'click', '[data-s]', async (e, b) => {
    const ctx = getCtx();
    switch (b.dataset.s) {
      case 'event':
        return eventDialog(ctx);
      case 'add-round':
        return roundDialog(ctx, null);
      case 'add-room':
        return roomDialog(ctx, null);
      case 'rules':
        return rulesDialog(ctx);
      case 'add-admin':
        return addAdmin(ctx);
      case 'password':
        return changePassword(ctx);
      case 'archive':
        return archiveDialog(ctx);
      case 'reset':
        return resetDialog(ctx);
    }
  }, signal);
  on(main, 'click', '[data-edit-round]', (e, b) => {
    const ctx = getCtx();
    roundDialog(ctx, ctx.ix.round.get(Number(b.dataset.editRound)));
  }, signal);
  on(main, 'click', '[data-edit-room]', (e, b) => {
    const ctx = getCtx();
    roomDialog(ctx, ctx.ix.room.get(Number(b.dataset.editRoom)));
  }, signal);
  on(main, 'click', '[data-edit-form]', (e, b) => {
    const ctx = getCtx();
    editForm(ctx, ctx.ix.form.get(Number(b.dataset.editForm)));
  }, signal);
  on(main, 'click', '[data-round-status]', async (e, b) => {
    const ctx = getCtx();
    const [id, status] = b.dataset.roundStatus.split(':');
    const r = ctx.ix.round.get(Number(id));
    if (r.status === status) return;
    await ctx.mutate('/admin/rounds', { id: r.id, status }, { ok: `${r.name}: ${STATUS_LABEL[status].toLowerCase()}` });
  }, signal);
  on(main, 'click', '[data-del-admin]', async (e, b) => {
    const ctx = getCtx();
    const a = ctx.st.admins.find((x) => x.id === Number(b.dataset.delAdmin));
    if (await confirmDialog(`${a.name} will no longer be able to sign in.`, { title: 'Remove admin?', ok: 'Remove', danger: true })) {
      await ctx.mutate(`/admin/admins/${a.id}`, {}, { method: 'DELETE', ok: 'Admin removed' });
    }
  }, signal);
  on(main, 'click', '[data-view-event]', (e, b) => getCtx().switchEvent(Number(b.dataset.viewEvent)), signal);
  on(main, 'click', '[data-sample]', async (e, b) => {
    const ctx = getCtx();
    const withScores = b.dataset.sample === '1';
    b.disabled = true;
    const r = await ctx.mutate('/admin/sample', { withScores }, { ok: withScores ? 'Sample event with scores loaded' : 'Sample event loaded' });
    if (r) ctx.navigate('/admin/live');
  }, signal);
}
