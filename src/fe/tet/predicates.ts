/**
 * Exact sign of the two determinants on which a Delaunay triangulation rests: the side of a plane, and inside or outside
 * of a sphere. The determinant is first computed in double precision with the error bound of J. R. Shewchuk ("Adaptive
 * precision floating-point arithmetic and fast robust geometric predicates", Discrete Comput. Geom. 18, 1997); only when
 * the sign is in doubt is it computed again with whole numbers of any length.
 *
 * All coordinates must lie in [1, 2). Doubles there are multiples of 2^-52, so that the differences of two of them are
 * exact, and times 2^52 they are whole numbers.
 */
const EPS = 2 ** -53, ORIENT = (7 + 56 * EPS) * EPS, SPHERE = (16 + 224 * EPS) * EPS, TWO52 = 2 ** 52;
const big = (x: number): bigint => BigInt(x * TWO52);
export const exactCalls = { n: 0 };

/** Six times the volume of a, b, c, d: positive when b−a, c−a, d−a are right-handed. The sign is exact (0 = in one plane). */
export function orient(P: ArrayLike<number>, a: number, b: number, c: number, d: number): number {
  a *= 3; b *= 3; c *= 3; d *= 3;
  const ax = P[a], ay = P[a + 1], az = P[a + 2], bx = P[b] - ax, by = P[b + 1] - ay, bz = P[b + 2] - az, cx = P[c] - ax, cy = P[c + 1] - ay, cz = P[c + 2] - az, dx = P[d] - ax, dy = P[d + 1] - ay, dz = P[d + 2] - az;
  const u1 = cy * dz, u2 = cz * dy, v1 = cz * dx, v2 = cx * dz, w1 = cx * dy, w2 = cy * dx, det = bx * (u1 - u2) + by * (v1 - v2) + bz * (w1 - w2);
  const per = Math.abs(bx) * (Math.abs(u1) + Math.abs(u2)) + Math.abs(by) * (Math.abs(v1) + Math.abs(v2)) + Math.abs(bz) * (Math.abs(w1) + Math.abs(w2));
  if (Math.abs(det) > ORIENT * per) return det;
  if (per === 0) return 0;
  exactCalls.n++;
  const Bx = big(bx), By = big(by), Bz = big(bz), Cx = big(cx), Cy = big(cy), Cz = big(cz), Dx = big(dx), Dy = big(dy), Dz = big(dz);
  const s = Bx * (Cy * Dz - Cz * Dy) + By * (Cz * Dx - Cx * Dz) + Bz * (Cx * Dy - Cy * Dx);
  return s > 0n ? 1e-300 : s < 0n ? -1e-300 : 0;
}

/** Positive when e lies inside the sphere through a, b, c, d (which must be positive in the sense of `orient`). The sign is exact. */
export function inSphere(P: ArrayLike<number>, a: number, b: number, c: number, d: number, e: number): number {
  a *= 3; b *= 3; c *= 3; d *= 3; e *= 3;
  const ex = P[e], ey = P[e + 1], ez = P[e + 2];
  const ax = P[a] - ex, ay = P[a + 1] - ey, az = P[a + 2] - ez, bx = P[b] - ex, by = P[b + 1] - ey, bz = P[b + 2] - ez, cx = P[c] - ex, cy = P[c + 1] - ey, cz = P[c + 2] - ez, dx = P[d] - ex, dy = P[d + 1] - ey, dz = P[d + 2] - ez;
  const ab1 = ax * by, ab2 = bx * ay, bc1 = bx * cy, bc2 = cx * by, cd1 = cx * dy, cd2 = dx * cy, da1 = dx * ay, da2 = ax * dy, ac1 = ax * cy, ac2 = cx * ay, bd1 = bx * dy, bd2 = dx * by;
  const ab = ab1 - ab2, bc = bc1 - bc2, cd = cd1 - cd2, da = da1 - da2, ac = ac1 - ac2, bd = bd1 - bd2;
  const abc = az * bc - bz * ac + cz * ab, bcd = bz * cd - cz * bd + dz * bc, cda = cz * da + dz * ac + az * cd, dab = dz * ab + az * bd + bz * da;
  const A = ax * ax + ay * ay + az * az, B = bx * bx + by * by + bz * bz, C = cx * cx + cy * cy + cz * cz, D = dx * dx + dy * dy + dz * dz;
  const det = -((D * abc - C * dab) + (B * cda - A * bcd));
  const az1 = Math.abs(az), bz1 = Math.abs(bz), cz1 = Math.abs(cz), dz1 = Math.abs(dz), aab = Math.abs(ab1) + Math.abs(ab2), abc1 = Math.abs(bc1) + Math.abs(bc2), acd = Math.abs(cd1) + Math.abs(cd2), ada = Math.abs(da1) + Math.abs(da2), aac = Math.abs(ac1) + Math.abs(ac2), abd = Math.abs(bd1) + Math.abs(bd2);
  const per = (acd * bz1 + abd * cz1 + abc1 * dz1) * A + (ada * cz1 + aac * dz1 + acd * az1) * B + (aab * dz1 + abd * az1 + ada * bz1) * C + (abc1 * az1 + aac * bz1 + aab * cz1) * D;
  if (Math.abs(det) > SPHERE * per) return det;
  exactCalls.n++;
  const Ax = big(ax), Ay = big(ay), Az = big(az), Bx = big(bx), By = big(by), Bz = big(bz), Cx = big(cx), Cy = big(cy), Cz = big(cz), Dx = big(dx), Dy = big(dy), Dz = big(dz);
  const Ab = Ax * By - Bx * Ay, Bc = Bx * Cy - Cx * By, Cd = Cx * Dy - Dx * Cy, Da = Dx * Ay - Ax * Dy, Ac = Ax * Cy - Cx * Ay, Bd = Bx * Dy - Dx * By;
  const s = (Dx * Dx + Dy * Dy + Dz * Dz) * (Az * Bc - Bz * Ac + Cz * Ab) - (Cx * Cx + Cy * Cy + Cz * Cz) * (Dz * Ab + Az * Bd + Bz * Da) + (Bx * Bx + By * By + Bz * Bz) * (Cz * Da + Dz * Ac + Az * Cd) - (Ax * Ax + Ay * Ay + Az * Az) * (Bz * Cd - Cz * Bd + Dz * Bc);
  return s < 0n ? 1e-300 : s > 0n ? -1e-300 : 0;
}
