/** Laboratory tests against Nodal and OpenSees. Nodal's curves are solved when the page opens; the others are stored. */
import { For, JSX, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { Dialog } from './App';
import { ticks } from './ComparePanel';
import { download } from './store';
import { runJob } from '../fe/client';
import type { FEResult } from '../fe/system';
import { toCSV } from '../io/formats';
import { EXPERIMENTS, compareSpecimen, measuredCurve, openSeesCurve, setupOf } from '../experiments/runner';
import type { ExperimentDef, Specimen } from '../experiments/runner';
import { responseOf } from '../experiments/builders';
import type { Response } from '../experiments/builders';

type Curve = { d: number[]; f: number[] };
interface Case { e: ExperimentDef; s: Specimen; key: string }
const CASES: Case[] = EXPERIMENTS.flatMap(e => e.specimens.map(s => ({ e, s, key: `${e.id} ${s.name}` })));
const pct = (x: number) => `${x < 0 ? '−' : '+'}${Math.abs(100 * x).toFixed(1)}\u00a0%`, num = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(1)).replace('-', '−');
/** What the test measured, as drawn: the record, the peaks of the half cycles, one point, or only the largest load. */
function testOf(s: Specimen): { line?: Curve; dots?: number[][]; level?: number } {
  const c = measuredCurve(s); if (c) return { line: { d: c.map(q => q[0]), f: c.map(q => q[1]) } };
  if (s.peaks) return { dots: s.peaks };
  const f = s.compare.find(q => q.quantity === 'max')?.measured ?? undefined, d = s.compare.find(q => q.quantity === 'dAtMax')?.measured;
  return f != null && d != null ? { dots: [[d, f]] } : { level: f };
}

export function ExperimentsDialog(): JSX.Element {
  const [done, setDone] = createSignal<Record<string, Response>>({}), [bad, setBad] = createSignal(''); let gone = false;
  onMount(async () => {
    for (const { e, s, key } of CASES) {
      if (gone) return;
      try { const x = setupOf(e, s), r = await runJob({ type: 'analysis', model: x.model, options: { kind: 'nl-static', nl: x.nl } }, () => gone) as FEResult; if (!gone) setDone(o => ({ ...o, [key]: responseOf(r, x.sign) })); }
      catch (err) { if (!gone) setBad(`${key}: ${(err as Error).message}`); }
    }
  });
  onCleanup(() => { gone = true; });
  const ready = () => Object.keys(done()).length === CASES.length;
  /** Difference of the largest load, for every specimen. */
  const span = createMemo(() => {
    if (!ready()) return null; const top = CASES.flatMap(c => compareSpecimen(c.e, c.s, done()[c.key]).filter(r => r.quantity === 'max' || r.quantity === 'min')), os = CASES.flatMap(c => { const a = done()[c.key].f, b = openSeesCurve(c.e, c.s).f; return [Math.max(...a) / Math.max(...b), ...(Math.min(...b) < -1e-3 * Math.max(...b) ? [Math.min(...a) / Math.min(...b)] : [])].map(q => Math.abs(q - 1)); }), x = top.map(r => r.difference).sort((a, b) => a - b);
    return { lo: x[0], hi: x[x.length - 1], os: Math.max(...os) };
  });
  const csv = () => download('nodal-experiments.csv', toCSV([['Test', 'Quantity', 'Unit', 'Test value', 'Nodal', 'OpenSees', 'Nodal against test'], ...CASES.flatMap(c => { const a = compareSpecimen(c.e, c.s, done()[c.key]), b = compareSpecimen(c.e, c.s, { ...openSeesCurve(c.e, c.s), notes: [], complete: true }); return a.map((r, i) => [c.key, r.label, r.unit, r.measured, r.computed, b[i].computed, r.difference]); })]), 'text/csv');
  return <Dialog title="Compared with experiments" wide>
    <div class="xp">
      <p class="muted">{CASES.length} laboratory tests from the literature, with the results of Nodal and OpenSees for the same model. Dimensions and strengths are the published ones; nothing was fitted to the measured curves.</p>
      <Show when={span()} fallback={<p class="xp-sum" role="status">Solving {Math.min(CASES.length, Object.keys(done()).length + 1)} of {CASES.length} in your browser…</p>}>{s => <p class="xp-sum"><b>{s().hi < 0 ? `Nodal’s largest load is ${Math.abs(100 * s().hi).toFixed(0)} to ${Math.abs(100 * s().lo).toFixed(0)}\u00a0% below the tests` : `Nodal’s largest load lies between ${Math.abs(100 * s().lo).toFixed(0)}\u00a0% below and ${(100 * s().hi).toFixed(0)}\u00a0% above the tests`}, and within {Math.max(0.01, Math.ceil(1e4 * s().os) / 100).toFixed(2)}{'\u00a0'}% of OpenSees.</b> The two programs solve the same equations, so the gap to the tests comes from the assumptions of the model, not from the solver.</p>}</Show>
      <Show when={bad()}><p class="msg error">{bad()}</p></Show>
      <div class="xp-key"><span><svg width="26" height="10"><path class="xp-t" d="M1 5H25" /></svg>Test</span><span><svg width="26" height="10"><path class="xp-n" d="M1 5H25" /></svg>Nodal</span><span><svg width="26" height="10"><path class="xp-o" d="M1 5H25" /></svg>OpenSees</span><span class="spacer" /><Show when={ready()}><button onClick={csv}>Save the table (CSV)</button></Show></div>
      <For each={EXPERIMENTS}>{e => <section class="bench"><h3>{e.title}<Show when={e.blind}><span class="pill xp-blind">Blind check</span></Show></h3>
        <p>{e.finding}</p>
        <div class="xp-grid"><For each={e.specimens}>{s => <SpecimenCard e={e} s={s} r={done()[`${e.id} ${s.name}`]} />}</For></div>
        <details class="howto"><summary>Source, assumptions and what is not modeled</summary><p class="muted">{e.source} {e.data}</p><b>Assumptions</b><ul class="tips"><For each={e.assumptions}>{x => <li>{x}</li>}</For></ul><b>Not modeled</b><ul class="tips"><For each={e.notModeled}>{x => <li>{x}</li>}</For></ul></details>
      </section>}</For>
    </div>
  </Dialog>;
}

