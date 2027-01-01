/**
 * Bridge records of the National Bridge Inventory (NBI), as the U.S. Department of Transportation publishes them.
 * Reading a record is a fixed translation of codes; units are converted to US customary here and nowhere else.
 */
import type { OldLoad } from './slab';

/** The public feature service (Bureau of Transportation Statistics, National Transportation Atlas Database). */
export const NBI_URL = 'https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_National_Bridge_Inventory/FeatureServer/0/query';
const FIELDS = ['STATE_CODE_001', 'COUNTY_CODE_003', 'STRUCTURE_NUMBER_008', 'FEATURES_DESC_006A', 'FACILITY_CARRIED_007', 'LOCATION_009', 'LATDD', 'LONGDD', 'YEAR_BUILT_027', 'YEAR_RECONSTRUCTED_106', 'TRAFFIC_LANES_ON_028A', 'ADT_029', 'YEAR_ADT_030', 'PERCENT_ADT_TRUCK_109', 'DESIGN_LOAD_031', 'DEGREES_SKEW_034',
  'OPEN_CLOSED_POSTED_041', 'STRUCTURE_KIND_043A', 'STRUCTURE_TYPE_043B', 'MAIN_UNIT_SPANS_045', 'APPR_SPANS_046', 'MAX_SPAN_LEN_MT_048', 'STRUCTURE_LEN_MT_049', 'ROADWAY_WIDTH_MT_051', 'DECK_WIDTH_MT_052', 'DECK_COND_058', 'SUPERSTRUCTURE_COND_059', 'SUBSTRUCTURE_COND_060', 'CULVERT_COND_062',
  'OPR_RATING_METH_063', 'OPERATING_RATING_064', 'INV_RATING_METH_065', 'INVENTORY_RATING_066', 'POSTING_EVAL_070', 'DATE_OF_INSPECT_090', 'SURFACE_TYPE_108A'];

export interface BridgeRecord {
  id: string; state: string; county: string; carries: string; crosses: string; location: string; lat: number; lon: number;
  built: number; rebuilt: number; lanes: number; adt: number; adtYear: number; trucks: number;
  /** NBI item 31 as it stands, and the live load it stands for (null: unknown or not covered). */
  loadCode: string; load: OldLoad | 'HL-93' | null;
  skew: number; kind: string; type: string; spans: number; approachSpans: number;
  /** ft */
  maxSpan: number; length: number; roadway: number; deck: number;
  condition: { deck: number | null; superstructure: number | null; substructure: number | null };
  surface: string; posted: string; postingEval: string; inspected: string;
  /** Ratings as recorded: the method, and metric tons of the HS20 (MS18) truck or, for factors, the rating factor. */
  rating: { method: string; inventory: number | null; operating: number | null; tons: boolean };
  raw: Record<string, unknown>;
}
const LOADS: Record<string, OldLoad | 'HL-93'> = { 1: 'H10', 2: 'H15', 3: 'HS15', 4: 'H20', 5: 'HS20', 6: 'HS20', 9: 'HS25', A: 'HL-93', B: 'HL-93' };
export const KINDS: Record<string, string> = { 1: 'concrete', 2: 'continuous concrete', 3: 'steel', 4: 'continuous steel', 5: 'prestressed concrete', 6: 'continuous prestressed concrete', 7: 'timber', 8: 'masonry', 9: 'aluminum or iron', 0: 'other' };
export const TYPES: Record<string, string> = { '01': 'slab', '02': 'stringer or girder', '03': 'girder and floorbeam', '04': 'T-beam', '05': 'box beams', '06': 'box girder', '07': 'frame', '08': 'orthotropic', '09': 'deck truss', '10': 'through truss', '11': 'deck arch', '12': 'through arch', '13': 'suspension', '14': 'cable-stayed', '19': 'culvert', '22': 'channel beam', '00': 'other' };
export const METHODS: Record<string, string> = { 0: 'engineering judgment', 1: 'load factor (LFR)', 2: 'allowable stress (ASR)', 3: 'LRFR, in HS20 tons', 4: 'load test', 5: 'no rating analysis', 6: 'load factor (rating factor)', 7: 'allowable stress (rating factor)', 8: 'LRFR, HL-93 (rating factor)', A: 'assigned, LFD', B: 'assigned, ASD', C: 'assigned, LRFD', D: 'assigned, LFD (factor)', E: 'assigned, ASD (factor)', F: 'assigned, LRFD (factor)' };
const M = 1 / 0.3048, r2 = (x: number) => Math.round(x * 100) / 100;
/** Factors are written in the record as a rating factor for methods 6, 7, 8 and D, E, F. Some states write tons there all the same: a factor above 5 cannot be one. */
const FACTOR = new Set(['6', '7', '8', 'D', 'E', 'F']);

