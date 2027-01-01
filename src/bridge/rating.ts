/** One call from a record to everything the page and the report show; the same input gives the same output and the same fingerprint. */
import { inferSlab, type Inferred, type Known } from './infer';
import { kansasEstimate } from './kansas';
import type { BridgeRecord } from './record';
import { rateSlab, type SlabRating } from './slab';

/** Changes whenever a formula or a rule changes, so a rating can be traced to the rules that made it. */
export const RULES = 'slab 1.0 (December 2026)';
export const TONNE = 0.90718474;
/** What someone saw on the bridge. A crack is shown and written down; a loss of bars lowers the area in that span. */
export interface Observation { kind: 'crack' | 'loss'; face: 'bottom' | 'top'; span: number; at: number; percent: number; note: string }
export interface Rated { record: BridgeRecord; inferred: Inferred; lfr: SlabRating; lrfr: SlabRating; kansas: ReturnType<typeof kansasEstimate>; fingerprint: string }

export function rateBridge(record: BridgeRecord, known: Known = {}, seen: Observation[] = []): Rated {
  const inferred = inferSlab(record, known), b = inferred.bridge;
  for (const o of seen) if (o.kind === 'loss') { const list = o.face === 'bottom' ? b.bottom : b.top, i = Math.min(o.span, list.length - 1); if (i >= 0) list[i] = { ...list[i], As: list[i].As * (1 - Math.min(95, Math.max(0, o.percent)) / 100) }; }
  const lfr = rateSlab(b, 'LFR'), lrfr = rateSlab(b, 'LRFR');
  return { record, inferred, lfr, lrfr, kansas: kansasEstimate(record), fingerprint: fingerprint(JSON.stringify([RULES, b, seen.map(o => [o.kind, o.face, o.span, o.at, o.percent])])) };
}
/** Eight letters and digits that stand for the input and the rules (FNV-1a, 32 bits, in base 36). */
export function fingerprint(text: string): string { let h = 2166136261, g = 84696351; for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h = Math.imul(h ^ c, 16777619); g = Math.imul(g ^ c, 709607); } return ((h >>> 0).toString(36).padStart(7, '0').slice(-4) + (g >>> 0).toString(36).padStart(7, '0').slice(-4)).toUpperCase(); }
