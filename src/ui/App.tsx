/**
 * Application shell: top bar, resizable canvas / viewport layout, dialogs
 * (examples, verification, help, about), the first-run tour and file commands.
 */
import { relay } from '../ai/relay';
import { AI_TOOLTIP } from './AiIcon';
import { forgetOpenRouter } from '../ai/key';
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, JSX, lazy, Suspense } from 'solid-js';
import { phone } from './phoneMode';
import { project, mutate, ui, setUi, setSide, openProject, saveProjectFile, pickFile, migrate, toast, download, engine, runTick, dirty, solvingNode, selection, setSelection, undo, redo, unwrap, registry, portsOf, loadAutosave, scheduleAutosave, restoreAutosavedLayout, clearAutosave, saveState, toastAction, startFreshChat, newProject, preferredUnits, rememberUnits, setProject, addNode, TEXT_SCALES, setTextScale, stepTextScale, COMP_LABELS, setCompLabels, spreadOut, setKernel, setCores } from './store';
import { KERNEL_NAMES, Kernel } from '../fe/factor';
import type { ProjectFile } from '../core/types';
import { Canvas, layouts, CATEGORY_COLORS } from './Canvas';
import { SidePanel } from './SidePanel';
import { ComparePanel } from './ComparePanel';
import { openCompare } from './compare';
import { ReportDialog, ShareDialog, GrasshopperDialog } from './Dialogs';
import { sharedCode, decodeProject } from './share';
import { Ribbon } from './Ribbon';
import { startImport, takeFile } from './importModel';
import { Tour, startTour } from './Tour';
import { StartScreen } from './Start';
import { InputRow, isInput } from './phone/values';
import { version } from '../../package.json';
import { UiIcon } from './UiIcon';
import { portLabel } from './portLabels';
import { TipLayer } from './Tip';
import { benchmarkAsComponents } from '../verify/explode';

import { Tex, texToPlain } from './Tex';
import { Viewport, viewportApi } from './Viewport';
import { Inspector } from './Inspector';
import { EXAMPLES } from '../examples';
import { BENCHMARKS } from '../verify/load';
import { runBenchmark, BenchmarkResult, fmtSci } from '../verify/runner';
import { collect, exportSTL, exportOBJ, exportDXF, exportGLTF, export3dm, toCSV, GeometrySet } from '../io/formats';
import { cancelSolver, autoCores } from './workers';
import { TYPE_COLORS } from '../core/types';
import { formatValue } from '../core/graph';

export const VERSION: string = version;

