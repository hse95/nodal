/**
 * Similar bridges. Bridges of one state, kind, span and time were often designed by the same agency from the same standard
 * plans, and their official ratings are public. Nodal rates the ten most similar ones with the same rules and holds each
 * result against its official rating. What they carry more or less than calculated is expected of the bridge in question as
 * well, and how much they differ among themselves gives the range. This only matters while the section is assumed. A fixed procedure: the same question
 * to the same record gives the same bridges in the same order. The bridge itself is never among them.
 */
import { official, rateBridge } from './rating';
import { NBI_URL, readRecord, recordFields, type BridgeRecord } from './record';

export interface Twin { record: BridgeRecord; /** 0: the same in every respect */ distance: number; miles: number }
export interface Practice { /** official over calculated, weighted median of the similar bridges */ ratio: number; /** lower end, most likely value and upper end, as multiples of the calculated rating */ range: [number, number, number]; used: { record: BridgeRecord; miles: number; calculated: number; official: number; ratio: number }[] }
export const TWINS = 10, FEWEST = 4;
const GROUP: Record<string, string> = { 1: "'1','2'", 2: "'1','2'", 3: "'3','4'", 4: "'3','4'", 5: "'5','6'", 6: "'5','6'" };
const yearOf = (r: BridgeRecord) => Math.max(r.built, r.rebuilt), bare = (id: string) => id.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^0+/, '');
/** The bridge itself. A record that was typed in may carry a wrong number or place, so there a bridge at the same spot, or of the same year and size, counts as itself. */
const itself = (r: BridgeRecord, q: BridgeRecord, miles: number): boolean => q.state === r.state && (bare(q.id) === bare(r.id) || (!!r.spanList && (miles < 0.15 || (yearOf(q) === yearOf(r) && Math.abs(q.maxSpan / r.maxSpan - 1) < 0.01 && Math.abs(q.deck / r.deck - 1) < 0.02))));

