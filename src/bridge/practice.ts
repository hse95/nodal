/** The usual design load of a time. It only sizes the trial section that is drawn until the real one is given; no rating ever uses it. */
import type { BridgeRecord } from './record';
import type { OldLoad } from './slab';

export type Kind = 'slab' | 'prestressed' | 'steel' | 'tbeam';
export type Code = 'asd' | 'lfd' | 'lrfd';
export const PRACTICE: { composite: number; unknownLoad: [number, OldLoad, OldLoad] } = { composite: 1980, unknownLoad: [1985, 'H15', 'HS20'] };
/** The design load of the record, or the usual one of the time when the record has none. HL-93 designs are treated by their own code. */
export function designLoad(r: BridgeRecord, year: number, kind: Kind): { load: OldLoad; code: Code; assumed: boolean } {
  const lrfd = r.load === 'HL-93', load = lrfd ? 'HS20' : (r.load as OldLoad | null) ?? (year < PRACTICE.unknownLoad[0] ? PRACTICE.unknownLoad[1] : PRACTICE.unknownLoad[2]);
  // Girders and T-beams of their time were proportioned for truck trains as well, so an H load stands for the HS truck of the same class.
  const train = (kind === 'prestressed' || kind === 'tbeam') && (load === 'H15' || load === 'H20') ? (`HS${load.slice(1)}` as OldLoad) : load;
  return { load: train, code: lrfd ? 'lrfd' : year < 1980 ? 'asd' : 'lfd', assumed: r.load === null };
}
