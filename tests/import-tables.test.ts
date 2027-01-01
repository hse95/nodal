import { describe, expect, it } from 'vitest';
import { bytes, read, run, take } from './import-helpers';
import { readModel } from '../src/io/import/read';
import { EXAMPLE_CSV } from '../src/io/import/tables';

describe('import: tables in CSV', () => {
  it('a simple beam in US units with decimal commas: 5wL⁴/384EI and PL³/48EI come out, bad rows are named', async () => {
    const r = await read('beam-us.csv'), c = take(r); expect(r.unit).toMatchObject({ label: 'ft', known: true }); expect(c.stats.length / 0.3048).toBeCloseTo(25, 9);
    expect(r.skipped).toEqual([{ what: 'member', count: 1, why: 'row 19: node 9 is not in the table Nodes' }, { what: 'load', count: 1, why: 'row 31: node 7 is not in the table Nodes' }]);
    const g = await run(c, 'US'); expect(g.errors).toEqual([]); expect(g.of('fe.sec.aisc')[0].consts.Name).toBe('W18x35'); const m = g.of('fe.material.custom')[0].consts; expect([m.E, m.Strength, m.Density]).toEqual([29000, 50, 490]);
    // Midspan deflection 5wL⁴/384EI of case D and PL³/48EI of case L, with I = 510 in⁴ of the AISC table; the larger one is the output.
    const EI = 29000 * 510, D = 5 * (1.2 / 12) * 300 ** 4 / (384 * EI), P = 10 * 300 ** 3 / (48 * EI); expect(g.out('fe.static', 1)[0]).toBeCloseTo(Math.max(D, P), 3);
    const z = (k: string) => g.out('fe.static', 0)[0].cases.find((x: any) => x.name === k).equilibrium.applied[2] / 4448.2216152605; expect(z('D')).toBeCloseTo(-30, 6); expect(z('L')).toBeCloseTo(-10, 6);
  });
  it('the example to download solves without errors, in both unit systems', async () => {
    const c = take(await read('example.csv', EXAMPLE_CSV)); expect(c.skipped).toEqual([]); expect(c.supports.length).toBe(2); expect(c.loads.length).toBe(2);
    const a = await run(c), b = await run(c, 'US'); expect(a.errors).toEqual([]); expect(b.errors).toEqual([]); expect(b.out('fe.static', 1)[0] * 25.4).toBeCloseTo(a.out('fe.static', 1)[0], 4);
    expect(a.of('fe.beam').map(n => n.label)).toEqual(['Column', 'Girder']);
  });
  it('a split member keeps its end releases at its own ends only', async () => {
    // A beam of 8 m with a hinge at each end, met in the middle by a strut: wL²/8 cannot form there any more, and the hinges stay outside.
    const t = 'Units\nLength\nm\n\nNodes\nName,X,Y,Z\na,0,0,0\nb,8,0,0\nc,4,0,0\nd,4,0,-3\n\nMembers\nName,Start,End,Section,Start release,End release\nB,a,b,W12x26,pin,pin\nS,d,c,W12x26\n', c = take(await read('r.csv', t), { split: 'meet' }), g = await run(c); expect(c.stats).toMatchObject({ members: 3, split: 1 }); expect(g.errors).toEqual([]);
    expect(g.of('fe.release').map(n => [n.consts.Start, n.consts.End])).toEqual([['ry rz', ''], ['', 'ry rz']]);
  });
  it('rows of numbers stay points; other files are refused with the reason', async () => {
    const r = await read('p.csv', '0,0,0\n1,0,0\n1,2,3\n'); expect(r.points.length).toBe(3); expect(take(r, { unit: 'm' }).use).toBe('geometry');
    await expect(read('t.txt', 'Dear all,\nplease find\n')).rejects.toThrow(/neither points/); await expect(read('t.csv', 'Nodes\nName,X\n1,0\n')).rejects.toThrow(/tables Nodes and Members are needed/); await expect(read('t.csv', '  \n')).rejects.toThrow(/empty/);
    await expect(readModel('t.csv', bytes('PK\u0003\u0004'))).rejects.toThrow(/spreadsheet/); await expect(readModel('t.xlsx', bytes('PK'))).rejects.toThrow(/Save the sheet as CSV/);
    await expect(read('u.csv', 'Units\nLength\nfurlong\nNodes\nName,X\na,0\nb,1\nMembers\nName,Start,End\n1,a,b\n')).rejects.toThrow(/“furlong” for lengths is not known/);
  });
});
