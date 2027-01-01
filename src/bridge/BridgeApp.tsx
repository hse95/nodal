/** The Bridge Rating workspace: find a bridge in the public record, see what is known and assumed, and get its rating. */
import { createEffect, createMemo, createSignal, For, JSX, on, onCleanup, onMount, Show } from 'solid-js';
import './bridge.css';
import { ui, setUi, toast } from '../ui/store';
import { fmtNum } from '../core/graph';
import { KINDS, METHODS, NBI_URL, readRecord, recordQuery, TYPES, type BridgeRecord } from './record';
import { notCovered, type Fact, type Known } from './infer';
import { rateBridge, RULES, TONNE, type Observation, type Rated } from './rating';
import { SAMPLES } from './samples';
import { slabResponse } from './response';
import { BridgeScene, type Frame } from './landscape';
import { crackSound, engineSound, groanSound, setSound } from './sound';
import { bridgeReport } from './report';

const n1 = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '–');
const title = (r: BridgeRecord) => { const low = (t: string) => t.toLowerCase().replace(/(^|[\s(])\w/g, c => c.toUpperCase()).replace(/\bMc(\w)/g, (_, c) => 'Mc' + c.toUpperCase()); return `${low(r.crosses)} bridge`; };
const SOURCE: Record<Fact['source'], string> = { record: 'Public record', rule: 'Fixed rule', measured: 'Measured', plans: 'From plans' };
/** "39.10, -96.64", a map link that holds such a pair, or the number of a bridge. */
export function readPlace(t: string): { lat: number; lon: number } | { id: string } | null {
  const m = t.match(/@?(-?\d{1,2}\.\d{2,})\s*[,/ ]\s*(-?\d{1,3}\.\d{2,})/) ?? t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/); if (m) return { lat: Number(m[1]), lon: Number(m[2]) };
  const id = t.trim(); return /^[0-9A-Za-z .-]{3,15}$/.test(id) && /\d/.test(id) ? { id } : null;
}

