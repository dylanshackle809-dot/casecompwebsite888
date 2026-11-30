// Score details for admins: values, comments, history, and edit / unlock / lock / delete.
import { html, icon, openDialog, confirmDialog, fmtTime, fmtDateTime, toast } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { scoreTotal } from '../lib/scoring.js';
import { isEntry, EXEC } from './model.js';

const STATUS = {
  none: html`<span class="st st-muted">Not started</span>`,
  draft: html`<span class="st st-warn">${icon('edit')}In progress</span>`,
  submitted: html`<span class="st st-ok">${icon('lock')}Submitted and locked</span>`,
  recused: html`<span class="st st-muted">${icon('shield')}Recused (conflict)</span>`,
};

export function describeChange(e, ix) {
  const crit = (key) => {
    for (const f of ix.form.values()) {
      const c = f.criteria.find((x) => x.key === key);
      if (c) return c.name;
    }
    return key;
  };
  if (e.action === 'score.edit' && e.old && e.new) {
    const parts = [];
    const keys = new Set([...Object.keys(e.old.vals || {}), ...Object.keys(e.new.vals || {})]);
    for (const k of keys) if (e.old.vals?.[k] !== e.new.vals?.[k]) parts.push(`${crit(k)} ${e.old.vals?.[k] ?? '—'} → ${e.new.vals?.[k] ?? '—'}`);
    if ((e.old.comment || '') !== (e.new.comment || '')) parts.push('comment changed');
    if ((e.old.note || '') !== (e.new.note || '')) parts.push('private note changed');
    if ((e.old.speaker || '') !== (e.new.speaker || '')) parts.push(`speaker: ${e.old.speaker || 'none'} → ${e.new.speaker || 'none'}`);
    return parts.join('; ') || 'No changes';
  }
  if (e.action === 'score.submit') return `Total ${Number(e.new?.total ?? 0).toFixed(1)}${e.new?.speaker ? ` · nominated ${e.new.speaker}` : ''}`;
  if (e.action === 'score.unlock') return 'Submitted → in progress';
  if (e.action === 'score.lock') return 'In progress → submitted';
  if (e.action === 'score.delete') return 'Score removed';
  if (e.action === 'score.create') return `Entered by an admin (${e.new?.status === 'submitted' ? 'locked' : 'draft'})`;
  if (e.old && e.new && typeof e.old === 'object') {
    const k = Object.keys(e.new);
    return k.map((x) => `${x}: ${JSON.stringify(e.old[x])} → ${JSON.stringify(e.new[x])}`).join('; ');
  }
  return '';
}

export const ACTION_LABEL = {
  'score.submit': 'Submitted',
  'score.edit': 'Edited',
  'score.unlock': 'Unlocked',
  'score.lock': 'Locked',
  'score.delete': 'Deleted',
  'score.create': 'Entered',
  'round.status': 'Round status',
  'round.weight': 'Round weight',
  'round.delete': 'Round deleted',
  'results.publish': 'Published',
  'results.unpublish': 'Unpublished',
  'results.decision': 'Results decision',
  'finalists.set': 'Finalists',
  'judge.code': 'New code',
  'judge.delete': 'Judge removed',
  'conflict.add': 'Conflict added',
  'conflict.remove': 'Conflict removed',
  'form.update': 'Rubric changed',
  'settings.update': 'Settings',
  'schedule.shift': 'Times shifted',
  'team.delete': 'Team removed',
  'import.teams': 'Teams imported',
  'import.schedule': 'Schedule imported',
  'import.judges': 'Judges imported',
  'event.sample': 'Sample loaded',
  'event.reset': 'Event cleared',
  'event.archive': 'Archived',
  'admin.add': 'Admin added',
  'admin.remove': 'Admin removed',
};

