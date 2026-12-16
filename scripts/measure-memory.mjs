// Largest model the solver handles in a browser before memory runs out (npm run solver first).
// Loads dist-solver/nodal-solver.js in Chrome and solves 3D building frames (12 x 12 bays) with more and more
// stories, one per fresh page, until one fails. Usage: node scripts/measure-memory.mjs [first] [step] [last]
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const [first = 100, step = 100, last = 2000] = process.argv.slice(2).map(Number);
const js = readFileSync(new URL('../dist-solver/nodal-solver.js', import.meta.url));
const server = createServer((req, res) => {
  if (req.url === '/nodal-solver.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(js); }
  else { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>memory</title>'); }
}).listen(4199);
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
console.log('stories | free DOF | nnz(L) | WebAssembly memory | factor time | total time | result');
let lastOk = null;
for (let stories = first; stories <= last; stories += step) {
  const page = await browser.newPage();
  page.setDefaultTimeout(0);
  await page.goto('http://localhost:4199/');
  let out;
  try {
    out = await page.evaluate(async (S) => {
      const m = await import('/nodal-solver.js');
      if (!(await m.initSolver())) return { error: 'WebAssembly kernel did not load' };
      const steel = m.material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5), col = m.secRect(0.4, 0.4), bm = m.secRect(0.3, 0.5), els = [], sups = [];
      for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
        sups.push(m.support(m.v(6 * i, 6 * j, 0), 'fixed'));
        for (let k = 0; k < S; k++) {
          els.push(m.beam(m.v(6 * i, 6 * j, 3.5 * k), m.v(6 * i, 6 * j, 3.5 * (k + 1)), steel, col));
          if (i < 12) els.push(m.beam(m.v(6 * i, 6 * j, 3.5 * (k + 1)), m.v(6 * i + 6, 6 * j, 3.5 * (k + 1)), steel, bm, { id: 'beam' }));
          if (j < 12) els.push(m.beam(m.v(6 * i, 6 * j, 3.5 * (k + 1)), m.v(6 * i, 6 * j + 6, 3.5 * (k + 1)), steel, bm, { id: 'beam' }));
        }
      }
      try {
        const t0 = performance.now(), r = m.solveStatic(m.buildModel(els, sups, [m.lineLoad(m.v(0, 0, -20000), undefined, { ids: ['beam'] })], 1e-6));
        return { dof: r.stats.freeDofs, nnzL: r.stats.nnzL, mem: m.wasmMemoryBytes(), tf: r.stats.tFactor, tt: performance.now() - t0, kernel: r.stats.kernel, notes: r.notes.join(' ') };
      } catch (e) { return { error: String(e && e.message || e), mem: m.wasmMemoryBytes() }; }
    }, stories);
  } catch (e) { out = { error: 'page crashed: ' + String(e.message || e).split('\n')[0] }; }
  await page.close().catch(() => {});
  if (out.error) { console.log(`${stories} | | | ${out.mem ? (out.mem / 2 ** 30).toFixed(2) + ' GB' : ''} | | | FAILED: ${out.error}`); break; }
  console.log(`${stories} | ${out.dof} | ${(out.nnzL / 1e6).toFixed(1)} M | ${(out.mem / 2 ** 30).toFixed(2)} GB | ${(out.tf / 1000).toFixed(1)} s | ${(out.tt / 1000).toFixed(1)} s | ${out.kernel}${out.notes.includes('TypeScript kernel was used') ? ' (fell back)' : ''}`);
  lastOk = { stories, ...out };
}
console.log(lastOk ? `Largest solved: ${lastOk.stories} stories, ${lastOk.dof} free DOF, ${(lastOk.nnzL / 1e6).toFixed(1)} M non-zeros in the factor.` : 'Nothing solved.');
await browser.close(); server.close();
