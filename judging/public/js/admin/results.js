// Results: preliminary ranking (raw and normalized), finalists, finals, Deliverable/Spotlight, Best Speaker, publishing.
import { html, icon, on, openDialog, confirmDialog, fmtTime, fmtDateTime, plural, toast } from '../lib/ui.js';
import { computeResults, fromMinutes, toMinutes } from '../lib/scoring.js';
import { roundCells, progress, sortedSlots } from './model.js';

let picked = null; // finalists ticked in the table before confirming (null = suggestion / confirmed list)
let pickedFor = null;

const fmt = (n) => (n == null || !Number.isFinite(n) ? '—' : n.toFixed(2));
const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

export function results(st) {
  return computeResults({ teams: st.teams, rounds: st.rounds, forms: st.forms, scores: st.scores, settings: st.event.settings, decisions: st.event.decisions });
}

function roundProgress(ctx, rounds) {
  return rounds.map((r) => ({ r, p: progress(roundCells(ctx.st, ctx.ix, r, ctx.nm)) }));
}

function progressLine(ctx, rounds) {
  const list = roundProgress(ctx, rounds);
  return html`<div class="row" style="gap:8px 18px;margin-bottom:14px">${list.map(({ r, p }) =>
    p.expected && p.submitted === p.expected
      ? html`<span class="st st-ok">${icon('check')}${r.name}: all ${p.expected} in</span>`
      : html`<span class="st st-warn">${icon('clock')}${r.name}: ${p.submitted} of ${p.expected} in</span>`
  )}<span class="xs muted">Only submitted scores count.</span></div>`;
}

/** How far down the ranking a tie still changes an outcome: the finalist cut-off, the podium, or the winner. */
const LIMIT = { prelim: (st) => st.event.settings.finalists, finals: () => 3, deliverable: () => 1, spotlight: () => 1 };

function tieMatters(kind, r, rows, st) {
  if (!r?.tie) return false;
  const first = Math.min(...r.tie.ids.map((id) => rows.find((x) => x.teamId === id)?.rank ?? 99));
  return first <= LIMIT[kind](st);
}

