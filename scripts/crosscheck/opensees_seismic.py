"""
Cross-check of benchmark B56 with OpenSees (openseespy 3.8): a three-story concrete frame with an L-shaped plan, one wall-like
column line and uneven masses, with rigidDiaphragm at every floor. Static loads, periods and a CQC response spectrum analysis.
Run: python scripts/crosscheck/opensees_seismic.py      Units: N, m, kg.
The numbers it prints are stored in src/verify/benchmarks/B56.json. The model is that of `openseesBuilding` in src/verify/builders-seismic.ts.
"""
import math
import openseespy.opensees as ops

E, G, g = 30e9, 12.5e9, 9.80665
X, Y, Z = [0, 6, 13], [0, 5, 9], [4.0, 7.2, 10.4]
PLAN = [(x, y) for x in X for y in Y if not (x == 13 and y == 9)]
#        A     Iy (about local y)  Iz        J
COL = (0.16, 2.133e-3, 2.133e-3, 3.6e-3)
WALL = (0.36, 2.7e-3, 4.32e-2, 9.0e-3)       # stiff in the Y direction, at x = 0
BEAM = (0.15, 3.125e-3, 1.125e-3, 2.8e-3)
SA = 0.35                                    # g, the same at all periods
ZETA = 0.05

def mass(x, y, k):                           # kg, at floor k = 0, 1, 2
    return 9000 + 400 * x + 700 * y + 1500 * k

def build():
    ops.wipe(); ops.model('basic', '-ndm', 3, '-ndf', 6)
    tag = {}
    n = 0
    for k, z in enumerate([0.0] + Z):
        for (x, y) in PLAN:
            n += 1; tag[(x, y, k)] = n; ops.node(n, x, y, z)
            if k == 0: ops.fix(n, 1, 1, 1, 1, 1, 1)
            else: m = mass(x, y, k - 1); ops.mass(n, m, m, m, 0, 0, 0)
    ops.geomTransf('Linear', 1, -1, 0, 0)     # columns: local y = global Y, local z = -X
    ops.geomTransf('Linear', 2, 0, 0, 1)      # beams: local z up
    e = 0; el = {}
    def beam(a, b, s, t):
        nonlocal e
        e += 1; ops.element('elasticBeamColumn', e, a, b, s[0], E, G, s[3], s[1], s[2], t); return e
    for k in range(3):
        for (x, y) in PLAN: el[(x, y, k)] = beam(tag[(x, y, k)], tag[(x, y, k + 1)], WALL if x == 0 else COL, 1)
        for y in Y:
            for i in range(2):
                if (X[i], y, k + 1) in tag and (X[i + 1], y, k + 1) in tag: beam(tag[(X[i], y, k + 1)], tag[(X[i + 1], y, k + 1)], BEAM, 2)
        for x in X:
            for i in range(2):
                if (x, Y[i], k + 1) in tag and (x, Y[i + 1], k + 1) in tag: beam(tag[(x, Y[i], k + 1)], tag[(x, Y[i + 1], k + 1)], BEAM, 2)
    for k in range(3):
        nodes = [tag[(x, y, k + 1)] for (x, y) in PLAN]
        master = tag[(6, 5, k + 1)]
        ops.rigidDiaphragm(3, master, *[q for q in nodes if q != master])
    return tag, el

def analyze(system='UmfPack'):
    ops.constraints('Transformation'); ops.numberer('RCM'); ops.system(system); ops.test('NormUnbalance', 1e-6, 10); ops.algorithm('Linear'); ops.integrator('LoadControl', 1.0); ops.analysis('Static')

out = {}
# ---- static: gravity on all floor nodes, 60, 90 and 120 kN along X at (0, 0), 40 kN along Y at (13, 0) on the roof
tag, el = build()
ops.timeSeries('Linear', 1); ops.pattern('Plain', 1, 1)
for k in range(3):
    for (x, y) in PLAN: ops.load(tag[(x, y, k + 1)], 0, 0, -mass(x, y, k) * g, 0, 0, 0)
    ops.load(tag[(0, 0, k + 1)], 60e3 + 30e3 * k, 0, 0, 0, 0, 0)
ops.load(tag[(13, 0, 3)], 0, 40e3, 0, 0, 0, 0)
analyze(); assert ops.analyze(1) == 0
ops.reactions()
r = tag[(13, 0, 3)]
out['static ux at (13, 0) roof'] = ops.nodeDisp(r, 1); out['static uy at (13, 0) roof'] = ops.nodeDisp(r, 2); out['static rz roof'] = ops.nodeDisp(r, 6); out['static uz at (13, 0) roof'] = ops.nodeDisp(r, 3)
b = tag[(0, 0, 0)]
out['static reaction Fy at (0, 0)'] = ops.nodeReaction(b, 2); out['static reaction Mx at (0, 0)'] = ops.nodeReaction(b, 4); out['static reaction Fz at (0, 0)'] = ops.nodeReaction(b, 3)
# ---- modes and CQC spectrum along X
tag, el = build()
n = 12
lam = ops.eigen('-fullGenLapack', n) if False else ops.eigen(n)
w = [math.sqrt(x) for x in lam]
for i in range(6): out[f'T{i + 1}'] = 2 * math.pi / w[i]
ops.modalProperties('-unorm')
ops.timeSeries('Path', 7, '-time', 0.0, 100.0, '-values', SA * g, SA * g)
analyze()
roof, low = tag[(13, 0, 3)], tag[(13, 0, 2)]
rec = {k: [] for k in ('ux', 'uy', 'dx', 'dy', 'V', 'M')}
for i in range(n):
    ops.responseSpectrumAnalysis(7, 1, '-mode', i + 1)
    ops.reactions()
    rec['ux'].append(ops.nodeDisp(roof, 1)); rec['uy'].append(ops.nodeDisp(roof, 2)); rec['dx'].append(ops.nodeDisp(roof, 1) - ops.nodeDisp(low, 1)); rec['dy'].append(ops.nodeDisp(roof, 2) - ops.nodeDisp(low, 2))
    f = [ops.eleForce(el[(x, y, 0)]) for (x, y) in PLAN]
    rec['V'].append(sum(q[0] for q in f)); rec['M'].append(ops.eleForce(el[(0, 0, 0)])[3])
def rho(a, b):
    q = b / a; z2 = ZETA ** 2
    return 8 * z2 * (1 + q) * q ** 1.5 / ((1 - q * q) ** 2 + 4 * z2 * q * (1 + q) ** 2)
def cqc(v): return math.sqrt(sum(rho(w[i], w[j]) * v[i] * v[j] for i in range(n) for j in range(n)))
names = {'ux': 'CQC ux at (13, 0) roof', 'uy': 'CQC uy at (13, 0) roof', 'dx': 'CQC drift x at (13, 0) story 3', 'dy': 'CQC drift y at (13, 0) story 3', 'V': 'CQC base shear x', 'M': 'CQC Mx at base of column (0, 0)'}
for k, v in rec.items(): out[names[k]] = cqc(v)
for k, v in out.items(): print(f'{k}: {v:.12g}')
