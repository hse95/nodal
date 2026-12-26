import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { ALIASES } from '../src/core/aliases';
import { TEMPLATES } from '../src/templates';
import { EXAMPLES } from '../src/examples';
import { Pdf, latin, textWidth } from '../src/io/pdf';
import { verificationPdf } from '../src/verify/report';
import { BENCHMARKS } from '../src/verify/load';
import { runBenchmark } from '../src/verify/runner';
import type { FEResult } from '../src/fe/system';

async function resultOf(project: any): Promise<FEResult> {
  const e = new Engine(); await e.run(project);
  for (const n of project.graph.nodes) for (const t of e.outputs(n.id)) { const r = t?.first?.() as any; if (r && r.k === 'result' && r.kind === 'static') return r; }
  throw new Error('no static result');
}
describe('PDF writer and verification report', () => {
  it('writes a well-formed PDF with the right number of pages', () => {
    const pdf = new Pdf(); pdf.paragraph('Title', { size: 18, bold: true }); pdf.table(['A', 'B'], Array.from({ length: 120 }, (_, i) => [`row ${i}`, String(i * 1.5)]), [0.7, 0.3], { align: ['left', 'right'] });
    const bytes = pdf.build({ title: 'Test (1)' }), text = Buffer.from(bytes).toString('latin1');
    expect(text.startsWith('%PDF-1.4')).toBe(true); expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    const pages = Number(/\/Count (\d+)/.exec(text)![1]); expect(pages).toBeGreaterThan(1); expect((text.match(/\/Type \/Page /g) ?? []).length).toBe(pages);
    // The cross-reference table points at the objects.
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]); expect(text.slice(xref, xref + 4)).toBe('xref');
    const offs = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)].map(m => Number(m[1])); offs.forEach((o, i) => expect(text.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    expect(text).toContain('(Test \\(1\\))'); expect(text).toContain('(row 119)');
  });
  it('keeps text within the built-in font: symbols are written plainly', () => { expect(latin('δ ≤ wL⁴/384EI — 5 kN·m²')).toBe('delta <= wL^4/384EI - 5 kN·m²'); expect(latin('日本')).toBe('??'); expect(textWidth('WWWW', 10)).toBeGreaterThan(textWidth('iiii', 10)); });
  it('the verification report lists every benchmark and its outcome', () => {
    const results = BENCHMARKS.slice(0, 6).map(b => runBenchmark(b)), text = Buffer.from(verificationPdf(results, { version: '9.9.9', date: '2026-11-22', browser: 'test' })).toString('latin1');
    expect(text).toContain('Nodal verification report'); expect(text).toContain('Version 9.9.9'); expect(text).toContain(`${results.filter(r => r.pass).length} of 6 benchmarks pass`);
    for (const r of results) expect(text).toContain(latin(`${r.def.id} ${r.def.title}`).replace(/([\\()])/g, '\\$1').slice(0, 30));
    expect((text.match(/\(PASS\)/g) ?? []).length).toBe(results.filter(r => r.pass).length + results.flatMap(r => r.rows).filter(c => c.pass).length);
  });
});

describe('names familiar from Grasshopper', () => {
  it('every alias points at a real component', () => {
    const names = new Set(registry.all().map(d => d.name));
    expect(Object.keys(ALIASES).filter(n => !names.has(n))).toEqual([]);
    expect(Object.keys(ALIASES).length).toBeGreaterThan(60);
  });
});
