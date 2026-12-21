// Random hand-drawn structural sketches with known answers, to measure and tune how well a small model (Gemini Nano
// in Chrome) reads a sketch into the AI Assistant's basic form (src/ai/basic/form.ts).
//
// Run:  node tools/sketches/random-sketches.mjs --out <dir> --seeds 1-40        (also "--seeds 1,5,9-12"; add
//       --svg-only to skip the images). For each seed it writes <dir>/<id>.svg, <dir>/<id>.jpg (Chrome draws the SVG
//       at 1600 x 1200, saved as a JPEG of 1200 x 900 at quality 85) and, for all seeds, <dir>/cases.json:
//       [{ id, image: '<id>.jpg', kind, truth, note }]. The same seed always gives the same sketch.
//
// The truth is the correct form in SI units (m, kN, kN/m). Sketches in US units (about 15%) are converted with
// 1 ft = 0.3048 m, 1 kip = 4.44822 kN, 1 kip/ft = 14.5939 kN/m and rounded to 3 decimals. Fields that do not apply
// are 0, 'none', 'unspecified' or []. Conventions:
//   - supports: pin_roller (a pin and a roller, or "simply supported"), pinned_pinned, fixed_fixed, fixed_pinned
//     (fixed at the LEFT end, pin or roller at the right), pinned_fixed (fixed at the RIGHT end), fixed_free
//     (cantilever), fixed_bases / pinned_bases (frames), other (continuous beams: a pin and rollers).
//   - a beam's point load position is measured from the LEFT end; a cantilever's from the FIXED end, which is drawn
//     on the left in about 80% of the cantilevers and on the right in the others.
//   - frames: equal bays, equal stories, the same uniform load on every beam or none; a sideways load's position is
//     the height of the floor where it acts.
//   - trusses: length_m is the span; supports pin_roller; truss_type is the pattern drawn (written or not).
//   - continuous beams: spans and span_m (equal spans), supports 'other', length_m 0.
//   - material is set only when it is written on the sketch; titles, notes ("find M max", "E = 200 GPa") and
//     letters at the supports are distractors.
// The drawing kit (pen, paper, font) is in hand.mjs. Font: Caveat, SIL Open Font License 1.1 (docs/demo/fonts/OFL.txt).
// MIT license, like Nodal.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { rng, sketcher, paper, textWidth, renderWithChrome, W, H, PW, PH } from './hand.mjs';

const FT = 0.3048, KIP = 4.44822, KLF = 14.5939;
const r3 = x => Math.round(x * 1000) / 1000;
const num = v => String(+(+v).toFixed(3));
const frac = x => x - Math.floor(x);
const SAFE = { x0: 168, y0: 52, x1: 1442, y1: 1062 };

function chooser(r) {
  const c = {
    r, uni: (a, b) => a + (b - a) * r(), int: (a, b) => a + Math.floor(r() * (b - a + 1)), chance: p => r() < p,
    pick: arr => arr[Math.floor(r() * arr.length)],
    wpick: obj => { const e = Object.entries(obj), t = e.reduce((s, [, w]) => s + w, 0); let u = r() * t; for (const [k, w] of e) { u -= w; if (u < 0) return k; } return e[e.length - 1][0]; },
    shuffle: arr => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; },
  };
  return c;
}

// ---- geometry checks ----------------------------------------------------------------------------------------
/** Does the segment cross the box (Liang-Barsky clipping)? */
function segHitsBox([x1, y1, x2, y2], [bx0, by0, bx1, by1]) {
  let t0 = 0, t1 = 1; const dx = x2 - x1, dy = y2 - y1;
  for (const [p, q] of [[-dx, x1 - bx0], [dx, bx1 - x1], [-dy, y1 - by0], [dy, by1 - y1]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
const boxHit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const grow = (b, p, q = p) => [b[0] - p, b[1] - q, b[2] + p, b[3] + q];
const ptSeg = (px, py, [x1, y1, x2, y2]) => { const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2)); return Math.hypot(px - x1 - t * dx, py - y1 - t * dy); };
/** Shortest distance between a box and a segment. */
function boxSegDist(b, sg) {
  if (segHitsBox(sg, b)) return 0;
  const corners = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]], cl = (v, a, c) => Math.max(a, Math.min(c, v));
  return Math.min(...corners.map(([x, y]) => ptSeg(x, y, sg)), ...[[sg[0], sg[1]], [sg[2], sg[3]]].map(([x, y]) => Math.hypot(x - cl(x, b[0], b[2]), y - cl(y, b[1], b[3]))));
}
/** Baseline of a label written just above a line at y, or just below it. */
const above = (y, size, gap = 0) => y - 0.27 * size - 16 - gap;
const below = (y, size, gap = 0) => y + 0.74 * size + 18 + gap;