export function BridgeApp(): JSX.Element {
  const [record, setRecord] = createSignal<BridgeRecord>(SAMPLES[0]), [found, setFound] = createSignal<BridgeRecord[]>([]), [busy, setBusy] = createSignal(''), [query, setQuery] = createSignal(''), [state, setState] = createSignal('20');
  const [known, setKnown] = createSignal<Known>({}), [seen, setSeen] = createSignal<Observation[]>([]), [rated, setRated] = createSignal<Rated | null>(null), [problem, setProblem] = createSignal(''), [method, setMethod] = createSignal<'lfr' | 'lrfr'>('lfr');
  const [play, setPlay] = createSignal(false), [k, setK] = createSignal(1), [stress, setStress] = createSignal(false), [sound, setSnd] = createSignal(true), [frame, setFrame] = createSignal<Frame | null>(null), [photo, setPhoto] = createSignal<string | null>(null), [pane, setPane] = createSignal<'scene' | 'data' | 'rating'>('scene');
  let host!: HTMLDivElement, scene: BridgeScene | null = null, s = -20, raf = 0, last = 0, wasYield = false;

  // ---- rating: recomputed whenever the record, a value or an observation changes
  createEffect(on([record, known, seen], () => {
    const r = record(), no = notCovered(r); setProblem(no ?? ''); if (no) { setRated(null); return; } setBusy('Rating the bridge…');
    setTimeout(() => { try { const q = rateBridge(r, known(), seen()); setRated(q); scene?.build(q.inferred.bridge, slabResponse(q.inferred.bridge), r.id); s = -20; } catch (e) { setProblem((e as Error).message); setRated(null); } setBusy(''); }, 30);
  }));
  const open = (r: BridgeRecord) => { setKnown({}); setSeen([]); setFound([]); setPhoto(null); setPlay(false); setRecord(r); };
  const find = async () => {
    const p = readPlace(query()); if (!p) { toast('Give coordinates such as 39.1024, -96.6437, a map link, or the number of a bridge.'); return; }
    setBusy('Asking the National Bridge Inventory…');
    try {
      const url = 'id' in p ? recordQuery({ state: state(), id: p.id }) : recordQuery({ ...p, radius: 3000 }), res = await fetch(url); if (!res.ok) throw new Error(`The service answered ${res.status}.`);
      const j = await res.json(); if (j.error) throw new Error(j.error.message ?? 'The service refused the question.'); const list: BridgeRecord[] = (j.features ?? []).map((f: any) => readRecord(f.attributes));
      if ('lat' in p) { const d = (r: BridgeRecord) => Math.hypot(r.lat - p.lat, (r.lon - p.lon) * Math.cos(p.lat * Math.PI / 180)); list.sort((a, b) => d(a) - d(b)); }
      if (!list.length) toast('No bridge found there. The public record holds bridges longer than 20 ft.', 6000); else if (list.length === 1) open(list[0]); setFound(list.length > 1 ? list.slice(0, 30) : []);
    } catch (e) { toast(`The bridge record could not be reached: ${(e as Error).message} The sample bridges work without it.`, 8000); } setBusy('');
  };
  const change = (key: string, text: string) => {
    const x = text.split(/[;,\s]+/).filter(Boolean).map(Number); if (x.some(v => !Number.isFinite(v))) { toast('Use numbers only.'); return; }
    const o: Known = { ...known(), from: { ...known().from } }; if (!x.length) { delete (o as any)[key]; delete o.from![key]; } else { (o as any)[key] = ['spans', 'bottom', 'top'].includes(key) ? x : x[0]; o.from![key] ??= 'plans'; } setKnown(o);
  };
  const origin = (key: string, v: 'measured' | 'plans') => setKnown({ ...known(), from: { ...known().from, [key]: v } });

  // ---- the picture
  onMount(() => {
    try { scene = new BridgeScene(host); } catch { setProblem('This browser cannot draw the 3D view. The rating works without it.'); return; }
    scene.look.dark = ui.theme === 'dark'; const q = rated(); if (q) scene.build(q.inferred.bridge, slabResponse(q.inferred.bridge), record().id);
    const ro = new ResizeObserver(() => scene?.resize()); ro.observe(host);
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop); const dt = Math.min(0.05, (t - last) / 1000 || 0.016); last = t; const now = rated(); if (!scene || !now) return;
      const L = now.inferred.bridge.spans.reduce((a, b) => a + b, 0); if (play()) { s += dt * 17; if (s > L + 75) s = -45; }
      scene.look.stress = stress(); const f = scene.pose({ s, k: k(), dir: 1 }), near = Math.max(0, 1 - Math.abs(s - 14 - L / 2) / (L / 2 + 70));
      if (play()) { engineSound(0.25 + 0.75 * near, 0.9 + 0.25 * k() / 2); if (f.newCracks) crackSound(Math.min(2, 0.6 + 0.2 * f.newCracks)); if (f.yielded && !wasYield) groanSound(); } wasYield = f.yielded; setFrame(f); scene.render();
    };
    raf = requestAnimationFrame(loop); onCleanup(() => { cancelAnimationFrame(raf); ro.disconnect(); engineSound(0); scene?.dispose(); scene = null; });
  });
  createEffect(() => { if (!play()) engineSound(0); });
  createEffect(on(() => ui.theme, t => { if (scene && rated()) { scene.look.dark = t === 'dark'; const b = rated()!.inferred.bridge; scene.build(b, slabResponse(b), record().id); } }, { defer: true }));
  onMount(() => { const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setUi('dialog', null); }; window.addEventListener('keydown', esc); onCleanup(() => window.removeEventListener('keydown', esc)); });

  const facts = createMemo(() => rated()?.inferred.facts ?? []), value = (f: Fact<any>) => (Array.isArray(f.value) ? f.value.map((x: number) => fmtNum(x, 5)).join(', ') : fmtNum(f.value, 5));
  const r = () => record(), rating = () => (method() === 'lfr' ? rated()?.lfr : rated()?.lrfr);
  const bars = createMemo(() => {
    const q = rated(); if (!q) return []; const rec = r().rating, e = 'reason' in q.kansas ? null : q.kansas, ton = (x: number) => x / TONNE;
    return (['inventory', 'operating'] as const).map(lv => ({ lv, calc: q.lfr.tons![lv], official: rec.tons && rec[lv] ? ton(rec[lv]!) : null, study: e ? { value: ton(e[lv].value), low: ton(e[lv].low), high: ton(e[lv].high) } : null }));
  }), top = () => Math.max(40, ...bars().flatMap(b => [b.calc, b.official ?? 0, b.study?.high ?? 0])) * 1.04;
  const addSeen = (kind: Observation['kind']) => setSeen([...seen(), { kind, face: 'bottom', span: Math.min(1, r().spans - 1), at: 0.5, percent: kind === 'loss' ? 10 : 0, note: '' }]);
  const edit = (i: number, o: Partial<Observation>) => setSeen(seen().map((x, j) => (j === i ? { ...x, ...o } : x)));

  return <div class="br" role="dialog" aria-modal="true" aria-label="Bridge Rating">
    <header class="br-top"><b>Bridge Rating</b><span class="br-beta">beta</span>
      <form class="br-find" onSubmit={e => { e.preventDefault(); void find(); }}><input type="search" value={query()} onInput={e => setQuery(e.currentTarget.value)} placeholder="Coordinates, a map link, or a bridge number" aria-label="Find a bridge" /><Show when={(() => { const p = readPlace(query()); return p && 'id' in p; })()}><input class="st" value={state()} onInput={e => setState(e.currentTarget.value)} aria-label="State code (20 is Kansas)" title="State code of the record: 20 is Kansas" /></Show><button class="primary" type="submit">Find</button></form>
      <div class="br-samples"><span>Try</span><For each={SAMPLES}>{x => <button classList={{ on: r().id === x.id }} onClick={() => open(x)}>{title(x).replace(' bridge', '')} {x.built}</button>}</For></div>
      <button class="br-close" aria-label="Close Bridge Rating" onClick={() => setUi('dialog', null)}>×</button></header>
    <nav class="br-tabs" role="tablist"><For each={[['scene', 'Bridge'], ['data', 'Data'], ['rating', 'Rating']] as const}>{([id, name]) => <button role="tab" aria-selected={pane() === id} classList={{ on: pane() === id }} onClick={() => setPane(id)}>{name}</button>}</For></nav>
    <Show when={found().length}><div class="br-found"><h3>{found().length} bridges nearby</h3><For each={found()}>{x => <button onClick={() => open(x)}><b>{title(x)}</b><span>{x.built} · {KINDS[x.kind] ?? 'other'} {TYPES[x.type] ?? ''} · {n1(x.length, 0)} ft</span><Show when={notCovered(x)}><em>not covered yet</em></Show></button>}</For><button class="link" onClick={() => setFound([])}>Close the list</button></div></Show>
    <main data-pane={pane()}>
      <section class="br-data" aria-label="What is known about the bridge">
        <h2>{title(r())}</h2><p class="sub">{r().carries} · number {r().id.replace(/^0+/, '')}<br />{r().built}{r().rebuilt > r().built ? `, rebuilt ${r().rebuilt}` : ''} · {KINDS[r().kind] ?? 'other'} {TYPES[r().type] ?? ''} · {r().spans} span{r().spans === 1 ? '' : 's'} · {n1(r().length, 0)} ft long, {n1(r().deck, 1)} ft wide<Show when={r().lat}><br /><a href={`https://www.google.com/maps/@?api=1&map_action=map&center=${r().lat},${r().lon}&zoom=19&basemap=satellite`} target="_blank" rel="noreferrer">Open the place on a map</a></Show></p>
        <Show when={problem()}><p class="br-no">{problem()}</p></Show>
        <For each={[['record', 'From the public record'], ['rule', 'By fixed rules, until you know better'], ['own', 'Given by you']] as const}>{([src, head]) => { const list = () => facts().filter(f => (src === 'own' ? f.source === 'plans' || f.source === 'measured' : f.source === src)); return <Show when={list().length}><h3>{head}</h3><For each={list()}>{f => <div class="br-fact" title={f.why}><label><span>{f.label}</span><span class="v"><Show when={f.key !== 'condition'} fallback={<b>{value(f)}</b>}><input value={value(f)} onChange={e => change(f.key, e.currentTarget.value)} aria-label={f.label} /></Show><i>{f.unit}</i></span></label><small>{f.why}<Show when={src === 'own'}> <select value={f.source} onChange={e => origin(f.key, e.currentTarget.value as 'plans')} aria-label="Where the value comes from"><option value="plans">from plans</option><option value="measured">measured</option></select> <button class="link" onClick={() => change(f.key, '')}>undo</button></Show></small></div>}</For></Show>; }}</For>
        <Show when={rated()}><h3>What you see at the bridge</h3>
          <For each={seen()}>{(o, i) => <div class="br-seen"><select value={o.kind} onChange={e => edit(i(), { kind: e.currentTarget.value as 'crack' })} aria-label="What"><option value="crack">Crack</option><option value="loss">Bars lost to rust</option></select><select value={o.face} onChange={e => edit(i(), { face: e.currentTarget.value as 'top' })} aria-label="Face"><option value="bottom">bottom, span</option><option value="top">top, pier</option></select><input type="number" min="1" max={r().spans} value={o.span + 1} onChange={e => edit(i(), { span: Math.max(0, Number(e.currentTarget.value) - 1) })} aria-label="Number of the span or pier" /><Show when={o.kind === 'loss'} fallback={<label>at <input type="number" min="0" max="100" value={Math.round(o.at * 100)} onChange={e => edit(i(), { at: Number(e.currentTarget.value) / 100 })} aria-label="Place along the span in percent" /> %</label>}><label><input type="number" min="0" max="95" value={o.percent} onChange={e => edit(i(), { percent: Number(e.currentTarget.value) })} aria-label="Loss in percent" /> % lost</label></Show><button class="link" aria-label="Remove" onClick={() => setSeen(seen().filter((_, j) => j !== i()))}>×</button></div>}</For>
          <div class="row"><button onClick={() => addSeen('crack')}>Add a crack</button><button onClick={() => addSeen('loss')}>Add lost bars</button><label class="btn">Add a photo<input type="file" accept="image/*" onChange={e => { const f = e.currentTarget.files?.[0]; if (!f) return; const fr = new FileReader(); fr.onload = () => setPhoto(String(fr.result)); fr.readAsDataURL(f); }} /></label></div>
          <Show when={photo()}>{p => <figure class="br-photo"><img src={p()} alt="Your photo of the bridge" /><figcaption>The photo stays in this browser. It changes nothing by itself: write down what you see above.</figcaption></figure>}</Show>
          <p class="muted small">A crack is recorded and shown in the report. Lost bars lower the strength of that span.</p></Show>
      </section>
      <section class="br-scene" aria-label="The bridge in its surroundings"><div class="br-view" ref={host} />
        <div class="br-views"><For each={[['side', 'Side'], ['road', 'Driver'], ['under', 'Creek'], ['top', 'Above']] as const}>{([id, name]) => <button onClick={() => scene?.view(id)}>{name}</button>}</For></div>
        <Show when={busy()}><div class="br-busy">{busy()}</div></Show>
        <Show when={rated()}><div class="br-live" classList={{ bad: !!frame()?.yielded }}><b>{frame()?.yielded ? 'The bars yield' : `${n1(100 * (frame()?.use ?? 0), 0)} % of the strength`}</b><span>deflection {n1(frame()?.deflection ?? 0, 2)} in (drawn ×150) · {frame()?.cracked ?? 0} cracks</span></div>
          <div class="br-bar"><button class="primary" onClick={() => setPlay(!play())} aria-pressed={play()}>{play() ? 'Stop' : 'Drive a truck across'}</button>
            <label>Truck <input type="range" min="0.5" max="6" step="0.1" value={k()} onInput={e => { setK(Number(e.currentTarget.value)); }} aria-label="Weight of the truck" /><b>{n1(36 * k(), 0)} tons</b></label>
            <button classList={{ on: stress() }} aria-pressed={stress()} onClick={() => setStress(!stress())}>Stress colors</button><button classList={{ on: sound() }} aria-pressed={sound()} onClick={() => { setSnd(!sound()); setSound(sound()); }}>{sound() ? 'Sound on' : 'Sound off'}</button><button onClick={() => { scene?.heal(); setK(1); }}>Reset</button></div></Show>
      </section>
      <section class="br-rating" aria-label="Rating"><Show when={rated()} fallback={<p class="muted">No rating yet.</p>}>{q => <>
        <div class="br-seg" role="tablist"><button role="tab" classList={{ on: method() === 'lfr' }} aria-selected={method() === 'lfr'} onClick={() => setMethod('lfr')}>HS20 (LFR)</button><button role="tab" classList={{ on: method() === 'lrfr' }} aria-selected={method() === 'lrfr'} onClick={() => setMethod('lrfr')}>HL-93 (LRFR)</button></div>
        <div class="br-big"><div><span>Inventory</span><b>{rating()!.tons ? n1(rating()!.tons!.inventory) : n1(rating()!.inventory, 2)}</b><i>{rating()!.tons ? `tons · factor ${n1(rating()!.inventory, 2)}` : 'rating factor'}</i></div><div><span>Operating</span><b>{rating()!.tons ? n1(rating()!.tons!.operating) : n1(rating()!.operating, 2)}</b><i>{rating()!.tons ? `tons · factor ${n1(rating()!.operating, 2)}` : 'rating factor'}</i></div></div>
        <p class="br-gov">Governed by bending at <b>{rating()!.governing.where}</b>, {rating()!.governing.vehicle}.</p>
        <Show when={method() === 'lfr'}><h3>Held against other sources</h3><For each={bars()}>{b => <div class="br-cmp"><h4>{b.lv === 'inventory' ? 'Inventory' : 'Operating'}, tons of HS20</h4>
          <Bar name="Calculated here" v={b.calc} max={top()} cls="calc" /><Show when={b.official !== null}><Bar name="Official record" v={b.official!} max={top()} cls="off" /></Show><Show when={b.study}>{t => <Bar name="Kansas study" v={t().value} max={top()} cls="study" low={t().low} high={t().high} />}</Show></div>}</For>
          <p class="muted small">Official record: {METHODS[r().rating.method] ?? 'method not given'}{r().inspected ? '' : ''}. <Show when={'reason' in q().kansas} fallback={<>Kansas study: University of Kansas for KDOT, K-TRAN KU-22-2 (2026), from the record alone; the thin line is its 95 % range.</>}>{(q().kansas as { reason: string }).reason}</Show></p></Show>
        <h3>Every section</h3><table class="br-table"><thead><tr><th>Section</th><th title="Dead load moment">Dead</th><th title="Live load moment with impact">Truck</th><th title="Design strength φMn">Strength</th><th>Inv.</th><th>Opr.</th></tr></thead><tbody><For each={rating()!.points}>{p => <tr classList={{ gov: p === rating()!.governing }}><td>{p.where}</td><td>{n1(p.MDC + p.MDW)}</td><td>{n1(p.MLL)}</td><td>{n1(p.C)}</td><td>{n1(p.inventory, 2)}</td><td>{n1(p.operating, 2)}</td></tr>}</For></tbody></table><p class="muted small">Moments in kip·ft per foot of width.</p>
        <For each={rating()!.notes}>{t => <p class="br-note">{t}</p>}</For>
        <div class="row"><button class="primary" onClick={() => bridgeReport(q(), seen(), scene?.picture() ?? null, photo())}>Report</button></div>
        <p class="br-finger">Rating ID <b>{q().fingerprint}</b><br /><span>The same bridge with the same inputs always gives this ID and these numbers. Rules: {RULES}. No AI takes part in the calculation.</span></p>
        <p class="muted small">For study and screening. An official rating needs a licensed engineer, the plans and an inspection.</p></>}</Show></section>
    </main><footer class="br-foot">Record: National Bridge Inventory, U.S. Department of Transportation <a href={NBI_URL.replace('/0/query', '')} target="_blank" rel="noreferrer">(source)</a>. The surroundings are a sketch.</footer>
  </div>;
}
function Bar(p: { name: string; v: number; max: number; cls: string; low?: number; high?: number }): JSX.Element {
  const w = (x: number) => `${Math.min(100, Math.max(0, 100 * x / p.max))}%`;
  return <div class={`br-b ${p.cls}`}><span>{p.name}</span><div class="t"><i style={{ width: w(p.v) }} /><Show when={p.high}><em style={{ left: w(p.low!), width: `calc(${w(p.high!)} - ${w(p.low!)})` }} /></Show></div><b>{n1(p.v)}</b></div>;
}