/** Opens the detail drawer for one judge's score of one team in one round. */
export async function openScore(ctx, { roundId, teamId, judgeId }) {
  const { st, ix } = ctx;
  const round = ix.round.get(roundId);
  const team = ix.team.get(teamId);
  const judge = ix.judge.get(judgeId);
  if (round && team && isEntry(round)) return markEntry(ctx, { roundId, teamId });
  if (!round || !team || !judge) return;
  const form = ix.formOf(roundId);
  const crit = form?.criteria || [];
  const sc = ix.score.get(`${roundId}:${teamId}:${judgeId}`) || null;
  const slot = ix.slotOf(roundId, teamId);
  const room = slot?.roomId != null ? ix.room.get(slot.roomId) : null;
  const recused = ix.cset.has(judgeId + ':' + teamId);
  const status = recused ? 'recused' : sc?.status || 'none';
  let history = [];
  if (sc) {
    try {
      history = (await api(`/admin/audit?score=${sc.id}&event=${st.event.id}`)).entries;
    } catch {}
  }
  const t = sc ? scoreTotal(crit, sc.vals) : null;
  const ro = ctx.readOnly;

  const actions = [];
  if (!ro && !recused) {
    if (!sc) actions.push({ label: 'Enter score', value: 'enter', kind: 'btn-primary', icon: 'edit' });
    if (sc?.status === 'submitted') actions.push({ label: 'Unlock', value: 'unlock', kind: 'btn-primary', icon: 'unlock' });
    if (sc?.status === 'draft' && t?.complete) actions.push({ label: 'Lock', value: 'lock', kind: 'btn-secondary', icon: 'lock' });
    if (sc) actions.push({ label: 'Edit', value: 'edit', kind: sc.status === 'draft' ? 'btn-primary' : 'btn-secondary', icon: 'edit' });
    if (sc) actions.push({ spacer: true }, { label: 'Delete', value: 'delete', kind: 'btn-danger-ghost', icon: 'trash' });
  }

  const r = await openDialog({
    drawer: true,
    title: `${team.name} · ${judge.name}`,
    subtitle: [round.name, room?.name, slot?.start && fmtTime(slot.start)].filter(Boolean).join(' · '),
    body: html`
      <div class="row-between">${STATUS[status]}${t ? html`<span class="big-total" style="font-size:2rem;margin:0">${t.total.toFixed(1)}<span>/100</span></span>` : ''}</div>
      ${sc
        ? html`
          <div class="table-wrap mt-3"><table class="table table-compact">
            <thead><tr><th scope="col">Criterion</th><th scope="col" class="num">Weight</th><th scope="col" class="num">Score</th></tr></thead>
            <tbody>${crit.map((c) => html`<tr><td>${c.name}</td><td class="num">${c.weight}%</td><td class="num strong">${sc.vals[c.key] ?? html`<span class="muted">—</span>`}${sc.vals[c.key] != null ? html`<span class="muted">/${c.max}</span>` : ''}</td></tr>`)}</tbody>
          </table></div>
          <h3 class="mt-4">Feedback for the team</h3>
          ${sc.comment ? html`<p class="quote mt-1">${sc.comment}</p>` : html`<p class="muted mt-1">None</p>`}
          <h3 class="mt-4">Private note <span class="opt">Admins only</span></h3>
          ${sc.note ? html`<p class="quote quote-private mt-1">${sc.note}</p>` : html`<p class="muted mt-1">None</p>`}
          ${form?.speaker ? html`<h3 class="mt-4">Best Speaker nomination</h3><p class="mt-1">${sc.speaker || html`<span class="muted">None</span>`}</p>` : ''}
          <dl class="kv mt-4 small">
            <dt>Started</dt><dd>${fmtDateTime(sc.createdAt)}</dd>
            <dt>Last change</dt><dd>${fmtDateTime(sc.updatedAt)}</dd>
            ${sc.submittedAt ? html`<dt>Submitted</dt><dd>${fmtDateTime(sc.submittedAt)}</dd>` : ''}
          </dl>
          <h3 class="mt-4">History</h3>
          ${history.length
            ? html`<ul class="history mt-1">${history.map((e) => html`<li><b>${ACTION_LABEL[e.action] || e.action}</b> · ${fmtDateTime(e.at)} · ${e.actor}<br><span class="muted">${describeChange(e, ix)}</span>${e.detail.includes(' · ') && e.detail.split(' · ').length > 3 ? html`<br><span class="muted">Reason: ${e.detail.split(' · ').slice(3).join(' · ')}</span>` : ''}</li>`)}</ul>`
            : html`<p class="muted mt-1">No changes logged yet.</p>`}`
        : html`<p class="mt-3 muted">${recused ? `${judge.name} has a conflict with ${team.name}, so they don't score this team.` : `${judge.name} hasn't started this score.`}</p>
          ${!recused && judge.lastSeen ? html`<p class="small muted mt-2">Judge last online ${fmtDateTime(judge.lastSeen)}.</p>` : ''}`}`,
    actions,
  });
  if (!r) return;
  if (r.value === 'enter' || r.value === 'edit') return editScore(ctx, { roundId, teamId, judgeId, score: sc });
  if (r.value === 'unlock') {
    const ok = await confirmDialog(`${judge.name} will be able to change this score again, and will need to submit it again.`, { title: 'Unlock this score?', ok: 'Unlock' });
    if (ok) await ctx.mutate(`/admin/scores/${sc.id}`, { action: 'unlock' }, { ok: 'Score unlocked' });
  }
  if (r.value === 'lock') await ctx.mutate(`/admin/scores/${sc.id}`, { action: 'lock' }, { ok: 'Score locked' });
  if (r.value === 'delete') {
    const ok = await confirmDialog(`This removes ${judge.name}'s score for ${team.name} in ${round.name}. The change log keeps a copy.`, {
      title: 'Delete this score?',
      ok: 'Delete score',
      danger: true,
    });
    if (ok) await ctx.mutate(`/admin/scores/${sc.id}`, { action: 'delete' }, { ok: 'Score deleted' });
  }
}

