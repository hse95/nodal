/** Files, sharing, units, looks, help: everything that is in the menus of the desktop. */
import { createSignal, For, JSX, Show } from 'solid-js';
import { clearAutosave, mutate, project, saveProjectFile, setTextScale, setUi, TEXT_SCALES, toast, ui, unwrap, download } from '../store';
import { shareLink } from '../share';
import { viewportApi } from '../Viewport';
import { Popup } from './Sheet';
import { Item } from './values';
import { InstallCard, installed } from './install';
import type { Actions } from './PhoneApp';

const pngBlob = (url: string): Uint8Array => { const s = atob(url.slice(url.indexOf(',') + 1)), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
export function savePicture(): void { const url = viewportApi.png?.(); if (url) download('nodal-view.png', pngBlob(url) as unknown as BlobPart, 'image/png'); else toast('The 3D view is not available.'); }
/** The link carries the whole model. Made first, shared second: iPhones only open the share sheet right after a tap. */
export async function shareModel(): Promise<void> {
  try {
    const url = await shareLink(unwrap(project)), copy = async () => { try { await navigator.clipboard.writeText(url); toast('Link copied.'); } catch { setUi('dialog', 'share'); } };
    if (!navigator.share) { await copy(); return; }
    const go = () => navigator.share({ title: project.name, url }).catch((e: Error) => { if (e.name === 'NotAllowedError') toast('The link is ready.', 15000, { label: 'Share', run: () => { toast(''); void go(); } }); else if (e.name !== 'AbortError') void copy(); });
    await go();
  } catch (e) { toast((e as Error).message, 7000); }
}

export function MoreTab(p: { a: Actions }): JSX.Element {
  const [list, setList] = createSignal<null | 'export'>(null), [sure, setSure] = createSignal(false);
  const clear = () => { if (!sure()) { setSure(true); setTimeout(() => setSure(false), 5000); return; } setSure(false); void clearAutosave().then(() => toast('Cleared. The open model is saved again after your next change.', 6000)); };
  const dialog = (d: NonNullable<typeof ui.dialog>) => () => setUi('dialog', d), web = (u: string) => () => window.open(u, '_blank', 'noopener'), doc = 'https://github.com/hse95/nodal/blob/main/docs/';
  return <div class="ph-page">
    <h2>More</h2>
    <Show when={!installed()}><InstallCard /></Show>
    <h3 class="ph-h">This project</h3>
    <div class="ph-list pad"><label class="ph-text"><span>Name</span><input type="text" enterkeyhint="done" value={project.name} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} onChange={e => { const v = e.currentTarget.value; mutate(q => { q.name = v; }, { run: false }); }} /></label>
      <label class="ph-text"><span>Notes</span><textarea rows="3" value={project.description ?? ''} onChange={e => { const v = e.currentTarget.value; mutate(q => { q.description = v; }, { run: false }); }} /></label></div>
    <div class="ph-list">
      <Item icon="share" label="Share a link" note="The model travels inside the link" onClick={() => void shareModel()} />
      <Item icon="page" label="Calculation report" note="Model, loads, results and checks as a PDF" go onClick={dialog('report')} />
      <Item icon="save" label="Save to a file" note="Opens on any computer in Nodal" onClick={saveProjectFile} />
      <Item icon="folder" label="Open a file" onClick={p.a.openFile} />
      <Item icon="image" label="Save a picture of the 3D view" onClick={savePicture} />
      <Item icon="box" label="Export or import geometry" go onClick={() => setList('export')} />
      <Item icon="save" label="Export to OpenSees" note="The structural model as a Python script" onClick={() => p.a.exportAs('opensees')} />
    </div>
    <h3 class="ph-h">Settings</h3>
    <div class="ph-list">
      <label class="ph-row line"><span>Units</span><select value={project.units} aria-label="Units" onChange={e => { const v = e.currentTarget.value as 'SI' | 'US'; mutate(q => { q.units = v; }); }}><option value="SI">kN, m, MPa</option><option value="US">kip, ft, ksi</option></select></label>
      <label class="ph-row line"><span>Dark theme</span><input type="checkbox" class="ph-switch" role="switch" checked={ui.theme === 'dark'} onChange={e => p.a.setTheme(e.currentTarget.checked ? 'dark' : 'light')} /></label>
      <label class="ph-row line"><span>Text size</span><select value={ui.textScale} aria-label="Text size" onChange={e => setTextScale(Number(e.currentTarget.value))}><For each={TEXT_SCALES}>{([v, name]) => <option value={v}>{name}</option>}</For></select></label>
      <label class="ph-row line"><span>3D view</span><select value={ui.display} aria-label="Display style" onChange={e => setUi('display', e.currentTarget.value as 'shaded')}><option value="shaded">Realistic</option><option value="lines">Lines</option><option value="wireframe">Wireframe</option><option value="ghosted">See-through</option></select></label>
      <label class="ph-row line"><span>Shadows</span><input type="checkbox" class="ph-switch" role="switch" checked={ui.shadows} onChange={e => { const v = e.currentTarget.checked; setUi('shadows', v); try { localStorage.setItem('nodal.shadows', v ? '1' : '0'); } catch { /* storage unavailable */ } }} /></label>
    </div>
    <p class="ph-foot">Changing units changes how the numbers in the model are read; it does not convert them.</p>
    <h3 class="ph-h">Help</h3>
    <div class="ph-list">
      <Item icon="help" label="User guide" go onClick={web(doc + 'user-guide.md')} />
      <Item icon="shield" label="Verification" note="111 benchmarks, solved on this phone" go onClick={dialog('verification')} />
      <Item icon="shield" label="Compared with experiments" note="Laboratory tests, Nodal and OpenSees" go onClick={dialog('experiments')} />
      <Item icon="page" label="Theory manual" go onClick={web(doc + 'theory-manual.md')} />
      <Item icon="info" label="About Nodal" value={p.a.version} go onClick={dialog('about')} />
    </div>
    <div class="ph-list"><Item icon="trash" danger label={sure() ? 'Tap again to clear' : 'Clear what is saved on this phone'} note="The open model stays until you close Nodal" onClick={clear} /></div>
    <Show when={list() === 'export'}><Popup tall label="Export or import geometry" title="Geometry" onClose={() => setList(null)}>
      <h3 class="ph-h">Export what the 3D view shows</h3>
      <div class="ph-list"><For each={[['stl', 'STL', 'Meshes, for 3D printing'], ['obj', 'OBJ', 'Meshes and curves'], ['gltf', 'glTF', 'For 3D viewers'], ['3dm', '3DM', 'For Rhino'], ['dxf', 'DXF', 'For CAD'], ['svg-view', 'SVG drawing', 'The view as lines, for reports'], ['png-canvas', 'Picture of the graph', 'PNG']]}>{([k, l, d]) => <Item label={l} note={d} onClick={() => { setList(null); p.a.exportAs(k); }} />}</For></div>
      <h3 class="ph-h">Import</h3>
      <div class="ph-list"><Item icon="folder" label="Import geometry" note="STL, OBJ, DXF, 3DM or CSV" onClick={() => { setList(null); p.a.importGeometry(); }} /></div>
    </Popup></Show>
  </div>;
}
