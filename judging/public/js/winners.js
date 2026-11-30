// Public winners summary. Empty until an admin publishes; names only, never scores.
import { html, render, icon, brandMark, fmtDate, $ } from './lib/ui.js';
import { api } from './lib/api.js';

let root = null;
let present = null; // {slides, i}
let onKey = null;

const REVEAL_ORDER = ['speaker', 'spotlight', 'deliverable', 'place3', 'place2', 'place1'];

export async function mount(el) {
  root = el;
  document.body.className = 'winners';
  document.title = 'Winners';
  render(root, html`<div class="boot" role="status">Loading…</div>`);
  let data;
  try {
    data = await api('/winners');
  } catch (e) {
    render(root, html`<main id="main" class="w-page" tabindex="-1"><h1>Can't load the results</h1><p class="sub mt-2">${e.message}</p></main>`);
    return;
  }
  if (!data.published) {
    render(
      root,
      html`<main id="main" class="w-page" tabindex="-1">
        <span class="brand">${brandMark()}<span class="brand-text">Appertain Metro<small>Results</small></span></span>
        <h1 class="mt-6">Results aren't published yet</h1>
        <p class="sub mt-2">Winners are announced at the closing ceremony. Check back afterwards.</p>
      </main>`
    );
    return;
  }
  const s = data.summary;
  document.title = `Winners · ${s.event.name}`;
  render(
    root,
    html`<main id="main" class="w-page" tabindex="-1">
      <div class="row-between">
        <span class="brand">${brandMark()}<span class="brand-text">${s.event.name}<small>${[s.event.date && fmtDate(s.event.date), s.event.venue].filter(Boolean).join(' · ')}</small></span></span>
        <button type="button" class="btn btn-secondary" data-present>${icon('play')}Present</button>
      </div>
      <h1 class="mt-6">Winners</h1>
      <ol class="w-list">${s.awards.map(
        (a) => html`<li class="card w-item">
          <span class="medal ${a.key === 'place1' ? 'medal-1' : ''}" aria-hidden="true">${a.key.startsWith('place') ? a.key.slice(5) : icon('star', 'ic-sm')}</span>
          <div><p class="overline">${a.label}</p><b>${a.student || a.team}</b><span class="sub">${a.student ? a.team : a.school}</span></div>
        </li>`
      )}</ol>
    </main>`
  );
  $('[data-present]', root).addEventListener('click', () => startPresent(s));
}

export function unmount() {
  stopPresent();
}

function slideHtml(s, slide) {
  if (slide.title) {
    return html`<div class="p-slide"><p class="p-award">${s.event.name}</p><p class="p-title mt-4">And the winners are…</p></div>`;
  }
  const a = slide.award;
  return html`<div class="p-slide">
    <p class="p-award">${a.label}</p>
    <p class="p-name">${a.student || a.team}</p>
    <p class="p-sub">${a.student ? a.team : a.school}</p>
  </div>`;
}

function draw() {
  const el = $('.present', document);
  if (!el || !present) return;
  const slide = present.slides[present.i];
  $('.p-stage', el).innerHTML = slideHtml(present.summary, slide).toString();
  $('.p-count', el).textContent = `${present.i + 1} / ${present.slides.length}`;
}

function startPresent(summary) {
  const byKey = new Map(summary.awards.map((a) => [a.key, a]));
  const ordered = [...REVEAL_ORDER.map((k) => byKey.get(k)).filter(Boolean), ...summary.awards.filter((a) => !REVEAL_ORDER.includes(a.key))];
  present = { summary, i: 0, slides: [{ title: true }, ...ordered.map((award) => ({ award }))] };
  const el = document.createElement('div');
  el.className = 'present';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Winners presentation');
  el.tabIndex = -1;
  el.innerHTML = `<div class="p-stage" aria-live="polite"></div>
    <p class="p-hint">Space or → next · ← back · Esc to exit · <span class="p-count"></span></p>`;
  document.body.append(el);
  draw();
  el.focus();
  document.documentElement.requestFullscreen?.().catch(() => {});
  el.addEventListener('click', () => step(1));
  onKey = (e) => {
    if (['ArrowRight', ' ', 'PageDown', 'Enter'].includes(e.key)) step(1);
    else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(e.key)) step(-1);
    else if (e.key === 'Home') {
      present.i = 0;
      draw();
    } else if (e.key === 'Escape') stopPresent();
    else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
}

function step(d) {
  if (!present) return;
  present.i = Math.max(0, Math.min(present.slides.length - 1, present.i + d));
  draw();
}

function stopPresent() {
  if (onKey) document.removeEventListener('keydown', onKey);
  onKey = null;
  present = null;
  $('.present', document)?.remove();
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  $('[data-present]', root)?.focus();
}
