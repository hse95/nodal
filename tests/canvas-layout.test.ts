import { describe, it, expect } from 'vitest';
import '../src/components';
import { registry, portsOf } from '../src/core/graph';
import type { ProjectFile } from '../src/core/types';
import { EXAMPLES } from '../src/examples';
import { TEMPLATES } from '../src/templates';
import { BENCHMARKS } from '../src/verify/load';
import { benchmarkAsComponents } from '../src/verify/explode';
import { nodeLayout, COMP_LABELS, HEADER, CompLabels, textWidth, headerNeed } from '../src/ui/nodeSize';

/**
 * Every graph that Nodal lays out itself (examples, templates, benchmarks opened as components) is laid out in
 * every display mode of View > Components on the canvas, and checked: no two components overlap, and inside each
 * component the middle icon stays clear of the port labels and inside the component.
 */
interface Box { name: string; x: number; y: number; w: number; h: number }
const GAP = 4;   // components closer than this look joined

function boxes(p: ProjectFile, mode: CompLabels): Box[] {
  return p.graph.nodes.map(n => {
    const def = registry.get(n.type), { inputs, outputs } = portsOf(n, p), l = nodeLayout(n, def, inputs, outputs, mode);
    return { name: n.label ?? def?.name ?? n.type, x: n.x, y: n.y, w: l.w, h: l.h };
  });
}
function overlaps(p: ProjectFile, mode: CompLabels): string[] {
  const b = boxes(p, mode), out: string[] = [];
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
    const a = b[i], c = b[j];
    if (a.x < c.x + c.w + GAP && c.x < a.x + a.w + GAP && a.y < c.y + c.h + GAP && c.y < a.y + a.h + GAP) out.push(`${a.name} / ${c.name}`);
  }
  return out;
}
function insideTrouble(p: ProjectFile, mode: CompLabels): string[] {
  const out: string[] = [];
  for (const n of p.graph.nodes) {
    const def = registry.get(n.type), { inputs, outputs } = portsOf(n, p), l = nodeLayout(n, def, inputs, outputs, mode);
    if (l.hdIcon === !!l.icon) out.push(`${n.label ?? def?.name ?? n.type}: icon shown ${l.icon ? 'twice' : 'nowhere'}`);
    const ic = l.icon; if (!ic) continue;
    const half = ic.size / 2, name = n.label ?? def?.name ?? n.type;
    if (ic.x - half < 0 || ic.x + half > l.w || ic.y - half < HEADER || ic.y + half > HEADER + l.body) out.push(`${name}: icon outside the body`);
    // Labels start 11 units in from each edge; their widths are those the layout used (capped where it cut them short).
    const lin = l.linMax ?? Math.max(0, ...inputs.map(q => textWidth(l.full ? q.name : q.nick, 'label')));
    const lout = l.loutMax ?? Math.max(0, ...outputs.map(q => textWidth(l.full ? q.name : q.nick, 'label')));
    if (ic.x - half < 11 + lin || ic.x + half > l.w - 11 - lout) out.push(`${name}: icon touches a port label`);
    if (ic.caption && (ic.x - ic.capW / 2 < 11 + lin || ic.x + ic.capW / 2 > l.w - 11 - lout)) out.push(`${name}: caption touches a port label`);
    if (ic.caption && ic.capW < 40) out.push(`${name}: caption too narrow`);
  }
  return out;
}

const graphs: [string, () => ProjectFile][] = [
  ...EXAMPLES.map(e => ['example ' + e.id, () => e.build().project] as [string, () => ProjectFile]),
  ...TEMPLATES.map(t => ['template ' + t.id, () => t.build().project] as [string, () => ProjectFile]),
  ...BENCHMARKS.map(b => ['benchmark ' + b.id + ' as components', () => benchmarkAsComponents(b)] as [string, () => ProjectFile]),
];

describe('canvas layout in every display mode', () => {
  for (const [mode, label] of COMP_LABELS) {
    it(`${label}: no component overlaps another, in any example, template or benchmark`, () => {
      const bad = graphs.flatMap(([name, build]) => overlaps(build(), mode).map(o => `${name}: ${o}`));
      if (process.env.LIST) console.log(mode + ' ' + bad.length + '\n' + bad.join('\n'));
      expect(bad).toEqual([]);
    });
    it(`${label}: the middle icon stays inside its component and clear of the labels`, () => {
      const bad = graphs.flatMap(([name, build]) => insideTrouble(build(), mode).map(o => `${name}: ${o}`));
      expect(bad).toEqual([]);
    });
  }
  it('every name fits its header; other modes grow a component by at most 40 units over the compact size, never in height', () => {
    for (const [, build] of graphs) {
      const p = build();
      for (const n of p.graph.nodes) {
        const def = registry.get(n.type), { inputs, outputs } = portsOf(n, p), nm = n.label ?? def?.name ?? n.type;
        const short = nodeLayout(n, def, inputs, outputs, 'short');
        expect(short.icon).toBeUndefined(); expect(short.full).toBe(false);
        for (const [m] of COMP_LABELS) {
          const l = nodeLayout(n, def, inputs, outputs, m);
          if (def?.widget !== 'note' && !n.w) expect(l.w, `${nm} in ${m}`).toBeGreaterThanOrEqual(headerNeed(nm, l.hdIcon) - 0.01);
          expect(l.w).toBeGreaterThanOrEqual(short.w - 0.01); expect(l.w).toBeLessThanOrEqual(short.w + 40.01); expect(l.h).toBe(short.h);
        }
      }
    }
  });
  it('a renamed component shows what it is under the icon; widgets such as sliders are left as they are', () => {
    const p = EXAMPLES.find(e => e.id === 'quick-truss')!.build().project;
    const at = (label: string) => { const n = p.graph.nodes.find(q => q.label === label)!; const def = registry.get(n.type), { inputs, outputs } = portsOf(n, p); return nodeLayout(n, def, inputs, outputs, 'icon-full'); };
    expect(at('Left support').icon?.caption).toBe('Construct Point');
    expect(at('Span [m]').icon).toBeUndefined(); expect(at('Span [m]').full).toBe(false);
  });
});
