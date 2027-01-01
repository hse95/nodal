/** One call from a record to everything the page and the report show; the same input gives the same output and the same fingerprint. */
import { inferSlab, type Fact, type Known } from './infer';
import { inferGirder } from './infer-girder';
import type { BridgeRecord } from './record';
import { rateGirder, type GirderBridge, type GirderRating } from './girder';
import { rateSlab, type SlabBridge, type SlabRating } from './slab';
import { girderLine, slabLine, type CheckLine } from './steps';

/** Changes whenever a formula or a rule changes, so a rating can be traced to the rules that made it. */
export const RULES = 'bridge 1.3 (January 2027)';
export const TONNE = 0.90718474;
/** What someone saw on the bridge. A crack is shown and written down; a loss of steel lowers the strength in that span. */
export interface Observation { kind: 'crack' | 'loss'; face: 'bottom' | 'top'; span: number; at: number; percent: number; note: string }
export interface Rating { method: 'LRFR' | 'LFR'; load: string; lines: CheckLine[]; governing: CheckLine; inventory: number; operating: number; tons?: { inventory: number; operating: number }; notes: string[] }
export interface Inferred { bridge: SlabBridge | GirderBridge; facts: Fact<any>[]; design: string; section?: string; outline?: number[][] }
/** Between which multiples of an estimate two in three official inventory ratings lay, and for how many bridges, when no similar bridges are at hand: 550 in all 50 states that were drawn at random and rated only after rules 1.2 were final (tests/fixtures/nbi-blind.csv). */
export const SPREAD = { slab: [0.78, 1.3, 95], prestressed: [0.84, 1.27, 137], steel: [0.76, 1.3, 254], tbeam: [0.82, 1.35, 64] } as const;
const MAIN = ['bottom', 'Aps', 'AsBottom', 'plates', 'girder'];
/** How far an estimate can be trusted. Where similar bridges agree (upper end at most 1.8 times the lower one), 80 % of 111 blind estimates came within 25 %; otherwise 54 % of 54, and 1 of 4 beyond 2.8 times. */
export const trustOf = (lo: number, hi: number, no = false, alone = false): ['fair' | 'rough' | 'none', string] => (no || hi / lo > 2.8 ? ['none', 'Do not rely on this estimate'] : !alone && hi / lo <= 1.8 ? ['fair', 'Fair estimate'] : ['rough', 'Rough estimate']);
/** Whether the main steel is assumed, and what that means, in words. Null when it was given. */
export function estimate(q: Pick<Rated, 'inferred' | 'lfr'>, range?: number[]): { assumed: number; of: number; low: number; high: number; best: number; range: number[]; /** how far it can be trusted */ trust: 'fair' | 'rough' | 'none'; label: string; text: string } | null {
  const f = q.inferred.facts.filter(x => x.key !== 'condition'), b = q.inferred.bridge, k = 'kind' in b ? b.kind : 'slab', key = k === 'steel' ? ['girder', 'plates'] : MAIN.slice(0, 3); if (!f.some(x => key.includes(x.key) && x.source === 'rule')) return null;
  const [lo, mid, hi, n] = range?.length === 3 ? [...range, 0] : [SPREAD[k][0], 1, SPREAD[k][1], SPREAD[k][2]], what = k === 'steel' ? 'size of the girders is' : 'main steel is', t = 36 * q.lfr.inventory, low = lo * t, high = hi * t, poor = (q.inferred.facts.find(x => x.key === 'condition')?.value ?? 1) < 0.9 ? ' The superstructure is in poor condition, and lost steel is not in the calculation: only an inspection can tell.' : '';
  const [trust, label] = trustOf(lo, hi, !!poor, !range);
  return { trust, label, low, high, best: mid * t, range: [lo, mid, hi], assumed: f.filter(x => x.source === 'rule').length, of: f.length, text: `The ${what} assumed, not known. The official inventory rating probably lies between ${low.toFixed(0)} and ${high.toFixed(0)} tons${n ? `: so it was for two in three of ${n} test bridges` : hi / lo > 3.9 && mid === 1 ? '; there are too few similar bridges to check it against' : `, most likely near ${(mid * t).toFixed(0)}, judging by similar bridges`}.${poor}` };
}
export interface Rated { record: BridgeRecord; form: 'slab' | 'girder'; inferred: Inferred; lfr: Rating; lrfr: Rating; fingerprint: string }