/** One sketch being drawn: the pen, plus the geometry of every stroke and label so labels never overlap anything. */
class Scene {
  constructor(seed, C, style) {
    this.C = C; this.style = style; this.segs = []; this.shapes = []; this.texts = []; this.queue = []; this.ok = true;
    this.s = sketcher(seed, {
      ink: style.ink, weight: style.weight,
      onLine: (x1, y1, x2, y2) => this.segs.push([x1, y1, x2, y2]),
      onBox: (a, b, c, d) => this.shapes.push([a, b, c, d]),
    });
  }
  box(x, y, str, size, anchor = 'start', rot = 0) {
    const w = textWidth(str, size), x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
    const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const pts = [[x0, y - 0.74 * size], [x0 + w, y - 0.74 * size], [x0 + w, y + 0.27 * size], [x0, y + 0.27 * size]].map(([px, py]) => [x + (px - x) * c - (py - y) * s, y + (px - x) * s + (py - y) * c]);
    return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
  }
  /** A label's box is free: inside the sheet, clear of every label (26 px across, 10 px up and down) and every stroke (6 px).
   *  Extras (titles, notes) keep further away and stay off the structure itself. */
  fits(b, extra = false) {
    if (b[0] < SAFE.x0 || b[1] < SAFE.y0 || b[2] > SAFE.x1 || b[3] > SAFE.y1) return false;
    if (this.texts.some(t => boxHit(grow(t, extra ? 90 : 26, extra ? 30 : 10), b))) return false;
    const g = grow(b, extra ? 28 : 6);
    if (this.segs.some(sg => segHitsBox(sg, g))) return false;
    if (extra && this.geom && boxHit(grow(this.geom, 60, 40), b)) return false;
    return !this.shapes.some(sh => boxHit(grow(sh, extra ? 24 : 4), b));
  }
  /** The box around every stroke and label so far: the structure, kept free of titles and notes. */
  freeze() { const xs = [...this.segs.flatMap(s => [s[0], s[2]]), ...this.texts.flatMap(t => [t[0], t[2]])], ys = [...this.segs.flatMap(s => [s[1], s[3]]), ...this.texts.flatMap(t => [t[1], t[3]])]; this.geom = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
  /** The first candidate [x, y, anchor] where a label fits, or null. */
  find(str, size, cands, o = {}) {
    for (const [x, y, anchor = 'start'] of cands) {
      const rot = o.rot ?? this.C.uni(-2, 2), b = this.box(x, y, str, size, anchor, rot);
      if (this.fits(b) && (!o.check || o.check(b))) return { str, size, x, y, anchor, rot, b, color: o.color };
    }
    return null;
  }
  write(f) { this.s.text(+f.x.toFixed(1), +f.y.toFixed(1), f.str, +f.size.toFixed(1), { anchor: f.anchor === 'start' ? undefined : f.anchor, color: f.color, rot: f.rot }); this.texts.push(f.b); }
  /** Write a label at the first candidate where it fits. Returns false if none does. */
  label(str, size, cands, o = {}) {
    const f = this.find(str, size, cands, o);
    if (f) { this.write(f); return true; }
    if (o.essential !== false) this.ok = false;
    return false;
  }
  /** Several lines of text one under the other, at the first candidate where all fit. */
  block(lines, size, cands, o = {}) {
    for (const [x, y, anchor = 'start'] of cands) {
      const rot = o.rot ?? this.C.uni(-2.5, 1.5), dy = size * 1.18;
      const boxes = lines.map((l, i) => this.box(x + i * dy * Math.sin(-rot * Math.PI / 180), y + i * dy, l, size, anchor, rot));
      if (!boxes.every(b => this.fits(b, o.extra))) continue;
      if (boxes.some((b, i) => boxes.some((b2, j) => j !== i && boxHit(grow(b, 2), b2) && Math.abs(i - j) > 1))) continue;
      lines.forEach((l, i) => this.s.text(+(x + i * dy * Math.sin(-rot * Math.PI / 180)).toFixed(1), +(y + i * dy).toFixed(1), l, +size.toFixed(1), { anchor: anchor === 'start' ? undefined : anchor, color: o.color, rot }));
      this.texts.push(...boxes);
      if (o.underline) {
        const b = boxes[boxes.length - 1], yU = b[3] + 4;
        const seg = [b[0] + 2, yU, b[2] + 6, yU - 3];
        if (!this.texts.slice(0, -boxes.length).some(t => segHitsBox(seg, grow(t, 6)))) { this.s.line(seg[0], seg[1], seg[2], seg[3], { w: 1.9, wobble: 1.1, color: o.color }); this.texts.push([b[0], yU - 6, b[2] + 8, yU + 4]); }
      }
      return true;
    }
    if (o.essential !== false) this.ok = false;
    return false;
  }
  /** Labels are written after all the strokes: queue them now, write them in order with flush(). */
  later(fn) { this.queue.push(fn); }
  flush() { for (const fn of this.queue) fn(); this.queue = []; }
  geometryInside() { return this.segs.every(([x1, y1, x2, y2]) => Math.min(x1, x2) >= SAFE.x0 - 4 && Math.max(x1, x2) <= SAFE.x1 + 4 && Math.min(y1, y2) >= SAFE.y0 - 4 && Math.max(y1, y2) <= SAFE.y1 + 4); }
}

// ---- units and labels --------------------------------------------------------------------------------------
function units(C, us) {
  const lenStyle = us ? C.pick(['ft', 'prime', 'tightft']) : C.wpick({ plain: 5, tight: 2, decimal: 1 });
  const L = v => us ? (lenStyle === 'ft' ? `${num(v)} ft` : lenStyle === 'prime' ? `${num(v)}'` : `${num(v)}ft`)
    : (lenStyle === 'plain' ? `${num(v)} m` : lenStyle === 'tight' ? `${num(v)}m` : `${Number.isInteger(v) ? v.toFixed(1) : num(v)} m`);
  const total = (v, o = {}) => { const p = o.prefix ?? C.wpick({ none: 6, L: 2, span: 1 }); return p === 'L' ? `L = ${L(v)}` : p === 'span' ? `span ${L(v)}` : L(v); };
  const wStyle = C.pick(us ? ['a', 'b', 'c', 'd', 'e'] : ['a', 'b', 'c', 'd', 'b']);
  const Wl = (v, o = {}) => us ? ({ a: `${num(v)} k/ft`, b: `${num(v)} kip/ft`, c: `w = ${num(v)} k/ft`, d: `w = ${num(v)} kip/ft`, e: `w=${num(v)}k/ft` })[o.short ? (wStyle === 'b' || wStyle === 'd' ? 'b' : 'a') : wStyle]
    : ({ a: `${num(v)} kN/m`, b: `w = ${num(v)} kN/m`, c: `w=${num(v)}kN/m`, d: `q = ${num(v)} kN/m` })[o.short ? 'a' : wStyle];
  const pStyle = C.pick(['a', 'b', 'c', 'd']);
  const P = (v, i = 0, n = 1) => {
    const name = n > 1 ? `P${i + 1}` : 'P';
    return us ? ({ a: `${num(v)} k`, b: `${num(v)} kips`, c: `${name} = ${num(v)} k`, d: `${name} = ${num(v)} kips` })[pStyle]
      : ({ a: `${num(v)} kN`, b: `${name} = ${num(v)} kN`, c: `${name}=${num(v)}kN`, d: `${num(v)}kN` })[pStyle];
  };
  const S = v => us ? C.pick([`${num(v)} k`, `${num(v)} kips`]) : C.pick([`${num(v)} kN`, `${num(v)}kN`, `${num(v)} kN`]);
  return {
    us, L, total, W: Wl, P, S,
    toLen: v => r3(us ? v * FT : v), toForce: v => r3(us ? v * KIP : v), toLine: v => r3(us ? v * KLF : v),
    beamLen: () => us ? C.int(10, 38) : C.pick([3, 3.5, 4, 4.5, 5, 5.5, 6, 6, 6.5, 7, 7.5, 8, 8, 9, 9.5, 10, 10.5, 11, 12]),
    cantLen: () => us ? C.int(6, 16) : C.pick([2, 2.5, 3, 3, 3.5, 4, 4.5, 5, 5.5, 6]),
    udl: () => us ? C.pick([0.5, 0.75, 1, 1.25, 1.5, 2, 2, 2.5, 3, 3.5, 4]) : C.pick([2, 3, 4, 5, 6, 8, 10, 12, 12.5, 15, 16, 18, 20, 24, 25, 30, 35, 40, 45, 50, 60]),
    point: () => us ? C.pick([2, 3, 4, 5, 6, 7.5, 8, 10, 12]) : C.pick([5, 8, 10, 12, 15, 18, 20, 24, 25, 30, 35, 40, 45, 50, 60]),
    step: us ? 1 : 0.5,
  };
}

const PALETTE = { blue: ['#23408e', '#1f3c86', '#2a4a9c', '#1b3570'], black: ['#1e1f24', '#2a2a30', '#202428'] };
const PENCILS = ['#4a4f57', '#5b5f66', '#55585e'];

// ---- symbols -----------------------------------------------------------------------------------------------
function beamBody(sc, xa, xb, y, st) {
  const { s } = sc;
  if (st.double) { const h = st.depth; s.line(xa, y, xb, y, { w: 3.2 }); s.line(xa + 2, y + h, xb - 1, y + h + 1, { w: 3 }); s.line(xa, y - 2, xa + 1, y + h + 1); s.line(xb, y, xb - 1, y + h + 1); return y + h; }
  s.line(xa, y, xb, y, { w: st.single }); return y + 2;
}
function pin(sc, x, yb) {
  const { s, C } = sc, ht = C.uni(46, 58), hb = C.uni(30, 38);
  s.line(x, yb + 2, x - hb, yb + ht); s.line(x, yb + 2, x + hb, yb + ht); s.line(x - hb - 4, yb + ht, x + hb + 4, yb + ht);
  s.ground(x - hb - 20, x + hb + 20, yb + ht + 4);
  return { bottom: yb + ht + 22, half: hb + 22 };
}
function roller(sc, x, yb, circles = 2) {
  const { s, C } = sc, ht = C.uni(40, 50), hb = C.uni(28, 36);
  s.line(x, yb + 2, x - hb, yb + ht); s.line(x, yb + 2, x + hb, yb + ht); s.line(x - hb - 4, yb + ht, x + hb + 4, yb + ht);
  let gy;
  if (circles === 2) { const rad = C.uni(8, 10); s.circle(x - hb * 0.5, yb + ht + rad + 1, rad); s.circle(x + hb * 0.5, yb + ht + rad + 1, rad); gy = yb + ht + 2 * rad + 3; }
  else { const rad = C.uni(10, 12); s.circle(x, yb + ht + rad + 1, rad); gy = yb + ht + 2 * rad + 3; }
  if (C.chance(0.7)) { s.ground(x - hb - 20, x + hb + 20, gy); return { bottom: gy + 18, half: hb + 22 }; }
  s.line(x - hb - 22, gy, x + hb + 22, gy, { w: 2.6 }); return { bottom: gy + 3, half: hb + 24 };
}
/** A fixed end: a wall with hatching on the outside (side -1: the wall is on the left of the beam). */
function wall(sc, x, y1, y2, side) {
  const { s, C } = sc;
  s.line(x, y1, x, y2, { w: 3.3 });
  for (let yy = y1 + 9; yy < y2 - 2; yy += C.uni(13, 17)) s.line(x + side * 3, yy, x + side * 19, yy - 14, { over: 1, wobble: 0.4, w: 1.8 });
  return { top: y1 - 15, bottom: y2 + 3 };
}
/** A dimension line through xs (ticks at each), extension lines from extTop[i] down, a label under each segment. */
function dimRow(sc, xs, y, labels, size, extTop) {
  const { s } = sc;
  s.line(xs[0], y, xs[xs.length - 1], y, { w: 1.9 });
  xs.forEach((x, i) => { s.line(x - 9, y + 9, x + 9, y - 9, { over: 1, wobble: 0.3, w: 2.1 }); const t = extTop?.[i] ?? y - 42; if (t < y - 10) s.line(x + sc.C.uni(-1, 1), t, x, y + 15, { w: 1.5, over: 1 }); });
  const base = below(y, size, 2);
  labels.forEach((lab, i) => {
    if (lab == null) return;
    const [a, b] = Array.isArray(lab.span) ? lab.span : [xs[i], xs[i + 1]], mid = (a + b) / 2, str = lab.text ?? lab;
    if (textWidth(str, size) + 14 > b - a && !lab.wide) { sc.ok = false; return; }
    sc.later(() => sc.label(str, size, [[mid, base, 'middle'], [mid + 8, base + 4, 'middle'], [mid - 8, base + 6, 'middle']]));
  });
  return base + 0.27 * size;
}
function pointArrow(sc, x, yTip, len, color) {
  const { s, C } = sc; const x0 = x + C.uni(-3, 3);
  s.arrow(x0, yTip - len, x, yTip, { w: C.uni(2.8, 3.4), color, head: C.uni(17, 23) });
  return { tailX: x0, tailY: yTip - len };
}
function pointLabelCands(sc, tx, ty, size) {
  const up = above(ty, size), c = [[tx, up, 'middle'], [tx + 14, ty + 0.3 * size, 'start'], [tx - 14, ty + 0.3 * size, 'end'], [tx + 24, up, 'middle'], [tx - 24, up, 'middle'], [tx + 14, ty + 0.3 * size + 30, 'start'], [tx - 14, ty + 0.3 * size + 30, 'end']];
  return sc.C.chance(0.65) ? c : [c[1], c[0], ...c.slice(2)];
}
/** Point-load labels must sit clearly nearer their own arrow than any other one. */
function ownArrow(arrows, i) {
  return b => { const own = boxSegDist(b, arrows[i]); return arrows.every((a, j) => j === i || boxSegDist(b, a) > 2 * own + 30); };
}

// ---- the five kinds ----------------------------------------------------------------------------------------
const MAT = {
  steel: { beam: ['steel', 'steel beam', 'W-section', 'steel W-section', 'steel, W-section'], frame: ['steel frame', 'steel', 'W-sections'], truss: ['steel truss', 'steel'] },
  concrete: { beam: ['concrete', 'RC beam', 'reinforced concrete', 'concrete beam'], frame: ['RC frame', 'concrete frame', 'concrete'], truss: ['concrete'] },
  timber: { beam: ['timber', 'timber beam', 'glulam timber', 'wood (timber)'], frame: ['timber frame', 'timber'], truss: ['timber truss', 'timber'] },
};
const EMOD = { steel: ['E = 200 GPa', 'E = 29000 ksi'], concrete: ['E = 30 GPa', 'E = 4000 ksi'], timber: ['E = 11 GPa', 'E = 1600 ksi'] };
const NOTES = {
  beam: ['find M max', 'draw SFD + BMD', 'check deflection', 'find reactions', 'EI = const.', 'find V and M', 'max deflection?'],
  frame: ['find reactions', 'find drift', 'draw BMD', 'EI = const.', 'find M at joints'],
  truss: ['find member forces', 'find all bar forces', 'method of joints', 'find reactions'],
};
const TITLES = {
  beam: ['HW 3 – Prob. 2', 'Beam ABC', 'Ex. 4.7', 'Prob. 6-12', 'Example 2', 'Q3', 'HW 5 #4', 'Problem 3.4', 'Quiz 2', 'Ex. 9.1'],
  frame: ['HW 3 – Prob. 2', 'Frame 1', 'Ex. 4.7', 'Prob. 7-3', 'Example 5', 'Q2', 'HW 6 #1', 'Problem 8.2'],
  truss: ['HW 3 – Prob. 2', 'Truss T1', 'Ex. 4.7', 'Prob. 3-8', 'Example 3', 'Q4', 'HW 2 #5'],
};

/** Simple beams, cantilevers and continuous beams. */
function beamLike(sc, kind, U, st) {
  const { s, C } = sc, notes = [], sz = st.size;
  const truth = {};
  let n = 1, L, spanLen = 0, supports;
  if (kind === 'continuous_beam') { n = +C.wpick({ 2: 3, 3: 5, 4: 2 }); spanLen = U.us ? C.pick([10, 12, 14, 15, 16, 18, 20, 24]) : C.pick([3, 3.5, 4, 4.5, 5, 5, 6, 6, 6.5, 7, 7.5, 8]); L = n * spanLen; }
  else if (kind === 'cantilever') L = U.cantLen(); else L = U.beamLen();
  // supports
  // Simple beams: the supports follow the seed evenly (half pin and roller, one eighth each of the others), so every
  // run of seeds has each kind of end. One random number is still drawn here so the rest of the sketch is unchanged.
  if (kind === 'simple_beam') { C.r(); const u = frac(st.seed * 0.7182818284590452 + 0.34); supports = [['pin_roller', 0.5], ['pinned_pinned', 0.625], ['fixed_fixed', 0.75], ['fixed_pinned', 0.875], ['pinned_fixed', 1]].find(([, c]) => u < c)[0]; }
  else if (kind === 'cantilever') supports = 'fixed_free'; else supports = 'other';
  const fixedRight = kind === 'cantilever' ? frac(st.seed * 0.3247179572447460 + 0.7) < 0.2 : false;
  // loads
  let udl = 0; const pts = []; // pts: [{ v, a }] a from the left end of the drawing, in sketch units
  const step = U.step, grid = a => Math.round(a / step) * step;
  if (kind === 'simple_beam') {
    const lk = C.wpick({ udl: 35, one: 30, two: 12, both: 23 });
    if (lk === 'udl' || lk === 'both') udl = U.udl();
    const np = lk === 'one' || lk === 'both' ? 1 : lk === 'two' ? 2 : 0;
    const m = Math.max(U.us ? 3 : 1, L * 0.18);
    if (np === 1) pts.push({ v: U.point(), a: C.chance(0.3) && Number.isInteger(L / step / 2) ? L / 2 : grid(C.uni(m, L - m)) });
    if (np === 2) { const a1 = grid(C.uni(m, L / 2 - m * 0.3)), a2 = grid(C.uni(Math.max(a1 + m, L / 2 + m * 0.3), L - m)); const v = U.point(); pts.push({ v, a: a1 }, { v: C.chance(0.4) ? v : U.point(), a: a2 }); }
  } else if (kind === 'cantilever') {
    // A cantilever fixed on the right always carries a point load: its position, from the fixed end, is the point of it.
    const lk = C.wpick(fixedRight ? { tip: 40, both: 20, inner: 28, two: 12 } : { tip: 40, udl: 30, both: 15, inner: 10, two: 5 });
    if (lk === 'udl' || lk === 'both') udl = U.udl();
    const m = Math.max(U.us ? 2 : 1, L * 0.25);
    const dist = []; // from the fixed end
    if (lk === 'tip' || lk === 'both') dist.push(L);
    if (lk === 'inner') dist.push(grid(C.uni(m, L - m)));
    if (lk === 'two') dist.push(grid(C.uni(m, L - m)), L);
    for (const d of dist) pts.push({ v: U.point(), a: fixedRight ? L - d : d, d });
  } else {
    udl = U.udl();
    if (C.chance(0.25)) { const k = C.int(0, n - 1); pts.push({ v: U.point(), a: k * spanLen + spanLen / 2, inSpan: k }); }
  }
  if (pts.some(p => !(p.a > 0 && p.a <= L)) || (pts.length === 2 && Math.abs(pts[0].a - pts[1].a) < step)) { sc.ok = false; return null; }

  // drawing: scale, place
  const Lpx = kind === 'cantilever' ? C.uni(560, 900) : kind === 'continuous_beam' ? C.uni(860, 1120) : C.uni(700, 1080);
  const leftRoom = 120, rightRoom = 120;
  const xa = C.uni(SAFE.x0 + leftRoom, Math.max(SAFE.x0 + leftRoom, SAFE.x1 - rightRoom - Lpx)), xb = xa + Lpx;
  const warp = kind === 'continuous_beam' ? 0 : C.uni(-0.06, 0.06);
  const X = a => xa + Lpx * ((a / L) + warp * Math.sin(Math.PI * a / L));
  const y = C.uni(400, 600);
  const yb = beamBody(sc, xa, xb, y, st);
  // supports
  const sup = []; // { x, bottom, half, type }
  const fixedLeft = supports === 'fixed_fixed' || supports === 'fixed_pinned' || (kind === 'cantilever' && !fixedRight);
  const fixedRt = supports === 'fixed_fixed' || supports === 'pinned_fixed' || (kind === 'cantilever' && fixedRight);
  const hw1 = C.uni(48, 72), hw2 = C.uni(48, 72);
  let bottom = yb;
  const add = (x, r, type) => { sup.push({ x, ...r, type }); bottom = Math.max(bottom, r.bottom); };
  if (fixedLeft) { const r = wall(sc, xa, y - hw1, yb + hw2, -1); add(xa, { bottom: r.bottom, half: 26 }, 'fixed'); }
  if (fixedRt) { const r = wall(sc, xb, y - hw1, yb + hw2, 1); add(xb, { bottom: r.bottom, half: 26 }, 'fixed'); }
  const circles = () => (C.chance(0.3) ? 1 : 2);
  if (kind === 'simple_beam') {
    if (supports === 'pin_roller') { const pinLeft = C.chance(0.75); add(xa, pinLeft ? pin(sc, xa, yb) : roller(sc, xa, yb, circles()), pinLeft ? 'pin' : 'roller'); add(xb, pinLeft ? roller(sc, xb, yb, circles()) : pin(sc, xb, yb), pinLeft ? 'roller' : 'pin'); notes.push(pinLeft ? 'pin left, roller right' : 'roller left, pin right'); }
    if (supports === 'pinned_pinned') { add(xa, pin(sc, xa, yb), 'pin'); add(xb, pin(sc, xb, yb), 'pin'); notes.push('pins at both ends'); }
    if (supports === 'fixed_fixed') notes.push('fixed at both ends');
    if (supports === 'fixed_pinned') { const rl = C.chance(0.5); add(xb, rl ? roller(sc, xb, yb, circles()) : pin(sc, xb, yb), rl ? 'roller' : 'pin'); notes.push(`fixed left, ${rl ? 'roller' : 'pin'} right`); }
    if (supports === 'pinned_fixed') { const rl = C.chance(0.5); add(xa, rl ? roller(sc, xa, yb, circles()) : pin(sc, xa, yb), rl ? 'roller' : 'pin'); notes.push(`${rl ? 'roller' : 'pin'} left, fixed right`); }
  }
  const xsSup = [];
  if (kind === 'continuous_beam') {
    const pinAt = C.chance(0.8) ? 0 : C.int(1, n - 1);
    for (let i = 0; i <= n; i++) { const x = xa + Lpx * i / n; xsSup.push(x); add(x, i === pinAt ? pin(sc, x, yb) : roller(sc, x, yb, 2), i === pinAt ? 'pin' : 'roller'); }
    notes.push(`${n} equal spans, pin at support ${pinAt + 1}`);
  }
  // loads
  const loadColor = st.loadColor;
  const ptX = pts.map(p => X(p.a));
  const hU = C.uni(78, 112);
  if (udl > 0) {
    const u1 = xa + (fixedLeft ? 8 : 4), u2 = xb - (fixedRt ? 8 : 4);
    s.udl(u1, u2, y - hU, y - 4, Math.max(5, Math.round((u2 - u1) / C.uni(62, 82)) + 1), { color: loadColor, skip: x => ptX.some(px => Math.abs(px - x) < 26) });
  }
  const tails = pts.map((p, i) => {
    const x = ptX[i], len = udl > 0 ? hU + C.uni(70, 110) : C.uni(120, 175);
    if (Math.abs(x - xa) < 6 || Math.abs(x - xb) < 6) return pointArrow(sc, x === xa ? xa + 6 : x === xb ? xb - 6 : x, y - 4, len, loadColor);
    return pointArrow(sc, x, y - 4, len, loadColor);
  });
  if (pts.some((p, i) => pts.some((q, j) => j > i && Math.abs(ptX[i] - ptX[j]) < 110))) sc.ok = false;
  // dimensions
  const yDim = bottom + C.uni(36, 58);
  const cuts = new Set([0, L]);
  let dimLabels, xsDim;
  if (kind === 'continuous_beam') {
    const stacked = !pts.length && C.chance(0.35);
    if (stacked) {
      xsDim = xsSup; const lab = C.chance(0.5) ? `${n} @ ${U.L(spanLen)}` : `${n} @ ${U.L(spanLen)} = ${U.L(L)}`;
      dimLabels = [{ text: lab, span: [xsSup[0], xsSup[n]], wide: true }];
      notes.push('spans given as "n @ s"');
    } else {
      xsDim = [...xsSup]; dimLabels = xsSup.slice(0, -1).map(() => U.L(spanLen));
      if (pts.length) {
        const k = pts[0].inSpan, xm = X(pts[0].a);
        xsDim = [...xsSup.slice(0, k + 1), xm, ...xsSup.slice(k + 1)];
        dimLabels = [...xsSup.slice(0, k).map(() => U.L(spanLen)), U.L(spanLen / 2), U.L(spanLen / 2), ...xsSup.slice(k + 2).map(() => U.L(spanLen))];
        notes.push(`point load at the middle of span ${k + 1}`);
      }
    }
    const extTop = xsDim.map(x => { const sp = sup.find(q => Math.abs(q.x - x) < 1); return sp ? sp.bottom + 10 : yDim - 42; });
    dimRow(sc, xsDim, yDim, dimLabels, sz, extTop);
  } else {
    for (const p of pts) cuts.add(p.a);
    const as = [...cuts].sort((a, b) => a - b);
    xsDim = as.map(a => (a === 0 ? xa : a === L ? xb : X(a)));
    const extTop = xsDim.map(x => { const sp = sup.find(q => Math.abs(q.x - x) < 1); return sp ? sp.bottom + 10 : (Math.abs(x - xa) < 1 || Math.abs(x - xb) < 1 ? yb + 14 : yDim - 42); });
    if (as.length === 2) {
      dimLabels = [U.total(L)];
      dimRow(sc, xsDim, yDim, dimLabels, sz, extTop);
    } else {
      dimLabels = as.slice(0, -1).map((a, i) => U.L(r3(as[i + 1] - a)));
      const end = dimRow(sc, xsDim, yDim, dimLabels, sz, extTop);
      if (C.chance(0.3)) { const y2 = end + C.uni(26, 40); dimRow(sc, [xa, xb], y2, [U.total(L, { prefix: 'none' })], sz, [y2 - 30, y2 - 30]); notes.push('total length also given'); }
      notes.push('dimension split at the point loads');
    }
  }
  // labels of the loads
  sc.later(() => {
    if (udl > 0) {
      const yl = above(y - hU - 10, sz), mid = (xa + xb) / 2, str = U.W(udl);
      const cands = C.shuffle([[mid, yl, 'middle'], [xa + Lpx * 0.3, yl, 'middle'], [xa + Lpx * 0.7, yl, 'middle']]).concat([[xa + 20, yl, 'start'], [xb - 20, yl, 'end'], [xa + Lpx * 0.2, yl - 30, 'middle'], [xa + Lpx * 0.8, yl - 30, 'middle'], [xb + 24, y - hU + 12, 'start'], [xa - 24, y - hU + 12, 'end']]);
      const arrows = tails.map((t, i) => [t.tailX, t.tailY, ptX[i], y - 4]);
      sc.label(str, sz, cands, { color: loadColor, check: b => arrows.every(a => boxSegDist(b, a) > 36) });
    }
    const arrows = tails.map((t, i) => [t.tailX, t.tailY, ptX[i], y - 4]);
    pts.forEach((p, i) => sc.label(U.P(p.v, i, pts.length), sz, pointLabelCands(sc, tails[i].tailX, tails[i].tailY, sz), { color: loadColor, check: ownArrow(arrows, i) }));
  });
  // letters at the supports (distractors)
  if (C.chance(kind === 'continuous_beam' ? 0.45 : 0.35)) {
    const lsz = sz * C.uni(0.85, 1);
    sc.later(() => {
      const xsL = kind === 'continuous_beam' ? xsSup : [xa, xb];
      if (kind === 'simple_beam' && pts.length === 1 && C.chance(0.6)) xsL.splice(1, 0, ptX[0]);
      // All the letters or none; each one beside its support (or under the load), on the same side when possible.
      const found = [];
      for (const [i, x] of xsL.entries()) {
        const ch = 'ABCDE'[i], spt = sup.find(q => Math.abs(q.x - x) < 1), h = spt?.half ?? 20;
        const f = sc.find(ch, lsz, [[x - h - 14, yb + 42, 'end'], [x + h + 14, yb + 42, 'start'], [x - 16, y - 18, 'end'], [x + 16, y - 18, 'start'], [x, yb + 46, 'middle']]);
        if (!f) return;
        found.push(f); sc.texts.push(f.b);
      }
      sc.texts.splice(sc.texts.length - found.length, found.length);
      for (const f of found) sc.write(f);
    });
  }
  const T = { length_m: kind === 'continuous_beam' ? 0 : U.toLen(L), spans: kind === 'continuous_beam' ? n : 0, span_m: kind === 'continuous_beam' ? U.toLen(spanLen) : 0, supports, uniform_load_kN_per_m: udl ? U.toLine(udl) : 0,
    point_loads: pts.map(p => ({ value_kN: U.toForce(p.v), position_m: U.toLen(kind === 'cantilever' ? p.d : p.a), direction: 'down' })) };
  if (kind === 'cantilever') notes.push(fixedRight ? 'fixed at the RIGHT end (positions from the fixed end)' : 'fixed at the left end');
  if (kind === 'cantilever' && pts.some(p => p.d === L)) notes.push('load at the tip');
  // pencil note about the supports
  const supNote = { pin_roller: ['simply supported', 's.s. beam', 'simply supported'], fixed_fixed: ['fixed-fixed', 'fixed both ends'], fixed_pinned: ['propped cantilever'], pinned_fixed: ['propped cantilever'], pinned_pinned: ['pin - pin', 'pinned both ends'], fixed_free: ['cantilever'], other: ['continuous beam', 'continuous'] }[supports];
  return { truth: Object.assign(truth, T), notes, family: 'beam', supNote, area: { y0: y - hU - 90, y1: yDim + 80, xa, xb } };
}

function frameKind(sc, U, st) {
  const { s, C } = sc, notes = [], sz = st.size;
  const bays = +C.wpick({ 1: 45, 2: 35, 3: 20 }), stories = +C.wpick({ 1: 35, 2: 40, 3: 25 });
  const bw = U.us ? C.pick([12, 15, 16, 18, 20, 24, 25, 30]) : C.pick([3, 4, 4.5, 5, 5, 6, 6, 6.5, 7, 7.5, 8]);
  const sh = U.us ? C.pick([10, 11, 12, 12, 13, 14, 15]) : C.pick([3, 3, 3.2, 3.5, 3.5, 3.6, 4, 4, 4.2, 4.5]);
  const pinned = C.chance(0.35);
  const hasUdl = C.chance(0.7), sideMode = hasUdl ? C.wpick({ all: 45, some: 30, none: 25 }) : C.wpick({ all: 65, some: 35 });
  const udl = hasUdl ? U.udl() : 0;
  let floors = [];
  if (sideMode === 'all') floors = Array.from({ length: stories }, (_, k) => k + 1);
  if (sideMode === 'some') { floors = stories === 1 ? [1] : C.chance(0.5) ? [stories] : Array.from({ length: stories }, (_, k) => k + 1).filter(() => C.chance(0.5)); if (!floors.length) floors = [stories]; }
  const sideVals = floors.map(() => U.us ? C.pick([2, 3, 4, 5, 6, 8, 10]) : C.pick([5, 8, 10, 12, 15, 20, 25, 30, 40]));
  // geometry
  const maxW = 820, bwPx = Math.min(bays === 1 ? C.uni(340, 520) : C.uni(270, 420), maxW / bays), hPx = Math.min(C.uni(215, 300), 600 / stories);
  const Wpx = bays * bwPx, Hpx = stories * hPx;
  const leftRoom = floors.length ? 250 : 70, rightRoom = 260;
  const xl = C.uni(SAFE.x0 + leftRoom, Math.max(SAFE.x0 + leftRoom, SAFE.x1 - rightRoom - Wpx)), xr = xl + Wpx;
  const baseRoom = pinned ? 70 : 24;
  const y0 = C.uni(Math.max(Hpx + 230, 600), SAFE.y1 - baseRoom - 150), ytop = y0 - Hpx;
  if (ytop < 200) sc.ok = false;
  const cx = j => xl + j * bwPx, fy = k => y0 - k * hPx;
  for (let j = 0; j <= bays; j++) s.line(cx(j) + C.uni(-2, 2), y0, cx(j) + C.uni(-2, 2), ytop - C.uni(0, 2), { w: 3.3 });
  for (let k = 1; k <= stories; k++) s.line(xl - 3, fy(k) + C.uni(-1, 1), xr + 3, fy(k) + C.uni(-1, 1), { w: 3.2 });
  let bottom = y0;
  for (let j = 0; j <= bays; j++) {
    if (pinned) { const r = pin(sc, cx(j), y0); bottom = Math.max(bottom, r.bottom); }
    else { sc.s.ground(cx(j) - 50, cx(j) + 52, y0 + 2); bottom = Math.max(bottom, y0 + 20); }
  }
  const lc = st.loadColor;
  const hU = C.uni(64, 84);
  if (udl) for (let k = 1; k <= stories; k++) for (let j = 0; j < bays; j++) s.udl(cx(j) + 9, cx(j + 1) - 9, fy(k) - hU, fy(k) - 5, Math.max(4, Math.round((bwPx - 18) / C.uni(55, 72)) + 1), { color: lc });
  const tails = floors.map(k => { const len = C.uni(130, 170), y = fy(k) + C.uni(-2, 2); s.arrow(xl - 10 - len, y, xl - 10, fy(k), { w: C.uni(2.8, 3.4), color: lc, head: C.uni(17, 23) }); return { x: xl - 10 - len, y }; });
  // dimensions: bays below, stories on the right
  const yDim = bottom + C.uni(38, 56);
  const xsB = Array.from({ length: bays + 1 }, (_, j) => cx(j));
  const extTop = xsB.map(() => (pinned ? bottom + 8 : y0 + 26));
  if (bays >= 2 && C.chance(0.3)) { dimRow(sc, xsB, yDim, [{ text: C.chance(0.5) ? `${bays} @ ${U.L(bw)}` : `${bays} @ ${U.L(bw)} = ${U.L(r3(bays * bw))}`, span: [xl, xr], wide: true }], sz, extTop); notes.push('bays given as "n @ w"'); }
  else dimRow(sc, xsB, yDim, xsB.slice(0, -1).map(() => U.L(bw)), sz, extTop);
  const xD = xr + C.uni(100, 120);
  for (let k = 0; k <= stories; k++) s.line(xr + 66, fy(k), xD + 22, fy(k) + C.uni(-1, 1), { w: 1.5 });
  s.line(xD, y0, xD, ytop, { w: 1.9 });
  for (let k = 0; k <= stories; k++) s.line(xD - 9, fy(k) + 9, xD + 9, fy(k) - 9, { over: 1, wobble: 0.3, w: 2.1 });
  sc.later(() => {
    for (let k = 1; k <= stories; k++) { const m = (fy(k - 1) + fy(k)) / 2; sc.label(U.L(sh), sz, [[xD + 18, m + 0.3 * sz, 'start'], [xD + 18, m + 0.3 * sz + 20, 'start'], [xD + 18, m + 0.3 * sz - 20, 'start']]); }
    if (udl) for (let k = 1; k <= stories; k++) for (let j = 0; j < bays; j++) {
      const mid = (cx(j) + cx(j + 1)) / 2, yl = above(fy(k) - hU - 10, sz), str = U.W(udl, { short: bwPx < 330 || bays > 1 });
      sc.label(str, sz * (bwPx < 300 ? 0.92 : 1), [[mid, yl, 'middle'], [mid + 14, yl - 6, 'middle'], [mid - 14, yl - 6, 'middle'], [mid, yl - 14, 'middle']], { color: lc });
    }
    floors.forEach((k, i) => { const t = tails[i]; sc.label(U.S(sideVals[i]), sz, [[t.x + 8, above(t.y, sz), 'start'], [t.x + 30, above(t.y, sz), 'start'], [t.x - 12, t.y + 0.3 * sz, 'end'], [t.x + 8, below(t.y, sz, -8), 'start']], { color: lc }); });
  });
  notes.push(`${bays} bay${bays > 1 ? 's' : ''}, ${stories} stor${stories > 1 ? 'ies' : 'y'}`, pinned ? 'pinned bases' : 'fixed bases (hatched ground)');
  if (floors.length) notes.push(`sideways loads at floor${floors.length > 1 ? 's' : ''} ${floors.join(', ')}`);
  const truth = { bays, stories, bay_width_m: U.toLen(bw), story_height_m: U.toLen(sh), supports: pinned ? 'pinned_bases' : 'fixed_bases', uniform_load_kN_per_m: udl ? U.toLine(udl) : 0,
    point_loads: floors.map((k, i) => ({ value_kN: U.toForce(sideVals[i]), position_m: U.toLen(k * sh), direction: 'sideways' })) };
  return { truth, notes, family: 'frame', supNote: pinned ? ['pinned bases', 'pin supports', 'pinned bases'] : ['fixed bases', 'fixed supports', 'fixed bases'], area: { y0: ytop - hU - 70, y1: yDim + 80, xa: xl, xb: xr } };
}

function trussKind(sc, U, st) {
  const { s, C } = sc, notes = [], sz = st.size;
  const type = C.wpick({ pratt: 4, howe: 3, warren: 3 });
  const n = type === 'warren' ? C.int(4, 8) : C.pick([4, 6, 6, 8]);
  const a = U.us ? C.pick([5, 6, 8, 10, 12]) : C.pick([1.5, 2, 2, 2.5, 3, 3, 4]);
  const L = r3(n * a);
  if (!U.us && L > 24) { sc.ok = false; return null; }
  const d = U.us ? C.pick([4, 5, 6, 8, 10]) : C.pick([1, 1.5, 2, 2, 2.5, 3, 3.5, 4]);
  if (d > L / 3 || d < L / 14) { sc.ok = false; return null; }
  const Lpx = C.uni(820, 1080), apx = Lpx / n, dPx = Math.max(130, Math.min(260, Lpx * d / L * C.uni(0.9, 1.25)));
  const depthLeft = C.chance(0.3);
  const x0 = C.uni(SAFE.x0 + (depthLeft ? 220 : 110), Math.max(SAFE.x0 + (depthLeft ? 220 : 110), SAFE.x1 - (depthLeft ? 110 : 220) - Lpx)), xn = x0 + Lpx;
  const yb = C.uni(560, 680), yt = yb - dPx;
  const bx = i => x0 + i * apx;
  const top = type === 'warren' ? Array.from({ length: n }, (_, i) => bx(i + 0.5)) : Array.from({ length: n + 1 }, (_, i) => bx(i));
  s.line(x0, yb, xn, yb, { w: 3.1 }); s.line(top[0], yt, top[top.length - 1], yt, { w: 3.1 });
  if (type === 'warren') for (let i = 0; i < n; i++) { s.line(bx(i), yb, top[i], yt, { w: 2.6 }); s.line(top[i], yt, bx(i + 1), yb, { w: 2.6 }); }
  else {
    for (let i = 0; i <= n; i++) s.line(bx(i), yb, bx(i), yt, { w: 2.6 });
    for (let i = 0; i < n; i++) {
      const left = i < n / 2, down = type === 'pratt' ? left : !left; // down: from the top at i to the bottom at i + 1
      if (down) s.line(bx(i), yt, bx(i + 1), yb, { w: 2.6 }); else s.line(bx(i), yb, bx(i + 1), yt, { w: 2.6 });
    }
  }
  if (C.chance(0.3)) { for (let i = 0; i <= n; i++) s.circle(bx(i), yb, 4.5); for (const x of top) s.circle(x, yt, 4.5); notes.push('joints drawn as circles'); }
  // supports
  const pinLeft = C.chance(0.75);
  const r1 = pinLeft ? pin(sc, x0, yb + 4) : roller(sc, x0, yb + 4, 2), r2 = pinLeft ? roller(sc, xn, yb + 4, C.chance(0.3) ? 1 : 2) : pin(sc, xn, yb + 4);
  const bottom = Math.max(r1.bottom, r2.bottom);
  // loads at top joints
  const lc = st.loadColor, loads = [];
  if (C.chance(0.85)) {
    const cnt = +C.wpick({ 1: 5, 2: 3, 3: 2 });
    const idx = Array.from({ length: top.length }, (_, i) => i).filter(i => top[i] > x0 + 1 && top[i] < xn - 1);
    let pickIdx;
    if (cnt === 1 && C.chance(0.5) && type !== 'warren') pickIdx = [n / 2];
    else if (cnt === 1 && C.chance(0.5) && type === 'warren' && n % 2 === 1) pickIdx = [(n - 1) / 2];
    else pickIdx = C.shuffle(idx).slice(0, cnt).sort((p, q) => p - q);
    for (const i of pickIdx) { const pos = type === 'warren' ? (i + 0.5) * a : i * a; loads.push({ v: U.point(), pos: r3(pos), x: top[i] }); }
    if (loads.length > 1 && C.chance(0.4)) for (const l of loads) l.v = loads[0].v;
  }
  if (loads.some((l, i) => loads.some((m, j) => j > i && Math.abs(l.x - m.x) < 120))) sc.ok = false;
  const tails = loads.map(l => pointArrow(sc, l.x, yt - 7, C.uni(105, 150), lc));
  // span dimension
  const yDim = bottom + C.uni(36, 56);
  const centered = loads.length === 0 || (loads.length === 1 && Math.abs(loads[0].pos - L / 2) < 1e-6);
  const dimMode = type !== 'warren' && C.chance(0.45) ? 'panels' : centered && C.chance(0.6) ? 'total' : 'split';
  if (dimMode === 'panels') {
    const xs = Array.from({ length: n + 1 }, (_, i) => bx(i));
    const lab = C.wpick({ eq: 3, plain: 1 }) === 'eq' ? `${n} @ ${U.L(a)} = ${U.L(L)}` : `${n} @ ${U.L(a)}`;
    dimRow(sc, xs, yDim, [{ text: lab, span: [x0, xn], wide: true }], sz, xs.map((x, i) => (i === 0 ? r1.bottom + 8 : i === n ? r2.bottom + 8 : yDim - 34)));
    notes.push('span given as "n @ a"');
  } else if (dimMode === 'total') {
    dimRow(sc, [x0, xn], yDim, [U.total(L)], sz, [r1.bottom + 8, r2.bottom + 8]);
  } else {
    const cuts = [0, ...loads.map(l => l.pos), L];
    const xs = cuts.map(c => (c === 0 ? x0 : c === L ? xn : x0 + Lpx * c / L));
    dimRow(sc, xs, yDim, cuts.slice(0, -1).map((c, i) => U.L(r3(cuts[i + 1] - c))), sz, xs.map((x, i) => (i === 0 ? r1.bottom + 8 : i === xs.length - 1 ? r2.bottom + 8 : yDim - 34)));
    notes.push('span dimension split at the loads');
  }
  // depth dimension
  const xEnd = depthLeft ? x0 : xn, sgn = depthLeft ? -1 : 1, xTopEnd = depthLeft ? top[0] : top[top.length - 1];
  const xD = xEnd + sgn * C.uni(82, 100);
  s.line(xTopEnd + sgn * 14, yt, xD + sgn * 20, yt, { w: 1.5 }); s.line(xEnd + sgn * 14, yb, xD + sgn * 20, yb, { w: 1.5 });
  s.line(xD, yb, xD, yt, { w: 1.9 }); for (const yy of [yt, yb]) s.line(xD - 9, yy + 9, xD + 9, yy - 9, { over: 1, wobble: 0.3, w: 2.1 });
  const dLab = C.wpick({ plain: 3, d: 1, h: 1 }), dStr = dLab === 'd' ? `d = ${U.L(d)}` : dLab === 'h' ? `h = ${U.L(d)}` : U.L(d);
  sc.later(() => {
    const m = (yt + yb) / 2 + 0.3 * sz;
    sc.label(dStr, sz, [[xD + sgn * 16, m, depthLeft ? 'end' : 'start'], [xD + sgn * 16, m - 24, depthLeft ? 'end' : 'start'], [xD + sgn * 16, m + 24, depthLeft ? 'end' : 'start']]);
    const arrows = tails.map((t, i) => [t.tailX, t.tailY, loads[i].x, yt - 7]);
    loads.forEach((l, i) => sc.label(U.P(l.v, i, loads.length), sz, pointLabelCands(sc, tails[i].tailX, tails[i].tailY, sz), { color: lc, check: ownArrow(arrows, i) }));
  });
  notes.push(`${type} pattern, ${n} panels`, pinLeft ? 'pin left, roller right' : 'roller left, pin right');
  const named = C.chance(0.5);
  const typeText = named ? C.pick([`${type[0].toUpperCase()}${type.slice(1)} truss`, `${type[0].toUpperCase()}${type.slice(1)}`, `(${type[0].toUpperCase()}${type.slice(1)})`]) : null;
  if (!named) notes.push('truss type not written: read it from the pattern');
  const truth = { length_m: U.toLen(L), truss_type: type, panels: n, depth_m: U.toLen(d), supports: 'pin_roller', point_loads: loads.map(l => ({ value_kN: U.toForce(l.v), position_m: U.toLen(l.pos), direction: 'down' })) };
  return { truth, notes, family: 'truss', typeText, supNote: null, area: { y0: yt - 200, y1: yDim + 1.01 * sz + 20, xa: x0, xb: xn } };
}

// ---- one sketch --------------------------------------------------------------------------------------------
const KINDS = [['simple_beam', 0.30], ['cantilever', 0.50], ['frame', 0.75], ['continuous_beam', 0.87], ['truss', 1]];

function attempt(seed, tryNo) {
  // The kind and the units follow the seed evenly (a Weyl sequence), so any run of seeds has about the right mix.
  const u = frac(seed * 0.6180339887498949 + 0.13), kind = KINDS.find(([, c]) => u < c)[0];
  const us = frac(seed * 0.7548776662466927 + 0.58) < 0.15;
  const C = chooser(rng(seed * 7919 + tryNo * 104729 + 17));
  const black = C.chance(0.4), ink = C.pick(black ? PALETTE.black : PALETTE.blue);
  const style = {
    seed, ink, weight: C.uni(0.82, 1.25), size: C.uni(50, 62), pencil: C.pick(PENCILS),
    loadColor: C.chance(0.12) ? '#a8282e' : undefined, double: C.chance(0.55), depth: C.uni(16, 26), single: C.uni(3.8, 4.8),
  };
  const sc = new Scene(seed * 31 + tryNo, C, style);
  const U = units(C, us);
  const res = kind === 'frame' ? frameKind(sc, U, style) : kind === 'truss' ? trussKind(sc, U, style) : beamLike(sc, kind, U, style);
  if (!res || !sc.ok) return null;
  // material, title, notes (written after the structure's own labels)
  const fam = res.family, matKey = C.wpick({ unspecified: 6, steel: 2, concrete: 1, timber: 1 });
  const material = fam === 'truss' && matKey === 'concrete' ? 'unspecified' : matKey;
  sc.flush();
  if (!sc.ok) return null;
  sc.freeze();
  const pencil = style.pencil, nsz = C.uni(40, 50), tsz = C.uni(50, 60);
  const corners = () => C.shuffle([
    [C.uni(180, 260), C.uni(95, 135), 'start'], [C.uni(1290, 1420), C.uni(95, 140), 'end'], [C.uni(180, 260), C.uni(960, 1010), 'start'], [C.uni(1290, 1420), C.uni(950, 1005), 'end'],
    [C.uni(600, 800), C.uni(95, 130), 'start'], [C.uni(180, 240), C.uni(240, 320), 'start'], [C.uni(1330, 1420), C.uni(240, 320), 'end'], [C.uni(600, 900), C.uni(980, 1020), 'start'],
    [C.uni(180, 240), C.uni(400, 700), 'start'], [C.uni(1330, 1420), C.uni(400, 700), 'end'], [C.uni(400, 600), C.uni(95, 130), 'start'], [C.uni(900, 1100), C.uni(95, 130), 'start'],
  ]);
  const extras = [];
  if (C.chance(0.65)) { const t = C.pick(TITLES[fam]); if (sc.block([t], tsz, corners(), { essential: false, extra: true, underline: C.chance(0.5) })) extras.push(`title "${t}"`); }
  const lines = [];
  if (material !== 'unspecified') { lines.push(C.pick(MAT[material][fam])); if (C.chance(0.4)) lines.push(EMOD[material][us ? 1 : 0]); }
  if (C.chance(0.55)) lines.push(C.pick(NOTES[fam]));
  if (lines.length) {
    const ok = sc.block(lines, nsz, corners(), { essential: false, extra: true, color: C.chance(0.5) ? pencil : undefined, underline: C.chance(0.25) });
    if (!ok && material !== 'unspecified') return null;
    if (ok) extras.push(`note "${lines.join(' / ')}"`);
  }
  if (res.typeText) { if (!sc.block([res.typeText], nsz * 1.08, C.shuffle([[(res.area.xa + res.area.xb) / 2, res.area.y1 + 30 + 0.8 * nsz, 'middle'], ...corners()]), { essential: false, extra: true, color: C.chance(0.5) ? pencil : undefined })) res.notes.push('truss type not written: read it from the pattern'); }
  if (res.supNote && C.chance(0.45)) { const t = C.pick(res.supNote); if (sc.block([t], nsz, corners(), { essential: false, extra: true, color: pencil })) extras.push(`pencil "${t}"`); }
  if (!sc.ok || !sc.geometryInside()) return null;
  const truth = {
    kind, length_m: 0, spans: 0, span_m: 0, bays: 0, stories: 0, bay_width_m: 0, story_height_m: 0, truss_type: 'none', panels: 0, depth_m: 0,
    supports: 'other', material, uniform_load_kN_per_m: 0, point_loads: [], ...res.truth,
  };
  truth.kind = kind; truth.material = material;
  const id = `rs-${String(seed).padStart(4, '0')}`;
  const svg = paper(sc.s.out, seed, {
    tilt: C.uni(-2.2, 2.2), offset: [(W - PW) / 2 + C.uni(-14, 8), (H - PH) / 2 + C.uni(-16, 6)], ruling: C.wpick({ lined: 7, grid: 1.5, plain: 1.5 }),
    desk: C.pick(['#b9ad9b', '#a9a196', '#c3b7a2', '#8f887f', '#b4a58c']), inner: `rotate(${C.uni(-1.2, 1.2).toFixed(2)} ${PW / 2} ${PH / 2})`,
    comment: `Random hand-drawn sketch ${id} (tools/sketches/random-sketches.mjs, seed ${seed}). Font: Caveat, SIL Open Font License 1.1.`,
  });
  const note = [us ? 'US units (ft, kips), converted' : 'SI units', ...res.notes, ...extras, material !== 'unspecified' ? `material written: ${material}` : null].filter(Boolean).join('; ');
  return { id, kind, truth, note, svg };
}

const tries = [];
function generate(seed) {
  for (let t = 0; t < 400; t++) { const r = attempt(seed, t); if (r) { tries.push(t + 1); return r; } }
  throw new Error(`seed ${seed}: no layout without overlaps after 400 tries`);
}

// ---- command line ------------------------------------------------------------------------------------------
function parseSeeds(s) { return s.split(',').flatMap(p => { const m = p.match(/^(\d+)-(\d+)$/); if (m) { const a = +m[1], b = +m[2]; return Array.from({ length: b - a + 1 }, (_, i) => a + i); } return [+p]; }).filter(Number.isFinite); }
const argv = process.argv.slice(2), arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const outDir = resolve(arg('--out') ?? 'sketch-set'), seeds = parseSeeds(arg('--seeds') ?? '1-40');
mkdirSync(outDir, { recursive: true });
const cases = [];
for (const seed of seeds) {
  const r = generate(seed);
  writeFileSync(resolve(outDir, r.id + '.svg'), r.svg);
  cases.push({ id: r.id, image: r.id + '.jpg', kind: r.kind, truth: r.truth, note: r.note });
}
writeFileSync(resolve(outDir, 'cases.json'), JSON.stringify(cases, null, 2) + '\n');
if (!argv.includes('--svg-only')) await renderWithChrome(cases.map(c => [resolve(outDir, c.id + '.svg'), resolve(outDir, c.id + '.jpg'), { width: 1200, height: 900, quality: 85 }]));
const count = {}; for (const c of cases) count[c.kind] = (count[c.kind] ?? 0) + 1;
console.log(`wrote ${cases.length} sketches to ${outDir}:`, JSON.stringify(count), `US units: ${cases.filter(c => c.note.startsWith('US')).length}`, `layout tries: max ${Math.max(...tries)}, mean ${(tries.reduce((a, b) => a + b, 0) / tries.length).toFixed(1)}`);
