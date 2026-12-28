"""
Second check of Nodal's nonlinear engine: runs the models written by nonlinear_export.mts in OpenSees and compares.

    npx tsx scripts/crosscheck/nonlinear_export.mts /tmp/nlx
    python scripts/crosscheck/nonlinear_opensees.py /tmp/nlx

OpenSees (openseespy) is free for research, education and internal use; it is not a dependency of Nodal and not shipped.
Mapping: fiber elements -> forceBeamColumn with the same fibers and Lobatto points, Steel02 without isotropic hardening,
Concrete01; elastic members -> elasticBeamColumn; dampers -> twoNodeLink with ViscousDamper; bearing ->
ElastomericBearingBoucWen (beta = gamma = 1/2). The biaxial orbit is also integrated with SciPy from the equations.
"""
import json, sys, glob, os
import numpy as np
import openseespy.opensees as ops

G = 9.80665


def build(d):
    m = d['model']; X = np.array(m['nodes']).reshape(-1, 3); nl = d['nl']
    ops.wipe(); ops.model('basic', '-ndm', 3, '-ndf', 6)
    for i, p in enumerate(X): ops.node(i + 1, *map(float, p))
    fixed = np.zeros((len(X), 6), int)
    for s in m['supports']: fixed[s['node']] |= np.array(s['fix'], int)
    # Nodes that only links meet have no rotations in the plane of the check: they are supported in the model already.
    for i, f in enumerate(fixed):
        if f.any(): ops.fix(i + 1, *map(int, f))
    mass = np.array(d['mass']).reshape(-1, 6)
    for i, q in enumerate(mass):
        if q.any(): ops.mass(i + 1, *map(float, q))
    mat = [0]; secs = {}; trans = 'PDelta' if nl.get('geometry') == 'pdelta' else 'Linear'

    def uniaxial(u):
        mat[0] += 1; t = mat[0]
        if u['t'] == 'menegotto': ops.uniaxialMaterial('Steel02', t, u['fy'], u['E'], u['b'], u['R0'], u['cR1'], u['cR2'])
        elif u['t'] == 'bilinear': ops.uniaxialMaterial('Steel01', t, u['fy'], u['E'], u['b'])
        elif u['t'] == 'concrete': ops.uniaxialMaterial('Concrete01', t, -u['fc'], -u['ec0'], -u['fcu'], -u['ecu'])
        else: ops.uniaxialMaterial('Elastic', t, u['E'])
        return t
    tag = 0
    for b in m['beams']:
        tag += 1; a, c = b['n']; mt = m['materials'][b['mat']]; s = m['sections'][b['sec']]; x = X[c] - X[a]; x = x / np.linalg.norm(x)
        vec = [-1.0, 0.0, 0.0] if abs(x[2]) > 0.999 else [0.0, 0.0, 1.0]
        ops.geomTransf(trans, tag, *vec)
        if b.get('fiber'):
            f = b['fiber']; key = json.dumps(f)
            if key not in secs:
                ids = [uniaxial(u) for u in f['mats']]; secs[key] = len(secs) + 1
                ops.section('Fiber', secs[key], '-GJ', mt['G'] * s['J'])
                for y, z, A, k in f['fibers']: ops.fiber(y, z, A, ids[int(k)])
                ops.beamIntegration('Lobatto', secs[key], secs[key], f['nip'])
            ops.element('forceBeamColumn', tag, a + 1, c + 1, tag, secs[key], '-iter', 50, 1e-14)
        else: ops.element('elasticBeamColumn', tag, a + 1, c + 1, s['A'], mt['E'], mt['G'], s['J'], s['Iy'], s['Iz'], tag)
    links = []
    for l in m.get('links', []):
        tag += 1; a, c = l['n']; law = l['laws']; links.append(tag)
        if law[0] and law[0]['t'] == 'damper':
            mat[0] += 1; ops.uniaxialMaterial('ViscousDamper', mat[0], law[0]['k'], law[0]['c'], law[0]['alpha'], 0.0, 1, 1e-10, 1e-14, 30.0)
            ops.element('twoNodeLink', tag, a + 1, c + 1, '-mat', mat[0], '-dir', 1)
        elif law[1] and law[1]['t'] == 'boucwen':
            e = uniaxial({'t': 'elastic', 'E': law[0]['k']}); z = uniaxial({'t': 'elastic', 'E': 1.0}); q = law[1]; ax = l['axes']
            # initial stiffness k = (1 - r) k + r k; characteristic strength qd = (1 - r) fy
            ops.element('elastomericBearingBoucWen', tag, a + 1, c + 1, q['k'], (1 - q['r']) * q['fy'], q['r'], 0.0, 2.0, q['exp'], 0.5, 0.5, '-P', e, '-T', z, '-My', z, '-Mz', z, '-orient', *ax[0:6])
    return X, mass, links


