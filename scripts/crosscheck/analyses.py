"""
Second-order, buckling, response spectrum, time history and mesh studies with the scripts of the exporter. Called by
batch.py: every function takes the namespace of an exported script and its parameters, and runs in a process of its own.
"""
import math
import numpy as np
import openseespy.opensees as real


class Proxy:
    """Stands in for the opensees module of an exported script and changes single commands."""
    def __init__(self, **changes): self.__dict__.update(changes)
    def __getattr__(self, name): return getattr(real, name)


def geometric(ns, axial):
    """
    Members with the geometric stiffness of the cubic shape functions: ElasticTimoshenkoBeam -geomNonlinear with shear
    areas so large that they do not matter. That element leaves out the twist term N (Iy + Iz) / (A L), which is added
    as a rotational spring about the member axis for the axial forces `axial` (member: N).
    """
    transf = {}
    def geom(kind, tag, *z): transf[tag] = z; real.geomTransf(kind, tag, *z)
    def element(kind, tag, *a):
        if kind != 'elasticBeamColumn': return real.element(kind, tag, *a)
        i, j, A, E, G, J, Iy, Iz, t = a[:9]
        real.element('ElasticTimoshenkoBeam', tag, i, j, E, G, A, J, Iy, Iz, 1e8 * A, 1e8 * A, t, '-geomNonlinear')
        N = axial.get(tag, 0.0)
        if N:
            x = np.subtract(real.nodeCoord(j), real.nodeCoord(i)); L = float(np.linalg.norm(x)); y = np.cross(transf[t], x)
            m = 500000 + tag; real.uniaxialMaterial('Elastic', m, N * (Iy + Iz) / (A * L))
            real.element('zeroLength', 5000000 + tag, i, j, '-mat', m, '-dir', 4, '-orient', *map(float, x), *map(float, y))
    ns['ops'] = Proxy(element=element, geomTransf=geom, algorithm=lambda *a: real.algorithm('Newton'), test=lambda *a: real.test('RelativeNormDispIncr', 1e-11, 300))


def second_order(ns, p):
    """Equilibrium on the deformed structure (linearized): Newton iterations, repeated until the axial forces in the twist terms settle."""
    def one(factors, axial):
        geometric(ns, axial); ns['solve'](factors); r = ns['results'](factors)
        for m in axial:                  # the torque of the twist spring belongs to the member
            if 5000000 + m in real.getEleTags(): T = twist(m); r['members'][m][3] -= T; r['members'][m][9] += T
        return [[m, mean_axial(m)] for m in ns['MEMBERS']], r
    out = {}
    for name, factors in ns['LOAD_SETS']:
        axial = {}
        for _ in range(30):
            new, r = ns['fresh'](one, factors, axial); new = dict(new); big = max(1.0, max(map(abs, new.values())))
            done = all(abs(new[m] - axial.get(m, 0.0)) <= 1e-9 * big for m in new); axial = new
            if done: break
        else: raise RuntimeError('the axial forces did not settle')
        out[name] = r
    return out


def twist(m):
    """Torque of the twist spring of member m: stiffness times the difference of the end rotations about the member axis."""
    tag = 5000000 + m; i, j = real.eleNodes(tag); x = np.subtract(real.nodeCoord(j), real.nodeCoord(i)); x = x / np.linalg.norm(x)
    f = real.eleResponse(tag, 'force'); return float(np.dot(f[9:12], x))


def mean_axial(m):
    q = real.eleResponse(m, 'localForce'); return (q[6] - q[0]) / 2


