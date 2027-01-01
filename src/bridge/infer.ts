/**
 * What the public record does not hold about a slab bridge: its depth, its bars and its materials. They follow from the
 * record by fixed rules, each with its source, so the same record always gives the same bridge. Every value can be
 * replaced by a measured one or one from the plans, and the report says which is which.
 *
 * The bars come from designing the slab again, the way it was designed in its time: for the design load of the record,
 * by allowable stresses or by load factors, with the distribution and impact of the Standard Specifications.
 */
import { flexure, lfdImpact, lrfdStrip, rateSlab, type OldLoad, type SlabBridge, type SlabPoint } from './slab';
import type { BridgeRecord } from './record';
import { designLoad, reserveOf } from './practice';

export type Source = 'record' | 'rule' | 'measured' | 'plans';
export interface Fact<T = number> { key: string; label: string; value: T; unit: string; source: Source; why: string; /** key of the source in refs.ts */ ref?: string }
export interface Inferred { bridge: SlabBridge; facts: Fact<any>[]; design: string }
/** Values that replace the rules: from plans or from a measurement, in the units of SlabBridge. */
export interface Known { spans?: number[]; depth?: number; haunchDepth?: number; haunchLength?: number; fc?: number; fy?: number; bottom?: number[]; top?: number[]; overlay?: number; barrier?: number; cover?: number; coverTop?: number;
  /** Girder bridges. */ count?: number; spacing?: number; deckDepth?: number; fcGirder?: number; fpu?: number; fpe?: number; girder?: string; Aps?: number; stirrups?: number[]; Fy?: number; composite?: number; plates?: number[]; web?: number; AsBottom?: number; AsTop?: number; /** bottom of a prestressed girder to the center of its strands, at midspan and at the ends [in] */ strandY?: number; strandEnd?: number; /** distance of the cross-frames [ft] */ brace?: number; /** how much more than its design load the section was chosen for */ reserve?: number; /** how far the rating may be off while the section is assumed, from similar bridges: lower end, most likely value and upper end as multiples of it */ range?: number[];
  from?: Record<string, 'measured' | 'plans' | 'rule'> }

/** A bridge entered by hand has no item numbers and no public record. */
export const wording = (r: BridgeRecord, facts: Fact<any>[]): Fact<any>[] => (r.source === 'nbi' ? facts : facts.map(f => ({ ...f, source: f.source === 'record' ? 'plans' : f.source, ref: f.ref === 'nbi' || f.ref === 'code' ? undefined : f.ref, why: f.source === 'record' && f.key === 'spans' ? 'Entered by hand.' : f.why.replace(/ ?\(items? [^)]*\)/g, '').replace('The record has no', 'There is no').replace('in the record', 'given') })));
export const GIVEN = (from?: string): string => (from === 'measured' ? 'Measured.' : from === 'rule' ? RESERVE : 'Given by you.');
/** Why the sections are a little stronger than the design load asks for. */
export const RESERVE = 'The section is chosen for the dead load and ρ times the live load: what bridges of this kind, time and state had on average. Not used once the section is given.';
const half = (x: number) => Math.ceil(x * 2 - 1e-9) / 2;
/** Where the calculation does not apply, a sentence that says why; null when it does. */
export function notCovered(r: BridgeRecord): string | null {
  if (!(r.maxSpan > 0 && r.length > 0 && r.deck > 0)) return 'The record has no span, length or width.';
  const concrete = ['1', '2'].includes(r.kind), steel = ['3', '4'].includes(r.kind), ps = ['5', '6'].includes(r.kind);
  if (!((r.type === '01' && concrete) || (r.type === '02' && (concrete || steel || ps)) || (r.type === '04' && concrete))) return 'This kind of bridge is not in the calculation. It rates concrete slabs, T-beams, and prestressed or steel girders with a concrete deck.';
  if (r.type === '02' && /^[3-8]$/.test(r.deckType ?? '')) return 'The deck is of steel or timber. The calculation takes girders with a concrete deck.';
  if (ps && r.maxSpan > 200) return 'The span is longer than one precast girder can be. Such bridges are spliced or cast in place, and the calculation does not take them.';
  if (r.deck < 12) return 'The deck is too narrow for a truck lane.';
  if (r.spans > 12) return 'The record has more spans than the calculation takes.';
  return null;
}

