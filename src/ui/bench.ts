/**
 * Measures the solver with 1, 2, 4, ... cores on this computer: open the app with ?bench=cores in the address.
 * Every model is solved several times with each number of cores and the shortest time is shown. The results of all
 * runs are compared with those of one core and must be the same to the last bit. Add &quick=1 for small models, and &only=
 * with a part of a name to choose models. Nothing is saved or sent.
 */
import { v } from '../geom/vec';
import { material, secRect, secCircle, buildModel, FEModel, ElementPart, SupportPart, LoadPart } from '../fe/model';
import { beam, shell, support, pressureLoad, lineLoad, pointLoad } from '../fe/parts';
import { runJob } from '../fe/client';
import type { AnalysisOptions } from '../fe/analysis';
import type { FEResult } from '../fe/system';
import { setUi } from './store';

const steel = material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5);
/** Square plate of n x n shell elements, simply supported. */
export function plate(n: number): FEModel {
  const els: ElementPart[] = [], sups: SupportPart[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) els.push(shell([v(i, j, 0), v(i + 1, j, 0), v(i + 1, j + 1, 0), v(i, j + 1, 0)], steel, 0.05));
  for (let i = 0; i <= n; i++) for (const p of [v(i, 0, 0), v(i, n, 0), v(0, i, 0), v(n, i, 0)]) sups.push(support(p, 'ux uy uz'));
  return buildModel(els, sups, [pressureLoad(-1000)], 1e-6);
}
/** Building frame of nx x ny bays and nz stories, with a number of load cases, and tension-only braces if asked. */
export function building(nx: number, ny: number, nz: number, cases = 1, braces = false): FEModel {
  const els: ElementPart[] = [], sups: SupportPart[] = [], loads: LoadPart[] = [], col = secRect(0.4, 0.4), bm = secRect(0.3, 0.5), P = (i: number, j: number, k: number) => v(6 * i, 6 * j, 3.5 * k);
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
    sups.push(support(P(i, j, 0), 'fixed'));
    for (let k = 0; k < nz; k++) {
      els.push(beam(P(i, j, k), P(i, j, k + 1), steel, col, { id: 'col' }));
      if (i < nx) els.push(beam(P(i, j, k + 1), P(i + 1, j, k + 1), steel, bm, { id: 'beam' }));
      if (j < ny) els.push(beam(P(i, j, k + 1), P(i, j + 1, k + 1), steel, bm, { id: 'beam' }));
      if (braces && i < nx && (j === 0 || j === ny)) els.push(beam(P(i, j, k), P(i + 1, j, k + 1), steel, secCircle(0.02), { type: 'tension' }), beam(P(i + 1, j, k), P(i, j, k + 1), steel, secCircle(0.02), { type: 'tension' }));
    }
  }
  for (let c = 0; c < cases; c++) { const lc = cases > 1 ? `L${c + 1}` : 'Load'; loads.push(lineLoad(v(0, 0, -20000 - 500 * c), undefined, { ids: ['beam'], lc })); if (cases > 1) for (let k = 1; k <= nz; k++) loads.push(pointLoad(P(0, 0, k), v(2000 * Math.cos(c), 2000 * Math.sin(c), 0), undefined, lc)); }
  return buildModel(els, sups, loads, 1e-6);
}
interface Run { name: string; model: () => FEModel; options: AnalysisOptions; copies?: number }
export const benchRuns = (quick: boolean): Run[] => quick
  ? [{ name: 'Plate 90 x 90, static', model: () => plate(90), options: { kind: 'static' } }, { name: 'Frame, second-order, 8 load cases', model: () => building(3, 3, 10, 8), options: { kind: 'second-order' } }, { name: '4 analyses side by side', model: () => building(3, 3, 8), options: { kind: 'modal' }, copies: 4 }]
  : [
    { name: 'Plate 90 x 90, static', model: () => plate(90), options: { kind: 'static' } },
    { name: 'Plate 180 x 180, static', model: () => plate(180), options: { kind: 'static' } },
    { name: 'Building 12 x 12 bays x 50 stories, static', model: () => building(12, 12, 50), options: { kind: 'static' } },
    { name: 'Building 20 x 20 bays x 40 stories, static', model: () => building(20, 20, 40), options: { kind: 'static' } },
    { name: 'Building 12 x 12 bays x 50 stories, 12 modes', model: () => building(12, 12, 50), options: { kind: 'modal', modes: 12 } },
    { name: 'Building 6 x 6 bays x 20 stories, second-order, 20 load cases', model: () => building(6, 6, 20, 20), options: { kind: 'second-order' } },
    { name: 'Building 6 x 6 bays x 20 stories with tension-only braces, 20 load cases', model: () => building(6, 6, 20, 20, true), options: { kind: 'static' } },
    { name: '10 modal analyses side by side', model: () => building(6, 6, 20), options: { kind: 'modal' }, copies: 10 },
  ];
