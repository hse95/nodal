"""
The laboratory tests of src/experiments in OpenSees: same dimensions, fibers, laws, loads and displacement steps as in Nodal.

    npx vite-node scripts/crosscheck/experiments_export.mts /tmp/exp
    python scripts/crosscheck/experiments_opensees.py /tmp/exp src/experiments/data

Writes one file with the curves of OpenSees per experiment (Xnn-opensees-curve.json). OpenSees (openseespy) is free for
research, education and internal use; it is not a dependency of Nodal and not shipped.
Mapping: fiber elements -> forceBeamColumn with the same fibers and Gauss-Lobatto points; strain penetration -> the weight
of the end point is raised by its length (UserDefined integration); joint with bar slip -> one more point at the end with
its own section and the depth of the joint as its length, its bars HystereticSM with the envelope reduced to seven points
(half yield, yield, five of the hardening range) and straight reloading; concrete -> Concrete01; bars -> Steel02 without
isotropic hardening, or Dodd_Restrepo; structural steel -> Steel01; P-Delta or corotational transformation as in Nodal.
"""
import json, sys, glob, os
import numpy as np
import openseespy.opensees as ops

LOBATTO = {3: ([-1, 0, 1], [1 / 3, 4 / 3, 1 / 3]), 4: ([-1, -5 ** -.5, 5 ** -.5, 1], [1 / 6, 5 / 6, 5 / 6, 1 / 6]),
           5: ([-1, -(3 / 7) ** .5, 0, (3 / 7) ** .5, 1], [1 / 10, 49 / 90, 32 / 45, 49 / 90, 1 / 10])}


def point(u, e=0.05):
    """OpenSees takes a point (strain, stress) of the hardening curve in place of the slope Esh where it starts."""
    sh, su, fu, g = np.log(1 + u['esh']), np.log(1 + u['esu']), u['fu'] * (1 + u['esu']), 1 + u['esh']
    A = u['fy'] * g - fu + fu * (su - sh); P = (fu - g * (u['fy'] + g * u['Esh'])) * (su - sh) / A; x = np.log(1 + e)
    return e, float((A * ((su - x) / (su - sh)) ** P - fu * (su - x) + fu) / (1 + e))


def slip(t, u):
    """Bar slip: straight reloading to the largest slip so far is pinching with the factors 1, 1. The first point, half the
    yield stress at a quarter of its slip, gives the unloading slope 2 fy/sy."""
    x, f, y = np.array(u['x']), np.array(u['f']), u['y']; q = np.interp(np.linspace(f[f.size - 1], np.interp(y, x, f), 6)[:-1][::-1], f, x)
    s = [y / 4, y, *q]; F = np.interp(s, x, f); p = [float(v) for a, b in zip(F, s) for v in (a, b)]
    ops.uniaxialMaterial('HystereticSM', t, '-posEnv', *p, '-negEnv', *[-v for v in p], '-pinch', 1.0, 1.0, '-damage', 0.0, 0.0, '-beta', 0.0)