def loads(d, name, pattern, series):
    m = d['model']; ops.pattern('Plain', pattern, series)
    if not name: return
    lc = m['cases'].index(name)
    for l in m['loads']:
        if l['lc'] == lc and l['t'] == 'node': ops.load(l['node'] + 1, *map(float, l['f']))
        if l['lc'] == lc and l['t'] == 'line': ops.eleLoad('-ele', l['el'] + 1, '-type', '-beamUniform', float(l['w1'][1]), float(l['w1'][2]), float(l['w1'][0]))   # horizontal members along X only


def gravity(d):
    ops.timeSeries('Linear', 1); loads(d, d['nl'].get('gravity'), 1, 1)
    ops.constraints('Plain'); ops.numberer('RCM'); ops.system('UmfPack'); ops.test('NormUnbalance', 1e-3, 100); ops.algorithm('Newton')
    ops.integrator('LoadControl', 0.1); ops.analysis('Static')
    assert ops.analyze(10) == 0; ops.loadConst('-time', 0.0)


def static(d):
    build(d); gravity(d); nl = d['nl']; node = nl['node'] + 1; u0 = ops.nodeDisp(node, 1)
    ops.timeSeries('Linear', 2); loads(d, nl['pattern'], 2, 2); disp, V, at = [0.0], [0.0], 0.0
    for t in nl['protocol']:
        n = int(np.ceil(abs(t - at) / nl['step'] - 1e-9)); h = (t - at) / n
        ops.integrator('DisplacementControl', node, 1, h); ops.analysis('Static')
        for _ in range(n):
            if ops.analyze(1): raise RuntimeError('OpenSees did not converge')
            disp.append(ops.nodeDisp(node, 1) - u0); V.append(1000 * ops.getTime())
        at = t
    r = d['result']; a, b = np.array(r['disp']), np.array(r['shear']); assert len(a) == len(disp) and np.allclose(a, disp, atol=1e-9)
    return {'load': (b, np.array(V))}


def history(d):
    X, mass, links = build(d); nl = d['nl']
    if nl.get('gravity'): gravity(d)
    dt = nl['dt']; n = len(d['result']['t']) - 1
    for k, g in enumerate(nl['ground']):
        if g: ops.timeSeries('Path', 10 + k, '-time', *[r[0] for r in g], '-values', *[r[1] * G for r in g]); ops.pattern('UniformExcitation', 10 + k, k + 1, '-accel', 10 + k)
    dm = d['damping']
    if dm and dm['zeta'] > 0: ops.rayleigh(dm['a0'], 0.0, 0.0, dm['a1'])   # mass and last committed stiffness
    ops.wipeAnalysis(); ops.constraints('Plain'); ops.numberer('RCM'); ops.system('UmfPack'); ops.test('NormUnbalance', 1e-3, 100); ops.algorithm('Newton'); ops.integrator('Newmark', 0.5, 0.25); ops.analysis('Transient')
    node = nl['monitors'][0] + 1; u = [[0.0, 0.0]]; u0 = [ops.nodeDisp(node, 1), ops.nodeDisp(node, 2)]; f = [[0.0] * 12]
    for _ in range(n):
        if ops.analyze(1, dt): raise RuntimeError('OpenSees did not converge')
        u.append([ops.nodeDisp(node, 1) - u0[0], ops.nodeDisp(node, 2) - u0[1]]); f.append(ops.eleForce(links[0]) if links else [0.0] * 12)
    u = np.array(u); f = np.array(f); mine = np.array(d['result']['nodes'][0]['u']); base = mine[:, 0]
    out = {'displacement X': (mine[0] - base[0], u[:, 0])}
    if np.abs(u[:, 1]).max() > 1e-9: out['displacement Y'] = (mine[1] - base[1], u[:, 1])
    if links:
        lk = d['result']['links'][0]
        if d['name'] == 'frame-dampers':
            ax = np.array(d['model']['links'][0]['axes'][0:3]); out['damper force'] = (np.array(lk['f'][0]), f[:, 6:9] @ ax)
        else: out['bearing force X'] = (-np.array(lk['f'][2]), f[:, 6]); out['bearing force Y'] = (np.array(lk['f'][1]), f[:, 7])
    return out


