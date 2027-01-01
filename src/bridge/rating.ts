/** One call from a record to everything the page and the report show; the same input gives the same output and the same fingerprint. */
import { inferSlab, type Fact, type Known } from './infer';
import { inferGirder } from './infer-girder';
import { alertsOf, type BridgeRecord } from './record';
import { rateGirder, type GirderBridge, type GirderRating } from './girder';
import { rateSlab, type SlabBridge, type SlabRating } from './slab';
import { girderLine, slabLine, type CheckLine } from './steps';

/** Changes whenever a formula or a rule changes, so a rating can be traced to the rules that made it. */
export const RULES = 'bridge 1.3.1 (January 2027)';
export const TONNE = 0.90718474;
/** What someone saw on the bridge. A crack is shown and written down; a loss of steel lowers the strength in that span. */
export interface Observation { kind: 'crack' | 'loss'; face: 'bottom' | 'top'; span: number; at: number; percent: number; note: string }
export interface Rating { method: 'LRFR' | 'LFR'; load: string; lines: CheckLine[]; governing: CheckLine; inventory: number; operating: number; tons?: { inventory: number; operating: number }; notes: string[] }
export interface Inferred { bridge: SlabBridge | GirderBridge; facts: Fact<any>[]; design: string; section?: string; outline?: number[][] }
/** Between which multiples of an estimate two in three official inventory ratings lay, and for how many bridges, when no similar bridges are at hand: 550 in all 50 states that were drawn at random and rated only after rules 1.2 were final (tests/fixtures/nbi-blind.csv). */
export const SPREAD = { slab: [0.78, 1.3, 95], prestressed: [0.84, 1.27, 137], steel: [0.76, 1.3, 254], tbeam: [0.82, 1.35, 64] } as const;
const MAIN = ['bottom', 'Aps', 'AsBottom', 'plates', 'girder'];
/** How far an estimate can be trusted. Where similar bridges agree (upper end at most 1.8 times the lower one), about 80 % of the blind estimates came within 25 %; otherwise about half (theory manual 11.5). */
export const trustOf = (lo: number, hi: number, no = false, alone = false): ['fair' | 'rough' | 'none', string] => (no || hi / lo > 2.8 ? ['none', 'Do not rely on this estimate'] : !alone && hi / lo <= 1.8 ? ['fair', 'Fair estimate'] : ['rough', 'Rough estimate']);
/** What the blind test showed about the bridges that matter most. */
export const WEAK = 'Weak bridges are often overestimated: of 8 test bridges with an official rating below 20 tons, 6 were estimated at twice that or more.';
export type Trust = 'fair' | 'rough' | 'none' | 'part';
export interface Estimate { /** still assumed */ assumed: number; of: number; low: number; high: number; best: number; /** the three as multiples of the calculated rating */ range: number[]; trust: Trust; label: string; text: string; /** warnings from the record */ alerts: string[] }
/** What stands between this calculation and a rating of the bridge: inputs that are assumed, and warnings on record. Null when there is neither. */
export function estimate(q: Rated, range: number[] | undefined = q.range): Estimate | null {
  const f = q.inferred.facts.filter(x => x.key !== 'condition'), b = q.inferred.bridge, k = 'kind' in b ? b.kind : 'slab', key = k === 'steel' ? ['girder', 'plates'] : MAIN.slice(0, 3), alerts = q.alerts, t = 36 * (q.by === 'LRFR' ? q.lrfr : q.lfr).inventory, main = f.some(x => key.includes(x.key) && x.source === 'rule'), rest = f.filter(x => x.source === 'rule' && (main || x.key !== 'reserve')), n0 = (x: number) => x.toFixed(0); if (!rest.length && !alerts.length) return null;
  const say = (text: string) => [...alerts, text].filter(Boolean).join(' '), common = { assumed: rest.length, of: f.length, alerts };
  if (!main) {
    const lo = q.bare === undefined ? 1 : Math.min(1, Math.max(0, 36 * q.bare / t)), names = rest.map(x => x.label.replace(/ f′c| fy| Fy/, '').replace(/^./, c => c.toLowerCase()));
    return { ...common, trust: alerts.length ? 'none' : 'part', label: alerts.length ? 'Do not rely on this result' : 'Partly assumed', low: lo * t, high: t, best: t, range: [lo, 1, 1], text: say(rest.length ? `Still assumed: ${names.join(', ')}. Until they are known, this is not a rating of this bridge.${lo < 1 ? ` If the deck does not act together with the girders, it is ${n0(lo * t)} tons.` : ''}` : '') };
  }
  const [lo, mid, hi, n] = range?.length === 3 ? [...range, 0] : [SPREAD[k][0], 1, SPREAD[k][1], SPREAD[k][2]], low = lo * t, high = hi * t, [trust, label] = trustOf(lo, hi, !!alerts.length, !range);
  return { ...common, trust, label, low, high, best: mid * t, range: [lo, mid, hi], text: say(`The ${k === 'steel' ? 'size of the girders is' : 'main steel is'} assumed, not known. The official inventory rating probably lies between ${n0(low)} and ${n0(high)} tons${n ? `: so it was for two in three of ${n} test bridges` : hi / lo > 3.9 && mid === 1 ? '; there are too few similar bridges to check it against' : `, most likely near ${n0(mid * t)}, judging by similar bridges`}. ${WEAK}`) };
}
export interface Rated { record: BridgeRecord; form: 'slab' | 'girder'; inferred: Inferred; lfr: Rating; lrfr: Rating; fingerprint: string; /** the method that the estimate goes by */ by: 'LFR' | 'LRFR'; alerts: string[]; range?: number[]; /** inventory factor by that method if the deck does not act with steel girders, while that is assumed */ bare?: number }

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
/** The record as the calculation sees it: without the official rating and without anything that follows from it, except the warnings (shown, never used in a formula) and the name of the official method. */
export const blind = (r: BridgeRecord): BridgeRecord => ({ ...r, alerts: r.alerts ?? alertsOf(r), by: byOf(r), rating: { method: '', inventory: null, operating: null, tons: true }, posted: '', postingEval: '', raw: {} });
export const byOf = (r: BridgeRecord): 'LFR' | 'LRFR' => r.by ?? (LRFR.has(r.rating.method) || (!r.rating.method && r.load === 'HL-93') ? 'LRFR' : 'LFR');
const kept = new Map<string, string>();
export function inferBridge(record: BridgeRecord, known: Known = {}): Inferred {
  // The design of unknown steel takes a moment; the page and every component of a canvas ask for the same bridge. Each gets its own copy.
  sane(known, record); const r = blind(record), key = JSON.stringify([r, known]); let t = kept.get(key); if (!t) { t = JSON.stringify(isSlab(r) ? inferSlab(r, known) : inferGirder(r, known)); kept.set(key, t); if (kept.size > 40) kept.delete(kept.keys().next().value!); }
  return JSON.parse(t) as Inferred;
}
/** Values that were given but have no place in a bridge of this kind, by name: nobody should think that they count. */
export const unused = (known: Known, q: Inferred): string[] => Object.keys(known).filter(k => !['from', 'range'].includes(k) && (known as any)[k] !== undefined && !q.facts.some(f => f.key === k));
/** Eight letters and digits that stand for the bridge, what was seen on it, the range from similar bridges, the method and the rules. */
export const ratingId = (b: SlabBridge | GirderBridge, seen: Observation[], range?: number[], by?: string): string => fingerprint(JSON.stringify([RULES, b, seen.map(o => [o.kind, o.face, o.span, o.at, o.percent]), range ?? null, by ?? '']));
/** What each value may be, in its own unit. Outside of it the unit is wrong or the value impossible. */
const LIMITS: Record<string, [number, number, string]> = { spans: [5, 400, 'ft'], depth: [5, 120, 'in'], haunchDepth: [5, 150, 'in'], haunchLength: [0, 60, 'ft'], fc: [1.5, 15, 'ksi'], fy: [24, 120, 'ksi'], bottom: [0.05, 15, 'in²/ft'], top: [0, 15, 'in²/ft'], overlay: [0, 300, 'lb/ft²'], barrier: [0, 3000, 'lb/ft'], cover: [0.75, 12, 'in'], coverTop: [0.75, 12, 'in'], count: [2, 40, 'girders'], spacing: [1.5, 20, 'ft'], deckDepth: [3, 20, 'in'], fcGirder: [2.5, 18, 'ksi'], fpu: [150, 300, 'ksi'], fpe: [40, 230, 'ksi'], Aps: [0.3, 60, 'in²'], stirrups: [0.05, 60, ''], Fy: [24, 120, 'ksi'], composite: [0, 1, ''], plates: [0.15, 240, 'in'], web: [3, 80, 'in'], AsBottom: [0.3, 100, 'in²'], AsTop: [0, 150, 'in²'], reserve: [0.3, 5, ''] };
/** Refuses values that cannot be: a strength in MPa instead of ksi, more prestress than the strand can take, girders that do not fit on the deck. */
function sane(known: Known, r: BridgeRecord): void {
  for (const [k, v] of Object.entries(known)) { const q = LIMITS[k]; if (!q || v === undefined) continue; for (const x of Array.isArray(v) ? v : [v]) if (typeof x !== 'number' || !(x >= q[0] && x <= q[1])) throw new Error(`${k} = ${x}: it must lie between ${q[0]} and ${q[1]}${q[2] ? ` ${q[2]}` : ''}. Check the value and its unit.`); }
  if (known.fpe && known.fpe > 0.8 * (known.fpu ?? 270)) throw new Error(`fpe = ${known.fpe} ksi: after losses a strand holds less than 0.8 of its strength fpu.`);
  if (known.count && known.count % 1) throw new Error('The number of girders must be a whole number.'); if (known.count && known.spacing && (known.count - 1) * known.spacing > r.deck + 0.5) throw new Error(`${known.count} girders ${known.spacing} ft apart do not fit under a deck ${r.deck} ft wide.`);
}
const rated = new Map<string, Omit<Rated, 'record'>>();
export function rateBridge(record: BridgeRecord, known: Known = {}, seen: Observation[] = []): Rated {
  // Several components of a canvas ask for the same rating.
  const key = JSON.stringify([blind(record), known, seen]); let t = rated.get(key); if (!t) { t = calculate(record, known, seen); rated.set(key, t); if (rated.size > 20) rated.delete(rated.keys().next().value!); }
  return { record, ...t };
}
function calculate(record: BridgeRecord, known: Known, seen: Observation[]): Omit<Rated, 'record'> {
  const inferred = inferBridge(record, known), b = inferred.bridge; lose(b, seen); const girder = 'kind' in b;
  const lfr = girder ? ofGirder(rateGirder(b, 'LFR', undefined, 'HS20', 20), b) : ofSlab(rateSlab(b, 'LFR'), b), lrfr = girder ? ofGirder(rateGirder(b, 'LRFR', undefined, 'HS20', 20), b) : ofSlab(rateSlab(b, 'LRFR'), b);
for (const q of [lfr, lrfr]) { if (q.lines.some(p => ![p.dead, p.live, p.C, p.inventory].every(Number.isFinite) || Number.isNaN(p.operating))) throw new Error('The calculation gives no finite number with these inputs. Check them.'); if (!(q.inventory > 0)) throw new Error(`With these inputs ${q.governing.where} cannot even carry the weight of the bridge (${q.method}, ${q.governing.check}). Check them.`); }
  const by = byOf(record), deck = inferred.facts.find(f => f.key === 'composite'), steel = inferred.facts.find(f => f.key === 'girder' || f.key === 'plates'); let bare: number | undefined;
  if (deck?.source === 'rule' && Number(deck.value) === 1 && steel && steel.source !== 'rule') { try { const q = calculate(record, { ...known, composite: 0 }, seen); bare = (by === 'LRFR' ? q.lrfr : q.lfr).inventory; } catch { bare = 0; } }
  return { form: girder ? 'girder' : 'slab', inferred, lfr, lrfr, by, alerts: record.alerts ?? alertsOf(record), range: known.range, ...(bare === undefined ? {} : { bare }), fingerprint: ratingId(b, seen, known.range, by) };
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