def build(m, nl):
    # Dodd_Restrepo stops its own iteration early, so tight tolerances of the element and the step cannot be met with it.
    loose = any(u['t'] == 'rebar' for b in m['beams'] if b.get('fiber') for u in b['fiber']['mats'])
    X = np.array(m['nodes']).reshape(-1, 3); ops.wipe(); ops.model('basic', '-ndm', 3, '-ndf', 6)
    for i, p in enumerate(X): ops.node(i + 1, *map(float, p))
    fixed = np.zeros((len(X), 6), int)
    for s in m['supports']: fixed[s['node']] |= np.array(s['fix'], int)
    # A node where only the pinned tie would turn does not occur: the tie joins nodes of the rafters.
    for i, f in enumerate(fixed):
        if f.any(): ops.fix(i + 1, *map(int, f))
    trans = {'pdelta': 'PDelta', 'corot': 'Corotational'}.get(nl.get('geometry'), 'Linear'); mat = [0]; secs = {}; rules = 0

    def uniaxial(u):
        mat[0] += 1; t = mat[0]
        if u['t'] == 'menegotto': ops.uniaxialMaterial('Steel02', t, u['fy'], u['E'], u['b'], u['R0'], u['cR1'], u['cR2'])
        elif u['t'] == 'bilinear': ops.uniaxialMaterial('Steel01', t, u['fy'], u['E'], u['b'])
        elif u['t'] == 'rebar': ops.uniaxialMaterial('Dodd_Restrepo', t, u['fy'], u['fu'], u['esh'], u['esu'], u['E'], *point(u))
        elif u['t'] == 'slip': slip(t, u)
        elif u['t'] == 'concrete': ops.uniaxialMaterial('Concrete01', t, -u['fc'], -u['ec0'], -u['fcu'], -u['ecu'])
        else: ops.uniaxialMaterial('Elastic', t, u['E'])
        return t
    for tag, b in enumerate(m['beams'], 1):
        a, c = b['n']; mt = m['materials'][b['mat']]; s = m['sections'][b['sec']]; L = np.linalg.norm(X[c] - X[a]); x = (X[c] - X[a]) / L
        if b['type'] == 'truss':
            t = uniaxial({'t': 'elastic', 'E': mt['E']}); ops.element('corotTruss' if trans == 'Corotational' else 'Truss', tag, a + 1, c + 1, s['A'], t); continue
        ops.geomTransf(trans, tag, *([-1.0, 0.0, 0.0] if abs(x[2]) > 0.999 else [0.0, 0.0, 1.0]))
        if not b.get('fiber'):
            ops.element('elasticBeamColumn', tag, a + 1, c + 1, s['A'], mt['E'], mt['G'], s['J'], s['Iy'], s['Iz'], tag); continue
        f = b['fiber']

        def section(f):
            key = json.dumps([f['fibers'], f['mats']])
            if key not in secs:
                ids = [uniaxial(u) for u in f['mats']]; secs[key] = len(secs) + 1; ops.section('Fiber', secs[key], '-GJ', mt['G'] * s['J'])
                for y, z, A, k in f['fibers']: ops.fiber(y, z, A, ids[int(k)])
            return secs[key]
        n = f['nip']; xi, w = LOBATTO[n]; at = [(1 + q) / 2 for q in xi]; w = [q / 2 for q in w]; ls = f.get('slip') or [0, 0]
        w[0] += ls[0] / L; w[-1] += ls[1] / L; tags = [section(f)] * n; j = f.get('joint')
        for end in (0, 1):
            if j and j['ends'][end]: tags.append(section(j)); at.append(end); w.append(j['depth'] / L)
        rules += 1; ops.beamIntegration('UserDefined', rules, len(tags), *tags, *at, *w)
        ops.element('forceBeamColumn', tag, a + 1, c + 1, tag, rules, '-iter', *((20, 1e-6) if loose else (50, 1e-12)))
    return loose


def loads(m, name, pattern):
    ops.timeSeries('Linear', pattern); ops.pattern('Plain', pattern, pattern); lc = m['cases'].index(name)
    for l in m['loads']:
        if l['lc'] == lc:
            assert l['t'] == 'node'; ops.load(l['node'] + 1, *map(float, l['f']))


def advance(node, dof, h, depth=0):
    """One displacement step; when it does not converge, other starting stiffnesses, then two half steps."""
    ops.integrator('DisplacementControl', node, dof, h)
    for alg in (['Newton'], ['KrylovNewton'], ['ModifiedNewton', '-initial']):
        ops.algorithm(*alg)
        if ops.analyze(1) == 0: return True
    return depth < 5 and all(advance(node, dof, h / 2, depth + 1) for _ in range(2))