function tieCell(kind, r, rows, ro, st) {
  if (!r.tie) return '';
  const ids = r.tie.ids;
  const i = ids.indexOf(r.teamId);
  const urgent = !r.tie.resolved && tieMatters(kind, r, rows, st);
  return html`<div class="row" style="gap:2px;flex-wrap:nowrap">
    <span class="tag ${urgent ? 'tag-bad' : ''}">${r.tie.resolved ? 'Tie, decided' : urgent ? 'Tie: decide' : 'Tied'}</span>
    ${ro
      ? ''
      : html`<button type="button" class="icon-btn" data-tie="${kind}:${r.teamId}:-1" aria-label="Move ${r.name} up" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
        <button type="button" class="icon-btn" data-tie="${kind}:${r.teamId}:1" aria-label="Move ${r.name} down" ${i === ids.length - 1 ? 'disabled' : ''}>${icon('down')}</button>
        ${r.tie.resolved || i !== 0 ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-tie-keep="${kind}:${ids.join(',')}">Keep order</button>`}`}
  </div>`;
}

function explain(g) {
  const tb = g?.tiebreak || [];
  return html`<details class="disclose"><summary>How ranking works ${icon('down', 'ic-sm')}</summary>
    <ul class="explain" style="max-width:720px">
      <li>Each judge's score is a weighted total out of 100.</li>
      <li>A team's preliminary score is the average of its round averages. Rounds count equally unless you change their weight in Setup.</li>
      <li>Normalized adjusts each judge's totals against their own average and spread, so a harsh panel and a generous one count the same. Both rankings are always shown.</li>
      <li>Ties go to the higher average on ${tb.length ? tb.map((c) => c.name).join(', then ') : 'the tie-break criteria'}, then your call (use the arrows).</li>
      <li>Drafts never count. Scores from recused judges are never requested.</li>
    </ul></details>`;
}

// ---------- Preliminary ----------

function finalistsNow(ctx) {
  const finals = ctx.ix.roundsOf('finals')[0];
  if (!finals) return [];
  return sortedSlots(ctx.ix, finals.id).map((s) => s.teamId);
}

function prelimTab(ctx, res) {
  const { st, ix, readOnly: ro } = ctx;
  const g = res.prelim;
  if (!g) return html`<div class="card empty"><h3>No preliminary rounds</h3><p>Add them in Setup.</p></div>`;
  const N = st.event.settings.finalists;
  const ranked = g.rows.filter((r) => r.rank != null);
  const confirmed = finalistsNow(ctx);
  const suggestion = ranked.slice(0, N).map((r) => r.teamId);
  if (pickedFor !== st.event.id) {
    picked = null;
    pickedFor = st.event.id;
  }
  const chosen = picked || new Set(confirmed.length ? confirmed : suggestion);
  const tb = g.tiebreak;
  const norm = st.event.settings.normalize;
  const changed = confirmed.length && (confirmed.length !== chosen.size || confirmed.some((id) => !chosen.has(id)));

  return html`${progressLine(ctx, g.rounds)}
    <div class="row-between" style="margin-bottom:12px">
      <div class="row"><span class="small strong">Rank by</span>
        <div class="seg" role="group" aria-label="Rank by">
          <button type="button" data-norm="0" aria-pressed="${!norm}" ${ro ? 'disabled' : ''}>Raw average</button>
          <button type="button" data-norm="1" aria-pressed="${norm}" ${ro ? 'disabled' : ''}>Normalized</button>
        </div></div>
      ${explain(g)}
    </div>
    ${ranked.length
      ? html`<div class="table-wrap"><table class="table">
          <thead><tr>
            <th scope="col" class="num">#</th><th scope="col">Team</th>
            ${g.rounds.map((r) => html`<th scope="col" class="num">${r.name}</th>`)}
            <th scope="col" class="num">${norm ? 'Normalized' : 'Raw'}</th>
            <th scope="col" class="num">${norm ? 'Raw' : 'Normalized'}</th>
            ${tb.map((c) => html`<th scope="col" class="num" title="Tie-break: ${c.name}">${c.name}</th>`)}
            <th scope="col" class="num">Scores</th>
            <th scope="col">Tie</th>
            <th scope="col">Finalist</th>
          </tr></thead>
          <tbody>${g.rows.map((r) => {
            const other = norm ? r.raw : r.adj;
            const otherRank = norm ? r.rawRank : r.adjRank;
            return html`<tr class="${chosen.has(r.teamId) ? 'is-hl' : ''}">
              <td class="num rank">${r.rank ?? '—'}</td>
              <td><span class="t-name">${r.name}</span><span class="t-sub" style="display:block">${r.school}</span></td>
              ${g.rounds.map((rd) => html`<td class="num">${fmt(r.byRound[rd.id]?.[norm ? 'adj' : 'raw'])}</td>`)}
              <td class="num strong">${fmt(norm ? r.adj : r.raw)}${r.decidedBy != null ? html`<span class="t-sub" style="display:block">won on ${tb[r.decidedBy]?.name}</span>` : ''}</td>
              <td class="num muted">${fmt(other)}${otherRank ? html` <span class="xs">(#${otherRank})</span>` : ''}</td>
              ${tb.map((c) => html`<td class="num">${fmt(r.crit[c.key])}</td>`)}
              <td class="num">${r.n}</td>
              <td>${tieCell('prelim', r, g.rows, ro, st)}</td>
              <td>${r.rank != null ? html`<label class="check" style="min-height:32px"><input type="checkbox" data-pick="${r.teamId}" ${chosen.has(r.teamId) ? 'checked' : ''} ${ro ? 'disabled' : ''} aria-label="Finalist: ${r.name}"></label>` : ''}</td>
            </tr>`;
          })}</tbody></table></div>`
      : html`<div class="card empty"><h3>No submitted scores yet</h3><p>The ranking fills in as judges submit.</p></div>`}

    ${ranked.length
      ? html`<section class="card card-pad mt-4" aria-labelledby="fin-h">
          <div class="row-between">
            <div><h2 id="fin-h" style="font-size:1rem">Finalists</h2>
              <p class="small mt-1">${[...chosen].map((id) => ix.team.get(id)?.name).filter(Boolean).join(', ') || 'None ticked'}</p>
              <p class="xs muted mt-1">${confirmed.length && !changed
                ? `Confirmed. They're in the Finals round${ix.roundsOf('finals')[0]?.status === 'open' ? ', which is open to judges.' : '. Open Finals when the panel is ready.'}`
                : picked
                  ? 'Your picks. Confirm to send them to Finals.'
                  : `Suggested: the top ${N} by the ${norm ? 'normalized' : 'raw'} ranking. Tick or untick to change.`}</p></div>
            ${ro
              ? ''
              : confirmed.length && !changed
                ? html`<a class="btn btn-secondary" href="/admin/results?tab=finals">Go to Finals ${icon('right')}</a>`
                : html`<button type="button" class="btn btn-primary" data-confirm-finalists ${chosen.size ? '' : 'disabled'}>${icon('check')}Confirm ${plural(chosen.size, 'finalist')}</button>`}
          </div>
        </section>`
      : ''}`;
}

