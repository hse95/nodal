/** The pictures on the buckling components: the buckled member seen from above with its section, and the signature curve of a thin-walled section. */
import { createMemo, For, JSX, Show } from 'solid-js';
import { engine, runTick } from './store';
import type { NodeData } from '../core/types';
import type { BuckledShape } from '../stability/shape';
import './stability.css';

interface Curve { k: 'signature'; x: number[]; y: number[]; minima: { x: number; y: number; kind: string }[]; shown: { x: number; y: number }; unit: string; outline: { nodes: number[][]; strips: number[][]; d: number[] } }
const g3 = (x: number) => (x >= 10000 ? x.toExponential(1) : String(parseFloat(x.toPrecision(3)))), W = 240, H = 120;
const find = <T extends { k: string }>(id: string, k: string): T | null => { for (const t of engine.outputs(id)) for (const it of (t?.allItems() ?? []) as T[]) if (it?.k === k) return it; return null; };
const line = (p: number[][]) => 'M' + p.map(q => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join('L');

export function StabilityChart(props: { n: NodeData; top: number }): JSX.Element {
  const data = createMemo(() => { runTick(); return { curve: find<Curve>(props.n.id, 'signature'), shape: find<BuckledShape>(props.n.id, 'buckled'), factor: engine.outputs(props.n.id)[0]?.first() as number, kind: engine.outputs(props.n.id)[4]?.first() as string }; });
  return <Show when={data().curve} fallback={<Show when={data().shape?.small} fallback={<div class="widget below chart muted" style={{ top: props.top + 'px' }}>No result yet</div>}>{s => <Member s={s()} factor={data().factor} kind={data().kind} top={props.top} />}</Show>}>{c => <Signature c={c()} top={props.top} />}</Show>;
}
function Member(p: { s: NonNullable<BuckledShape['small']>; factor: number; kind: string; top: number }): JSX.Element {
  const c = createMemo(() => {
    const s = p.s, x0 = 10, x1 = 168, y0 = 62, big = Math.max(...s.top.map(Math.abs), ...s.bottom.map(Math.abs), 1e-12), X = (x: number) => x0 + (x1 - x0) * x / s.L, Y = (v: number) => y0 - 26 * v / big;
    const pts = s.outline.flat(), y = pts.map(q => q[0]), z = pts.map(q => q[1]), my = (Math.min(...y) + Math.max(...y)) / 2, mz = (Math.min(...z) + Math.max(...z)) / 2, size = Math.hypot(Math.max(...y) - Math.min(...y), Math.max(...z) - Math.min(...z)), f = 46 / size, k = Math.min(1, 0.45 * size / Math.max(Math.hypot(s.v, s.w), 1e-12)), t = s.phi * k, cs = Math.cos(t), sn = Math.sin(t);
    const ring = (turn: boolean) => s.outline.map(r => line(r.map(q => { const a = q[0] - my, b = q[1] - mz, u = turn ? a * cs - b * sn + s.v * k : a, w = turn ? a * sn + b * cs + s.w * k : b; return [206 + f * u, 62 - f * w]; })) + 'Z').join('');
    return { top: line(s.x.map((x, i) => [X(x), Y(s.top[i])])), bottom: line(s.x.map((x, i) => [X(x), Y(s.bottom[i])])), was: ring(false), now: ring(true), holds: s.supports.map(X), braces: s.braces.map(b => X(b.x)), x0, x1, y0 };
  });
  return <svg class="widget below chart stab-pic" style={{ top: p.top + 'px' }} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${p.kind}, factor ${g3(p.factor)}`}>
    <text x="10" y="13" class="stab-big">λ = {g3(p.factor)}</text><text x={W - 6} y="13" text-anchor="end">{p.kind}</text>
    <path class="stab-rest" d={`M${c().x0},${c().y0}H${c().x1}`} /><path class="stab-bot" d={c().bottom} /><path class="stab-top" d={c().top} />
    <For each={c().holds}>{x => <rect class="stab-hold" x={x - 1.7} y={c().y0 - 8} width="3.4" height="16" rx="1" />}</For><For each={c().braces}>{x => <path class="stab-brace" d={`M${x},${c().y0}l-4,7.5h8z`} />}</For>
    <path class="stab-was" d={c().was} /><path class="stab-now" d={c().now} fill-rule="evenodd" />
    <text x="10" y={H - 6} class="stab-key">seen from above: top edge —, bottom edge - -</text>
  </svg>;
}
function Signature(p: { c: Curve; top: number }): JSX.Element {
  const c = createMemo(() => {
    const q = p.c, l = 30, r = 8, t = 8, b = 20, lx = q.x.map(Math.log10), a0 = lx[0], a1 = lx[lx.length - 1], low = q.minima.length ? Math.max(...q.minima.map(m => m.y)) : 0, top = Math.max(1.9 * low, 1.25 * q.shown.y, low ? 0 : Math.min(...q.y) * 4), X = (x: number) => l + (Math.log10(x) - a0) / (a1 - a0) * (W - l - r), Y = (y: number) => H - b - Math.min(1.02, y / top) * (H - t - b);
    const ticks: number[] = []; for (let e = Math.ceil(a0 - 1e-9); e <= a1 + 1e-9; e++) ticks.push(10 ** e);
    const nodes = q.outline.nodes, y = nodes.map(n => n[0]), z = nodes.map(n => n[1]), my = (Math.min(...y) + Math.max(...y)) / 2, mz = (Math.min(...z) + Math.max(...z)) / 2, size = Math.hypot(Math.max(...y) - Math.min(...y), Math.max(...z) - Math.min(...z)), f = 30 / size, at = (i: number, k: number) => [W - 30 + f * (y[i] - my + k * q.outline.d[4 * i]), 27 - f * (z[i] - mz + k * q.outline.d[4 * i + 2])];
    return { d: line(q.x.map((x, i) => [X(x), Y(q.y[i])])), X, Y, ticks, top, l, b, was: q.outline.strips.map(s => line([at(s[0], 0), at(s[1], 0)])).join(''), now: q.outline.strips.map(s => line([at(s[0], 0.16 * size), at(s[1], 0.16 * size)])).join('') };
  });
  return <svg class="widget below chart stab-pic" style={{ top: p.top + 'px' }} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Signature curve. ${p.c.minima.map(m => `${m.kind} ${g3(m.y)} at ${g3(m.x)} ${p.c.unit}`).join(', ')}`}>
    <line x1={c().l} y1={H - c().b} x2={W - 8} y2={H - c().b} class="axis" /><line x1={c().l} y1="8" x2={c().l} y2={H - c().b} class="axis" />
    <For each={c().ticks}>{x => <><line class="stab-tick" x1={c().X(x)} x2={c().X(x)} y1="8" y2={H - c().b} /><text x={c().X(x)} y={H - 9} text-anchor="middle">{x >= 1e4 ? `10${'⁰¹²³⁴⁵⁶'[Math.round(Math.log10(x))]}` : x}</text></>}</For>
    <text x={W - 8} y={H - 1} text-anchor="end" class="stab-key">half-wavelength, {p.c.unit}</text><text x={c().l - 3} y="15" text-anchor="end">{g3(c().top)}</text><text x={c().l - 3} y={H - c().b} text-anchor="end">0</text>
    <line class="stab-at" x1={c().X(p.c.shown.x)} x2={c().X(p.c.shown.x)} y1={c().Y(p.c.shown.y)} y2={H - c().b} /><path d={c().d} class="curve" />
    <For each={p.c.minima}>{m => <><circle class="stab-min" cx={c().X(m.x)} cy={c().Y(m.y)} r="2.8" /><text x={c().X(m.x)} y={c().Y(m.y) + 11} text-anchor="middle" class="stab-key">{m.kind} {g3(m.y)}</text></>}</For>
    <path class="stab-was" d={c().was} /><path class="stab-strip" d={c().now} />
  </svg>;
}
