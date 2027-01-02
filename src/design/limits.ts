/**
 * Shared by the checks of connections and foundations: a limit state with its demand, its strength and the lines that show how
 * the strength comes about. The table on the canvas, the calculation sheet and the governing ratio are all made from the same list,
 * so none of them can show another number than the one used. Kips, inches and ksi throughout.
 */
import type { CalcSheet, TableValue } from '../core/types';
import type { UnitSystem } from '../fe/units';
import type { Fmt, Method } from './aisc360';
import { formatter } from './calc-members';
import { n4 } from './calc';
import type { Figure } from './figure';

export const IN = 0.0254, KIP = 4448.2216152605, KSI = KIP / IN ** 2, KSF = 1 / 144;
/** √f′c of ACI 318 with f′c in ksi: the result of √(psi), in ksi. At most 100 psi unless `cap` is off. */
export const root = (fc: number, cap = true): number => Math.min(cap ? 100 : Infinity, Math.sqrt(1000 * fc)) / 1000;
export interface XFmt extends Fmt { /** Soil pressure, force and moment per length, unit weight. */ q: (ksi: number) => string; w: (kipPerIn: number) => string; m: (kipInPerIn: number) => string; g: (kci: number) => string; /** Steel area per length [in²/in]. */ a: (in2PerIn: number) => string }
export function xfmt(u: UnitSystem): XFmt {
  const f = formatter(u), us = u.len.label === 'ft', k = (x: number, c: number, l: string) => `${n4(x * c)} ${l}`;
  return { ...f, q: x => k(x, KSI / u.pressure.f, u.pressure.label), w: x => k(x, KIP / IN / u.lineLoad.f, u.lineLoad.label), m: x => k(x, KIP / u.momentPerLen.f, u.momentPerLen.label), g: x => k(x, KIP / IN ** 3 / 9.80665 / u.density.f, u.density.label), a: x => (us ? k(x, 12, 'in²/ft') : k(x, 25400, 'mm²/m')) };
}
export type Line = (f: XFmt) => string;
export type Kind = 'F' | 'M' | 's' | 'q' | 'n' | 'd' | 'A' | 'w' | 'm';
export interface Limit { name: string; ref: string; kind: Kind; /** NaN: only the strength is given. */ demand: number; strength: number; ratio: number; ok: boolean; lines: Line[]; /** Shown in the table but not counted in the largest ratio. */ info?: boolean }

/** A limit state: ratio = demand over strength. A strength that is zero or less with a demand on it never passes, and the sign of a demand never makes it small. */
export function limit(name: string, ref: string, kind: Kind, demand: number, strength: number, lines: Line[] = [], o: { info?: boolean; ratio?: number } = {}): Limit {
  demand = Math.abs(demand); const ratio = o.ratio ?? (Number.isNaN(demand) || demand === 0 ? 0 : strength > 0 ? demand / strength : Infinity);
  return { name, ref, kind, demand, strength, ratio, ok: ratio <= 1 + 1e-9, lines, ...(o.info ? { info: true } : {}) };
}
/** Available strength: φRn with LRFD, Rn/Ω with ASD, and how it is written. */
export function avail(m: Method, Rn: number, phi: number, omega: number): number { return m === 'ASD' ? Rn / omega : phi * Rn; }
export const availText = (m: Method, sym: string, Rn: string, phi: number, omega: number, value: string): string => (m === 'ASD' ? `$${sym}/\\Omega$ = ${Rn} / ${omega.toFixed(2)} = ${value}` : `$\\phi ${sym}$ = ${phi.toFixed(2)} × ${Rn} = ${value}`);

export const counted = (l: Limit[]): Limit[] => l.filter(q => !q.info);
export const governing = (l: Limit[]): Limit | null => counted(l).reduce<Limit | null>((a, b) => (!a || b.ratio > a.ratio ? b : a), null);
export const largest = (l: Limit[]): number => Math.max(0, ...counted(l).map(q => q.ratio));
const show = (f: XFmt, k: Kind, x: number): string => (Number.isNaN(x) ? '–' : !Number.isFinite(x) ? 'none' : f[k](x));
export const ratioText = (r: number): string => (r === 0 ? '0' : r < 10 ? r.toFixed(3) : '> 10');

