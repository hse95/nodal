/**
 * The import window: choose or drop a file, see it in 3D with its counts, choose the unit and how ends are joined, read what
 * was assumed and what is left out, then add it to the canvas. The file is read in this browser; nothing is sent anywhere.
 */
import { createEffect, createMemo, createSignal, For, JSX, on, onCleanup, Show, untrack } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import './import.css';
import { download, pickFile, project, setUi, toast } from './store';
import { phone } from './phoneMode';
import { addImport, FileProblem, FileReading, importing, isImported, RawSummary, setImporting, startOptions } from './importModel';
import ImportPreview, { colorOf } from './ImportPreview';
import { IMPORT_TYPES, refusal } from '../io/import/kinds';
import { toGraph } from '../io/import/graph';
import { hasSolidMesher } from '../io/import/solid-handoff';
import { EXAMPLE_CSV } from '../io/import/tables';
import { As, Converted, count, countOf, Format, ImportOptions, Split, UNITS, Use } from '../io/import/types';
import { unitSystem } from '../fe/units';

const USE_NAME: Record<Use, string> = { structure: 'Structural members', geometry: 'Geometry only', shell: 'Shell elements', solid: 'Solid elements' };
const AS_LINE: [As, string][] = [['beam', 'Beams'], ['truss', 'Truss bars'], ['tension', 'Tension only'], ['compression', 'Compression only'], ['out', 'Leave out']], AS_SHELL: [As, string][] = [['shell', 'Shells'], ['out', 'Leave out']];
/** A length with three useful digits. */
const nice = (x: number): string => { const a = Math.abs(x); return a === 0 ? '0' : a >= 1000 ? Math.round(x).toLocaleString('en-US') : String(Number(x.toPrecision(3))); };

