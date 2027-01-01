/** What an independent review found before the first announcement (January 2027). Each of these was wrong in silence, most on the unsafe side. */
import { describe, expect, it } from 'vitest';
import { missing, inferBridge, rateBridge, standing, type Rated } from '../src/bridge/rating';
import { alertsOf, handRecord, readRecord, type BridgeRecord } from '../src/bridge/record';
import { EXAMPLES, SAMPLES } from '../src/bridge/samples';
import { reportHtml } from '../src/bridge/report';
import type { Known } from '../src/bridge/infer';
import { trial } from './trial';

const H = (o: any = {}) => handRecord({ name: 'Test', lat: 0, lon: 0, form: 'steel girder', continuous: false, spans: [65], width: 35, roadway: 32, skew: 0, built: 1985, load: 'HS20', condition: 7, surface: '0', ...o });
const S = (o: any = {}) => H({ form: 'concrete slab', spans: [25], built: 1965, ...o }), steel = SAMPLES[2], plates = { plates: [16, 1, 60, 0.4375, 16, 1.5] };
const numbers = (q: Rated) => JSON.stringify([q.inferred, q.lfr, q.lrfr]), closed = (o: Partial<BridgeRecord>): BridgeRecord => ({ ...steel, ...o });

describe('no rating without the real section', () => {
  it('says what is missing, for every kind of bridge', () => { for (const [r, word] of [[SAMPLES[0], 'slab depth'], [SAMPLES[1], 'the girder'], [SAMPLES[2], 'the girder'], [SAMPLES[3], 'depth of the T-beams']] as const) { expect(() => rateBridge(r)).toThrow(/^No rating yet\. Enter .*from plans or a measurement\.$/); expect(() => rateBridge(r)).toThrow(word); expect(missing(inferBridge(r)).length).toBeGreaterThan(0); } expect(() => rateBridge(SAMPLES[1], { girder: 'BT-72' })).toThrow(/strands/); });
  it('the examples of the page have every input', () => { for (const x of EXAMPLES) { const q = rateBridge(x.record, x.known), s = standing(q); expect(s.text, x.title).toBe(''); expect(s.trust).toBe('given'); expect(q.lfr.inventory).toBeGreaterThan(0.4); } });
});
describe('warnings on record', () => {
  it('a closed bridge, a load limit and poor parts are named, but no number changes', () => {
    const sound = { deck: 7, superstructure: 7, substructure: 7 }, plain = rateBridge(closed({ posted: 'A', postingEval: '5', condition: sound }), plates); expect(plain.alerts).toEqual([]); expect(standing(plain).label).toBe('Partly assumed');
    for (const [o, word] of [[{ posted: 'K' }, 'closed'], [{ posted: 'P' }, 'load limit is posted'], [{ posted: 'B' }, 'recommended'], [{ postingEval: '2' }, 'needs a load limit'], [{ condition: { ...sound, deck: 3 } }, 'deck is in serious'], [{ condition: { ...sound, substructure: 2 } }, 'substructure is in critical']] as [any, string][]) {
      const q = rateBridge(closed({ posted: 'A', postingEval: '5', condition: sound, ...o }), plates); expect(q.alerts.join(), word).toContain(word); expect(standing(q).label).toBe('Do not rely on this result'); expect(numbers(q)).toBe(numbers(plain)); expect(reportHtml(q, { seen: [], picture: null, photo: null, push: null, tex: s => s, style: '', date: '' })).toContain(word);
    }
  });
  it('a poor condition stays a warning until someone says that the values include the damage; closed stays', () => { const r = H({ condition: 4 }), k = { girder: 'W36X150' }; expect(standing(rateBridge(r, k)).trust).toBe('warn'); const s = standing(rateBridge(r, { ...k, damage: 1 })); expect(s.trust).toBe('part'); expect(s.alerts.join()).toContain('said to include the damage'); expect(standing(rateBridge(closed({ posted: 'K' }), { ...plates, damage: 1 })).trust).toBe('warn'); });
  it('a real record is read', () => expect(alertsOf(readRecord({ ...SAMPLES[0].raw, OPEN_CLOSED_POSTED_041: 'K' }))[0]).toMatch(/closed/));
});
describe('a girder that is given does not make the rest known', () => {
  it('names what is still assumed, and what the girder carries if the deck does not help', () => {
    const q = rateBridge(H(), { girder: 'W36X150' }), e = standing(q); expect(e.trust).toBe('part'); expect(e.text).toMatch(/Still assumed or missing: .*Until they are known/); expect(e.low).toBeCloseTo(36 * rateBridge(H(), { girder: 'W36X150', composite: 0 }).lfr.inventory, 6); expect(e.low).toBeLessThan(0.6 * e.high);
    expect(standing(rateBridge(H(), { girder: 'W36X150', composite: 1 })).low).toBeCloseTo(e.high, 6);
  });
  it('what used to be assumed without a word can be seen and changed: strands, bars, cross-frames, stirrups', () => {
    const ps = H({ form: 'prestressed girder', spans: [75] }), a = rateBridge(ps, { girder: 'AASHTO III', Aps: 4.59 }), y = a.inferred.facts.find(f => f.key === 'strandY')!; expect(y.source).toBe('rule'); const up = rateBridge(ps, { girder: 'AASHTO III', Aps: 4.59, strandY: y.value + 4 }); expect(up.lfr.inventory).toBeLessThan(0.75 * a.lfr.inventory); expect(standing(a).text).toMatch(/strands at midspan.*stirrups/i);
    const tee = H({ form: 'concrete T-beam', spans: [40], built: 1950 }), t = { depth: 34, AsBottom: 10 }; expect(rateBridge(tee, { ...t, cover: 6 }).lfr.inventory).toBeLessThan(rateBridge(tee, t).lfr.inventory); expect(rateBridge(H(), { girder: 'W36X150' }).inferred.facts.map(f => f.key)).toContain('brace');
    expect(rateBridge(tee, { ...t, stirrups: [0.4, 12] }).lfr.lines.some(l => l.check === 'shear')).toBe(true); expect(() => rateBridge(ps, { girder: 'AASHTO III', Aps: 4.59, strandY: 40 })).toThrow(/below the center/);
  });
  it('strands cannot hold more than their own strength allows, also when that is assumed', () => expect(() => rateBridge(H({ form: 'prestressed girder', spans: [60], built: 1960 }), { fpe: 210, Aps: 3 })).toThrow(/232 ksi here/));
});
describe('impossible inputs', () => {
  it('skew counts by its size, whatever its sign', () => { const a = rateBridge(H({ spans: [50], skew: -20 }), { girder: 'W36X150' }), b = rateBridge(H({ spans: [50], skew: 20 }), { girder: 'W36X150' }); expect(a.lrfr.inventory).toBe(b.lrfr.inventory); expect(a.fingerprint).toBe(b.fingerprint); expect(() => H({ skew: 85 })).toThrow(/skew must lie/); });
  it('wrong units and impossible values are refused, in words', () => {
    for (const k of [{ girder: 'W36X150', Fy: 250 }, { Fy: 360 }, { fc: -3 }, { fc: NaN }, { spacing: 0.1 }, { spacing: -7 }, { count: 1 }, { count: 0 }, { count: 4.5 }, { spacing: 10, count: 20 }, { overlay: -100 }, { barrier: -900 }, { deckDepth: 0 }, { deckDepth: 200 }, { spans: [1000] }] as Known[]) expect(() => rateBridge(H(), k), JSON.stringify(k)).toThrow(/must|do not fit/);
    for (const k of [{ bottom: [1600] }, { fy: 420 }, { depth: 200 }] as Known[]) expect(() => rateBridge(S(), k)).toThrow(/must lie/); const ps = H({ form: 'prestressed girder', spans: [75] }); for (const k of [{ fpe: 400, Aps: 4.59 }, { fpe: 225, fpu: 250 }, { fpu: 0 }] as Known[]) expect(() => rateBridge(ps, k)).toThrow(/must lie|less than 0.8/);
    for (const o of [{ spans: [1000] }, { spans: [3] }, { built: 0 }, { width: 400 }, { width: 20, roadway: 60 }, { condition: 12 }]) expect(() => H(o)).toThrow(/must lie/);
  });
  it('a bridge that cannot carry its own weight gets no rating', () => expect(() => rateBridge(H({ spans: [130] }), { girder: 'W24X55' })).toThrow(/weight of the bridge/));
  it('no result of any kind is infinite, missing or negative', () => { for (const form of ['concrete slab', 'concrete T-beam', 'prestressed girder', 'steel girder']) for (const skew of [0, 30, 60]) for (const span of [25, 45]) { const r = H({ form, skew, spans: [span, span], continuous: true }), q = rateBridge(r, trial(r)); for (const m of [q.lfr, q.lrfr]) { expect(m.inventory).toBeGreaterThan(0); for (const p of m.lines) expect([p.dead, p.live, p.C, p.inventory].every(Number.isFinite)).toBe(true); } } });
});
describe('method and formulas', () => {
  const as = (method: string, inventory: number): BridgeRecord => ({ ...steel, rating: { method, inventory, operating: null, tons: true } });
  it('the result shown first goes by the official method, and only the name of that method is used', () => { const a = rateBridge(as('1', 20), plates), b = rateBridge(as('8', 20), plates); expect([a.by, b.by]).toEqual(['LFR', 'LRFR']); expect(standing(b).high).toBeCloseTo(36 * b.lrfr.inventory, 9); expect(numbers(a)).toBe(numbers(b)); expect(numbers(rateBridge(as('8', 90), plates))).toBe(numbers(b)); expect(rateBridge(as('8', 90), plates).fingerprint).toBe(b.fingerprint); });
  it('the share of a lane is printed with the formula that gave it', () => {
    const tex = (r: BridgeRecord, k: Known, check: string) => rateBridge(r, { stirrups: undefined, ...k }).lrfr.lines.find(l => l.check === check)!.steps.find(s => s.title.startsWith('Share of one lane'))!, many = tex(H(), { girder: 'W36X150' }, 'bending'), two = tex(H({ width: 21, roadway: 18 }), { girder: 'W36X302', count: 2, spacing: 16 }, 'bending'), skew = tex(H({ skew: 45 }), { girder: 'W36X150' }, 'shear');
    expect(many.tex).toContain('0.075'); expect(two.title).toContain('lever rule'); expect(two.tex).not.toContain('0.075'); expect(two.numbers).toContain('1.375'); expect(skew.title).toContain('skew');
  });
});
