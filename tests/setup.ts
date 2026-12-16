// Load the WebAssembly solver kernel before any test runs, as the app's solver worker does at start.
import { loadWasmKernel, wasmFailure } from '../src/fe/wasm';
if (!(await loadWasmKernel())) throw new Error('The WebAssembly kernel did not load in the tests: ' + wasmFailure());
