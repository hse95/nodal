/**
 * Composite beam in positive bending by AISC 360-22, Chapter I: an I-shape with a concrete slab on top, solid or on steel deck, joined by
 * headed studs. Kips and inches.
 *
 *   I3.1a    width of the slab on each side: an eighth of the span, half of the distance to the next beam, or the distance to the edge
 *   I3.2a    plastic stress distribution for h/tw <= 3.76 √(E/Fy); φb = 0.90, Ωb = 1.67
 *   I3.2d    V′ = min(0.85 f′c Ac, Fy As, ΣQn) between the largest and the zero moment
 *   I8.2a    Qn = 0.5 Asa √(f′c Ec) <= Rg Rp Asa Fu,  Ec = wc^1.5 √f′c
 *   C-I3-1   lower-bound moment of inertia for deflection: ILB = Is + As (YENA − d3)² + (ΣQn/Fy)(2 d3 + d1 − YENA)²
 *
 *   I4.2     shear: the web of the steel section alone, Section G2
 *   I3.1b    before the concrete has hardened: the steel section alone, Section F2 with its unbraced length (functions of aisc360.ts)
 *
 * The concrete in the ribs of a deck is left out in both directions. The fillets of a rolled shape are bands between flange and web
 * with the area that is missing in its three plates, so the plastic moment of the steel agrees with the tabulated Zx.
 */
import type { SteelShape } from './shapes';
import { flexure, MemberData, Method, shear, Strength, Writer } from './aisc360';

