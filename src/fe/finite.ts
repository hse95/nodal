/**
 * Checks that every number that goes into an analysis, and every number that comes out, is finite. A division by zero on
 * the canvas gives NaN ("not a number") or an infinite value. Comparisons with NaN are always false, so without these
 * checks such a value can pass through a solver and come out as a displacement of zero.
 */
import type { ElementPart, SupportPart, DiaphragmPart, LoadPart, FEModel } from './model';
import type { CouplingPart } from './faces';

/** Plain names of the fields in the messages. */
const NAMES: Record<string, string> = {
  E: "Young's modulus E", G: 'shear modulus G', nu: "Poisson's ratio", rho: 'density', fy: 'yield stress', alpha: 'thermal expansion coefficient',
  A: 'area', Iy: 'inertia Iy', Iz: 'inertia Iz', Iyz: 'product of inertia Iyz', J: 'torsion constant J', Asy: 'shear area Asy', Asz: 'shear area Asz', cy: 'fiber distance cy', cz: 'fiber distance cz', Zy: 'plastic modulus Zy', Zz: 'plastic modulus Zz', shape: 'outline',
  t: 'thickness', angle: 'angle', ref: 'reference direction', pre: 'pretension', l0: 'unstressed length', off: 'rigid offset', offA: 'rigid offset at the start', offB: 'rigid offset at the end', a: 'start point', b: 'end point', pts: 'corner points', p: 'position', n: 'nodes',
  stiff: 'stiffness', k: 'stiffness', spring: 'spring stiffness', disp: 'prescribed movement', axes: 'axes', m: 'mass', I: 'rotational inertia', laws: 'force–deformation law', fiber: 'fiber section', hinge: 'plastic hinge properties',
  f: 'force', w1: 'load at the start', w2: 'load at the end', dir: 'direction', dT: 'temperature change', gy: 'temperature gradient along y', gz: 'temperature gradient along z', q: 'pressure', factors: 'factors', shift: 'shift', at: 'position', level: 'level', outline: 'outline', tol: 'tolerance', g: 'gravitational acceleration',
  loadSet: 'load set', modes: 'number of modes', steps: 'number of steps', maxIter: 'number of iterations', maxSteps: 'number of steps', target: 'target', minStiffness: 'smallest stiffness', damping: 'damping ratio', scale: 'scale factor', SDS: 'SDS', SD1: 'SD1', TL: 'period TL', table: 'spectrum table', record: 'record', dt: 'time step', duration: 'duration', periodA: 'first period', periodB: 'second period', frames: 'number of frames', stages: 'construction stages', stepsPerDecade: 'number of time steps', monitor: 'monitored point', nl: 'settings', protocol: 'targets', step: 'step size', drop: 'load drop', ground: 'ground motion record', positions: 'positions', ids: 'IDs', days: 'duration in days', age: 'age of the concrete', control: 'control point',
};
const AXIS = ['x', 'y', 'z', 'about x', 'about y', 'about z'], SIX = new Set(['stiff', 'k', 'spring', 'disp', 'f', 'I']), THREE = new Set(['ref', 'w1', 'w2', 'dir', 'p']);
interface Bad { path: (string | number)[]; value: number }
/** Objects that several items share (sections, materials) are looked at once. */
type Seen = WeakSet<object>;

/** The first number in `o` that is not finite, with the way to it; null when all are. `inf` accepts infinite values. */
function findBad(o: unknown, seen: Seen, inf = false): Bad | null {
  if (typeof o === 'number') return Number.isFinite(o) || (inf && !Number.isNaN(o)) ? null : { path: [], value: o };
  if (o === null || typeof o !== 'object') return null;
  if (ArrayBuffer.isView(o)) { const a = o as unknown as ArrayLike<number>; for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return inf && !Number.isNaN(a[i]) ? null : { path: [i], value: a[i] }; return null; }
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) { const x = o[i]; if (typeof x === 'number' ? !Number.isFinite(x) : x !== null && typeof x === 'object') { const b = findBad(x, seen, inf); if (b) return { ...b, path: [i, ...b.path] }; } }
    return null;
  }
  if (seen.has(o)) return null;
  for (const key in o) {
    if (key === 'aisc') continue;                // shape tables keep empty cells
    const x = (o as Record<string, unknown>)[key];
    if (typeof x === 'number' ? !Number.isFinite(x) : x !== null && typeof x === 'object') { const b = findBad(x, seen, inf); if (b) return { ...b, path: [key, ...b.path] }; }
  }
  seen.add(o);
  return null;
}
const wrong = (x: number): string => (Number.isNaN(x) ? 'not a number (NaN)' : 'infinite');
function field(b: Bad, point = false): string {
  const keys = b.path.filter(k => typeof k === 'string' && !/^[xyz]$/.test(k)) as string[], key = [...keys].reverse().find(k => NAMES[k]) ?? keys[0], last = b.path[b.path.length - 1], i = b.path.find(k => typeof k === 'number') as number | undefined;
  const name = key === undefined ? 'value' : NAMES[key] ?? key, comp = typeof last === 'string' && last !== key && /^[xyz]$/.test(last) ? last : key && i !== undefined && (SIX.has(key) || (point && THREE.has(key)) || THREE.has(key)) ? AXIS[i] : '';
  return `${name}${comp ? ` (${comp})` : ''}`;
}
const ADVICE = ' Check the value that is connected there: a division by zero gives such a result.';
const say = (what: string, b: Bad, point = false): string => `${what}: the ${field(b, point)} is ${wrong(b.value)}.${ADVICE}`;
const where = (p: { x: number; y: number; z: number } | undefined): string => (p && [p.x, p.y, p.z].every(Number.isFinite) ? ` at (${[p.x, p.y, p.z].map(x => +x.toFixed(3)).join(', ')})` : '');
const LOADS: Record<string, string> = { point: 'Point load', node: 'Point load', line: 'Line load', gravity: 'Self weight', temp: 'Temperature load', solidTemp: 'Temperature load', pressure: 'Area load', face: 'Solid face load', resultant: 'Force on faces', mass: 'Mass source', combo: 'Load combination' };