def buckling(ns, p):
    """Load factors from K0 + lambda Kg(N), both matrices taken from OpenSees; Kg uses the axial forces of the linear solution."""
    ns['HANDLER'] = ('Lagrange',)        # the Transformation handler moves the supports before the first tangent is formed
    def linear(factors): ns['solve'](factors); return [[m, mean_axial(m)] for m in ns['MEMBERS']]
    def tangent(factors, axial, loaded):
        # One linear step gives the elements the axial forces of the linear solution; printA then forms the tangent.
        geometric(ns, axial); q = ns['ops']
        q.system = lambda *a: real.system('FullGeneral'); q.algorithm = lambda *a: real.algorithm('Linear')
        if not loaded: q.load = lambda *a: None; q.eleLoad = lambda *a: None; q.sp = lambda n, d, x: real.sp(n, d, 0.0)
        ns['solve'](factors); return real.printA('-ret')
    out = {}
    for name, factors in ns['LOAD_SETS']:
        axial = dict(ns['fresh'](linear, factors))
        # The twist springs must not take part in the linear step, so their stiffness is taken from a run without load.
        K1, Kt, K0 = (np.array(ns['fresh'](tangent, factors, x, on)) for x, on in (({}, True), (axial, False), ({}, False)))
        n = round(math.sqrt(K0.size)); Kg, K0 = (K1 + Kt - 2 * K0).reshape(n, n), K0.reshape(n, n)
        d = 1 / np.sqrt(np.maximum(np.abs(K0).max(axis=1), 1e-300))
        S0, S1 = K0 * d[:, None] * d[None, :], Kg * d[:, None] * d[None, :]
        mu = np.linalg.eigvals(-np.linalg.solve(S0, S1)); mu = sorted((x.real for x in mu if abs(x.imag) < 1e-6 * abs(x) and x.real > 1e-9), reverse=True)
        out[name] = [1 / x for x in mu[:p['modes']]]
    return out


def spectrum(ns, p):
    """Modal responses of OpenSees (responseSpectrumAnalysis) for every mode; the combination is made by the caller."""
    n = p['modes']; ns['build'](modal=True, load_mass=ns['fresh'](ns['load_masses']) if 'load_masses' in ns else ())
    real.constraints(*ns['HANDLER']); real.numberer('RCM'); real.system('UmfPack')
    w2 = real.eigen('-fullGenLapack', n); props = real.modalProperties('-return')
    real.timeSeries('Constant', 1); real.test('NormUnbalance', 1.0, 10); real.algorithm('Linear'); real.integrator('LoadControl', 0.0); real.analysis('Static')
    T = [2 * math.pi / math.sqrt(x) for x in w2]; order = sorted(range(n), key=lambda i: T[i])
    Tn, Sa = [T[i] for i in order], [p['Sa'][i] for i in order]
    modes = []
    for k in range(1, n + 1):
        real.responseSpectrumAnalysis(p['dir'], '-Tn', *Tn, '-Sa', *Sa, '-mode', k)
        modes.append(ns['results']({}))
    return {'omega2': w2, 'modes': modes, 'mass': props['partiMass' + 'MX MY MZ'.split()[p['dir'] - 1]]}


def history(ns, p):
    """Newmark's average acceleration method with Rayleigh damping under a ground acceleration or a load set."""
    ns['HANDLER'] = ('Lagrange',)
    ns['MASS_SCALE'] = 1.0             # the scale of the exported script serves the eigenvalue solver only
    ns['build'](modal=True, load_mass=ns['fresh'](ns['load_masses']) if 'load_masses' in ns else ())
    t, v = zip(*p['record']); real.timeSeries('Path', 1, '-time', *t, '-values', *v, '-factor', p['factor'])
    if p['input'] == 'ground': real.pattern('UniformExcitation', 1, p['dir'], '-accel', 1)
    else:
        for c, f in dict(ns['LOAD_SETS'])[p['input']].items(): real.pattern('Plain', c, 1, '-fact', f); (ns['LOADS'][c](), ns['TEMPERATURE'].get(c, int)())
    real.rayleigh(p['a0'], p['a1'], 0.0, 0.0)
    real.constraints(*ns['HANDLER']); real.numberer('RCM'); real.system('UmfPack'); real.test('NormDispIncr', 1e-12, 10)
    real.algorithm('Linear'); real.integrator('Newmark', 0.5, 0.25); real.analysis('Transient')
    out = [0.0]
    for _ in range(p['steps']):
        if real.analyze(1, p['dt']) != 0: raise RuntimeError('step failed')
        out.append(real.nodeDisp(p['node'], p['dof']))
    return {'u': out, 'last': [list(real.nodeDisp(n)) for n in range(1, ns['JOINTS'] + 1)]}


def solution(ns, p):
    """Displacements of some nodes for the first load set."""
    ns['solve'](ns['LOAD_SETS'][0][1]); return [list(real.nodeDisp(n)) for n in p['nodes']]
