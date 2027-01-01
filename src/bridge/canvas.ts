/** A rated bridge as an ordinary Nodal file: one component for each step, with every value in sight. Opening the file gives the same bridge and the same rating. */
import { BLUE, GB } from '../examples';
import { tidy } from '../ui/untangle';
import type { ProjectFile } from '../core/types';
import type { BridgeValue } from '../components/bridges';
import { bridgeName, formOf, readRecord, STATE_NAMES } from './record';
import { official, type Observation, type Rated } from './rating';
import type { Known } from './infer';

/** Which port of Bridge Inputs holds a value, for each kind of bridge. */
const PORT: Record<string, string> = { bottom: 'Bottom Steel', Aps: 'Bottom Steel', AsBottom: 'Bottom Steel', top: 'Top Steel', AsTop: 'Top Steel', depth: 'Depth', fc: 'Concrete', fy: 'Yield Stress', Fy: 'Yield Stress', girder: 'Girder', spacing: 'Spacing', count: 'Girders', reserve: 'Reserve' };
/** Every step of a rating as a component of its own, after the record: reserve, inputs, model, loads, capacity, rating factor, and the truck beyond it. */
function chain(g: GB, inputs: Record<string, any> = {}, similar = false): void {
  g.n('practice', 'bridge.practice', 2, -6); if (similar) g.n('similar', 'bridge.similar', 2, 6); g.n('inputs', 'bridge.inputs', 4, 0, inputs); g.n('why', 'param.panel', 6, -8, { label: 'Inputs and reasons' }); g.n('model', 'bridge.model', 10, -8); g.n('static', 'fe.static', 12, -8); g.n('view', 'fe.view', 14, -8);
  g.w('record', 'practice', 0, 'Record').w('record', 'inputs', 'Record', 'Record').w('inputs', 'why', 0, 'Inputs').w('inputs', 'model', 'Bridge').w('model', 'static', 0).w('static', 'view', 0);
  if (inputs.consts?.Reserve === undefined) g.w('practice', 'inputs', 'Reserve', 'Reserve'); if (similar) { g.w('record', 'similar', 'Record', 'Record').w('similar', 'inputs', 'Range', 'Range'); g.n('others', 'param.panel', 4, 14, { label: 'Similar bridges' }); g.w('similar', 'others', 0, 'Table'); }
  for (const [k, method, load, y] of [['lfr', 'LFR', 'HS20', 0], ['lrfr', 'LRFR', 'HL-93', 11]] as const) {
    g.n(`${k}Load`, 'bridge.effects', 7, y, { label: `Load Effects, ${load}`, consts: { Method: method } }); g.n(`${k}Cap`, 'bridge.capacity', 7, y + 6, { label: `Capacity, ${load}`, consts: { Method: method } }); g.n(k, 'bridge.factor', 10, y + 2, { label: `Rating Factor, ${load}` }); g.n(`${k}Table`, 'param.panel', 12, y + 1, { label: `Rating, ${load}` });
    g.w('inputs', k, 'Range', 'Range').w('inputs', `${k}Load`, 'Bridge').w('inputs', `${k}Cap`, 'Bridge').w(`${k}Cap`, k, 'Capacity', 'Capacity').w(`${k}Load`, k, 'Dead', 'Dead').w(`${k}Load`, k, 'Live', 'Live').w(`${k}Load`, k, 'Live Factor', 'Live Factor').w(`${k}Load`, k, 'Live Factor Op', 'Live Factor Op').w(`${k}Load`, k, 'Section', 'Section').w(k, `${k}Table`, 0, 'Table');
  }
  g.n('limit', 'bridge.limit', 7, 24); g.n('curve', 'disp.plot', 10, 27, { label: 'Truck [tons] and deflection [in]' }); g.w('inputs', 'limit', 'Bridge').w('limit', 'curve', 'X', 'Deflection').w('limit', 'curve', 'Y', 'Truck');
}
/** The same canvas for a bridge that is still to be found: the user or Claude only fills in which one. */
export function bridgeTemplate(): ProjectFile { const g = new GB('Bridge rating', 'Load rating of a US bridge, step by step.', 'US'); g.n('record', 'bridge.find', 0, 0, { consts: {} }); chain(g, {}, true); g.p.graph.nodes.find(n => n.type === 'bridge.limit')!.enabled = false; g.n('official', 'bridge.official', 10, 20); g.n('compared', 'param.panel', 12, 20, { label: 'Calculated and official' }); g.w('lfr', 'official', 'Inventory', 'Likely Inventory').w('lfr', 'official', 'Operating', 'Likely Operating').w('record', 'official', 'Official', 'Official').w('official', 'compared', 0, 'Table'); g.group('Write the bridge here: road, river and state, coordinates or number', ['record'], BLUE); tidy(g.p); return g.p; }
export function bridgeProject(q: Rated, known: Known, seen: Observation[]): ProjectFile {
  const r = q.record, name = bridgeName(r), f = formOf(r), g = new GB(name, `Load rating of ${name}, step by step. Rating ID ${q.fingerprint}. Open Bridge Rating to see it in its surroundings.`, 'US'), r2 = (x: number) => Math.round(x * 100) / 100, slab = f.form === 'concrete slab';
  const spans = f.continuous ? q.inferred.bridge.spans : Array.from({ length: r.spans }, () => r.maxSpan), own = { ...known } as Record<string, any>; delete own.from; if (own.spans) delete own.spans;
  const consts: Record<string, any> = {}, other: string[] = []; for (const [k, v] of Object.entries(own)) { if (v === undefined) continue; if (k === 'range') { consts.Range = v; continue; } const p = k === 'depth' && !slab && f.form !== 'concrete T-beam' ? '' : PORT[k]; if (p) consts[p] = ['Bottom Steel', 'Top Steel'].includes(p) ? (Array.isArray(v) ? v : [v]) : v; else other.push(`${k} = ${Array.isArray(v) ? v.join(', ') : v}`); } if (other.length) consts.Other = other;
  g.n('record', 'bridge.record', 0, 0, { consts: { Name: name, Latitude: r.lat, Longitude: r.lon, Type: f.form, Continuous: f.continuous, Spans: spans, Width: r.deck, Roadway: r.roadway, Skew: r.skew, Built: r.rebuilt > r.built ? r.rebuilt : r.built, 'Design Load': r.load ?? '', Condition: r.condition.superstructure ?? -1, Surface: ({ 0: 'none', 6: 'bituminous', 8: 'gravel' } as Record<string, string>)[r.surface] ?? r.surface, Number: r.id.replace(/^0+/, ''), State: STATE_NAMES[r.state] ?? '' } })
  chain(g, { consts, state: { from: known.from ?? {}, seen } });
  const o = official(q); if (o) { const by = o.calc.method === 'LRFR' ? 'lrfr' : 'lfr'; g.n('official', 'bridge.official', 10, 22, { consts: { 'Official Inventory': r2(o.inventory), ...(o.operating ? { 'Official Operating': r2(o.operating) } : {}) } }); g.n('compared', 'param.panel', 12, 22, { label: 'Calculated and official' }); g.w(by, 'official', 'Inventory', 'Likely Inventory').w(by, 'official', 'Operating', 'Likely Operating').w('official', 'compared', 0, 'Table'); }
  tidy(g.p); return g.p;
}
/** The bridge on a canvas: the value that leaves the first Bridge Inputs; null when there is none. */
export function bridgeOnCanvas(p: ProjectFile, output: (id: string) => unknown): BridgeValue | null { for (const n of p.graph.nodes) if (n.type === 'bridge.inputs') { const b = output(n.id) as BridgeValue | undefined; if (b?.k !== 'bridge') continue; const full = p.graph.nodes.filter(m => m.type === 'bridge.find' && m.state.found).map(m => readRecord(m.state.found.attributes)).find(r => r.id === b.record.id && r.state === b.record.state); return full ? { ...b, record: full } : b; } return null; }
