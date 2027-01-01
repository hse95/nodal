/**
 * What a port is called on the canvas when its own name is only a letter or a symbol. The names themselves stay as they
 * are, because saved projects, scripts and assistants use them; the symbol is kept where engineers look for it.
 */
import type { PortSpec } from '../core/types';

const NUMBER = { X: 'Number', Y: 'Result' }, FIRST = { A: 'First', B: 'Second' }, UV = { U: 'Across U', V: 'Along V' };
const STEEL = { Fy: 'Yield Fy', Fu: 'Tensile Fu', Lb: 'Unbraced Lb', Lcx: 'Length Lcx', Lcy: 'Length Lcy', Lcz: 'Length Lcz', Cb: 'Factor Cb', Ae: 'Net area', P: 'Axial P', Mx: 'Moment Mx', My: 'Moment My', V: 'Shear V', Vx: 'Shear Vx', Vy: 'Shear Vy', T: 'Torsion T', Pc: 'Strength Pc', Pt: 'Tension Pt', Mcx: 'Strength Mcx', Mcy: 'Strength Mcy', Vc: 'Strength Vc' };
const CONCRETE = { fc: 'Concrete f′c', fy: 'Bar yield fy', fyt: 'Tie yield fyt', b: 'Width b', h: 'Depth h', d: 'Steel depth d', d2: 'Top steel d′', As: 'Steel As', As2: 'Top steel As′', Av: 'Stirrups Av', Avy: 'Ties Avy', Avz: 'Ties Avz', s: 'Spacing s', Mu: 'Moment Mu', Vu: 'Shear Vu', Pu: 'Axial Pu', My: 'Moment My', Mz: 'Moment Mz', Vy: 'Shear Vy', Vz: 'Shear Vz', Lu: 'Free length Lu', k: 'Length factor k', phi: 'Factor φ', M: 'Moments φM', P: 'Axial φP', c: 'Neutral axis c' };
const QUAKE = { S1: 'Mapped S1', SS: 'Mapped Ss', TL: 'Period TL', R: 'Response R', Ie: 'Importance Ie', Ax: 'Torsion Ax', Cd: 'Deflection Cd', Cs: 'Coefficient Cs', T: 'Period T', Ts: 'Period Ts', Vt: 'Spectrum shear', V: 'Static shear' };
const INERTIA = { A: 'Area A', Iy: 'Inertia Iy', Iz: 'Inertia Iz', J: 'Torsion J', Asy: 'Shear area y', Asz: 'Shear area z', Zy: 'Plastic Zy', Zz: 'Plastic Zz', Zx: 'Plastic Zx' };
const BY_TYPE: Record<string, Record<string, string>> = {
  'param.graph': { X: 'Position', Y: 'Value' }, 'math.sub': { A: 'From', B: 'Subtract' }, 'math.div': { A: 'Number', B: 'Divide by' }, 'math.pow': { A: 'Base', B: 'Exponent', R: 'Result' }, 'math.mod': { A: 'Number', B: 'Divisor', R: 'Remainder' }, 'math.atan2': { A: 'Angle' }, 'math.pi': { Y: 'Result' }, 'math.min': { R: 'Smaller' }, 'math.max': { R: 'Larger' },
  'math.domain': { A: 'Start', B: 'End' }, 'math.round': { X: 'Number' }, 'math.not': { A: 'Value' }, 'math.pick': { A: 'If true', B: 'If false' }, 'list.dispatch': { A: 'Where true', B: 'Where false' }, 'list.split': { A: 'Before', B: 'After' }, 'list.cullnth': { N: 'Every' }, 'list.weave': { A: 'List A', B: 'List B' }, 'tree.relative': { A: 'Items', B: 'Partners' },
  'vec.2pt': { A: 'From', B: 'To' }, 'vec.lerp': { A: 'From', B: 'To', t: 'Position' }, 'vec.distance': { A: 'From', B: 'To' }, 'vec.cross': { A: 'Vector A', B: 'Vector B' }, 'vec.dot': { A: 'Vector A', B: 'Vector B' }, 'vec.angle': { A: 'Vector A', B: 'Vector B' }, 'plane.3pt': { A: 'Origin', B: 'On X axis', C: 'Third point' }, 'plane.decon': { X: 'X axis', Y: 'Y axis', Z: 'Normal' }, 'plane.eval': { U: 'Along X', V: 'Along Y' },
  'crv.line': { A: 'Start', B: 'End' }, 'crv.arc3': { A: 'Start', B: 'On the arc', C: 'End' }, 'crv.ccx': { A: 'Curve A', B: 'Curve B', tA: 'On curve A', tB: 'On curve B' }, 'crv.tween': { A: 'Curve A', B: 'Curve B' }, 'crv.tweens': { A: 'Curve A', B: 'Curve B' }, 'crv.extend': { End: 'At the end' },
  'srf.4pt': { A: 'Corner 1', B: 'Corner 2', C: 'Corner 3', D: 'Corner 4' }, 'srf.eval': UV, 'srf.iso': UV, 'srf.panel.quad': UV, 'srf.panel.tri': UV, 'srf.panel.diamond': UV, 'srf.panel.stagger': UV, 'srf.diagrid': { ...UV, A: 'Diagonals 1', B: 'Diagonals 2' }, 'srf.spacetruss': { ...UV, Top: 'Top chords' },
  'solid.box': { X: 'Length X', Y: 'Width Y', Z: 'Height Z' }, 'disp.plot': { X: 'X values', Y: 'Y values' }, 'disp.rgb': { R: 'Red', G: 'Green', B: 'Blue' }, 'disp.bbox': { Min: 'Lowest', Max: 'Highest' }, 'disp.dim': { A: 'From', B: 'To' }, 'env.sun': { Up: 'Sun is up' },
  'math.bounds': { Min: 'Smallest', Max: 'Largest' }, 'math.clamp': { Min: 'Lower limit', Max: 'Upper limit' }, 'math.dedomain': { End: 'End' },
  'fe.material.custom': { E: 'Modulus E', Nu: 'Poisson ν', G: 'Shear mod. G', Alpha: 'Expansion α' }, 'fe.sec.generic': INERTIA, 'fe.sec.props': { ...INERTIA, Top: 'To top', Bottom: 'To bottom' }, 'fe.sec.precast': { Top: 'To top', Bottom: 'To bottom' }, 'fe.sec.aisc': INERTIA, 'fe.modifiers': { Iy: 'Factor Iy', Iz: 'Factor Iz', J: 'Factor J' },
  'fe.release': { End: 'At the end', Start: 'At the start' }, 'fe.offset': { End: 'At the end', Start: 'At the start' }, 'fe.res.forces': { N: 'Axial N', Vy: 'Shear Vy', Vz: 'Shear Vz', T: 'Torque T', My: 'Moment My', Mz: 'Moment Mz' }, 'fe.res.axial': { N: 'Axial N' }, 'fe.res.react': { Sum: 'Total' },
  'fe.load.asce7': { D: 'Dead D', L: 'Live L', Lr: 'Roof live Lr', S: 'Snow S', R: 'Rain R', W: 'Wind W', E: 'Earthquake E' }, 'fe.load.site': QUAKE, 'fe.load.seismic': QUAKE, 'fe.spectrum': QUAKE, 'fe.load.specscale': QUAKE, 'fe.story': QUAKE, 'fe.load.wind': { Kzt: 'Topography Kzt', Kd: 'Direction Kd', G: 'Gust G', qh: 'Pressure qh' },
  'fe.check.aisc': STEEL, 'fe.check.steel': STEEL, 'fe.design.member': { ...STEEL, As: 'Lengths as' }, 'fe.check.aci': CONCRETE, 'fe.check.column': CONCRETE, 'fe.rebar.beam': { ...CONCRETE, Top: 'Top steel', Bottom: 'Bottom steel' }, 'fe.rebar.column': CONCRETE, 'fe.fiber.rc': { fc: 'Concrete f′c', fy: 'Bar yield fy', Top: 'Top bars', Bottom: 'Bottom bars', Side: 'Side bars' }, 'fe.fiber.steel': { Law: 'Steel law' },
  'fe.link.damper': { C: 'Damping C' }, 'fe.nlmotion': { PGA: 'Peak PGA' }, 'fe.nlplot': { X: 'X values', Y: 'Y values' }, 'fe.vehicle': { IM: 'Impact IM %' }, 'fe.tendon': { E: 'Modulus E' }, 'fe.res.fiber': { Top: 'Top', Bottom: 'Bottom' }, 'fe.solid.box': { Nx: 'Parts in X', Ny: 'Parts in Y', Nz: 'Parts in Z' }, 'fe.stage': { Add: 'Add members', Age: 'Concrete age' }, 'fe.creep.aci209': { Air: 'Air content' }, 'fe.direct': { Tau: 'Apply τb' }, 'fe.gen.truss': { Up: 'Up direction' },
};
const ANYWHERE: Record<string, string> = { ID: 'Name (ID)', IDs: 'Member names', Up: 'Up direction', OK: 'Passes', Max: 'Largest', Min: 'Smallest', Iter: 'Iterations' };
const PAIR = new Set(['math.add', 'math.sub', 'math.mul', 'math.div', 'math.gt', 'math.lt', 'math.gte', 'math.lte', 'math.eq', 'math.similar', 'math.and', 'math.or', 'math.xor', 'math.min', 'math.max']);
const SHAPES = /^(solid|mesh)\.(union|difference|intersection)$/;
/** The label of a port on the canvas and in the Inspector. */
export function portLabel(type: string, p: Pick<PortSpec, 'name' | 'desc'>): string {
  const own = BY_TYPE[type]?.[p.name]; if (own) return own;
  if (PAIR.has(type) && (p.name === 'A' || p.name === 'B')) return FIRST[p.name];
  if (SHAPES.test(type) && (p.name === 'A' || p.name === 'B')) return `${type.startsWith('solid') ? 'Solid' : 'Mesh'} ${p.name}`;
  if (type.startsWith('math.') && p.desc === (p.name === 'X' ? 'Input value' : 'Result')) return (NUMBER as Record<string, string>)[p.name] ?? p.name;
  return ANYWHERE[p.name] ?? p.name;
}
/** The label with the port's own name behind it when that differs, for tooltips and help. */
export function portTitle(type: string, p: Pick<PortSpec, 'name' | 'desc'>): string { const l = portLabel(type, p); return l === p.name ? l : `${l} (${p.name})`; }
