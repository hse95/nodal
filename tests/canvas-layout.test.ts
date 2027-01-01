import { describe, it, expect } from 'vitest';
import '../src/components';
import { registry, portsOf } from '../src/core/graph';
import type { ProjectFile } from '../src/core/types';
import { EXAMPLES } from '../src/examples';
import { TEMPLATES } from '../src/templates';
import { BENCHMARKS } from '../src/verify/load';
import { benchmarkAsComponents } from '../src/verify/explode';
import { nodeLayout, COMP_LABELS, HEADER, CompLabels, textWidth, headerNeed, inputRoom, ROW } from '../src/ui/nodeSize';
import { portLabel } from '../src/ui/portLabels';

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
/** Group frames (the same margins as on the canvas) that cross each other without one holding the other's components. */
function groupOverlaps(p: ProjectFile, mode: CompLabels): string[] {
  const b = new Map(boxes(p, mode).map((q, i) => [p.graph.nodes[i].id, q])), out: string[] = [];
  const f = p.graph.groups.map(g => { const q = g.nodes.map(id => b.get(id)!).filter(Boolean); return { name: g.label, ids: new Set(g.nodes), x0: Math.min(...q.map(r => r.x)) - 14, y0: Math.min(...q.map(r => r.y)) - 30, x1: Math.max(...q.map(r => r.x + r.w)) + 14, y1: Math.max(...q.map(r => r.y + r.h)) + 14 }; });
  for (let i = 0; i < f.length; i++) {
    for (let j = i + 1; j < f.length; j++) if (f[i].x0 < f[j].x1 && f[j].x0 < f[i].x1 && f[i].y0 < f[j].y1 && f[j].y0 < f[i].y1) out.push(`${f[i].name} / ${f[j].name}`);
    // A component standing inside a frame it does not belong to reads as part of that group.
    for (const n of p.graph.nodes) { const q = b.get(n.id)!; if (!f[i].ids.has(n.id) && q.x < f[i].x1 && f[i].x0 < q.x + q.w && q.y < f[i].y1 && f[i].y0 < q.y + q.h) out.push(`${q.name} in ${f[i].name}`); }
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
    // Labels start 11 units in from each edge; only the rows beside the icon and its caption matter.
    const top = ic.y - half - (ic.caption ? 6 : 0), end = ic.y + half + (ic.caption ? 6 : 0), text = (q: any, max?: number) => (q ? Math.min(max ?? 1e9, textWidth(l.full ? portLabel(n.type, q) : q.nick, 'label')) : 0);
    for (let r = 0; r * ROW < l.body; r++) {
      const y0 = HEADER + r * ROW + 4, y1 = y0 + ROW - 8; if (y1 <= top || y0 >= end) continue;
      const lin = text(inputs[r], l.linMax), lout = text(outputs[r], l.loutMax), w = Math.max(half, ic.capW / 2);
      if (ic.x - w < (lin ? 11 + lin - 0.5 : 8) || ic.x + w > l.w - (lout ? 10.5 + lout : 8)) out.push(`${name}: icon or caption touches a port label`);
    }
    inputs.forEach((q, r) => { if (inputRoom(l, n.type, r) < Math.min(text(q, l.linMax), 12)) out.push(`${name}: no room for ${q.name}`); });
    if (ic.caption && ic.capW < textWidth(ic.caption, 'caption')) out.push(`${name}: caption cut short`);
  }
  return out;
}

const graphs: [string, () => ProjectFile][] = [
  ...EXAMPLES.map(e => ['example ' + e.id, () => e.build().project] as [string, () => ProjectFile]),
  ...TEMPLATES.map(t => ['template ' + t.id, () => t.build().project] as [string, () => ProjectFile]),
  ...BENCHMARKS.map(b => ['benchmark ' + b.id + ' as components', () => benchmarkAsComponents(b)] as [string, () => ProjectFile]),
];

describe('group frames', () => {
  it('no two groups cross and no other component stands inside a group, in any example, template or benchmark', () => {
    expect(COMP_LABELS.flatMap(([mode]) => graphs.flatMap(([name, build]) => groupOverlaps(build(), mode).map(o => `${name} [${mode}]: ${o}`)))).toEqual([]);
  });
});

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
    expect(at('Span [m]').icon).toBeUndefined(); expect(at('Span [m]').bare).toBe(true);
  });
  it('no port is left with a bare letter or symbol that a reader has to guess', () => {
    const plain = new Set(['X', 'Y', 'Z', 'Arc', 'Box', 'Tag', 'Out', 'End', 'Day', 'Sun', 'Top', 'Web', 'Log', 'CSV', 'Set', 'Map', 'A', 'B', 'C', 'D', 'E', 'F', 'SDS', 'SD1', 'Fa', 'Fv']);
    const bad = registry.all().flatMap(d => [...d.inputs, ...d.outputs].filter(p => p.name.length <= 3 && portLabel(d.id, p) === p.name && !plain.has(p.name)).map(p => `${d.id} ${p.name}`));
    expect(bad).toEqual([]);
    for (const d of registry.all()) if (d.category === 'Structure') for (const p of [...d.inputs, ...d.outputs]) expect(['A', 'B', 'C', 'D', 'E', 'X', 'Y', 'Z', 'N', 'M', 'P', 'T'], `${d.id} ${p.name}`).not.toContain(portLabel(d.id, p));
  });
});
