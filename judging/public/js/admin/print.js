// Printable pages: judge cards (with QR codes) and per-team feedback sheets.
import { html, raw, render, icon, esc, fmtDate, formatCode, $ } from '../lib/ui.js';
import qrcode from '../lib/qrcode.js';
import { scoreTotal, mean } from '../lib/scoring.js';
import { judgeLink, assignmentText, byOrd } from './model.js';

function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const pad = 4; // the standard quiet zone, so phone cameras pick it up reliably
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + pad} ${r + pad}h1v1h-1z`;
  const size = n + pad * 2;
  return raw(
    `<svg viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="QR code for ${esc(text)}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`
  );
}

function bar(back, extra = '') {
  return html`<div class="print-bar no-print">
    <a class="btn btn-ghost btn-sm" href="${back.href}">${icon('left')}${back.label}</a>
    <span class="grow"></span>${extra}
    <button type="button" class="btn btn-primary btn-sm" data-print>${icon('print')}Print or save as PDF</button>
  </div>`;
}

function cards(ctx) {
  const { st, ix } = ctx;
  const ev = st.event;
  return html`${bar({ href: '/admin/judges', label: 'Judges' }, html`<span class="small muted">${st.judges.length} cards · cut along the dashed lines</span>`)}
    <main id="main" tabindex="-1">
      <h1 class="sr-only">Judge cards</h1>
      <div class="cards">${st.judges.map((j) => {
        const link = judgeLink(j.code);
        return html`<section class="jcard" aria-label="Card for ${j.name}">
          <div class="qr">${qrSvg(link)}</div>
          <div>
            <p class="ev">${ev.name} · Judge</p>
            <h3>${j.name}</h3>
            <p class="small" style="margin:0">Scan the code, or go to the link and enter:</p>
            <p class="code">${formatCode(j.code)}</p>
            <p class="url">${location.host}/j/${j.code}</p>
            <ul>${assignmentText(st, ix, j.id).map((a) => html`<li><b>${a.round}:</b> ${a.where}</li>`)}</ul>
          </div>
        </section>`;
      })}</div>
    </main>`;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function sheetFor(ctx, team) {
  const { st, ix } = ctx;
  const rounds = [...st.rounds].sort(byOrd);
  const sections = rounds
    .map((r) => {
      const form = ix.formOf(r.id);
      const list = st.scores.filter((s) => s.roundId === r.id && s.teamId === team.id && s.status === 'submitted');
      if (!list.length || !form) return null;
      return { r, form, list };
    })
    .filter(Boolean);
  return html`<article class="sheet">
    <p class="ev">${st.event.name}${st.event.date ? ' · ' + fmtDate(st.event.date) : ''} · Judges' feedback</p>
    <h1>${team.name}</h1>
    <p class="sub">${[team.school, team.members.join(', ')].filter(Boolean).join(' · ')}</p>
    ${sections.length
      ? sections.map(({ r, form, list }) => {
          const totals = list.map((s) => scoreTotal(form.criteria, s.vals).total);
          const comments = list.filter((s) => s.comment.trim());
          return html`<section>
            <h2>${r.name}</h2>
            <p class="small">Average ${mean(totals).toFixed(1)} out of 100 from ${list.length} ${list.length === 1 ? 'judge' : 'judges'}</p>
            <table>
              <thead><tr><th>Criterion</th><th class="num">Weight</th><th class="num">Average</th><th style="width:30%"><span class="sr-only">Bar</span></th></tr></thead>
              <tbody>${form.criteria.map((c) => {
                const vs = list.map((s) => Number(s.vals[c.key])).filter(Number.isFinite);
                const avg = vs.length ? mean(vs) : null;
                return html`<tr><td>${c.name}</td><td class="num">${c.weight}%</td><td class="num">${avg == null ? '—' : `${avg.toFixed(1)} / ${c.max}`}</td>
                  <td><div class="bar"><span style="width:${avg == null ? 0 : Math.round((avg / c.max) * 100)}%"></span></div></td></tr>`;
              })}</tbody>
            </table>
            ${comments.length
              ? comments.map((s, i) => html`<blockquote><span class="who">Judge ${LETTERS[list.indexOf(s)] || i + 1}</span>${s.comment}</blockquote>`)
              : html`<p class="small muted mt-2">No written comments in this round.</p>`}
          </section>`;
        })
      : html`<p class="mt-4">No submitted scores for this team.</p>`}
  </article>`;
}

function feedback(ctx, teamId) {
  const { st } = ctx;
  const teams = teamId ? st.teams.filter((t) => t.id === teamId) : st.teams;
  return html`${bar(
      { href: '/admin/export', label: 'Export' },
      html`<label class="small row" style="gap:6px">Team
        <select class="input input-sm" data-team-filter style="width:auto">
          <option value="">All teams (${st.teams.length})</option>
          ${st.teams.map((t) => html`<option value="${t.id}" ${t.id === teamId ? 'selected' : ''}>${t.name}</option>`)}
        </select></label>`
    )}
    <main id="main" tabindex="-1" class="sheets">
      <h1 class="sr-only">Feedback sheets</h1>
      <p class="no-print small muted" style="margin:0 0 12px">Private notes are never included. Judges appear as Judge A, B, C within each round.</p>
      ${teams.map((t) => sheetFor(ctx, t))}
    </main>`;
}

export function mount(root, ctx, path) {
  const kind = path.split('/')[3];
  document.body.className = 'admin print-view';
  const teamId = Number(new URLSearchParams(location.search).get('team')) || null;
  if (kind === 'cards') {
    document.title = 'Judge cards';
    render(root, cards(ctx));
  } else {
    document.title = 'Feedback sheets';
    render(root, feedback(ctx, teamId));
  }
  $('[data-print]', root)?.addEventListener('click', () => window.print());
  $('[data-team-filter]', root)?.addEventListener('change', (e) => ctx.navigate('/admin/print/feedback' + (e.target.value ? '?team=' + e.target.value : '')));
}
