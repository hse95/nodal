import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { BENCHMARKS } from '../src/verify/load';
import { runBenchmark, fmtSci } from '../src/verify/runner';
import { solverKernel, Kernel, KERNEL_NAMES } from '../src/fe/factor';

// Every benchmark is run with each factorization kernel: WebAssembly (the default), the TypeScript supernodal
// kernel (the fallback), and the reference factorization of versions 0.1 to 0.5.
for (const kernel of ['wasm', 'ts', 'reference'] as Kernel[]) describe(`verification benchmarks, ${KERNEL_NAMES[kernel]} kernel`, () => {
  beforeAll(() => { solverKernel.choice = kernel; });
  afterAll(() => { solverKernel.choice = 'wasm'; });
  for (const def of BENCHMARKS) {
    it(`${def.id} ${def.title}`, () => {
      const r = runBenchmark(def);
      expect(r.error, r.error).toBeUndefined();
      for (const row of r.rows) {
        const msg = `${def.id} "${row.label}": computed ${fmtSci(row.computed)}, expected ${fmtSci(row.expected)}, error ${row.errorPct.toExponential(2)}${row.absolute ? '' : ' %'} (tolerance ${row.tolerancePct}${row.absolute ? '' : ' %'})`;
        expect(row.pass, msg).toBe(true);
      }
    });
  }
});
