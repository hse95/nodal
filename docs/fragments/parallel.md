# Fragment: several processor cores (package `parallel`)

## Theory

(Replaces the description of the WebAssembly kernel in Section 5.2 of the theory manual.)

**Multifrontal factorization.** The WebAssembly kernel factors K = L D Lᵀ by the multifrontal method (Duff and Reid 1983; Liu 1992). Each group of columns with nearly the same pattern (a relaxed supernode: Ashcraft and Grimes 1989) is one *front*, a dense lower-triangular matrix over its c own equations and the m later equations they are coupled to:

F = (entries of K in these columns) + Σ over children (their update matrices), then
F₁₁ = L₁₁ D L₁₁ᵀ,  L₂₁ = F₂₁ L₁₁⁻ᵀ D⁻¹,  U = F₂₂ − L₂₁ D L₂₁ᵀ,

and U goes to the parent front. The work of a front is about c³/3 + m c² + m² c operations. Fronts are cut into block columns of 48 columns. There is no pivoting; a pivot is zero when |d| ≤ 10⁻¹² |original diagonal|, as before, so mechanisms and inertia are found as before. The TypeScript kernels are unchanged.

**On several cores.** A subtree of the elimination tree needs nothing from outside, so subtrees are dealt out to the workers (Geist and Ng 1989). The fronts near the top hold much of the work (most of it for solids); each is divided by block columns over a group of workers, which send each other the factored block columns (fan-out with look-ahead; compare the distributed multifrontal scheme of Amestoy et al. 2001). Order, group sizes and number of cores come from predicted times: 9 to 12 Gflop/s per core, 0.2 ms per block column, 2.5 GB/s for copies. These constants were set from measurements on one 2.1 GHz server processor.

**Same numbers.** Every entry of a front receives the same operations in the same order whichever worker holds it, and dot products are summed in one fixed order. The factor, and so every result, is the same to the last bit for any number of cores. Against version 0.15 and between the three kernels results agree to rounding error, not to the last bit, because the order of the additions differs.

Sources: I. S. Duff and J. K. Reid, ACM TOMS 9(3), 1983; J. W. H. Liu, SIAM Review 34(1), 1992; J. W. H. Liu, ACM TOMS 12(3), 1986 (order of the children); C. Ashcraft and R. Grimes, ACM TOMS 15(4), 1989; A. Geist and E. Ng, Int. J. Parallel Program. 18(4), 1989; P. R. Amestoy, I. S. Duff, J.-Y. L'Excellent and J. Koster, SIAM J. Matrix Anal. Appl. 23(1), 2001.

## User guide

Nodal uses several processor cores by itself. Analyses that do not depend on each other run at the same time, and large analyses are shared between cores. **Solver > Processor cores** sets the number: automatic is one less than the computer has, at most 8 (at most 2 on phones, which have no menu for it); 1 switches sharing off. Results do not depend on the setting. When an analysis was shared, the time line of its statistics ends with "on 4 cores".

To measure your computer, open the app with `?bench=cores` at the end of the address (`&quick=1` for small models, `&only=Plate` for models with that word in the name). It prints a table of times for 1, 2, 4, ... cores.

## Changelog

- Independent analyses in a graph, and the items of one analysis component, run at the same time in several solver workers.
- Load sets of second-order, nonlinear and tension/compression-only analyses, and the factorization of large matrices, are shared between cores.
- The evolutionary optimizer evaluates the designs of a generation at the same time; the result for a seed is unchanged. While it runs, the screen shows the best design after each generation instead of every design.
- New WebAssembly kernel (multifrontal) and much faster model setup. The ordering and sparsity pattern of the last models are kept, so a changed load, section or slider is solved faster.
- Solver menu: number of processor cores. `?bench=cores` measures them.
- Fixed: a pushover that ends in a mechanism could report "stiffness fell below the limit" instead, depending on rounding.

## Decisions

- Ordinary workers and transferred buffers, no SharedArrayBuffer: it needs response headers that GitHub Pages cannot send, and adding them in the service worker would put the visit counter, the Anthropic API, the on-device model and `?embed` at risk. No header or service worker change was made.
- A solver worker starts its own helpers, so ending it (Cancel) ends them too.
- Analyses with a large step are generator functions (`Steps`); `runSerial` runs them on one thread, a `Team` shares the steps. The synchronous functions keep their names and signatures.
- Not shared, because it does not pay: response recovery (about 0.1 s per load case at 50,000 equations, less than a helper needs to set up the model), and the right-hand sides of one factor (the factor would have to be copied; solving 8 at a time on one core is about 3 times faster per load case instead).

## Limits

- Measured on 2 real cores only. Figures for 4 and 8 cores are estimates that leave out shared memory bandwidth.
- The first factorization of a large model gains little or nothing, or is slower: helpers have to start and the browser has to compile the kernel in each. The gain is in the following ones.
- Medium-sized matrices (about 1 to 2.5 Gflop) are shared from the second one on; smaller ones never.
- Modal, buckling, spectrum and time history analyses share only their factorization. Their iterations and time steps run on one core. The pushover analysis is not shared at all.
- Factorizations inside nonlinear analyses, and those with tension/compression-only members, are not shared; only their load sets are. One large load set runs on one core.
- Only the WebAssembly kernel factors on several cores.
- Memory: every helper has its own kernel memory. Large analyses do not run side by side when their estimated memory is too large; the estimate is rough.
- Safari and Firefox were not tested. Browsers without workers inside workers solve each analysis on one core.

## Verification

- `tests/parallel.test.ts` (real threads): factors of plates, solids, thin, indefinite, singular, disconnected and dense matrices on 2, 3 and 7 cores equal one core to the last bit (pivots, zero pivots, inertia, solution); inertia and zero pivots also equal the reference kernel. All 46 benchmarks run through the shared path, give exactly the one-core results, and pass their own checks. Load sets, first error, helper crash, helper that cannot start, stop in the middle.
- `tests/parallel-graph.test.ts`: order of results and warnings, chains, cancellation, optimizer equal to the serial run.
- `e2e/parallel.spec.ts` (Chrome): same bits on 1, 2 and 4 cores; Cancel ends all helpers; a crashing helper; optimizer with 1 and 4 cores; the menu.
- `scripts/perf-parallel.mts` measures the factorization in Node (`--large`, and `--virtual` for estimates with more cores than there are).
