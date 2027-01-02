/**
 * The way from a file to the canvas: a reader in a worker of its own (a large file never holds up the page), the file that
 * waits for the import window, and the step that puts the finished model on the canvas as ordinary components.
 */
import { createSignal } from 'solid-js';
import { freeSpot, insertFragment, migrate, openProject, project, setSelection, setUi, toast, ui, undo } from './store';
import { phone, setTab } from './phoneMode';
import { formatOf, refusal } from '../io/import/kinds';
import type { Converted, Format, ImportOptions } from '../io/import/types';
import { frameOf, ImportGraph } from '../io/import/graph';
import ReaderWorker from '../io/import/worker?worker';

export interface RawSummary { format: string; unit: { f: number; label: string; known: boolean }; label?: string; other?: string; lines: number; shells: number; bodies: number; points: number; arcs: number; supports: number }
/** The choices that a file starts with, as in defaultOptions of io/import/convert.ts. */
export const startOptions = (r: RawSummary | null): ImportOptions => ({ tol: 0.001, split: 'meet', arc: 15, standUp: false, toOrigin: true, supports: 'file', as: {}, use: r && (r.bodies || !(r.lines + r.shells)) ? 'geometry' : 'structure' });
/** `readAs`: the kind that the file really is, when it can be read as that. */
export class FileProblem extends Error { constructor(m: string, readonly readAs?: Format) { super(m); } }
/** One open file. `close` ends the worker and frees its memory, also in the middle of reading. */
export class FileReading {
  private worker = new ReaderWorker(); private seq = 0; private wait = new Map<number, { ok: (x: any) => void; no: (e: Error) => void }>(); closed = false;
  raw: RawSummary | null = null;
  constructor(readonly name: string) {
    this.worker.onmessage = (ev: MessageEvent<{ id: number; ok: boolean; error?: string; readAs?: Format; raw?: RawSummary; out?: Converted }>) => { const m = ev.data, w = this.wait.get(m.id); this.wait.delete(m.id); if (m.ok) w?.ok(m.raw ?? m.out); else w?.no(new FileProblem(m.error ?? '', m.readAs)); };
    this.worker.onerror = ev => { ev.preventDefault?.(); const e = new Error('The file could not be read: the browser ran out of memory or stopped the reader. Try a smaller file.'); for (const w of this.wait.values()) w.no(e); this.wait.clear(); };
  }
  private ask<T>(msg: object, move: Transferable[] = []): Promise<T> { return new Promise((ok, no) => { if (this.closed) { no(new Error('The file was closed.')); return; } const id = ++this.seq; this.wait.set(id, { ok, no }); this.worker.postMessage({ id, ...msg }, move); }); }
  async open(file: File, as?: Format): Promise<RawSummary> { const buf = await file.arrayBuffer(); return (this.raw = await this.ask<RawSummary>({ name: file.name, buf, as }, [buf])); }
  convert(options: ImportOptions): Promise<Converted> { return this.ask<Converted>({ options: JSON.parse(JSON.stringify(options)) }); }
  close(): void { this.closed = true; this.worker.terminate(); for (const w of this.wait.values()) w.no(new Error('The file was closed.')); this.wait.clear(); }
}

/** The file that the import window opens with; null shows the window with its drop area. */
export const [importing, setImporting] = createSignal<File | null>(null);
export function startImport(file: File | null = null): void { toast(''); /* an older message would cover the counts beside the button */ setImporting(() => file); setUi('dialog', 'import'); }

/** A file dropped anywhere on the page, or chosen: a Nodal project opens, anything else goes to the import window. */
export async function takeFile(file: File): Promise<void> {
  if (/\.(nodal|json)$/i.test(file.name)) {
    try { const p = migrate(JSON.parse(await file.text())), had = project.graph.nodes.length > 0; openProject(p, had); setUi('dialog', null); toast(`Opened ${file.name}`, 8000, had ? { label: 'Undo', run: () => { toast(''); undo(); } } : null); }
    catch (e) { toast(e instanceof SyntaxError ? 'This is not a Nodal project file.' : (e as Error).message, 7000); }
    return;
  }
  if (/\.(pdf|png|jpe?g|webp|gif)$/i.test(file.name) && !formatOf(file.name)) { toast('Drop a PDF or a picture on the AI Assistant: it can read one with Claude. The import reads models: IFC, DXF, STL, OBJ, 3DM and CSV.', 9000); return; }
  const no = refusal(file.name, file.size, phone()); if (no) { toast(no, 9000); return; }
  startImport(file);
}

/** True when this file, or one of the same name, is on the canvas already. */
export const isImported = (name: string): boolean => project.graph.groups.some(g => g.label === frameOf(name));

/** Puts the components below what is on the canvas, in one undo step. */
export function addImport(g: ImportGraph, name: string): string[] {
  const empty = !project.graph.nodes.length, at = empty ? { x: 60, y: 60 } : freeSpot(), ids = insertFragment(g.graph, at.x, at.y); setSelection([]);
  if (phone()) setTab('model'); else if (ui.layout === 'canvas') setUi('layout', 'split');
  setTimeout(() => window.dispatchEvent(new CustomEvent('nodal:fit', { detail: { all: true } })), 80);
  toast([`Added ${ids.length} component${ids.length === 1 ? '' : 's'} from ${name}.`, ...g.notes].join(' '), 12000, { label: 'Undo', run: () => { toast(''); undo(); } });
  return ids;
}