/** Checks the parts before they are assembled. Returns the message for the first number that is not finite. */
export function badPart(elements: ElementPart[], supports: (SupportPart | DiaphragmPart | CouplingPart)[], loads: LoadPart[], tol: number, g: number): string | null {
  const seen: Seen = new WeakSet();
  if (!Number.isFinite(tol)) return `The merge tolerance is ${wrong(tol)}.${ADVICE}`;
  if (!Number.isFinite(g)) return `The gravitational acceleration is ${wrong(g)}.${ADVICE}`;
  for (const e of elements) {
    if (e.kind === 'beam' || e.kind === 'shell' || e.kind === 'solid') { const m = findBad(e.mat, seen); if (m) return say(`Material "${e.mat.name}"`, m); }
    if (e.kind === 'beam') { const s = findBad(e.sec, seen); if (s) return say(`Section "${e.sec.name}"`, s); }
    const b = findBad(e, seen); if (b && e.kind === 'beam' && (b.path[0] === 'a' || b.path[0] === 'b')) return `Member "${e.id}": the ${String(b.path[1])} coordinate of one of its end points is ${wrong(b.value)}.${ADVICE}`; if (b) return say(e.kind === 'mass' ? `Point mass${where(e.p)}` : `${{ beam: 'Member', shell: 'Shell', solid: 'Solid', spring: 'Spring', link: 'Link' }[e.kind]} "${e.id}"`, b);
  }
  for (const s of supports) { const b = findBad(s, seen); if (b) return say(s.kind === 'diaphragm' ? `Rigid diaphragm "${s.name}"` : s.kind === 'couple' ? `Connection to solid "${s.name}"` : `Support${where(s.p)}`, b); }
  for (const l of loads) { const b = findBad(l, seen); if (b) return say(`${LOADS[l.kind]}${l.kind === 'point' ? where(l.p) : ''}${l.lc ? ` in load case "${l.lc}"` : ''}`, l.kind === 'point' && b.path[0] === 'm' ? { ...b, path: ['moment', ...b.path.slice(1)] } : b); }
  return null;
}

/** Checks an assembled model and the settings of an analysis. Returns the message for the first number that is not finite. */
export function badModel(m: FEModel, opt?: unknown): string | null {
  const seen: Seen = new WeakSet(), list = <T,>(items: T[] | undefined, name: (x: T) => string): string | null => { for (const x of items ?? []) { const b = findBad(x, seen); if (b) return say(name(x), b); } return null; };
  for (let i = 0; i < m.nodes.length; i++) if (!Number.isFinite(m.nodes[i])) { const n = Math.floor(i / 3), e = m.beams.find(b => b.n.includes(n)) ?? m.shells.find(b => b.n.includes(n)) ?? m.solids?.find(b => b.n.includes(n)); return `A point${e ? ` of element "${e.id}"` : ''} has an ${'xyz'[i % 3]} coordinate that is ${wrong(m.nodes[i])}.${ADVICE}`; }
  const at = (n: number) => where({ x: m.nodes[3 * n], y: m.nodes[3 * n + 1], z: m.nodes[3 * n + 2] }), lc = (i: number) => (m.cases[i] ? ` in load case "${m.cases[i]}"` : '');
  const bad = list(m.materials, x => `Material "${x.name}"`) ?? list(m.sections, x => `Section "${x.name}"`) ?? list(m.beams, x => `Member "${x.id}"`) ?? list(m.shells, x => `Shell "${x.id}"`) ?? list(m.springs, x => `Spring "${x.id}"`)
    ?? list(m.solids, x => `Solid "${x.id}"`) ?? list(m.links, x => `Link "${x.id}"`) ?? list(m.masses, x => `Point mass${at(x.node)}`) ?? list(m.supports, x => `Support${at(x.node)}`) ?? list(m.diaphragms, x => `Rigid diaphragm "${x.name}"`) ?? list(m.couplings, x => `Connection to solid "${x.name}"`)
    ?? list(m.loads, x => `${LOADS[x.t]}${x.t === 'node' ? at(x.node) : 'el' in x ? ` on "${(x.t === 'line' || x.t === 'temp' ? m.beams : x.t === 'pressure' ? m.shells : m.solids ?? [])[x.el]?.id}"` : ''}${lc(x.lc)}`) ?? list(m.combos, x => `Load combination "${x.name}"`) ?? (m.massSource ? list([m.massSource], () => 'Mass source') : null);
  if (bad) return bad;
  if (!Number.isFinite(m.g)) return `The gravitational acceleration is ${wrong(m.g)}.${ADVICE}`;
  return badSetting(opt);
}
/** Checks the settings of an analysis. With `inf`, infinite values are accepted (an axle distance "or more"). */
export function badSetting(opt: unknown, inf = false): string | null { const b = opt ? findBad(opt, new WeakSet(), inf) : null; return b ? say('Setting of the analysis', b) : null; }

/** The message for a result that holds numbers that are not finite; `what` names the analysis. `skip` are keys that are not looked at. */
export function badResult(r: object, skip: string[] = []): string | null {
  const seen: Seen = new WeakSet();
  for (const key in r) { if (skip.includes(key)) continue; if (findBad((r as Record<string, unknown>)[key], seen)) return 'The analysis gave values that are not finite numbers, so there is no result. The model may be nearly unstable, or have stiffnesses or loads of extremely different size. Check supports, sections and units.'; }
  return null;
}
