/**
 * Bridge records of the National Bridge Inventory (NBI), as the U.S. Department of Transportation publishes them.
 * Reading a record is a fixed translation of codes; units are converted to US customary here and nowhere else.
 */
import type { OldLoad } from './slab';

/** The public feature service (Bureau of Transportation Statistics, National Transportation Atlas Database). */
export const NBI_URL = 'https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_National_Bridge_Inventory/FeatureServer/0/query';
const FIELDS = ['STATE_CODE_001', 'COUNTY_CODE_003', 'STRUCTURE_NUMBER_008', 'FEATURES_DESC_006A', 'FACILITY_CARRIED_007', 'LOCATION_009', 'LATDD', 'LONGDD', 'YEAR_BUILT_027', 'YEAR_RECONSTRUCTED_106', 'TRAFFIC_LANES_ON_028A', 'ADT_029', 'YEAR_ADT_030', 'PERCENT_ADT_TRUCK_109', 'DESIGN_LOAD_031', 'DEGREES_SKEW_034',
  'OPEN_CLOSED_POSTED_041', 'STRUCTURE_KIND_043A', 'STRUCTURE_TYPE_043B', 'MAIN_UNIT_SPANS_045', 'APPR_SPANS_046', 'MAX_SPAN_LEN_MT_048', 'STRUCTURE_LEN_MT_049', 'ROADWAY_WIDTH_MT_051', 'DECK_WIDTH_MT_052', 'DECK_STRUCTURE_TYPE_107', 'DECK_COND_058', 'SUPERSTRUCTURE_COND_059', 'SUBSTRUCTURE_COND_060', 'CULVERT_COND_062',
  'OPR_RATING_METH_063', 'OPERATING_RATING_064', 'INV_RATING_METH_065', 'INVENTORY_RATING_066', 'POSTING_EVAL_070', 'DATE_OF_INSPECT_090', 'SURFACE_TYPE_108A', 'OWNER_022'];
export const recordFields = FIELDS.join(',');