/** Geometry currently shown in the 3D view, for the export commands. */
function visibleGeometry(): GeometrySet {
  const items: any[] = [], proj = unwrap(project);
  for (const n of project.graph.nodes) {
    const def = registry.get(n.type);
    if (!def || n.enabled === false || n.preview === false || (def.noPreview && n.preview !== true)) continue;
    portsOf(n, proj).outputs.forEach((p, i) => { if (['point', 'curve', 'surface', 'mesh', 'brep', 'geometry'].includes(p.type)) items.push(...(engine.outputs(n.id)[i]?.allItems() ?? [])); });
  }
  return collect(items);
}
/** The node canvas as an SVG drawing. */
function canvasSVG(): string {
  const L = layouts(), ns = project.graph.nodes;
  if (!ns.length) return '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>';
  const x0 = Math.min(...ns.map(n => n.x)) - 30, y0 = Math.min(...ns.map(n => n.y)) - 30, x1 = Math.max(...ns.map(n => n.x + L.get(n.id)!.w)) + 30, y1 = Math.max(...ns.map(n => n.y + L.get(n.id)!.h)) + 30;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const parts: string[] = [];
  for (const w of project.graph.wires) {
    const a = ns.find(n => n.id === w.from), b = ns.find(n => n.id === w.to); if (!a || !b) continue;
    const la = L.get(a.id)!, xa = a.x + la.w, ya = a.y + 34 + 20 * w.out, xb = b.x, yb = b.y + 34 + 20 * w.inp, dx = Math.max(36, Math.abs(xb - xa) * 0.45);
    parts.push(`<path d="M${xa},${ya} C${xa + dx},${ya} ${xb - dx},${yb} ${xb},${yb}" fill="none" stroke="${TYPE_COLORS[la.outs[w.out]?.type ?? 'any']}" stroke-width="1.8"/>`);
  }
  for (const n of ns) {
    const l = L.get(n.id)!, col = CATEGORY_COLORS[l.def?.category ?? ''] ?? '#888';
    parts.push(`<rect x="${n.x}" y="${n.y}" width="${l.w}" height="${l.h}" rx="6" fill="#fff" stroke="#c9ced6"/><rect x="${n.x}" y="${n.y}" width="4" height="${l.h}" rx="2" fill="${col}"/><text x="${n.x + 12}" y="${n.y + 16}" font-family="sans-serif" font-size="11" font-weight="600" fill="#1d232b">${esc(n.label ?? l.def?.name ?? n.type)}</text>`);
    l.ins.forEach((p, i) => parts.push(`<circle cx="${n.x}" cy="${n.y + 34 + 20 * i}" r="4" fill="${TYPE_COLORS[p.type]}"/><text x="${n.x + 9}" y="${n.y + 38 + 20 * i}" font-family="sans-serif" font-size="10" fill="#555">${esc(l.bare ? '' : l.full ? portLabel(n.type, p) : p.nick)}</text>`));
    l.outs.forEach((p, i) => parts.push(`<circle cx="${n.x + l.w}" cy="${n.y + 34 + 20 * i}" r="4" fill="${TYPE_COLORS[p.type]}"/><text x="${n.x + l.w - 9}" y="${n.y + 38 + 20 * i}" text-anchor="end" font-family="sans-serif" font-size="10" fill="#555">${esc(l.bare ? '' : l.full ? portLabel(n.type, p) : p.nick)}</text>`));
    if (l.def?.widget === 'slider') parts.push(`<text x="${n.x + l.w / 2}" y="${n.y + 38}" text-anchor="middle" font-family="monospace" font-size="11" fill="#1d232b">${esc(formatValue(n.state.value))}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${x1 - x0}" height="${y1 - y0}" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}"><rect x="${x0}" y="${y0}" width="100%" height="100%" fill="#f6f5f1"/>${parts.join('')}</svg>`;
}
function svgToPng(svg: string, name: string): void {
  const img = new Image(), url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  img.onload = () => { const c = document.createElement('canvas'); c.width = img.width * 2; c.height = img.height * 2; const ctx = c.getContext('2d')!; ctx.scale(2, 2); ctx.drawImage(img, 0, 0); URL.revokeObjectURL(url); c.toBlob(b => { if (b) download(name, b, 'image/png'); }); };
  img.src = url;
}

async function openFile(): Promise<void> {
  const f = await pickFile('.nodal,.json');
  if (!f) return;
  try { openProject(migrate(JSON.parse(await f.text()))); toast(`Opened ${f.name}`); } catch (e) { toast((e as Error).message, 7000); }
}
async function exportAs(kind: string): Promise<void> {
  try {
    if (kind === 'opensees') {
      const { openSeesScript, modelToExport } = await import('../io/opensees'), { model, name } = modelToExport(unwrap(project), id => engine.outputs(id), selection());
      download('nodal-opensees.py', openSeesScript(model, { name }), 'text/x-python'); toast('OpenSees script saved. Its header says how to run it and what it writes.', 6000); return;
    }
    const set = visibleGeometry();
    if (['stl', 'obj', 'dxf', 'gltf', '3dm'].includes(kind) && !set.meshes.length && !set.curves.length && !set.points.length) { toast('There is no previewed geometry to export. Turn on Preview for the components you want.'); return; }
    if (kind === 'stl') { if (!set.meshes.length) { toast('STL needs meshes or surfaces; only curves and points are visible.'); return; } download('nodal.stl', exportSTL(set.meshes)); }
    else if (kind === 'obj') download('nodal.obj', exportOBJ(set), 'text/plain');
    else if (kind === 'dxf') download('nodal.dxf', exportDXF(set, project.units), 'application/dxf');
    else if (kind === 'gltf') download('nodal.gltf', exportGLTF(set), 'model/gltf+json');
    else if (kind === '3dm') download('nodal.3dm', (await export3dm(set)) as unknown as BlobPart);
    else if (kind === 'csv') {
      // Data of the selected component (all outputs), or the points in view.
      const sel = selection()[0], rows: (string | number)[][] = [];
      if (sel) engine.outputs(sel).forEach((t, o) => t.branches.forEach(b => b.items.forEach((it: any, i) => rows.push([o, `{${b.path.join(';')}}`, i, ...(it && typeof it === 'object' && 'x' in it ? [it.x, it.y, it.z] : [formatValue(it)])]))));
      else set.points.forEach(p => rows.push([p.x, p.y, p.z]));
      if (!rows.length) { toast('Select a component to export its data as CSV.'); return; }
      download('nodal-data.csv', toCSV(sel ? [['output', 'branch', 'index', 'value / x', 'y', 'z'], ...rows] : rows), 'text/csv');
    }
    else if (kind === 'png-view') { const url = viewportApi.png?.(); if (url) { const a = document.createElement('a'); a.href = url; a.download = 'nodal-view.png'; a.click(); } }
    else if (kind === 'svg-view') { const s = viewportApi.svg?.(); if (s) download('nodal-view.svg', s, 'image/svg+xml'); }
    else if (kind === 'svg-canvas') download('nodal-canvas.svg', canvasSVG(), 'image/svg+xml');
    else if (kind === 'png-canvas') svgToPng(canvasSVG(), 'nodal-canvas.png');
    else if (kind === 'step') toast('STEP and IGES export needs a B-rep kernel, which is not part of this version. Use 3DM, OBJ, STL, glTF or DXF.', 8000);
  } catch (e) { toast('Export failed: ' + (e as Error).message, 8000); }
}
export function openExample(id: string): void {
  const ex = EXAMPLES.find(e => e.id === id);
  if (!ex) return;
  const built = ex.build();
  openProject(built.project);
  setUi('dialog', null);
  setSelection([]);
  // An example about comparing designs starts with its panel.
  const compare = built.project.graph.nodes.find(n => n.type === 'opt.compare');
  if (compare) openCompare(compare.id);
}

/** Open the model of a worked problem (src/learn/problems.ts). */
async function openProblem(id: string): Promise<boolean> {
  const p = (await import('../learn/problems')).PROBLEMS.find(q => q.id === id); if (!p) return false;
  openProject(p.build()); setSelection([]); if (id === 'reinforced-concrete-t-beam') setUi('layout', 'canvas'); return true;
}

/** Open a verification benchmark: as its single component, or rebuilt from ordinary components. */
export function openBenchmark(id: string, asComponents: boolean): void {
  if (!asComponents) { openExample('bench-' + id.toLowerCase()); return; }
  const def = BENCHMARKS.find(b => b.id === id);
  if (!def) return;
  try { openProject(benchmarkAsComponents(def)); setUi('dialog', null); setSelection([]); } catch (e) { toast((e as Error).message); }
}

const embedded = (): boolean => new URLSearchParams(location.search).has('embed');
/** The sliders of an embedded model under the view, in the order in which they stand on the canvas: at most six. */
function EmbedInputs(): JSX.Element {
  const rows = createMemo(() => project.graph.nodes.filter(isInput).slice().sort((a, b) => (Math.abs(a.x - b.x) < 40 ? a.y - b.y : a.x - b.x)).slice(0, 6));
  return <Show when={rows().length}><div class="embed-inputs"><For each={rows()}>{n => <InputRow n={n} />}</For></div></Show>;
}
/** A GitHub issue with what is known here. The model is never included: the visitor can attach the saved file. */
export const problemLink = (): string => 'https://github.com/hse95/nodal/issues/new?' + new URLSearchParams({ title: '', body: `What did you do, and what happened?\n\n\nWhat did you expect?\n\n\n---\nNodal ${VERSION}, units ${project.units}, ${navigator.userAgent}\nIf you can, attach the project file (File → Save).` }).toString();

/** What a visitor sees when there is no saved work: the start screen, on a phone the quick-start building. */
function startState(): void { if (phone()) { openExample('quick-frame'); return; } openProject(newProject()); setUi('dialog', 'start'); }

const PhoneApp = lazy(() => import('./phone/PhoneApp'));
const BridgeApp = lazy(() => import('../bridge/BridgeApp').then(m => ({ default: m.BridgeApp })));
const ImportDialog = lazy(() => import('./ImportDialog').then(m => ({ default: m.ImportDialog })));
const ExperimentsDialog = lazy(() => import('./ExperimentsDialog').then(m => ({ default: m.ExperimentsDialog })));

/** Choices of the Solver menu: automatic, then 1, 2, 4, ... and all cores of this computer. */
const coreChoices = [0, 1, ...[2, 4, 6, 8, 12, 16].filter(n => n < (navigator.hardwareConcurrency || 1)), ...((navigator.hardwareConcurrency || 1) > 1 ? [navigator.hardwareConcurrency] : [])];
export function App(): JSX.Element {
  const [menu, setMenu] = createSignal<string | null>(null);
  let main!: HTMLDivElement;
  const onKey = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), t = e.target as HTMLElement | null;
    // Undo and redo work wherever the focus is, except while typing in a text box (which has its own undo).
    const typing = !!t && (t.matches?.('input:not([type="range"]):not([type="checkbox"]), textarea, select') || t.isContentEditable);
    if (mod && k === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if (mod && k === 'y' && !typing) { e.preventDefault(); redo(); }
    else if (mod && k === 'k') { e.preventDefault(); window.dispatchEvent(new CustomEvent('nodal:palette')); }
    else if (mod && k === 's') { e.preventDefault(); saveProjectFile(); }
    else if (mod && k === 'o') { e.preventDefault(); void openFile(); }
    else if (e.key === 'Escape') { setMenu(null); if (ui.dialog) { if (ui.dialog === 'start') try { localStorage.setItem('nodal.tourDone', '1'); } catch { /* storage unavailable */ } setUi('dialog', null); } }
  };
  onMount(async () => {
    document.documentElement.dataset.theme = ui.theme;
    document.documentElement.style.setProperty('--ts', String(ui.textScale));
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('.menubar')) setMenu(null); });
    window.addEventListener('beforeunload', (e) => { if (dirty() && project.graph.nodes.length && !localStorage.getItem('nodal.noUnloadPrompt')) e.preventDefault(); });
    const query = new URLSearchParams(location.search), example = query.get('example'), blank = query.has('new');
    const saved = example || blank || query.has('problem') || sharedCode() ? null : await loadAutosave();
    const shared = sharedCode(), embedded = query.has('embed');
    // A narrow window starts with room for the model: no side panel or ribbon, and the 3D view above the canvas.
    if (!embedded && !phone() && window.innerWidth < 820) setUi({ side: 'hidden', ribbon: false, layout: 'stack', swap: true, split: 0.55 });
    if (embedded) { document.documentElement.classList.add('embed'); const lay = query.get('layout'); setUi({ ribbon: false, side: 'hidden', layout: lay === 'split' || lay === 'canvas' ? lay : 'view' }); }
    if (shared) {
      // A model carried in the link. It is data from someone else: it goes through the same checks as an opened file.
      try { openProject(migrate(await decodeProject(shared))); if (!embedded) history.replaceState(null, '', location.pathname + location.search); return; }
      catch { toast('The model in this link could not be read. The link may have been cut short.', 8000); }
    }
    if (blank) { startFreshChat(); setProject('units', preferredUnits()); }     /* ?new=1 starts with an empty canvas and a new conversation */
    else if (example && EXAMPLES.some(e => e.id === example)) openExample(example);
    else if (saved && saved.graph.nodes.length) {
      openProject(saved, false, true); void restoreAutosavedLayout();
      toast('Restored your last session', 9000, { label: 'Undo', run: () => { toast(''); startState(); } });
    }
    else if (query.get('problem') && await openProblem(query.get('problem')!)) { /* a worked problem of public/learn */ }
    else if (query.has('bridge') || query.has('experiments') || query.has('bench')) openProject(newProject());
    else startState();
    if (query.has('bridge')) setUi('dialog', 'bridge');
    if (query.has('experiments')) setUi('dialog', 'experiments');     /* a link that opens the comparison with laboratory tests */
    forgetOpenRouter();
  });
  onCleanup(() => window.removeEventListener('keydown', onKey));
  // A file dropped anywhere on the page is imported. The assistant and the import window take their own drops first.
  const [fileOver, setFileOver] = createSignal(false), files = (e: DragEvent) => !e.defaultPrevented && !embedded() && !!e.dataTransfer?.types.includes('Files');
  const dragOver = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setFileOver(true); } else setFileOver(false); }, dragOut = (e: DragEvent) => { if (!e.relatedTarget) setFileOver(false); }, dropped = (e: DragEvent) => { const ours = files(e); setFileOver(false); if (!ours) return; e.preventDefault(); const f = e.dataTransfer!.files[0]; if (f) void takeFile(f); };
  onMount(() => { window.addEventListener('dragover', dragOver); window.addEventListener('dragleave', dragOut); window.addEventListener('drop', dropped); });
  onCleanup(() => { window.removeEventListener('dragover', dragOver); window.removeEventListener('dragleave', dragOut); window.removeEventListener('drop', dropped); });
  // The canvas view and the window layout are part of the autosaved work (saved a second after they settle).
  createEffect(on(() => [ui.layout, ui.split, ui.swap, ui.panX, ui.panY, ui.zoom], () => scheduleAutosave(), { defer: true }));
  const setTheme = (t: 'light' | 'dark') => { setUi('theme', t); document.documentElement.dataset.theme = t; try { localStorage.setItem('nodal.theme', t); } catch { /* ignore */ } };
  const startSplit = (e: PointerEvent) => {
    e.preventDefault();
    const r = main.getBoundingClientRect(), stack = ui.layout === 'stack';
    const mv = (ev: PointerEvent) => setUi('split', Math.min(0.85, Math.max(0.15, stack ? (ev.clientY - r.top) / r.height : (ev.clientX - r.left) / r.width)));
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  const Menu = (p: { name: string; label: string; children: JSX.Element }) => <div class="menu-root">
    <button class="menu-btn" classList={{ on: menu() === p.name }} aria-haspopup="true" aria-expanded={menu() === p.name} onClick={() => setMenu(menu() === p.name ? null : p.name)} onPointerEnter={() => { if (menu()) setMenu(p.name); }}>{p.label}</button>
    <Show when={menu() === p.name}><div class="menu-drop" role="menu" onClick={() => setMenu(null)}>{p.children}</div></Show></div>;
  const Item = (p: { label: string; key?: string; onClick: () => void; disabled?: boolean; title?: string }) => <button role="menuitem" disabled={p.disabled} title={p.title} onClick={p.onClick}>{p.label}<Show when={p.key}><kbd>{p.key}</kbd></Show></button>;
  /** One of several choices: the current one has a check mark. */
  const Choice = (p: { label: string; on: boolean; onClick: () => void }) => <button role="menuitemradio" class="choice" aria-checked={p.on} onClick={p.onClick}><Show when={p.on} fallback={<i />}><UiIcon name="check" size={14} /></Show>{p.label}</button>;
  const stats = createMemo(() => { runTick(); let err = 0, warn = 0; for (const n of project.graph.nodes) { const s = engine.status(n.id).state; if (s === 'error') err++; else if (s === 'warning') warn++; } return { err, warn }; });
  const first = () => (ui.swap ? 'view' : 'canvas');
  const paneStyle = (which: 'canvas' | 'view') => { if (ui.layout === 'canvas') return { display: which === 'canvas' ? '' : 'none', flex: '1' }; if (ui.layout === 'view') return { display: which === 'view' ? '' : 'none', flex: '1' }; const isFirst = first() === which; return { flex: `${isFirst ? ui.split : 1 - ui.split} 1 0`, order: isFirst ? 0 : 2 }; };
  const Dialogs = () => <>
      <Show when={ui.dialog === 'start'}><StartScreen example={openExample} openFile={() => void openFile()} importModel={() => startImport()} /></Show>
      <Show when={ui.dialog === 'import'}><Suspense><ImportDialog /></Suspense></Show>
      <Show when={ui.dialog === 'report'}><ReportDialog /></Show>
      <Show when={ui.dialog === 'share'}><ShareDialog /></Show>
      <Show when={ui.dialog === 'grasshopper'}><GrasshopperDialog /></Show>
      <Show when={ui.dialog === 'examples'}><ExamplesDialog /></Show>
      <Show when={ui.dialog === 'verification'}><VerificationDialog /></Show>
      <Show when={ui.dialog === 'bridge'}><Suspense><BridgeApp /></Suspense></Show>
      <Show when={ui.dialog === 'experiments'}><Suspense><ExperimentsDialog /></Suspense></Show>
      <Show when={ui.dialog === 'about'}><Dialog title="About Nodal"><div class="about">
        <p><b>Nodal {VERSION}</b>: parametric modeling and structural finite element analysis in the browser. Free and open source (MIT license). Everything runs on your computer.</p>
        <p>Visits are counted with GoatCounter, with no cookies and no personal data. It records the page, browser, screen size, country and referring site. Your models never leave your computer. (Files you import are read in your browser. The optional AI Assistant sends your messages, images, PDFs and the current model to Anthropic, with your own key, only when you use Claude; of an attached model file it sends the facts that Nodal reads in it, and the text of a CSV or text file.{relay() ? ' If you connect Claude itself, what it asks and what Nodal answers, the model and its results, pass through a relay at Cloudflare that stores no models.' : ''}) <a href="https://www.goatcounter.com/help/privacy" target="_blank" rel="noopener noreferrer">GoatCounter's privacy policy</a></p>
        <p>Built by Dr. Sam Smith (<a href="https://drsamsmith.com" target="_blank" rel="noopener">drsamsmith.com</a>)</p>
        <p class="warnbox">This software is provided as is, without warranty. It is a tool for exploration and teaching. Check every result independently before using it for any real design. The utilization values are simplified stress checks and are not design-code verifications.</p>
        <p>Source code, user guide, theory manual and verification report: <a href="https://github.com/hse95/nodal" target="_blank" rel="noopener">github.com/hse95/nodal</a></p>
        <p class="muted">Uses Solid, Three.js, KaTeX, Manifold and rhino3dm. See THIRD_PARTY_LICENSES.md in the repository.</p></div></Dialog></Show>
      <Show when={ui.dialog === 'shortcuts'}><Dialog title="Keyboard shortcuts"><table class="kv shortcuts"><tbody>
        <For each={[['Double-click canvas', 'Add a component by name'], ['Ctrl/Cmd + K', 'Command palette'], ['Drag from a port', 'Connect (Shift adds a second wire)'], ['Drop a wire on empty canvas', 'Choose a component to connect it to'], ['Drop a wire on a component', 'Connect to its first fitting port'], ['Right-click a wire', 'Delete it, or show its data in a panel'], ['Double-click a title', 'Rename a component'], ['Drag from the ribbon', 'Place a component or a template'], ['Mouse wheel', 'Zoom the canvas'], ['Right- or middle-drag, or Space + drag', 'Pan the canvas'], ['Drag on empty canvas', 'Box select'], ['Delete', 'Delete selection or selected wire'], ['Ctrl/Cmd + Z / Y', 'Undo / redo'], ['Ctrl/Cmd + C / X / V', 'Copy / cut / paste (also between projects)'], ['Ctrl/Cmd + D', 'Duplicate'], ['Ctrl/Cmd + A', 'Select all'], ['Ctrl/Cmd + G', 'Group selection'], ['Arrow keys', 'Nudge selection (Shift: larger steps)'], ['Alt while dragging', 'Move without snapping'], ['F', 'Zoom canvas to fit'], ['P', 'Toggle preview of the selection'], ['Ctrl/Cmd + S / O', 'Save / open project'], ['Drop a file on the page', 'Import a model'], ['Right-click', 'Context menu'], ['Esc', 'Close menus and dialogs']]}>{([k, d]) => <tr><th><kbd>{k}</kbd></th><td>{d}</td></tr>}</For></tbody></table></Dialog></Show>
  </>;
  return (<Show when={!phone()} fallback={<Suspense><PhoneApp dialogs={<Dialogs />} a={{ openFile: () => void openFile(), importGeometry: () => startImport(), exportAs: k => void exportAs(k), setTheme, version: VERSION }} /></Suspense>}>
    <div class="app" classList={{ stack: ui.layout === 'stack' }}>
      <header class="topbar">
        <button class="brand" title={`Nodal ${VERSION}: start screen`} aria-label="Start screen" onClick={() => setUi('dialog', 'start')}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 18 L12 5 L20 18 Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" /><circle cx="4" cy="18" r="2.4" fill="var(--accent)" /><circle cx="12" cy="5" r="2.4" fill="var(--accent)" /><circle cx="20" cy="18" r="2.4" fill="var(--accent)" /></svg><b>Nodal</b></button>
        <nav class="menubar" aria-label="Main menu">
          <Menu name="file" label="File">
            <Item label="Start screen…" title="A beam, frame, truss or section from a few numbers" onClick={() => setUi('dialog', 'start')} /><Item label="New project" onClick={() => { const had = project.graph.nodes.length > 0; openProject(newProject(), had); if (had) toast('New project.', 8000, { label: 'Undo', run: () => { toast(''); undo(); } }); }} />
            <Item label="Open…" key="Ctrl O" onClick={() => void openFile()} /><Item label="Save" key="Ctrl S" onClick={saveProjectFile} /><Item label="Calculation report (PDF)…" title="The model, loads, results and code checks as a document" onClick={() => setUi('dialog', 'report')} /><Item label="Share or embed…" onClick={() => setUi('dialog', 'share')} /><Item label="Clear autosave" title="Delete the copy of your work and of the assistant conversation kept in this browser" onClick={() => void clearAutosave().then(() => toast('Autosave cleared. The open work stays; it is saved again after your next change.', 6000))} /><hr />
            <Item label="Import a model…" onClick={() => startImport()} title="IFC, DXF, STL, OBJ, 3DM or tables in CSV. You can also drop the file on the page." /><hr />
            <div class="menu-title">Export geometry in view</div>
            <Item label="STL (meshes)" onClick={() => void exportAs('stl')} /><Item label="OBJ" onClick={() => void exportAs('obj')} /><Item label="glTF" onClick={() => void exportAs('gltf')} /><Item label="3DM" onClick={() => void exportAs('3dm')} /><Item label="DXF" onClick={() => void exportAs('dxf')} />
            <hr />
            <div class="menu-title">Export structural model</div>
            <Item label="OpenSees script (.py)" title="The model of the selected or only Assemble Model component, with its load cases and a modal analysis, for OpenSeesPy" onClick={() => void exportAs('opensees')} /><hr />
            <div class="menu-title">Export data and images</div>
            <Item label="CSV of the selected component" onClick={() => void exportAs('csv')} /><Item label="3D view as PNG" onClick={() => void exportAs('png-view')} /><Item label="3D view as SVG" onClick={() => void exportAs('svg-view')} /><Item label="Canvas as PNG" onClick={() => void exportAs('png-canvas')} /><Item label="Canvas as SVG" onClick={() => void exportAs('svg-canvas')} />
          </Menu>
          <Menu name="edit" label="Edit"><Item label="Undo" key="Ctrl Z" onClick={undo} /><Item label="Redo" key="Ctrl Y" onClick={redo} /><hr /><Item label="Add component…" key="Ctrl K" onClick={() => window.dispatchEvent(new CustomEvent('nodal:palette'))} /><Item label="Spread out overlapping components" onClick={spreadOut} /><Item label="Recompute everything" onClick={() => { engine.invalidate(); mutate(() => undefined, { undo: false }); }} /><Item label="Cancel running analysis" onClick={() => { cancelSolver(); engine.cancel(); }} /></Menu>
          <Menu name="solver" label="Solver">
            <div class="menu-title">Factorization kernel</div>
            <For each={['wasm', 'ts', 'reference'] as Kernel[]}>{k => <Choice on={ui.kernel === k} label={KERNEL_NAMES[k] + (k === 'wasm' ? ' (default)' : '')} onClick={() => setKernel(k)} />}</For>
            <div class="menu-note">All three give the same results to rounding error. WebAssembly is the fastest; the others are kept for comparison and as a fallback.</div>
            <hr /><div class="menu-title">Processor cores</div>
            <For each={coreChoices}>{n => <Choice on={ui.cores === n} label={n === 0 ? `Automatic (${autoCores()})` : n === 1 ? '1 (no sharing)' : String(n)} onClick={() => setCores(n)} />}</For>
            <div class="menu-note">Analyses that do not depend on each other run at the same time, and large ones are shared between cores. The results are exactly the same.</div>
          </Menu>
          <Menu name="units" label={`Units: ${project.units}`}>
            <Choice on={project.units === 'SI'} label={'SI: kN, m, MPa (sections in mm)'} onClick={() => { rememberUnits('SI'); mutate(p => { p.units = 'SI'; }); }} />
            <Choice on={project.units === 'US'} label={'US: kip, ft, ksi (sections in inches)'} onClick={() => { rememberUnits('US'); mutate(p => { p.units = 'US'; }); }} />
            <div class="menu-note">Switching units changes how the numbers on the canvas are read; it does not convert them.</div>
          </Menu>
          <Menu name="view" label="View">
            <div class="menu-title">Layout</div><Choice on={ui.layout === 'split'} label="Side by side" onClick={() => setUi('layout', 'split')} /><Choice on={ui.layout === 'stack'} label="Stacked" onClick={() => setUi('layout', 'stack')} /><Choice on={ui.layout === 'canvas'} label="Canvas only" onClick={() => setUi('layout', 'canvas')} /><Choice on={ui.layout === 'view'} label="3D view only" onClick={() => setUi('layout', 'view')} /><hr /><Item label="Swap sides" onClick={() => setUi('swap', !ui.swap)} /><hr />
            <Item label={(ui.ribbon ? 'Hide' : 'Show') + ' ribbon'} onClick={() => { const open = !ui.ribbon; setUi('ribbon', open); try { localStorage.setItem('nodal.ribbon', open ? '1' : '0'); } catch { /* storage unavailable */ } }} /><Item label={(ui.side === 'hidden' ? 'Show' : 'Hide') + ' side panel'} onClick={() => setSide(ui.side === 'hidden' ? 'inspector' : 'hidden')} /><Item label="AI Assistant" title={AI_TOOLTIP} onClick={() => setSide('assistant')} /><hr />
            <Item label={ui.theme === 'dark' ? 'Light theme' : 'Dark theme'} onClick={() => setTheme(ui.theme === 'dark' ? 'light' : 'dark')} /><hr />
            <div class="menu-title">Components on the canvas</div>
            <For each={COMP_LABELS}>{([val, name]) => <Choice on={ui.compLabels === val} label={name} onClick={() => setCompLabels(val)} />}</For><hr />
            <div class="menu-title">Text size</div>
            <For each={TEXT_SCALES}>{([val, name]) => <Choice on={ui.textScale === val} label={name} onClick={() => setTextScale(val)} />}</For>
          </Menu>
          <Menu name="help" label="Help"><Item label="Take the tour" onClick={startTour} /><Item label="Coming from Grasshopper…" onClick={() => setUi('dialog', 'grasshopper')} /><Item label="Examples…" onClick={() => setUi('dialog', 'examples')} /><Item label="Worked problems" title="Questions with a solution by hand and a model, for courses" onClick={() => window.open('./learn/', '_blank', 'noopener')} /><Item label="Verification…" onClick={() => setUi('dialog', 'verification')} /><Item label="Compared with experiments…" title="Laboratory tests, Nodal and OpenSees on the same plots" onClick={() => setUi('dialog', 'experiments')} /><Item label="Keyboard shortcuts" onClick={() => setUi('dialog', 'shortcuts')} /><Item label="User guide" onClick={() => window.open('https://github.com/hse95/nodal/blob/main/docs/user-guide.md', '_blank', 'noopener')} /><Item label="Theory manual" onClick={() => window.open('https://github.com/hse95/nodal/blob/main/docs/theory-manual.md', '_blank', 'noopener')} /><Item label="Report a problem…" title="Opens a form on GitHub with the version and your browser filled in. Your model is not sent." onClick={() => window.open(problemLink(), '_blank', 'noopener')} /><Item label="About Nodal" onClick={() => setUi('dialog', 'about')} /></Menu>
        </nav>
        <div class="spacer" />
        <a class="embed-open" href={(() => { const u = new URL(location.href); u.searchParams.delete('embed'); u.searchParams.delete('layout'); return u.href; })()} target="_blank" rel="noopener">Open in Nodal ↗</a>
        <span class="autosave-state" title="Your work is saved in this browser as you go">{saveState() === 'saving' ? 'Saving…' : saveState() === 'saved' ? 'Saved' : ''}</span>
        <div class="status" role="status" aria-live="polite">
          <Show when={solvingNode()} fallback={<Show when={stats().err || stats().warn} fallback={<span class="ok">Ready</span>}><Show when={stats().err}><span class="bad">{stats().err} error{stats().err > 1 ? 's' : ''}</span></Show><Show when={stats().warn}><span class="warn">{stats().warn} warning{stats().warn > 1 ? 's' : ''}</span></Show></Show>}>
            <span class="busy">Solving {registry.get(project.graph.nodes.find(n => n.id === solvingNode())?.type ?? '')?.name ?? ''}…</span><button class="link" onClick={() => { cancelSolver(); engine.cancel(); }}>Cancel</button></Show>
        </div>
        <div class="layout-btns" role="group" aria-label="Text size">
          <button data-tip="Smaller text" aria-label="Smaller text" disabled={ui.textScale === TEXT_SCALES[0][0]} onClick={() => stepTextScale(-1)}><UiIcon name="smaller" /></button>
          <button data-tip="Larger text" aria-label="Larger text" disabled={ui.textScale === TEXT_SCALES[TEXT_SCALES.length - 1][0]} onClick={() => stepTextScale(1)}><UiIcon name="larger" /></button>
        </div>
        <div class="layout-btns" role="group" aria-label="Layout">
          <button data-tip="Side by side|Canvas and 3D view next to each other." aria-label="Side by side" aria-pressed={ui.layout === 'split'} classList={{ on: ui.layout === 'split' }} onClick={() => setUi('layout', 'split')}><UiIcon name="split" /></button>
          <button data-tip="Stacked|Canvas and 3D view one above the other." aria-label="Stacked" aria-pressed={ui.layout === 'stack'} classList={{ on: ui.layout === 'stack' }} onClick={() => setUi('layout', 'stack')}><UiIcon name="stack" /></button>
          <button data-tip="Canvas only" aria-label="Maximize canvas" aria-pressed={ui.layout === 'canvas'} classList={{ on: ui.layout === 'canvas' }} onClick={() => setUi('layout', ui.layout === 'canvas' ? 'split' : 'canvas')}><UiIcon name="canvas" /></button>
          <button data-tip="3D view only" aria-label="Maximize 3D view" aria-pressed={ui.layout === 'view'} classList={{ on: ui.layout === 'view' }} onClick={() => setUi('layout', ui.layout === 'view' ? 'split' : 'view')}><UiIcon name="view" /></button>
          <button data-tip="Swap canvas and 3D view" aria-label="Swap canvas and 3D view" onClick={() => setUi('swap', !ui.swap)}><UiIcon name="swap" /></button>
        </div>
        <div class="layout-btns theme-btn">
          <button data-tip={ui.theme === 'dark' ? 'Light theme' : 'Dark theme'} aria-label="Toggle theme" onClick={() => setTheme(ui.theme === 'dark' ? 'light' : 'dark')}><UiIcon name={ui.theme === 'dark' ? 'sun' : 'moon'} /></button>
        </div>
      </header>
      <Ribbon onExample={openExample} onAllExamples={() => setUi('dialog', 'examples')} onVerify={() => setUi('dialog', 'verification')} onBenchmark={openBenchmark} />
      <div class="body">
        <main class="main" ref={main}>
          <div class="pane" style={paneStyle('canvas')}><Canvas /><ComparePanel /></div>
          <Show when={ui.layout === 'split' || ui.layout === 'stack'}><div class="divider" style={{ order: 1 }} role="separator" aria-label="Resize panes" onPointerDown={startSplit} /></Show>
          <div class="pane" style={paneStyle('view')}><Viewport /></div>
        </main>
        <Show when={embedded() && ui.layout !== 'canvas'}><EmbedInputs /></Show>
        <SidePanel />
      </div>
      <TipLayer />
      <Show when={fileOver()}><div class="import-drop-page"><b>Drop to import</b><span>IFC, DXF, STL, OBJ, 3DM, CSV, or a Nodal project</span></div></Show>
      <Show when={ui.toast}><div class="toast" role="alert">{ui.toast}<Show when={toastAction()}>{a => <button class="toast-act" onClick={() => a().run()}>{a().label}</button>}</Show></div></Show>
      <Dialogs />
      <Show when={ui.tour >= 0}><Tour open={openExample} /></Show>
    </div></Show>
  );
}

