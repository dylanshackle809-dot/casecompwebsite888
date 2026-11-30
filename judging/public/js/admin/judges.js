// Judges: details, room/panel assignments per round, conflicts of interest, and access links.
import { html, icon, on, openDialog, confirmDialog, copyText, toast, fmtDate, fmtDateTime, formatCode, firstName, plural, $$, $ } from '../lib/ui.js';
import { judgesCsv } from './export.js';
import { setupChecks, judgeLink, assignmentText, KIND_LABEL } from './model.js';
import { openImport } from './importer.js';

let search = '';

export function view(ctx) {
  const { st, ix, readOnly: ro } = ctx;
  const invited = st.judges.filter((j) => j.invitedAt).length;
  const warnings = setupChecks(st, ix).warnings;
  const q = search.trim().toLowerCase();

  const head = html`<div class="page-head">
    <div><h1>Judges</h1><p class="sub">${plural(st.judges.length, 'judge')} · ${invited} sent their link</p></div>
    <div class="row">
      ${ro ? '' : html`<button type="button" class="btn btn-secondary" data-j="import">${icon('upload')}Import</button>`}
      ${st.judges.length
        ? html`<a class="btn btn-secondary" href="/admin/print/cards">${icon('print')}Print cards</a>
          <button type="button" class="btn btn-secondary" data-j="links">${icon('download')}Links CSV</button>`
        : ''}
      ${ro ? '' : html`<button type="button" class="btn btn-primary" data-j="add">${icon('plus')}Add judge</button>`}
    </div>
  </div>`;

  if (!st.judges.length) {
    return html`${head}<div class="card empty"><h3>No judges yet</h3>
      <p>Import a CSV with names, emails, organizations and rooms, or add judges one at a time.</p>
      ${ro ? '' : html`<button type="button" class="btn btn-primary" data-j="import">${icon('upload')}Import judges</button>`}</div>`;
  }

  return html`${head}
    ${warnings.length
      ? html`<div class="notice notice-warn" style="margin-bottom:14px">${icon('alert')}<div class="grow">
          <b>${plural(warnings.length, 'thing')} to check</b>
          <details class="disclose"><summary>Show ${icon('down', 'ic-sm')}</summary><ul class="explain">${warnings.map((w) => html`<li>${w.text}</li>`)}</ul></details>
        </div></div>`
      : ''}
    <div class="row-between" style="margin-bottom:12px">
      <div class="search" style="width:min(320px,100%)">${icon('search')}<input class="input" id="judge-search" type="search" placeholder="Search judges" aria-label="Search judges" value="${search}"></div>
      <span class="small muted">Changes to rooms and conflicts save straight away.</span>
    </div>
    <div class="table-wrap"><table class="table">
      <thead><tr>
        <th scope="col">Judge</th>
        ${ix.judgeRounds.map((r) => html`<th scope="col">${r.name}</th>`)}
        <th scope="col">Conflicts</th>
        <th scope="col">Access</th>
        <th scope="col"><span class="sr-only">Actions</span></th>
      </tr></thead>
      <tbody>${st.judges.map((j) => {
        const hay = [j.name, j.org, j.email].join(' ').toLowerCase();
        const conf = st.conflicts.filter((c) => c.judgeId === j.id);
        return html`<tr data-q="${hay}" ${q && !hay.includes(q) ? 'hidden' : ''}>
          <td><span class="t-name">${j.name}</span>${j.role === 'head' ? html` <span class="tag tag-accent">Head</span>` : ''}
            <span class="t-sub" style="display:block">${j.org || j.email || ''}</span></td>
          ${ix.judgeRounds.map((r) => {
            const a = ix.asg(j.id, r.id);
            const label = `${j.name}, ${r.name}`;
            if (r.kind === 'prelim') {
              return html`<td><select class="input input-sm" data-asg="${j.id}:${r.id}" aria-label="${label} room" ${ro ? 'disabled' : ''} style="min-width:104px">
                <option value="">—</option>${ix.rooms.map((room) => html`<option value="${room.id}" ${a?.roomId === room.id ? 'selected' : ''}>${room.name}</option>`)}</select></td>`;
            }
            return html`<td><label class="check" style="min-height:32px;font-size:0.875rem"><input type="checkbox" data-panel="${j.id}:${r.id}" ${a ? 'checked' : ''} ${ro ? 'disabled' : ''} aria-label="${label} panel">Panel</label></td>`;
          })}
          <td class="small">${conf.length
            ? html`${conf.map((c) => html`<span class="tag tag-bad" title="${c.note}">${ix.team.get(c.teamId)?.name}</span> `)}`
            : html`<span class="muted">None</span>`}
            ${ro ? '' : html`<button type="button" class="link-btn small" data-conf="${j.id}" aria-label="Edit conflicts for ${j.name}">Edit</button>`}</td>
          <td class="nowrap">
            <span class="mono small">${formatCode(j.code)}</span>
            <button type="button" class="icon-btn" data-copy="${j.id}" aria-label="Copy ${j.name}'s judging link" title="Copy link">${icon('copy')}</button>
            ${j.email ? html`<button type="button" class="icon-btn" data-mail="${j.id}" aria-label="Email ${j.name} their link" title="Email link">${icon('mail')}</button>` : ''}
            <span class="xs ${j.invitedAt ? 'st-ok' : 'muted'}" style="display:block">${j.invitedAt ? `Sent ${fmtDateTime(j.invitedAt)}` : 'Not sent'}${j.lastSeen ? ` · seen ${fmtDateTime(j.lastSeen)}` : ''}</span>
          </td>
          <td class="actions">${ro ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-edit="${j.id}" aria-label="Edit ${j.name}">Edit</button>`}</td>
        </tr>`;
      })}</tbody>
    </table></div>
    <p class="help mt-2">Each judge only sees the room you pick for each round, and never scores a team they have a conflict with. "Panel" judges score every team in that round.</p>`;
}

function inviteText(ctx, j) {
  const { st, ix } = ctx;
  const ev = st.event;
  const lines = assignmentText(st, ix, j.id).map((a) => `- ${a.round}: ${a.where}`);
  return {
    subject: `Your judging link for ${ev.name}`,
    body: [
      `Hi ${firstName(j.name)},`,
      '',
      `Thank you for judging at ${ev.name}${ev.date ? ` on ${fmtDate(ev.date)}` : ''}${ev.venue ? ` at ${ev.venue}` : ''}.`,
      '',
      `Your judging link: ${judgeLink(j.code)}`,
      `Access code: ${formatCode(j.code)}`,
      '',
      ...(lines.length ? ['Where you are judging:', ...lines, ''] : []),
      'On the day, open the link on your phone. There is no account or password. If the wifi is patchy, keep going: your scores are saved on your phone and send when you reconnect.',
      '',
      'Please keep this link to yourself. It signs you in.',
      '',
      `Thank you,`,
      ctx.me.name,
    ].join('\n'),
  };
}

function judgeDialog(ctx, j) {
  return openDialog({
    title: j ? `Edit ${j.name}` : 'Add a judge',
    body: html`<div class="field"><label class="label" for="j-name">Name</label><input class="input" id="j-name" name="name" value="${j?.name || ''}" required maxlength="80"></div>
      <div class="grid-2">
        <div class="field"><label class="label" for="j-email">Email</label><input class="input" id="j-email" name="email" type="email" value="${j?.email || ''}" maxlength="120"></div>
        <div class="field"><label class="label" for="j-org">Organization</label><input class="input" id="j-org" name="org" value="${j?.org || ''}" maxlength="120"></div>
      </div>
      <div class="field"><label class="check"><input type="checkbox" name="head" ${j?.role === 'head' ? 'checked' : ''}>Head judge</label>
        <p class="help">Head judges can see their room's scores once every judge in the room has submitted.</p></div>
      ${j
        ? html`<hr class="divider"><div class="row-between"><div><b class="small">Access code</b> <span class="mono">${formatCode(j.code)}</span>
            <p class="help">A new code signs the judge out everywhere. Send them the new link.</p></div></div>`
        : ''}`,
    actions: [
      ...(j
        ? [
            { label: 'Delete', value: 'delete', kind: 'btn-danger-ghost', novalidate: true },
            { label: 'New code', value: 'code', kind: 'btn-ghost', novalidate: true },
            { spacer: true },
          ]
        : []),
      { label: 'Cancel', value: 'cancel' },
      { label: j ? 'Save' : 'Add judge', value: 'save', kind: 'btn-primary' },
    ],
    onAction: async (v, d) => {
      if (v === 'delete') {
        if (!(await confirmDialog(`${j.name} will be removed with their assignments, conflicts and any draft scores.`, { title: `Delete ${j.name}?`, ok: 'Delete judge', danger: true }))) return false;
        return ctx.call(`/admin/judges/${j.id}`, {}, { method: 'DELETE', ok: 'Judge deleted' });
      }
      if (v === 'code') {
        if (!(await confirmDialog(`${j.name}'s current link and code will stop working.`, { title: 'Make a new access code?', ok: 'New code' }))) return false;
        return ctx.call(`/admin/judges/${j.id}/code`, {}, { ok: 'New code made. Send them the new link.' });
      }
      return ctx.call('/admin/judges', { id: j?.id, name: d.name, email: d.email, org: d.org, role: d.head ? 'head' : 'judge' }, { ok: 'Saved' });
    },
  });
}