/** The exec team marks a team's Deliverable or Spotlight entry. One score per team; it can be changed any time. */
export async function markEntry(ctx, { roundId, teamId }) {
  const { ix } = ctx;
  const round = ix.round.get(roundId);
  const team = ix.team.get(teamId);
  const form = ix.formOf(roundId);
  const crit = form?.criteria || [];
  const sc = ix.score.get(`${roundId}:${teamId}:${EXEC}`) || null;
  const slot = ix.slotOf(roundId, teamId);
  const v = sc?.vals || {};
  const range = (c) => Array.from({ length: (c.max ?? 10) - (c.min ?? 1) + 1 }, (_, i) => (c.min ?? 1) + i);
  await openDialog({
    title: `${team.name} · ${round.name}`,
    subtitle: sc ? `Marked by ${sc.scoredBy || 'the exec team'} · ${fmtDateTime(sc.updatedAt)}` : 'Not marked yet',
    body: html`
      ${slot?.link
        ? html`<a class="btn btn-secondary btn-block" href="${slot.link}" target="_blank" rel="noopener noreferrer" style="margin-bottom:14px">${icon('external')}Open the ${round.kind === 'spotlight' ? 'video' : 'submission'}</a>`
        : html`<div class="notice" style="margin-bottom:14px">${icon('info')}<span>No link yet. Add it on Teams → Deliverables.</span></div>`}
      <div class="grid-2">
        ${crit.map(
          (c) => html`<div class="field">
            <label class="label" for="m-${c.key}">${c.name} <span class="opt">${c.weight}%</span></label>
            <select class="input" id="m-${c.key}" name="c:${c.key}">
              <option value="">—</option>
              ${range(c).map((n) => html`<option value="${n}" ${v[c.key] === n ? 'selected' : ''}>${n}</option>`)}
            </select>
            ${c.hint ? html`<p class="help">${c.hint}</p>` : ''}
          </div>`
        )}
      </div>
      <div class="field"><label class="label" for="m-comment">Feedback for the team <span class="opt">Optional</span></label><textarea class="input" id="m-comment" name="comment" rows="3">${sc?.comment || ''}</textarea></div>
      <div class="field"><label class="label" for="m-note">Private note <span class="opt">Admins only</span></label><textarea class="input" id="m-note" name="note" rows="2">${sc?.note || ''}</textarea></div>`,
    actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Save mark', value: 'save', kind: 'btn-primary' }],
    onAction: async (value, data) => {
      const vals = {};
      for (const c of crit) if (data['c:' + c.key]) vals[c.key] = Number(data['c:' + c.key]);
      const done = Object.keys(vals).length === crit.length;
      await ctx.call('/admin/entry-score', { roundId, teamId, vals, comment: data.comment, note: data.note }, { method: 'PUT', ok: done ? `${team.name} marked` : 'Saved as unfinished' });
    },
  });
}

