// Draws the two handwritten sketches used by the AI Assistant demos and the model test bench:
//   docs/demo/sketch-beam.svg/.png and docs/demo/sketch-frame.svg/.png
// Every stroke is a hand-drawn line: a little wobble, uneven arrowheads, varied pen pressure. The labels use
// Caveat (SIL Open Font License 1.1, docs/demo/fonts/OFL.txt), embedded in each SVG so it stays editable.
// The output is fixed by the seeds below. Run: node tools/sketches/make-sketches.mjs   (needs Chrome for the PNGs)
// The pen, the paper and the font come from hand.mjs, shared with random-sketches.mjs.
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, PENCIL, sketcher, paper, renderWithChrome } from './hand.mjs';

const OUT = resolve(ROOT, 'docs/demo');

// ---- Sketch A: simply supported beam, w = 10 kN/m over 6 m -----------------------------------
function beam() {
  const s = sketcher(20261220), x1 = 330, x2 = 1230, y = 560;
  s.line(x1, y, x2, y, { w: 3.2 }); s.line(x1 + 2, y + 24, x2 - 1, y + 26, { w: 3 }); s.line(x1, y - 2, x1 + 1, y + 26); s.line(x2, y, x2 - 1, y + 27);
  // pin on the left, roller on the right
  s.line(x1, y + 28, x1 - 36, y + 88); s.line(x1, y + 28, x1 + 34, y + 87); s.line(x1 - 40, y + 88, x1 + 38, y + 88);
  s.ground(x1 - 58, x1 + 56, y + 92);
  s.line(x2, y + 29, x2 - 33, y + 78); s.line(x2, y + 29, x2 + 33, y + 79); s.line(x2 - 37, y + 79, x2 + 36, y + 79);
  s.circle(x2 - 17, y + 90, 9); s.circle(x2 + 16, y + 90, 9);
  s.ground(x2 - 56, x2 + 58, y + 102);
  // the load
  s.udl(x1 + 4, x2 - 4, y - 112, y - 6, 13);
  s.text(560, y - 140, 'w = 10 kN/m', 64);
  // span
  s.line(x1, y + 120, x1 + 1, y + 192, { w: 1.6 }); s.line(x2, y + 132, x2, y + 192, { w: 1.6 });
  s.dim(x1, y + 178, x2, y + 178);
  s.text(752, y + 248, '6 m', 66);
  // the note in the corner
  s.text(1010, 160, 'Steel W-section,', 52, { rot: -3 });
  s.text(1010, 222, 'find M max + deflection', 52, { rot: -3 });
  s.line(1012, 240, 1395, 222, { w: 2, wobble: 1.2 });
  s.text(200, 1020, 'simply supported', 44, { color: PENCIL, rot: -1.5 });
  return paper(s.out, 3);
}

// ---- Sketch B: one bay, two storeys, fixed bases ---------------------------------------------
function frame() {
  const s = sketcher(20261221), xl = 500, xr = 1050, y0 = 925, y1 = 572, y2 = 219;
  s.line(xl, y0, xl - 2, y2, { w: 3.3 }); s.line(xr, y0, xr + 2, y2 - 1, { w: 3.3 });
  s.line(xl - 3, y1, xr + 3, y1 + 1, { w: 3.2 }); s.line(xl - 2, y2, xr + 3, y2 - 1, { w: 3.2 });
  // fixed bases
  for (const x of [xl, xr]) s.ground(x - 52, x + 54, y0 + 2);
  // distributed loads on both beams
  for (const y of [y1, y2]) { s.udl(xl + 6, xr - 6, y - 92, y - 6, 9); s.text(700, y - 112, '20 kN/m', 58); }
  // sideways loads at each floor
  s.arrow(318, y2, xl - 12, y2 + 1, { w: 2.8 }); s.text(326, y2 - 24, '15 kN', 58);
  s.arrow(318, y1, xl - 12, y1 - 1, { w: 2.8 }); s.text(326, y1 - 24, '10 kN', 58);
  // dimensions
  s.dim(xl, y0 + 78, xr, y0 + 78); s.text(770, y0 + 70 + 66, '5 m', 62);
  s.line(xr + 30, y0, xr + 132, y0 + 1, { w: 1.5 }); s.line(xr + 30, y1, xr + 132, y1, { w: 1.5 }); s.line(xr + 30, y2, xr + 132, y2, { w: 1.5 });
  s.dim(xr + 110, y0, xr + 110, y1); s.dim(xr + 110, y1, xr + 110, y2);
  s.text(xr + 140, (y0 + y1) / 2 + 18, '3.5 m', 58); s.text(xr + 140, (y1 + y2) / 2 + 18, '3.5 m', 58);
  s.text(190, 1050, 'fixed bases', 44, { color: PENCIL, rot: -1.2 });
  return paper(s.out, 5);
}

mkdirSync(OUT, { recursive: true });
const svgs = { 'sketch-beam': beam(), 'sketch-frame': frame() };
for (const [name, svg] of Object.entries(svgs)) writeFileSync(resolve(OUT, name + '.svg'), svg);

// PNG: drawn by Chrome at 1600 px wide.
await renderWithChrome(Object.keys(svgs).map(name => [resolve(OUT, name + '.svg'), resolve(OUT, name + '.png')]));
for (const name of Object.keys(svgs)) console.log('wrote docs/demo/' + name + '.svg and .png');