function conflictDialog(ctx, j) {
  const { st } = ctx;
  const current = new Map(st.conflicts.filter((c) => c.judgeId === j.id).map((c) => [c.teamId, c.note]));
  return openDialog({
    title: `Conflicts for ${j.name}`,
    subtitle: 'A judge is never asked to score a team they have a conflict with.',
    body: html`<div class="search" style="margin-bottom:10px">${icon('search')}<input class="input" type="search" placeholder="Filter teams" aria-label="Filter teams" data-filter></div>
      <fieldset class="plain"><legend class="sr-only">Teams</legend>
      <div style="columns:2 200px;column-gap:16px">${st.teams.map(
        (t) => html`<label class="check" data-team-name="${t.name.toLowerCase()} ${t.school.toLowerCase()}"><input type="checkbox" name="t${t.id}" ${current.has(t.id) ? 'checked' : ''}>${t.name}<span class="xs muted">${t.school}</span></label>`
      )}</div></fieldset>
      <div class="field mt-3"><label class="label" for="cf-note">Reason <span class="opt">Optional</span></label><input class="input" id="cf-note" name="note" placeholder="e.g. Teaches at the school" maxlength="120"></div>`,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Save conflicts', value: 'save', kind: 'btn-primary' }],
    onOpen: (d, f) => {
      $('[data-filter]', f).addEventListener('input', (e) => {
        const q = e.target.value.trim().toLowerCase();
        for (const l of $$('[data-team-name]', f)) l.hidden = q && !l.dataset.teamName.includes(q);
      });
    },
    onAction: async (v, d) => {
      const warnings = [];
      for (const t of st.teams) {
        const on = !!d['t' + t.id];
        if (on === current.has(t.id)) continue;
        const r = await ctx.call('/admin/conflicts', { judgeId: j.id, teamId: t.id, on, note: d.note });
        if (r.warning) warnings.push(r.warning);
      }
      toast(warnings.length ? warnings.join(' ') : 'Conflicts saved', warnings.length ? 'bad' : '');
    },
  });
}

