import { describe, it, expect } from 'vitest';
import { buildModel, material, secRect, G_STANDARD } from '../src/fe/model';
import { beamChain, support, pointMass, pointLoad } from '../src/fe/parts';
import { runAnalysis } from '../src/fe/analysis';
import { nearestNode } from '../src/fe/post';
import { asce716Spectrum, tableSpectrum, cqcRho } from '../src/fe/dynamics';
import { v } from '../src/geom/vec';
import { resultTable } from '../src/components/structure';
import { unitSystem } from '../src/fe/units';

const E = 210e9, b = 0.1, d = 0.2, I = b * d ** 3 / 12, L = 3, m = 20000, k = 3 * E * I / L ** 3, w = Math.sqrt(k / m), T = 2 * Math.PI / w;
const oscillator = () => {
  const top = v(0, 0, L), mat = material('Massless', E, 0.3, 0, 355e6, 0);
  const model = buildModel([...beamChain(v(0, 0, 0), top, 4, mat, secRect(b, d)), pointMass(top, m)], [support(v(0, 0, 0)), ...[1, 2, 3, 4].map(i => support(v(0, 0, L * i / 4), 'uy uz rx rz'))], [pointLoad(top, v(1000, 0, 0), v(), 'P')]);
  return { model, top: nearestNode(model, top) };
};

describe('spectra', () => {
  it('the ASCE 7-16 spectrum has its four branches, continuous at T0, TS and TL', () => {
    const SDS = 1, SD1 = 0.6, TL = 8, T0 = 0.12, TS = 0.6;
    expect(asce716Spectrum(0, SDS, SD1, TL)).toBeCloseTo(0.4, 12);
    expect(asce716Spectrum(T0, SDS, SD1, TL)).toBeCloseTo(1, 12);
    expect(asce716Spectrum(TS, SDS, SD1, TL)).toBeCloseTo(1, 12);
    expect(asce716Spectrum(1.2, SDS, SD1, TL)).toBeCloseTo(0.5, 12);
    expect(asce716Spectrum(TL, SDS, SD1, TL)).toBeCloseTo(SD1 / TL, 12);
    expect(asce716Spectrum(16, SDS, SD1, TL)).toBeCloseTo(SD1 * TL / 256, 12);
    const s = tableSpectrum([[1, 0.4], [0, 0.2], [2, 0.1]]);
    expect(s(-1)).toBe(0.2); expect(s(0.5)).toBeCloseTo(0.3, 12); expect(s(1.5)).toBeCloseTo(0.25, 12); expect(s(9)).toBe(0.1);
  });
  it('CQC correlation is 1 for equal frequencies and small for well separated ones', () => {
    expect(cqcRho(10, 10, 0.05)).toBeCloseTo(1, 12);
    expect(cqcRho(10, 30, 0.05)).toBeLessThan(0.01);
    expect(cqcRho(10, 12, 0.05)).toBeCloseTo(cqcRho(12, 10, 0.05), 12);
  });
});

describe('response spectrum analysis', () => {
  it('reports participation, warns when the modes miss mass, and fills the tables', () => {
    const { model } = oscillator();
    const r = runAnalysis(model, { kind: 'spectrum', direction: 'x', modes: 1, SDS: 1, SD1: 0.6, TL: 8 });
    expect(r.spectrum!.modes[0].ratio).toBeCloseTo(1, 9);
    expect(r.notes.join(' ')).toMatch(/Not a code-compliant seismic design check/);
    const t = resultTable(r, 0, 7, unitSystem('SI'));
    expect(t[0][0]).toBe('Mode'); expect(t.length).toBe(3);                // header, one mode, the combination
    // A frame with distributed mass and only one mode: less than 90 % of the mass.
    const top = v(0, 0, 6), mat = material('Steel', E, 0.3, 7850, 355e6, 0), col = beamChain(v(0, 0, 0), top, 8, mat, secRect(b, d));
    const m2 = buildModel(col, [support(v(0, 0, 0)), ...col.map(e => support(e.b, 'uy rx rz'))], []);
    const r2 = runAnalysis(m2, { kind: 'spectrum', direction: 'x', modes: 1, SDS: 1, SD1: 0.6, TL: 8 });
    expect(r2.messages.join(' ')).toMatch(/ask for more modes to reach 90 %/);
    expect(() => runAnalysis(m2, { kind: 'spectrum', direction: 'x', modes: 1 })).toThrow(/SDS/);
  });
});

describe('time history analysis', () => {
  it('a step in ground acceleration: the relative displacement overshoots to about twice the static value', () => {
    // The step falls inside the first time step, which delays the response by about Δt/2: a small step keeps that negligible.
    const { model, top } = oscillator(), ag = 0.2, zeta = 0.02, wd = w * Math.sqrt(1 - zeta ** 2), Td = 2 * Math.PI / wd, dt = Td / 4000;
    const r = runAnalysis(model, { kind: 'history', input: 'ground', direction: 'x', record: [[0, 0], [1e-9, ag], [3 * Td, ag]], dt, duration: 3 * Td, damping: zeta, periodA: T, periodB: T, monitor: { node: top, dof: 0 } });
    const h = r.history!, ust = m * ag * G_STANDARD / k;
    const exact = (t: number) => -ust * (1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + zeta / Math.sqrt(1 - zeta ** 2) * Math.sin(wd * t)));
    for (const t of [Td / 4, Td / 2, 2.5 * Td]) { const i = Math.round(t / dt); expect(Math.abs(h.monitor[i] - exact(h.t[i])) / ust).toBeLessThan(2e-3); }
    expect(Math.abs(h.peak.value) / ust).toBeCloseTo(1 + Math.exp(-zeta * w * Td / 2), 2);
    // Base shear = elastic force k·u of the column.
    for (const i of [500, 1500, 3000]) expect(h.baseShear[i] / (k * h.monitor[i])).toBeCloseTo(1, 9);
    expect(r.cases.length).toBe(101);
    expect(r.cases[0].name).toMatch(/^Peak/);
  });
  it('checks its input', () => {
    const { model, top } = oscillator();
    expect(() => runAnalysis(model, { kind: 'history', input: 'wind', record: [[0, 0], [1, 1]], monitor: { node: top, dof: 0 } })).toThrow(/ground/);
    expect(() => runAnalysis(model, { kind: 'history', input: 'ground', record: [[0, 0]] })).toThrow(/two rows/);
    const r = runAnalysis(model, { kind: 'history', input: 'P', record: [[0, 0], [1, 1]], dt: 0.2, damping: 0.05, monitor: { node: top, dof: 0 } });
    expect(r.messages.join(' ')).toMatch(/time step/);
  });
});