function SpecimenCard(props: { e: ExperimentDef; s: Specimen; r?: Response }): JSX.Element {
  const os = openSeesCurve(props.e, props.s), other = compareSpecimen(props.e, props.s, { ...os, notes: [], complete: true }), mine = createMemo(() => (props.r ? compareSpecimen(props.e, props.s, props.r) : null));
  return <figure class="xp-card"><figcaption>{props.s.name}<Show when={props.s.peaks}><span class="muted"> Dots: largest force of each half cycle in the test.</span></Show><Show when={!props.s.peaks && props.s.compare.some(q => q.quantity === 'dAtMax')}><span class="muted"> Dot: largest load in the test.</span></Show></figcaption>
    <Curves e={props.e} s={props.s} os={os} mine={props.r} />
    <table class="grid"><thead><tr><th>Quantity</th><th>Test</th><th>Nodal</th><th>OpenSees</th><th>Nodal vs. test</th></tr></thead><tbody>
      <For each={other}>{(o, i) => <tr><td>{o.label} [{o.unit}]</td><td>{num(o.measured)}</td><td>{mine() ? num(mine()![i()].computed) : '…'}</td><td>{num(o.computed)}</td><td>{mine() ? pct(mine()![i()].difference) : '…'}</td></tr>}</For></tbody></table>
    <Show when={props.s.note}><p class="muted">{props.s.note}</p></Show>
  </figure>;
}