export function Dialog(props: { title: string; wide?: boolean; children: JSX.Element }): JSX.Element {
  return <div class="backdrop" onPointerDown={e => { if (e.target === e.currentTarget) setUi('dialog', null); }}>
    <div class="dialog" classList={{ wide: props.wide }} role="dialog" aria-modal="true" aria-label={props.title}>
      <div class="dialog-head"><h2>{props.title}</h2><button class="link" onClick={() => setUi('dialog', null)} aria-label="Close">Close</button></div>
      <div class="dialog-body">{props.children}</div></div></div>;
}
function ExamplesDialog(): JSX.Element {
  const groups = createMemo(() => { const m = new Map<string, typeof EXAMPLES>(); for (const e of EXAMPLES) { const l = m.get(e.group); if (l) l.push(e); else m.set(e.group, [e]); } return [...m.entries()]; });
  return <Dialog title="Examples" wide><p class="muted">Each example opens as a normal project that you can change. The description states the key results you should see.</p>
    <For each={groups()}>{([g, list]) => <section class="ex-group"><h3>{g}</h3><div class="ex-grid"><For each={list}>{e => <button class="ex-card" onClick={() => openExample(e.id)}><b>{e.title}</b><span>{e.summary}</span><small>{e.description}</small><Show when={e.benchmark}><em>Related benchmark: {e.benchmark}</em></Show></button>}</For></div></section>}</For></Dialog>;
}
function ConvergencePlot(props: { r: BenchmarkResult }): JSX.Element {
  const c = props.r.convergence!, pts = c.points.filter(p => p.errorPct > 0 && p.x > 0);
  if (pts.length < 2) return <></>;
  const lx = pts.map(p => Math.log10(p.x)), ly = pts.map(p => Math.log10(p.errorPct)), x0 = Math.min(...lx), x1 = Math.max(...lx), y0 = Math.floor(Math.min(...ly)), y1 = Math.ceil(Math.max(...ly));
  const X = (x: number) => 40 + (x - x0) / (x1 - x0 || 1) * 200, Y = (y: number) => 10 + (y1 - y) / (y1 - y0 || 1) * 90;
  return <svg class="conv-plot" viewBox="0 0 260 125" role="img" aria-label={`Convergence of ${c.label}`}>
    <For each={Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i)}>{y => <><line x1="40" x2="240" y1={Y(y)} y2={Y(y)} class="gridline" /><text x="36" y={Y(y) + 3} text-anchor="end">{`1e${y}`}</text></>}</For>
    <path d={'M' + pts.map((_, i) => `${X(lx[i])},${Y(ly[i])}`).join(' L')} class="curve" /><For each={pts}>{(p, i) => <><circle cx={X(lx[i()])} cy={Y(ly[i()])} r="2.6" class="dot" /><text x={X(lx[i()])} y="114" text-anchor="middle">{p.x}</text></>}</For>
    <text x="140" y="124" text-anchor="middle">{c.param === 'n' ? 'elements per side / member' : c.param}</text><text x="6" y="8">error %</text></svg>;
}
function VerificationDialog(): JSX.Element {
  const [results, setResults] = createSignal<BenchmarkResult[]>([]), [running, setRunning] = createSignal(false), [progress, setProgress] = createSignal('');
  let stop = false;
  const run = async () => {
    setRunning(true); setResults([]); stop = false;
    for (const def of BENCHMARKS) {
      if (stop) break;
      setProgress(`Running ${def.id} ${def.title}…`);
      await new Promise(r => setTimeout(r, 15));        // let the table repaint between benchmarks
      const r = runBenchmark(def);
      setResults(list => [...list, r]);
    }
    setProgress(''); setRunning(false);
  };
  const summary = () => { const r = results(), checks = r.flatMap(x => x.rows); return `${r.filter(x => x.pass).length} of ${r.length} benchmarks pass (${checks.filter(c => c.pass).length} of ${checks.length} checks)`; };
  const csv = () => download('nodal-verification.csv', toCSV([['Benchmark', 'Check', 'Computed', 'Reference', 'Error', 'Tolerance', 'Unit', 'Pass'], ...results().flatMap(r => r.rows.map(c => [r.def.id + ' ' + r.def.title, c.label + (c.tex ? ` (${texToPlain(c.tex)})` : ''), c.computed, c.expected, c.absolute ? c.errorPct : c.errorPct + ' %', c.absolute ? c.tolerancePct : c.tolerancePct + ' %', c.unit, c.pass ? 'pass' : 'FAIL']))]), 'text/csv');
  const pdf = async () => { const { verificationPdf } = await import('../verify/report'); download(`nodal-${VERSION}-verification.pdf`, verificationPdf(results(), { version: VERSION, date: new Date().toISOString().slice(0, 10), browser: navigator.userAgent }) as BlobPart, 'application/pdf'); };
  onMount(() => void run());
  onCleanup(() => { stop = true; });
  return <Dialog title="Verification" wide>
    <p class="muted">Every benchmark is solved here, in your browser, by the same solver the app uses, and compared with a closed-form solution, a published reference value, or the independent reference solver. The same suite runs in the automated tests.</p>
    <div class="row"><button class="primary" disabled={running()} onClick={() => void run()}>Run all again</button><Show when={running()}><button onClick={() => { stop = true; }}>Stop</button></Show><Show when={results().length}><button onClick={csv}>Download CSV</button></Show><Show when={results().length === BENCHMARKS.length && !running()}><button class="pdf" title="A report of every benchmark, its reference, tolerance and outcome, for this version" onClick={() => void pdf()}>Save report (PDF)</button></Show><span class="muted">{progress() || (results().length ? summary() : '')}</span></div>
    <For each={results()}>{r => <section class="bench" classList={{ fail: !r.pass }}>
      <div class="bench-head"><span class="pill" classList={{ pass: r.pass, fail: !r.pass }}>{r.pass ? 'PASS' : 'FAIL'}</span><b>{r.def.id} {r.def.title}</b><span class="muted">{r.ms.toFixed(0)} ms</span><button class="link" onClick={() => openBenchmark(r.def.id, false)}>Open</button><button class="link" title="Open this model built from ordinary components" onClick={() => openBenchmark(r.def.id, true)}>Open as components</button></div>
      <p class="muted">{r.def.description} <i>Reference: {r.def.source}</i></p>
      <Show when={r.error}><p class="msg error">{r.error}</p></Show>
      <div class="bench-body"><table class="grid"><thead><tr><th>Check</th><th>Formula</th><th>Computed</th><th>Reference</th><th>Error</th><th>Tolerance</th><th /></tr></thead><tbody>
        <For each={r.rows}>{c => <tr classList={{ failrow: !c.pass }} title={c.note ?? ''}><td>{c.label}{c.note ? ' *' : ''}</td><td class="fx">{c.tex ? <Tex tex={c.tex} big /> : ''}</td><td>{fmtSci(c.computed)} {c.unit}</td><td>{fmtSci(c.expected)} {c.unit}</td><td>{c.absolute ? c.errorPct.toExponential(1) : c.errorPct.toPrecision(3) + ' %'}</td><td>{c.absolute ? c.tolerancePct : +c.tolerancePct.toPrecision(3) + ' %'}</td><td>{c.pass ? '✓' : '✗'}</td></tr>}</For></tbody></table>
        <Show when={r.convergence}><ConvergencePlot r={r} /></Show></div>
    </section>}</For>
  </Dialog>;
}