/** Rows of a table: limit state, section, demand, strength, ratio. */
export const limitRows = (l: Limit[], f: XFmt): string[][] => l.map(q => [q.name, q.ref, show(f, q.kind, q.demand), show(f, q.kind, q.strength), q.info ? 'for information' : Number.isNaN(q.demand) ? '–' : ratioText(q.ratio), q.info || Number.isNaN(q.demand) ? '' : q.ok ? 'OK' : 'not OK']);
export const LIMIT_HEAD = ['Limit state', 'Section', 'Demand', 'Strength', 'Ratio', 'Result'];

/** Notes that the user should see at once: all but the remarks, which start with "Note: " and stand only on the calculation sheet. */
export const urgent = (notes: string[]): string[] => notes.filter(n => !n.startsWith('Note: '));
/** A limit state that is needed for these forces but was not checked: the result is then never OK. */
export const open = (why: string): string => `Not complete: ${why}`;
export const isOpen = (fail: string): boolean => fail.startsWith('Not complete: ');
export interface SheetInput { title: string; code: string; given: [string, string][]; limits: Limit[]; /** Rules that are not fulfilled: the check does not pass. */ fails: string[]; notes: string[]; /** What is not covered, for the end of the sheet. */ scope: string; figure?: Figure; /** Demand symbol over strength symbol in the closing line of each step. */ sym?: string; extra?: { ref: string; title: string; lines: Line[] }[] }
/** The table of all limit states, with the written-out calculation and the drawing attached to it. */
export function limitTable(s: SheetInput, u: UnitSystem): TableValue {
  const f = xfmt(u), r = largest(s.limits), ok = s.limits.every(q => q.info || q.ok) && !s.fails.length, g = governing(s.limits);
  const steps: CalcSheet['steps'] = [...(s.extra ?? []).map(q => ({ ref: q.ref, title: q.title, lines: q.lines.map(t => t(f)) })), ...s.limits.map(q => ({ ref: q.ref, title: q.name, lines: [...q.lines.map(t => t(f)), ...(Number.isNaN(q.demand) || q.info ? [] : [`Demand over strength: ${show(f, q.kind, q.demand)} / ${show(f, q.kind, q.strength)} = ${ratioText(q.ratio)}  ${q.ok ? '≤ 1, OK' : '> 1, not OK'}`])] }))];
  const broken = s.fails.filter(q => !isOpen(q)), missing = s.fails.filter(isOpen); if (broken.length) steps.push({ ref: 'rules', title: 'Rules that are not fulfilled', lines: broken }); if (missing.length) steps.push({ ref: 'not checked', title: 'What was not checked', lines: missing });
  const calc: CalcSheet = { code: s.code, given: s.given, steps, ok, ratio: Number.isFinite(r) ? r : 99, note: [...s.notes, s.scope, 'Check against the code before relying on it.'].join(' ') };
  const summary = `${s.title}: ratio ${ratioText(r)}${g && r > 0 ? ` (${g.name.charAt(0).toLowerCase() + g.name.slice(1)})` : ''}, ${ok ? 'OK' : missing.length && !broken.length && s.limits.every(q => q.info || q.ok) ? 'not complete' : 'not OK'}`;
  return { k: 'table', title: `${s.title}, ${s.code}`, head: LIMIT_HEAD, rows: limitRows(s.limits, f), foot: [...s.fails, s.scope].join(' '), summary, calc, ...(s.figure ? { figure: s.figure } : {}) };
}
/** Words for an input outside its limits. */
export function need(ok: boolean, why: string): void { if (!ok) throw new Error(why); }
/** Values of the longest list, with one value used for every case; other lengths are refused. */
export function cases(lists: Record<string, number[] | null | undefined>): Record<string, number>[] {
  const n = Math.max(1, ...Object.values(lists).map(l => l?.length ?? 0));
  for (const [k, l] of Object.entries(lists)) if (l && l.length > 1 && l.length !== n) throw new Error(`${k} has ${l.length} values, but the longest list of forces has ${n}. Give one value, or one for each case.`);
  return Array.from({ length: n }, (_, i) => Object.fromEntries(Object.entries(lists).map(([k, l]) => [k, !l?.length ? 0 : l.length === 1 ? l[0] : l[i]])));
}
/** Solves a small dense system by elimination with pivoting; null when it is singular. */
export function solve3(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]), big = Math.max(...A.flat().map(Math.abs)); if (!(big > 0)) return null;
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; if (Math.abs(M[p][c]) < 1e-14 * big) return null; [M[c], M[p]] = [M[p], M[c]]; for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; } }
  return M.map((r, i) => r[n] / r[i]);
}
