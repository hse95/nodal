// Draws the two handwritten sketches used by the AI Assistant demos and the model test bench:
//   docs/demo/sketch-beam.svg/.png and docs/demo/sketch-frame.svg/.png
// Every stroke is a hand-drawn line: a little wobble, uneven arrowheads, varied pen pressure. The labels use
// Caveat (SIL Open Font License 1.1, docs/demo/fonts/OFL.txt), embedded in each SVG so it stays editable.
// The output is fixed by the seeds below. Run: node tools/sketches/make-sketches.mjs   (needs Chrome for the PNGs)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = resolve(ROOT, 'docs/demo');
const FONT = readFileSync(resolve(OUT, 'fonts/caveat-latin-500-normal.woff2')).toString('base64');
const W = 1600, H = 1200, PW = 1500, PH = 1110;
const INK = '#23408e', PENCIL = '#4a4f57';

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function sketcher(seed) {
  const r = rng(seed), rr = (a, b) => a + (b - a) * r();
  const out = [];
  /** A smooth path through points (Catmull-Rom as cubic Béziers). */
  const smooth = pts => {
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
  };
  /** Pen pressure: a main stroke and a faint second pass beside it. */
  const ink = (d, w = rr(2.3, 3.2), color = INK) => {
    out.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${w.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity="${rr(0.82, 0.95).toFixed(2)}"/>`);
    out.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${(w * 0.45).toFixed(2)}" stroke-linecap="round" opacity="0.35" transform="translate(${rr(-0.8, 0.8).toFixed(2)} ${rr(-0.8, 0.8).toFixed(2)})"/>`);
  };
  /** A line drawn by hand: slow wobble along it, a little overshoot or shortfall at each end. */
  const line = (x1, y1, x2, y2, o = {}) => {
    const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len, nx = -uy, ny = ux;
    const a = rr(-1, 1) * (o.over ?? 4), b = rr(-1, 1) * (o.over ?? 4) + 2;
    const sx = x1 - ux * a, sy = y1 - uy * a, ex = x2 + ux * b, ey = y2 + uy * b, L = Math.hypot(ex - sx, ey - sy);
    const n = Math.max(3, Math.round(L / 45)), amp = o.wobble ?? Math.min(3.2, 1 + L / 350), ph = rr(0, 6.28), fr = rr(0.8, 1.6);
    const pts = [];
    for (let i = 0; i <= n; i++) { const t = i / n, off = amp * Math.sin(ph + t * Math.PI * fr) + rr(-0.5, 0.5) * amp * 0.5; pts.push([sx + (ex - sx) * t + nx * off, sy + (ey - sy) * t + ny * off]); }
    ink(smooth(pts), o.w, o.color);
  };
  /** An arrow with a slightly uneven head. */
  const arrow = (x1, y1, x2, y2, o = {}) => {
    line(x1, y1, x2, y2, { ...o, over: 2 });
    const ang = Math.atan2(y2 - y1, x2 - x1), hl = o.head ?? rr(15, 21);
    for (const s of [-1, 1]) { const a = ang + Math.PI + s * rr(0.36, 0.55); line(x2, y2, x2 + hl * rr(0.85, 1.15) * Math.cos(a), y2 + hl * rr(0.85, 1.15) * Math.sin(a), { over: 1.5, wobble: 0.6, w: o.w }); }
  };
  const circle = (cx, cy, rad) => {
    const pts = [], st = rr(0, 6.28), n = 14;
    for (let i = 0; i <= n + 1; i++) { const t = st + (i / n) * Math.PI * 2 * 1.04, k = rad * rr(0.93, 1.07); pts.push([cx + k * Math.cos(t), cy + k * Math.sin(t)]); }
    ink(smooth(pts), rr(2, 2.6));
  };
  /** A ground line with short hatching underneath. */
  const ground = (x1, x2, y) => { line(x1, y, x2, y, { w: 2.6 }); for (let x = x1 + 8; x < x2 - 2; x += rr(13, 17)) line(x, y + 3, x - 13, y + 17, { over: 1, wobble: 0.4, w: 1.8 }); };
  /** A wavy line along the top of a distributed load. */
  const wavy = (x1, x2, y) => {
    const pts = [], n = Math.round((x2 - x1) / 18), ph = rr(0, 6.28);
    for (let i = 0; i <= n; i++) { const t = i / n; pts.push([x1 + (x2 - x1) * t + rr(-1, 1), y + 5 * Math.sin(ph + t * (x2 - x1) / 38) + rr(-1.2, 1.2)]); }
    ink(smooth(pts), rr(2.2, 2.8));
  };
  const udl = (x1, x2, yTop, yBot, count) => { wavy(x1, x2, yTop); for (let i = 0; i < count; i++) { const x = x1 + 8 + (x2 - x1 - 16) * i / (count - 1) + rr(-3, 3); arrow(x, yTop + rr(2, 6), x + rr(-2, 2), yBot - rr(0, 3), { head: rr(12, 16), w: rr(2, 2.6) }); } };
  const text = (x, y, s, size = 54, o = {}) => out.push(`<text x="${x}" y="${y}" font-family="Caveat" font-weight="500" font-size="${size}" fill="${o.color ?? INK}" transform="rotate(${(o.rot ?? rr(-2.2, 2.2)).toFixed(2)} ${x} ${y})" opacity="0.92"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}>${s}</text>`);
  /** A dimension line with slanted ticks and end extensions. */
  const dim = (x1, y1, x2, y2) => { line(x1, y1, x2, y2, { w: 1.9 }); for (const [x, y] of [[x1, y1], [x2, y2]]) line(x - 9, y + 9, x + 9, y - 9, { over: 1, wobble: 0.3, w: 2.1 }); };
  return { line, arrow, circle, ground, wavy, udl, text, dim, rr, out };
}