def run(e):
    m, nl = e['model'], e['nl']; loose = build(m, nl); node = nl['node'] + 1; dof = 'xyz'.index(nl['direction']) + 1
    ops.constraints('Plain'); ops.numberer('RCM'); ops.system('UmfPack'); ops.test('NormDispIncr', 1e-7 if loose else 1e-9, 60); ops.algorithm('Newton')
    if nl.get('gravity'):
        loads(m, nl['gravity'], 1); ops.integrator('LoadControl', 0.1); ops.analysis('Static'); assert ops.analyze(10) == 0; ops.loadConst('-time', 0.0)
    loads(m, nl['pattern'], 2); ops.integrator('LoadControl', 0.0); ops.analysis('Static'); u0 = ops.nodeDisp(node, dof); d, f, at, done = [0.0], [0.0], 0.0, True
    # Full steps from each reversal and a shorter last one, as Nodal divides the protocol.
    for t in nl['protocol']:
        n = max(1, int(np.ceil(abs(t - at) / nl['step'] - 1e-9))); aim = [at + np.sign(t - at) * nl['step'] * (i + 1) for i in range(n - 1)] + [t]
        for q in aim:
            if not advance(node, dof, q - at): done = False; break
            at = q; d.append((ops.nodeDisp(node, dof) - u0) * 1000 * e['sign']); f.append(ops.getTime())
        if not done: break
    return np.array(d), np.array(f), done


def thin(d, f):
    """Drops points that lie within 0.1 % of the largest force of the line between their neighbors that are kept."""
    keep = {0, len(d) - 1} | {i for i in range(1, len(d) - 1) if (d[i] - d[i - 1]) * (d[i + 1] - d[i]) < 0} | {int(np.argmax(f)), int(np.argmin(f))}; tol = 1e-3 * np.abs(f).max(); k = sorted(keep); out = set(k); todo = list(zip(k, k[1:]))
    while todo:
        a, b = todo.pop()
        if b - a < 2: continue
        i = np.arange(a + 1, b); g = np.abs(f[i] - np.interp(np.arange(a + 1, b), [a, b], [f[a], f[b]])) if d[a] == d[b] else np.abs(f[i] - (f[a] + (f[b] - f[a]) * (d[i] - d[a]) / (d[b] - d[a])))
        if g.max() > tol: c = int(i[g.argmax()]); out.add(c); todo += [(a, c), (c, b)]
    return sorted(out)


curves = {}
for path in sorted(glob.glob(os.path.join(sys.argv[1], 'X*.json'))):
    e = json.load(open(path)); d, f, done = run(e)
    # Where the steel law stops the iteration, other steps get past it; the comparison point by point is then left out.
    for share in (0.8, 0.6):
        if not done: d, f, done = run({**e, 'nl': {**e['nl'], 'step': share * e['nl']['step']}})
    a, b = np.array(e['result']['d']), np.array(e['result']['f']); n = min(len(a), len(d))
    at = np.abs(a[:n] - d[:n]) < 1e-3; same = at.mean() > 0.99; pk = np.abs(f).max()      # Nodal may have cut a step in two
    print(f"{e['id'] + ' ' + e['name']:26s} max {b.max():8.2f} / {f.max():8.2f}  min {b.min():8.2f} / {f.min():8.2f}  points {len(a)} / {len(d)}{'' if done else ' (stopped)'}  " + (f"largest difference {100 * np.abs(b[:n] - f[:n])[at].max() / pk:.2f} %, RMS {100 * np.sqrt(np.mean((b[:n] - f[:n])[at] ** 2)) / pk:.3f} %" if same else 'different steps'))
    k = thin(d, f); curves.setdefault(e['id'], {})[e['name']] = [[float(f'{d[i]:.5g}'), float(f'{f[i]:.5g}')] for i in k]
if len(sys.argv) > 2:
    for x, c in curves.items(): json.dump(c, open(os.path.join(sys.argv[2], x + '-opensees-curve.json'), 'w'), separators=(',', ':'), ensure_ascii=False)
