import { describe, expect, it } from 'vitest';
import { flexure, lfdImpact, lfdWheelWidth, lrfdStrip, rateSlab, type SlabBridge } from '../src/bridge/slab';
import { readRecord, recordQuery } from '../src/bridge/record';
import { inferSlab, notCovered } from '../src/bridge/infer';
import { rateBridge, official } from '../src/bridge/rating';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a / b - 1), `${a} vs ${b}`).toBeLessThan(tol);
/**
 * Wisconsin DOT Bridge Manual, examples E18-1 (design) and E45-1 and E45-5 (rating): haunched slab 38 – 51 – 38 ft. The
 * manual gives the haunch as 8 ft from the pier and 28 in deep; the full depth is taken over the width of the pier (2.5 ft).
 */
const WIS: SlabBridge = { spans: [38, 51, 38], depth: 17, haunch: { depth: 28, length: 8, flat: 1.25 }, width: 42.5, roadway: 40, skew: 6, fc: 4, fy: 60, wc: 150, bottom: [{ As: 1.71, d: 14.94 }, { As: 2, d: 14.94 }, { As: 1.71, d: 14.94 }], top: [{ As: 1.88, d: 25.5 }, { As: 1.88, d: 25.5 }], dc: 24, dw: 0, condition: 1 };
/** Riley County, Kansas, as in the National Bridge Inventory. */
const riley = (id: string, year: number, load: string, kind: string, spans: number, L: number, len: number, road: number, deck: number, skew: number, surf: string, cond: string, m: string, op: number, inv: number) => readRecord({ STATE_CODE_001: '20', STRUCTURE_TYPE_043B: '01', STRUCTURE_NUMBER_008: id, YEAR_BUILT_027: year, DESIGN_LOAD_031: load, STRUCTURE_KIND_043A: kind, MAIN_UNIT_SPANS_045: spans, MAX_SPAN_LEN_MT_048: L, STRUCTURE_LEN_MT_049: len, ROADWAY_WIDTH_MT_051: road, DECK_WIDTH_MT_052: deck, DEGREES_SKEW_034: skew, SURFACE_TYPE_108A: surf, SUPERSTRUCTURE_COND_059: cond, OPR_RATING_METH_063: m, INV_RATING_METH_065: m, OPERATING_RATING_064: op, INVENTORY_RATING_066: inv });
const KS = [riley('810070', 2003, '5', '2', 3, 12.8, 36, 8.5, 9.2, 0, '0', '7', '1', 60.9, 36.5), riley('810250', 2007, '5', '2', 3, 15.8, 40.4, 8.5, 9.1, 0, '0', '8', '1', 80.6, 48.3), riley('810260', 2005, '5', '2', 3, 10.9, 28.3, 11, 11.6, 22, '0', '7', '1', 68.4, 41),
  riley('810270', 1980, '4', '2', 3, 18.2, 46.5, 11, 11.5, 0, '0', '6', '1', 43.5, 26), riley('810360', 1955, '2', '2', 3, 12.1, 32.3, 7.3, 8.7, 0, '0', '7', '1', 38.6, 23.1), riley('810420', 2008, '5', '2', 3, 13.4, 34.3, 11, 11.6, 15, '0', '8', '1', 77, 46.1), riley('810450', 2008, '5', '2', 3, 10, 28.3, 11, 11.6, 0, '0', '8', '1', 70.3, 42.1)];