def orbit(d):
    """The same block on the same bearing with the isotropic equation, integrated by SciPy to 1e-10."""
    from scipy.integrate import solve_ivp
    q = d['model']['links'][0]['laws'][1]; m = max(d['mass']); k, r, fy = q['k'], q['r'], q['fy']; gx, gy = (np.array(g) for g in d['nl']['ground'][:2])

    def rhs(t, s):
        x, y, vx, vy, zx, zy = s; p = max(0.0, zx * vx + zy * vy)
        ax, ay = np.interp(t, gx[:, 0], gx[:, 1]) * G, np.interp(t, gy[:, 0], gy[:, 1]) * G
        return [vx, vy, -ax - (r * k * x + (1 - r) * fy * zx) / m, -ay - (r * k * y + (1 - r) * fy * zy) / m, k / fy * (vx - zx * p), k / fy * (vy - zy * p)]
    t = np.array(d['result']['t']); s = solve_ivp(rhs, (0, t[-1]), np.zeros(6), t_eval=t, rtol=1e-9, atol=1e-11, max_step=0.005)
    u = np.array(d['result']['nodes'][0]['u']); return {'displacement X (SciPy)': (u[0], s.y[0]), 'displacement Y (SciPy)': (u[1], s.y[1])}


rows = {}
samples = {}      # every 1/80 of each OpenSees curve, for tests/nonlinear-opensees.test.ts
for path in sorted(glob.glob(os.path.join(sys.argv[1], '*.json'))):
    if os.path.basename(path).startswith('opensees_'): continue
    d = json.load(open(path)); cmp = (static if d['kind'] == 'nl-static' else history)(d)
    if d['name'].startswith('isolator'): cmp.update(orbit(d))
    for what, (a, b) in cmp.items():
        pk = np.abs(b).max(); row = {'nodal_peak': float(np.abs(a).max()), 'other_peak': float(pk), 'peak_diff': float(np.abs(a).max() / pk - 1), 'max_diff': float(np.abs(a - b).max() / pk), 'rms_diff': float(np.sqrt(np.mean((a - b) ** 2)) / pk)}
        rows[f"{d['name']}: {what}"] = row
        k = max(1, (len(b) - 1) // 80); samples[f"{d['name']}: {what}"] = {'every': k, 'peak': float(pk), 'values': [float(f'{x:.9g}') for x in b[::k]]}
        print(f"{d['name'] + ': ' + what:48s} peak {row['nodal_peak']:12.6g} vs {row['other_peak']:12.6g}  peak diff {100 * row['peak_diff']:+9.5f} %  largest diff {100 * row['max_diff']:9.5f} %  RMS {100 * row['rms_diff']:9.5f} % of peak", flush=True)
json.dump(samples, open(os.path.join(sys.argv[1], 'opensees_samples.json'), 'w'))
json.dump(rows, open(os.path.join(sys.argv[1], 'opensees_results.json'), 'w'), indent=1)
