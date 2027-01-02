/** Helpers for the blind run of connections and foundations: every component is run as a user has it, and numbers are read from its outputs, its table of limit states and its calculation sheet. */
import '../../../src/components';
import { Engine, registry } from '../../../src/core/graph';
import { GB } from '../../../src/examples';
import { unitSystem } from '../../../src/fe/units';

export type Consts = Record<string, unknown>;
export interface Row { name: string; ref: string; demand: number; strength: number; ratio: string; result: string }
export interface Run {
  state: string; messages: string[]; out: (n: string) => any; list: (n: string) => any[]; rows: Row[]; names: string[];
  /** A limit state by (the start of) its name. */ row: (n: string) => Row; has: (n: string) => boolean;
  /** Text of the written-out step with this title. */ step: (n: string) => string;
  /** Number behind a piece of text in that step. */ at: (n: string, after: string) => number;
  given: string; foot: string; note: string; ok: boolean; refused: boolean;
}
export const num = (s: string): number => { const m = /[-−]?\d+(?:\.\d+)?(?:e[-+]?\d+)?/.exec(s.replace(/(\d),(?=\d{3})/g, '$1')); return m ? Number(m[0].replace('−', '-')) : NaN; };
/** One component. Values are given in the units of the project; inputs that are not given keep their SI default, converted exactly. `shape`: an AISC shape for every section input, or one for each; an object: a built-up I-section. */
export async function comp(type: string, consts: Consts, o: { us?: boolean; shape?: string | (string | Consts)[] | Consts } = {}): Promise<Run> {
  const us = o.us ?? true, g = new GB('t', '', us ? 'US' : 'SI'), def = registry.get(type)!, A = unitSystem('SI') as any, B = unitSystem('US') as any, c: Consts = { ...consts };
  for (const k of Object.keys(consts)) if (!def.inputs.some(p => p.name === k)) throw new Error(`${type} has no input ${k}`);
  if (us) for (const p of def.inputs) { if (c[p.name] !== undefined || !p.unit || p.unit === 'none') continue; const f = A[p.unit].f / B[p.unit].f, x = p.default; if (typeof x === 'number') c[p.name] = x * f; else if (Array.isArray(x)) c[p.name] = x.map(q => (q as number) * f); }
  g.n('x', type, 2, 0, { consts: c as any });
  if (o.shape) def.inputs.filter(p => p.type === 'section').forEach((p, i) => { const s = Array.isArray(o.shape) ? o.shape[i] : o.shape!; if (typeof s === 'string') g.n('s' + i, 'fe.sec.aisc', i, 0, { consts: { Name: s } }); else g.n('s' + i, 'fe.sec.builtup', i, 0, { consts: s as any }); g.w('s' + i, 'x', p.name); });
  const e = new Engine(); await e.run(g.p); const st = e.status(g.ids.x), idx = (n: string) => { const i = def.outputs.findIndex(p => p.name === n); if (i < 0) throw new Error(`${type} has no output ${n}`); return i; }, list = (n: string) => (e.outputs(g.ids.x)?.[idx(n)]?.allItems() ?? []) as any[], out = (n: string) => list(n)[0];
  const t = st.state === 'error' ? null : out('Report'), rows: Row[] = (t?.rows ?? []).map((r: string[]) => ({ name: r[0], ref: r[1], demand: num(r[2]), strength: num(r[3]), ratio: r[4], result: r[5] })), names = rows.map(r => r.name);
  const row = (n: string) => { const r = rows.find(q => q.name === n) ?? rows.find(q => q.name.startsWith(n)); if (!r) throw new Error(`${type}: no limit state "${n}"; there are: ${names.join(' | ')}; ${st.messages.join(' | ')}`); return r; };
  const step = (n: string): string => { const s = t?.calc?.steps ?? [], q = s.find((x: any) => x.title === n) ?? s.find((x: any) => x.title.startsWith(n)); if (!q) throw new Error(`${type}: no step "${n}"; ${st.messages.join(' | ')}`); return q.lines.join('\n'); };
  const at = (n: string, after: string) => { const s = step(n), i = s.indexOf(after); if (i < 0) throw new Error(`"${after}" is not in: ${s}`); return num(s.slice(i + after.length)); };
  return { state: st.state, messages: st.messages, out, list, rows, names, row, has: n => names.some(q => q.startsWith(n)), step, at, given: (t?.calc?.given ?? []).map((q: string[]) => q.join(': ')).join('\n'), foot: t?.foot ?? '', note: t?.calc?.note ?? '', ok: !!t && t.calc.ok, refused: st.state === 'error' };
}
export const show = (r: Run): string => `${r.state} ${r.messages.join(' | ')}\n${r.given}\n${r.rows.map(q => `  ${q.name} [${q.ref}] ${q.demand} / ${q.strength} = ${q.ratio} ${q.result}`).join('\n')}`;
/** Solves f(x) = 0 on [a, b] by bisection. */
export function bisect(f: (x: number) => number, a: number, b: number): number { let fa = f(a); for (let i = 0; i < 80; i++) { const m = (a + b) / 2, fm = f(m); if ((fm > 0) === (fa > 0)) { a = m; fa = fm; } else b = m; } return (a + b) / 2; }
