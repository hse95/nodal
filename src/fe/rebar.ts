/**
 * Reinforcing steel after L. L. Dodd and J. I. Restrepo-Posada, Model for predicting cyclic behavior of reinforcing steel,
 * Journal of Structural Engineering 121(3), 1995, 433–445. The code was written for Nodal.
 *
 * Everything happens in natural coordinates, e = ln(1 + ε) and f = σ (1 + ε), in which tension and compression are alike.
 * Skeleton: elastic, a yield plateau σ = fy up to εsh, then
 *     f = A r^P − fu′(eu − x) + fu′,  r = (eu − x)/(eu − esh),  A = fsh − fu′ + fu′(eu − esh),  fu′ = fu (1 + εsu),
 * where P gives the slope Esh at εsh. x is the strain from an origin that yielding in the other direction shifts.
 * Reversal: a straight line over the stress fy with Eu = E [0.82 + 1/(5.55 + 1000 em)], em the largest shift so far, then a
 * curve to a target point (e2, f2) with the end slope S2. In axes along Eu and S2, scaled to 1, the curve is
 *     fN = [1 − (1 − eN)²]^P.
 * P is 0.35 within the plateau and for loops inside a larger one, whose target is the point where that direction was last
 * left. After strain hardening the target is the ultimate point of the shifted skeleton, and
 *     Ω = (0.001 + 0.00108/(1.043 − eΩ))/0.18 · (fΩ − 0.69) + 0.085  (0.05 to 0.085),  P = 56.689 (Ω − 0.077)² − 4.921 (Ω − 0.077) + 0.1,
 *     eΩ = 1 + s (o − ea)/0.2,  fΩ = |fu′(s − e2 + ea) − fa| / [fu′(2 − eut + euc)],
 * with s = ±1 the direction, o its origin, (ea, fa) the start of the curve, and eut, euc the shifted ultimate strains.
 * Beyond the ultimate strain the stress stays constant; fracture and buckling are not modeled.
 */
export interface RebarLaw { E: number; fy: number; fu: number; esh: number; Esh: number; esu: number }

/** Numbers per fiber: 0 e, 1 f, 2 direction, 3 yielded, 4 Eu, 5 em, 6–7 origins, 8–9 hardened, 10–12 line (e, f, direction), then per direction 10: point where it was last left (e, f, slope, set), start (e, f, set), main curve (e, f, P). */
export const REBAR_STATE = 33;
const LINE = 10, LEFT = 13, START = 17, MAIN = 20, PER = 10;
/** Position of the numbers of a direction: tension 0, compression 1. */
const side = (s: number) => (s > 0 ? 0 : 1);

