// Judge guide (Home): what to do on the day, a short animated demo, the rubric, and what the
// competition and this year's case are about. Shown to judges, and to admins as a preview.
import { html, icon, fmtDate, firstName } from './lib/ui.js';

const DEFAULT_RUBRIC = [
  { name: 'Local empathy', weight: 25, hint: 'The idea is grounded in what real residents need' },
  { name: 'Clear numbers', weight: 25, hint: 'An honest budget, a named funding source and a 90-day rollout' },
  { name: 'Bold simplicity', weight: 20, hint: 'The idea removes friction instead of adding process' },
  { name: 'Use of evidence', weight: 20, hint: 'Case data is used accurately' },
  { name: 'Delivery and Q&A', weight: 10, hint: 'Clear presentation and honest answers' },
];

/** A looping, silent mock-up of the judge's phone: open the team, tap scores, submit, done. */
function demo() {
  const cells = (picked) => html`<div class="d-grid">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => html`<span class="${n === picked ? 'd-pick' : ''}">${n}</span>`)}</div>`;
  return html`<div class="g-demo">
    <div class="d-phone" aria-hidden="true">
      <div class="d-notch"></div>
      <div class="d-screen d-s1">
        <p class="d-over">Now judging</p>
        <p class="d-title">Room A</p>
        <div class="d-now"><p class="d-over">● Presenting now</p><p class="d-team">Burnaby</p><span class="d-btn d-dark">Score Burnaby →</span></div>
        <div class="d-row"><span>1:30</span><b>Surrey</b></div>
        <div class="d-row"><span>1:45</span><b>Richmond</b></div>
      </div>
      <div class="d-screen d-s2">
        <p class="d-over">Round 1 · 1:15 PM</p>
        <p class="d-title">Burnaby</p>
        <p class="d-crit">Local empathy <span>25%</span></p>
        ${cells(8)}
        <p class="d-crit">Clear numbers <span>25%</span></p>
        <div class="d-grid d-grid2">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => html`<span class="${n === 7 ? 'd-pick2' : ''}">${n}</span>`)}</div>
        <div class="d-bar"><b>78.5</b><small>/100</small><span class="d-btn">Submit</span></div>
      </div>
      <div class="d-screen d-s3">
        <p class="d-over">Round 1 · 1:15 PM</p>
        <p class="d-title">Burnaby</p>
        <p class="d-crit">Local empathy <span>25%</span></p>
        ${cells(8)}
        <p class="d-crit">Clear numbers <span>25%</span></p>
        ${cells(7)}
        <div class="d-scrim"></div>
        <div class="d-sheet">
          <p class="d-team">Submit score for Burnaby?</p>
          <p class="d-big">78.5<small>/100</small></p>
          <p class="d-small">It locks once submitted.</p>
          <span class="d-btn d-full">Submit and lock</span>
        </div>
      </div>
      <div class="d-screen d-s4">
        <div class="d-done"><span class="d-check">✓</span><p class="d-team">Submitted</p><p class="d-small">Saved, even on bad wifi</p></div>
        <span class="d-btn d-full">Next: Surrey →</span>
      </div>
      <span class="d-tap"></span>
    </div>
    <ol class="g-steps">
      <li class="g-step1"><b>Open your room.</b> The team presenting now is at the top in orange. Tap <i>Score</i>.</li>
      <li class="g-step2"><b>Tap a score for each criterion,</b> 1 (weak) to 10 (outstanding). The total out of 100 adds itself up.</li>
      <li class="g-step3"><b>Add a comment if you like,</b> then press <i>Submit</i> and confirm. Each score takes a minute or two.</li>
      <li class="g-step4"><b>Done.</b> The score locks and you're taken to the next team. No wifi? It saves on your phone and sends later.</li>
    </ol>
  </div>`;
}

/**
 * name: the judge's name (omit for the admin preview); event: {name, date, venue, settings};
 * rubric: {criteria, speaker} or null; assignments: the judge's [{round, room}] for "where you are".
 */
