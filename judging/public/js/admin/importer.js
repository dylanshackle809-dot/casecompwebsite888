// CSV import with a preview. The browser reads the file; the server checks every row and applies it.
import { html, icon, openDialog, toHtml, download, $, plural, toast } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { csvObjects, toCSV } from '../lib/csv.js';

const KINDS = {
  teams: {
    title: 'Import teams',
    what: 'One row per team. Members can be in one column separated by semicolons, or in Member 1, Member 2… columns.',
    columns: 'Team, School, Members',
  },
  schedule: {
    title: 'Import schedule',
    what: 'One row per team per round. Unknown rooms and teams are created for you. For Deliverable and Spotlight, leave Room and Start blank and add the Link.',
    columns: 'Round, Room, Start, Team, Link',
  },
  judges: {
    title: 'Import judges',
    what: 'One row per judge. Add a column per round with the room (or "yes" for the Finals panel). List conflicts as team names separated by semicolons.',
    columns: 'Name, Email, Organization, Role, then one column per round, Conflicts',
  },
};

function template(kind, ctx) {
  const { ix } = ctx;
  if (kind === 'teams') {
    return toCSV([
      ['Team', 'School', 'Members'],
      ['Burnaby', 'Example Secondary', 'Student One; Student Two; Student Three; Student Four'],
      ['Surrey', 'Sample Collegiate', 'Student Five; Student Six; Student Seven'],
    ]);
  }
  if (kind === 'schedule') {
    const rows = [['Round', 'Room', 'Start', 'Team', 'Link']];
    const prelims = ix.roundsOf('prelim');
    rows.push([prelims[0]?.name || 'Round 1', 'Room A', '1:15 PM', 'Burnaby', '']);
    rows.push([prelims[1]?.name || 'Round 2', 'Room D', '2:45 PM', 'Burnaby', '']);
    const del = ix.roundsOf('deliverable')[0];
    if (del) rows.push([del.name, '', '', 'Burnaby', 'https://example.org/burnaby-deliverable.pdf']);
    return toCSV(rows);
  }
  const rounds = ix.judgeRounds;
  return toCSV([
    ['Name', 'Email', 'Organization', 'Role', ...rounds.map((r) => r.name), 'Conflicts'],
    ['Judge Name', 'judge@example.com', 'Example Org', 'Judge', ...rounds.map((r) => (r.kind === 'prelim' ? 'Room A' : '')), ''],
    ['Head Judge Name', 'head@example.com', 'Example Org', 'Head judge', ...rounds.map((r) => (r.kind === 'prelim' ? 'Room B' : r.kind === 'finals' ? 'yes' : '')), 'Surrey'],
  ]);
}

function preview(res) {
  const s = res.summary;
  return html`<div class="row" style="margin-bottom:10px">
      ${s.new ? html`<span class="tag tag-ok">${s.new} new</span>` : ''}
      ${s.update ? html`<span class="tag tag-accent">${s.update} to update</span>` : ''}
      ${s.error ? html`<span class="tag tag-bad">${plural(s.error, 'row')} with problems (skipped)</span>` : ''}
      ${res.roundCols?.length ? html`<span class="xs muted">Round columns: ${res.roundCols.map((c) => `${c.header} → ${c.round}`).join(', ')}</span>` : ''}
    </div>
    <div class="table-wrap import-table"><table class="table table-compact">
      <thead><tr><th scope="col" class="num">Row</th><th scope="col">Status</th><th scope="col">Item</th><th scope="col">Notes</th></tr></thead>
      <tbody>${res.rows.map(
        (r) => html`<tr>
          <td class="num muted">${r.line}</td>
          <td>${r.status === 'error' ? html`<span class="st st-bad">${icon('alert')}Problem</span>` : r.status === 'new' ? html`<span class="st st-ok">New</span>` : html`<span class="st st-accent">Update</span>`}</td>
          <td><span class="t-name">${r.label || '—'}</span>${r.detail ? html` <span class="t-sub">${r.detail}</span>` : ''}</td>
          <td class="small ${r.status === 'error' ? 'st-bad' : 'muted'}">${r.message}</td></tr>`
      )}</tbody></table></div>`;
}

export function openImport(ctx, kind) {
  const k = KINDS[kind];
  let rows = null;
  let checked = null;
  return openDialog({
    wide: true,
    title: k.title,
    body: html`<p class="small">${k.what}</p>
      <p class="small mt-2"><b>Columns:</b> ${k.columns}. Headers can be in any order; extra columns are ignored.
        <button type="button" class="link-btn" data-template>Download a template</button></p>
      <div class="drop mt-3" data-drop>
        <label class="btn btn-secondary" for="imp-file">${icon('upload')}Choose a CSV file</label>
        <input type="file" id="imp-file" accept=".csv,text/csv,text/plain" class="sr-only">
        <p class="small muted mt-2">or drop it here, or paste below. Exports from Excel and Google Sheets both work.</p>
      </div>
      <div class="field mt-3"><label class="label" for="imp-text">CSV text</label>
        <textarea class="input" id="imp-text" name="text" rows="5" spellcheck="false" style="font-family:var(--font-mono);font-size:0.8125rem"></textarea></div>
      <div id="imp-preview" aria-live="polite"></div>`,
    actions: [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Check file', value: 'check', kind: 'btn-secondary', novalidate: true },
      { label: 'Import', value: 'import', kind: 'btn-primary', novalidate: true },
    ],
    onOpen: (d, form) => {
      const text = $('#imp-text', form);
      const importBtn = form.querySelector('button[value=import]');
      importBtn.disabled = true;
      const setText = (t) => {
        text.value = t;
        checked = null;
        importBtn.disabled = true;
        $('#imp-preview', form).innerHTML = '';
      };
      $('[data-template]', form).addEventListener('click', () => download(`${kind}-template.csv`, template(kind, ctx)));
      $('#imp-file', form).addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (f) setText(await f.text());
      });
      text.addEventListener('input', () => {
        checked = null;
        importBtn.disabled = true;
      });
      const drop = $('[data-drop]', form);
      drop.addEventListener('dragover', (e) => {
        e.preventDefault();
        drop.classList.add('is-over');
      });
      drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
      drop.addEventListener('drop', async (e) => {
        e.preventDefault();
        drop.classList.remove('is-over');
        const f = e.dataTransfer.files[0];
        if (f) setText(await f.text());
      });
    },
    onAction: async (value, data, form) => {
      const parsed = csvObjects(data.text || '');
      rows = parsed.rows;
      if (!rows.length) throw new Error('Add a CSV with a header row and at least one row of data.');
      const importBtn = form.querySelector('button[value=import]');
      if (value === 'check' || !checked) {
        checked = await api('/admin/import', { method: 'POST', body: { kind, rows, apply: false } });
        $('#imp-preview', form).innerHTML = toHtml(preview(checked));
        const ok = checked.summary.new + checked.summary.update;
        importBtn.textContent = ok ? `Import ${plural(ok, 'row')}` : 'Nothing to import';
        // Buttons are re-enabled after this returns; keep Import off when there's nothing to import.
        setTimeout(() => (importBtn.disabled = !ok), 0);
        return false;
      }
      const res = await ctx.call('/admin/import', { kind, rows, apply: true });
      const n = res.summary.new + res.summary.update;
      toast(`Imported ${plural(n, 'row')}${res.summary.error ? ` · ${res.summary.error} skipped` : ''}`);
    },
  });
}
