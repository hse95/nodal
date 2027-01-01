/** Bar Development (ACI 318-19, 25.4 and 25.5): a published table, an example, hand calculations, limits, both unit systems. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB } from '../src/examples';
import { development, DevelopmentInput } from '../src/design/development';
import { barSize } from '../src/design/section';
import type { TableValue } from '../src/core/types';

const near = (got: number, ref: number, tol = 1e-9) => expect(Math.abs(got - ref) / Math.max(Math.abs(ref), 1e-300), `computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
const dev = (bar: string, o: Partial<DevelopmentInput> = {}) => { const [db, Ab] = barSize(bar, 1, 1); return development({ db, Ab, spacing: 6, cover: 1.5, fc: 4000, fy: 60000, lambda: 1, epoxy: false, top: false, Atr: 0, st: 0, n: 1, hookTies: false, hookCore: false, compTies: false, ...o }); }, R = Math.sqrt(4000);

describe('tension', () => {
  it('CMC ChromX, table of ld by ACI 318-19, 25.4.2.4, Grade 100 with the full confinement term of 2.5: 107 values to the inch', () => {
    // https://www.cmc.com/getmedia/7973c256-d627-4f66-86f0-810ab801c920/8_Rebar_Splicing_Solutions-NEW.pdf (the value of #4 at 7000 psi, 29 in., is a misprint and is left out).
    const fc = [3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000, 14000, 16000], T: Record<string, number[]> = { 3: [21, 18, 17, 15, 14, 13, 12, 12, 12, 12, 12, 12], 4: [28, 25, 22, 20, NaN, 17, 16, 16, 16, 16, 16, 16], 5: [36, 31, 28, 25, 23, 22, 21, 20, 20, 20, 20, 20], 6: [43, 37, 33, 30, 28, 26, 25, 23, 23, 23, 23, 23], 7: [62, 54, 48, 44, 41, 38, 36, 34, 34, 34, 34, 34], 8: [71, 62, 55, 50, 47, 44, 41, 39, 39, 39, 39, 39], 9: [80, 70, 62, 57, 53, 49, 46, 44, 44, 44, 44, 44], 10: [90, 78, 70, 64, 59, 55, 52, 50, 50, 50, 50, 50], 11: [100, 87, 78, 71, 66, 61, 58, 55, 55, 55, 55, 55] };
    let n = 0; for (const [b, row] of Object.entries(T)) row.forEach((x, i) => { if (Number.isNaN(x)) return; const r = dev('#' + b, { fy: 100000, fc: fc[i], spacing: 12, cover: 4 }); expect(r.conf).toBe(2.5); expect(Math.abs(r.ld - x), `#${b} at ${fc[i]}: ${r.ld} against ${x}`).toBeLessThan(0.75); n++; }); expect(n).toBe(107);
  });
  it('Simpson Strong-Tie, #5 dowels in a footing, f′c = 3000 psi, 12 in. apart, 4 in. to the edge: Class B splice of 22 in.', () => {
    // https://seblog.strongtie.com/2020/05/applying-aci-318-14-development-length-provisions-post-installed-reinforcing-bars-secured-concrete-construction-adhesive/
    const r = dev('#5', { fc: 3000, spacing: 12, cover: 4 - 0.3125 }); expect(r.conf).toBe(2.5); near(r.lap!, 1.3 * 3 / 40 * 60000 / Math.sqrt(3000) * 0.8 / 2.5 * 0.625); expect(Math.ceil(r.lap!)).toBe(22);
  });
  it('#8 by hand: cover governs, spacing governs, transverse steel', () => {
    near(dev('#8').ld, 3 / 40 * 60000 / R / 2); near(dev('#8', { spacing: 3 }).ld, 3 / 40 * 60000 / R / 1.5); expect(dev('#8', { spacing: 3 }).cbBy).toBe('spacing'); const r = dev('#8', { spacing: 3, Atr: 0.4, st: 8, n: 4 }); near(r.Ktr, 0.5); near(r.ld, 3 / 40 * 60000 / R / 2); near(dev('#8', { spacing: 3, Atr: 4, st: 4, n: 2 }).conf, 2.5);
  });
  it('factors of Table 25.4.2.5', () => { const q = (o: Partial<DevelopmentInput>, b = '#8') => dev(b, o); near(q({ top: true }).ld / q({}).ld, 1.3); expect(q({ epoxy: true }).psiE).toBe(1.5); expect(q({ epoxy: true, cover: 3, spacing: 8 }).psiE).toBe(1.2); expect(q({ epoxy: true, top: true }).psiTE).toBe(1.7); near(q({ lambda: 0.75 }).ld / q({}).ld, 4 / 3); expect([40000, 60000, 60916, 72500, 79770, 80000, 90000, 100000].map(fy => q({ fy }).psiG)).toEqual([1, 1, 1, 1.15, 1.15, 1.15, 1.3, 1.3]); expect(q({}, '#6').psiS).toBe(0.8); expect(q({}, '#7').psiS).toBe(1); expect(q({ fc: 14000 }).root).toBe(100); });
  it('12 in. at least, the splice without it; no lap splice above #11', () => { const r = dev('#3', { spacing: 12, cover: 2 }); expect(r.ld).toBe(12); near(r.lap!, Math.max(12, 1.3 * r.ld0)); expect(r.ld0).toBeLessThan(12); expect(dev('#14', { spacing: 8 }).lap).toBeNull(); expect(dev('#14', { spacing: 8 }).notes.join()).toMatch(/25\.5\.1\.1/); });
});
describe('hooks and compression by hand', () => {
  it('25.4.3.1 (equation and factors as in PCI Journal 69(2), 2024, Ghosh): #8, #5, #14', () => {
    // https://www.pci.org/PCI_Docs/Publications/PCI%20Journal/2024/March-April/23-0001_Feature_Ghosh_MA24.pdf
    const c = 4000 / 15000 + 0.6; near(dev('#8', { spacing: 4 }).hook.ldh, 60000 * 1.6 * 1.25 * c / (55 * R)); near(dev('#8', { spacing: 4, hookTies: true, hookCore: true }).hook.ldh, 60000 * c / (55 * R)); near(dev('#8', { spacing: 6 }).hook.psiR, 1); near(dev('#8', { fc: 6000, spacing: 4 }).hook.psiC, 1); near(dev('#5', { hookTies: true, hookCore: true, fc: 9000 }).hook.ldh, 60000 / (55 * Math.sqrt(9000)) * 0.625 ** 1.5 > 6 ? 60000 / (55 * Math.sqrt(9000)) * 0.625 ** 1.5 : 6); near(dev('#14', { spacing: 12, hookTies: true, hookCore: true }).hook.psiR * 1.25, 2); near(dev('#8', { fc: 10000, fy: 40000, hookTies: true, hookCore: true }).hook.ldh, 8); near(dev('#8', { epoxy: true }).hook.psiE, 1.2);
  });
  it('25.4.9.2', () => { near(dev('#8').comp.ldc, 60000 / (50 * R)); near(dev('#8', { fc: 8000 }).comp.ldc, 18); near(dev('#8', { compTies: true }).comp.ldc, 0.75 * 60000 / (50 * R)); expect(dev('#3').comp.ldc).toBe(8); });
  it('more concrete and cover never lengthen, more steel stress never shortens; wrong input is refused', () => { let a = Infinity; for (let fc = 2500; fc < 15000; fc += 500) { const r = dev('#9', { fc }); expect(r.ld).toBeLessThanOrEqual(a); a = r.ld; } a = Infinity; for (let c = 1; c < 5; c += 0.5) { const r = dev('#9', { cover: c, spacing: 10 }).ld; expect(r).toBeLessThanOrEqual(a); a = r; } a = 0; for (let fy = 40000; fy <= 100000; fy += 5000) { const r = dev('#9', { fy }).ld; expect(r).toBeGreaterThan(a); a = r; } for (const [o, re] of [[{ cover: 40 }, /units/], [{ spacing: 150 }, /units/], [{ spacing: 1 }, /more than their diameter/], [{ fc: 28 }, /units/], [{ fy: 420 }, /units/], [{ Atr: 1 }, /spacing/], [{ lambda: 0.5 }, /λ/]] as [Partial<DevelopmentInput>, RegExp][]) expect(() => dev('#8', o)).toThrow(re); expect(dev('#8', { spacing: 1.8 }).notes.join()).toMatch(/25\.2\.1/); expect(dev('#8', { fy: 80000, spacing: 5 }).notes.join()).toMatch(/25\.4\.2\.2/); });
});
describe('component Bar Development', () => {
  it('SI and US give the same; defaults of an SI project work; the report has the steps', async () => {
    const run = async (us: boolean) => { const L = us ? 1 : 25.4, S = us ? 1 : 6.8947572931783, g = new GB('t', '', us ? 'US' : 'SI'); g.n('a', 'fe.rc.development', 0, 0, { consts: { Bar: '#9', Spacing: 4 * L, Cover: 2 * L, fc: 4 * S, fy: 60 * S, 'Top Bar': true } }); g.n('b', 'fe.rc.development', 0, 4, {}); const e = new Engine(); await e.run(g.p); return { o: (k: string, n: string) => e.outputs(g.ids[k])[registry.get('fe.rc.development')!.outputs.findIndex(q => q.name === n)]?.first() as any, st: (k: string) => e.status(g.ids[k]) }; };
    const a = await run(true), b = await run(false); for (const n of ['Tension', 'Hook', 'Compression', 'Lap']) near(b.o('a', n), a.o('a', n) * 25.4, 1e-8); near(a.o('a', 'Tension'), 3 / 40 * 60000 / R * 1.3 / (2 / 1.128) * 1.128); expect(b.st('b').state).not.toBe('error'); expect(a.st('b').state).toBe('error'); const t = JSON.stringify((a.o('a', 'Report') as TableValue).rows); for (const q of ['25.4.2.4a', '25.4.3.2', '25.5.2', '25.4.9']) expect(t).toContain(q); expect(t).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe('guards from the independent review', () => { it('Atr needs the number of bars; a hook with thin cover is a remark in the report, not a warning', () => { expect(() => dev('#8', { spacing: 3, Atr: 0.22, st: 12, n: 0 })).toThrow(/give Bars/); expect(dev('#8', { spacing: 3, Atr: 0.22, st: 12, n: 4 }).ld).toBeGreaterThan(1.2 * dev('#8', { spacing: 3, Atr: 0.22, st: 12, n: 1 }).ld); expect(dev('#8', { cover: 1.5 }).notes).toEqual([]); expect(dev('#8', { top: true }).ld / dev('#8').ld).toBeCloseTo(1.3, 9); }); });

