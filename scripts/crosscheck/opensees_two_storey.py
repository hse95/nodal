"""
Independent cross-check of Nodal's pushover (benchmark B37) with OpenSeesPy.

The same two-storey, one-bay steel frame is built in OpenSees with elastic beam-column elements and zero-length
elastic-perfectly-plastic rotational springs at the 14 critical sections, and pushed under displacement control
at the top left joint. The capacity curve is written to tests/fixtures/opensees-two-storey.json, which the unit
tests compare with Nodal's result. Nodal does not use OpenSees: this script is run by hand when the benchmark
changes (pip install openseespy; python3 scripts/crosscheck/opensees_two_storey.py).

OpenSeesPy is free for research, education and internal use; its licence restricts commercial redistribution of
software that imports it (see its LICENSE.md). It is not a dependency of Nodal and is not shipped.
"""
import json, os
import openseespy.opensees as ops

E, fy, b, d = 210e9, 355e6, 0.1, 0.2
A, I, Mp = b * d, b * d ** 3 / 12, fy * b * d ** 2 / 4
L, h, H, V = 6.0, 4.0, 20000.0, 40000.0
k_rot = 1e5 * E * I              # hinge springs: practically rigid before yield

ops.wipe(); ops.model('basic', '-ndm', 2, '-ndf', 3)
# Elastic-perfectly plastic, with a negligible elastic spring in parallel (1e-9 of the elastic stiffness) so that a
# joint whose members have all yielded still has some rotational stiffness (OpenSees's solver stops on a singular
# system; Nodal drops such a free rotation instead).
ops.uniaxialMaterial('ElasticPP', 2, k_rot, Mp / k_rot)
ops.uniaxialMaterial('Elastic', 3, 1e-9 * k_rot)
ops.uniaxialMaterial('Parallel', 1, 2, 3)
ops.geomTransf('Linear', 1)
tag = [0]
def node(x, y):
    tag[0] += 1; ops.node(tag[0], x, y); return tag[0]
def hinge(a, x, y):
    """A member-end node at (x, y), joined to node a by a plastic rotational spring."""
    n = node(x, y); tag[0] += 1
    ops.element('zeroLength', 1000 + tag[0], a, n, '-mat', 1, '-dir', 3)
    ops.equalDOF(a, n, 1, 2)
    return n
def member(i, j):
    tag[0] += 1; ops.element('elasticBeamColumn', 2000 + tag[0], i, j, A, E, I, 1)

A_ = node(0, 0); F_ = node(L, 0); ops.fix(A_, 1, 1, 1); ops.fix(F_, 1, 1, 1)
B = node(0, h); E_ = node(L, h); G = node(0, 2 * h); J = node(L, 2 * h); C = node(L / 2, h); Ii = node(L / 2, 2 * h)
# lower columns, upper columns, beams (each member end that is a critical section gets a spring)
member(hinge(A_, 0, 0), hinge(B, 0, h)); member(hinge(F_, L, 0), hinge(E_, L, h))
member(hinge(B, 0, h), hinge(G, 0, 2 * h)); member(hinge(E_, L, h), hinge(J, L, 2 * h))
member(hinge(B, 0, h), C); member(hinge(C, L / 2, h), hinge(E_, L, h))
member(hinge(G, 0, 2 * h), Ii); member(hinge(Ii, L / 2, 2 * h), hinge(J, L, 2 * h))

ops.timeSeries('Linear', 1); ops.pattern('Plain', 1, 1)
ops.load(B, H, 0, 0); ops.load(G, H, 0, 0); ops.load(C, 0, -V, 0); ops.load(Ii, 0, -V, 0)
ops.constraints('Transformation'); ops.numberer('RCM'); ops.system('BandGeneral')
ops.test('NormDispIncr', 1e-12, 50); ops.algorithm('Newton')
du, target = 0.0005, h / 4
ops.integrator('DisplacementControl', G, 1, du); ops.analysis('Static')
curve = [[0.0, 0.0]]
while ops.nodeDisp(G, 1) < target - 1e-12:
    if ops.analyze(1) != 0: break
    curve.append([ops.nodeDisp(G, 1), ops.getTime()])
out = {
    'source': f'OpenSeesPy {ops.version() if hasattr(ops, "version") else ""}'.strip(),
    'frame': {'E': E, 'fy': fy, 'b': b, 'd': d, 'L': L, 'h': h, 'H': H, 'V': V, 'Mp': Mp, 'hingeStiffness': k_rot},
    'note': 'Displacement control at the top left joint in x; load factor of the pattern (H at both left joints, V at both beam midspans).',
    'curve': [[round(x, 10), round(y, 10)] for x, y in curve[::5] + ([curve[-1]] if (len(curve) - 1) % 5 else [])],
    'maxLoadFactor': max(y for _, y in curve),
}
path = os.path.join(os.path.dirname(__file__), '..', '..', 'tests', 'fixtures', 'opensees-two-storey.json')
os.makedirs(os.path.dirname(path), exist_ok=True)
with open(path, 'w') as f: json.dump(out, f, indent=1)
print('steps', len(curve), 'max load factor', out['maxLoadFactor'], 'final disp', curve[-1][0])
