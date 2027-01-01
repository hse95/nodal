/** The same bridge gives the same rating: whatever words find it, in any order, and from a file without a connection. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import '../src/components';
import { Engine } from '../src/core/graph';
import { GB } from '../src/examples';
import { rateBridge, blind } from '../src/bridge/rating';
import { readRecord } from '../src/bridge/record';
import { bridgeOnCanvas } from '../src/bridge/canvas';
import { SAMPLES } from '../src/bridge/samples';
import { trial } from './trial';

/** Dyer Road over the Big Blue River, Riley County, Kansas, as the public record had it in December 2026. Picked at random. */
const DYER = { STATE_CODE_001: '20', COUNTY_CODE_003: '149', STRUCTURE_NUMBER_008: '000000000750080', FEATURES_DESC_006A: 'BIG BLUE RIVER', FACILITY_CARRIED_007: 'DYER RD.', LOCATION_009: '2.0N OF MANHATTAN', LATDD: 39.237225, LONGDD: -96.571075, YEAR_BUILT_027: 1974, YEAR_RECONSTRUCTED_106: 1994, DESIGN_LOAD_031: '3', DEGREES_SKEW_034: 0, STRUCTURE_KIND_043A: '4', STRUCTURE_TYPE_043B: '02', MAIN_UNIT_SPANS_045: 3, APPR_SPANS_046: 1, MAX_SPAN_LEN_MT_048: 39.5, STRUCTURE_LEN_MT_049: 117.3, ROADWAY_WIDTH_MT_051: 8.5, DECK_WIDTH_MT_052: 9.1, SUPERSTRUCTURE_COND_059: '6', OPR_RATING_METH_063: '1', OPERATING_RATING_064: 49.9, INV_RATING_METH_065: '1', INVENTORY_RATING_066: 29.8, SURFACE_TYPE_108A: '6' };
const other = { ...DYER, STRUCTURE_NUMBER_008: '000000000750081', FACILITY_CARRIED_007: 'OLD DYER RD.', LATDD: 39.2385 };
const service = (...rows: object[]) => vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ features: rows.map(attributes => ({ attributes })) }) }));
const graph = (text: string) => { const g = new GB('b', '', 'US'); g.n('find', 'bridge.find', 0, 0, { consts: { Bridge: text } }); g.n('inputs', 'bridge.inputs', 1, 0, { consts: { Other: ['plates = 16, 1, 60, 0.4375, 16, 1.5'] } }); g.n('lfr', 'bridge.rating', 2, 0); g.n('lrfr', 'bridge.rating', 2, 1, { consts: { Method: 'LRFR' } }); g.n('official', 'bridge.official', 3, 0); g.w('find', 'inputs', 'Record', 'Record').w('inputs', 'lfr', 'Bridge').w('inputs', 'lrfr', 'Bridge').w('lfr', 'official', 'Inventory', 'Inventory').w('lfr', 'official', 'Operating', 'Operating').w('find', 'official', 'Official', 'Official'); return g.p; };
const numbers = (e: Engine) => JSON.stringify(['lfr', 'lrfr'].map(n => e.outputs('ex_' + n).map(t => t.first()))), why = (e: Engine, n: string) => e.status('ex_' + n).messages.join(' ');
afterEach(() => { vi.unstubAllGlobals(); });

