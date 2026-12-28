"""Cross-check of Nodal's solid elements against OpenSees (openseespy 3.8).

A block 4 x 1 x 1 m (E = 30 GPa, nu = 0.2) clamped at x = 0, with inner nodes moved by a formula so that every element is
distorted, loaded by nodal forces at x = 4. tests/solids.test.ts builds the same meshes and compares:
  - 4-node and 10-node tetrahedra: the same formulation in both programs, so the displacements must agree to round-off;
  - hexahedra: stdBrick and bbarBrick have no incompatible modes, so only the values for fine meshes can agree.
Run: python opensees_solids.py
"""
import math
import openseespy.opensees as ops

TETS = [[0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6], [0, 5, 1, 6]]
L, B, H = 4.0, 1.0, 1.0


def grid(nx, ny, nz, amp):
    def p(i, j, k):
        x, y, z = L * i / nx, B * j / ny, H * k / nz
        if amp:
            q = i + 7 * j + 13 * k
            if 0 < i < nx: x += amp * math.sin(5 * q)
            if 0 < j < ny: y += amp * math.sin(7 * q + 1)
            if 0 < k < nz: z += amp * math.sin(11 * q + 2)
        return (x, y, z)
    hexes = []
    for k in range(nz):
        for j in range(ny):
            for i in range(nx):
                hexes.append([p(i, j, k), p(i+1, j, k), p(i+1, j+1, k), p(i, j+1, k), p(i, j, k+1), p(i+1, j, k+1), p(i+1, j+1, k+1), p(i, j+1, k+1)])
    return hexes


def solve():
    ops.system('UmfPack'); ops.numberer('RCM'); ops.constraints('Plain'); ops.algorithm('Linear'); ops.integrator('LoadControl', 1.0); ops.analysis('Static')
    assert ops.analyze(1) == 0


def run(cells, element, args=(), spread=None):
    ops.wipe(); ops.model('basic', '-ndm', 3, '-ndf', 3)
    ops.nDMaterial('ElasticIsotropic', 1, 30e9, 0.2)
    tag = {}
    def node(p):
        key = tuple(round(c * 1e8) for c in p)
        if key not in tag:
            tag[key] = len(tag) + 1; ops.node(tag[key], *p)
            if abs(p[0]) < 1e-9: ops.fix(tag[key], 1, 1, 1)
        return tag[key]
    for n, c in enumerate(cells): ops.element(element, n + 1, *[node(p) for p in c], 1, *args)
    ops.timeSeries('Linear', 1); ops.pattern('Plain', 1, 1)
    if spread:
        # 12 kN downward as a uniform shear stress on the end face: consistent nodal forces of a regular ny x nz grid.
        ny, nz = spread
        for j in range(ny + 1):
            for k in range(nz + 1):
                w = (0.5 if j in (0, ny) else 1) * (0.5 if k in (0, nz) else 1) / (ny * nz)
                ops.load(tag[tuple(round(c * 1e8) for c in (L, B * j / ny, H * k / nz))], 0.0, 0.0, -12000.0 * w)
        solve(); return ops.nodeDisp(tag[tuple(round(c * 1e8) for c in (L, B / 2, H / 2))], 3)
    # Forces on the four corners of the end face (12 kN in all, downward) and a lateral force on one corner.
    for y in (0.0, B):
        for z in (0.0, H): ops.load(tag[tuple(round(c * 1e8) for c in (L, y, z))], 0.0, 0.0, -3000.0)
    ops.load(tag[tuple(round(c * 1e8) for c in (L, 0.0, 0.0))], 0.0, 2000.0, 0.0)
    solve()
    return [ops.nodeDisp(tag[tuple(round(c * 1e8) for c in (L, B, H))], d) for d in (1, 2, 3)]


def tets(hexes, order=None):
    out = []
    for h in hexes:
        for t in TETS:
            c = [h[i] for i in t]
            if order: c = c + [tuple((c[i][d] + c[j][d]) / 2 for d in range(3)) for i, j in order]
            out.append(c)
    return out


if __name__ == '__main__':
    m = grid(6, 2, 2, 0.08)
    print('FourNodeTetrahedron, corner B', run(tets(m), 'FourNodeTetrahedron'))
    # Midside nodes in the order of OpenSees (found from its stiffness: rigid body rotations must give no force).
    t10 = run(tets(m, [(0, 1), (1, 2), (2, 0), (0, 3), (2, 3), (1, 3)]), 'TenNodeTetrahedron')
    print('TenNodeTetrahedron, corner B', t10)
    # openseespy 3.8 gives this element one sixth of its stiffness (the weights of its integration rule add up to 1, not to the
    # volume 1/6 of the parent element), so its displacements are 6 times too large under the same forces.
    print('  divided by 6              ', [x / 6 for x in t10])
    for e in ('stdBrick', 'bbarBrick', 'SSPbrick'):
        for n in (1, 2, 3): print(e, f'{16*n}x{4*n}x{4*n}, middle of the end', run(grid(16 * n, 4 * n, 4 * n, 0), e, spread=(4 * n, 4 * n)))
