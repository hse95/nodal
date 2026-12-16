/**
 * Every factorization in the solver goes through `factorize`, which picks the kernel:
 *
 *  - 'wasm'      supernodal LDLᵀ, numeric part in WebAssembly with SIMD (default);
 *  - 'ts'        the same supernodal factorization in TypeScript (also the automatic fallback);
 *  - 'reference' the original up-looking LDLᵀ of versions 0.1 to 0.5 (sparse.ts), kept as the reference.
 *
 * All three eliminate in the same order with the same pivot test, so they agree to rounding error, find the
 * same mechanisms and report the same inertia. The tests run the benchmarks and the random cross-check on
 * all three.
 */
import type { SymCSC, Factor, FactorOptions } from './sparse';
import { factorLDL } from './sparse';
import { factorSupernodalTS } from './supernodal';
import { factorWasm, wasmReady, wasmFailure, WasmMemoryError } from './wasm';

export type Kernel = 'wasm' | 'ts' | 'reference';
export const KERNEL_NAMES: Record<Kernel, string> = { wasm: 'WebAssembly', ts: 'TypeScript (supernodal)', reference: 'TypeScript (reference, version 0.5)' };
/** The kernel to use (set from the app's options, or by tests), and a note when the choice could not be honored. */
export const solverKernel = { choice: 'wasm' as Kernel, fallbackNote: '' };

export function factorize(A: SymCSC, opt: FactorOptions = {}): Factor {
  const c = solverKernel.choice;
  if (c === 'reference') return factorLDL(A, opt);
  if (c === 'wasm') {
    if (wasmReady()) {
      try { return factorWasm(A, opt); }
      catch (e) {
        if (!(e instanceof WasmMemoryError)) throw e;
        solverKernel.fallbackNote = `${e.message} The TypeScript kernel was used instead.`;
      }
    } else solverKernel.fallbackNote = `The WebAssembly kernel could not be loaded${wasmFailure() ? ` (${wasmFailure()})` : ''}; the TypeScript kernel was used.`;
  }
  return factorSupernodalTS(A, opt);
}
