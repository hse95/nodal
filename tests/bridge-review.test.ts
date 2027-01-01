/** What an independent review found before the first announcement (January 2027). Each of these was wrong in silence, most on the unsafe side. */
import { describe, expect, it } from 'vitest';
import { estimate, rateBridge, WEAK, type Rated } from '../src/bridge/rating';
import { alertsOf, handRecord, readRecord, type BridgeRecord } from '../src/bridge/record';
import { rank } from '../src/bridge/similar';
import { SAMPLES } from '../src/bridge/samples';
import { reportHtml } from '../src/bridge/report';
import type { Known } from '../src/bridge/infer';

const H = (o: any = {}) => handRecord({ name: 'Test', lat: 0, lon: 0, form: 'steel girder', continuous: false, spans: [65], width: 35, roadway: 32, skew: 0, built: 1985, load: 'HS20', condition: 7, surface: '0', ...o });
const S = (o: any = {}) => H({ form: 'concrete slab', spans: [25], built: 1965, ...o }), steel = SAMPLES[2];
const numbers = (q: Rated) => JSON.stringify([q.inferred, q.lfr, q.lrfr]), closed = (o: Partial<BridgeRecord>): BridgeRecord => ({ ...steel, ...o });

describe('warnings on record', () => {
  it('a closed bridge, a load limit and poor parts are named and no estimate is called fair, but no number changes', () => {
    const sound = { deck: 7, superstructure: 7, substructure: 7 }, plain = rateBridge(closed({ posted: 'A', postingEval: '5', condition: sound }), { range: [0.8, 1, 1.2] }); expect(plain.alerts).toEqual([]); expect(estimate(plain)!.label).toBe('Fair estimate');
    for (const [o, word] of [[{ posted: 'K' }, 'closed'], [{ posted: 'P' }, 'load limit is posted'], [{ posted: 'B' }, 'recommended'], [{ postingEval: '2' }, 'needs a load limit'], [{ condition: { ...sound, deck: 3 } }, 'deck is in serious'], [{ condition: { ...sound, substructure: 2 } }, 'substructure is in critical']] as [any, string][]) {
      const q = rateBridge(closed({ posted: 'A', postingEval: '5', condition: sound, ...o }), { range: [0.8, 1, 1.2] }), e = estimate(q)!; expect(q.alerts.join(), word).toContain(word); expect(e.label).toBe('Do not rely on this estimate'); expect(numbers(q)).toBe(numbers(plain)); expect(reportHtml(q, { seen: [], picture: null, photo: null, push: null, tex: s => s, style: '', date: '' })).toContain(word);
    }
  });
  it('they stay when the girder is given', () => { for (const c of [0, 2, 4]) { const q = rateBridge(H({ condition: c }), { girder: 'W36X150' }); expect(estimate(q)!.label).toBe('Do not rely on this result'); expect(estimate(q)!.text).toContain('superstructure is in'); } });
  it('a real record is read', () => expect(alertsOf(readRecord({ ...SAMPLES[0].raw, OPEN_CLOSED_POSTED_041: 'K' }))[0]).toMatch(/closed/));
});
describe('a girder that is given does not make the rest known', () => {
  it('names what is still assumed, and what the girder carries if the deck does not help', () => {
    const q = rateBridge(H(), { girder: 'W36X150' }), e = estimate(q)!; expect(e.trust).toBe('part'); expect(e.text).toMatch(/Still assumed or missing: .*Until they are known/); expect(e.low).toBeCloseTo(36 * rateBridge(H(), { girder: 'W36X150', composite: 0 }).lfr.inventory, 6); expect(e.low).toBeLessThan(0.6 * e.high);
    expect(estimate(rateBridge(H(), { girder: 'W36X150', composite: 1 }))!.low).toBeCloseTo(e.high, 6); expect(estimate(rateBridge(S(), { bottom: [1.6] }))!.text).toContain('slab depth');
  });
  it('nothing is left to say when every input is given', () => { for (const [r, k0] of [[S(), { bottom: [1.6] }], [H({ form: 'prestressed girder', spans: [75] }), { girder: 'AASHTO III', Aps: 4.59, stirrups: [0.4, 12] }], [H(), { girder: 'W36X150' }], [H({ form: 'concrete T-beam', spans: [40] }), { AsBottom: 10, stirrups: [0.4, 12] }]] as [ReturnType<typeof H>, Known][]) { let k = k0; for (const f of rateBridge(r, k).inferred.facts) if (f.source === 'rule' && f.key !== 'reserve') k = { ...k, [f.key]: f.value }; expect(estimate(rateBridge(r, k)), r.type).toBeNull(); } });
  it('what used to be assumed without a word can be seen and changed: strands, bars, cross-frames, stirrups', () => {
    const ps = H({ form: 'prestressed girder', spans: [75] }), a = rateBridge(ps, { girder: 'AASHTO III', Aps: 4.59 }), y = a.inferred.facts.find(f => f.key === 'strandY')!; expect(y.source).toBe('rule'); const same = rateBridge(ps, { girder: 'AASHTO III', Aps: 4.59, strandY: y.value }), up = rateBridge(ps, { girder: 'AASHTO III', Aps: 4.59, strandY: y.value + 4 }); expect(same.lfr.inventory / a.lfr.inventory).toBeCloseTo(1, 1); expect(up.lfr.inventory).toBeLessThan(0.75 * a.lfr.inventory); expect(estimate(a)!.text).toMatch(/strands at midspan.*stirrups/i);
    const tee = H({ form: 'concrete T-beam', spans: [40], built: 1950 }); expect(rateBridge(tee, { AsBottom: 10, cover: 6 }).lfr.inventory).toBeLessThan(rateBridge(tee, { AsBottom: 10 }).lfr.inventory); expect(rateBridge(H(), {}).inferred.facts.map(f => f.key)).toContain('brace');
    expect(rateBridge(tee, { stirrups: [0.4, 12] }).lfr.lines.some(l => l.check === 'shear')).toBe(true); expect(() => rateBridge(ps, { strandY: 40 })).toThrow(/below the center/);
  });
  it('strands cannot hold more than their own strength allows, also when that is assumed', () => expect(() => rateBridge(H({ form: 'prestressed girder', spans: [60], built: 1960 }), { fpe: 210, Aps: 3 })).toThrow(/232 ksi here/));
  it('weak bridges: the estimate says that it is often too high', () => expect(estimate(rateBridge(H()))!.text).toContain(WEAK));
});
describe('impossible inputs', () => {
  it('skew counts by its size, whatever its sign', () => { const a = rateBridge(H({ spans: [50], skew: -20 })), b = rateBridge(H({ spans: [50], skew: 20 })); expect(a.lrfr.inventory).toBe(b.lrfr.inventory); expect(a.fingerprint).toBe(b.fingerprint); expect(() => H({ skew: 85 })).toThrow(/skew must lie/); });
  it('wrong units and impossible values are refused, in words', () => {
    for (const k of [{ girder: 'W36X150', Fy: 250 }, { Fy: 360 }, { fc: -3 }, { fc: NaN }, { spacing: 0.1 }, { spacing: -7 }, { count: 1 }, { count: 0 }, { count: 4.5 }, { spacing: 10, count: 20 }, { overlay: -100 }, { barrier: -900 }, { deckDepth: 0 }, { deckDepth: 200 }, { spans: [1000] }] as Known[]) expect(() => rateBridge(H(), k), JSON.stringify(k)).toThrow(/must|do not fit/);
    for (const k of [{ bottom: [1600] }, { fy: 420 }, { depth: 200 }] as Known[]) expect(() => rateBridge(S(), k)).toThrow(/must lie/); const ps = H({ form: 'prestressed girder', spans: [75] }); for (const k of [{ fpe: 400, Aps: 4.59 }, { fpe: 225, fpu: 250 }, { fpu: 0 }] as Known[]) expect(() => rateBridge(ps, k)).toThrow(/must lie|less than 0.8/);
    for (const o of [{ spans: [1000] }, { spans: [3] }, { built: 0 }, { width: 400 }, { width: 20, roadway: 60 }, { condition: 12 }]) expect(() => H(o)).toThrow(/must lie/);
  });
  it('a bridge that cannot carry its own weight gets no rating', () => expect(() => rateBridge(H({ spans: [130] }), { girder: 'W24X55' })).toThrow(/weight of the bridge/));
  it('no result of any kind is infinite, missing or negative', () => { for (const form of ['concrete slab', 'concrete T-beam', 'prestressed girder', 'steel girder']) for (const skew of [0, 30, 60]) for (const span of [25, 45]) { const q = rateBridge(H({ form, skew, spans: [span, span], continuous: true })); for (const m of [q.lfr, q.lrfr]) { expect(m.inventory).toBeGreaterThan(0); for (const p of m.lines) expect([p.dead, p.live, p.C, p.inventory].every(Number.isFinite)).toBe(true); } } });
});
describe('method, ID and similar bridges', () => {
  const as = (method: string, inventory: number): BridgeRecord => ({ ...steel, rating: { method, inventory, operating: null, tons: true } });
  it('the estimate goes by the official method, and only the name of that method is used', () => { const a = rateBridge(as('1', 20)), b = rateBridge(as('8', 20)); expect([a.by, b.by]).toEqual(['LFR', 'LRFR']); expect(estimate(b)!.best).toBeCloseTo(36 * b.lrfr.inventory, 9); expect(numbers(a)).toBe(numbers(b)); expect(numbers(rateBridge(as('8', 90)))).toBe(numbers(b)); expect(rateBridge(as('8', 90)).fingerprint).toBe(b.fingerprint); });
  it('the ID changes with the range', () => expect(rateBridge(steel, { range: [0.7, 1, 1.4] }).fingerprint).not.toBe(rateBridge(steel, { range: [0.8, 1, 1.4] }).fingerprint));
  it('a typed record with a wrong number or place is still not its own similar bridge', () => { const me = readRecord(steel.raw), typed = { ...H({ spans: [me.maxSpan], width: me.deck, built: me.built }), source: 'nbi' as const, state: me.state, kind: me.kind, type: me.type, id: '100-' }; expect(rank(typed, [{ ...me, rating: { method: '1', inventory: 30, operating: 50, tons: true } }])).toEqual([]); expect(rank({ ...typed, lat: me.lat, lon: me.lon, built: me.built + 3 }, [{ ...me, rating: { method: '1', inventory: 30, operating: 50, tons: true } }])).toEqual([]); });
});