// ---------- Finals and other groups ----------

function groupTable(ctx, kind, g, { places = false } = {}) {
  const ro = ctx.readOnly;
  const rows = g.rows.filter((r) => r.rank != null || r.n);
  const tb = g.tiebreak;
  if (!rows.length) return html`<div class="card empty"><h3>No submitted scores yet</h3></div>`;
  return html`<div class="table-wrap"><table class="table">
    <thead><tr><th scope="col" class="num">${places ? 'Place' : '#'}</th><th scope="col">Team</th><th scope="col" class="num">Average</th>
      ${tb.map((c) => html`<th scope="col" class="num">${c.name}</th>`)}<th scope="col" class="num">Scores</th><th scope="col">Tie</th></tr></thead>
    <tbody>${rows.map(
      (r) => html`<tr class="${r.rank === 1 ? 'is-hl' : ''}">
        <td class="num">${places && r.rank && r.rank <= 3 ? html`<span class="medal ${r.rank === 1 ? 'medal-1' : ''}">${r.rank}</span>` : html`<span class="rank">${r.rank ?? '—'}</span>`}</td>
        <td><span class="t-name">${r.name}</span><span class="t-sub" style="display:block">${r.school}</span></td>
        <td class="num strong">${fmt(r.raw)}${r.decidedBy != null ? html`<span class="t-sub" style="display:block">won on ${tb[r.decidedBy]?.name}</span>` : ''}</td>
        ${tb.map((c) => html`<td class="num">${fmt(r.crit[c.key])}</td>`)}
        <td class="num">${r.n}</td><td>${tieCell(kind, r, g.rows, ro, ctx.st)}</td>
      </tr>`
    )}</tbody></table></div>`;
}

function roundStatusBar(ctx, round) {
  const p = progress(roundCells(ctx.st, ctx.ix, round, ctx.nm));
  const panel = (ctx.ix.asgByRound.get(round.id) || []).length;
  return html`<section class="card round-bar" style="margin-bottom:14px">
    <div class="stats">
      <div class="stat"><b>${p.submitted}<small> / ${p.expected}</small></b><span>submitted</span></div>
      <div class="stat"><b>${panel}</b><span>on the panel</span></div>
    </div>
    <div class="row">
      <span class="small"><b>${round.name}</b> is <b>${round.status === 'open' ? 'open' : round.status === 'closed' ? 'closed' : 'not open'}</b> to judges</span>
      ${ctx.readOnly
        ? ''
        : round.status === 'open'
          ? html`<button type="button" class="btn btn-secondary btn-sm" data-status="${round.id}:closed">${icon('lock')}Close</button>`
          : html`<button type="button" class="btn btn-primary btn-sm" data-status="${round.id}:open">${icon('play')}Open ${round.name}</button>`}
      <a class="btn btn-ghost btn-sm" href="/admin/judges">Panel</a>
    </div>
  </section>`;
}

