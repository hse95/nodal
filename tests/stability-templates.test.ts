import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, emptyProject } from '../src/core/graph';
import { STABILITY_TEMPLATES } from '../src/templates/stability';
import { ALL_TEMPLATES, TEMPLATES } from '../src/templates';
import { graphInUS } from '../src/templates/units';
import { thumbFor } from '../src/ui/icons';
import { pickValue } from './pick';

describe('templates for buckling', () => {
  it('are offered with the others and have a picture', () => { expect(ALL_TEMPLATES.length).toBe(TEMPLATES.length + STABILITY_TEMPLATES.length); expect(new Set(ALL_TEMPLATES.map(t => t.id)).size).toBe(ALL_TEMPLATES.length); for (const t of STABILITY_TEMPLATES) expect(thumbFor(t.id)).toMatch(/^<(path|circle|rect|text)/); });
  for (const t of STABILITY_TEMPLATES) for (const us of [false, true]) it(`${t.title}${us ? ' in US units' : ''}`, async () => {
    const { project, expected } = t.build(), p = us ? { ...emptyProject(), units: 'US' as const, graph: graphInUS(project.graph) } : project, e = new Engine(); await e.run(p);
    for (const n of p.graph.nodes) { const st = e.status(n.id); expect(st.state, `${n.label ?? n.type}: ${st.messages.join(' | ')}`).toBe('ok'); if (us) expect(n.label ?? '').not.toMatch(/mm\]|kN|MPa/); }
    if (!us) for (const x of expected) { const v = pickValue(e.outputs(x.node)[x.out], x); expect(Math.abs(v / x.value - 1), `${x.label}: ${v} and ${x.value}`).toBeLessThanOrEqual(x.tol); }
  });
});
