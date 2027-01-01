import { describe, expect, it } from 'vitest';
import '../src/components';
import { Engine } from '../src/core/graph';
import { bridgeOnCanvas, bridgeProject } from '../src/bridge/canvas';
import { standing, rateBridge } from '../src/bridge/rating';
import { handRecord, readPlace, readWords, wordsWhere, bridgeName, type HandBridge } from '../src/bridge/record';
import { SAMPLES } from '../src/bridge/samples';
import { EXAMPLES } from '../src/bridge/samples';
import { trial } from './trial';
import type { Known } from '../src/bridge/infer';

const HAND: HandBridge = { name: 'Nile canal bridge', lat: 30.05, lon: 31.23, form: 'prestressed girder', continuous: false, spans: [80], width: 36, roadway: 32, skew: 0, built: 1995, load: 'HS20', condition: 6, surface: '0' };
describe('a rated bridge as a Nodal file', () => {
  const cases: [string, ReturnType<typeof handRecord>, Known][] = [...EXAMPLES.map(x => [x.title, x.record, x.known] as [string, typeof x.record, Known]), ...SAMPLES.map(r => [bridgeName(r), r, trial(r)] as [string, typeof r, Known]), ['slab with values from plans', SAMPLES[0], { depth: 21, bottom: [1.6, 1.9, 1.6], top: [2.1, 2.1], fy: 60, haunchDepth: 34, from: { depth: 'measured', bottom: 'plans' } }], ['continuous steel girder with plates from plans', SAMPLES[2], { plates: [16, 1, 54, 0.5, 18, 1.25] }], ['entered by hand', handRecord(HAND), { girder: 'AASHTO III', Aps: 4.6, stirrups: [0.4, 12] }]];
  for (const [name, record, known] of cases) it(`${name}: the canvas gives the same rating as the page, and the file survives saving`, async () => {
    const q = rateBridge(record, known), p = JSON.parse(JSON.stringify(bridgeProject(q, known, []))), e = new Engine(); for (const n of p.graph.nodes) if (n.type === 'bridge.limit' || n.type === 'disp.plot') n.enabled = false; await e.run(p);
    const out = (id: string, i: number) => e.outputs('ex_' + id)[i]?.first() as any; for (const n of p.graph.nodes) if (n.enabled !== false) expect(e.status(n.id).state === 'error' ? e.status(n.id).messages.join() : '', n.type).toBe('');
    const own = q.by === 'LRFR' ? q.lrfr : q.lfr; expect(out('inputs', 5)).toBe(q.by); expect(out('factor', 0)).toBeCloseTo(own.inventory, 10); expect(out('factor', 3)).toBeCloseTo(36 * own.operating, 8); expect(out('inputs', 3)).toBe(q.fingerprint); expect(out('factor', 4)).toBe(`${own.governing.where}, ${own.governing.check}`); expect(e.outputs('ex_load')[0].allItems()).toEqual(e.outputs('ex_cap')[0].allItems()); for (const t of [out('factor', 5), out('load', 5), out('cap', 2)]) { expect(t.rows.length).toBeGreaterThan(0); expect(JSON.stringify(t.rows)).not.toMatch(/\\\\|NaN|undefined/); }
    expect(out('factor', 6)).toBe(`${(36 * own.inventory).toFixed(1)} tons. ${out('inputs', 4)}`); expect(out('inputs', 4)).toContain(standing(q).label);
    const back = bridgeOnCanvas(p, id => e.outputs(id)[0]?.first())!; expect(rateBridge(back.record, back.known, back.seen).fingerprint).toBe(q.fingerprint); expect(bridgeName(back.record)).toBe(bridgeName(record));
  }, 60_000);
});
describe('finding a bridge', () => {
  it('reads the state and the names out of a sentence', () => {
    expect(readWords('McDowell Creek, Kansas')).toEqual({ state: '20', words: ['MCDOWELL', 'CREEK'] }); expect(readWords('the bridge on Main St over Brush Creek in Iowa')).toEqual({ state: '19', words: ['MAIN', 'ST', 'BRUSH', 'CREEK'] }); expect(readWords('Ohio Brush Creek, OH')).toEqual({ state: '39', words: ['OHIO', 'BRUSH', 'CREEK'] }); expect(readWords('Deep Creek, Riley County, Kansas')!.words).toEqual(['DEEP', 'CREEK']);
    expect(wordsWhere({ state: '20', words: ['DEEP'] })).toBe("STATE_CODE_001='20' AND (FEATURES_DESC_006A LIKE '%DEEP%' OR FACILITY_CARRIED_007 LIKE '%DEEP%' OR LOCATION_009 LIKE '%DEEP%')"); expect(readWords("'; drop")!.words).toEqual(['DROP']);
    expect(readWords('bridge on Dyer Rd by Manhattan, KS')).toEqual({ state: '20', words: ['DYER', 'MANHATTAN'] });
  });
  it('tells coordinates, numbers and names apart', () => {
    expect(readPlace('Dyer Road bridge near Manhattan, Kansas, NBI 750080')).toEqual({ id: '750080', state: '20' }); expect(readPlace('750080')).toEqual({ id: '750080' }); expect(readPlace('0100226, Ohio')).toEqual({ id: '0100226', state: '39' }); expect(readPlace('Dyer Road (39.2372, -96.5711)')).toEqual({ lat: 39.2372, lon: -96.5711 });
    for (const t of ['SR 706 over Copper Creek, Washington', 'US 24 over Big Blue River, Kansas', 'McDowell Creek, Kansas', 'Main St, Iowa', 'Bridge 12 over Deep Creek, Kansas']) expect(readPlace(t), t).toBeNull();
  });
  it('a bridge entered by hand mentions no US record, and wrong entries are refused in words', () => {
    const q = rateBridge(handRecord(HAND), trial(handRecord(HAND))); for (const f of q.inferred.facts) { expect(f.why, f.key).not.toMatch(/item \d/); expect(f.source).not.toBe('record'); expect(f.ref ?? '').not.toMatch(/nbi|code/); }
    expect(() => handRecord({ ...HAND, form: 'stone arch' as never })).toThrow(/Type must be/); expect(() => handRecord({ ...HAND, load: 'LM1' })).toThrow(/Design load/); expect(() => handRecord({ ...HAND, spans: [] })).toThrow(/span/);
  });
});
