/**
 * Evaluates many designs of one graph at the same time. Each copy of the graph has its own engine, which keeps the
 * results that do not depend on the sliders; the analyses of the copies run in the solver workers.
 */
import { Engine, Registry, registry, errorBefore } from './graph';
import type { ProjectFile } from './types';

/**
 * @param project the project as JSON; @param readId the node whose first output is the fitness; @param sliders the
 * nodes that a design sets; @param count how many copies; @param stopped checked before each new design.
 * Returns a function that gives the fitness of each design, NaN when it failed, null when it was not evaluated because
 * the run was stopped (the first design always is).
 */
export function evaluateCopies(project: string, readId: string, sliders: string[], count: number, stopped: () => boolean, onDone?: () => void, reg: Registry = registry): (designs: number[][]) => Promise<(number | null)[]> {
  const copies: { p: ProjectFile; e: Engine }[] = [];
  return async designs => {
    const out: (number | null)[] = designs.map(() => null);
    let next = 0;
    while (copies.length < Math.min(count, designs.length)) copies.push({ p: JSON.parse(project), e: new Engine(reg) });
    await Promise.all(copies.slice(0, designs.length).map(async ({ p, e }) => {
      while (next < designs.length && (next === 0 || !stopped())) {
        const i = next++;
        sliders.forEach((id, k) => { p.graph.nodes.find(n => n.id === id)!.state.value = designs[i][k]; });
        await e.run(p);
        const f = e.outputs(readId)[0]?.first();
        out[i] = typeof f === 'number' && !errorBefore(p.graph, [readId], e, reg) ? f : NaN; onDone?.();
        // Let the page draw and react between designs.
        await new Promise(r => setTimeout(r, 0));
      }
    }));
    return out;
  };
}
