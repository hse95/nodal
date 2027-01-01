/** Dialogs: sharing, the calculation report, and the guide for Grasshopper users. */
import { For, JSX, Show, createMemo, createSignal, onMount } from 'solid-js';
import { project, engine, runTick, registry, unwrap, toast, ui, download } from './store';
import { Dialog } from './App';
import { ALIASES } from '../core/aliases';
import { shareLink } from './share';
import { VERSION } from './App';
import { reportItems, reportChecks, reportInfluence, ReportItem, ReportSource } from '../io/report';

// ---- sharing -------------------------------------------------------------------------------------
export function ShareDialog(): JSX.Element {
  const [link, setLink] = createSignal(''), [embed, setEmbed] = createSignal(''), [layout, setLayout] = createSignal<'view' | 'split' | 'canvas'>('view'), [failed, setFailed] = createSignal('');
  const make = async () => { try { const p = unwrap(project); setLink(await shareLink(p)); setEmbed(`<iframe src="${await shareLink(p, { embed: true, layout: layout() })}" width="100%" height="520" style="border:1px solid #ddd;border-radius:8px" title="${(p.name || 'Nodal model').replace(/"/g, '&quot;')}" loading="lazy"></iframe>`); } catch (e) { setFailed('This browser cannot make share links (it lacks the compression feature they need). Save the project as a file instead.'); } };
  onMount(() => void make());
  const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); toast(`${what} copied.`); } catch { toast('Copying was blocked by the browser; select the text and copy it by hand.'); } };
  return <Dialog title="Share">
    <Show when={!failed()} fallback={<p class="msg error">{failed()}</p>}>
      <p>The whole model is written into the link itself, after the “#”. Nothing is uploaded: browsers do not send that part of an address to any server. Anyone who opens the link gets their own copy of the model.</p>
      <label class="field">Link<textarea class="share-box" readOnly rows={3} value={link()} aria-label="Share link" onFocus={e => e.currentTarget.select()} /></label>
      <div class="row"><button class="primary" disabled={!link()} onClick={() => void copy(link(), 'Link')}>Copy link</button><span class="muted">{link() ? `${link().length.toLocaleString()} characters` : 'Making the link…'}{link().length > 8000 ? '. Long links can be cut off by email and chat programs; for large models, send the project file instead.' : ''}</span></div>
      <h3>Embed in a web page</h3>
      <p class="muted">For course pages and documentation: a frame with the model, without the ribbon and side panel. Readers can turn the view, move sliders and open the full app.</p>
      <label class="field">Show <select value={layout()} onChange={e => { setLayout(e.currentTarget.value as 'view'); void make(); }} aria-label="Embed layout"><option value="view">3D view only</option><option value="split">Canvas and 3D view</option><option value="canvas">Canvas only</option></select></label>
      <label class="field">HTML<textarea class="share-box" readOnly rows={4} value={embed()} aria-label="Embed code" onFocus={e => e.currentTarget.select()} /></label>
      <div class="row"><button disabled={!embed()} onClick={() => void copy(embed(), 'Embed code')}>Copy embed code</button></div>
    </Show>
  </Dialog>;
}

