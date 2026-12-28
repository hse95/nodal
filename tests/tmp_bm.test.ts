import { it } from 'vitest';
import { BENCHMARKS } from '../src/verify/load';
import { runBenchmark } from '../src/verify/runner';
it('b', () => { for (const d of BENCHMARKS.filter(b => b.number >= 87 && b.number <= 96)) { const r = runBenchmark(d); console.log(d.id, r.ms.toFixed(0), 'ms', r.error ?? '', r.rows.map(x => `\n${x.pass ? 'ok ' : 'BAD'} ${x.label}: ${x.computed} vs ${x.expected} err ${x.errorPct.toExponential(2)} tol ${x.tolerancePct}`).join('')); } });