/** A number that depends on every bit of the numbers in a result. */
function fingerprint(r: FEResult): string {
  let h = 0x811c9dc5;
  const mix = (a: Float64Array) => { const b = new Uint32Array(a.buffer, a.byteOffset, 2 * a.length); for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 16777619); };
  for (const c of r.cases) { mix(c.u); mix(c.reactions); mix(c.beamQ); mix(c.shellS); }
  for (const m of r.modes) { mix(m.shape); mix(Float64Array.of(m.value)); }
  return (h >>> 0).toString(16);
}

export async function runBench(params: URLSearchParams): Promise<void> {
  const box = document.createElement('div'); box.id = 'bench';
  box.style.cssText = 'position:fixed;inset:0;z-index:1000;overflow:auto;background:#fff;color:#111;font:14px/1.5 system-ui;padding:24px';
  const log = document.createElement('p'), pre = document.createElement('pre'); pre.style.cssText = 'font:12px/1.5 ui-monospace,monospace;white-space:pre';
  box.innerHTML = '<h1 style="font-size:18px">Solver time and processor cores</h1>'; box.append(log, pre); document.body.append(box);
  const have = navigator.hardwareConcurrency || 1, cores = [...new Set([1, 2, 4, 6, 8, 10, have].filter(n => n <= have))].sort((a, b) => a - b), quick = params.has('quick'), repeats = quick ? 1 : 3;
  const say = (s: string) => { pre.textContent += s + '\n'; };
  say(`${have} logical cores; best of ${repeats} run${repeats > 1 ? 's' : ''} after a first one; seconds (speedup)`);
  say(`${'Model'.padEnd(72)}${cores.map(c => String(c).padStart(14)).join('')}   same results`);
  for (const run of benchRuns(quick).filter(r => r.name.includes(params.get('only') ?? ''))) {
    log.textContent = `Building: ${run.name}`; await new Promise(r => setTimeout(r, 30));
    const model = run.model(); let base = 0, ref = '', ok = true, line = run.name.padEnd(72), detail = ''; const notes = new Set<string>();
    for (const c of cores) {
      setUi('cores', c); log.textContent = `${run.name}: ${c} core${c > 1 ? 's' : ''}`;
      let best = Infinity;
      for (let k = 0; k <= repeats; k++) {
        const t = performance.now(), rs = await Promise.all(Array.from({ length: run.copies ?? 1 }, () => runJob({ type: 'analysis', model, options: run.options }) as Promise<FEResult>)), e = (performance.now() - t) / 1000;
        if (k > 0) best = Math.min(best, e);
        for (const r of rs) { const f = fingerprint(r); ref ||= f; ok &&= f === ref; }
        for (const r of rs) for (const q of r.notes) if (q.includes('one core')) notes.add(q);
        const s = rs[0].stats; if (k === repeats) detail += `; ${c}: ${s.tFactor.toFixed(0)}`;
        if (c === cores[0] && k === 0) line = `${run.name} (${s.freeDofs} equations)`.padEnd(72);
      }
      base ||= best; line += `${best.toFixed(2)} (${(base / best).toFixed(2)})`.padStart(14);
    }
    say(`${line}   ${ok ? 'yes' : 'NO'}\n   factorization in ms${detail.slice(1)}${[...notes].map(q => `\n   ${q}`).join('')}`);
  }
  setUi('cores', Math.max(0, Math.floor(Number(localStorage.getItem('nodal.cores')) || 0)));
  log.textContent = 'Done. The table can be copied.';
}
