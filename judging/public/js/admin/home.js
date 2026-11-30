// Admin Home: the judges' Home page, as judges see it, plus where to edit it.
import { html, icon } from '../lib/ui.js';
import { guideView } from '../guide.js';

export function view(ctx) {
  const { st, ix } = ctx;
  const round = ix.roundsOf('prelim')[0];
  const form = round ? ix.form.get(round.formId) : null;
  return html`<div class="notice notice-accent" style="margin-bottom:20px">${icon('eye')}<span class="grow">
      This is the Home page judges see after signing in. The case title and summary come from <a href="/admin/setup">Setup → Event</a>; the rubric comes from your scoring form.</span></div>
    <div style="max-width:1040px">${guideView({ event: st.event, rubric: form, admin: true })}</div>`;
}
