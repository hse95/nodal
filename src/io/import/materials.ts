/** Names of materials in files → materials of Nodal. What is not clear gets a usual value, and that is said. */
import type { MaterialSpec, Role } from './types';
import { clean } from './types';

const PSI = 6894.757293168, KSI = 1000 * PSI;
const steel = (fy: number, E = 210e9) => ({ E, nu: 0.3, rho: 7850, fy, alpha: 1.2e-5 });
/** Modulus of concrete: EN 1992-1-1 Table 3.1, Ecm = 22 GPa (fcm / 10 MPa)^0.3 with fcm = fck + 8 MPa. */
const concrete = (fck: number) => ({ E: 22e9 * ((fck / 1e6 + 8) / 10) ** 0.3, nu: 0.2, rho: 2500, fy: fck, alpha: 1e-5 });
export function materialSpec(name: string, role: Role): MaterialSpec {
  const n = clean(name, 80), t = n.toUpperCase(); let m: RegExpExecArray | null;
  const P = (preset: string, assumed?: string): MaterialSpec => ({ label: n || preset, preset, ...(assumed ? { assumed } : {}) });
  if ((m = /\bC\s?(\d{2,3})\s?[/-]\s?(\d{2,3})\b/.exec(t))) return m[1] === '30' ? P('Concrete C30/37') : { label: n, custom: concrete(Number(m[1]) * 1e6) };
  if ((m = /(\d{4,5})\s*PSI/.exec(t)) && !/STEEL/.test(t)) { const fc = Number(m[1]); return { label: n, custom: { E: 57000 * Math.sqrt(fc) * PSI, nu: 0.2, rho: 2400, fy: fc * PSI, alpha: 1e-5 } }; }   // ACI 318-19, 19.2.2.1(b)
  if (/A\s?992|A\s?572|A\s?913/.test(t)) return P('Steel A992 (Fy 50 ksi)', /992/.test(t) ? undefined : `${n}: taken as 50 ksi steel (A992)`);
  if (/\bA\s?36\b/.test(t)) return { label: n, custom: steel(36 * KSI, 200e9) };
  if (/\bA\s?500\b|\bA\s?1085\b/.test(t)) { const c = /GR\.?\s?C|GRADE C|1085/.test(t); return { label: n, custom: steel((c ? 50 : 46) * KSI, 200e9), ...(c || /GR\.?\s?B|GRADE B/.test(t) ? {} : { assumed: `${n}: taken as Grade B, Fy = 46 ksi` }) }; }
  if ((m = /\bS\s?(235|275|355|420|450|460|690)/.exec(t)) || (m = /\bFE\s?(360|430|510)/.exec(t))) { const fy = { 360: 235, 430: 275, 510: 355 }[m[1]] ?? Number(m[1]); return fy === 355 ? P('Steel S355') : fy === 235 ? P('Steel S235') : { label: n, custom: steel(fy * 1e6) }; }
  if (/GL\s?24/.test(t)) return P('Timber GL24h');
  if (/ALUMIN/.test(t)) return P('Aluminum 6061-T6', /6061/.test(t) ? undefined : `${n}: taken as aluminum 6061-T6`);
  if (/STEEL|STAHL|ACIER|ACERO|ACCIAIO|STAAL|STÅL/.test(t) && !/REINF|REBAR/.test(t)) return P('Steel S355', `${n}: taken as steel S355`);
  if (/CONCRETE|BETON|BÉTON|HORMIG|CALCESTRUZZO|CONCRETO/.test(t)) return P('Concrete C30/37', `${n}: taken as concrete C30/37`);
  if (/TIMBER|WOOD|HOLZ|BOIS|MADERA|GLULAM|\bGL\s?\d\d|LUMBER|SPRUCE|PINE\b/.test(t)) return P('Timber GL24h', `${n}: taken as timber GL24h`);
  const flat = role === 'slab' || role === 'wall' || role === 'footing', preset = flat ? 'Concrete C30/37' : 'Steel S355';
  return P(preset, n ? `“${n}” is not a material that Nodal knows: ${preset} is used` : `Parts without a material: ${preset} is used`);
}
