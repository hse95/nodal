/** A rated bridge as an ordinary Nodal file: one component for each step, with every value in sight. Opening the file gives the same bridge and the same rating. */
import { GB } from '../examples';
import { tidy } from '../ui/untangle';
import type { ProjectFile } from '../core/types';
import type { BridgeValue } from '../components/bridges';
import { bridgeName, formOf, STATE_NAMES } from './record';
import { official, type Observation, type Rated } from './rating';
import type { Known } from './infer';

/** Which port of Bridge Inputs holds a value, for each kind of bridge. */
const PORT: Record<string, string> = { bottom: 'Bottom Steel', Aps: 'Bottom Steel', AsBottom: 'Bottom Steel', top: 'Top Steel', AsTop: 'Top Steel', depth: 'Depth', fc: 'Concrete', fy: 'Yield Stress', Fy: 'Yield Stress', girder: 'Girder', spacing: 'Spacing', count: 'Girders' };
export function bridgeProject(q: Rated, known: Known, seen: Observation[]): ProjectFile {
  const r = q.record, name = bridgeName(r), f = formOf(r), g = new GB(name, `Load rating of ${name}, step by step. Rating ID ${q.fingerprint}. Open Bridge Rating to see it in its surroundings.`, 'US'), r2 = (x: number) => Math.round(x * 100) / 100, slab = f.form === 'concrete slab';
  const spans = f.continuous ? q.inferred.bridge.spans : Array.from({ length: r.spans }, () => r.maxSpan), own = { ...known } as Record<string, any>; delete own.from; if (own.spans) delete own.spans;
  const consts: Record<string, any> = {}, other: string[] = []; for (const [k, v] of Object.entries(own)) { if (v === undefined) continue; const p = k === 'depth' && !slab && f.form !== 'concrete T-beam' ? '' : PORT[k]; if (p) consts[p] = ['Bottom Steel', 'Top Steel'].includes(p) ? (Array.isArray(v) ? v : [v]) : v; else other.push(`${k} = ${Array.isArray(v) ? v.join(', ') : v}`); } if (other.length) consts.Other = other;
  g.n('record', 'bridge.record', 0, 0, { consts: { Name: name, Latitude: r.lat, Longitude: r.lon, Type: f.form, Continuous: f.continuous, Spans: spans, Width: r.deck, Roadway: r.roadway, Skew: r.skew, Built: r.rebuilt > r.built ? r.rebuilt : r.built, 'Design Load': r.load ?? '', Condition: r.condition.superstructure ?? -1, Surface: ({ 0: 'none', 6: 'bituminous', 8: 'gravel' } as Record<string, string>)[r.surface] ?? r.surface, Number: r.id.replace(/^0+/, ''), State: STATE_NAMES[r.state] ?? '' } })
  g.n('inputs', 'bridge.inputs', 2, 0, { consts, state: { from: known.from ?? {}, seen } }); g.n('why', 'param.panel', 4, 0, { label: 'Inputs and reasons' }); g.n('model', 'bridge.model', 2, 9); g.n('static', 'fe.static', 4, 9); g.n('view', 'fe.view', 6, 9);
  g.n('lfr', 'bridge.rating', 4, 4, { label: 'Load Rating, HS20', consts: { Method: 'LFR' } }); g.n('lrfr', 'bridge.rating', 4, 14, { label: 'Load Rating, HL-93', consts: { Method: 'LRFR' } }); g.n('steps', 'param.panel', 7, 0, { label: 'Step by step, HS20' }); g.n('steps2', 'param.panel', 7, 12, { label: 'Step by step, HL-93' }); g.n('limit', 'bridge.limit', 4, 19); g.n('curve', 'disp.plot', 6, 19, { label: 'Truck [tons] and deflection [in]' });
  g.w('record', 'inputs', 'Record').w('inputs', 'why', 0, 'Inputs').w('inputs', 'model', 'Bridge').w('model', 'static', 0).w('static', 'view', 0).w('inputs', 'lfr', 'Bridge').w('inputs', 'lrfr', 'Bridge').w('lfr', 'steps', 0, 'Steps').w('lrfr', 'steps2', 0, 'Steps').w('inputs', 'limit', 'Bridge').w('limit', 'curve', 'X', 'Deflection').w('limit', 'curve', 'Y', 'Truck');
  const o = official(q); if (o) { const by = o.calc.method === 'LRFR' ? 'lrfr' : 'lfr'; g.n('official', 'bridge.official', 7, 22, { consts: { 'Official Inventory': r2(o.inventory), ...(o.operating ? { 'Official Operating': r2(o.operating) } : {}) } }); g.n('compared', 'param.panel', 9, 22, { label: 'Calculated and official' }); g.w(by, 'official', 'Inventory', 'Inventory').w(by, 'official', 'Operating', 'Operating').w('official', 'compared', 0, 'Table'); }
  tidy(g.p); return g.p;
}
/** The bridge on a canvas: the value that leaves the first Bridge Inputs; null when there is none. */
export function bridgeOnCanvas(p: ProjectFile, output: (id: string) => unknown): BridgeValue | null { for (const n of p.graph.nodes) if (n.type === 'bridge.inputs') { const b = output(n.id) as BridgeValue | undefined; if (b?.k === 'bridge') return b; } return null; }
