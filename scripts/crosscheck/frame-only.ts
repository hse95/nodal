import { beamEnds, memberAxes, FEModel, FELoad } from '../../src/fe/model';

/** What the geometric stiffness of both programs has in common: members without shear deformation and releases, no bars, uniform loads. */
export function frameOnly(m0: FEModel): FEModel {
  const m = structuredClone(m0);
  m.combos = m.combos.filter(c => c.factors.some(f => f !== 0));
  m.beams.forEach(b => { b.type = 'beam'; b.shear = false; b.rel = b.rel.map(() => false); b.pre = 0; b.l0 = 1; });
  m.loads = m.loads.filter(l => l.t !== 'temp');             // the export applies temperature as nodal loads, which the element of OpenSees does not count in its axial force
  // OpenSees takes the axial force at one end for the geometric stiffness, Nodal the mean: line loads get no component along the member.
  const across = (e: number, w: number[], sys: string): number[] => { const [a, c] = beamEnds(m, m.beams[e]), R = memberAxes(a, c, m.beams[e].ref, m.beams[e].angle), q = sys === 'local' ? w : [0, 1, 2].map(i => R[3 * i] * w[0] + R[3 * i + 1] * w[1] + R[3 * i + 2] * w[2]); return [0, q[1], q[2]]; };
  m.loads = m.loads.flatMap((l): FELoad[] => {
    if (l.t === 'line') { const w = across(l.el, l.w1, l.sys); return [{ ...l, w1: w, w2: w, sys: 'local' }]; }
    if (l.t === 'gravity') return m.beams.map((b, e): FELoad => { const w = across(e, l.dir.map(x => x * m.materials[b.mat].rho * m.sections[b.sec].A * m.g), 'global'); return { lc: l.lc, t: 'line' as const, el: e, w1: w, w2: w, sys: 'local' as const }; });
    return [l];
  });
  return m;
}
