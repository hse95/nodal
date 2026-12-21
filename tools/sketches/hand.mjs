// The hand-drawing kit shared by the sketch generators (make-sketches.mjs, random-sketches.mjs): a seeded random
// number generator, a sketcher that draws wobbly ink lines, uneven arrowheads and handwritten labels, and the sheet
// of paper (lined, tilted, with grain and a shadow) the strokes are drawn on. The labels use Caveat (SIL Open Font
// License 1.1, docs/demo/fonts/OFL.txt), embedded in each SVG so the text stays editable. MIT license, like Nodal.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const FONT = readFileSync(resolve(ROOT, 'docs/demo/fonts/caveat-latin-500-normal.woff2')).toString('base64');
export const W = 1600, H = 1200, PW = 1500, PH = 1110;
export const INK = '#23408e', PENCIL = '#4a4f57';

/** A small seeded generator (mulberry32): the same seed always gives the same numbers in [0, 1). */
export function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Advance widths of Caveat 500 per 1000 px of font size, for the characters below (measured in Chrome). */
const GLYPHS = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~–°×≈·';
const ADVANCE = [242, 210, 237, 559, 450, 600, 564, 117, 330, 330, 363, 446, 198, 326, 198, 330, 450, 450, 450, 450, 450, 445, 457, 449, 450, 446, 198, 198, 446, 446, 446, 374, 643, 505, 521, 474, 581, 531, 458, 489, 567, 403, 309, 501, 426, 723, 606, 499, 465, 499, 539, 489, 458, 482, 490, 720, 524, 504, 522, 330, 330, 330, 446, 446, 353, 440, 438, 358, 396, 328, 294, 358, 467, 190, 207, 368, 172, 563, 453, 356, 378, 377, 360, 344, 331, 370, 331, 517, 343, 341, 315, 330, 330, 330, 446, 446, 283, 446, 549, 187];
/** Width in px of a label in Caveat at the given font size; ascent and descent of digits and capitals are about 0.72 and 0.25 of the size. */
export function textWidth(s, size) { let w = 0; for (const ch of s) { const i = GLYPHS.indexOf(ch); w += i >= 0 ? ADVANCE[i] : 500; } return w * size / 1000; }

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A pen. Options: ink (the default color), weight (a factor on every stroke width), onLine(x1, y1, x2, y2) and
 * onBox(x0, y0, x1, y1), called with the geometry of every stroke so a layout can check what it covers.
 */
export function sketcher(seed, opt = {}) {
  const r = rng(seed), rr = (a, b) => a + (b - a) * r();
  const out = [], INKC = opt.ink ?? INK, K = opt.weight ?? 1, onLine = opt.onLine ?? (() => {}), onBox = opt.onBox ?? (() => {});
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
  const ink = (d, w = rr(2.3, 3.2), color = INKC) => {
    w *= K;
    out.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${w.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity="${rr(0.82, 0.95).toFixed(2)}"/>`);
    out.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${(w * 0.45).toFixed(2)}" stroke-linecap="round" opacity="0.35" transform="translate(${rr(-0.8, 0.8).toFixed(2)} ${rr(-0.8, 0.8).toFixed(2)})"/>`);
  };
  /** A line drawn by hand: slow wobble along it, a little overshoot or shortfall at each end. */
  const line = (x1, y1, x2, y2, o = {}) => {
    onLine(x1, y1, x2, y2);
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
    for (const s of [-1, 1]) { const a = ang + Math.PI + s * rr(0.36, 0.55); line(x2, y2, x2 + hl * rr(0.85, 1.15) * Math.cos(a), y2 + hl * rr(0.85, 1.15) * Math.sin(a), { over: 1.5, wobble: 0.6, w: o.w, color: o.color }); }
  };
  const circle = (cx, cy, rad, o = {}) => {
    onBox(cx - rad - 2, cy - rad - 2, cx + rad + 2, cy + rad + 2);
    const pts = [], st = rr(0, 6.28), n = 14;
    for (let i = 0; i <= n + 1; i++) { const t = st + (i / n) * Math.PI * 2 * 1.04, k = rad * rr(0.93, 1.07); pts.push([cx + k * Math.cos(t), cy + k * Math.sin(t)]); }
    ink(smooth(pts), rr(2, 2.6), o.color);
  };
  /** A ground line with short hatching underneath. */
  const ground = (x1, x2, y, o = {}) => { line(x1, y, x2, y, { w: 2.6, color: o.color }); for (let x = x1 + 8; x < x2 - 2; x += rr(13, 17)) line(x, y + 3, x - 13, y + 17, { over: 1, wobble: 0.4, w: 1.8, color: o.color }); };
  /** A wavy line along the top of a distributed load. */
  const wavy = (x1, x2, y, o = {}) => {
    onBox(x1 - 2, y - 8, x2 + 2, y + 8);
    const pts = [], n = Math.round((x2 - x1) / 18), ph = rr(0, 6.28);
    for (let i = 0; i <= n; i++) { const t = i / n; pts.push([x1 + (x2 - x1) * t + rr(-1, 1), y + 5 * Math.sin(ph + t * (x2 - x1) / 38) + rr(-1.2, 1.2)]); }
    ink(smooth(pts), rr(2.2, 2.8), o.color);
  };
  const udl = (x1, x2, yTop, yBot, count, o = {}) => { wavy(x1, x2, yTop, o); for (let i = 0; i < count; i++) { const x = x1 + 8 + (x2 - x1 - 16) * i / (count - 1) + rr(-3, 3); if (o.skip?.(x)) continue; arrow(x, yTop + rr(2, 6), x + rr(-2, 2), yBot - rr(0, 3), { head: rr(12, 16), w: rr(2, 2.6), color: o.color }); } };
  const text = (x, y, s, size = 54, o = {}) => out.push(`<text x="${x}" y="${y}" font-family="Caveat" font-weight="500" font-size="${size}" fill="${o.color ?? INKC}" transform="rotate(${(o.rot ?? rr(-2.2, 2.2)).toFixed(2)} ${x} ${y})" opacity="0.92"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}>${esc(s)}</text>`);
  /** A dimension line with slanted ticks and end extensions. */
  const dim = (x1, y1, x2, y2, o = {}) => { line(x1, y1, x2, y2, { w: 1.9, color: o.color }); for (const [x, y] of [[x1, y1], [x2, y2]]) line(x - 9, y + 9, x + 9, y - 9, { over: 1, wobble: 0.3, w: 2.1, color: o.color }); };
  return { line, arrow, circle, ground, wavy, udl, text, dim, rr, out };
}