const ofSlab = (q: SlabRating, b: SlabBridge): Rating => { const lines = q.points.map(p => slabLine(p, q.method === 'LRFR', b.fc, b.fy, b.condition)); return { ...pick(q), lines, governing: lines[q.points.indexOf(q.governing)] }; };
const ofGirder = (q: GirderRating, b: GirderBridge): Rating => { const lines = q.points.map(p => girderLine(p, q.method === 'LRFR', q.factors, b.spacing, b.kind === 'tbeam', b.condition)); return { ...pick(q), lines, governing: lines[q.points.indexOf(q.governing)] }; };
const pick = (q: SlabRating | GirderRating) => ({ method: q.method, load: q.load, inventory: q.inventory, operating: q.operating, tons: q.tons, notes: q.notes });
const isSlab = (r: BridgeRecord) => r.type === '01';

/** The steel of each part, in the order in which the observations count it. */
export function lose(b: SlabBridge | GirderBridge, seen: Observation[]): void {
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
/** Values that were given but have no place in a bridge of this kind, by name: nobody should think that they count. */
export const unused = (known: Known, q: Inferred): string[] => Object.keys(known).filter(k => !['from', 'range'].includes(k) && (known as any)[k] !== undefined && !q.facts.some(f => f.key === k));
/** Eight letters and digits that stand for the bridge, what was seen on it, and the rules. */
export const ratingId = (b: SlabBridge | GirderBridge, seen: Observation[]): string => fingerprint(JSON.stringify([RULES, b, seen.map(o => [o.kind, o.face, o.span, o.at, o.percent])]));
const rated = new Map<string, Omit<Rated, 'record'>>();
export function rateBridge(record: BridgeRecord, known: Known = {}, seen: Observation[] = []): Rated {
  // Several components of a canvas ask for the same rating.
  const key = JSON.stringify([blind(record), known, seen]); let t = rated.get(key); if (!t) { t = calculate(record, known, seen); rated.set(key, t); if (rated.size > 20) rated.delete(rated.keys().next().value!); }
  return { record, ...t };
}
function calculate(record: BridgeRecord, known: Known, seen: Observation[]): Omit<Rated, 'record'> {
  const inferred = inferBridge(record, known), b = inferred.bridge; lose(b, seen); const girder = 'kind' in b;
  const lfr = girder ? ofGirder(rateGirder(b, 'LFR', undefined, 'HS20', 20), b) : ofSlab(rateSlab(b, 'LFR'), b), lrfr = girder ? ofGirder(rateGirder(b, 'LRFR', undefined, 'HS20', 20), b) : ofSlab(rateSlab(b, 'LRFR'), b);
  return { form: girder ? 'girder' : 'slab', inferred, lfr, lrfr, fingerprint: ratingId(b, seen) };
}
/**
 * The official rating in US tons of the HS20 truck, and the method here that it has to be held against: a record by LRFR
 * states the HL-93 factor times 36 tons. Only for a comparison after the rating is done; nothing in the calculation calls it.
 */
export function official(q: Pick<Rated, 'record' | 'lfr' | 'lrfr'>): { inventory: number; operating: number | null; calc: Rating; factor: number } | null {
  const o = officialTons(q.record); return o && { inventory: o.inventory, operating: o.operating, calc: o.lrfr ? q.lrfr : q.lfr, factor: 36 };
}
export function officialTons(r: BridgeRecord): { inventory: number; operating: number | null; lrfr: boolean } | null { const q = r.rating; return !q.tons || !q.inventory ? null : { inventory: q.inventory / TONNE, operating: q.operating ? q.operating / TONNE : null, lrfr: LRFR.has(q.method) }; }
const LRFR = new Set(['3', '8', 'C', 'F']);
/** Eight letters and digits that stand for the input and the rules (FNV-1a, 32 bits, in base 36). */
export function fingerprint(text: string): string { let h = 2166136261, g = 84696351; for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h = Math.imul(h ^ c, 16777619); g = Math.imul(g ^ c, 709607); } return ((h >>> 0).toString(36).padStart(7, '0').slice(-4) + (g >>> 0).toString(36).padStart(7, '0').slice(-4)).toUpperCase(); }