export interface BridgeRecord {
  id: string; state: string; county: string; carries: string; crosses: string; location: string; lat: number; lon: number;
  built: number; rebuilt: number; lanes: number; adt: number; adtYear: number; trucks: number;
  /** NBI item 31 as it stands, and the live load it stands for (null: unknown or not covered). */
  loadCode: string; load: OldLoad | 'HL-93' | null;
  skew: number; kind: string; type: string; spans: number; approachSpans: number;
  /** ft */
  maxSpan: number; length: number; roadway: number; deck: number;
  condition: { deck: number | null; superstructure: number | null; substructure: number | null };
  /** Item 107: 1 and 2 are concrete; empty when it is not known. */ deckType?: string;
  /** Item 22, the agency that owns it */ owner?: string; surface: string; posted: string; postingEval: string; inspected: string;
  /** Ratings as recorded: the method, and metric tons of the HS20 (MS18) truck or, for factors, the rating factor. */
  rating: { method: string; inventory: number | null; operating: number | null; tons: boolean };
  raw: Record<string, unknown>;
  /** Public record, or entered by hand (then the spans are given one by one). */
  source: 'nbi' | 'hand'; spanList?: number[]; name?: string;
  /** What warns against trusting a calculated rating: see `alertsOf`. */ alerts?: string[];
  /** The method by which bridges like this one are rated officially; the estimates were tested with it. */ by?: 'LFR' | 'LRFR';
}
const STATUS: Record<string, string> = { K: 'This bridge is on record as closed to traffic.', P: 'A load limit is posted at this bridge.', R: 'This bridge is posted for another restriction.', B: 'A load limit is recommended for this bridge but not in place.', D: 'Without temporary supports this bridge would be posted or closed.', E: 'A temporary structure carries the traffic at this bridge.', G: 'This bridge is not open to traffic yet.' };
const STATE = ['failed', 'about to fail', 'critical', 'serious', 'poor'];
/** Warnings from the record: closed or posted (items 41 and 70), and parts in poor condition or worse (items 58 to 60). They never change a number, only how far it may be trusted. */
export function alertsOf(r: BridgeRecord): string[] {
  const c = r.condition, out = STATUS[r.posted] ? [STATUS[r.posted]] : []; if (/^[0-4]$/.test(r.postingEval) && !['K', 'P'].includes(r.posted)) out.push('The public record says that this bridge needs a load limit.');
  for (const [part, x] of [['superstructure', c.superstructure], ['deck', c.deck], ['substructure', c.substructure]] as const) if (x !== null && x <= 4) out.push(`The ${part} is in ${['failed', 'about to fail'][x] ? `the worst state (${STATE[x]})` : `${STATE[x]} condition`}, ${x} of 9. Damage is not in the calculation.`);
  return out;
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
    loadCode: s('DESIGN_LOAD_031'), load: LOADS[s('DESIGN_LOAD_031')] ?? null, skew: n('DEGREES_SKEW_034') === 99 ? 0 : Math.abs(n('DEGREES_SKEW_034')), kind: s('STRUCTURE_KIND_043A'), type: s('STRUCTURE_TYPE_043B').padStart(2, '0'), spans: n('MAIN_UNIT_SPANS_045'), approachSpans: n('APPR_SPANS_046'),
    maxSpan: r2(n('MAX_SPAN_LEN_MT_048') * M), length: r2(n('STRUCTURE_LEN_MT_049') * M), roadway: r2(n('ROADWAY_WIDTH_MT_051') * M), deck: r2((n('DECK_WIDTH_MT_052') || n('ROADWAY_WIDTH_MT_051')) * M),
    condition: { deck: c('DECK_COND_058'), superstructure: c('SUPERSTRUCTURE_COND_059'), substructure: c('SUBSTRUCTURE_COND_060') }, surface: s('SURFACE_TYPE_108A'), owner: s('OWNER_022').replace(/^0+/, ''), deckType: s('DECK_STRUCTURE_TYPE_107'), posted: s('OPEN_CLOSED_POSTED_041'), postingEval: s('POSTING_EVAL_070'), inspected: s('DATE_OF_INSPECT_090'),
    rating: { method, inventory: value(inv), operating: value(op), tons: !FACTOR.has(method) || Number(op) > 5 }, raw: a, source: 'nbi',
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

// ---- a bridge that is in no record
export const FORMS = ['concrete slab', 'concrete T-beam', 'prestressed girder', 'steel girder'] as const;
export type Form = (typeof FORMS)[number];
export interface HandBridge { name: string; lat: number; lon: number; form: Form; continuous: boolean; spans: number[]; width: number; roadway: number; skew: number; built: number; load: string; condition: number; surface: string; inventory?: number; operating?: number }
/** A bridge described by someone, in the same form as a public record. Lengths in ft; official ratings, if known, in US tons of the HS20 truck. */
export function handRecord(h: HandBridge): BridgeRecord {
  const i = FORMS.findIndex(f => f.toLowerCase() === String(h.form).trim().toLowerCase()); if (i < 0) throw new Error(`Type must be one of: ${FORMS.join(', ')}.`); if (!h.spans.length || h.spans.some(s => !(s > 0))) throw new Error('Give the length of every span.'); if (!(h.width > 0)) throw new Error('Give the width of the deck.');
  const within = (name: string, x: number, lo: number, hi: number, unit: string) => { if (!(x >= lo && x <= hi)) throw new Error(`${name} must lie between ${lo} and ${hi}${unit}. Check the value and its unit.`); };
  h.spans.forEach(s => within('A span', s, 5, 400, ' ft')); within('The width of the deck', h.width, 8, 250, ' ft'); if (h.roadway) within('The width between the curbs', h.roadway, 8, h.width, ' ft, not more than the deck'); within('The skew', Math.abs(h.skew || 0), 0, 75, '°'); within('The year', h.built, 1800, 2100, ''); within('The condition', h.condition, -1, 9, '');
  const load = (h.load || '').toUpperCase().replace(/\s|-44/g, '').replace('HL93', 'HL-93'), known = Object.values(LOADS).includes(load as OldLoad), c = h.continuous && h.spans.length > 1; if (load && !known) throw new Error('Design load must be H10, H15, HS15, H20, HS20, HS25 or HL-93, or empty when it is not known.');
  return { id: '', state: '', county: '', carries: '', crosses: '', location: '', name: h.name || 'Bridge', lat: h.lat, lon: h.lon, built: h.built, rebuilt: 0, lanes: 0, adt: 0, adtYear: 0, trucks: 0, loadCode: '', load: load ? (load as OldLoad) : null, skew: Math.abs(h.skew || 0), kind: ['1', '1', '5', '3'][i] === '1' ? (c ? '2' : '1') : i === 2 ? (c ? '6' : '5') : c ? '4' : '3', type: ['01', '04', '02', '02'][i],
    spans: h.spans.length, approachSpans: 0, maxSpan: Math.max(...h.spans), length: r2(h.spans.reduce((a, b) => a + b, 0)), roadway: h.roadway || h.width, deck: h.width, condition: { deck: null, superstructure: h.condition >= 0 ? h.condition : null, substructure: null }, surface: h.surface || '0', posted: '', postingEval: '', inspected: '',
    rating: { method: '', inventory: h.inventory ? h.inventory * 0.90718474 : null, operating: h.operating ? h.operating * 0.90718474 : null, tons: true }, raw: {}, source: 'hand', spanList: h.spans };
}
export const formOf = (r: BridgeRecord): { form: Form; continuous: boolean } => ({ form: r.type === '01' ? FORMS[0] : ['1', '2'].includes(r.kind) ? FORMS[1] : ['5', '6'].includes(r.kind) ? FORMS[2] : FORMS[3], continuous: ['2', '4', '6'].includes(r.kind) });
/** The name by which the page, the report and the file call a bridge. */
export function bridgeName(r: BridgeRecord): string { if (r.name) return r.name; const low = (t: string) => t.toLowerCase().replace(/(^|[\s(])\w/g, c => c.toUpperCase()).replace(/\bMc(\w)/g, (_, c) => 'Mc' + c.toUpperCase()); return r.crosses ? `${low(r.crosses)} bridge` : `Bridge ${r.id.replace(/^0+/, '')}`; }

// ---- finding a bridge
/** "39.10, -96.64", a map link that holds such a pair, or the number of a bridge. Anything else is read as words. */
export function readPlace(t: string): { lat: number; lon: number } | { id: string; state?: string } | null {
  const m = t.match(/@?(-?\d{1,2}\.\d{2,})\s*[,/ ]\s*(-?\d{1,3}\.\d{2,})/) ?? t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/); if (m) return { lat: Number(m[1]), lon: Number(m[2]) };
  const id = t.trim(); if (/^[0-9A-Z.-]{4,15}$/i.test(id) && /\d{3}/.test(id)) return { id };
  // "NBI 750080" or "number 0100226" inside a sentence, or five digits and more next to the name of a state
  const n = /\b(?:nbi|number|no\.?|structure|bridge|#)\s*(?:number|no\.?|#|id)?\s*:?\s*#?([0-9][0-9A-Z.-]{2,14})\b/i.exec(t) ?? /\b(\d{5,15})\b/.exec(t); if (!n || !/\d{3}/.test(n[1])) return null; const state = readWords(`QQ ${t.replace(n[0], ' ')}`)?.state; return { id: n[1].replace(/[.-]+$/, ''), ...(state ? { state } : {}) };
}
const STATES: Record<string, string> = { alabama: '01', alaska: '02', arizona: '04', arkansas: '05', california: '06', colorado: '08', connecticut: '09', delaware: '10', 'district of columbia': '11', florida: '12', georgia: '13', hawaii: '15', idaho: '16', illinois: '17', indiana: '18', iowa: '19', kansas: '20', kentucky: '21', louisiana: '22', maine: '23', maryland: '24', massachusetts: '25', michigan: '26', minnesota: '27', mississippi: '28', missouri: '29', montana: '30', nebraska: '31', nevada: '32', 'new hampshire': '33', 'new jersey': '34', 'new mexico': '35', 'new york': '36', 'north carolina': '37', 'north dakota': '38', ohio: '39', oklahoma: '40', oregon: '41', pennsylvania: '42', 'rhode island': '44', 'south carolina': '45', 'south dakota': '46', tennessee: '47', texas: '48', utah: '49', vermont: '50', virginia: '51', washington: '53', 'west virginia': '54', wisconsin: '55', wyoming: '56', 'puerto rico': '72' };
const ABBR: Record<string, string> = { AL: '01', AK: '02', AZ: '04', AR: '05', CA: '06', CO: '08', CT: '09', DE: '10', DC: '11', FL: '12', GA: '13', HI: '15', ID: '16', IL: '17', IN: '18', IA: '19', KS: '20', KY: '21', LA: '22', ME: '23', MD: '24', MA: '25', MI: '26', MN: '27', MS: '28', MO: '29', MT: '30', NE: '31', NV: '32', NH: '33', NJ: '34', NM: '35', NY: '36', NC: '37', ND: '38', OH: '39', OK: '40', OR: '41', PA: '42', RI: '44', SC: '45', SD: '46', TN: '47', TX: '48', UT: '49', VT: '50', VA: '51', WA: '53', WV: '54', WI: '55', WY: '56', PR: '72' };
export const STATE_NAMES: Record<string, string> = Object.fromEntries(Object.entries(STATES).map(([n, c]) => [c, n.replace(/(^| )\w/g, x => x.toUpperCase()).replace(' Of ', ' of ')]));
const SKIP = new Set(['BRIDGE', 'THE', 'OVER', 'ON', 'IN', 'AT', 'NEAR', 'OF', 'AND', 'ROAD', 'STREET', 'HIGHWAY', 'CARRYING', 'CROSSING', 'USA', 'UNITED', 'STATES', 'STATE', 'A', 'TO', 'WITH', 'THAT', 'IS', 'MY', 'THIS', 'NBI', 'RD', 'AVE', 'AVENUE', 'BY', 'COUNTY', 'CITY', 'NORTH', 'SOUTH', 'EAST', 'WEST', 'MILE', 'MILES', 'X1']);
/** "McDowell Creek, Kansas" or "Main St over Brush Creek in Iowa": the state and the words to look for in the names of the road, the river and the place. */
export function readWords(text: string): { state: string | null; words: string[] } | null {
  let t = ` ${text.replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()} `, state: string | null = null;
  { const m = / ([A-Z]{2}) $/.exec(t); if (m && ABBR[m[1]]) { state = ABBR[m[1]]; t = t.slice(0, m.index) + ' '; } }
  if (!state) for (const n of Object.keys(STATES).sort((a, b) => b.length - a.length)) { const i = t.toLowerCase().lastIndexOf(` ${n} `); if (i >= 0 && !/^ (creek|river|st|street|ave|avenue|road|rd)\b/i.test(t.slice(i + n.length + 1))) { state = STATES[n]; t = t.slice(0, i) + ' ' + t.slice(i + n.length + 2); break; } }
  t = t.replace(/ [\p{L}]+ county /giu, ' '); const words = t.toUpperCase().split(' ').filter(w => w.length > 1 && !SKIP.has(w)).slice(0, 6); return words.length ? { state, words } : null;
}
/** The condition that finds these words, all of them, in the names of a record. */
export const wordsWhere = (q: { state: string | null; words: string[] }): string => [...(q.state ? [`STATE_CODE_001='${q.state}'`] : []), ...q.words.map(w => `(FEATURES_DESC_006A LIKE '%${w}%' OR FACILITY_CARRIED_007 LIKE '%${w}%' OR LOCATION_009 LIKE '%${w}%')`)].join(' AND ');