export function ImportDialog(): JSX.Element {
  const [file, setFile] = createSignal<File | null>(importing()), [raw, setRaw] = createSignal<RawSummary | null>(null), [model, setModel] = createSignal<Converted | null>(null), [error, setError] = createSignal(''), [busy, setBusy] = createSignal(false), [over, setOver] = createSignal(false);
  /** What the file really is when its ending is wrong, whether to read it as that, and whether a second copy is wanted. */
  const [real, setReal] = createSignal<Format | null>(null), [readAs, setReadAs] = createSignal<Format | undefined>(), [again, setAgain] = createSignal(false); let notes: HTMLDivElement | undefined;
  const [o, setO] = createStore<ImportOptions>(startOptions(null)); let reading: FileReading | null = null, run = 0;
  const us = () => project.units === 'US', len = () => unitSystem(project.units).len, small = () => (us() ? { f: 0.0254, label: 'in' } : { f: 0.001, label: 'mm' });
  const close = () => { setUi('dialog', null); setImporting(null); };
  onCleanup(() => reading?.close());
  // Another file, also one dropped while the window is open.
  createEffect(on(importing, f => { if (f) setFile(() => f); }, { defer: true }));
  createEffect(on(file, () => { setReadAs(undefined); setAgain(false); }, { defer: true }));
  createEffect(on([file, readAs], async ([f, as]) => {
    reading?.close(); reading = null; setRaw(null); setModel(null); setError(''); setReal(null); run++; if (!f) return; const mine = run;
    const no = refusal(f.name, f.size, phone()); if (no) { setError(no); return; }
    setBusy(true); const q = reading = new FileReading(f.name);
    try { const r = await q.open(f, as); if (mine !== run) return; setO(reconcile(startOptions(r))); setRaw(r); }
    catch (e) { if (mine === run) { setError((e as Error).message); setReal(e instanceof FileProblem && e.readAs ? e.readAs : null); setBusy(false); } }
  }));
  // Every choice is applied to the whole file again, a moment after the last change.
  let timer = 0, turn = 0;
  createEffect(() => {
    const r = raw(), opts = JSON.parse(JSON.stringify(o)) as ImportOptions; if (!r || !reading) return; const q = reading, mine = ++turn; clearTimeout(timer); setBusy(true);
    timer = window.setTimeout(() => void q.convert(opts).then(m => { if (mine === turn) { setModel(m); setBusy(false); } }, (e: Error) => { if (mine === turn && !q.closed) { setError(e.message); setBusy(false); } }), untrack(model) ? 120 : 0);
  });
  const choose = async () => { const f = await pickFile(IMPORT_TYPES); if (f) setFile(() => f); };
  const uses = createMemo<Use[]>(() => { const r = raw(); if (!r) return []; const m = r.lines + r.shells > 0; return r.bodies ? ['geometry', 'shell', 'solid', ...(m ? ['structure' as Use] : [])] : m ? ['structure', 'geometry'] : ['geometry']; });
  const asks = () => !!raw() && !raw()!.unit.known && !o.unit, twice = () => !!file() && !again() && isImported(file()!.name), open = () => !!model()?.ask && !model()!.ask!.answer;
  /** Groups that the file itself keeps out of sight, or that do not belong to the structure. */
  const left = (m: Converted) => (m.use === 'structure' ? m.groups.filter(g => g.as === 'out') : []);
  /** Everything that is not as in the file, in a few words beside the button. */
  const short = (m: Converted): string => [m.warnings.length && count(m.warnings.length, 'warning'), m.skipped.length + left(m).length && `${[...m.skipped, ...left(m)].reduce((s, q) => s + q.count, 0).toLocaleString('en-US')} not imported`, changed(m).length + m.assumed.length && `${changed(m).length + m.assumed.length} changed or assumed`].filter(Boolean).join(', ');
  const size = (m: Converted, f: number) => [m.stats.max.x - m.stats.min.x, m.stats.max.y - m.stats.min.y, m.stats.max.z - m.stats.min.z].map(x => nice(x / m.unit.f * f / len().f)).join(' × ') + ' ' + len().label;
  const unitKey = () => o.unit ?? (raw()?.unit.known ? '' : undefined);
  const structure = () => o.use === 'structure';
  const add = () => { const m = model(); if (!m || m.blocked || asks() || twice()) return; try { addImport(toGraph(m, project.units), m.name); close(); } catch (e) { toast(`The model could not be added: ${(e as Error).message}`, 8000); } };
  const joinWide = () => setO({ tol: us() ? 12 * 0.0254 : 0.3, split: o.split === 'none' ? 'meet' : o.split });
  const counts = (m: Converted): [string, string][] => m.use === 'structure' ? [...(m.stats.members ? [[m.stats.members.toLocaleString('en-US'), m.stats.members === 1 ? 'member' : 'members'], [nice(m.stats.length / len().f) + ' ' + len().label, 'total length'], [`${nice(m.stats.shortest / len().f)} to ${nice(m.stats.longest / len().f)} ${len().label}`, 'member lengths'], [String(m.stats.sections), m.stats.sections === 1 ? 'section' : 'sections']] as [string, string][] : []), ...(m.stats.plates ? [[m.stats.plates.toLocaleString('en-US'), m.stats.plates === 1 ? 'shell surface' : 'shell surfaces']] as [string, string][] : []), [m.stats.nodes.toLocaleString('en-US'), 'nodes']]
    : m.mesh ? [[m.mesh.closed ? 'Closed' : 'Not closed', 'surface'], [String(m.mesh.bodies), m.mesh.bodies === 1 ? 'body' : 'bodies'], [m.mesh.faces.toLocaleString('en-US'), 'faces'], ...(m.mesh.closed ? [[`${nice(m.mesh.volume / len().f ** 3)} ${len().label}³`, 'volume']] as [string, string][] : []), [`${nice(m.mesh.area / len().f ** 2)} ${len().label}²`, 'surface area']] : [[String(m.loose.length + m.points.length), 'objects']];
  const changed = (m: Converted): string[] => [m.stats.merged && `${count(m.stats.merged, 'end')} moved onto a neighbor (at most ${nice(m.stats.moved / small().f)} ${small().label})`, m.stats.duplicates && `${count(m.stats.duplicates, 'member')} drawn twice removed`, m.stats.zero && `${count(m.stats.zero, 'part')} shorter than the joining distance removed`, m.stats.split && `${count(m.stats.split, 'member')} split at joints`].filter((x): x is string => !!x);

  return <div class="backdrop" onPointerDown={e => { if (e.target === e.currentTarget && !file()) close(); }}>
    <div class="dialog imp" role="dialog" aria-modal="true" aria-label="Import a model" classList={{ start: !file() }}
      onDragOver={e => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }} onDrop={e => { const f = e.dataTransfer?.files[0]; if (!f) return; e.preventDefault(); setOver(false); setFile(() => f); }}>
      <div class="dialog-head"><h2>{file() ? file()!.name : 'Import a model'}</h2><button onClick={close} aria-label="Close">×</button></div>
      <Show when={file() && !error()} fallback={<div class="imp-start">
        <Show when={error()}><p class="imp-error" role="alert"><b>{file()?.name}</b><br />{error()}</p></Show>
        <Show when={error() && real()}><button class="primary imp-readas" onClick={() => setReadAs(real()!)}>Read it as {real()}</button></Show>
        <button class="imp-drop" classList={{ over: over() }} onClick={() => void choose()}><b>{phone() ? 'Choose a file' : 'Drop a file here, or choose one'}</b><span>IFC, DXF, STL, OBJ, 3DM or CSV</span></button>
        <table class="imp-kinds"><tbody>
          <tr><th scope="row">IFC</th><td>Beams, columns, slabs and walls of a building model, or its structural analysis model</td></tr>
          <tr><th scope="row">DXF</th><td>Lines, polylines, arcs and 3D faces; every layer becomes a group with its own section</td></tr>
          <tr><th scope="row">STL, OBJ, 3DM</th><td>Surfaces, as geometry, shells or solid elements</td></tr>
          <tr><th scope="row">CSV</th><td>Tables of nodes, members, sections, supports and loads. <button class="link" onClick={() => download('nodal-tables.csv', EXAMPLE_CSV, 'text/csv')}>Download an example</button></td></tr></tbody></table>
        <p class="muted">The file is read in your browser. Nothing is uploaded.</p></div>}>
        <div class="imp-body">
          <div class="imp-left">
            <ImportPreview model={model()} busy={busy()} />
            <Show when={model()}>{m => <p class="imp-size">{size(m(), m().unit.f)}</p>}</Show>
            <Show when={busy() && !model()}><p class="imp-wait" role="status">Reading the file…</p></Show>
          </div>
          <div class="imp-right">
            <Show when={model()}>{m => <>
              <Show when={asks()}><div class="imp-ask" role="group" aria-label="Unit of the file"><b>The file does not say its unit. Which is it?</b><div><For each={UNITS}>{u => <button onClick={() => setO('unit', u.key)}><b>{u.label}</b>{' '}<span>{size(m(), u.f)}</span></button>}</For></div></div></Show>
              <Show when={m().ask}>{a => <div class="imp-ask" role="group" aria-label="How the numbers are meant"><b>{a().text} Which is right?</b><div><For each={a().choices}>{c => <button classList={{ 'imp-chosen': a().answer === c.key }} aria-pressed={a().answer === c.key} onClick={() => setO('answer', c.key)}><b>{c.label}</b></button>}</For></div></div>}</Show>
              <Show when={twice()}><div class="imp-ask" role="group" aria-label="The file is on the canvas already"><b>A file of this name is on the canvas already. Added again, its members lie on top of the first ones, and both count.</b><div><button onClick={() => setAgain(true)}><b>Add it a second time</b></button><button onClick={close}><b>Cancel</b></button></div></div></Show>
              <div class="imp-counts"><For each={counts(m())}>{([n, w]) => <span><b>{n}</b> {w}</span>}</For></div>
              <div class="imp-notes" ref={notes}>
                <Show when={m().blocked && !open()}><p class="imp-error" role="alert">{m().blocked}</p></Show>
                <Show when={o.use === 'solid' && !hasSolidMesher()}><p class="imp-warn">This version of Nodal cannot fill a surface with solid elements yet. The surface comes onto the canvas in the right size.</p></Show>
                <Show when={m().warnings.length}><ul class="imp-warn" aria-label="Warnings"><For each={m().warnings}>{w => <li>{w}</li>}</For></ul></Show>
                <Show when={structure() && o.tol < 0.05 && raw()?.format === 'IFC' && m().stats.free > 1}><button class="imp-fix" onClick={joinWide}>Join ends within {us() ? '12 in' : '300 mm'}, and split members where others meet them</button></Show>
                <Show when={m().skipped.length + left(m()).length}><h3>Not imported</h3><ul class="imp-list"><For each={left(m())}>{g => <li><b>{g.label}</b> ({count(g.count, 'part')}): {g.off ?? 'left out below'}</li>}</For><For each={m().skipped.slice(0, 300)}>{s => <li><b>{countOf(s)}</b>: {s.why}</li>}</For><Show when={m().skipped.length > 300}><li>and {(m().skipped.length - 300).toLocaleString('en-US')} more</li></Show></ul></Show>
              </div>
              <div class="imp-form">
                <Show when={raw()?.other}><label>Use<select value={o.other ? '1' : ''} onChange={e => setO({ other: !!e.currentTarget.value, as: reconcile({}) as any })}><option value="">{raw()!.label}</option><option value="1">{raw()!.other}</option></select></label></Show>
                <Show when={uses().length > 1}><label>Add as<select aria-label="Add as" value={o.use} onChange={e => setO('use', e.currentTarget.value as Use)}><For each={uses()}>{u => <option value={u} selected={o.use === u}>{USE_NAME[u]}</option>}</For></select></label></Show>
                <Show when={!asks()}><label>Unit of the file<select aria-label="Unit of the file" value={unitKey() ?? ''} onChange={e => setO('unit', e.currentTarget.value || undefined)}><Show when={raw()?.unit.known}><option value="">{raw()!.unit.label} (from the file)</option></Show><For each={UNITS}>{u => <option value={u.key} selected={o.unit === u.key}>{u.label}</option>}</For></select></label></Show>
                <Show when={structure()}>
                  <label>Join ends within<span class="imp-num"><input type="number" min="0" step="any" aria-label={`Join ends within, in ${small().label}`} value={Number((o.tol / small().f).toPrecision(4))} onChange={e => { const x = Number(e.currentTarget.value); if (x >= 0 && x * small().f <= 2) setO('tol', x * small().f); else e.currentTarget.value = String(Number((o.tol / small().f).toPrecision(4))); }} />{small().label}</span></label>
                  <label>Split members<select aria-label="Split members" value={o.split} onChange={e => setO('split', e.currentTarget.value as Split)}><option value="none">No</option><option value="meet">Where an end meets them</option><option value="cross">Also where they cross</option></select></label>
                  <label>Supports<select aria-label="Supports" value={o.supports} onChange={e => setO('supports', e.currentTarget.value as 'file')}><option value="file">{raw()?.supports ? 'From the file' : 'None'}</option><option value="pinned">Pinned at the lowest ends</option><option value="fixed">Fixed at the lowest ends</option></select></label>
                  <Show when={raw()?.arcs}><label>Curves in pieces of<span class="imp-num"><input type="number" min="1" max="90" aria-label="Largest turn of one piece, in degrees" value={o.arc} onChange={e => setO('arc', Math.min(90, Math.max(1, Number(e.currentTarget.value) || 15)))} />°</span></label></Show>
                </Show>
                <Show when={m().flat && raw()?.format !== 'IFC' && !raw()?.bodies}><label class="check"><input type="checkbox" checked={o.standUp} onChange={e => setO('standUp', e.currentTarget.checked)} />It is an elevation: turn it upright</label></Show>
                <Show when={m().shift || !o.toOrigin}><label class="check"><input type="checkbox" checked={o.toOrigin} onChange={e => setO('toOrigin', e.currentTarget.checked)} />Move it to the origin</label></Show>
              </div>
              <Show when={structure()}><h3>Groups</h3><div class="imp-groups"><For each={m().groups}>{(g, i) => <div classList={{ out: g.as === 'out' }}><i style={{ background: colorOf(i()) }} /><span><b>{g.label}</b><small>{[g.members.length ? `${count(g.members.length, 'member')}, ${nice(g.length / len().f)} ${len().label}` : g.mesh ? `${nice(g.area / len().f ** 2)} ${len().label}²` : count(g.count, 'part'), g.section || g.mesh ? '' : g.as !== 'out' ? 'section to be chosen' : '', g.material?.label].filter(Boolean).join(' · ')}{g.as === 'out' && g.off ? `. Left out: ${g.off}.` : ''}</small></span>
                <select aria-label={`${g.label}: bring in as`} onChange={e => setO('as', g.index, e.currentTarget.value as As)}><For each={g.role === 'slab' || g.role === 'wall' || g.role === 'plate' || g.role === 'footing' ? AS_SHELL : AS_LINE}>{([k, n]) => <option value={k} selected={g.as === k}>{n}</option>}</For></select></div>}</For></div></Show>
              <Show when={changed(m()).length + m().assumed.length}><h3>Changed and assumed</h3><ul class="imp-list"><For each={[...changed(m()), ...m().assumed]}>{w => <li>{w}</li>}</For></ul></Show>
              <Show when={m().facts.length}><h3>In the file</h3><ul class="imp-list"><For each={m().facts}>{w => <li>{w}</li>}</For></ul></Show>
            </>}</Show>
          </div>
        </div>
        <div class="imp-foot"><span class="muted imp-foot-words">Read in your browser. Nothing is uploaded. Your model on the canvas is not changed.</span><Show when={model() && short(model()!)}>{t => <button class="link imp-tally" onClick={() => notes?.scrollIntoView({ block: 'start', behavior: 'smooth' })} title="Show them">{t()}</button>}</Show><button onClick={() => void choose()}>Other file…</button><button class="primary" disabled={!model() || busy() || !!model()!.blocked || asks() || twice()} title={asks() ? 'Choose the unit of the file first' : open() ? 'Say how the numbers are meant first' : twice() ? 'This file is on the canvas already: answer the question above first' : undefined} onClick={add}>Add to canvas</button></div>
      </Show>
      <Show when={over() && file()}><div class="imp-over">Drop to open this file instead</div></Show>
    </div></div>;
}