describe('slab rating against a published example', () => {
  it('widths, impact and strength', () => {
    const a = lrfdStrip(38, 42.5, 40, 6), b = lrfdStrip(51, 42.5, 40, 6); near(a.single, 178.8, 1e-3); near(a.multi, 141.9, 1e-3); near(b.single, 205.6, 1e-3); near(b.multi, 151, 1e-3);
    near(1 / lfdWheelWidth(38), 0.159, 3e-3); near(1 / lfdWheelWidth(51), 0.143, 3e-3); expect(lfdImpact(38)).toBe(0.3); near(lfdImpact(51), 0.284, 1e-3);
    near(flexure(1.71, 14.94, 4, 60).Mn, 117, 1e-3); near(flexure(1.88, 25.5, 4, 60).Mn, 226.7, 1e-3); near(flexure(1.71, 14.94, 4, 60).a, 2.51, 3e-3);
  });
  it('LRFR for HL-93: moments within 1 %, rating factors 1.04 and 1.35', () => {
    const r = rateSlab(WIS, 'LRFR', [0.4, 0.5]), p = (w: string) => r.points.find(q => q.where === w)!, s1 = p('Span 1, 0.4 L'), pier = p('Pier 1'), s2 = p('Span 2, 0.5 L');
    near(s1.MDC, 18.1, 0.006); near(pier.MDC, -59.2, 0.005); near(s2.MDC, 19.6, 0.005); near(s1.MLL, 45.4, 0.006); expect(s1.vehicle).toMatch(/tandem/);
    // The manual uses the width of the end spans everywhere.
    near(pier.MLL * pier.E / 141.9, -55.4, 0.01); near(s2.MLL * s2.E / 141.9, 45.6, 0.005);
    near(s1.inventory, 1.04, 0.01); near(s1.operating, 1.35, 0.01); expect(r.governing.where).toMatch(/Span [13]/);
  });
  it('LFR for HS20: the published factors follow from the published moments; its truck moment is 4 % below the one of the same manual for LRFR', () => {
    const r = rateSlab(WIS, 'LFR', [0.4, 0.5]), s = r.points[0]; near(s.MLL / 1.3, 24.01, 0.045); expect(s.MLL / 1.3).toBeGreaterThan(24.01);
    near((0.9 * 117 - 1.3 * 18.1) / (2.17 * 24.01 * 1.3), 1.207, 1e-3); near((s.C - 1.3 * s.MDC) / (2.17 * s.MLL), s.inventory, 1e-12); expect(s.inventory).toBeGreaterThan(1.207 * 0.955); expect(s.inventory).toBeLessThan(1.207); near(s.operating / s.inventory, 2.17 / 1.3, 1e-12);
  });
});