describe('Find Bridge', () => {
  it('names, coordinates and the number lead to the same record, and to the same rating to the last digit', async () => {
    vi.stubGlobal('fetch', service(DYER)); const all = new Set<string>();
    for (const t of ['Dyer Road, Big Blue River, Kansas', 'the bridge on Dyer Rd near Manhattan, Kansas', '39.2372, -96.5711', 'https://www.google.com/maps/@39.237225,-96.571075,18z', '750080']) { const e = new Engine(); await e.run(graph(t)); expect(why(e, 'find'), t).toBe(''); all.add(numbers(e)); expect(e.outputs('ex_lfr')[7].first(), t).toBe(rateBridge(readRecord(DYER), { plates: [16, 1, 60, 0.4375, 16, 1.5] }).fingerprint); }
    expect(all.size).toBe(1);
  }, 60_000);
  it('the record stays in the file: the same rating without a connection, also after the inventory has changed', async () => {
    vi.stubGlobal('fetch', service(DYER)); const p = graph('39.2372, -96.5711'), e = new Engine(), kept: string[] = []; e.onKeep = id => kept.push(id); await e.run(p); expect(kept).toEqual(['ex_find']);
    const off = vi.fn(async () => { throw new Error('offline'); }); vi.stubGlobal('fetch', off); const before = e.outputs('ex_lfr'); await e.run(p); expect(e.outputs('ex_lfr')).toBe(before);
    const f = new Engine(); await f.run(JSON.parse(JSON.stringify(p))); expect(off).not.toHaveBeenCalled(); expect(numbers(f)).toBe(numbers(e)); expect(bridgeOnCanvas(p, id => f.outputs(id)[0]?.first())!.record.rating.inventory).toBe(29.8);
    const g = new Engine(); await g.run(graph('39.2372, -96.5711')); expect(why(g, 'find')).toContain('could not be reached');
  }, 60_000);
  it('the official rating cannot be seen before the comparison, and does not reach the calculation', async () => {
    vi.stubGlobal('fetch', service(DYER)); const e = new Engine(); await e.run(graph('750080')); const rec = e.outputs('ex_find')[0].first() as any, info = e.outputs('ex_find')[1].allItems().join('\n');
    expect(rec.record.rating.inventory).toBeNull(); expect(JSON.stringify(rec)).not.toMatch(/"(inventory|operating)":\d/); expect(info).toContain('compare it with Method LFR'); expect(info).not.toMatch(/29\.8|32\.8|49\.9|55/); expect(e.outputs('ex_official')[0].first()).toBeCloseTo(36 * rateBridge(readRecord(DYER), { plates: [16, 1, 60, 0.4375, 16, 1.5] }).lfr.inventory / (29.8 / 0.90718474), 9);
  }, 60_000);
  it('takes the nearest bridge and names the others, asks when names fit more than one, and says when there is none', async () => {
    vi.stubGlobal('fetch', service(other, DYER)); let e = new Engine(); await e.run(graph('39.2375, -96.5711')); expect((e.outputs('ex_find')[1].allItems() as string[])[2]).toContain('750080'); expect(why(e, 'find')).toBe(''); e = new Engine(); await e.run(graph('39.2378, -96.5711')); expect(why(e, 'find')).toContain('Other bridges close by: Big Blue River bridge, OLD DYER RD.');
    e = new Engine(); await e.run(graph('Dyer Road, Kansas')); expect(why(e, 'find')).toMatch(/2 bridges fit\..*39\.2385/); vi.stubGlobal('fetch', service()); e = new Engine(); await e.run(graph('Nile, Kansas')); expect(why(e, 'find')).toContain('No bridge found');
  }, 60_000);
  it('a bridge entered by hand needs its spans: no value is assumed in silence', async () => {
    const g = new GB('b', '', 'US'); g.n('record', 'bridge.record', 0, 0, { consts: { Type: 'steel girder', Width: 30 } }); const e = new Engine(); await e.run(g.p); expect(why(e, 'record')).toContain('"Spans" has no data');
  });
});
describe('nothing is left to chance', () => {
  it('no random number and no clock in the files of the calculation', () => {
    for (const f of readdirSync('src/bridge')) if (!/^(BridgeApp|sound|landscape|report)\b/.test(f)) expect(readFileSync(`src/bridge/${f}`, 'utf8'), f).not.toMatch(/Math\.random|Date\.now|new Date|performance\.now/);
  });
  it('the order of the bridges and earlier ratings do not matter', () => {
    const list = [...SAMPLES, readRecord(DYER)].map(blind), rate = (r: (typeof list)[0]) => { const q = rateBridge(JSON.parse(JSON.stringify(r)), trial(r)); return JSON.stringify([q.fingerprint, q.lfr, q.lrfr, q.inferred]); }, a = list.map(rate), b = [...list].reverse().map(rate).reverse(); expect(b).toEqual(a);
  }, 60_000);
});
