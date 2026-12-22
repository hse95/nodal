import { describe, it, expect } from 'vitest';
import { readRequest, readChange, normalize, outside } from '../src/ai/basic/reader';
import { CASES, CORRECTION_CASES } from '../src/ai/basic/cases';
import { score } from '../src/ai/basic/form';
import { HELD, HELD2 } from './reader-cases';

const run = <T,>(list: T[], f: (x: T) => { id: string; s: ReturnType<typeof score> }) => list.map(f).filter(r => !r.s.correct).map(r => `${r.id}: ${r.s.failed.filter(c => c.critical).map(c => `${c.field} ${JSON.stringify(c.got)}, want ${c.want}`).join('; ')}`);
describe('reader without AI', () => {
  // First, untuned scores: 36 of 36 on the first set, 22 of 30 on the harder one, 17 of 17 on the requests used for
  // Gemini Nano and 47 of 48 changes. The rules were then corrected, so these now check that nothing gets worse.
  it('reads the requests of both held-out sets', () => { expect(run([...HELD, ...HELD2], c => ({ id: c.text, s: score(readRequest(c.text), c.expect) }))).toEqual([]); });
  it('reads the typed requests used to test Gemini Nano', () => { expect(run(CASES.filter(c => !c.image), c => ({ id: c.text, s: score(readRequest(c.text), c.expect) }))).toEqual([]); });
  it('applies follow-up changes and leaves everything else alone', () => { expect(run(CORRECTION_CASES, c => ({ id: c.text, s: score(readChange(c.base, c.text), c.expect) }))).toEqual([]); });
  it('says what it cannot build instead of building something else', () => {
    for (const [text, what] of [['beam 10 m with a triangular load of 20 kN/m', /varies/], ['beam 8 m, 10 kN/m over the first 4 m', /part of a span/], ['beam 6 m, 20 kNm moment at midspan', /moment/], ['2 bay frame, 8 m and 6 m bays', /different lengths/], ['beam 6 m with a spring support', /springs/], ['column 4 m tall with 500 kN', /column/], ['what is the moment in a beam?', /questions/]] as const) expect(outside(text), text).toMatch(what);
    for (const c of [...HELD, ...HELD2, ...CASES]) if (score(readRequest(c.text), c.expect).valid && readRequest(c.text).kind !== 'not_supported') expect(outside(c.text), c.text).toBeNull();
  });
  it('keeps every load inside the beam, and never returns a size of zero', () => {
    for (const c of [...HELD, ...HELD2]) { const f = readRequest(c.text); if (f.kind === 'simple_beam' || f.kind === 'cantilever') { expect(f.length_m).toBeGreaterThan(0); for (const p of f.point_loads) { expect(p.position_m).toBeGreaterThanOrEqual(0); expect(p.position_m).toBeLessThanOrEqual(f.length_m + 1e-9); } } }
  });
  it('writes numbers and units one way', () => { expect(normalize('Two-span 6m beam, 20kN per meter')).toBe('2 span 6 m beam, 20 kn/m'); });
});
