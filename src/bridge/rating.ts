/** One call from a record to everything the page and the report show; the same input gives the same output and the same fingerprint. */
import { inferSlab, type Fact, type Known } from './infer';
import { inferGirder } from './infer-girder';
import type { BridgeRecord } from './record';
import { rateGirder, type GirderBridge, type GirderRating } from './girder';
import { rateSlab, type SlabBridge, type SlabRating } from './slab';
import { girderLine, slabLine, type CheckLine } from './steps';

/** Changes whenever a formula or a rule changes, so a rating can be traced to the rules that made it. */
export const RULES = 'bridge 1.1 (December 2026)';
export const TONNE = 0.90718474;
/** What someone saw on the bridge. A crack is shown and written down; a loss of steel lowers the strength in that span. */
export interface Observation { kind: 'crack' | 'loss'; face: 'bottom' | 'top'; span: number; at: number; percent: number; note: string }
export interface Rating { method: 'LRFR' | 'LFR'; load: string; lines: CheckLine[]; governing: CheckLine; inventory: number; operating: number; tons?: { inventory: number; operating: number }; notes: string[] }
export interface Inferred { bridge: SlabBridge | GirderBridge; facts: Fact<any>[]; design: string; section?: string; outline?: number[][] }
/** How far ratings from a record alone were from the official inventory rating: lowest and highest ratio and number of bridges, 104 in nine states (tests/fixtures/nbi-ratings*.csv). */
export const SPREAD = { slab: [0.42, 1.09, 24], prestressed: [0.56, 1.25, 35], steel: [0.58, 2.91, 32], tbeam: [0.49, 2.04, 13] } as const;
const MAIN = ['bottom', 'Aps', 'AsBottom', 'plates', 'girder'];
/** Whether the main steel is assumed, and what that means, in words. Null when it was given. */
export function estimate(q: Pick<Rated, 'inferred'>): { assumed: number; of: number; text: string } | null {
  const f = q.inferred.facts.filter(x => x.key !== 'condition'), b = q.inferred.bridge, k = 'kind' in b ? b.kind : 'slab', key = k === 'steel' ? ['girder', 'plates'] : MAIN.slice(0, 3); if (!f.some(x => key.includes(x.key) && x.source === 'rule')) return null;
  const [lo, hi, n] = SPREAD[k], what = k === 'steel' ? 'size of the girders is' : 'main steel is'; return { assumed: f.filter(x => x.source === 'rule').length, of: f.length, text: `The ${what} assumed, not known. For ${n} test bridges such an estimate was ${lo} to ${hi} times the official rating.` };
}
export interface Rated { record: BridgeRecord; form: 'slab' | 'girder'; inferred: Inferred; lfr: Rating; lrfr: Rating; fingerprint: string }

const ofSlab = (q: SlabRating, b: SlabBridge): Rating => { const lines = q.points.map(p => slabLine(p, q.method === 'LRFR', b.fc, b.fy, b.condition)); return { ...pick(q), lines, governing: lines[q.points.indexOf(q.governing)] }; };
const ofGirder = (q: GirderRating, b: GirderBridge): Rating => { const lines = q.points.map(p => girderLine(p, q.method === 'LRFR', q.factors, b.spacing, b.kind === 'tbeam', b.condition)); return { ...pick(q), lines, governing: lines[q.points.indexOf(q.governing)] }; };
const pick = (q: SlabRating | GirderRating) => ({ method: q.method, load: q.load, inventory: q.inventory, operating: q.operating, tons: q.tons, notes: q.notes });
const isSlab = (r: BridgeRecord) => r.type === '01';

/** The steel of each part, in the order in which the observations count it. */
function lose(b: SlabBridge | GirderBridge, seen: Observation[]): void {
  for (const o of seen) {
    if (o.kind !== 'loss') continue; const k = 1 - Math.min(95, Math.max(0, o.percent)) / 100;
    if (!('kind' in b)) { const list = o.face === 'bottom' ? b.bottom : b.top, i = Math.min(o.span, list.length - 1); if (i >= 0) list[i] = { ...list[i], As: list[i].As * k }; continue; }
    // All girders and spans are alike in the calculation, so the loss counts everywhere: the safe side.
    if (b.prestressed) { if (o.face === 'bottom') b.prestressed.Aps *= k; else if (b.prestressed.top) b.prestressed.top.As *= k; } else if (b.tbeam) { if (o.face === 'bottom') b.tbeam.As *= k; else if (b.tbeam.top) b.tbeam.top.As *= k; }
    else if (b.steel) for (const p of [b.steel.positive, b.steel.negative]) if (p) { if (o.face === 'bottom') p.tb *= k; else p.tt *= k; delete p.A; delete p.I; }
  }
}
/** The record as the calculation sees it: without the official rating and without anything that follows from it. */
export const blind = (r: BridgeRecord): BridgeRecord => ({ ...r, rating: { method: '', inventory: null, operating: null, tons: true }, posted: '', postingEval: '', raw: {} });
const kept = new Map<string, string>();
export function inferBridge(record: BridgeRecord, known: Known = {}): Inferred {
  // The design of unknown steel takes a moment; the page and every component of a canvas ask for the same bridge. Each gets its own copy.
  const r = blind(record), key = JSON.stringify([r, known]); let t = kept.get(key); if (!t) { t = JSON.stringify(isSlab(r) ? inferSlab(r, known) : inferGirder(r, known)); kept.set(key, t); if (kept.size > 40) kept.delete(kept.keys().next().value!); }
  return JSON.parse(t) as Inferred;
}
export function rateBridge(record: BridgeRecord, known: Known = {}, seen: Observation[] = []): Rated {
  const inferred = inferBridge(record, known), b = inferred.bridge; lose(b, seen); const girder = 'kind' in b;
  const lfr = girder ? ofGirder(rateGirder(b, 'LFR', undefined, 'HS20', 20), b) : ofSlab(rateSlab(b, 'LFR'), b), lrfr = girder ? ofGirder(rateGirder(b, 'LRFR', undefined, 'HS20', 20), b) : ofSlab(rateSlab(b, 'LRFR'), b);
  return { record, form: girder ? 'girder' : 'slab', inferred, lfr, lrfr, fingerprint: fingerprint(JSON.stringify([RULES, b, seen.map(o => [o.kind, o.face, o.span, o.at, o.percent])])) };
}
/**
 * The official rating in US tons of the HS20 truck, and the method here that it has to be held against: a record by LRFR
 * states the HL-93 factor times 36 tons. Only for a comparison after the rating is done; nothing in the calculation calls it.
 */
export function official(q: Pick<Rated, 'record' | 'lfr' | 'lrfr'>): { inventory: number; operating: number | null; calc: Rating; factor: number } | null {
  const r = q.record.rating; if (!r.tons || !r.inventory) return null; const lrfr = LRFR.has(r.method), calc = lrfr ? q.lrfr : q.lfr; return { inventory: r.inventory / TONNE, operating: r.operating ? r.operating / TONNE : null, calc, factor: 36 };
}
const LRFR = new Set(['3', '8', 'C', 'F']);
/** Eight letters and digits that stand for the input and the rules (FNV-1a, 32 bits, in base 36). */
export function fingerprint(text: string): string { let h = 2166136261, g = 84696351; for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h = Math.imul(h ^ c, 16777619); g = Math.imul(g ^ c, 709607); } return ((h >>> 0).toString(36).padStart(7, '0').slice(-4) + (g >>> 0).toString(36).padStart(7, '0').slice(-4)).toUpperCase(); }
