/** Runs one component of Connections or Foundations in a US project and reads its outputs and its table of limit states. Shared by the review tests. */
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB } from '../src/examples';
import { unitSystem } from '../src/fe/units';
import type { TableValue } from '../src/core/types';

const num = (s: string) => Number(/-?[\d.]+(e[-+]?\d+)?/.exec(s.replace(/,(?=\d{3})/g, ''))?.[0]);
export type C = Record<string, unknown>;
/** One component in a US project; what is not given keeps its default. Sections: an AISC name, or one for each. */
export async function run(type: string, c: C, shape?: string) {
  const g = new GB('t', '', 'US'), def = registry.get(type)!, A = unitSystem('SI') as any, B = unitSystem('US') as any, k: C = { ...c }; for (const n of Object.keys(c)) if (!def.inputs.some(p => p.name === n)) throw new Error(`${type} has no input ${n}`);
  for (const p of def.inputs) { if (k[p.name] !== undefined || !p.unit || p.unit === 'none') continue; const f = A[p.unit].f / B[p.unit].f, x = p.default; if (typeof x === 'number') k[p.name] = x * f; else if (Array.isArray(x)) k[p.name] = x.map(q => (q as number) * f); }
  g.n('x', type, 2, 0, { consts: k as any }); if (shape) def.inputs.filter(p => p.type === 'section').forEach((p, i) => { g.n('s' + i, 'fe.sec.aisc', i, 0, { consts: { Name: shape } }); g.w('s' + i, 'x', p.name); });
  const e = new Engine(); await e.run(g.p); const st = e.status(g.ids.x), out = (n: string) => e.outputs(g.ids.x)?.[def.outputs.findIndex(p => p.name === n)]?.first() as any, refused = st.state === 'error', t = refused ? null : out('Report') as TableValue, rows = (t?.rows ?? []).map(r => ({ name: r[0], demand: num(r[2]), strength: num(r[3]), info: r[4] === 'for information', result: r[5] }));
  return { out, refused, msg: st.messages.join(' | '), rows, t, row: (n: string) => { const r = rows.find(q => q.name.startsWith(n)); if (!r) throw new Error(`${n} is not in ${rows.map(q => q.name).join(' | ')}; ${st.messages.join()}`); return r; }, ok: !refused && out('OK') as boolean };
}
