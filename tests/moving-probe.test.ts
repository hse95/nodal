/** The shortcut for designs gives the numbers of the full envelope, to the last digit, at every node, on both sides and for both signs. */
import { describe, expect, it } from 'vitest';
import { line } from '../src/bridge/girder';
import { HL93, standardLoad } from '../src/bridge/slab';
import { movingLoads, movingProbe } from '../src/fe/moving';

describe('movingProbe', () => {
  for (const [name, spans, vehicles] of [['HS20 on three spans with stiffer piers', [60, 90, 70], standardLoad('HS20', 0)], ['HL-93 on two spans', [80, 110], HL93]] as const) for (const response of ['moment', 'shear'] as const) it(`${name}: ${response}`, () => {
    const ends = spans.reduce<number[]>((l, s) => [...l, l[l.length - 1] + s], [0]), l = line([...spans], x => (ends.slice(1, -1).some(p => Math.abs(x - p) < 15) ? 9e8 : 4e8), ends.slice(1, -1).flatMap(p => [p - 15, p + 15]), 8);
    const all = movingLoads(l.model, { response, vehicles: [...vehicles], stations: l.h.length }).stations, one = movingProbe(l.model, { response, vehicles: [...vehicles] }); let n = 0;
    for (const x of l.x) for (const sign of [1, -1] as const) { const want = all.filter(s => Math.abs(s.p.x / 0.3048 - x) < 1e-6).map(s => (sign > 0 ? s.max : s.min)), got = one.at(x * 0.3048, sign); expect(got.map(g => g.value)).toEqual(want.map(g => g.value)); expect(got.map(g => g.vehicle)).toEqual(want.map(g => g.vehicle)); n += got.length; }
    one.dispose(); expect(n).toBe(4 * (l.x.length - 1));
  });
});
