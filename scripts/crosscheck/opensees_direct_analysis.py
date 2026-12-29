"""
Second check of the direct analysis method and of the steel design ratios with OpenSees (openseespy) and an AISC check
written here, independent of Nodal: a plane steel frame of two bays and two storeys (W12x45 columns, W16x36 beams, Fy = 345 MPa).
E and G are multiplied by 0.8; the axial forces stay below half of the yield force, so tau_b = 1. P-Delta by the PDelta
transformation with 16 elements per member. Run: python opensees_direct_analysis.py. The printed numbers are stored in
src/verify/builders-members.ts (benchmark B86).
"""
import math
import openseespy.opensees as ops

IN, KIP = 0.0254, 4448.2216152605
KSI = KIP / IN**2
SHAPES = {  # A, Ix, Zx, Sx, rx, ry, J, rts, ho, d, tw, bf, tf, k: AISC Shapes Database
    'W12x45': dict(A=13.1, I=348, Z=64.2, S=57.7, rx=5.15, ry=1.95, J=1.26, rts=2.23, ho=11.5, d=12.1, tw=0.335, bf=8.05, tf=0.575, k=1.08),
    'W16x36': dict(A=10.6, I=448, Z=64.0, S=56.5, rx=6.51, ry=1.52, J=0.545, rts=1.83, ho=15.5, d=15.9, tw=0.295, bf=6.99, tf=0.43, k=0.832)}
E = 200e9
N = 16
B, H, W, P = 8.0, 4.0, 44e3, 30e3          # bay, storey, beam load N/m, lateral load N at each floor of the left column

ops.wipe(); ops.model('basic', '-ndm', 2, '-ndf', 3)
nodes = {}
def node(x, z):
    key = (round(x, 6), round(z, 6))
    if key not in nodes:
        nodes[key] = len(nodes) + 1; ops.node(nodes[key], x, z)
    return nodes[key]
for i in range(3): ops.fix(node(i * B, 0), 1, 1, 1)
for t in (1,): ops.geomTransf('PDelta', t)
members, tag = [], 0
def member(name, shape, a, b, w=0.0):
    global tag
    s, tags = SHAPES[shape], []
    for i in range(N):
        p = [a[k] + (b[k] - a[k]) * i / N for k in (0, 1)]; q = [a[k] + (b[k] - a[k]) * (i + 1) / N for k in (0, 1)]
        tag += 1; ops.element('elasticBeamColumn', tag, node(*p), node(*q), s['A'] * IN**2, 0.8 * E, s['I'] * IN**4, 1); tags.append(tag)
    members.append((name, shape, math.dist(a, b), tags, w))
for i in range(3):
    for k in range(2): member('column', 'W12x45', (i * B, k * H), (i * B, (k + 1) * H))
for k in (1, 2):
    for i in range(2): member('beam', 'W16x36', (i * B, k * H), ((i + 1) * B, k * H), W)
ops.timeSeries('Linear', 1); ops.pattern('Plain', 1, 1)
for name, shape, L, tags, w in members:
    if w: ops.eleLoad('-ele', *tags, '-type', '-beamUniform', -w)
for k in (1, 2): ops.load(node(0, k * H), P, 0, 0)
ops.system('BandGeneral'); ops.numberer('RCM'); ops.constraints('Plain'); ops.test('NormDispIncr', 1e-12, 100); ops.algorithm('Newton'); ops.integrator('LoadControl', 0.1); ops.analysis('Static')
assert ops.analyze(10) == 0

def cb(M):
    m = max(abs(x) for x in M); n = len(M) - 1
    return 12.5 * m / (2.5 * m + 3 * abs(M[n // 4]) + 4 * abs(M[n // 2]) + 3 * abs(M[3 * n // 4]))
def ratio(shape, L, Pc, M, C, Lb, Lcy):
    """H1-1 with E3/E7 (web) and F2 in kips and inches; Pc compression positive."""
    s = SHAPES[shape]; Fy, Es = 345e6 / KSI, 29000.0; L, Lb, Lcy = L / IN, Lb / IN, Lcy / IN; r = math.sqrt(Es / Fy)
    Fe = math.pi**2 * Es / max(L / s['rx'], Lcy / s['ry'])**2
    Fn = 0.658**(Fy / Fe) * Fy if Fy / Fe <= 2.25 else 0.877 * Fe
    h = s['d'] - 2 * s['k']; lam, lr = h / s['tw'], 1.49 * r; A = s['A']
    if lam > lr * math.sqrt(Fy / Fn):
        Fel = (1.31 * lr / lam)**2 * Fy; A -= (h - h * (1 - 0.18 * math.sqrt(Fel / Fn)) * math.sqrt(Fel / Fn)) * s['tw']
    Pav = 0.9 * Fn * A if Pc > 0 else 0.9 * Fy * s['A']
    Mp = Fy * s['Z']; Lp = 1.76 * s['ry'] * r; q = s['J'] / (s['S'] * s['ho']); FL = 0.7 * Fy
    Lr = 1.95 * s['rts'] * Es / FL * math.sqrt(q + math.sqrt(q * q + 6.76 * (FL / Es)**2))
    if Lb <= Lp: Mn = Mp
    elif Lb <= Lr: Mn = min(Mp, C * (Mp - (Mp - FL * s['S']) * (Lb - Lp) / (Lr - Lp)))
    else:
        x = Lb / s['rts']; Mn = min(Mp, C * math.pi**2 * Es / x**2 * math.sqrt(1 + 0.078 * q * x * x) * s['S'])
    a, b = abs(Pc) / Pav, abs(M) / (0.9 * Mn)
    return a + 8 / 9 * b if a >= 0.2 else a / 2 + b

print('roof sway [mm]', 1000 * ops.nodeDisp(node(0, 2 * H), 1))
ops.reactions(); print("base moments [kN m]", [abs(ops.nodeReaction(node(i * B, 0), 3)) / 1e3 for i in range(3)])
worst = {'column': 0, 'beam': 0}
for name, shape, L, tags, w in members:
    F = [ops.eleResponse(t, 'localForce') for t in tags]                      # N1 V1 M1 N2 V2 M2 in local axes
    M = [-F[0][2]] + [f[5] for f in F]; Pc = max(max(f[0], -f[3]) for f in F)      # moment at the 17 stations, largest compression
    seg = [M] if name == 'column' else [M[4 * i:4 * i + 5] for i in range(4)]       # beams braced at quarter points
    for m in seg:
        u = max(ratio(shape, L, Pc / KIP, x / (KIP * IN), cb(m), L / len(seg), L / len(seg)) for x in m); worst[name] = max(worst[name], u)
print('largest ratios', worst)