export class Rebar {
  private readonly sh: number; private readonly su: number; private readonly fu: number; private readonly ey: number; private readonly A: number; readonly P: number;
  private f = 0; private t = 0;
  constructor(private readonly m: RebarLaw) {
    this.sh = Math.log1p(m.esh); this.su = Math.log1p(m.esu); this.fu = m.fu * (1 + m.esu); 
    // The elastic line f = E e meets the plateau f = fy exp(e) a little after fy/E.
    let ey = m.fy / m.E; for (let i = 0; i < 20; i++) ey = m.fy / m.E * Math.exp(ey); this.ey = ey;
    this.A = m.fy * (1 + m.esh) - this.fu + this.fu * (this.su - this.sh);
    this.P = (this.fu - (1 + m.esh) * (m.fy + (1 + m.esh) * m.Esh)) * (this.su - this.sh) / this.A;
  }
  /** Skeleton of direction s at the natural strain e, for the origin o. */
  private skeleton(s: number, e: number, o: number): void {
    const x = s * (e - o), d = this.su - this.sh;
    if (x <= this.sh) { const q = this.m.fy * Math.exp(Math.max(x, 0)); this.f = s * q; this.t = q; return; }
    if (x >= this.su) { this.beyond(s, e, o + s * this.su); return; }
    const r = (this.su - x) / d, p = r ** (this.P - 1);
    this.f = s * (this.A * p * r - this.fu * (this.su - x) + this.fu); this.t = this.fu - this.P * this.A / d * p;
  }
  private beyond(s: number, e: number, e2: number): void { this.f = s * this.fu * Math.exp(e - e2); this.t = this.f; }
  /** Reversal curve from (e1, f1) with slope Eu to (e2, f2) with slope S2. */
  private curve(e: number, e1: number, f1: number, e2: number, f2: number, S2: number, P: number, Eu: number): void {
    const De = e2 - e1, Df = f2 - f1, S = Math.min(S2, 0.8 * Df / De), g = Df - S * De, w = Df - De * Eu, a = -w / g, b = (e - e1) * (Eu - S) / g;
    // y + a x(y) = b with x = 1 − √(1 − y^(1/P)): the left side grows and is convex, so Newton's method from above converges.
    let lo = 0, hi = Math.min(1, b), y = hi < 1 ? hi : 1 - 1e-9, z = 0, q = 1;
    for (let i = 0; i < 80; i++) {
      z = y ** (1 / P); q = Math.sqrt(Math.max(1 - z, 1e-300));
      const G = y + a * (1 - q) - b; if (G > 0) hi = y; else lo = y;
      let n = y > 0 ? y - G / (1 + a * z / (2 * P * y * q)) : hi / 2; if (!(n >= lo && n <= hi)) n = (lo + hi) / 2;
      const done = Math.abs(n - y) < 1e-14; y = n; if (done) break;
    }
    z = y ** (1 / P); q = Math.sqrt(Math.max(1 - z, 0));
    this.f = f1 + (1 - q) * w + (e - e1) * Eu; this.t = Eu + (z > 1e-300 ? w * (Eu - S) / g / (2 * P * y / z * q + a) : 0);
  }
  /** Stress and slope of a path in direction s that has reached e. */
  private path(h: Float64Array, o: number, s: number, e: number): void {
    const k = o + PER * side(s), Eu = h[o + 4], fy = this.m.fy, own = h[o + 6 + side(s)];
    if (this.onLine(h, o, e)) { this.f = h[o + LINE + 1] + (e - h[o + LINE]) * Eu; this.t = Eu; return; }
    if (h[k + LEFT + 3] && s * (e - h[k + LEFT]) < 0 && h[k + START + 2]) { this.curve(e, h[k + START], h[k + START + 1], h[k + LEFT], h[k + LEFT + 1], h[k + LEFT + 2], 0.35, Eu); return; }
    const e1 = h[k + MAIN], f1 = h[k + MAIN + 1], P = h[k + MAIN + 2];
    if (h[o + 8 + side(s)]) { const e2 = own + s * this.su; if (s * (e - e2) >= 0) this.beyond(s, e, e2); else this.curve(e, e1, f1, e2, s * this.fu, this.fu, P, Eu); return; }
    // Not yet hardened: to the yield point of this direction, then along the skeleton.
    const y = h[o + 6 + side(-s)] + s * fy / Eu;
    if (P === 0 || s * (e - y) >= 0) { this.skeleton(s, e, own); return; }
    this.skeleton(s, y, own); this.curve(e, e1, f1, y, this.f, this.t, P, Eu);
  }
  private onLine(h: Float64Array, o: number, e: number): boolean { const d = h[o + LINE + 2], x = d * (e - h[o + LINE]); return d !== 0 && x >= 0 && x <= this.m.fy / h[o + 4]; }
  /** A reversal at the last committed point, into direction s. h already holds a copy of the committed state. */
  private reverse(h: Float64Array, o: number, s: number, t: number): void {
    const e = h[o], f = h[o + 1], fy = this.m.fy, k = o + PER * side(s), j = o + PER * side(-s), own = o + 6 + side(s), hs = o + 8 + side(s), hj = o + 8 + side(-s);
    if (this.onLine(h, o, e)) return;
    const p = e - f / h[o + 4], further = s * h[own] > s * p;
    if (further) { h[own] = p; if (Math.abs(p) > h[o + 5]) { h[o + 5] = Math.abs(p); h[o + 4] = this.m.E * (0.82 + 1 / (5.55 + 1000 * h[o + 5])); } }
    const ea = e + s * fy / h[o + 4], fa = f + s * fy;
    h[o + LINE] = e; h[o + LINE + 1] = f; h[o + LINE + 2] = s;
    // A new main curve: more shift than before, a stress range above 2 fy, or a main curve of the other direction left later than last time.
    const past = h[hs] && h[j + MAIN + 2] && h[j + LEFT + 3] ? (e - h[j + MAIN]) / (h[j + LEFT] - h[j + MAIN]) > 1 : false;
    const main = ((!h[hs] || !h[hj]) && further) || (h[k + LEFT + 3] !== 0 && s * (h[k + LEFT + 1] - f) > 2 * fy) || past;
    h[k + START] = ea; h[k + START + 1] = fa; h[k + START + 2] = 1;
    if (main) {
      h[j + LEFT] = e; h[j + LEFT + 1] = f; h[j + LEFT + 2] = t; h[j + LEFT + 3] = 1; h[k + LEFT] = e; h[k + LEFT + 2] = t; h[k + LEFT + 3] = 1;
      const oT = h[o + 6], oC = h[o + 7]; let P = 0.35;
      if (oC - oT >= this.sh - this.ey) {
        h[hs] = 1; const e2 = h[own] + s * this.su;
        const fO = Math.abs((this.fu * (s - e2 + ea) - fa) / (this.fu * (2 - (this.su + oT) + (oC - this.su)))), eO = Math.abs(1 + s * (h[own] - ea) / 0.2);
        const W = Math.min(0.085, Math.max(0.05, (0.001 + 0.00108 / (1.043 - eO)) / 0.18 * (fO - 0.69) + 0.085)) - 0.077; P = 56.689 * W * W - 4.921 * W + 0.1;
      }
      h[k + MAIN] = ea; h[k + MAIN + 1] = fa; h[k + MAIN + 2] = P;
    } else if (!h[j + LEFT + 3] || s * (e - h[j + LEFT]) < 0) { h[j + LEFT] = e; h[j + LEFT + 1] = f; h[j + LEFT + 2] = t; h[j + LEFT + 3] = 1; }
  }
  /**
   * Trial state for the strain ε from the committed state c. o: position of [strain, stress, tangent], x: of the history.
   */
  trial(eps: number, c: Float64Array, t: Float64Array, o: number, x: number): void {
    const E = this.m.E, e = Math.log1p(Math.max(eps, -0.99)); for (let i = 0; i < REBAR_STATE; i++) t[x + i] = c[x + i];
    if (t[x + 4] === 0) t[x + 4] = E;
    const e0 = c[x], de = e - e0, still = Math.abs(de) <= 1e-12 * this.ey;
    if (still && c[x + 2] !== 0) { t[o] = eps; t[o + 1] = c[o + 1]; t[o + 2] = c[o + 2]; return; }
    const s = de > 0 ? 1 : -1; t[x] = e; t[x + 2] = s;
    if (!c[x + 3] && Math.abs(e) <= this.ey) { this.f = E * e; this.t = E; }
    else {
      if (!c[x + 3]) t[x + 3] = 1;
      else if (s !== c[x + 2]) { t[x] = e0; const g = 1 + c[o]; this.reverse(t, x, s, g * (c[o + 1] + g * c[o + 2])); t[x] = e; }
      this.path(t, x, s, e);
    }
    t[x + 1] = this.f; const g = 1 + eps; t[o] = eps; t[o + 1] = this.f / g; t[o + 2] = (this.t - this.f) / (g * g);
  }
}
const made = new WeakMap<RebarLaw, Rebar>();
export const rebarOf = (m: RebarLaw): Rebar => { let r = made.get(m); if (!r) made.set(m, r = new Rebar(m)); return r; };