function finalsTab(ctx, res) {
  const round = ctx.ix.roundsOf('finals')[0];
  if (!round) return html`<div class="card empty"><h3>No Finals round</h3><p>Add one in Setup.</p></div>`;
  const slots = sortedSlots(ctx.ix, round.id);
  if (!slots.length) {
    return html`<div class="card empty"><h3>No finalists yet</h3><p>Pick and confirm them on the Preliminary tab.</p>
      <a class="btn btn-primary" href="/admin/results">Go to Preliminary</a></div>`;
  }
  return html`${roundStatusBar(ctx, round)}
    <p class="small muted" style="margin-bottom:10px">Running order: ${slots.map((s) => `${ctx.ix.team.get(s.teamId)?.name}${s.start ? ' (' + fmtTime(s.start) + ')' : ''}`).join(' · ')}. Change times on Teams → Schedule.</p>
    ${groupTable(ctx, 'finals', res.finals, { places: true })}`;
}

function entryProgress(ctx, round) {
  const slots = ctx.ix.slotsByRound.get(round.id) || [];
  const done = slots.filter((s) => ctx.ix.score.get(`${round.id}:${s.teamId}:0`)?.status === 'submitted').length;
  return `${done} of ${slots.length} entries`;
}

function awardsTab(ctx, res) {
  const sections = ['deliverable', 'spotlight']
    .map((k) => ({ k, g: res[k], round: ctx.ix.roundsOf(k)[0] }))
    .filter((x) => x.round);
  if (!sections.length) return html`<div class="card empty"><h3>No Deliverable or Spotlight rounds</h3><p>Add them in Setup.</p></div>`;
  return html`<div class="stack-lg">${sections.map(
    ({ k, g, round }) => html`<section aria-labelledby="aw-${k}">
      <div class="section-head"><h2 id="aw-${k}">${k === 'deliverable' ? 'Top Deliverable' : 'Top Spotlight'}</h2>
        <span class="row small"><span class="muted">${entryProgress(ctx, round)}, marked by the exec team</span><a class="btn btn-secondary btn-sm" href="/admin/teams?tab=entries&round=${round.id}">Mark entries</a></span></div>
      ${groupTable(ctx, k, g)}
    </section>`
  )}</div>`;
}

function speakerTab(ctx, res) {
  const { st, ix, readOnly: ro } = ctx;
  const bs = st.event.decisions.bestSpeaker;
  if (!res.speakers.length) return html`<div class="card empty"><h3>No nominations yet</h3><p>Judges nominate on their scoresheet. Nominations count once the score is submitted.</p></div>`;
  return html`<p class="small muted" style="margin-bottom:12px">Nominations from submitted scores. You make the final call.</p>
    <div class="table-wrap"><table class="table">
      <thead><tr><th scope="col">Student</th><th scope="col">Team</th><th scope="col" class="num">Nominations</th><th scope="col">From</th><th scope="col"><span class="sr-only">Choose</span></th></tr></thead>
      <tbody>${res.speakers.map((s) => {
        const chosen = bs && bs.teamId === s.teamId && bs.student.toLowerCase() === s.student.toLowerCase();
        return html`<tr class="${chosen ? 'is-hl' : ''}">
          <td class="t-name">${s.student}</td><td>${ix.team.get(s.teamId)?.name}</td><td class="num strong">${s.count}</td>
          <td class="small muted">${[...new Set(s.judgeIds)].map((id) => {
            const n = s.judgeIds.filter((x) => x === id).length;
            return ix.judge.get(id)?.name + (n > 1 ? ` ×${n}` : '');
          }).join(', ')}</td>
          <td class="actions">${chosen
            ? html`<span class="st st-ok">${icon('star')}Best Speaker</span>${ro ? '' : html` <button type="button" class="btn btn-ghost btn-sm" data-speaker="">Clear</button>`}`
            : ro
              ? ''
              : html`<button type="button" class="btn btn-secondary btn-sm" data-speaker="${s.teamId}|${s.student}">Choose</button>`}</td>
        </tr>`;
      })}</tbody></table></div>`;
}

