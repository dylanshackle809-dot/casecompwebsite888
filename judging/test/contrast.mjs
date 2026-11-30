// Checks every text/background colour pair used by the site against WCAG AA.
// Run: node test/contrast.mjs   (reads public/css/tokens.css)
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/css/tokens.css', import.meta.url), 'utf8');
const t = {};
for (const m of css.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)) t[m[1]] = m[2];

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// [foreground, background, minimum]  (4.5 for text, 3 for large text and UI outlines)
const pairs = [
  ['text', 'bg', 4.5], ['text-2', 'bg', 4.5], ['text-3', 'bg', 4.5],
  ['text', 'surface', 4.5], ['text-2', 'surface', 4.5], ['text-3', 'surface', 4.5],
  ['text-2', 'surface-2', 4.5], ['text-3', 'surface-2', 4.5], ['text-3', 'accent-soft', 4.5],
  ['on-accent', 'accent', 4.5], ['on-accent', 'accent-hover', 4.5],
  ['accent', 'surface', 4.5], ['accent', 'bg', 4.5], ['accent-hover', 'accent-soft', 4.5], ['accent-hover', 'surface', 4.5],
  ['on-now', 'now', 4.5], ['on-now', 'now-2', 4.5],
  ['success', 'surface', 4.5], ['success', 'success-soft', 4.5],
  ['danger', 'surface', 4.5], ['danger', 'danger-soft', 4.5], ['danger', 'bg', 4.5],
  ['warning', 'surface', 4.5], ['warning', 'warning-soft', 4.5],
  ['on-dark', 'dark', 4.5], ['on-dark-2', 'dark', 4.5], ['on-dark', 'dark-2', 4.5], ['on-dark-2', 'dark-2', 4.5],
  ['line-strong', 'surface', 3], ['accent', 'surface-2', 3],
];

let bad = 0;
for (const [fg, bg, min] of pairs) {
  if (!t[fg] || !t[bg]) {
    console.log(`?  missing token ${!t[fg] ? fg : bg}`);
    bad++;
    continue;
  }
  const r = ratio(t[fg], t[bg]);
  const ok = r >= min;
  if (!ok) bad++;
  console.log(`${ok ? 'ok' : 'FAIL'}  ${r.toFixed(2).padStart(5)}:1  --${fg} on --${bg} (needs ${min})`);
}
console.log(bad ? `\n${bad} pair(s) need attention.` : '\nAll pairs pass.');
process.exit(bad ? 1 : 0);
