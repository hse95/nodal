/**
 * What is usual for a bridge of one kind, time and state. A designer picks the next size up, so a real section carries more
 * than its design load asks for. How much more is called the design reserve here: the section is chosen for the dead load
 * and the reserve times the live load. The values come from other US bridges (see the theory manual), never from the one
 * that is rated, and they only matter as long as the section itself is not known.
 */
import type { BridgeRecord } from './record';
import type { OldLoad } from './slab';

export type Kind = 'slab' | 'prestressed' | 'steel' | 'tbeam';
export type Code = 'asd' | 'lfd' | 'lrfd';
export const PRACTICE: { reserve: Record<Kind, Record<Code, number>>; state: Record<string, number>; composite: number; unknownLoad: [number, OldLoad, OldLoad] } = {
  reserve: { slab: { asd: 1.07, lfd: 1.24, lrfd: 1.21 }, prestressed: { asd: 1, lfd: 1.07, lrfd: 1.08 }, steel: { asd: 0.92, lfd: 1.07, lrfd: 1.15 }, tbeam: { asd: 1.03, lfd: 1.07, lrfd: 1.2 } },
  state: { '01': 1, '02': 1.02, '04': 0.98, '05': 0.87, '06': 1.04, '08': 0.97, '09': 1.05, '10': 0.96, '12': 1.04, '13': 0.85, '15': 1.07, '16': 0.96, '17': 1.02, '18': 1.08, '19': 0.98, '20': 0.93, '21': 1.07, '22': 1, '23': 1.13, '24': 1.22, '25': 1.03, '26': 1.01, '27': 0.93, '28': 0.95, '29': 0.89, '30': 0.96, '31': 0.88, '32': 1.08, '33': 1.03, '34': 1.11, '35': 0.95, '36': 1.17, '37': 1.19, '38': 0.98, '39': 1, '40': 0.9, '41': 0.95, '42': 0.96, '44': 0.95, '45': 1.03, '46': 0.95, '47': 0.87, '48': 0.98, '49': 0.94, '50': 1.15, '51': 1.33, '53': 1.03, '54': 1, '55': 0.94, '56': 0.91 },
  composite: 1980, unknownLoad: [1985, 'H15', 'HS20'],
};
/** The design load of the record, or the usual one of the time when the record has none. HL-93 designs are treated by their own code. */
export function designLoad(r: BridgeRecord, year: number, kind: Kind): { load: OldLoad; code: Code; assumed: boolean } {
  const lrfd = r.load === 'HL-93', load = lrfd ? 'HS20' : (r.load as OldLoad | null) ?? (year < PRACTICE.unknownLoad[0] ? PRACTICE.unknownLoad[1] : PRACTICE.unknownLoad[2]);
  // Girders and T-beams of their time were proportioned for truck trains as well, so an H load stands for the HS truck of the same class.
  const train = (kind === 'prestressed' || kind === 'tbeam') && (load === 'H15' || load === 'H20') ? (`HS${load.slice(1)}` as OldLoad) : load;
  return { load: train, code: lrfd ? 'lrfd' : year < 1980 ? 'asd' : 'lfd', assumed: r.load === null };
}
const r2 = (x: number) => Math.round(x * 100) / 100;
export const reserveOf = (r: BridgeRecord, kind: Kind, code: Code): number => r2(PRACTICE.reserve[kind][code] * (r.source === 'nbi' ? PRACTICE.state[r.state] ?? 1 : 1));