export function buildSummary(ctx, res) {
  const { st, ix } = ctx;
  const awards = [];
  const missing = [];
  const f = res.finals;
  const scored = f ? f.rows.filter((r) => r.rank != null) : [];
  ['First Place', 'Second Place', 'Third Place'].forEach((label, i) => {
    const r = scored[i];
    if (!r) return missing.push({ label, why: f ? 'Needs finals scores' : 'No Finals round', tab: 'finals' });
    if (r.tie && !r.tie.resolved) return missing.push({ label, why: 'A tie to decide on Finals', tab: 'finals' });
    awards.push({ key: 'place' + (i + 1), label, team: r.name, school: r.school, student: '' });
  });
  for (const [k, label] of [
    ['deliverable', 'Top Deliverable'],
    ['spotlight', 'Top Spotlight'],
  ]) {
    const g = res[k];
    if (!g) continue;
    const r = g.rows.find((x) => x.rank === 1);
    if (!r) missing.push({ label, why: 'Needs scores', tab: 'awards' });
    else if (r.tie && !r.tie.resolved) missing.push({ label, why: 'A tie to decide', tab: 'awards' });
    else awards.push({ key: k, label, team: r.name, school: r.school, student: '' });
  }
  const bs = st.event.decisions.bestSpeaker;
  if (bs?.student) {
    const t = ix.team.get(bs.teamId);
    awards.push({ key: 'speaker', label: 'Best Speaker', team: t?.name || '', school: t?.school || '', student: bs.student });
  } else missing.push({ label: 'Best Speaker', why: 'Choose from the nominations', tab: 'speaker' });
  return { summary: { event: { name: st.event.name, date: st.event.date, venue: st.event.venue }, awards }, missing };
}

function publishTab(ctx, res) {
  const { st, readOnly: ro } = ctx;
  const { summary, missing } = buildSummary(ctx, res);
  const pub = st.event.published;
  const stale = pub && JSON.stringify(pub.awards) !== JSON.stringify(summary.awards);
  return html`<div class="stack">
    ${pub
      ? html`<div class="notice ${stale ? 'notice-warn' : 'notice-ok'}">${icon(stale ? 'alert' : 'check')}<div class="grow">
          <p><b>${stale ? 'Results changed since you published.' : 'Winners summary is published.'}</b> ${stale ? 'Republish to update the winners page.' : ''}</p>
          <p class="small">Published ${fmtDateTime(st.event.publishedAt)} · <a href="/winners" target="_blank" rel="noopener">Open the winners page ${icon('external', 'ic-sm')}</a></p></div></div>`
      : html`<div class="notice">${icon('lock')}<span>Nothing is public yet. Publishing makes a winners summary (names only, no scores) for the closing ceremony at <b>/winners</b>.</span></div>`}
    <div class="winners-grid">${[...summary.awards.map((a) => ({ ...a, ok: true })), ...missing].map(
      (a) => html`<div class="card winner ${a.ok ? '' : 'is-missing'}">
        <p class="overline">${a.label}</p>
        ${a.ok
          ? html`<b>${a.student || a.team}</b><span class="small muted">${a.student ? a.team : a.school}</span>`
          : html`<b class="st st-warn" style="font-size:1rem">${icon('alert')}Not decided</b><span class="small muted">${a.why} · <a href="/admin/results?tab=${a.tab}">Fix</a></span>`}
      </div>`
    )}</div>
    ${ro
      ? ''
      : html`<div class="row mt-2">
          <button type="button" class="btn btn-primary btn-lg" data-publish ${summary.awards.length ? '' : 'disabled'}>${icon('trophy')}${pub ? 'Republish winners' : 'Publish winners summary'}</button>
          ${pub ? html`<button type="button" class="btn btn-danger-ghost" data-unpublish>Take it down</button>` : ''}
          ${missing.length && summary.awards.length ? html`<span class="small muted">${plural(missing.length, 'award')} not decided will be left out.</span>` : ''}
        </div>`}
  </div>`;
}