/** The condition for a bridge that may count as similar: same state, material and type, a span within 25 %, built within 15 years, with a calculated rating on record. */
export function similarWhere(r: BridgeRecord): string {
  const m = r.maxSpan * 0.3048, y = yearOf(r), g = GROUP[r.kind]; if (!/^\d\d$/.test(r.state)) throw new Error('Similar bridges are looked up in one US state. For a bridge elsewhere leave this component out.'); if (!g) throw new Error('This kind of bridge is not in the calculation.');
  return [`STATE_CODE_001='${r.state}'`, `STRUCTURE_KIND_043A IN (${g})`, `STRUCTURE_TYPE_043B='${r.type}'`, `DECK_STRUCTURE_TYPE_107 IN ('1','2')`, `INV_RATING_METH_065 IN ('1','3','6','8')`, 'INVENTORY_RATING_066>0', 'INVENTORY_RATING_066<99', `MAX_SPAN_LEN_MT_048>=${(0.8 * m).toFixed(1)}`, `MAX_SPAN_LEN_MT_048<=${(1.25 * m).toFixed(1)}`, `((YEAR_BUILT_027>=${y - 15} AND YEAR_BUILT_027<=${y + 15}) OR (YEAR_RECONSTRUCTED_106>=${y - 15} AND YEAR_RECONSTRUCTED_106<=${y + 15}))`].join(' AND ');
}
/** How unlike two bridges are. One point each for 10 % of span, 6 years, another design load, 120 miles. */
export function unlike(a: BridgeRecord, b: BridgeRecord): { distance: number; miles: number } {
  const ln = (p: number, q: number) => Math.abs(Math.log((p || 1) / (q || 1))), miles = Math.hypot((a.lat - b.lat) * 69, (a.lon - b.lon) * 69 * Math.cos(a.lat * Math.PI / 180));
  return { miles, distance: ln(a.maxSpan, b.maxSpan) / 0.1 + Math.abs(yearOf(a) - yearOf(b)) / 6 + (a.loadCode === b.loadCode ? 0 : 1) + (a.kind === b.kind ? 0 : 0.7) + ((a.owner ?? '') === (b.owner ?? '') ? 0 : 0.5) + Math.min(miles, 120) / 120 + ln(a.deck, b.deck) };
}
export function rank(r: BridgeRecord, all: BridgeRecord[], n = TWINS): Twin[] {
  return all.filter(q => Math.abs(yearOf(q) - yearOf(r)) <= 15 && !itself(r, q, unlike(r, q).miles) && q.rating.inventory && q.rating.tons).map(q => ({ record: q, ...unlike(r, q) })).sort((a, b) => a.distance - b.distance || (bare(a.record.id) < bare(b.record.id) ? -1 : 1)).slice(0, n);
}
/** Asks the public record, page by page. */
export async function findSimilar(r: BridgeRecord, n = TWINS): Promise<Twin[]> {
  const where = similarWhere(r), all: BridgeRecord[] = [];
  for (let page = 0; page < 6; page++) {
    const body = new URLSearchParams({ f: 'json', where, outFields: recordFields, returnGeometry: 'false', orderByFields: 'STRUCTURE_NUMBER_008', resultOffset: String(2000 * page), resultRecordCount: '2000' });
    const res = await fetch(NBI_URL, { method: 'POST', body }); if (!res.ok) throw new Error(`The public record answered ${res.status}. Try again.`); const j = await res.json(); if (j.error) throw new Error(`The public record could not be read: ${j.error.message ?? 'no reason given'}. Try again.`);
    all.push(...(j.features ?? []).map((f: any) => readRecord(f.attributes))); if (!j.exceededTransferLimit || !(j.features ?? []).length) break;
  }
  return rank(r, all, n);
}
/** The value below which half of the weight lies. */
export function weightedMedian(v: number[], w: number[]): number {
  const o = v.map((_, i) => i).sort((a, b) => v[a] - v[b]), W = w.reduce((a, b) => a + b, 0); let c = 0; const at = o.map(i => { c += w[i]; return c - w[i] / 2; });
  if (W / 2 <= at[0]) return v[o[0]]; for (let k = 1; k < o.length; k++) if (W / 2 <= at[k]) { const t = (W / 2 - at[k - 1]) / (at[k] - at[k - 1]); return v[o[k - 1]] + t * (v[o[k]] - v[o[k - 1]]); } return v[o[o.length - 1]];
}
/** What bridges vary by even when all similar ones agree, and how many standard deviations the range covers: fitted so that four in five of 449 bridges lay inside, then checked on 165 others: 78 % (tests/fixtures/nbi-similar.csv, theory manual 11.5). */
export const RANGE = { floor: 0.12, width: 1.1 };
/** The inventory rating of a similar bridge in US tons, calculated by the method of its official one, and the official one. Null when it cannot be rated. */
export function judge(record: BridgeRecord): { calculated: number; official: number } | null { try { const q = official(rateBridge(record)); return q ? { calculated: 36 * q.calc.inventory, official: q.inventory } : null; } catch { return null; } }
export type Judge = (records: BridgeRecord[]) => Promise<ReturnType<typeof judge>[]>;
/** From ratings to an expectation. `rate` may do the work elsewhere (run.ts); the result is the same. */
export async function practiceOf(twins: Twin[], rate: Judge = async l => l.map(judge)): Promise<Practice> {
  const used: Practice['used'] = [], logs: number[] = [], w: number[] = [];
  const got = await rate(twins.map(t => t.record));
  for (const [i, t] of twins.entries()) {
    const q = got[i]; if (!q) continue; const k = q.official / q.calculated; if (!(k > 0) || !Number.isFinite(k)) continue;
    used.push({ record: t.record, miles: t.miles, calculated: q.calculated, official: q.official, ratio: k }); logs.push(Math.max(-1.2, Math.min(1.2, Math.log(k)))); w.push(1 / (0.25 + t.distance));
  }
  // An unusual bridge: nothing to hold the calculation against, so the range is wide and the estimate says that it is not to be relied on.
  if (used.length < FEWEST) return { ratio: 1, range: [0.5, 1, 2], used };
  const m = weightedMedian(logs, w), W = w.reduce((a, b) => a + b, 0), s = Math.sqrt(logs.reduce((a, x, i) => a + w[i] * (x - m) ** 2, 0) / W), half = RANGE.width * Math.sqrt(s * s + RANGE.floor ** 2), r3 = (x: number) => Math.round(x * 1000) / 1000;
  return { ratio: r3(Math.exp(m)), range: [r3(Math.exp(m - half)), r3(Math.exp(m)), r3(Math.exp(m + half))], used };
}
