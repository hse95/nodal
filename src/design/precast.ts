/**
 * Standard precast, prestressed concrete sections by name. Dimensions in inches, from the design tables of the PCI for
 * double tees (stems 4 or 5 ft apart) and from Appendix B of the PCI Bridge Design Manual for AASHTO I-beams and
 * PCI bulb-tees. The properties are computed from the outline (fe/outline.ts); tests/sections.test.ts holds them
 * against the published area, centroid and moment of inertia.
 */
import { doubleTeeOutline } from '../fe/outline';

/** I-girder: levels from the bottom with the half width there. */
const girder = (half: [number, number][]): number[][] => [...half.map(([z, y]) => [y, z]), ...[...half].reverse().map(([z, y]) => [-y, z])];
/** Depth, top flange, its haunches (first and second), bottom haunch, bottom flange; widths of top, bottom and web, half width between the haunches. */
const aashto = (h: number, tf: number, h1: number, h2: number, hb: number, bf: number, bt: number, bb: number, w: number, mid = 0): number[][] => girder([
  [0, bb / 2], [bf, bb / 2], [bf + hb, w / 2], ...(h1 ? [[h - tf - h1 - h2, w / 2], [h - tf - h1, mid]] : [[h - tf - h2, w / 2]]) as [number, number][], [h - tf, bt / 2], [h, bt / 2]]);
const TABLE: Record<string, () => number[][]> = {
  '8DT24': () => doubleTeeOutline(24, 96, 2, 48, 5.75, 3.75), '10DT24': () => doubleTeeOutline(24, 120, 2, 60, 5.75, 3.75),
  '8DT32': () => doubleTeeOutline(32, 96, 2, 48, 7.75, 4.75), '10DT32': () => doubleTeeOutline(32, 120, 2, 60, 7.75, 4.75),
  '10DT26': () => doubleTeeOutline(26, 120, 4, 60, 5.75, 3.75), '10DT34': () => doubleTeeOutline(34, 120, 4, 60, 7.75, 4.75),
  'AASHTO I': () => aashto(28, 4, 0, 3, 5, 5, 12, 16, 6), 'AASHTO II': () => aashto(36, 6, 0, 3, 6, 6, 12, 18, 6), 'AASHTO III': () => aashto(45, 7, 0, 4.5, 7.5, 7, 16, 22, 7),
  'AASHTO IV': () => aashto(54, 8, 0, 6, 9, 8, 20, 26, 8), 'AASHTO V': () => aashto(63, 5, 3, 4, 10, 8, 42, 28, 8, 8), 'AASHTO VI': () => aashto(72, 5, 3, 4, 10, 8, 42, 28, 8, 8),
  'BT-54': () => aashto(54, 3.5, 2, 2, 4.5, 6, 42, 26, 6, 5), 'BT-63': () => aashto(63, 3.5, 2, 2, 4.5, 6, 42, 26, 6, 5), 'BT-72': () => aashto(72, 3.5, 2, 2, 4.5, 6, 42, 26, 6, 5),
};
/** Deeper bulb-tees with the flanges of the BT-72, in place of the many shapes of single states. Not from a published table. */
const DEEP: Record<string, () => number[][]> = {
  'BT-84': () => aashto(84, 3.5, 2, 2, 4.5, 6, 42, 26, 6, 5), 'BT-96': () => aashto(96, 3.5, 2, 2, 4.5, 6, 42, 26, 6, 5),
};
export const PRECAST_NAMES = Object.keys(TABLE);
const key = (s: string) => s.toUpperCase().replace(/AASHTO|TYPE|PCI|BEAM|GIRDER|[\s\-_]/g, '');
const ROMAN: Record<string, string> = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV', 5: 'V', 6: 'VI' };
/** Finds a standard section: "10DT24", "AASHTO Type IV", "BT-72". The outline is in inches, bottom at 0. */
export function findPrecast(name: string): { name: string; outline: number[][] } | null {
  const q = key(name), all = { ...TABLE, ...DEEP }, n = Object.keys(all).find(x => key(x) === (ROMAN[q] ?? q));
  return n ? { name: n, outline: all[n]() } : null;
}
