/**
 * Model test bench, for comparing OpenRouter models on the tasks users give the AI Assistant.
 * Opened with ?dev=1; hidden from normal use. Each run starts from an empty canvas in this tab (the
 * autosaved work is not read or replaced in this mode) and uses the signed-in OpenRouter key.
 */
import { For, JSX, Show, createResource, createSignal } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { project, mutate, settled, engine, openProject, download, toast } from './store';
import { emptyProject } from '../core/graph';
import { runTurn } from '../ai/agent';
import { executeTool, GraphHost } from '../ai/tools';
import type { Block } from '../ai/client';
import { orKey, startSignIn, staySignedIn, setStaySignedIn } from '../ai/orauth';
import { loadCatalog, openRouterTransport, OrModel, modelLabel } from '../ai/openrouter';
import beamUrl from '../../docs/demo/sketch-beam.png?url';
import frameUrl from '../../docs/demo/sketch-frame.png?url';

export interface BenchPrompt { id: string; text: string; image?: string }
export const BENCH_PROMPTS: BenchPrompt[] = [
  { id: 'beam', text: 'Make a 6 m simply supported steel beam with a 10 kN/m uniform load' },
  { id: 'frame', text: 'Make a 3-bay, 2-story 2D frame' },
  { id: 'cantilever', text: 'Make a cantilever with a point load at the tip' },
  { id: 'truss', text: 'Make a simple Pratt truss spanning 12 m' },
  { id: 'sketch-beam', text: 'Build the model in this hand sketch and run the analysis.', image: beamUrl },
  { id: 'sketch-frame', text: 'Build the model in this hand sketch and run the analysis.', image: frameUrl },
];
export interface Run { model: string; prompt: string; ok: boolean; valid: boolean; components: number; errors: number; ms: number; error?: string; raw: string }

const host: GraphHost = { project: () => unwrap(project), mutate: fn => mutate(fn), settle: settled, engine };
async function imageBlock(url: string): Promise<Block> {
  const blob = await (await fetch(url)).blob(), data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  return { type: 'image', source: { type: 'base64', media_type: blob.type || 'image/png', data: data.slice(data.indexOf(',') + 1) } };
}
export const csvOf = (runs: Run[]): string => {
  const q = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [['model', 'prompt', 'success', 'valid_graph', 'components', 'errors', 'time_ms', 'error'], ...runs.map(r => [r.model, r.prompt, r.ok, r.valid, r.components, r.errors, Math.round(r.ms), r.error ?? ''])].map(row => row.map(q).join(',')).join('\n');
};

