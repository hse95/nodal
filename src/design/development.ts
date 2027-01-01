/**
 * Development and lap splices of deformed bars by ACI 318-19. Pounds and inches.
 *
 *   25.4.2.4   tension    ld = (3/40) fy ψt ψe ψs ψg /(λ √f′c) / ((cb + Ktr)/db) · db >= 12 in.,  (cb + Ktr)/db <= 2.5,  Ktr = 40 Atr/(s n),  ψt ψe <= 1.7
 *   25.4.3.1   hook       ldh = fy ψe ψr ψo ψc /(55 λ √f′c) · db^1.5 >= 8 db and 6 in.
 *   25.4.9.2   compression ldc = max[fy ψr/(50 λ √f′c), 0.0003 fy ψr] db >= 8 in.
 *   25.5.2.1   lap splice Class B: 1.3 ld >= 12 in., with ld before its minimum of 12 in.
 *
 * √f′c is at most 100 psi (25.4.1.4). ψg goes up in steps with the grade (60, 80, 100 ksi), so fy between two grades counts as the higher one.
 */
export interface DevelopmentInput {
  /** Diameter and area of the bar [in, in²]; center-to-center spacing of the bars that are developed or spliced together; clear cover [in]. */ db: number; Ab: number; spacing: number; cover: number; fc: number; fy: number; lambda: number; epoxy: boolean; /** More than 12 in. of fresh concrete below the bar. */ top: boolean;
  /** Transverse bars across the plane of splitting: area within the spacing st [in², in], and the number of bars developed there. */ Atr: number; st: number; n: number;
  /** Hook: ties with Ath >= 0.4 Ahs (25.4.3.3); in a column core with 2.5 in. or with 6 db of side cover. Compression: closely spaced ties or spirals (Table 25.4.9.3). */ hookTies: boolean; hookCore: boolean; compTies: boolean;
}
export interface Development {
  root: number; psiT: number; psiE: number; psiS: number; psiG: number; psiTE: number; clear: number; cb: number; cbBy: 'cover' | 'spacing'; Ktr: number; conf: number; confRaw: number; ld0: number; ld: number; lap0: number; lap: number | null;
  hook: { psiE: number; psiR: number; psiO: number; psiC: number; a: number; ldh: number; wide: boolean }; comp: { psiR: number; a: number; b: number; ldc: number }; notes: string[];
}
export function development(o: DevelopmentInput): Development {
  const need = (ok: boolean, why: string) => { if (!ok) throw new Error(why); }, { db, fy } = o, notes: string[] = [];
  need(o.fc >= 2460 && o.fc <= 20000, 'f′c is outside 2.5 to 20 ksi (17 to 138 MPa). Check the units.'); need(fy >= 30000 && fy <= 100500, 'fy is outside 30 to 100 ksi (207 to 690 MPa). Check the units.'); need(o.lambda >= 0.75 && o.lambda <= 1, 'λ is between 0.75 (lightweight) and 1 (normalweight concrete)'); need(o.cover > 0 && o.cover <= 12, 'The clear cover must be positive and at most 12 in (305 mm). Check the units.'); need(o.spacing > db * 1.02 && o.spacing <= 72, 'The spacing of the bars, center to center, must be more than their diameter and at most 72 in (1.83 m). Check the units.'); need(o.Atr >= 0 && o.st >= 0 && o.n >= 0, 'The transverse steel, its spacing and the number of bars cannot be negative'); need(o.Atr === 0 || o.st > 0, 'Atr needs the spacing of the transverse bars');
  need(!(o.Atr > 0) || o.n >= 1, 'With Atr give Bars, the number of bars that are developed or spliced along the plane of splitting: Ktr is divided by it, and one bar in place of several gives too short a length.');
  const root = Math.min(100, Math.sqrt(o.fc)), lam = o.lambda, big = db > 1.45, clear = o.spacing - db;
  const psiT = o.top ? 1.3 : 1, psiE = !o.epoxy ? 1 : o.cover < 3 * db - 1e-9 || clear < 6 * db - 1e-9 ? 1.5 : 1.2, psiS = db <= 0.76 ? 0.8 : 1, psiG = fy <= 62000 ? 1 : fy <= 80500 ? 1.15 : 1.3, psiTE = Math.min(1.7, psiT * psiE);
  const toFace = o.cover + db / 2, half = o.spacing / 2, cb = Math.min(toFace, half), Ktr = o.Atr > 0 ? 40 * o.Atr / (o.st * o.n) : 0, confRaw = (cb + Ktr) / db, conf = Math.min(2.5, confRaw), ld0 = 3 / 40 * fy / (lam * root) * psiTE * psiS * psiG / conf * db, ld = Math.max(12, ld0), lap0 = 1.3 * ld0, lap = big ? null : Math.max(12, lap0);
  if (clear < Math.max(1, db) - 0.02) notes.push(`The clear distance between the bars is ${clear.toPrecision(3)} in (${(clear * 25.4).toPrecision(3)} mm), less than ${Math.max(1, db).toPrecision(3)} in (${(Math.max(1, db) * 25.4).toPrecision(3)} mm) of 25.2.1.`); if (o.cover < 0.74) notes.push('The clear cover is less than 0.75 in (20 mm). Check 20.5.1.3.');
  if (fy >= 80000 * 0.985 && o.spacing < 6 && Ktr < 0.5 * db * 0.999) notes.push('Bars of 80 ksi (550 MPa) or more that are closer than 6 in. (150 mm) need transverse steel with Ktr of at least 0.5db (25.4.2.2).'); if (big) notes.push('Lap splices in tension are not permitted for bars larger than #11 (25.5.1.1): use mechanical or welded splices.');
  const wide = o.spacing >= 6 * db * 0.9999, hE = o.epoxy ? 1.2 : 1, hR = !big && (o.hookTies || wide) ? 1 : 1.6, hO = !big && o.hookCore ? 1 : 1.25, hC = o.fc < 6000 ? o.fc / 15000 + 0.6 : 1, a = fy * hE * hR * hO * hC / (55 * lam * root) * db ** 1.5, ldh = Math.max(a, 8 * db, 6);
  const cR = o.compTies ? 0.75 : 1, ca = fy * cR / (50 * lam * root) * db, cc = 0.0003 * fy * cR * db;
  return { root, psiT, psiE, psiS, psiG, psiTE, clear, cb, cbBy: toFace <= half ? 'cover' : 'spacing', Ktr, conf, confRaw, ld0, ld, lap0, lap, hook: { psiE: hE, psiR: hR, psiO: hO, psiC: hC, a, ldh, wide }, comp: { psiR: cR, a: ca, b: cc, ldc: Math.max(ca, cc, 8) }, notes };
}
