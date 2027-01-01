/** Three real bridges of Riley County, Kansas, as the National Bridge Inventory had them in December 2026, so that the page works without a connection. */
import { readRecord } from './record';
const row = (id: string, carries: string, crosses: string, lat: number, lon: number, built: number, load: string, spans: number, L: number, len: number, road: number, deck: number, skew: number, cond: string, op: number, inv: number) => readRecord({ STATE_CODE_001: '20', COUNTY_CODE_003: '161', STRUCTURE_NUMBER_008: id, FACILITY_CARRIED_007: carries, FEATURES_DESC_006A: crosses, LATDD: lat, LONGDD: lon, YEAR_BUILT_027: built, DESIGN_LOAD_031: load, STRUCTURE_KIND_043A: '2', STRUCTURE_TYPE_043B: '01', MAIN_UNIT_SPANS_045: spans, MAX_SPAN_LEN_MT_048: L, STRUCTURE_LEN_MT_049: len, ROADWAY_WIDTH_MT_051: road, DECK_WIDTH_MT_052: deck, DEGREES_SKEW_034: skew, SURFACE_TYPE_108A: '0', SUPERSTRUCTURE_COND_059: cond, OPEN_CLOSED_POSTED_041: 'A', POSTING_EVAL_070: '5', OPR_RATING_METH_063: '1', INV_RATING_METH_065: '1', OPERATING_RATING_064: op, INVENTORY_RATING_066: inv });
export const SAMPLES = [
  row('000000000810270', 'RS 1092 R.4-32.0F', 'MCDOWELL CREEK', 39.102406, -96.6437, 1980, '4', 3, 18.2, 46.5, 11, 11.5, 0, '6', 43.5, 26),
  row('000000000810070', 'RS 130 B.4-17.5F', 'TIMBER CREEK', 39.319989, -96.726283, 2003, '5', 3, 12.8, 36, 8.5, 9.2, 0, '7', 60.9, 36.5),
  row('000000000810360', 'RS 1321 C.0-1.0C', 'STREAM', 39.553086, -96.921211, 1955, '2', 3, 12.1, 32.3, 7.3, 8.7, 0, '7', 38.6, 23.1),
];