// ---------------------------------------------------------------------

export function view(ctx) {
  const tab = ctx.q.get('tab') || 'prelim';
  const res = results(ctx.st);
  const { summary } = buildSummary(ctx, res);
  const tabs = [
    ['prelim', 'Preliminary'],
    ['finals', 'Finals'],
    ['awards', 'Deliverable & Spotlight'],
    ['speaker', 'Best Speaker'],
    ['publish', 'Publish'],
  ];
  const unresolved = (g) => (g?.rows || []).some((r) => r.tie && !r.tie.resolved && tieMatters(g.kind, r, g.rows, ctx.st));
  const flags = { prelim: unresolved(res.prelim), finals: unresolved(res.finals), awards: unresolved(res.deliverable) || unresolved(res.spotlight) };
  return html`<div class="page-head">
      <div><h1>Results</h1><p class="sub">Only admins see this. Judges never see rankings.</p></div>
      <div class="row">${ctx.st.event.published ? html`<span class="tag tag-ok">${icon('check', 'ic-sm')}Published</span>` : html`<span class="tag">${icon('lock', 'ic-sm')}Private</span>`}
        <span class="small muted">${summary.awards.length} of 6 awards decided</span></div>
    </div>
    <nav class="tabs" aria-label="Results sections">${tabs.map(
      ([k, l]) => html`<a href="/admin/results${k === 'prelim' ? '' : '?tab=' + k}" ${tab === k ? html`aria-current="page"` : ''}>${l}${flags[k] ? html`<span class="tag tag-bad">Tie</span>` : ''}</a>`
    )}</nav>
    ${tab === 'finals' ? finalsTab(ctx, res) : tab === 'awards' ? awardsTab(ctx, res) : tab === 'speaker' ? speakerTab(ctx, res) : tab === 'publish' ? publishTab(ctx, res) : prelimTab(ctx, res)}`;
}

