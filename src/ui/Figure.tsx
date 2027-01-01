/** A drawing of a connection or a foundation (src/design/figure.ts) as SVG. Colors follow the theme through the classes fig-… of styles.css. */
import { For, JSX, Show, createMemo } from 'solid-js';
import { Figure, Mark, textW } from '../design/figure';
import { engine, runTick } from './store';

const f = (x: number) => x.toFixed(2);
/** The drawing that a connection or foundation component gives, for the Inspector. */
export function figureOfNode(id: string, category?: string): Figure | null { if (category !== 'Connections' && category !== 'Foundations') return null; void runTick(); for (const t of engine.outputs(id)) { const v = t?.first() as any; if (v?.k === 'figure') return v; } return null; }
export function FigureView(props: { figure: Figure; caption?: boolean }): JSX.Element {
  const box = createMemo(() => `0 0 ${f(props.figure.w)} ${f(props.figure.h)}`), y = (v: number) => props.figure.h - v;
  const one = (m: Mark): JSX.Element => {
    if (m.t === 'text') { const size = m.size ?? 9, a = m.align ?? 'left', W = textW(m.s, size); return <><Show when={m.clear}><rect class="fig-f-paper" x={f(m.c[0] - (a === 'center' ? W / 2 : a === 'right' ? W : 0) - 2)} y={f(y(m.c[1]) - size * 0.85)} width={f(W + 4)} height={f(size * 1.15)} /></Show><text class={`fig-t-${m.ink ?? 'ink'}`} x={f(m.c[0])} y={f(y(m.c[1]))} font-size={String(size)} font-weight={m.bold ? '650' : undefined} text-anchor={a === 'left' ? 'start' : a === 'right' ? 'end' : 'middle'}>{m.s}</text></>; }
    const cls = `${m.fill ? `fig-f-${m.fill}` : 'fig-none'}${m.stroke ? ` fig-s-${m.stroke}` : ''}`; if (m.t === 'circle') return <circle class={cls} cx={f(m.c[0])} cy={f(y(m.c[1]))} r={f(m.r)} stroke-width={m.stroke ? m.w ?? 0.8 : undefined} />;
    return <path class={cls} d={'M' + m.p.map(p => `${f(p[0])} ${f(y(p[1]))}`).join('L') + (m.close ? 'Z' : '')} stroke-width={m.stroke ? m.w ?? 0.8 : undefined} stroke-dasharray={m.dash?.join(' ')} />;
  };
  return <figure class="fig-view"><svg viewBox={box()} role="img" aria-label={`${props.figure.title}. ${props.figure.caption}`}><For each={props.figure.marks}>{one}</For></svg><Show when={props.caption !== false}><figcaption>{props.figure.caption}</figcaption></Show></figure>;
}
