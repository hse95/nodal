/** Shared by the import tests: files of tests/fixtures/import, and the way from a file to a solved graph. */
import { readFileSync } from 'node:fs';
import '../src/components';
import { emptyProject, Engine } from '../src/core/graph';
import type { ProjectFile } from '../src/core/types';
import { convert, defaultOptions } from '../src/io/import/convert';
import { toGraph } from '../src/io/import/graph';
import { readModel } from '../src/io/import/read';
import type { Converted, ImportOptions, RawModel } from '../src/io/import/types';

export const bytes = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer as ArrayBuffer;
export const fixture = (name: string): string => readFileSync(new URL(`./fixtures/import/${name}`, import.meta.url), 'utf8');
export const read = (name: string, text = fixture(name)): Promise<RawModel> => readModel(name, bytes(text));
export const take = (raw: RawModel, o: Partial<ImportOptions> = {}): Converted => convert(raw, { ...defaultOptions(raw), ...o });
/** Components of the import, run by the engine. */
export async function run(c: Converted, units: 'SI' | 'US' = 'SI') {
  const g = toGraph(c, units), e = new Engine(), p: ProjectFile = { ...emptyProject(), units, graph: g.graph }; await e.run(p);
  const out = (type: string, port = 0, label?: string): any[] => { const n = g.graph.nodes.find(x => x.type === type && (!label || x.label === label)); return n ? e.outputs(n.id)[port]?.allItems() ?? [] : []; };
  return { ...g, e, p, out, errors: g.graph.nodes.filter(n => e.status(n.id).state === 'error').map(n => `${n.label}: ${e.status(n.id).messages.join('; ')}`), of: (type: string) => g.graph.nodes.filter(n => n.type === type) };
}