const E = 29000;
export interface CompositeInput {
  Fy: number; /** Span, and the slab to the left and the right of the beam: half of the distance to the next beam, or the distance to the edge of the slab [in]. */ L: number; left: number; right: number;
  /** Concrete above the deck (the whole slab without a deck), rib height (0 = solid slab), average rib width; ribs across the beam or along it. */ tc: number; hr: number; wr: number; across: boolean;
  fc: number; /** Weight of the concrete [lb/ft³]. */ wc: number;
  /** Studs: diameter, length after welding [in], strength; number between the largest and the zero moment; in one rib; at the favorable side of the rib (at least 2 in. of concrete in the direction of the load). */ ds: number; Hs: number; Fu: number; n: number; perRib: number; strong: boolean;
  method: Method; /** Required moment [kip·in] and the uniform load that acts on the composite beam, for the deflection of a simple span [kip/in]. */ Mu: number; w: number;
  /** Required shear [kip] (null = the strength is only shown). */ Vu?: number | null; /** The steel alone under the wet concrete: required moment [kip·in] (null = not checked) and unbraced length of the top flange [in] (0 = held by the deck all along). */ wetMu?: number | null; wetLb?: number;
}
export interface CompositeResult {
  bl: number; br: number; b: number; Ec: number; Asa: number; Rg: number; Rp: number; Qn1: number; QnMax: number; Qn: number; sumQ: number; Cconc: number; Csteel: number; V: number; governs: 'concrete' | 'steel' | 'studs'; share: number;
  a: number; /** Arm of the slab force above the top of the steel; plastic neutral axis below it (negative: in the slab). */ Y2: number; pna: number; Mn: number; Mavail: number; /** Plastic moment of the steel alone. */ Mp: number;
  lamW: number; limW: number; d1: number; d3: number; Yena: number; ILB: number; defl: number; /** Largest of the ratios that are given: composite moment, shear, steel alone. */ ratio: number; ratioM: number; shear: Strength; ratioV: number | null; wet: Strength | null; ratioWet: number | null; ok: boolean; notes: string[];
}
/** Data of the steel alone for the functions of aisc360.ts. */
const alone = (o: CompositeInput): MemberData => ({ Fy: o.Fy, method: o.method, Lcx: 0, Lcy: 0, Lb: o.wetLb ?? 0, Cb: 1 });
export const webShear = (s: SteelShape, o: CompositeInput, w?: Writer): Strength => shear(s, alone(o), 'y', w);
export const steelAlone = (s: SteelShape, o: CompositeInput, w?: Writer): Strength => flexure(s, alone(o), 'x', true, w);
/** Bands of the steel from the top: depth, area. */
function bands(s: SteelShape): [number, number][] {
  const flange: [number, number] = [s.tf, s.bf * s.tf], k = s.kind === 'I' && s.k && s.k > s.tf ? s.k : s.tf, hf = k - s.tf, web = s.d - 2 * k, rest = (s.A - 2 * flange[1] - web * s.tw) / 2;
  return hf > 1e-6 && rest > 0 ? [flange, [hf, rest], [web, web * s.tw], [hf, rest], flange] : [flange, [s.d - 2 * s.tf, s.A - 2 * flange[1]], flange];
}
export function compositeBeam(s: SteelShape, o: CompositeInput): CompositeResult {
  const need = (ok: boolean, why: string) => { if (!ok) throw new Error(why); }, notes: string[] = [];
  need(s.kind === 'I' || s.kind === 'BU', `"${s.name}" is not an I-shape. Use AISC Shape (W, S, M, HP) or Built-up I Section.`); need(o.Fy >= 20 && o.Fy <= 75, `Fy = ${o.Fy.toPrecision(3)} ksi (${(o.Fy * 6.89476).toFixed(0)} MPa): Chapter I is for at most 75 ksi (525 MPa), Section I1.3. Check the units.`);
  need(o.L > 0 && o.left >= 0 && o.right >= 0 && o.left + o.right > 0, 'The span and the slab on at least one side must be positive'); need(o.tc >= 2 - 1e-6 && o.tc < 24, 'The concrete above the deck must be at least 2 in. (50 mm), Section I3.2c. Check the units.'); need(o.wc >= 90 && o.wc <= 160, 'The weight of the concrete is between 90 and 160 lb/ft³ (1440 to 2560 kg/m³). Check the units.');
  need(o.fc >= 2.95 && o.fc <= (o.wc < 130 ? 6.05 : 10.05), `f′c = ${o.fc.toPrecision(3)} ksi (${(o.fc * 6.89476).toFixed(0)} MPa): Section I1.3 asks for 3 to 10 ksi (21 to 69 MPa), lightweight concrete at most 6 ksi (41 MPa). Check the units.`); need(o.n >= 1 && Number.isInteger(o.n), 'Give the number of studs between the largest and the zero moment'); need(o.ds > 0.3 && o.ds <= 1.01, 'The stud diameter is between 3/8 and 1 in. (10 to 25 mm). Check the units.'); need(o.Fu >= 50 && o.Fu <= 80, 'The strength Fu of the studs is about 65 ksi (450 MPa). Check the units.'); need(o.perRib >= 1, 'At least one stud per rib');
  const deck = o.hr > 0; if (deck) { need(o.hr <= 3.01, 'The rib height is at most 3 in. (75 mm), Section I3.2c'); need(o.wr >= 2 - 1e-6, 'The average rib width is at least 2 in. (50 mm), Section I3.2c'); need(o.ds <= 0.76, 'Studs through a deck are at most 3/4 in. (19 mm), Section I3.2c'); need(o.Hs >= o.hr + 1.5 - 1e-6, 'The studs must reach at least 1 1/2 in. (38 mm) above the top of the deck, Section I3.2c'); }
  need(o.Hs >= 4 * o.ds - 1e-6, 'The studs must be at least four diameters long, Section I8.2'); need(o.Hs <= o.hr + o.tc - 0.5 + 1e-6, 'At least 1/2 in. (13 mm) of concrete must lie above the studs, Section I3.2c'); if (o.ds > 2.5 * s.tf) notes.push('The stud diameter is more than 2.5 times the flange thickness: the studs must stand right above the web (Section I8.1).');
  const lamW = s.kind === 'I' && s.k ? (s.d - 2 * s.k) / s.tw : (s.d - 2 * s.tf) / s.tw, limW = 3.76 * Math.sqrt(E / o.Fy); need(lamW <= limW, `The web is too slender for the plastic method: h/tw = ${lamW.toPrecision(3)} is more than 3.76√(E/Fy) = ${limW.toPrecision(3)} (Section I3.2a). The elastic method is not covered.`);
  const bl = Math.min(o.L / 8, o.left), br = Math.min(o.L / 8, o.right), b = bl + br, Ec = o.wc ** 1.5 * Math.sqrt(o.fc), Asa = Math.PI * o.ds ** 2 / 4;
  const Rg = !deck ? 1 : o.across ? [1, 0.85, 0.7][Math.min(3, o.perRib) - 1] : o.wr / o.hr >= 1.5 ? 1 : 0.85, Rp = !deck || !o.across || o.strong ? 0.75 : 0.6, Qn1 = 0.5 * Asa * Math.sqrt(o.fc * Ec), QnMax = Rg * Rp * Asa * o.Fu, Qn = Math.min(Qn1, QnMax), sumQ = o.n * Qn, Cconc = 0.85 * o.fc * b * o.tc, Csteel = o.Fy * s.A, V = Math.min(Cconc, Csteel, sumQ), governs = V === sumQ ? 'studs' : V === Cconc ? 'concrete' : 'steel', share = V / Math.min(Cconc, Csteel);
  // Plastic distribution: the steel above the neutral axis is compressed, V + 2 Fy A′ = Fy As.
  const a = V / (0.85 * o.fc * b), Y2 = o.hr + o.tc - a / 2, moment = (force: number): { M: number; y: number } => { let left = (Csteel - force) / (2 * o.Fy), y = 0, Q = 0; for (const [h, A] of bands(s)) { const f = Math.min(1, left / A); if (!(f > 0)) break; Q += A * f * (y + f * h / 2); y += f * h; left -= A * f; } return { M: Csteel * s.d / 2 - 2 * o.Fy * Q, y }; };
  const steel = moment(V), Mp = moment(0).M, Mn = V * Y2 + steel.M, Mavail = o.method === 'LRFD' ? 0.9 * Mn : Mn / 1.67, d3 = s.d / 2, d1 = Y2, Ax = V / o.Fy, Yena = (s.A * d3 + Ax * (2 * d3 + d1)) / (s.A + Ax), ILB = s.Ix + s.A * (Yena - d3) ** 2 + Ax * (2 * d3 + d1 - Yena) ** 2, defl = 5 * o.w * o.L ** 4 / (384 * E * ILB);
  if (share < 0.25) notes.push('Less than 25 % composite action: below the range in which the lower-bound moment of inertia and the plastic method are used.'); else if (share < 0.5) notes.push('Less than 50 % composite action: the studs need enough slip capacity, which is not checked here (Commentary to I3.2d).');
  need((o.wetLb ?? 0) >= 0, 'The unbraced length cannot be negative'); need(o.wetMu === null || o.wetMu === undefined || o.hr > 0 || (o.wetLb ?? 0) > 0, 'A solid slab has no deck that holds the top flange while the concrete is wet: give Wet Length, the distance between the braces of the top flange at that time.'); const V1 = webShear(s, o), given = (x: number | null | undefined): x is number => x !== null && x !== undefined, wet = given(o.wetMu) ? steelAlone(s, o) : null, ratioM = Math.abs(o.Mu) / Mavail, ratioV = given(o.Vu) ? Math.abs(o.Vu) / V1.avail : null, ratioWet = wet ? Math.abs(o.wetMu!) / wet.avail : null, ratio = Math.max(ratioM, ratioV ?? 0, ratioWet ?? 0);
  if (ratioV !== null && ratioV > 1) notes.push('The web is not enough for the shear (G2).'); if (ratioWet !== null && ratioWet > 1) notes.push('The steel beam alone cannot carry the wet concrete (I3.1b): brace it, shore it or take a larger beam.'); if (wet && !wet.covered) notes.push(...wet.notes); if (wet && !o.across && !(o.wetLb ?? 0)) notes.push('The ribs run along the beam: such a deck holds the top flange only if it is fastened to it and stiff enough across its ribs. Otherwise give Wet Length.');
  return { bl, br, b, Ec, Asa, Rg, Rp, Qn1, QnMax, Qn, sumQ, Cconc, Csteel, V, governs, share, a, Y2, pna: V >= Csteel * (1 - 1e-12) ? -(o.hr + o.tc - a) : steel.y, Mn, Mavail, Mp, lamW, limW, d1, d3, Yena, ILB, defl, ratio, ratioM, shear: V1, ratioV, wet, ratioWet, ok: ratio <= 1 && (!wet || wet.covered), notes };
}