export default function DevBench(): JSX.Element {
  const [catalog] = createResource(() => loadCatalog());
  const [picked, setPicked] = createSignal<Set<string>>(new Set()), [runs, setRuns] = createSignal<Run[]>([]), [busy, setBusy] = createSignal(''), [stopFlag, setStopFlag] = createSignal(false);
  const toggle = (id: string) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const signIn = () => startSignIn(undefined, location.origin + location.pathname + '?dev=1');
  const runOne = async (m: OrModel, p: BenchPrompt): Promise<Run> => {
    openProject(emptyProject('Bench: ' + p.id));
    const raw: string[] = [];
    const fetcher: typeof fetch = async (url, init) => { const res = await fetch(url, init); const text = await res.clone().text(); raw.push(text); return res; };
    const user: Block[] = [{ type: 'text', text: p.text }, ...(p.image ? [await imageBlock(p.image)] : [])];
    const t0 = performance.now();
    const r = await runTurn({ key: orKey(), model: m.id, host, history: [], user, transport: openRouterTransport({ model: m, fetcher }), service: 'OpenRouter' });
    const ms = performance.now() - t0;
    const check = (await executeTool(host, 'run_analysis', {})).result as { components?: number; errors?: number };
    const components = check.components ?? 0, errors = check.errors ?? 0;
    return { model: m.id, prompt: p.id, ok: !r.error && r.stopped !== 'limit', valid: components > 0 && errors === 0, components, errors, ms, error: r.error, raw: raw.join('\n\n') };
  };
  const runAll = async () => {
    const models = (catalog()?.models ?? []).filter(m => picked().has(m.id));
    if (!models.length || !orKey()) return;
    setStopFlag(false); setRuns([]);
    for (const m of models) for (const p of BENCH_PROMPTS) {
      if (stopFlag()) break;
      setBusy(`${modelLabel(m)}: ${p.id}…`);
      try { const run = await runOne(m, p); setRuns(rs => [...rs, run]); }
      catch (e) { setRuns(rs => [...rs, { model: m.id, prompt: p.id, ok: false, valid: false, components: 0, errors: 0, ms: 0, error: (e as Error).message, raw: '' }]); }
    }
    setBusy(''); toast('Test bench finished.');
  };
  const summary = () => {
    const by = new Map<string, Run[]>(); for (const r of runs()) by.set(r.model, [...(by.get(r.model) ?? []), r]);
    return [...by].map(([model, rs]) => ({ model, n: rs.length, ok: rs.filter(r => r.ok).length, valid: rs.filter(r => r.valid).length, ms: rs.reduce((s, r) => s + r.ms, 0) / rs.length }));
  };
  return <div class="backdrop"><div class="dialog wide bench" role="dialog" aria-label="Model test bench">
    <div class="dialog-head"><h2>Model test bench</h2><a href={location.pathname}>Leave the bench</a></div><div class="dialog-body">
    <p class="muted">For comparing models on the six standard tasks (four typed prompts, two hand sketches). Each run starts from an empty canvas in this tab; your autosaved work is not touched. Runs use your own signed-in OpenRouter key: <b>paid models use credit</b>, and free models count toward the 50 free requests per day (one task can take several requests).</p>
    <Show when={orKey()} fallback={<div class="row"><button class="primary" onClick={() => void signIn()}>Sign in with OpenRouter</button><label class="check"><input type="checkbox" checked={staySignedIn()} onChange={e => setStaySignedIn(e.currentTarget.checked)} /> Stay signed in on this device</label></div>}>
      <div class="bench-models">
        <For each={catalog()?.models ?? []}>{m => <label class="check"><input type="checkbox" checked={picked().has(m.id)} onChange={() => toggle(m.id)} /> {modelLabel(m)}{m.tools ? '' : ' (JSON mode)'}</label>}</For>
      </div>
      <div class="row">
        <button class="primary" disabled={!!busy() || !picked().size} onClick={() => void runAll()}>Run all prompts on {picked().size} model{picked().size === 1 ? '' : 's'}</button>
        <Show when={busy()}><button onClick={() => setStopFlag(true)}>Stop after this run</button><span class="muted">{busy()}</span></Show>
        <span class="grow" />
        <button disabled={!runs().length} onClick={() => download('nodal-model-bench.csv', csvOf(runs()), 'text/csv')}>Export results as CSV</button>
      </div>
    </Show>
    <Show when={runs().length}>
      <h3>Summary</h3>
      <table class="grid bench-table"><thead><tr><th>Model</th><th>Runs</th><th>Succeeded</th><th>Valid graph</th><th>Mean time [s]</th></tr></thead>
        <tbody><For each={summary()}>{s => <tr><td>{s.model}</td><td>{s.n}</td><td>{s.ok}</td><td>{s.valid}</td><td>{(s.ms / 1000).toFixed(1)}</td></tr>}</For></tbody></table>
      <h3>Runs</h3>
      <table class="grid bench-table"><thead><tr><th>Model</th><th>Prompt</th><th>Success</th><th>Valid graph</th><th>Components</th><th>Time [s]</th><th>Raw response</th></tr></thead>
        <tbody><For each={runs()}>{r => <tr classList={{ bad: !r.ok || !r.valid }}><td>{r.model}</td><td>{r.prompt}</td><td>{r.ok ? 'yes' : 'no'}</td><td>{r.valid ? 'yes' : r.errors ? `no (${r.errors} errors)` : 'no'}</td><td>{r.components}</td><td>{(r.ms / 1000).toFixed(1)}</td>
          <td><details><summary>{r.error ? r.error.slice(0, 80) : 'show'}</summary><pre>{r.raw || '(none)'}</pre></details></td></tr>}</For></tbody></table>
    </Show>
  </div></div></div>;
}
