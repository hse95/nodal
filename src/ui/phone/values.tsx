/** The inputs of the project (sliders, switches, lists) as large rows, and the numbers worth reading in a result. */
import { createMemo, createSignal, For, JSX, Match, Show, Switch } from 'solid-js';
import { mutate, project, pushUndo } from '../store';
import type { NodeData } from '../../core/types';
import { fmtNum, formatValue } from '../../core/graph';
import { registry } from '../store';
import * as post from '../../fe/post';
import type { FEResult } from '../../fe/system';
import { solidNodalValues, SolidQuantity } from '../../fe/solid';
import { unitSystem } from '../../fe/units';
import { UiIcon } from '../UiIcon';

export const INPUT_WIDGETS = new Set(['slider', 'toggle', 'valuelist']);
export const isInput = (n: NodeData): boolean => INPUT_WIDGETS.has(registry.get(n.type)?.widget ?? '');
/** "Span [m]" → name and unit. */
export const labelParts = (n: NodeData): { name: string; unit: string } => { const t = n.label ?? registry.get(n.type)?.name ?? n.type, m = /^(.*?)\s*\[([^\]]+)\]\s*$/.exec(t); return m ? { name: m[1], unit: m[2] } : { name: t, unit: '' }; };

/** A number typed on the phone's keypad. The iPhone's number pad has no minus sign, so a value that may be negative gets a ± key. */
export function NumberBox(p: { value: number; unit?: string; label: string; integer?: boolean; signed?: boolean; onValue: (v: number) => void }): JSX.Element {
  const read = (t: string) => { const v = Number(t.trim().replace(',', '.').replace('−', '-')); return t.trim() !== '' && Number.isFinite(v) ? v : null; };
  return <span class="ph-num">
    <Show when={p.signed}><button aria-label="Change the sign" onClick={() => p.onValue(-p.value)}>±</button></Show>
    <input type="text" inputmode={p.integer ? 'numeric' : 'decimal'} enterkeyhint="done" autocomplete="off" value={formatValue(p.value)} aria-label={p.label}
      onFocus={e => { const el = e.currentTarget; setTimeout(() => el.select(), 30); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onChange={e => { const v = read(e.currentTarget.value); if (v === null) e.currentTarget.value = formatValue(p.value); else p.onValue(p.integer ? Math.round(v) : v); }} />
    <Show when={p.unit}><em>{p.unit}</em></Show></span>;
}

export function InputRow(p: { n: NodeData }): JSX.Element {
  const n = p.n, kind = () => registry.get(n.type)?.widget, l = () => labelParts(n);
  const set = (fn: (s: Record<string, any>) => void, undoable = true) => mutate(q => { const x = q.graph.nodes.find(y => y.id === n.id); if (x) fn(x.state); }, { undo: undoable });
  const typed = (v: number) => set(s => { s.value = v; s.min = Math.min(s.min, v); s.max = Math.max(s.max, v); });
  const pct = () => { const a = Number(n.state.min), b = Number(n.state.max); return b > a ? Math.min(100, Math.max(0, (Number(n.state.value) - a) / (b - a) * 100)) : 0; };
  return <Switch>
    <Match when={kind() === 'slider'}><div class="ph-row slider">
      <div class="ph-row-top"><label>{l().name}</label><NumberBox value={Number(n.state.value)} unit={l().unit} integer={!!n.state.integer} signed={Number(n.state.min) < 0} label={n.label ?? 'Value'} onValue={typed} /></div>
      <input type="range" min={n.state.min} max={n.state.max} step={n.state.integer ? 1 : n.state.step || 'any'} value={n.state.value} aria-label={l().name} style={{ '--p': pct() + '%' }}
        onPointerDown={() => pushUndo()} onInput={e => { const v = Number(e.currentTarget.value); set(s => { s.value = v; }, false); }} />
      <div class="ph-ends"><span>{fmtNum(Number(n.state.min), 4)}</span><span>{fmtNum(Number(n.state.max), 4)}</span></div>
    </div></Match>
    <Match when={kind() === 'toggle'}><label class="ph-row line"><span>{l().name}</span><input type="checkbox" class="ph-switch" role="switch" checked={!!n.state.value} onChange={e => { const v = e.currentTarget.checked; set(s => { s.value = v; }); }} /></label></Match>
    <Match when={kind() === 'valuelist'}><label class="ph-row line"><span>{l().name}</span><select value={n.state.index} aria-label={l().name} onChange={e => { const v = Number(e.currentTarget.value); set(s => { s.index = v; }); }}><For each={n.state.items as { name: string }[]}>{(it, i) => <option value={i()}>{it.name}</option>}</For></select></label></Match>
  </Switch>;
}

const NAMES: [string, number][] = [['Axial force N', 0], ['Shear Vz', 2], ['Moment My', 4], ['Shear Vy', 1], ['Moment Mz', 5], ['Torsion T', 3]];
/** Largest values of one case. Components that are zero everywhere (a plane frame has three) are left out. */
export function CaseNumbers(p: { r: FEResult; ci: number }): JSX.Element {
  const u = () => unitSystem(project.units), c = () => p.r.cases[Math.min(p.ci, p.r.cases.length - 1)];
  const forces = createMemo(() => {
    const cs = c(), m = p.r.model; if (!cs || !m.beams.length) return [];
    const lo = Array(6).fill(Infinity), hi = Array(6).fill(-Infinity);
    m.beams.forEach((_, e) => { const env = post.memberEnvelope(m, [cs], e); for (let k = 0; k < 6; k++) { lo[k] = Math.min(lo[k], env.min[k]); hi[k] = Math.max(hi[k], env.max[k]); } });
    const big = (f: number[]) => Math.max(...f.map(k => Math.max(Math.abs(lo[k]), Math.abs(hi[k])))), F = big([0, 1, 2]), M = big([3, 4, 5]);
    return NAMES.filter(([, k]) => Math.max(Math.abs(lo[k]), Math.abs(hi[k])) > 1e-6 * (k < 3 ? F : Math.max(M, 1e-9))).map(([name, k]) => { const f = k < 3 ? u().force : u().moment, z = (x: number) => (Math.abs(x) < 1e-9 * Math.max(Math.abs(lo[k]), Math.abs(hi[k])) ? 0 : x / f.f); return { name, lo: z(lo[k]), hi: z(hi[k]), unit: f.label }; });
  });
  const disp = createMemo(() => { const cs = c(); return cs ? post.maxDisplacement(cs) : null; });
  const solid = createMemo(() => { const cs = c(), m = p.r.model; if (!cs?.solidN || p.r.kind === 'spectrum') return []; return ([['von Mises stress', 'vonMises'], ['Principal stress', 's1'], ['Smallest principal', 's3']] as [string, SolidQuantity][]).map(([name, q]) => { let x = q === 's3' ? Infinity : -Infinity; for (const y of solidNodalValues(m, cs, q)) x = q === 's3' ? Math.min(x, y) : Math.max(x, y); return { name, v: x / u().stress.f }; }); });
  const reacts = createMemo(() => {
    const cs = c(), m = p.r.model; if (!cs) return { list: [], more: 0 };
    // The faces of a solid are held at hundreds of nodes: only their sum says something.
    if (m.solids?.length && m.supports.length > 24) { const R = cs.equilibrium.reactions, big = Math.hypot(...R); return { list: [{ node: -1, parts: ['Rx', 'Ry', 'Rz'].map((k, i) => ({ k, v: Math.abs(R[i]) > 1e-9 * big ? R[i] / u().force.f : 0, on: true, unit: u().force.label })) }], more: 0 }; }
    const AX = ['Rx', 'Ry', 'Rz', 'Mx', 'My', 'Mz'], all = m.supports.map(s => ({ node: s.node, q: post.nodeReaction(cs, s.node) })), F = Math.max(1e-12, ...all.flatMap(a => a.q.slice(0, 3).map(Math.abs))), M = Math.max(1e-12, ...all.flatMap(a => a.q.slice(3).map(Math.abs)));
    const list = all.map(a => ({ node: a.node, parts: AX.map((k, i) => ({ k, v: a.q[i] / (i < 3 ? u().force.f : u().moment.f), on: Math.abs(a.q[i]) > 1e-6 * (i < 3 ? F : Math.max(M, F * 1e-6)), unit: i < 3 ? u().force.label : u().moment.label })).filter(x => x.on) })).filter(a => a.parts.length);
    return { list: list.slice(0, 12), more: Math.max(0, list.length - 12) };
  });
  return <>
    <div class="ph-card"><h3>Largest values{p.r.cases.length > 1 && c() ? <span> {c().name}</span> : ''}</h3>
      <table class="ph-table"><Show when={forces().length}><thead><tr><th /><td>min</td><td>max</td></tr></thead></Show><tbody>
        <Show when={disp()}>{d => <tr><th>Displacement</th><td colspan="2"><b>{fmtNum(d().value / u().dim.f, 4)}</b> {u().dim.label}</td></tr>}</Show>
        <For each={solid()}>{f => <tr><th>{f.name}</th><td colspan="2"><b>{fmtNum(f.v, 4)}</b> {u().stress.label}</td></tr>}</For>
        <For each={forces()}>{f => <tr><th>{f.name}</th><td><b>{fmtNum(f.lo, 4)}</b></td><td><b>{fmtNum(f.hi, 4)}</b> {f.unit}</td></tr>}</For>
      </tbody></table></div>
    <Show when={reacts().list.length}><div class="ph-card"><h3>Reactions</h3>
      <table class="ph-table"><tbody><For each={reacts().list}>{a => <tr><th>{a.node < 0 ? 'Sum' : `Node ${a.node + 1}`}</th><td class="wide"><For each={a.parts}>{x => <span><i>{x.k}</i> <b>{fmtNum(x.v, 4)}</b> {x.unit}</span>}</For></td></tr>}</For></tbody></table>
      <Show when={reacts().more}><p class="muted">and {reacts().more} more supports</p></Show></div></Show>
  </>;
}

/** A row that leads somewhere or does something, as in the phone's own settings. */
export function Item(p: { icon?: Parameters<typeof UiIcon>[0]['name']; label: string; note?: string; value?: string; onClick: () => void; danger?: boolean; go?: boolean }): JSX.Element {
  return <button class="ph-item" classList={{ danger: p.danger }} onClick={p.onClick}><Show when={p.icon}><UiIcon name={p.icon!} size={22} /></Show><span class="ph-item-t">{p.label}<Show when={p.note}><small>{p.note}</small></Show></span><Show when={p.value}><span class="ph-item-v">{p.value}</span></Show><Show when={p.go}><UiIcon name="next" size={16} /></Show></button>;
}
export const [seen, setSeen] = createSignal<Record<string, boolean>>((() => { try { return JSON.parse(localStorage.getItem('nodal.phone.seen') ?? '{}'); } catch { return {}; } })());
/** Remember that a hint was read, so that it is shown once. */
export const markSeen = (k: string): void => { setSeen(s => ({ ...s, [k]: true })); try { localStorage.setItem('nodal.phone.seen', JSON.stringify(seen())); } catch { /* storage unavailable */ } };