export function bind(main, getCtx, signal) {
  on(main, 'click', '[data-norm]', (e, b) => {
    const ctx = getCtx();
    const on1 = b.dataset.norm === '1';
    if (ctx.st.event.settings.normalize === on1) return;
    picked = null;
    ctx.mutate('/admin/event', { settings: { normalize: on1 } }, { ok: on1 ? 'Ranking by normalized scores' : 'Ranking by raw averages' });
  }, signal);
  on(main, 'change', '[data-pick]', (e, box) => {
    const ctx = getCtx();
    const res = results(ctx.st);
    const N = ctx.st.event.settings.finalists;
    const confirmed = finalistsNow(ctx);
    const base = picked || new Set(confirmed.length ? confirmed : res.prelim.rows.filter((r) => r.rank != null).slice(0, N).map((r) => r.teamId));
    picked = new Set(base);
    const id = Number(box.dataset.pick);
    if (box.checked) picked.add(id);
    else picked.delete(id);
    ctx.rerender();
  }, signal);
  on(main, 'click', '[data-confirm-finalists]', async () => {
    const ctx = getCtx();
    const res = results(ctx.st);
    const N = ctx.st.event.settings.finalists;
    const confirmed = finalistsNow(ctx);
    const chosen = picked || new Set(confirmed.length ? confirmed : res.prelim.rows.filter((r) => r.rank != null).slice(0, N).map((r) => r.teamId));
    const order = res.prelim.rows.filter((r) => chosen.has(r.teamId)).map((r) => r.teamId);
    const start = toMinutes(ctx.st.event.settings.finalsStart);
    const len = ctx.st.event.settings.slotMinutes;
    const r = await openDialog({
      title: `Confirm ${plural(order.length, 'finalist')}`,
      body: html`<ol class="summary-list" style="list-style:none">${order.map(
          (id, i) => html`<li><span><b>${ctx.ix.team.get(id)?.name}</b> <span class="muted">${ORD[i]} in the ranking</span></span><span class="tabular">${fmtTime(fromMinutes(start + i * len))}</span></li>`
        )}</ol>
        ${order.length !== N ? html`<div class="notice notice-warn">${icon('alert')}<span>You picked ${order.length}, and the rules say ${N}.</span></div>` : ''}
        <p class="small mt-2">They're added to the Finals round in this order. Open Finals for the panel when you're ready. Judges never see the ranking.</p>`,
      actions: [
        { label: 'Cancel', value: 'cancel' },
        { label: 'Confirm finalists', value: 'ok', kind: 'btn-primary' },
      ],
      onAction: () => ctx.call('/admin/finalists', { teamIds: order }, { ok: 'Finalists confirmed' }),
    });
    if (r) picked = null;
  }, signal);
  on(main, 'click', '[data-tie]', (e, b) => {
    const ctx = getCtx();
    const [kind, teamId, dir] = b.dataset.tie.split(':');
    const res = results(ctx.st);
    const row = res[kind]?.rows.find((r) => r.teamId === Number(teamId));
    if (!row?.tie) return;
    const order = [...row.tie.ids];
    const i = order.indexOf(row.teamId);
    const j = i + Number(dir);
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    saveOrder(ctx, kind, order);
  }, signal);
  on(main, 'click', '[data-tie-keep]', (e, b) => {
    const [kind, ids] = b.dataset.tieKeep.split(':');
    saveOrder(getCtx(), kind, ids.split(',').map(Number));
  }, signal);
  on(main, 'click', '[data-status]', async (e, b) => {
    const ctx = getCtx();
    const [id, status] = b.dataset.status.split(':');
    const round = ctx.ix.round.get(Number(id));
    if (status === 'closed' && !(await confirmDialog(`Judges won't be able to change or submit ${round.name} scores.`, { title: `Close ${round.name}?`, ok: 'Close' }))) return;
    ctx.mutate('/admin/rounds', { id: round.id, status }, { ok: `${round.name} ${status === 'open' ? 'opened' : 'closed'}` });
  }, signal);
  on(main, 'click', '[data-speaker]', (e, b) => {
    const ctx = getCtx();
    const v = b.dataset.speaker;
    if (!v) return ctx.mutate('/admin/decisions', { bestSpeaker: null }, { ok: 'Choice cleared' });
    const [teamId, student] = v.split('|');
    ctx.mutate('/admin/decisions', { bestSpeaker: { teamId: Number(teamId), student } }, { ok: `${student} is Best Speaker` });
  }, signal);
  on(main, 'click', '[data-publish]', async () => {
    const ctx = getCtx();
    const { summary, missing } = buildSummary(ctx, results(ctx.st));
    const ok = await confirmDialog('', {
      title: ctx.st.event.published ? 'Republish the winners summary?' : 'Publish the winners summary?',
      ok: 'Publish',
      body: html`<p>Anyone with the link to <b>/winners</b> will see these names. No scores or comments are shown.</p>
        <ul class="summary-list mt-3">${summary.awards.map((a) => html`<li><span>${a.label}</span><b>${a.student ? `${a.student} (${a.team})` : a.team}</b></li>`)}</ul>
        ${missing.length ? html`<p class="small muted">Left out: ${missing.map((m) => m.label).join(', ')}.</p>` : ''}`,
    });
    if (ok) await ctx.mutate('/admin/publish', { summary }, { ok: 'Winners summary published' });
  }, signal);
  on(main, 'click', '[data-unpublish]', async () => {
    const ctx = getCtx();
    if (await confirmDialog('The winners page will go back to saying results are not published.', { title: 'Take down the winners summary?', ok: 'Take it down', danger: true })) {
      await ctx.mutate('/admin/unpublish', {}, { ok: 'Winners summary taken down' });
    }
  }, signal);
}

function saveOrder(ctx, kind, order) {
  const manual = (ctx.st.event.decisions.manual?.[kind] || []).filter((id) => !order.includes(id)).concat(order);
  ctx.mutate('/admin/decisions', { manual: { [kind]: manual } }, { ok: 'Order saved' });
}
