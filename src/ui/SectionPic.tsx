/** Pictures of a cross-section: a small one on the canvas component, and a drawing with dimensions in the Inspector. */
import { For, JSX, Show, createMemo } from 'solid-js';
import { engine, project, runTick } from './store';
import { holesOf, type Section } from '../fe/model';
import { unitSystem } from '../fe/units';
import { fmtNum } from '../core/graph';

const box = (s: Section) => { const o = s.shape!.outer, y = o.map(q => q[0]), z = o.map(q => q[1]); return { y0: Math.min(...y), y1: Math.max(...y), z0: Math.min(...z), z1: Math.max(...z) }; };
/** The outline and its holes as one path, z upward, scaled by `f` about the middle of the shape and moved to (cx, cy). */
function path(s: Section, f: number, cx: number, cy: number): string {
  const b = box(s), my = (b.y0 + b.y1) / 2, mz = (b.z0 + b.z1) / 2;
  return [s.shape!.outer, ...holesOf(s.shape!)].map(r => 'M' + r.map(q => `${((q[0] - my) * f + cx).toFixed(2)} ${(cy - (q[1] - mz) * f).toFixed(2)}`).join('L') + 'Z').join('');
}
/** Bars and strands of a Reinforced Section: y, z, diameter [m] and 1 for a strand. */
type Drawn = Section & { steel?: number[][] };
/** The bars as circles, in the same scale and place as `path`. */
function Steel(props: { s: Drawn; f: number; cx: number; cy: number; min: number }): JSX.Element {
  const b = createMemo(() => box(props.s)); return <For each={props.s.steel ?? []}>{q => <circle class={q[3] ? 'strand' : 'bar'} cx={((q[0] - (b().y0 + b().y1) / 2) * props.f + props.cx).toFixed(2)} cy={(props.cy - (q[1] - (b().z0 + b().z1) / 2) * props.f).toFixed(2)} r={Math.max(props.min, q[2] / 2 * props.f).toFixed(2)} />}</For>;
}
/** The first cross-section that a component gives, when it has a real outline. */
export function sectionOfNode(id: string, type: string): Drawn | null {
  if (type === 'fe.rc.section') { void runTick(); const r = engine.outputs(id)[0]?.first() as any; return r?.k === 'rc-section' ? { ...r.section, steel: r.steel } : null; }
  if (!type.startsWith('fe.sec.')) return null;
  void runTick(); const s = engine.outputs(id)[0]?.first() as any;
  return s?.k === 'section' && s.shape?.outer?.length ? s : null;
}
/** The true shape of the section in place of the component icon. */
export function SectionIcon(props: { section: Drawn; size: number; color?: string }): JSX.Element {
  const px = () => Math.round(props.size * 26 / 24), d = createMemo(() => { const b = box(props.section), f = 24 / Math.max(b.y1 - b.y0, b.z1 - b.z0); return { f, p: path(props.section, f, 13, 13) }; });
  return <svg class="ico-img" width={px()} height={px()} viewBox="0 0 26 26" aria-hidden="true"><path d={d().p} fill={props.color ?? '#2f6fd6'} fill-opacity="0.28" fill-rule="evenodd" stroke={props.color ?? '#2f6fd6'} stroke-width="1.2" stroke-linejoin="round" /><g fill={props.color ?? '#2f6fd6'}><Steel s={props.section} f={d().f} cx={13} cy={13} min={0.9} /></g></svg>;
}
/** A small picture of a section with its name and size, shown beside the model in the 3D view. */
export function SectionChip(props: { section: Section }): JSX.Element {
  const c = createMemo(() => { const s = props.section, b = box(s), u = unitSystem(project.units), y = b.y1 - b.y0, z = b.z1 - b.z0, f = Math.min(96 / y, 56 / z), n = (x: number) => fmtNum(x / u.dim.f, 4); return { w: y * f + 3, h: z * f + 3, d: path(s, f, y * f / 2 + 1.5, z * f / 2 + 1.5), size: `${n(y)} × ${n(z)} ${u.dim.label}` }; });
  return <figure title={`${props.section.name}: ${c().size} (width × depth)`}><svg width={c().w} height={c().h} viewBox={`0 0 ${c().w} ${c().h}`} aria-hidden="true"><path d={c().d} fill-rule="evenodd" /></svg><figcaption><b>{props.section.name}</b><span>{c().size}</span></figcaption></figure>;
}
/** The section to scale with its width, depth and the distances from the member axis to the top and the bottom. */
export function SectionPicture(props: { section: Drawn }): JSX.Element {
  const W = 260, pic = createMemo(() => {
    const s = props.section, b = box(s), u = unitSystem(project.units), f = Math.min((W - 96) / (b.y1 - b.y0), 126 / (b.z1 - b.z0)), w = (b.y1 - b.y0) * f, h = (b.z1 - b.z0) * f, cx = 44 + (W - 96) / 2, cy = 14 + h / 2;
    const l = cx - w / 2, r = cx + w / 2, t = cy - h / 2, bot = cy + h / 2, axis = t + b.z1 * f, x0 = l - b.y0 * f, val = (x: number) => fmtNum(x / u.dim.f, 4);
    return { H: h + 48, f, d: path(s, f, cx, cy), l, r, t, bot, axis, x0, cx, cy, wide: `${val(b.y1 - b.y0)} ${u.dim.label}`, deep: val(b.z1 - b.z0), top: val(b.z1), bottom: val(-b.z0), topAt: b.z1 * f < 16 ? t - 2 : (t + axis) / 2 + 4, bottomAt: -b.z0 * f < 16 ? bot + 9 : (bot + axis) / 2 + 4 };
  });
  return <figure class="sec-pic"><svg viewBox={`0 0 ${W} ${pic().H}`} role="img" aria-label={`${props.section.name}: ${pic().wide} wide, ${pic().deep} deep`}>
    <path class="face" d={pic().d} fill-rule="evenodd" />
    <Steel s={props.section} f={pic().f} cx={pic().cx} cy={pic().cy} min={1.2} />
    <path class="axis" d={`M${pic().l - 8} ${pic().axis}H${pic().r + 8}M${pic().x0} ${pic().t - 6}V${pic().bot + 6}`} />
    <path class="dim" d={`M${pic().l} ${pic().bot + 14}H${pic().r}M${pic().l} ${pic().bot + 10}v8M${pic().r} ${pic().bot + 10}v8M${pic().l - 16} ${pic().t}V${pic().bot}M${pic().l - 20} ${pic().t}h8M${pic().l - 20} ${pic().bot}h8M${pic().r + 16} ${pic().t}V${pic().bot}M${pic().r + 12} ${pic().t}h8M${pic().r + 12} ${pic().axis}h8M${pic().r + 12} ${pic().bot}h8`} />
    <text x={pic().cx} y={pic().bot + 28} text-anchor="middle">{pic().wide}</text>
    <text x={pic().l - 22} y={pic().cy + 4} text-anchor="end">{pic().deep}</text>
    <text x={pic().r + 22} y={pic().topAt}>{pic().top}</text>
    <text x={pic().r + 22} y={pic().bottomAt}>{pic().bottom}</text>
  </svg><Show when={props.section.shape!.standIn}><figcaption class="muted">Only the properties of this section are known, so it is drawn as a solid rectangle with the same area and stiffness. Give it an Outline to see the true shape.</figcaption></Show></figure>;
}
