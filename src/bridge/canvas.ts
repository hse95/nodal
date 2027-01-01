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
  // One method: that of the official ratings of such bridges, for which the range holds. Write LFR or LRFR into the two Method inputs for the other.
  g.n('load', 'bridge.effects', 7, 0); g.n('cap', 'bridge.capacity', 7, 6); g.n('factor', 'bridge.factor', 10, 2); g.n('table', 'param.panel', 12, 1, { label: 'Rating' });
  g.w('inputs', 'factor', 'Range', 'Range').w('inputs', 'load', 'Bridge').w('inputs', 'cap', 'Bridge').w('inputs', 'load', 'Method', 'Method').w('inputs', 'cap', 'Method', 'Method').w('cap', 'factor', 'Capacity', 'Capacity').w('load', 'factor', 'Dead', 'Dead').w('load', 'factor', 'Live', 'Live').w('load', 'factor', 'Live Factor', 'Live Factor').w('load', 'factor', 'Live Factor Op', 'Live Factor Op').w('load', 'factor', 'Section', 'Section').w('factor', 'table', 0, 'Table');
  g.n('limit', 'bridge.limit', 7, 24); g.n('curve', 'disp.plot', 10, 27, { label: 'Truck [tons] and deflection [in]' }); g.w('inputs', 'limit', 'Bridge').w('limit', 'curve', 'X', 'Deflection').w('limit', 'curve', 'Y', 'Truck');
}
/** The same canvas for a bridge that is still to be found: the user or Claude only fills in which one. */
export function bridgeTemplate(): ProjectFile { const g = new GB('Bridge rating', 'Load rating of a US bridge, step by step.', 'US'); g.n('record', 'bridge.find', 0, 0, { consts: {} }); chain(g, {}, true); g.p.graph.nodes.find(n => n.type === 'bridge.limit')!.enabled = false; g.n('official', 'bridge.official', 10, 20); g.n('compared', 'param.panel', 12, 20, { label: 'Calculated and official' }); g.w('factor', 'official', 'Inventory', 'Likely Inventory').w('factor', 'official', 'Operating', 'Likely Operating').w('record', 'official', 'Official', 'Official').w('official', 'compared', 0, 'Table'); g.group('Write the bridge here: road, river and state, coordinates or number', ['record'], BLUE); tidy(g.p); return g.p; }
export function bridgeProject(q: Rated, known: Known, seen: Observation[]): ProjectFile {
  const r = q.record, name = bridgeName(r), f = formOf(r), g = new GB(name, `Load rating of ${name}, step by step. Rating ID ${q.fingerprint}. Open Bridge Rating to see it in its surroundings.`, 'US'), r2 = (x: number) => Math.round(x * 100) / 100, slab = f.form === 'concrete slab';
  const spans = f.continuous ? q.inferred.bridge.spans : Array.from({ length: r.spans }, () => r.maxSpan), own = { ...known } as Record<string, any>; delete own.from; if (own.spans) delete own.spans;
  const consts: Record<string, any> = {}, other: string[] = []; for (const [k, v] of Object.entries(own)) { if (v === undefined) continue; if (k === 'range') { consts.Range = v; continue; } const p = k === 'depth' && !slab && f.form !== 'concrete T-beam' ? '' : PORT[k]; if (p) consts[p] = ['Bottom Steel', 'Top Steel'].includes(p) ? (Array.isArray(v) ? v : [v]) : v; else other.push(`${k} = ${Array.isArray(v) ? v.join(', ') : v}`); } if (other.length) consts.Other = other;
  g.n('record', 'bridge.record', 0, 0, { consts: { Name: name, Latitude: r.lat, Longitude: r.lon, Type: f.form, Continuous: f.continuous, Spans: spans, Width: r.deck, Roadway: r.roadway, Skew: r.skew, Built: r.rebuilt > r.built ? r.rebuilt : r.built, 'Design Load': r.load ?? '', Condition: r.condition.superstructure ?? -1, Surface: ({ 0: 'none', 6: 'bituminous', 8: 'gravel' } as Record<string, string>)[r.surface] ?? r.surface, Number: r.id.replace(/^0+/, ''), State: STATE_NAMES[r.state] ?? '', Method: q.by, ...(q.alerts.length ? { Warnings: q.alerts } : {}) } })
  chain(g, { consts, state: { from: known.from ?? {}, seen } });
  const o = official(q); if (o) { g.n('official', 'bridge.official', 10, 22, { consts: { 'Official Inventory': r2(o.inventory), ...(o.operating ? { 'Official Operating': r2(o.operating) } : {}) } }); g.n('compared', 'param.panel', 12, 22, { label: 'Calculated and official' }); g.w('factor', 'official', 'Inventory', 'Likely Inventory').w('factor', 'official', 'Operating', 'Likely Operating').w('official', 'compared', 0, 'Table'); }
  tidy(g.p); return g.p;
}
/** The bridge on a canvas: the value that leaves the first Bridge Inputs; null when there is none. */
export function bridgeOnCanvas(p: ProjectFile, output: (id: string) => unknown): BridgeValue | null { for (const n of p.graph.nodes) if (n.type === 'bridge.inputs') { const b = output(n.id) as BridgeValue | undefined; if (b?.k !== 'bridge') continue; const full = p.graph.nodes.filter(m => m.type === 'bridge.find' && m.state.found).map(m => readRecord(m.state.found.attributes)).find(r => r.id === b.record.id && r.state === b.record.state); return full ? { ...b, record: full } : b; } return null; }
