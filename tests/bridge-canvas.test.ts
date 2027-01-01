import { describe, expect, it } from 'vitest';
import '../src/components';
import { Engine } from '../src/core/graph';
import { bridgeOnCanvas, bridgeProject } from '../src/bridge/canvas';
import { rateBridge } from '../src/bridge/rating';
import { handRecord, readWords, wordsWhere, bridgeName, type HandBridge } from '../src/bridge/record';
import { SAMPLES } from '../src/bridge/samples';
import type { Known } from '../src/bridge/infer';

const HAND: HandBridge = { name: 'Nile canal bridge', lat: 30.05, lon: 31.23, form: 'prestressed girder', continuous: false, spans: [80], width: 36, roadway: 32, skew: 0, built: 1995, load: 'HS20', condition: 6, surface: '0' };
describe('a rated bridge as a Nodal file', () => {
  const cases: [string, ReturnType<typeof handRecord>, Known][] = [...SAMPLES.map(r => [bridgeName(r), r, {}] as [string, typeof r, Known]), ['slab with values from plans', SAMPLES[0], { depth: 21, bottom: [1.6, 1.9, 1.6], top: [2.1, 2.1], fy: 60, haunchDepth: 34, from: { depth: 'measured', bottom: 'plans' } }], ['entered by hand', handRecord(HAND), { Aps: 4.6, stirrups: [0.4, 12] }]];
  for (const [name, record, known] of cases) it(`${name}: the canvas gives the same rating as the page, and the file survives saving`, async () => {
    const q = rateBridge(record, known), p = JSON.parse(JSON.stringify(bridgeProject(q, known, []))), e = new Engine(); for (const n of p.graph.nodes) if (n.type === 'bridge.limit' || n.type === 'disp.plot') n.enabled = false; await e.run(p);
    const out = (id: string, i: number) => e.outputs('ex_' + id)[i]?.first() as any; for (const n of p.graph.nodes) if (n.enabled !== false) expect(e.status(n.id).state === 'error' ? e.status(n.id).messages.join() : '', n.type).toBe('');
    expect(out('lfr', 0)).toBeCloseTo(q.lfr.inventory, 10); expect(out('lfr', 2)).toBeCloseTo(q.lfr.tons!.inventory, 8); expect(out('lrfr', 1)).toBeCloseTo(q.lrfr.operating, 10); expect(out('lfr', 7)).toBe(q.fingerprint); expect(out('lfr', 6).rows.length).toBe(q.lfr.governing.steps.length); expect(JSON.stringify(out('lfr', 6).rows)).not.toMatch(/\\\\|NaN|undefined/);
    const back = bridgeOnCanvas(p, id => e.outputs(id)[0]?.first())!; expect(rateBridge(back.record, back.known, back.seen).fingerprint).toBe(q.fingerprint); expect(bridgeName(back.record)).toBe(bridgeName(record));
  }, 60_000);
});
describe('finding a bridge', () => {
  it('reads the state and the names out of a sentence', () => {
    expect(readWords('McDowell Creek, Kansas')).toEqual({ state: '20', words: ['MCDOWELL', 'CREEK'] }); expect(readWords('the bridge on Main St over Brush Creek in Iowa')).toEqual({ state: '19', words: ['MAIN', 'ST', 'BRUSH', 'CREEK'] }); expect(readWords('Ohio Brush Creek, OH')).toEqual({ state: '39', words: ['OHIO', 'BRUSH', 'CREEK'] }); expect(readWords('Deep Creek, Riley County, Kansas')!.words).toEqual(['DEEP', 'CREEK']);
    expect(wordsWhere({ state: '20', words: ['DEEP'] })).toBe("STATE_CODE_001='20' AND (FEATURES_DESC_006A LIKE '%DEEP%' OR FACILITY_CARRIED_007 LIKE '%DEEP%' OR LOCATION_009 LIKE '%DEEP%')"); expect(readWords("'; drop")!.words).toEqual(['DROP']);
  });
  it('a bridge entered by hand mentions no US record, and wrong entries are refused in words', () => {
    const q = rateBridge(handRecord(HAND)); for (const f of q.inferred.facts) { expect(f.why, f.key).not.toMatch(/item \d/); expect(f.source).not.toBe('record'); expect(f.ref ?? '').not.toMatch(/nbi|code/); }
    expect(() => handRecord({ ...HAND, form: 'stone arch' as never })).toThrow(/Type must be/); expect(() => handRecord({ ...HAND, load: 'LM1' })).toThrow(/Design load/); expect(() => handRecord({ ...HAND, spans: [] })).toThrow(/span/);
  });
});