export function guideView({ name = '', event, rubric = null, assignments = [], admin = false }) {
  const s = event.settings || {};
  const criteria = rubric?.criteria?.length ? rubric.criteria : DEFAULT_RUBRIC;
  const where = assignments.filter((a) => a.round && a.round.kind !== 'deliverable' && a.round.kind !== 'spotlight');
  return html`
    <section class="g-hero">
      <div>
        <p class="overline">${[event.name, event.date && fmtDate(event.date), event.venue].filter(Boolean).join(' · ')}</p>
        <h1>${name ? `Welcome, ${firstName(name)}` : 'Welcome, judges'}</h1>
        <p class="g-lead">Thank you for judging. Everything you need for the day is on this page, and it takes about two minutes to read.</p>
      </div>
      ${where.length || !admin
        ? html`<div class="g-hero-side">
            ${where.length
              ? html`<p class="overline">Where you're judging</p><ul class="g-where">${where.map(
                  (a) => html`<li>${icon('door')}<span><b>${a.round.name}:</b> ${a.room ? `${a.room.name}${a.room.location ? ' · ' + a.room.location : ''}` : 'Finals panel'}</span></li>`
                )}</ul>`
              : ''}
            ${admin ? '' : html`<a class="btn btn-primary btn-lg btn-block" href="/">Go to my room${icon('arrowRight')}</a>`}
          </div>`
        : ''}
    </section>

    <section class="g-sec g-card" aria-labelledby="g-how">
      <h2 id="g-how">Scoring a team, step by step</h2>
      ${demo()}
    </section>

    <section class="g-sec" aria-labelledby="g-comp">
      <h2 id="g-comp">The competition</h2>
      <p class="g-p">${event.name || 'Appertain Metro'} is a one-day case competition for high school students from across Metro Vancouver, run by Adopt Our Community, a student-led nonprofit. Every team works on the same real-world case and pitches a solution.</p>
      <div class="g-facts">
        <div><b>3–4</b><span>students per team, from schools across Metro Vancouver</span></div>
        <div><b>7 + 3</b><span>minutes: a 7-minute pitch, then 3 minutes of your questions</span></div>
        <div><b>2 rounds</b><span>every team pitches twice, to a different panel each time</span></div>
        <div><b>Top 3</b><span>by average score go through to the live finals</span></div>
      </div>
      <p class="g-p mt-3"><b>Awards:</b> First Place, Top Deliverable, Top Spotlight (the sponsor video) and Best Speaker. Your scores and Best Speaker nominations decide the pitch awards; the exec team marks the deliverables and videos.</p>
    </section>

    <div class="g-two g-two-wide-right">
    <section class="g-sec" aria-labelledby="g-case">
      <h2 id="g-case">This year's case</h2>
      ${s.caseTitle || s.caseSummary
        ? html`<div class="g-case">${s.caseTitle ? html`<p class="g-case-title">${s.caseTitle}</p>` : ''}${s.caseSummary ? html`<p class="g-p g-pre">${s.caseSummary}</p>` : ''}</div>`
        : html`<div class="g-case g-placeholder"><p class="g-case-title">Case details coming soon</p>
            <p class="g-p">The organizers will add this year's case here before the event: the challenge teams are solving, and who it affects.${admin ? ' Add it under Setup → Event → Edit.' : ''}</p></div>`}
    </section>

    <section class="g-sec" aria-labelledby="g-rubric">
      <h2 id="g-rubric">What you're scoring</h2>
      <p class="g-p">Score each criterion from 1 to 10. The site weights them and works out the total out of 100. The hint under each one is on your scoring screen too.</p>
      <div class="table-wrap mt-3"><table class="table">
        <thead><tr><th scope="col">Criterion</th><th scope="col" class="num">Weight</th><th scope="col">What to look for</th></tr></thead>
        <tbody>${criteria.map((c) => html`<tr><td class="t-name">${c.name}</td><td class="num">${c.weight}%</td><td>${c.hint || ''}</td></tr>`)}</tbody>
      </table></div>
    </section>
    </div>

    <div class="g-two">
    <section class="g-sec" aria-labelledby="g-tips">
      <h2 id="g-tips">Judging well</h2>
      <ul class="g-tips">
        <li>${icon('star')}<span><b>Use the whole scale.</b> A 5 is average. Save 9s and 10s for work that really stands out, so strong teams can pull ahead.</span></li>
        <li>${icon('users')}<span><b>Score on your own.</b> Talk with your panel afterwards if you like, but submit your own view of each team.</span></li>
        <li>${icon('edit')}<span><b>Leave one strength and one thing to improve.</b> Teams read these comments after the event, without your name.</span></li>
        <li>${icon('lock')}<span><b>Private notes go to organizers only.</b> Use them for anything teams shouldn't see.</span></li>
        ${rubric?.speaker !== false ? html`<li>${icon('mic')}<span><b>Nominate a Best Speaker</b> if one student stood out. It's optional, and the organizers make the final call.</span></li>` : ''}
        <li>${icon('shield')}<span><b>Know someone on a team?</b> Tell an organizer. You'll be marked as recused and won't score that team.</span></li>
      </ul>
    </section>

    <section class="g-sec" aria-labelledby="g-help">
      <h2 id="g-help">If something goes wrong</h2>
      <dl class="g-faq">
        <dt>The wifi drops</dt><dd>Keep scoring. Everything saves on your phone and sends by itself when you're back online. Just don't sign out while it says something is waiting to send.</dd>
        <dt>I submitted the wrong score</dt><dd>Submitted scores lock. Ask an organizer and they can unlock it for you to fix.</dd>
        <dt>I closed the page</dt><dd>Open your link again. You'll go straight back to your room, and your drafts will still be there.</dd>
        <dt>I need a person</dt><dd>${s.helpText || 'Find an organizer at the registration desk.'}</dd>
      </dl>
    </section>
    </div>`;
}