describe('the same bridge always gets the same rating', () => {
  it('is identical to the last digit, in any order and from a copy of the record', () => {
    const all = () => KS.map(r => { const q = inferSlab(r), a = rateSlab(q.bridge, 'LFR'), b = rateSlab(q.bridge, 'LRFR'); return [a.inventory, a.operating, b.inventory, b.operating, ...q.bridge.bottom.map(x => x.As)]; });
    const first = all(); KS.slice().reverse().forEach(r => rateSlab(inferSlab(readRecord(JSON.parse(JSON.stringify(r.raw)))).bridge, 'LFR')); expect(all()).toEqual(first);
  });
  it('no clock, no chance and no network anywhere in the calculation', async () => {
    const fs = await import('node:fs'); for (const f of ['slab', 'girder', 'infer', 'infer-girder', 'record', 'rating', 'steps', 'push', 'response']) expect(fs.readFileSync(`src/bridge/${f}.ts`, 'utf8'), f).not.toMatch(/Math\.random|Date\b|performance\.now|fetch\(|crypto/);
  });
});

describe('real slab bridges from their public record', () => {
  it('calculated ratings are on the safe side of the official ones and within a third of them', () => {
    for (const r of KS) { const f = rateSlab(inferSlab(r).bridge, 'LFR').tons!, k = 0.90718474, inv = f.inventory * k, op = f.operating * k; expect(inv / r.rating.inventory!, r.id).toBeLessThan(1.001); expect(inv / r.rating.inventory!, r.id).toBeGreaterThan(0.66); expect(op / r.rating.operating!, r.id).toBeGreaterThan(0.66); expect(op / r.rating.operating!, r.id).toBeLessThan(1.001); }
  });
  it('values from plans replace the rules and say so; what is not covered is refused with a reason', () => {
    const a = inferSlab(KS[0]), b = inferSlab(KS[0], { depth: 16, bottom: [1.6], fy: 60, from: { depth: 'measured' } }); expect(a.facts.find(f => f.key === 'depth')!.source).toBe('rule'); expect(b.facts.find(f => f.key === 'depth')!.source).toBe('measured'); expect(b.facts.find(f => f.key === 'bottom')!.source).toBe('plans'); expect(b.bridge.bottom.map(x => x.As)).toEqual([1.6, 1.6, 1.6]);
    expect(rateSlab({ ...b.bridge, bottom: b.bridge.bottom.map(x => ({ ...x, As: 2 * x.As })) }, 'LFR', [0.4]).points[0].inventory).toBeGreaterThan(rateSlab(b.bridge, 'LFR', [0.4]).points[0].inventory);
    for (const f of a.facts) expect(f.why.length, f.key).toBeGreaterThan(10);
    expect(notCovered({ ...KS[0], type: '10' })).toMatch(/not in the calculation/); expect(() => inferSlab({ ...KS[0], kind: '5' })).toThrow(/not in the calculation/); expect(() => rateSlab({ ...WIS, top: [] }, 'LFR')).toThrow(/pier/);
  });
  it('asks the public service for bridges around a point or by number', () => { expect(recordQuery({ lat: 39.1, lon: -96.6, radius: 500 })).toMatch(/geometry=-96\.6%2C39\.1.*distance=500/); expect(recordQuery({ state: '20', id: "81'0270" })).toMatch(/LIKE\+%27%25810270%25%27/); });
});

describe('the page behind the rating', () => {
  it('the truck of the animation gives the moment of the rating, for slabs and girders', async () => {
    const { girderResponse, slabResponse } = await import('../src/bridge/response'), { SAMPLES } = await import('../src/bridge/samples'), { rateGirder } = await import('../src/bridge/girder');
    const sweep = (s: ReturnType<typeof slabResponse>, i: number) => { let m = 0; for (let p = 0; p < s.length + 30; p += 0.25) m = Math.max(m, s.at([{ s: p, P: 8 }, { s: p - 14, P: 32 }, { s: p - 28, P: 32 }]).M[i]); return m; };
    const b = rateBridge(SAMPLES[0]).inferred.bridge as SlabBridge, s = slabResponse(b), g = rateSlab(b, 'LFR').points.find(p => p.where === 'Span 2, 0.5 L')!, i = s.x.findIndex(x => Math.abs(x - g.x) < 1e-6); near(sweep(s, i), g.MLL, 0.003); near(s.dead[i], g.MDC + g.MDW, 1e-6);
    for (const k of [1, 3]) { const d = rateBridge(SAMPLES[k]).inferred.bridge as Parameters<typeof rateGirder>[0], r = girderResponse(d, 40), p = rateGirder(d, 'LFR', [0.5]).points[0], j = r.x.findIndex(x => Math.abs(x - p.x) < 1e-6); near(sweep(r, j), p.LL, 0.003); near(r.dead[j], p.D1 + p.D2 + p.DW, 1e-6); }
  });
  it('the report states every input with its source, every formula, and numbered references that are all used', async () => {
    const { reportHtml } = await import('../src/bridge/report'), { SAMPLES } = await import('../src/bridge/samples'), part = { seen: [], picture: null, photo: null, push: null, tex: (t: string) => `<i>${t}</i>`, style: '', date: 'today' };
    for (const r of SAMPLES) {
      const q = rateBridge(r), html = reportHtml(q, part); for (const f of q.inferred.facts) expect(html).toContain(f.label); expect(html).toContain(q.fingerprint); expect(html).toMatch(/official rating needs/); expect(html).not.toMatch(/NaN|undefined|\d\.\d{7}/); expect(reportHtml(rateBridge(r), part)).toBe(html);
      const list = html.slice(html.indexOf('<h2>References')), body = html.slice(0, html.indexOf('<h2>References')), n = (list.match(/<li>/g) ?? []).length; expect(n).toBeGreaterThan(5); for (let i = 1; i <= n; i++) expect(body, `[${i}]`).toMatch(new RegExp(`\\[(\\d+, )*${i}(, \\d+)*\\]`)); expect(body).not.toContain(`[${n + 1}]`);
      for (const l of [...q.lfr.lines, ...q.lrfr.lines]) { expect(l.steps.length).toBeGreaterThan(3); expect(l.steps.map(s => s.tex + (s.numbers ?? '')).join()).not.toMatch(/NaN|undefined/); }
    }
  });
  it('lost steel lowers the rating, a crack alone does not', async () => {
    const { SAMPLES } = await import('../src/bridge/samples'); for (const r of SAMPLES) { const q = rateBridge(r), rust = rateBridge(r, {}, [{ kind: 'loss', face: 'bottom', span: 1, at: 0.5, percent: 30, note: '' }]), crack = rateBridge(r, {}, [{ kind: 'crack', face: 'bottom', span: 0, at: 0.5, percent: 0, note: '' }]), low = (t: typeof q.lfr) => Math.min(...t.lines.filter(l => l.dead >= 0 && l.check === 'bending').map(l => l.inventory)); expect(rust.fingerprint).not.toBe(q.fingerprint); expect(low(rust.lfr)).toBeLessThan(low(q.lfr)); expect(crack.lfr.inventory).toBe(q.lfr.inventory); }
  });
  it('never looks at the official rating: whatever the record says there, the result is the same to the last digit', async () => {
    const { SAMPLES } = await import('../src/bridge/samples'); for (const r of SAMPLES) { const q = rateBridge(r); for (const [inventory, operating, method] of [[1, 2, '1'], [500, 900, '8'], [null, null, '5']] as const) { const p = rateBridge({ ...r, posted: 'P', postingEval: '0', rating: { method, inventory, operating, tons: true } }); expect(p.fingerprint).toBe(q.fingerprint); expect(JSON.stringify([p.lfr, p.lrfr, p.inferred])).toBe(JSON.stringify([q.lfr, q.lrfr, q.inferred])); } }
    const fs = await import('node:fs'); for (const f of ['slab', 'girder', 'infer', 'infer-girder', 'steps', 'push', 'response', 'model']) expect(fs.readFileSync(`src/bridge/${f}.ts`, 'utf8'), f).not.toMatch(/\.rating\b|official\(/);
  });
});

describe('104 bridges in nine states, from their public record alone', () => {
  // The rules were written with the first file at hand. The second holds bridges that were rated only after the rules were final.
  it('stay within the ranges that the page and the report state', async () => {
    const fs = await import('node:fs'), { SPREAD } = await import('../src/bridge/rating'), R: Record<string, number[]> = {}, blind: number[] = [];
    for (const file of ['nbi-ratings', 'nbi-ratings-blind']) for (const line of fs.readFileSync(`tests/fixtures/${file}.csv`, 'utf8').trim().split('\n').slice(1)) {
      const a = line.split(','), n = (i: number) => Number(a[i]), q = rateBridge(readRecord({ STATE_CODE_001: a[0], STRUCTURE_NUMBER_008: a[1], YEAR_BUILT_027: n(2), YEAR_RECONSTRUCTED_106: n(3), DESIGN_LOAD_031: a[4], STRUCTURE_KIND_043A: a[5], STRUCTURE_TYPE_043B: a[6], MAIN_UNIT_SPANS_045: n(7), APPR_SPANS_046: n(8), MAX_SPAN_LEN_MT_048: n(9), STRUCTURE_LEN_MT_049: n(10), ROADWAY_WIDTH_MT_051: n(11), DECK_WIDTH_MT_052: n(12), DEGREES_SKEW_034: n(13), SURFACE_TYPE_108A: a[14], SUPERSTRUCTURE_COND_059: a[15], INV_RATING_METH_065: a[16], INVENTORY_RATING_066: n(17), OPR_RATING_METH_063: a[18], OPERATING_RATING_064: n(19) })), o = official(q)!, x = 36 * o.calc.inventory / o.inventory;
      (R['kind' in q.inferred.bridge ? q.inferred.bridge.kind : 'slab'] ??= []).push(x); if (file.endsWith('blind')) blind.push(x);
    }
    for (const [k, [lo, hi, count]] of Object.entries(SPREAD)) { const l = R[k].sort((a, b) => a - b); expect(l.length, k).toBe(count); expect(l[0], k).toBeCloseTo(lo, 2); expect(l[count - 1], k).toBeCloseTo(hi, 2); }
    blind.sort((a, b) => a - b); expect(blind.length).toBe(40); near((blind[19] + blind[20]) / 2, 1, 0.02); expect(blind.filter(x => x > 0.8 && x < 1.25).length).toBeGreaterThanOrEqual(29);
  }, 400_000);
});