// ---- calculation report ----------------------------------------------------------------------------
const stored = (key: string): string => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
const store = (key: string, value: string): void => { try { localStorage.setItem(key, value); } catch { /* storage unavailable */ } };
export function ReportDialog(): JSX.Element {
  const source = (): ReportSource => ({ project: unwrap(project), outputs: id => engine.outputs(id) });
  const found = createMemo(() => { runTick(); const s = source(); return { results: reportItems(s), checks: reportChecks(s).length, lines: reportInfluence(s).length }; });
  const analyses = createMemo(() => { const seen = new Map<string, ReportItem>(); for (const r of found().results) if (!seen.has(r.id)) seen.set(r.id, r); return [...seen.values()]; });
  const [title, setTitle] = createSignal(project.name || 'Structural model'), [by, setBy] = createSignal(stored('nodal.report.by')), [notes, setNotes] = createSignal(project.description ?? ''), [off, setOff] = createSignal<string[]>([]), [members, setMembers] = createSignal(false), [busy, setBusy] = createSignal(false);
  const [paper, setPaper] = createSignal<'A4' | 'Letter'>((stored('nodal.report.paper') || (/-(US|CA|MX)$/i.test(navigator.language) ? 'Letter' : 'A4')) as 'A4');
  const empty = () => !analyses().length && !found().checks && !found().lines;
  const make = async () => {
    setBusy(true);
    try {
      const { calculationReport } = await import('../io/report'), d = new Date(), name = (title().trim() || 'Structural model');
      store('nodal.report.by', by().trim()); store('nodal.report.paper', paper());
      const bytes = calculationReport(source(), { title: name, by: by().trim(), notes: notes(), paper: paper(), version: VERSION, date: d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }), include: analyses().map(a => a.id).filter(id => !off().includes(id)), members: members() });
      download(`${name.replace(/[^\p{L}\p{N}._-]+/gu, ' ').trim().slice(0, 80) || 'Nodal'} - calculation report.pdf`, bytes as BlobPart, 'application/pdf');
    } catch (e) { toast(`The report could not be made: ${(e as Error).message}`, 8000); }
    setBusy(false);
  };
  return <Dialog title="Calculation report">
    <Show when={!empty()} fallback={<p class="muted">There is no result on the canvas yet. Add an analysis such as Linear Static to a model, or a calculation such as Section Strength, then come back here.</p>}>
      <div class="report">
        <p>A PDF with the model, loads, reactions, member forces, diagrams and code checks. It is made on this device; nothing is uploaded.</p>
        <label class="field">Title<input type="text" value={title()} onInput={e => setTitle(e.currentTarget.value)} /></label>
        <label class="field">Prepared by (optional)<input type="text" value={by()} autocomplete="name" onInput={e => setBy(e.currentTarget.value)} /></label>
        <label class="field">Introduction (optional)<textarea rows={3} value={notes()} onInput={e => setNotes(e.currentTarget.value)} /></label>
        <Show when={analyses().length}><fieldset><legend>Analyses</legend><For each={analyses()}>{a => <label class="check"><input type="checkbox" checked={!off().includes(a.id)} onChange={e => { const on = e.currentTarget.checked; setOff(l => (on ? l.filter(x => x !== a.id) : [...l, a.id])); }} /> {a.name.replace(/ 1$/, '')}</label>}</For></fieldset></Show>
        <p class="muted">Also included: {[found().checks ? `${found().checks} code check${found().checks > 1 ? 's' : ''}` : '', found().lines ? `${found().lines} influence line${found().lines > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ') || 'nothing else; code checks, section calculations and influence lines are added when they are on the canvas'}.</p>
        <Show when={analyses().length}><label class="check"><input type="checkbox" checked={members()} onChange={e => setMembers(e.currentTarget.checked)} /> Add a table with the end forces of every element</label></Show>
        <label class="field">Paper<select value={paper()} onChange={e => setPaper(e.currentTarget.value as 'A4')}><option value="Letter">Letter</option><option value="A4">A4</option></select></label>
        <div class="row end"><button class="primary" disabled={busy()} onClick={() => void make()}>{busy() ? 'Making the report…' : 'Save PDF'}</button></div>
      </div>
    </Show>
  </Dialog>;
}

// ---- for Grasshopper users -----------------------------------------------------------------------
export const GH_HABITS: [string, string][] = [
  ['Double-click the canvas and type', 'The same. A name you know from Grasshopper usually finds the Nodal component, even where the name differs.'],
  ['Type a number, 0<5<10, "text or // note', 'The same shortcuts: a slider with that value, a slider with that range, a panel with the text, a note.'],
  ['Drag from an output to an input', 'The same. Hold Shift to add a wire to an input that already has one. Right-click a wire to delete it.'],
  ['Ctrl+G groups; clusters', 'Ctrl+G groups. Right-click a selection to make a cluster, which is saved under Tools in the ribbon.'],
  ['Flatten, graft, simplify, reverse on a parameter', 'Right-click an input and choose the same options. Data matching (longest, shortest, cross reference) is in the component menu.'],
  ['Panel, Param Viewer', 'Panel shows data and typed text. Tree Statistics lists paths and counts.'],
  ['Preview on or off, enable or disable', 'P toggles the preview of the selection; the right-click menu has Enable and Disable.'],
  ['Bake', 'There is no Rhino document. Use File → Export (3DM, OBJ, STL, DXF, glTF) to take geometry elsewhere, and Geometry From File to bring it in.'],
  ['Units come from the Rhino document', 'Units are a project setting (SI or US). Ports say which unit they expect; structural quantities are converted for you.'],
  ['Structural analysis needs an add-on', 'It is built in: the Structure, Loads, Analysis, Results and Design tabs have materials, sections, elements, supports, loads, analyses and results.'],
];
export function aliasRows(): { known: string; nodal: string; tab: string }[] {
  const byName = new Map(registry.all().map(d => [d.name, d]));
  return Object.entries(ALIASES).flatMap(([name, list]) => { const d = byName.get(name); return d ? list.filter(a => a.toLowerCase() !== name.toLowerCase()).map(a => ({ known: a, nodal: name, tab: d.category })) : []; }).sort((a, b) => a.known.localeCompare(b.known));
}
export function GrasshopperDialog(): JSX.Element {
  const [q, setQ] = createSignal('');
  const rows = createMemo(() => { const all = aliasRows(), k = q().trim().toLowerCase(); return k ? all.filter(r => r.known.toLowerCase().includes(k) || r.nodal.toLowerCase().includes(k)) : all; });
  return <Dialog title="Coming from Grasshopper" wide>
    <p>Nodal works the way Grasshopper does: components on a canvas, wires between them, data in lists and trees with the same matching rules. Most components have the same names. This page lists the habits that carry over and the names that differ.</p>
    <table class="grid gh"><thead><tr><th>In Grasshopper</th><th>In Nodal</th></tr></thead><tbody><For each={GH_HABITS}>{h => <tr><td>{h[0]}</td><td>{h[1]}</td></tr>}</For></tbody></table>
    <h3>Names that differ</h3>
    <p class="muted">Typing either name in the search finds the component. Names of add-on components are listed where Nodal has a component for the same job; Nodal is not affiliated with those products and shares no code with them.</p>
    <input class="gh-find" type="search" placeholder="Find a name" value={q()} onInput={e => setQ(e.currentTarget.value)} aria-label="Find a name" />
    <table class="grid gh"><thead><tr><th>Name you may know</th><th>Nodal component</th><th>Ribbon tab</th></tr></thead><tbody><For each={rows()}>{r => <tr><td>{r.known}</td><td><b>{r.nodal}</b></td><td>{['Form-Finding', 'Optimization', 'Script', 'Environment'].includes(r.tab) ? 'Tools' : r.tab}</td></tr>}</For></tbody></table>
    <h3>What is different</h3>
    <ul class="tips"><li>Nodal runs in the browser and has its own geometry kernel: curves, NURBS surfaces and meshes. It has no trimmed surfaces or solid modeling of B-reps; solids are meshes.</li><li>There is no Rhino viewport to pick geometry from. Geometry is made by components or read from a file.</li><li>Scripts are JavaScript, in a sandbox.</li><li>Check results before relying on them. The Verification tab shows what the solver has been tested against.</li></ul>
    <Show when={ui.side === 'hidden'}><span /></Show>
  </Dialog>;
}