export function bind(main, getCtx, signal) {
  on(main, 'click', '[data-j]', (e, b) => {
    const ctx = getCtx();
    if (b.dataset.j === 'import') return openImport(ctx, 'judges');
    if (b.dataset.j === 'add') return judgeDialog(ctx, null);
    if (b.dataset.j === 'links') return judgesCsv(ctx);
  }, signal);
  on(main, 'click', '[data-edit]', (e, b) => {
    const ctx = getCtx();
    judgeDialog(ctx, ctx.ix.judge.get(Number(b.dataset.edit)));
  }, signal);
  on(main, 'click', '[data-conf]', (e, b) => {
    const ctx = getCtx();
    conflictDialog(ctx, ctx.ix.judge.get(Number(b.dataset.conf)));
  }, signal);
  on(main, 'change', '[data-asg]', (e, sel) => {
    const ctx = getCtx();
    const [judgeId, roundId] = sel.dataset.asg.split(':').map(Number);
    ctx.mutate('/admin/assignments', { judgeId, roundId, assign: !!sel.value, roomId: sel.value ? Number(sel.value) : null });
  }, signal);
  on(main, 'change', '[data-panel]', (e, box) => {
    const ctx = getCtx();
    const [judgeId, roundId] = box.dataset.panel.split(':').map(Number);
    ctx.mutate('/admin/assignments', { judgeId, roundId, assign: box.checked, roomId: null });
  }, signal);
  on(main, 'click', '[data-copy]', async (e, b) => {
    const ctx = getCtx();
    const j = ctx.ix.judge.get(Number(b.dataset.copy));
    const ok = await copyText(judgeLink(j.code));
    toast(ok ? `Copied ${firstName(j.name)}'s link` : "Couldn't copy. Select the code instead.", ok ? '' : 'bad');
  }, signal);
  on(main, 'click', '[data-mail]', async (e, b) => {
    const ctx = getCtx();
    const j = ctx.ix.judge.get(Number(b.dataset.mail));
    const t = inviteText(ctx, j);
    window.location.href = `mailto:${encodeURIComponent(j.email)}?subject=${encodeURIComponent(t.subject)}&body=${encodeURIComponent(t.body)}`;
    if (!j.invitedAt && !ctx.readOnly) ctx.mutate(`/admin/judges/${j.id}/invited`, {});
  }, signal);
  on(main, 'input', '#judge-search', (e, input) => {
    search = input.value;
    const q = search.trim().toLowerCase();
    for (const tr of $$('tr[data-q]', main)) tr.hidden = !!q && !tr.dataset.q.includes(q);
  }, signal);
}
