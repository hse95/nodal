/**
 * Runs a Compare Designs component in the app: the designs are solved on copies of the graph, on all cores in use, and
 * the panel shows them as they arrive. The finished comparison is stored in the component, so it is saved with the
 * project. A design that is clicked becomes the open model, in one undo step.
 */
import { batch, createSignal } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { project, mutate, pushUndo, toast, ui, setUi, nodeById } from './store';
import { compareState, designsOf, modelKey, runDesigns, setValue, unwired, viewsOf, Row } from '../core/compare';
import { coreCount } from './workers';
import { phone, setTab } from './phoneMode';

/** The component whose panel is open. */
export const [compareOpen, setCompareOpen] = createSignal<string | null>(null);
export const [comparing, setComparing] = createSignal<string | null>(null);
export const [progress, setProgress] = createSignal({ done: 0, total: 0 });
/** The designs solved so far, while a comparison runs. */
export const [live, setLive] = createSignal<Row[]>([]);
/** The design that was put in the model last. */
export const [applied, setApplied] = createSignal<{ id: string; s: number; x: number[] } | null>(null);
let stop = false, current: Promise<void> | null = null;
export const stopCompare = (): void => { stop = true; };

export function openCompare(id: string): void { if (!phone() && (ui.layout === 'view' || ui.layout === 'canvas')) setUi('layout', 'split'); setCompareOpen(id); }

/** Why the comparison cannot run, or null. */
export function problem(id: string): string | null {
  const p = unwrap(project), n = p.graph.nodes.find(q => q.id === id); if (!n) return 'The component is not on the canvas.';
  try { designsOf(p, compareState(n)); } catch (e) { return (e as Error).message; }
  const open = unwired(p, id);
  return open.length ? `Choose where to read ${open.slice(0, 2).join(' and ')}${open.length > 2 ? ` and ${open.length - 2} more` : ''}.` : null;
}

export function runCompare(id: string): Promise<void> {
  if (current) return current;
  const why = problem(id); if (why) { toast(why, 6000); return Promise.resolve(); }
  current = go(id).finally(() => { current = null; });
  return current;
}
async function go(id: string): Promise<void> {
  const copy = JSON.parse(JSON.stringify(unwrap(project))), { designs } = designsOf(copy, compareState(copy.graph.nodes.find((n: { id: string }) => n.id === id)));
  const key = modelKey(copy, id), got: (Row[] | undefined)[] = []; let fresh: Row[] = [], last = 0;
  const flush = (done: number) => { const add = fresh; fresh = []; last = performance.now(); batch(() => { setLive(l => [...l, ...add]); setProgress({ done, total: designs.length }); }); };
  stop = false;
  batch(() => { setLive([]); setProgress({ done: 0, total: designs.length }); setComparing(id); setApplied(null); });
  let n = 0;
  try {
    // The project may be replaced while this runs; the results then belong to nothing.
    await runDesigns(copy, id, designs, coreCount(), () => stop || !nodeById(id), (i, rows) => { got[i] = rows; fresh.push(...rows); n++; if (performance.now() - last > 150 || n === designs.length) flush(n); });
    flush(n);
    const rows = got.flatMap(r => r ?? []);
    if (rows.length) mutate(p => { const c = p.graph.nodes.find(q => q.id === id); if (c) { c.state.rows = rows; c.state.key = key; } }, { undo: false });
    if (stop) toast(`Stopped after ${n} of ${designs.length} combinations.`);
  } catch (e) { toast('The comparison stopped: ' + (e as Error).message, 7000); }
  batch(() => { setComparing(null); setLive([]); });
}

/** Makes the open model this design: sets the inputs and shows the results of its system only. */
export function useDesign(id: string, r: Row): void {
  const node = nodeById(id); if (!node) return;
  const ids = compareState(node).vary.map(v => v.id), views = viewsOf(unwrap(project), id);
  pushUndo();
  mutate(p => {
    ids.forEach((v, k) => { const n = p.graph.nodes.find(q => q.id === v); if (n) setValue(n, r.x[k]); });
    for (const n of p.graph.nodes) { const s = views.get(n.id); if (s !== undefined) n.preview = s === r.s; }
  }, { undo: false });
  setApplied({ id, s: r.s, x: r.x });
  if (phone()) { setCompareOpen(null); setTab('model'); toast('The model is now this design.', 6000, { label: 'Back to the plot', run: () => setCompareOpen(id) }); }
}

/** For the assistant: opens the panel, runs the comparison and waits for at most `ms`. */
export async function compareFor(id: string, ms: number): Promise<{ done: number; total: number; running: boolean }> {
  if (!phone()) openCompare(id);
  const run = runCompare(id);
  await Promise.race([run, new Promise(r => setTimeout(r, ms))]);
  return { ...progress(), running: comparing() === id };
}