export function inferSlab(r: BridgeRecord, known: Known = {}): Inferred {
  const no = notCovered(r); if (no) throw new Error(no);
  const facts: Fact<any>[] = [], put = <T>(key: string, label: string, unit: string, given: T | undefined, rule: () => T, why: string, source: Source = 'rule'): T => { const value = given ?? rule(); facts.push({ key, label, value, unit, source: given !== undefined ? known.from?.[key] ?? 'plans' : source, why: given !== undefined ? GIVEN(known.from?.[key]) : why, ref: given !== undefined ? undefined : source === 'record' ? 'nbi' : /8\.9\.2|Standard Spec/.test(why) ? 'std' : /6A\.5\.2/.test(why) ? 'mbe+caltrans' : /Evaluation/.test(why) ? 'mbe' : undefined }); return value; };
  const n = Math.max(1, r.spans), simple = r.kind === '1' || n === 1, L = r.maxSpan, year = r.rebuilt > r.built ? r.rebuilt : r.built, R2 = (x: number) => Math.round(x * 100) / 100;
  const spans = put('spans', 'Spans', 'ft', known.spans, () => {
    if (r.spanList) return simple ? [L] : r.spanList;
    if (n === 1) return [L]; const end = R2((r.length - (n - 2) * L) / 2);
    return r.approachSpans > 0 || n === 2 || end >= L || end < 0.5 * L ? Array.from({ length: n }, () => (n === 2 && !(r.approachSpans > 0) ? R2(Math.min(L, r.length / 2)) : L)) : [end, ...Array.from({ length: n - 2 }, () => L), end];
  }, n === 1 ? 'The span of the record (item 48).' : 'The longest span (item 48) for the inner spans; the end spans share what is left of the length (item 49).', 'record');
  const long = Math.max(...spans), haunched = !simple && long >= 30;
  const depth = put('depth', haunched ? 'Slab depth between the haunches' : 'Slab depth', 'in', known.depth, () => half(haunched ? 12 * long / 36 : simple ? Math.max(12 * 1.2 * (long + 10) / 30, 6.5) : Math.max(12 * (long + 10) / 30, 6.5)),
    haunched ? 'Span / 36, rounded up to half an inch: the proportion of published haunched slab designs. Worth measuring.' : `${simple ? '1.2 ' : ''}(S + 10) / 30: the least depth of the Standard Specifications, table 8.9.2. Worth measuring.`);
  let haunch: SlabBridge['haunch'];
  if (haunched) { const D = put('haunchDepth', 'Slab depth at the piers', 'in', known.haunchDepth, () => half(1.65 * depth), '1.65 times the depth in the span. Worth measuring.'), l = put('haunchLength', 'Length of the haunch from the pier', 'ft', known.haunchLength, () => half(0.16 * long), '0.16 of the longest span.'); haunch = { depth: D, length: l }; }
  const fc = put('fc', 'Concrete strength f′c', 'ksi', known.fc, () => (year < 1959 ? 2.5 : year < 1980 ? 3 : 4), year < 1959 ? 'Built before 1959: 2.5 ksi (Manual for Bridge Evaluation, table 6A.5.2.1-1).' : year < 1980 ? 'Built from 1959 on: 3 ksi (Manual for Bridge Evaluation, table 6A.5.2.1-1).' : 'Built from 1980 on: 4 ksi, the usual bridge concrete. An assumption.');
  const fy = put('fy', 'Yield stress of the bars fy', 'ksi', known.fy, () => (year < 1954 ? 33 : year < 1980 ? 40 : 60), year < 1954 ? 'Unknown steel before 1954: 33 ksi (Manual for Bridge Evaluation, table 6A.5.2.2-1).' : year < 1980 ? 'Unknown steel from 1954 on: 40 ksi (Manual for Bridge Evaluation, table 6A.5.2.2-1).' : 'Built from 1980 on: Grade 60. An assumption.');
  const overlay = put('overlay', 'Overlay', 'lb/ft²', known.overlay, () => (r.surface === '6' ? 24 : r.surface === '8' ? 36 : ['2', '3', '4', '5'].includes(r.surface) ? 25 : 0), r.surface === '6' ? 'Bituminous surface (item 108A): 2 in at 144 lb/ft³.' : r.surface === '8' ? 'Gravel surface (item 108A): 4 in.' : ['2', '3', '4', '5'].includes(r.surface) ? 'Concrete or epoxy overlay (item 108A): 2 in.' : 'No separate overlay in the record (item 108A).');
  const barrier = put('barrier', 'Barriers, each', 'lb/ft', known.barrier, () => (year < 1965 ? 200 : 390), year < 1965 ? 'A light curb and rail. An assumption.' : 'A concrete barrier. An assumption.');
  const cb = put('cover', 'Bottom bars: face to center', 'in', known.cover, () => 2, '1.5 in of cover and half of a #8 bar.'), ct = put('coverTop', 'Top bars: face to center', 'in', known.coverTop, () => 3, '2.5 in of cover and half of a #8 bar.');
  const c = r.condition.superstructure, condition = c === null || c >= 6 ? 1 : c === 5 ? 0.95 : 0.85;
  facts.push({ key: 'condition', label: 'Condition factor φc', value: condition, unit: '', source: 'record', why: c === null ? 'No condition in the record: 1.' : `Superstructure condition ${c} (item 59): ${c >= 6 ? 'good' : c === 5 ? 'fair' : 'poor'} (Manual for Bridge Evaluation, table 6A.4.2.3-1). Used by LRFR only.`, ref: 'mbe' });
  const shell: SlabBridge = { spans: simple ? [long] : spans, depth, haunch, width: r.deck, roadway: r.roadway || r.deck, skew: r.skew, fc, fy, wc: 150, dc: R2(2 * barrier / r.deck), dw: overlay, condition, bottom: [], top: [] };
  const ns = shell.spans.length, D = haunch?.depth ?? depth, db = depth - cb, dt = D - ct; shell.bottom = Array.from({ length: ns }, () => ({ As: 1, d: db })); shell.top = Array.from({ length: ns - 1 }, () => ({ As: 1, d: dt }));
  // ---- design again
  const { load, code } = designLoad(r, year, 'slab'), lrfd = code === 'lrfd', wsd = code === 'asd', rho = put('reserve', 'Design reserve ρ', '', known.reserve, () => reserveOf(r, 'slab', code), RESERVE);
  const fs = fy <= 33 ? 18 : fy <= 40 ? 20 : 24, demand = lrfd ? rateSlab(shell, 'LRFR') : rateSlab(shell, 'LFR', undefined, load);
  const need = (p: SlabPoint): number => {
    const s = p.sign, dead = s * p.MDC, wear = s * p.MDW, ll = rho * Math.max(0, s * p.MLL), d = p.d;
    if (wsd) { const nn = Math.round(29000 / (57 * Math.sqrt(1000 * fc))), k = nn * 0.4 * fc / (nn * 0.4 * fc + fs), j = 1 - k / 3; return 12 * (dead + wear + ll) / (fs * j * d); }
    const Mu = lrfd ? 1.25 * dead + 1.5 * wear + 1.75 * ll : 1.3 * (dead + wear + 5 / 3 * ll), q = Mu * 12 / 0.9, b = 0.85 * fc * 12;
    return b * (d - Math.sqrt(Math.max(0, d * d - 2 * q / b))) / fy;
  };
  const min = (h: number, d: number) => { const Mcr = 1.2 * 7.5 * Math.sqrt(1000 * fc) / 1000 * 12 * h * h / 6 / 12; let lo = 0, hi = 5; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (0.9 * flexure(m, d, fc, fy).Mn < Mcr) lo = m; else hi = m; } return wsd ? 0 : hi; };
  const up = (x: number) => Math.ceil(x * 100 - 1e-6) / 100, bottomNeed = shell.spans.map((_, i) => up(Math.max(min(depth, db), ...demand.points.filter(p => p.sign > 0 && p.span === i).map(need)))), topNeed = Array.from({ length: ns - 1 }, (_, i) => up(Math.max(min(D, dt), need(demand.points.find(p => p.sign < 0 && p.span === i)!))));
  const design = lrfd ? 'LRFD for HL-93' : wsd ? `allowable stresses for ${load} (steel ${fs} ksi, concrete 0.4 f′c)` : `load factors for ${load}, 1.3 (D + 5/3 (L + I))`;
  const how = `Designed again by ${design}${r.load === null ? '. The record has no design load: the usual one of the time was taken' : ''}. Bars from the plans or a scan are far better.`;
  const pad = (given: number[] | undefined, k: number) => (given ? Array.from({ length: k }, (_, i) => given[Math.min(i, given.length - 1)]) : undefined);
  const bottom = put('bottom', 'Bottom bars of the spans', 'in²/ft', pad(known.bottom, ns), () => bottomNeed, how), top = ns > 1 ? put('top', 'Top bars over the piers', 'in²/ft', pad(known.top, ns - 1), () => topNeed, how) : [];
  shell.bottom = bottom.map(As => ({ As, d: db })); shell.top = top.map(As => ({ As, d: dt }));
  return { bridge: shell, facts: wording(r, facts), design };
}
export { lfdImpact, lrfdStrip };
