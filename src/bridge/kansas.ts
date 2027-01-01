/**
 * Statistical load rating of Kansas concrete bridges from their public record alone: I. McVey, A. Husic, W. Collins,
 * R. Lequesne and J. Roundy (University of Kansas), report K-TRAN KU-22-2, Kansas Department of Transportation, January 2026.
 * A regression on the recorded ratings of bridges in condition 8, lowered by a factor for the condition of the superstructure.
 * It gives an independent estimate with its 95 % range to hold a calculated rating against. Metric tons of the HS20 truck.
 *
 * The report prints two values for the coefficient of the design load in the inventory equation: 1.437 in table 4.3 and
 * 1.347 in equation 5.1. The table is used; the difference is at most 0.5 t.
 */
import type { BridgeRecord } from './record';

const PHI = { inventory: [0.15, 0.19, 0.40, 0.44, 0.52, 0.79, 1, 1], operating: [0.13, 0.19, 0.36, 0.40, 0.50, 0.77, 1, 1] };   // condition 2 to 9
const SE = { inventory: 11.32, operating: 18.87 };
export interface Estimate { value: number; low: number; high: number }
export function kansasEstimate(r: BridgeRecord): { inventory: Estimate; operating: Estimate } | { reason: string } {
  if (r.state !== '20') return { reason: 'The study covers Kansas only.' };
  if (!['1', '2', '5', '6'].includes(r.kind) || r.type === '19') return { reason: 'The study covers concrete bridges, without culverts.' };
  const c = r.condition.superstructure; if (c === null || c < 2) return { reason: 'The record has no condition of the superstructure.' };
  if (!/^[0-6,9]$/.test(r.loadCode)) return { reason: 'The study has no value for this design load.' };
  const y = r.built, dl = Number(r.loadCode), k = Number(r.kind), t = Number(r.type), w = r.deck * 0.3048, i = Math.min(c, 9) - 2;
  const make = (x: number, se: number, phi: number): Estimate => ({ value: Math.max(0, phi * x), low: Math.max(0, phi * (x - 1.96 * se)), high: phi * (x + 1.96 * se) });
  return { inventory: make(-591.345 + 0.313 * y + 1.437 * dl - 1.08 * k + 0.413 * w - 0.907 * t, SE.inventory, PHI.inventory[i]), operating: make(-924.08 + 0.489 * y + 2.06 * dl - 2.109 * k + 0.739 * w, SE.operating, PHI.operating[i]) };
}