export function readRecord(a: Record<string, any>): BridgeRecord {
  const s = (k: string) => String(a[k] ?? '').trim(), n = (k: string) => { const x = Number(a[k]); return Number.isFinite(x) && a[k] !== null && a[k] !== '' ? x : 0; }, c = (k: string) => (/^[0-9]$/.test(s(k)) ? Number(s(k)) : null);
  const method = s('INV_RATING_METH_065'), inv = a.INVENTORY_RATING_066, op = a.OPERATING_RATING_064, value = (x: unknown) => (x === null || x === undefined || x === '' || !(Number(x) > 0) || Number(x) >= 99 ? null : Number(x));
  return {
    id: s('STRUCTURE_NUMBER_008'), state: s('STATE_CODE_001'), county: s('COUNTY_CODE_003'), carries: s('FACILITY_CARRIED_007').replace(/\s+/g, ' ').replace(/^'|'$/g, ''), crosses: s('FEATURES_DESC_006A').replace(/\s+/g, ' ').replace(/^'|'$/g, ''), location: s('LOCATION_009').replace(/^'|'$/g, ''), lat: n('LATDD'), lon: n('LONGDD'),
    built: n('YEAR_BUILT_027'), rebuilt: n('YEAR_RECONSTRUCTED_106'), lanes: n('TRAFFIC_LANES_ON_028A'), adt: n('ADT_029'), adtYear: n('YEAR_ADT_030'), trucks: n('PERCENT_ADT_TRUCK_109'),
    loadCode: s('DESIGN_LOAD_031'), load: LOADS[s('DESIGN_LOAD_031')] ?? null, skew: n('DEGREES_SKEW_034') === 99 ? 0 : n('DEGREES_SKEW_034'), kind: s('STRUCTURE_KIND_043A'), type: s('STRUCTURE_TYPE_043B').padStart(2, '0'), spans: n('MAIN_UNIT_SPANS_045'), approachSpans: n('APPR_SPANS_046'),
    maxSpan: r2(n('MAX_SPAN_LEN_MT_048') * M), length: r2(n('STRUCTURE_LEN_MT_049') * M), roadway: r2(n('ROADWAY_WIDTH_MT_051') * M), deck: r2((n('DECK_WIDTH_MT_052') || n('ROADWAY_WIDTH_MT_051')) * M),
    condition: { deck: c('DECK_COND_058'), superstructure: c('SUPERSTRUCTURE_COND_059'), substructure: c('SUBSTRUCTURE_COND_060') }, surface: s('SURFACE_TYPE_108A'), posted: s('OPEN_CLOSED_POSTED_041'), postingEval: s('POSTING_EVAL_070'), inspected: s('DATE_OF_INSPECT_090'),
    rating: { method, inventory: value(inv), operating: value(op), tons: !FACTOR.has(method) || Number(op) > 5 }, raw: a,
  };
}
/** The address that asks for the bridges within `radius` meters of a point, or for one bridge by state and number. */
export function recordQuery(q: { lat: number; lon: number; radius: number } | { state: string; id: string } | { where: string; offset?: number }): string {
  const p = new URLSearchParams({ f: 'json', outFields: FIELDS.join(','), returnGeometry: 'false', orderByFields: 'STRUCTURE_NUMBER_008' });
  if ('lat' in q) { p.set('where', '1=1'); p.set('geometry', `${q.lon},${q.lat}`); p.set('geometryType', 'esriGeometryPoint'); p.set('inSR', '4326'); p.set('spatialRel', 'esriSpatialRelIntersects'); p.set('distance', String(q.radius)); p.set('units', 'esriSRUnit_Meter'); p.set('resultRecordCount', '60'); }
  else if ('id' in q) p.set('where', `STATE_CODE_001='${q.state.replace(/[^0-9]/g, '')}' AND STRUCTURE_NUMBER_008 LIKE '%${q.id.replace(/[^0-9A-Za-z .-]/g, '')}%'`);
  else { p.set('where', q.where); if (q.offset) p.set('resultOffset', String(q.offset)); }
  return `${NBI_URL}?${p}`;
}
