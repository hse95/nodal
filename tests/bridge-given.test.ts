/** What a person gives must count: every value changes the bridge, or Nodal says that it has no use for it. */
import { describe, expect, it } from 'vitest';
import { inferBridge, rateBridge, unused } from '../src/bridge/rating';
import { handRecord } from '../src/bridge/record';
import { trial } from './trial';
import type { Known } from '../src/bridge/infer';

const at = (form: string, spans: number[], continuous = false) => handRecord({ name: 'Test', form, spans, continuous, width: 36, roadway: 33, skew: 0, built: 1985, load: 'HS20', condition: 7, lat: 0, lon: 0 } as any);
const KINDS = { slab: at('concrete slab', [28, 36, 28], true), tbeam: at('concrete T-beam', [40, 50, 40], true), prestressed: at('prestressed girder', [90, 90], true), rolled: at('steel girder', [60]), welded: at('steel girder', [130, 130, 130], true) };
const MORE = { ...KINDS, two: at('steel girder', [70, 70], true) };
const VALUES: Known = { spans: [44, 52, 44], depth: 50, haunchDepth: 30, haunchLength: 8, fc: 5.5, fy: 50, bottom: [2.2, 2.2, 2.2], top: [3, 3], overlay: 60, barrier: 700, cover: 3.5, coverTop: 4.5, count: 6, spacing: 5.5, deckDepth: 9.5, fcGirder: 9, fpu: 260, fpe: 140, girder: 'W36X194', Aps: 7.1, stirrups: [0.4, 9], Fy: 42, composite: 0, plates: [20, 1.5, 60, 0.5, 20, 1.5], pierPlates: [20, 2.5, 60, 0.5, 20, 2.5], web: 21, AsBottom: 11, AsTop: 9, strandY: 7, strandEnd: 12, brace: 15 };

describe('a given value is never ignored in silence', () => {
  for (const [name, r] of Object.entries(KINDS)) it(name, () => {
    const plain = JSON.stringify(inferBridge(r).bridge); let used = 0;
    for (const [k, v] of Object.entries(VALUES)) {
      const known = { [k]: k === 'girder' && name === 'prestressed' ? 'AASHTO VI' : k === 'spans' ? (v as number[]).slice(0, r.spans) : v } as Known; let q; try { q = inferBridge(r, known); } catch (e) { expect((e as Error).message.length).toBeGreaterThan(20); continue; }
      if (unused(known, q).length) { expect(unused(known, q)).toEqual([k]); expect(JSON.stringify(q.bridge)).toBe(plain); } else { used++; expect(JSON.stringify(q.bridge), `${name}: ${k}`).not.toBe(plain); }
    } expect(used).toBeGreaterThan(8);
  });
  it('a girder name counts at any span, and an unknown name is refused', () => {
    for (const k of ['rolled', 'two'] as const) { const a = rateBridge(MORE[k], { girder: 'w36 × 194' }), b = rateBridge(MORE[k], { girder: 'W36X302' }); expect(a.inferred.section).toBe('W36x194'); expect(b.lfr.inventory).toBeGreaterThan(a.lfr.inventory); expect(() => inferBridge(MORE[k], { girder: 'W99X1' })).toThrow(/not in the table/); }
    const v = rateBridge(KINDS.prestressed, trial(KINDS.prestressed, { girder: 'AASHTO Type V' })); expect(v.inferred.section).toBe('AASHTO V'); expect(() => inferBridge(KINDS.prestressed, { girder: 'XYZ' })).toThrow(/Known: AASHTO I,/);
    expect(() => inferBridge(KINDS.welded, { girder: 'W36X194', plates: [20, 1, 60, 0.5, 20, 1] })).toThrow(/not both/); expect(() => inferBridge(KINDS.welded, { plates: [20, 1, 60] })).toThrow(/six numbers/);
  });
});