const T = 10, B = 40, L = 62, R = 12;
function Curves(props: { e: ExperimentDef; s: Specimen; os: Curve; mine?: Curve }): JSX.Element {
  let box!: HTMLDivElement; const [w, setW] = createSignal(440), h = () => Math.round(Math.min(330, Math.max(230, w() * 0.62))), test = testOf(props.s);
  const [at, setAt] = createSignal<{ x: number; y: number } | null>(null);
  onMount(() => { const o = new ResizeObserver(() => { const r = box.getBoundingClientRect(); if (r.width > 40) setW(Math.round(r.width)); }); o.observe(box); onCleanup(() => o.disconnect()); });
  const xs = [...props.os.d, ...(test.line?.d ?? []), ...(test.dots ?? []).map(q => q[0])], ys = [0, ...props.os.f, ...(test.line?.f ?? []), ...(test.dots ?? []).map(q => q[1]), ...(test.level ? [test.level] : [])];
  const pad = (a: number[]): [number, number] => { let lo = Infinity, hi = -Infinity; for (const v of a) { lo = Math.min(lo, v); hi = Math.max(hi, v); } const g = 0.06 * (hi - lo); return [lo < 0 ? lo - g : 0, hi + g]; };
  const [x0, x1] = pad(xs), [y0, y1] = pad(ys), px = (x: number) => L + (w() - L - R) * (x - x0) / (x1 - x0), py = (y: number) => h() - B - (h() - T - B) * (y - y0) / (y1 - y0);
  const path = (c: Curve) => c.d.map((d, i) => `${i ? 'L' : 'M'}${px(d).toFixed(1)} ${py(c.f[i]).toFixed(1)}`).join('');
  return <div class="cmp-svg" ref={box}>
    <svg width={w()} height={h()} role="img" aria-label={`${props.e.axes.f} against ${props.e.axes.d.toLowerCase()} of ${props.s.name}: test, Nodal and OpenSees. The table below has the values.`} onPointerMove={e => { const b = box.getBoundingClientRect(); setAt({ x: e.clientX - b.left, y: e.clientY - b.top }); }} onPointerLeave={() => setAt(null)}>
      <For each={ticks(y0, y1, h() / 56)}>{t => <><line class={t === 0 ? 'a' : 'g'} x1={L} x2={w() - R} y1={py(t)} y2={py(t)} /><text class="t" x={L - 7} y={py(t) + 4} text-anchor="end">{String(t).replace('-', '−')}</text></>}</For>
      <For each={ticks(x0, x1, w() / 80)}>{t => <><Show when={t === 0 && x0 < 0}><line class="a" x1={px(0)} x2={px(0)} y1={T} y2={h() - B} /></Show><text class="t" x={px(t)} y={h() - B + 16} text-anchor="middle">{String(t).replace('-', '−')}</text></>}</For>
      <text class="l" x={(L + w() - R) / 2} y={h() - 6} text-anchor="middle">{props.e.axes.d} [mm]</text>
      <text class="l" transform={`translate(12 ${(T + h() - B) / 2}) rotate(-90)`} text-anchor="middle">{props.e.axes.f} [kN]</text>
      <Show when={test.level !== undefined}><path class="xp-t" d={`M${L} ${py(test.level!)}H${w() - R}`} /><text class="t" x={w() - R - 4} y={py(test.level!) - 6 < T + 6 ? py(test.level!) + 16 : py(test.level!) - 6} text-anchor="end">largest load in the test</text></Show>
      <Show when={test.line}>{l => <path class="xp-t" d={path(l())} />}</Show>
      <Show when={props.mine}>{m => <path class="xp-n" d={path(m())} />}</Show>
      <path class="xp-o" d={path(props.os)} />
      <For each={test.dots}>{q => <circle class="xp-d" cx={px(q[0])} cy={py(q[1])} r={4.5} />}</For>
      <Show when={at() && at()!.x > L && at()!.x < w() - R && at()!.y > T && at()!.y < h() - B}><path class="lim" d={`M${at()!.x} ${T}V${h() - B}M${L} ${at()!.y}H${w() - R}`} /></Show>
    </svg>
    <Show when={at() && at()!.x > L && at()!.x < w() - R && at()!.y > T && at()!.y < h() - B}><span class="xp-read">{num(x0 + (at()!.x - L) / (w() - L - R) * (x1 - x0))} mm, {num(y0 + (h() - B - at()!.y) / (h() - T - B) * (y1 - y0))} kN</span></Show>
  </div>;
}
