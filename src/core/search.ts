/** The search for components: by name, by a name known from Grasshopper, and by an engineering term. */
import { registry } from './graph';
import type { ComponentDef } from './types';
import { ALIASES } from './aliases';
import { termScores } from './terms';

/** Fuzzy match: all characters of the query must appear in order; earlier and contiguous matches score higher. */
export function fuzzy(query: string, text: string): number {
  const q = query.toLowerCase(), t = text.toLowerCase();
  if (!q) return 1;
  if (t.startsWith(q)) return 1000 - t.length;
  const at = t.indexOf(q);
  if (at >= 0) return 600 - at - t.length * 0.1;
  let ti = 0, score = 0, run = 0;
  for (const ch of q) { const f = t.indexOf(ch, ti); if (f < 0) return 0; run = f === ti ? run + 1 : 0; score += 10 + run * 5 - (f - ti); ti = f + 1; }
  return Math.max(1, score);
}
/** An engineering term counts nearly as much as the start of a name. */
const TERM = 950;
export function searchComponents(q: string, limit = 12): ComponentDef[] {
  // A name familiar from Grasshopper finds the Nodal component too, ranked a little below a match on its own name.
  // So does an engineering term: "distributed load" finds Line Load.
  const terms = termScores(q); return registry.all().filter(d => d.id !== 'cluster').map(d => ({ d, s: Math.max((terms.get(d.name) ?? 0) * TERM, fuzzy(q, d.name), fuzzy(q, d.nick) * 0.9, fuzzy(q, d.category + ' ' + d.name) * 0.5, ...(q.length > 1 ? (ALIASES[d.name] ?? []).map(a => fuzzy(q, a) * 0.85) : [])) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, limit).map(x => x.d);
}
