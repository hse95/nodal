/** Examples for the page: bridges of published worked examples, whose sections are known. And four public records, one of each kind, for the tests. */
import type { Known } from './infer';
import { handRecord, readRecord, type BridgeRecord } from './record';
const row = (state: string, county: string, id: string, carries: string, crosses: string, lat: number, lon: number, built: number, load: string, kind: string, type: string, spans: number, L: number, len: number, road: number, deck: number, skew: number, surface: string, cond: string, method: string, inv: number, op: number) => readRecord({ STATE_CODE_001: state, COUNTY_CODE_003: county, STRUCTURE_NUMBER_008: id, FACILITY_CARRIED_007: carries, FEATURES_DESC_006A: crosses, LATDD: lat, LONGDD: lon, YEAR_BUILT_027: built, DESIGN_LOAD_031: load, STRUCTURE_KIND_043A: kind, STRUCTURE_TYPE_043B: type, MAIN_UNIT_SPANS_045: spans, APPR_SPANS_046: 0, MAX_SPAN_LEN_MT_048: L, STRUCTURE_LEN_MT_049: len, ROADWAY_WIDTH_MT_051: road, DECK_WIDTH_MT_052: deck, DEGREES_SKEW_034: skew, SURFACE_TYPE_108A: surface, SUPERSTRUCTURE_COND_059: cond, OPR_RATING_METH_063: method, INV_RATING_METH_065: method, OPERATING_RATING_064: op, INVENTORY_RATING_066: inv });
export const SAMPLES = [
  row('20', '161', '000000000810270', 'RS 1092', 'MCDOWELL CREEK', 39.102406, -96.6437, 1980, '4', '2', '01', 3, 18.2, 46.5, 11, 11.5, 0, '0', '6', '1', 26, 43.5),
  row('19', '065', '000000000000421', 'MAIN ST', 'BRUSH CREEK', 42.752369, -91.676731, 2019, 'A', '5', '02', 1, 30.5, 31.4, 9.1, 10.1, 15, '1', '8', '8', 39.5, 61.2),
  row('39', '001', '0100226', 'SR 32', 'OHIO BRUSH CREEK', 38.936272, -83.468122, 1978, '5', '4', '02', 3, 38.4, 97.7, 12.3, 12.3, 0, '6', '7', '8', 29.2, 35.6),
  row('53', '053', '000000HA0000000', 'SR 706', 'COPPER CREEK', 46.754164, -121.9614, 1922, '4', '1', '04', 1, 6.7, 7.9, 7.6, 8.2, 0, '6', '6', '8', 24.9, 32.4),
];

const BASE = { lat: 0, lon: 0, skew: 0, condition: 7, surface: '0' };
/** Every value from the example named; only the year is a guess where the example gives none, and it changes nothing once all values are given. */
export const EXAMPLES: { title: string; record: BridgeRecord; known: Known }[] = [
  { title: 'Slab', record: handRecord({ ...BASE, name: 'Slab bridge, Wisconsin DOT example E45', form: 'concrete slab', continuous: true, spans: [38, 51, 38], width: 42.5, roadway: 40, skew: 6, built: 2010, load: 'HL-93' }), known: { depth: 17, haunchDepth: 28, haunchLength: 8, fc: 4, fy: 60, bottom: [1.71, 2, 1.71], top: [1.88, 1.88], cover: 2.06, coverTop: 2.5, overlay: 0, barrier: 510 } },
  { title: 'Prestressed girder', record: handRecord({ ...BASE, name: 'Prestressed bridge, Georgia DOT example', form: 'prestressed girder', continuous: false, spans: [66.81], width: 41, roadway: 38, built: 1990, load: 'HS20' }), known: { girder: 'AASHTO III', Aps: 4.676, strandY: 7.68, strandEnd: 9.42, fcGirder: 6, fpu: 270, fpe: 157.5, stirrups: [0.62, 11], count: 5, spacing: 9, deckDepth: 9, fc: 3.5, overlay: 0, barrier: 450 } },
  { title: 'Steel girder', record: handRecord({ ...BASE, name: 'Steel bridge, NSBA example 2B', form: 'steel girder', continuous: true, spans: [90, 90], width: 37, roadway: 34, built: 2015, load: 'HL-93' }), known: { girder: 'W40X249', Fy: 50, composite: 1, brace: 15, count: 4, spacing: 10, deckDepth: 8, fc: 4, overlay: 21, barrier: 520 } },
  { title: 'T-beam', record: handRecord({ ...BASE, name: 'T-beam bridge, Georgia DOT example', form: 'concrete T-beam', continuous: false, spans: [39], width: 32.3, roadway: 25.7, built: 1960, load: 'H15' }), known: { depth: 30.5, web: 18, AsBottom: 12.48, cover: 3.91, stirrups: [0.4, 12], fc: 2.5, fy: 40, count: 5, spacing: 7.17, deckDepth: 6, overlay: 0, barrier: 0 } },
];
