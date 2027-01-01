/** The bridge as an ordinary Nodal model: the strip or the girder line that the rating analyzes, with its dead loads as load sets and its true shape for the view. */
import { v } from '../geom/vec';
import { buildModel, material, secGeneric, type FEModel, type Section, type SupportPart } from '../fe/model';
import { beam, lineLoad, support } from '../fe/parts';
import { centeredOutline, secOutline } from '../fe/outline';
import { line, sectionsOf } from './girder';
import { slabStrip } from './slab';
import type { Inferred } from './rating';

const FT = 0.3048, IN = 0.0254, KIP = 4448.2216152605, KSI = KIP / IN ** 2;
export function bridgeModel(q: Inferred): FEModel {
  const b = q.bridge; if (!('kind' in b)) { const m = slabStrip(b).model, i = m.cases.indexOf('DC'), j = m.cases.indexOf('DW'); return { ...m, cases: m.cases.map(c => (c === 'DC' ? 'D' : c)), loads: m.loads.map(l => (l.lc === j && l.t === 'line' ? { ...l, w1: l.w1.map(x => x * b.dw), w2: l.w2.map(x => x * b.dw) } as typeof l : l)), summary: `${i < 0 ? '' : ''}Strip of the slab, ${b.spans.length} span${b.spans.length > 1 ? 's' : ''}, ${m.beams.length} elements` }; }
  const s = sectionsOf(b), l = line(b.spans, x => s.E * (s.near(x) ? s.negC.I : s.comp.I), s.cuts, 20), mat = material(b.kind === 'steel' ? 'Steel' : 'Concrete', s.E * KSI, b.kind === 'steel' ? 0.3 : 0.2, 0, 0, 0), t = b.deck.t, H = Math.max(...q.outline!.map(p => p[1])), w = Math.min(s.eff, 12 * b.spacing) / 2, top = H + b.deck.haunch, o = q.outline!;
  // For the view: the girder and its deck as one outline, the deck joined to the top flange.
  const up = o.filter((_, i) => i < o.length / 2), ring = [...up, [up[up.length - 1][0], top], [w, top], [w, top + t], [-w, top + t], [-w, top], [-up[up.length - 1][0], top], ...[...up].reverse().map(p => [-p[0], p[1]])]; let shape: Section['shape']; try { shape = secOutline(q.section ?? 'Girder', centeredOutline(ring.map(p => p.map(x => x * IN)) as never)).shape; } catch { /* the line alone is drawn */ }
  const sec = (x: number): Section => { const p = s.near(x) ? s.negC : s.comp; return { ...secGeneric(`${q.section} with deck`, p.A * IN ** 2, p.I * IN ** 4, p.I * IN ** 4, p.I * IN ** 4), ...(shape ? { shape } : {}) } as Section; }, els = l.h.map((h, i) => beam(v(l.x[i] * FT, 0, 0), v((l.x[i] + h) * FT, 0, 0), mat, sec(l.x[i] + h / 2), { id: `g${i}`, shear: false })), sups: SupportPart[] = l.ends.map((p, i) => support(v(p * FT, 0, 0), i ? 'uy uz rx' : 'ux uy uz rx'));
  const m = buildModel(els, sups, ([['D1', b.dc1], ['D2', b.dc2], ['DW', b.dw]] as const).filter(x => x[1] > 0).map(([lc, k]) => lineLoad(v(0, 0, -k * KIP / FT), undefined, { lc })), 1e-5); return { ...m, summary: `${q.section}, ${b.spans.length} span${b.spans.length > 1 ? 's' : ''}, ${m.beams.length} elements` };
}
