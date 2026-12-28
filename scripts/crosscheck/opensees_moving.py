"""
Independent cross-check of Nodal's moving load envelope with OpenSeesPy.

A three-span girder (100, 140, 100 ft) is built in OpenSees with elastic beam-column elements of 1 ft and one of them is
loaded, step by step, by the axles of the AASHTO trucks as nodal loads; every position is a static analysis. The rear axle spacing
of the truck is stepped from 14 to 30 ft, the vehicles travel in both directions, and axles that reduce an effect are left out by
superposition of the single-axle results (AASHTO LRFD 3.6.1.3.1). The lane load is patterned element by element. The envelopes are
written to tests/fixtures/opensees-moving.json, which tests/bridge.test.ts compares with Nodal.

Run by hand: pip install openseespy; python3 scripts/crosscheck/opensees_moving.py. Nodal does not use OpenSees.
"""
import json, os
import numpy as np
import openseespy.opensees as ops

FT, KIP = 0.3048, 4448.2216152605
E, A, I = 30e9, 5.0, 2.0
SPANS = [100, 140, 100]
STEP = 1.0                                        # ft: element length and step of the axles
N = int(round(sum(SPANS) / STEP))
SUP = [0, 100, 240, 340]
KF = KIP * FT

ops.wipe(); ops.model('basic', '-ndm', 2, '-ndf', 3)
for i in range(N + 1): ops.node(i + 1, i * STEP * FT, 0.0)
for s in SUP: ops.fix(int(s / STEP) + 1, 1 if s == 0 else 0, 1, 0)
ops.geomTransf('Linear', 1)
for i in range(N): ops.element('elasticBeamColumn', i + 1, i + 1, i + 2, A, E, I, 1)
ops.timeSeries('Constant', 1)
ops.system('BandGeneral'); ops.numberer('Plain'); ops.constraints('Plain'); ops.integrator('LoadControl', 1.0); ops.algorithm('Linear'); ops.analysis('Static')

def solve(load):
    """Moment at every node, shear left and right of every node, support reactions and vertical displacements for one load pattern."""
    ops.wipeAnalysis(); ops.remove('loadPattern', 1) if solve.used else None; solve.used = True
    ops.system('BandGeneral'); ops.numberer('Plain'); ops.constraints('Plain'); ops.integrator('LoadControl', 0.0); ops.algorithm('Linear'); ops.analysis('Static')
    ops.pattern('Plain', 1, 1); load()
    assert ops.analyze(1) == 0
    ops.reactions()
    f = np.array([ops.eleResponse(i + 1, 'localForce') for i in range(N)])
    M = np.append(-f[:, 2], f[-1, 5])                 # sagging positive
    return M, np.append(f[:, 1], np.nan), np.append(np.nan, -f[:, 4]), np.array([ops.nodeReaction(int(s / STEP) + 1, 2) for s in SUP]), np.array([ops.nodeDisp(i + 1, 2) for i in range(N + 1)])
solve.used = False

# One analysis for a load of 1 N at every node: rows = load position. Shears: force on the left face, positive upwards.
unit = [solve(lambda j=j: ops.load(j + 1, 0.0, -1.0, 0.0)) for j in range(N + 1)]
IM_, VR, VL, RE, UZ = [np.array([u[k] for u in unit]) for k in range(5)]
# One analysis for a uniform load of 1 N/m on every element.
lane = [solve(lambda j=j: ops.eleLoad('-ele', j + 1, '-type', '-beamUniform', -1.0)) for j in range(N)]
LM, _, _, LR, LU = [np.array([u[k] for u in lane]) for k in range(5)]

def axles(y, P, d):
    """Largest sum of P * max(0, y) over all positions and both directions (positions on the 1 ft grid); also the values per position."""
    best, pad = 0.0, 80; z = np.concatenate([np.zeros(pad), np.maximum(y, 0), np.zeros(pad)]); out = []
    for s in (1, -1):
        w = z[::s]; v = np.zeros(len(w))
        for p, q in zip(P, d): v[q:] += p * w[:len(w) - q]
        out.append(v); best = max(best, v.max())
    return best, out

def hl93(y, yl, pier):
    """y: influence ordinates (per kip), yl: effect of the unit load on each element (per kip/ft); sign already turned so that the wanted effect is positive."""
    ln = 0.64 * np.maximum(yl, 0).sum()
    truck = max(axles(y, [8, 32, 32], [0, 14, 14 + g])[0] for g in range(14, 31))
    tandem = axles(y, [25, 25], [0, 4])[0]
    v = 1.33 * max(truck, tandem) + ln
    if pier:
        two = 0
        for t in axles(y, [8, 32, 32], [0, 14, 28])[1]:
            lead = np.maximum.accumulate(t); lag = 78      # front axle of the second truck 28 + 50 ft behind the first
            two = max(two, (t[lag:] + lead[:-lag]).max(), t.max())
        v = max(v, 0.9 * (1.33 * two + ln))
    return v

pos, neg, full = [], [], LM.sum(axis=0)
for n in range(0, N + 1, 5):
    y, yl = IM_[:, n] / FT, LM[:, n] * 1.0 / FT ** 2           # kip ft per kip; kip ft per kip/ft
    pos.append(hl93(y, yl, False)); neg.append(-hl93(-y, -yl, full[n] < -1e-6))
R = [hl93(RE[:, k], LR[:, k] / FT, k in (1, 2)) for k in range(4)]
Rm = [-hl93(-RE[:, k], -LR[:, k] / FT, False) for k in range(4)]
defl = max(1.33 * max(axles(-UZ[:, n], [8, 32, 32], [0, 14, 14 + g])[0] for g in range(14, 31)) for n in range(0, N + 1, 5)) * KIP

here = os.path.dirname(os.path.abspath(__file__)); path = os.path.join(here, '..', '..', 'tests', 'fixtures', 'opensees-moving.json')
json.dump({'spans_ft': SPANS, 'E': E, 'A': A, 'I': I, 'step_ft': STEP, 'x_ft': list(range(0, N + 1, 5)), 'max_kipft': [round(float(x), 6) for x in pos], 'min_kipft': [round(float(x), 6) for x in neg], 'reaction_max_kip': [round(float(x), 6) for x in R], 'reaction_min_kip': [round(float(x), 6) for x in Rm], 'truck_deflection_m': float(defl)}, open(path, 'w'), indent=1)
print('max M', max(pos), 'min M', min(neg), 'R', R, Rm, 'deflection', defl)