function paper(content, seed) {
  const r = rng(seed * 7 + 1), tilt = (-1.1 - r() * 0.6).toFixed(2);
  const lines = []; for (let y = 140; y < PH - 20; y += 44) lines.push(`<line x1="0" y1="${y}" x2="${PW}" y2="${y}" stroke="#8fb5de" stroke-width="1.4" opacity="0.55"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<!-- Hand-drawn sketch for the Nodal AI Assistant demos. Edit the strokes or the text freely. Font: Caveat, SIL Open Font License 1.1 (see fonts/OFL.txt). -->
<defs>
  <style>@font-face { font-family: 'Caveat'; font-weight: 500; src: url(data:font/woff2;base64,${FONT}) format('woff2'); }</style>
  <filter id="shadow" x="-5%" y="-5%" width="115%" height="115%"><feGaussianBlur in="SourceAlpha" stdDeviation="14"/><feOffset dx="16" dy="18"/><feComponentTransfer><feFuncA type="linear" slope="0.38"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${seed}"/><feColorMatrix values="0 0 0 0 0.35  0 0 0 0 0.32  0 0 0 0 0.26  0 0 0 0.09 0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
  <linearGradient id="light" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.35"/><stop offset="0.55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#5a4a30" stop-opacity="0.10"/></linearGradient>
</defs>
<rect width="${W}" height="${H}" fill="#b9ad9b"/>
<g transform="translate(${(W - PW) / 2 - 10} ${(H - PH) / 2 - 12}) rotate(${tilt} ${PW / 2} ${PH / 2})">
  <rect width="${PW}" height="${PH}" fill="#f6f2e6" filter="url(#shadow)"/>
  ${lines.join('\n  ')}
  <line x1="138" y1="0" x2="138" y2="${PH}" stroke="#e39a9a" stroke-width="1.6" opacity="0.6"/>
  ${content.join('\n  ')}
  <rect width="${PW}" height="${PH}" fill="url(#light)"/>
  <rect width="${PW}" height="${PH}" fill="#fff" filter="url(#grain)" opacity="0.9"/>
</g>
</svg>`;
}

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
const { chromium } = await import('playwright');
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL ?? 'chrome' }).catch(() => chromium.launch());
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
for (const name of Object.keys(svgs)) {
  await page.goto('file://' + resolve(OUT, name + '.svg'));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(150);
  await page.screenshot({ path: resolve(OUT, name + '.png') });
  console.log('wrote docs/demo/' + name + '.svg and .png');
}
await browser.close();