/** Admin form to enter a score for a judge (e.g. from a paper sheet) or correct one. Every change is logged. */
export async function editScore(ctx, { roundId, teamId, judgeId, score }) {
  const { ix } = ctx;
  const round = ix.round.get(roundId);
  const team = ix.team.get(teamId);
  const judge = ix.judge.get(judgeId);
  const form = ix.formOf(roundId);
  const crit = form?.criteria || [];
  const v = score?.vals || {};
  const opts = (c) => {
    const out = [];
    for (let n = c.min ?? 1; n <= (c.max ?? 10); n++) out.push(n);
    return out;
  };
  const actions = score
    ? [{ label: 'Cancel', value: 'cancel' }, { label: 'Save changes', value: 'save', kind: 'btn-primary' }]
    : [
        { label: 'Cancel', value: 'cancel' },
        { label: 'Save as draft', value: 'draft' },
        { label: 'Save and lock', value: 'lock', kind: 'btn-primary', icon: 'lock' },
      ];
  await openDialog({
    title: score ? 'Edit score' : 'Enter score',
    subtitle: `${team.name} · ${judge.name} · ${round.name}`,
    body: html`
      ${score?.status === 'submitted' ? html`<div class="notice notice-accent" style="margin-bottom:14px">${icon('lock')}<span>This score stays locked. Your change is logged with your name.</span></div>` : ''}
      <div class="grid-2">
        ${crit.map(
          (c) => html`<div class="field">
            <label class="label" for="e-${c.key}">${c.name} <span class="opt">${c.weight}%</span></label>
            <select class="input" id="e-${c.key}" name="c:${c.key}">
              <option value="">—</option>
              ${opts(c).map((n) => html`<option value="${n}" ${v[c.key] === n ? 'selected' : ''}>${n}</option>`)}
            </select>
          </div>`
        )}
      </div>
      <div class="field"><label class="label" for="e-comment">Feedback for the team</label><textarea class="input" id="e-comment" name="comment" rows="3">${score?.comment || ''}</textarea></div>
      <div class="field"><label class="label" for="e-note">Private note <span class="opt">Admins only</span></label><textarea class="input" id="e-note" name="note" rows="2">${score?.note || ''}</textarea></div>
      ${form?.speaker
        ? html`<div class="field"><label class="label" for="e-speaker">Best Speaker nomination</label>
            <select class="input" id="e-speaker" name="speaker"><option value="">None</option>${team.members.map((m) => html`<option ${score?.speaker === m ? 'selected' : ''}>${m}</option>`)}</select></div>`
        : ''}
      <div class="field"><label class="label" for="e-reason">Reason <span class="opt">Optional, saved in the change log</span></label>
        <input class="input" id="e-reason" name="reason" maxlength="200" placeholder="${score ? 'e.g. Judge asked to fix a typo' : 'e.g. From paper sheet, phone died'}"></div>`,
    actions,
    onAction: async (value, data) => {
      const vals = {};
      for (const c of crit) if (data['c:' + c.key]) vals[c.key] = Number(data['c:' + c.key]);
      const body = { vals, comment: data.comment, note: data.note, speaker: data.speaker || '', reason: data.reason };
      if (score) await ctx.call(`/admin/scores/${score.id}`, { action: 'edit', ...body }, { ok: 'Score updated' });
      else await ctx.call('/admin/scores', { roundId, teamId, judgeId, submit: value === 'lock', ...body }, { ok: value === 'lock' ? 'Score saved and locked' : 'Draft saved' });
    },
  });
}
