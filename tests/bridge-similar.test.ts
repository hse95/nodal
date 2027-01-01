/** Similar bridges: which ones count, in which order, and what they do to the reserve and the range. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { readRecord, type BridgeRecord } from '../src/bridge/record';
import { blind, estimate, rateBridge } from '../src/bridge/rating';
import { findSimilar, practiceOf, rank, RANGE, similarWhere, unlike, weightedMedian } from '../src/bridge/similar';

const raw = { STATE_CODE_001: '20', COUNTY_CODE_003: '161', STRUCTURE_NUMBER_008: '000000000000100', FEATURES_DESC_006A: 'RIVER', FACILITY_CARRIED_007: 'ROAD', LOCATION_009: '', LATDD: 39.2, LONGDD: -96.5, YEAR_BUILT_027: 1975, YEAR_RECONSTRUCTED_106: 0, TRAFFIC_LANES_ON_028A: 2, ADT_029: 100, DESIGN_LOAD_031: '5', DEGREES_SKEW_034: 0, STRUCTURE_KIND_043A: '3', STRUCTURE_TYPE_043B: '02', MAIN_UNIT_SPANS_045: 1, APPR_SPANS_046: 0, MAX_SPAN_LEN_MT_048: 18, STRUCTURE_LEN_MT_049: 18.6, ROADWAY_WIDTH_MT_051: 9.8, DECK_WIDTH_MT_052: 10.7, DECK_STRUCTURE_TYPE_107: '1', SURFACE_TYPE_108A: '1', SUPERSTRUCTURE_COND_059: '7', OWNER_022: '01', INV_RATING_METH_065: '1', INVENTORY_RATING_066: 30, OPR_RATING_METH_063: '1', OPERATING_RATING_064: 50 };
const at = (o: Record<string, unknown>): BridgeRecord => readRecord({ ...raw, ...o });
const me = at({}), others = Array.from({ length: 14 }, (_, i) => at({ STRUCTURE_NUMBER_008: String(200 + i), LATDD: 39.2 + i / 10, YEAR_BUILT_027: 1975 + (i % 5), MAX_SPAN_LEN_MT_048: 18 + (i % 4) * 0.4 }));
afterEach(() => vi.unstubAllGlobals());

describe('similar bridges', () => {
  it('the bridge itself never counts, whatever zeros stand before its number, and the order does not depend on the order of the answer', () => {
    const list = rank(me, [at({ STRUCTURE_NUMBER_008: '100' }), ...others]); expect(list).toHaveLength(10); expect(list.some(t => /^0*100$/.test(t.record.id))).toBe(false); expect(rank(me, [...others].reverse()).map(t => t.record.id)).toEqual(list.map(t => t.record.id));
    for (let i = 1; i < list.length; i++) expect(list[i].distance).toBeGreaterThanOrEqual(list[i - 1].distance);
  });
  it('10 % of span, 6 years, another design load and 120 miles each count one point', () => {
    expect(unlike(me, me).distance).toBe(0); expect(unlike(me, at({ MAX_SPAN_LEN_MT_048: 18 * Math.exp(0.1) })).distance).toBeCloseTo(1, 2); expect(unlike(me, at({ YEAR_BUILT_027: 1981 })).distance).toBeCloseTo(1, 9); expect(unlike(me, at({ DESIGN_LOAD_031: '2' })).distance).toBe(1); expect(unlike(me, at({ LATDD: 39.2 + 120 / 69 })).distance).toBeCloseTo(1, 6); expect(unlike(me, at({ OWNER_022: '02' })).distance).toBe(0.5);
  });
  it('asks for the same state, kind and type only, and refuses a bridge outside the US', () => { const w = similarWhere(me); expect(w).toContain("STATE_CODE_001='20'"); expect(w).toContain("IN ('3','4')"); expect(w).toContain('MAX_SPAN_LEN_MT_048>=14.4'); expect(() => similarWhere({ ...me, state: '' })).toThrow(/one US state/); });
  it('weighted median', () => { expect(weightedMedian([3, 1, 2], [1, 1, 1])).toBe(2); expect(weightedMedian([1, 2], [1, 1])).toBe(1.5); expect(weightedMedian([1, 10], [100, 1])).toBeLessThan(1.1); });
  it('official ratings that are all 20 % above the calculation: expect 20 % more here too, in the narrowest range', async () => {
    const q = at({ STRUCTURE_NUMBER_008: '300' }), calc = 36 * rateBridge(q).lfr.inventory, same = Array.from({ length: 6 }, (_, i) => at({ STRUCTURE_NUMBER_008: String(300 + i), INVENTORY_RATING_066: 1.2 * calc * 0.90718474 })), p = await practiceOf(rank(me, same));
    expect(p.ratio).toBeCloseTo(1.2, 3); expect(p.range[1]).toBe(p.ratio); expect(Math.log(p.range[2] / p.ratio)).toBeCloseTo(RANGE.width * RANGE.floor, 2); const e = estimate(rateBridge(blind(me)), p.range)!; expect(e.best / (36 * rateBridge(me).lfr.inventory)).toBeCloseTo(1.2, 3); expect(e.text).toContain('similar bridges');
  });
  it('fewer than four: a wide range, and the estimate says that it is not to be relied on', async () => { const p = await practiceOf(rank(me, others.slice(0, 3))); expect(p.range).toEqual([0.5, 1, 2]); const e = estimate(rateBridge(me), p.range)!; expect(e.label).toBe('Do not rely on this estimate'); expect(e.text).toContain('too few similar bridges'); });
  it('has no effect once the section is given', () => { expect(estimate(rateBridge(me, { girder: 'W36X150', range: [0.8, 1.1, 1.4] }), [0.8, 1.1, 1.4])!.trust).toBe('part'); expect(estimate(rateBridge(me, { girder: 'W36X150', range: [0.8, 1.1, 1.4] }))!.high).toBeCloseTo(36 * rateBridge(me, { girder: 'W36X150' }).lfr.inventory, 9); });
  it('reads every page of a long answer', async () => {
    const calls: string[] = []; vi.stubGlobal('fetch', async (_: string, o: { body: URLSearchParams }) => { const from = Number(o.body.get('resultOffset')); calls.push(String(from)); return { ok: true, json: async () => ({ exceededTransferLimit: from === 0, features: others.slice(from ? 7 : 0, from ? 14 : 7).map(r => ({ attributes: r.raw })) }) }; });
    expect((await findSimilar(me)).map(t => t.record.id)).toEqual(rank(me, others).map(t => t.record.id)); expect(calls).toEqual(['0', '2000']);
  });
  it('blind test: 169 bridges drawn at random, rated and sealed before their official ratings were read', () => {
    const rows = readFileSync(new URL('./fixtures/nbi-similar.csv', import.meta.url), 'utf8').trim().split('\n').slice(1).map(l => l.split(',')), n = (x: string) => (x === '' ? NaN : Number(x)), all = rows.map(a => ({ set: a[0], off: n(a[4]), calc: n(a[5]), lo: n(a[6]), best: n(a[7]), hi: n(a[8]) })), close = (v: number[]) => v.filter(x => x > 0.8 && x < 1.25).length / v.length;
    expect(all).toHaveLength(169); for (const set of ['A', 'B']) expect(close(all.filter(a => a.set === set).map(a => (a.best || a.calc) / a.off))).toBeGreaterThan(0.7);
    expect(close(all.map(a => a.calc / a.off))).toBeLessThan(0.6); const has = all.filter(a => a.hi > 0), inside = (v: typeof has) => v.filter(a => a.off >= a.lo && a.off <= a.hi).length / v.length; expect(inside(has)).toBeGreaterThan(0.77);
    const fair = has.filter(a => a.hi / a.lo <= 1.8), rough = has.filter(a => a.hi / a.lo > 1.8); expect(close(fair.map(a => a.best / a.off))).toBeGreaterThan(0.78); expect(close(rough.map(a => a.best / a.off))).toBeLessThan(0.6);
  });
});