/**
 * The sheet of paper. Options (each has the look of the two demo sketches as its default): tilt (degrees),
 * offset [x, y], ruling ('lined', 'grid' or 'plain'), desk (background color), comment, and inner (an SVG
 * transform for the drawing on the sheet, such as a small rotation).
 */
export function paper(content, seed, o = {}) {
  const r = rng(seed * 7 + 1), tilt = (o.tilt ?? (-1.1 - r() * 0.6)).toFixed(2);
  const ruling = o.ruling ?? 'lined', lines = [];
  if (ruling === 'lined') {
    for (let y = 140; y < PH - 20; y += 44) lines.push(`<line x1="0" y1="${y}" x2="${PW}" y2="${y}" stroke="#8fb5de" stroke-width="1.4" opacity="0.55"/>`);
  } else if (ruling === 'grid') {
    for (let y = 30; y < PH; y += 40) lines.push(`<line x1="0" y1="${y}" x2="${PW}" y2="${y}" stroke="#9cc7a4" stroke-width="${(y - 30) % 200 ? 1 : 1.8}" opacity="0.5"/>`);
    for (let x = 30; x < PW; x += 40) lines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${PH}" stroke="#9cc7a4" stroke-width="${(x - 30) % 200 ? 1 : 1.8}" opacity="0.5"/>`);
  }
  const [ox, oy] = o.offset ?? [(W - PW) / 2 - 10, (H - PH) / 2 - 12];
  const margin = ruling === 'lined' ? `\n  <line x1="138" y1="0" x2="138" y2="${PH}" stroke="#e39a9a" stroke-width="1.6" opacity="0.6"/>` : '';
  const body = o.inner ? `<g transform="${o.inner}">\n  ${content.join('\n  ')}\n  </g>` : content.join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<!-- ${o.comment ?? 'Hand-drawn sketch for the Nodal AI Assistant demos. Edit the strokes or the text freely. Font: Caveat, SIL Open Font License 1.1 (see fonts/OFL.txt).'} -->
<defs>
  <style>@font-face { font-family: 'Caveat'; font-weight: 500; src: url(data:font/woff2;base64,${FONT}) format('woff2'); }</style>
  <filter id="shadow" x="-5%" y="-5%" width="115%" height="115%"><feGaussianBlur in="SourceAlpha" stdDeviation="14"/><feOffset dx="16" dy="18"/><feComponentTransfer><feFuncA type="linear" slope="0.38"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${seed}"/><feColorMatrix values="0 0 0 0 0.35  0 0 0 0 0.32  0 0 0 0 0.26  0 0 0 0.09 0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
  <linearGradient id="light" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.35"/><stop offset="0.55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#5a4a30" stop-opacity="0.10"/></linearGradient>
</defs>
<rect width="${W}" height="${H}" fill="${o.desk ?? '#b9ad9b'}"/>
<g transform="translate(${ox} ${oy}) rotate(${tilt} ${PW / 2} ${PH / 2})">
  <rect width="${PW}" height="${PH}" fill="#f6f2e6" filter="url(#shadow)"/>
  ${lines.join('\n  ')}${margin}
  ${body}
  <rect width="${PW}" height="${PH}" fill="url(#light)"/>
  <rect width="${PW}" height="${PH}" fill="#fff" filter="url(#grain)" opacity="0.9"/>
</g>
</svg>`;
}

/** Draw SVG files with Chrome: shots is a list of [svgPath, pngOrJpgPath, options]. Options: { width, height, quality }. */
export async function renderWithChrome(shots) {
  const { chromium } = await import(resolve(ROOT, 'node_modules/playwright/index.mjs'));
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL ?? 'chrome', args: ['--no-sandbox'] }).catch(() => chromium.launch({ args: ['--no-sandbox'] }));
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  let conv = null;
  try {
    for (const [svg, outPath, opt = {}] of shots) {
      await page.goto('file://' + svg);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);
      if (!opt.width) { await page.screenshot({ path: outPath }); continue; }
      // Downscale in the page (Chrome's own resampling) and save as JPEG.
      const png = (await page.screenshot({ type: 'png' })).toString('base64');
      conv ??= await browser.newPage();
      const data = await conv.evaluate(async ({ png, w, h, q }) => {
        const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode();
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
        return c.toDataURL('image/jpeg', q).split(',')[1];
      }, { png, w: opt.width, h: opt.height, q: (opt.quality ?? 85) / 100 });
      writeFileSync(outPath, Buffer.from(data, 'base64'));
    }
  } finally { await browser.close(); }
}
