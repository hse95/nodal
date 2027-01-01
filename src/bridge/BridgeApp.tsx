/** The Bridge Rating workspace: find or describe a bridge, confirm it, see what is known and assumed, get its rating step by step, and share it as a Nodal file. */
import { batch, createEffect, createMemo, createSignal, For, JSX, on, onCleanup, onMount, Show } from 'solid-js';
import './bridge.css';
import { ui, setUi, toast, engine, project, openProject, download } from '../ui/store';
import { Tex } from '../ui/Tex';
import { fmtNum } from '../core/graph';
import { alertsOf, bridgeName, FORMS, formOf, handRecord, KINDS, METHODS, NBI_URL, STATE_NAMES, TYPES, type BridgeRecord, type HandBridge } from './record';
import { findBridges, HOW } from './lookup';
import { notCovered, type Fact, type Known } from './infer';
import { ask as need, inferBridge, missing, official, officialTons, rateBridge, RULES, byOf, standing, type Inferred, type Observation, type Rated } from './rating';
import { EXAMPLES } from './samples';
import { girderResponse, slabResponse } from './response';
import { BridgeScene, type Body, type Frame } from './landscape';
import { crackSound, engineSound, groanSound, setSound } from './sound';
import { bridgeReport } from './report';
import { crossSection, elevation, pushCurve } from './figures';
import { runPush } from './run';
import type { Push } from './push';
import { bridgeOnCanvas, bridgeProject } from './canvas';
import { REFS } from './refs';
import { CHECKS, type CheckLine } from './steps';

const n1 = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '–');
const kindOf = (r: BridgeRecord) => (notCovered(r) ? `${KINDS[r.kind] ?? 'other'} ${TYPES[r.type] ?? ''}` : `${formOf(r).continuous && r.spans > 1 ? 'continuous ' : ''}${formOf(r).form}`);
const mapLink = (r: BridgeRecord) => `https://www.google.com/maps/@?api=1&map_action=map&center=${r.lat},${r.lon}&zoom=19&basemap=satellite`;
const streetLink = (r: BridgeRecord) => `https://www.mapillary.com/app/?lat=${r.lat}&lng=${r.lon}&z=18`;
const bodyOf = (q: Inferred): Body => { const b = q.bridge; return { width: b.width, roadway: b.roadway, ...('kind' in b ? { girders: { outline: q.outline!, count: b.count, spacing: b.spacing, deck: b.deck.t, steel: b.kind === 'steel' } } : {}) }; };
const answerOf = (q: Inferred) => ('kind' in q.bridge ? girderResponse(q.bridge) : slabResponse(q.bridge));
const BLANK: HandBridge = { name: '', lat: 0, lon: 0, form: 'concrete slab', continuous: true, spans: [30, 40, 30], width: 30, roadway: 27, skew: 0, built: 1980, load: 'HS20', condition: 7, surface: '0' };

export function BridgeApp(): JSX.Element {
  const look = () => bridgeOnCanvas(project, id => engine.outputs(id)[0]?.first()), held = look();
  // A file that was just opened may still be solving: take its bridge as soon as it is there.
  if (!held && project.graph.nodes.some(n => n.type === 'bridge.inputs')) { let tries = 0; const wait = setInterval(() => { const b = look(); if (b) { setMethod(rateBy(b.record)); setRecord(b.record); setKnown(b.known); setSeen(b.seen); } if (b || ++tries > 60) clearInterval(wait); }, 200); onCleanup(() => clearInterval(wait)); }
  const [record, setRecord] = createSignal<BridgeRecord>(held?.record ?? EXAMPLES[0].record), [found, setFound] = createSignal<BridgeRecord[]>([]), [ask, setAsk] = createSignal<BridgeRecord | null>(null), [hand, setHand] = createSignal<HandBridge | null>(null), [busy, setBusy] = createSignal(''), [query, setQuery] = createSignal('');
  let good: { r: BridgeRecord; k: Known; o: Observation[] } | null = null; // the last input that gave a rating
  const [known, setKnown] = createSignal<Known>(held ? held.known : EXAMPLES[0].known), [seen, setSeen] = createSignal<Observation[]>(held?.seen ?? []), [rated, setRated] = createSignal<Rated | null>(null), [shape, setShape] = createSignal<Inferred | null>(null), [problem, setProblem] = createSignal(''), [method, setMethod] = createSignal<'lfr' | 'lrfr'>('lfr'), [chosen, setChosen] = createSignal(-1);
  const [play, setPlay] = createSignal(false), [k, setK] = createSignal(1), [stress, setStress] = createSignal(false), [sound, setSnd] = createSignal(true), [frame, setFrame] = createSignal<Frame | null>(null), [photo, setPhoto] = createSignal<string | null>(null), [pane, setPane] = createSignal<'scene' | 'data' | 'rating'>('scene'), [push, setPush] = createSignal<Push | null>(null), [pushing, setPushing] = createSignal(false), [drawn, setDrawn] = createSignal(1);
  let host!: HTMLDivElement, scene: BridgeScene | null = null, s = -20, raf = 0, last = 0, wasYield = false, shown: Inferred | null = null;
  const show = (q: Inferred) => { if (!scene) return; shown = q; scene.look.dark = ui.theme === 'dark'; scene.build(bodyOf(q), answerOf(q), record().id + bridgeName(record())); setDrawn(scene.look.exaggerate); };

  // ---- rating: recomputed whenever the record, a value or an observation changes
  createEffect(on([record, known, seen], () => {
    const r = record(), no = notCovered(r); setProblem(no ?? ''); setPush(null); setChosen(-1); if (no || rated()?.record !== r) { setRated(null); setShape(null); } /* never the numbers of one bridge under the name of another */ if (no) return; setBusy('Calculating…');
    setTimeout(() => {
      try { const b = inferBridge(r, known()), open = missing(b).length > 0, q = open ? null : rateBridge(r, known(), seen()); setShape(q?.inferred ?? b); setRated(q); show(q?.inferred ?? b); s = -20; good = { r, k: known(), o: seen() }; }
      catch (e) { if (good?.r === r && (good.k !== known() || good.o !== seen())) { const g = good; toast(`${(e as Error).message} The value was not taken.`, 9000); batch(() => { setKnown(g.k); setSeen(g.o); }); } else { setProblem((e as Error).message); setRated(null); } }
      setBusy('');
    }, 30);
  }));
  const rateBy = (r: BridgeRecord) => (byOf(r) === 'LRFR' ? 'lrfr' : 'lfr') as 'lfr' | 'lrfr'; setMethod(rateBy(record()));
  const open = (r: BridgeRecord, k: Known = {}) => batch(() => { setKnown(k); setSeen([]); setFound([]); setAsk(null); setHand(null); setPhoto(null); setPlay(false); setMethod(rateBy(r)); setRecord(r); });
  const confirm = (r: BridgeRecord) => { open(r); setPane('rating'); };
  const find = async () => {
    const text = query().trim(); if (!text) return; setBusy('Looking in the public record…'); setFound([]); setAsk(null);
    try {
      const list = await findBridges(text);
      if (!list.length) toast('No bridge found. The record holds US bridges longer than 20 ft. For any other bridge, enter it by hand.', 7000); else if (list.length === 1) setAsk(list[0]); else setFound(list.slice(0, 30));
    } catch (e) { toast((e as Error).message === HOW ? HOW : `The public record could not be reached: ${(e as Error).message} A bridge can still be entered by hand.`, 8000); } setBusy('');
  };
  const LISTS = ['spans', 'bottom', 'top', 'plates', 'pierPlates', 'stirrups'], change = (key: string, text: string) => {
    const o: Known = { ...known(), from: { ...known().from } }; if (!text.trim()) { delete (o as any)[key]; delete o.from![key]; setKnown(o); return; } if (key === 'girder' || (key === 'plates' && /[a-z]/i.test(text))) { if (/^[\d.,;\s]+$/.test(text)) { o.plates = text.split(/[;,\s]+/).filter(Boolean).map(Number); delete o.girder; o.from!.plates = 'plans'; } else { o.girder = text.trim(); delete o.plates; o.from!.girder = 'plans'; } setKnown(o); return; }
    const x = text.split(/[;,\s]+/).filter(Boolean).map(Number); if (x.some(v => !Number.isFinite(v))) { toast('Use numbers only.'); return; } (o as any)[key] = LISTS.includes(key) ? x : x[0]; o.from![key] ??= 'plans'; setKnown(o);
  };
  const origin = (key: string, v: 'measured' | 'plans') => setKnown({ ...known(), from: { ...known().from, [key]: v } });
  const toLimit = async () => { const q = rated(); if (!q || pushing()) return push(); setPushing(true); try { const p = await runPush(q.inferred.bridge); if (rated() === q) setPush(p); return p; } catch (e) { toast((e as Error).message, 8000); return null; } finally { setPushing(false); } };
  const file = () => bridgeProject(rated()!, known(), seen());
  const save = () => { download(`${bridgeName(record())}.nodal`, JSON.stringify(file(), null, 1), 'application/json'); };
  const toCanvas = () => { openProject(file(), true); setUi('dialog', null); toast('The bridge is on the canvas, one component for each step. Undo brings your earlier work back.', 7000); };
  const report = async () => { const q = rated()!; await bridgeReport(q, seen(), scene?.picture() ?? null, photo(), push()); };

  // ---- the picture
  onMount(() => {
    try { scene = new BridgeScene(host); } catch { setProblem('This browser cannot draw the 3D view. The rating works without it.'); return; }
    const q = shape(); if (q) show(q); const ro = new ResizeObserver(() => scene?.resize()); ro.observe(host);
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop); const dt = Math.min(0.05, (t - last) / 1000 || 0.016); last = t; if (!scene || !shown) return;
      const L = shown.bridge.spans.reduce((a, b) => a + b, 0); if (play()) { s += dt * 17; if (s > L + 75) s = -45; }
      scene.look.stress = stress(); const f = scene.pose({ s, k: k(), dir: 1 }), near = Math.max(0, 1 - Math.abs(s - 14 - L / 2) / (L / 2 + 70));
      if (play()) { engineSound(0.25 + 0.75 * near, 0.9 + 0.25 * k() / 2); if (f.newCracks) crackSound(Math.min(2, 0.6 + 0.2 * f.newCracks)); if (f.yielded && !wasYield) groanSound(); } wasYield = f.yielded; setFrame(f); scene.render();
    };
    raf = requestAnimationFrame(loop); onCleanup(() => { cancelAnimationFrame(raf); ro.disconnect(); engineSound(0); scene?.dispose(); scene = null; });
  });
  createEffect(() => { if (!play()) engineSound(0); });
  createEffect(on(() => ui.theme, () => { const q = shape(); if (q) show(q); }, { defer: true }));
  onMount(() => { const esc = (e: KeyboardEvent) => { if (e.key !== 'Escape') return; if (hand() || ask() || found().length) { setHand(null); setAsk(null); setFound([]); } else setUi('dialog', null); }; window.addEventListener('keydown', esc); onCleanup(() => window.removeEventListener('keydown', esc)); });

  const facts = createMemo(() => shape()?.facts ?? []), lack = createMemo(() => { const q = shape(); return q ? missing(q) : []; }), value = (f: Fact<any>) => (Array.isArray(f.value) ? f.value.map((x: number) => fmtNum(x, 5)).join(', ') : typeof f.value === 'number' ? fmtNum(f.value, 5) : f.value);
  const r = () => record(), rating = () => (method() === 'lfr' ? rated()!.lfr : rated()!.lrfr), own = () => (rated()!.by === 'LRFR' ? rated()!.lrfr : rated()!.lfr), unit = () => (rated()!.by === 'LRFR' ? 'HL-93 factor × 36 tons (LRFR)' : 'HS20 truck (LFR)'), line = (): CheckLine => rating().lines[chosen()] ?? rating().governing, compare = createMemo(() => { const q = rated(); return q ? official(q) : null; });
  const addSeen = (kind: Observation['kind']) => setSeen([...seen(), { kind, face: 'bottom', span: Math.min(1, r().spans - 1), at: 0.5, percent: kind === 'loss' ? 10 : 0, note: '' }]), edit = (i: number, o: Partial<Observation>) => setSeen(seen().map((x, j) => (j === i ? { ...x, ...o } : x)));

  return <div class="br" role="dialog" aria-modal="true" aria-label="Bridge Rating">
    <header class="br-top"><b>Bridge Rating</b><span class="br-beta">beta</span>
      <form class="br-find" onSubmit={e => { e.preventDefault(); void find(); }}><input type="search" value={query()} onInput={e => setQuery(e.currentTarget.value)} placeholder="River and state, coordinates, a map link, or a number" aria-label="Find a bridge" /><button class="primary" type="submit">Find</button></form>
      <button onClick={() => { setFound([]); setAsk(null); setHand({ ...BLANK }); }}>Enter by hand</button>
      <div class="br-samples"><span>Try</span><For each={EXAMPLES}>{x => <button classList={{ on: r() === x.record }} title={x.record.name} onClick={() => open(x.record, x.known)}>{x.title}</button>}</For></div>
      <button class="br-close" aria-label="Close Bridge Rating" onClick={() => setUi('dialog', null)}>×</button></header>
    <nav class="br-tabs" role="tablist"><For each={[['scene', 'Bridge'], ['data', 'Data'], ['rating', 'Rating']] as const}>{([id, name]) => <button role="tab" aria-selected={pane() === id} classList={{ on: pane() === id }} onClick={() => setPane(id)}>{name}</button>}</For></nav>
    <Show when={found().length}><div class="br-found"><h3>{found().length} bridges match</h3><For each={found()}>{x => <button onClick={() => { setFound([]); setAsk(x); }}><b>{bridgeName(x)}</b><span>{x.carries} · {x.built} · {kindOf(x)} · {n1(x.length, 0)} ft · {STATE_NAMES[x.state]}</span><Show when={notCovered(x)}><em>not in the calculation yet</em></Show></button>}</For><button class="link" onClick={() => setFound([])}>Close the list</button></div></Show>
    <Show when={ask()}>{x => <div class="br-ask" role="dialog" aria-label="Confirm the bridge"><h2>Is this your bridge?</h2><p class="name">{bridgeName(x())}</p>
      <dl><dt>Road</dt><dd>{x().carries || '–'}</dd><dt>Place</dt><dd>{[x().location.replace(/^0+$/, ''), STATE_NAMES[x().state]].filter(Boolean).join(', ')}</dd><dt>Coordinates</dt><dd>{x().lat.toFixed(5)}, {x().lon.toFixed(5)} <a href={mapLink(x())} target="_blank" rel="noreferrer">See it on a map</a></dd><dt>Type</dt><dd>{kindOf(x())}, built {x().built}</dd><dt>Size</dt><dd>{x().spans} span{x().spans === 1 ? '' : 's'}, longest {n1(x().maxSpan)} ft, {n1(x().length, 0)} ft in all</dd><dt>Number</dt><dd>{x().id.replace(/^0+/, '')}</dd></dl>
      <For each={alertsOf(x())}>{t => <p class="br-no">{t}</p>}</For><Show when={notCovered(x())}>{t => <p class="br-no">{t()}</p>}</Show><div class="row"><button class="primary" disabled={!!notCovered(x())} onClick={() => void confirm(x())}>Yes, rate this bridge</button><button onClick={() => setAsk(null)}>No, look again</button></div></div>}</Show>
    <Show when={hand()}>{h => { const put = (o: Partial<HandBridge>) => setHand({ ...h(), ...o }), num = (label: string, key: keyof HandBridge, unit = '') => <label>{label}<span><input inputmode="decimal" aria-label={label} value={String(h()[key])} onChange={e => put({ [key]: Number(e.currentTarget.value) || 0 })} /><i>{unit}</i></span></label>;
      return <form class="br-ask br-hand" role="dialog" aria-label="Enter a bridge" onSubmit={e => { e.preventDefault(); try { const x = handRecord(h()), no = notCovered(x); if (no) throw new Error(no); open(x); } catch (x) { toast((x as Error).message, 6000); } }}><h2>Enter a bridge</h2><p class="muted small">For a bridge anywhere. What you leave as it is can be changed later.</p>
        <label>Name<span><input value={h().name} placeholder="Name of the bridge" onInput={e => put({ name: e.currentTarget.value })} /></span></label><label>Type<span><select value={h().form} onChange={e => put({ form: e.currentTarget.value as HandBridge['form'] })}><For each={FORMS}>{f => <option value={f}>{f}</option>}</For></select></span></label><label>Spans<span><input aria-label="Spans" value={h().spans.join(', ')} onChange={e => put({ spans: e.currentTarget.value.split(/[,;\s]+/).filter(Boolean).map(Number) })} /><i>ft</i></span></label><label>Spans are<span><select value={h().continuous ? '1' : '0'} onChange={e => put({ continuous: e.currentTarget.value === '1' })}><option value="1">continuous</option><option value="0">simple</option></select></span></label>
        {num('Width of the deck', 'width', 'ft')}{num('Width between curbs', 'roadway', 'ft')}{num('Skew', 'skew', '°')}{num('Built', 'built')}<label>Design load<span><select value={h().load} onChange={e => put({ load: e.currentTarget.value })}><For each={['', 'H10', 'H15', 'HS15', 'H20', 'HS20', 'HS25', 'HL-93']}>{x => <option value={x}>{x || 'not known'}</option>}</For></select></span></label><label>Condition<span><select value={String(h().condition)} onChange={e => put({ condition: Number(e.currentTarget.value) })}><option value="7">good</option><option value="5">fair</option><option value="4">poor</option><option value="-1">not known</option></select></span></label>{num('Latitude', 'lat', '°')}{num('Longitude', 'lon', '°')}
        <div class="row"><button class="primary" type="submit">Rate this bridge</button><button type="button" onClick={() => setHand(null)}>Cancel</button></div></form>; }}</Show>
    <main data-pane={pane()}>
      <section class="br-data" aria-label="What is known about the bridge">
        <h2>{bridgeName(r())}</h2><p class="sub"><Show when={r().carries}>{r().carries}, {STATE_NAMES[r().state]}<br /></Show>{kindOf(r())}, built {r().built}{r().rebuilt > r().built ? `, rebuilt ${r().rebuilt}` : ''}<br />{n1(r().length, 0)} ft long, {n1(r().deck, 1)} ft wide<Show when={r().lat}><br />{r().lat.toFixed(4)}, {r().lon.toFixed(4)} · <a href={mapLink(r())} target="_blank" rel="noreferrer">map</a> · <a href={streetLink(r())} target="_blank" rel="noreferrer" title="Open street photos on Mapillary, if someone has taken any here">street photos</a></Show></p>
        <Show when={problem()}><p class="br-no">{problem()}</p></Show>
        <Show when={shape()}>{q => <><div class="br-fig" innerHTML={elevation(q())} /><div class="br-fig" innerHTML={crossSection(q())} /><Show when={lack().length}><p class="br-trial">Trial section, for the drawing only.</p></Show></>}</Show>
        <For each={[['need', 'Needed for a rating'], ['own', 'Given by you'], ['rule', 'Assumed: change what you know'], ['record', 'From the public record']] as const}>{([src, head]) => { const list = () => facts().filter(f => (src === 'need' ? lack().includes(f) : src === 'own' ? f.source === 'plans' || f.source === 'measured' : f.source === src && !lack().includes(f))); return <Show when={list().length}><h3 classList={{ assumed: src === 'rule', need: src === 'need' }}>{head}<Show when={src === 'rule'}><span>{list().length} of {facts().filter(f => f.key !== 'condition').length}</span></Show></h3><For each={list()}>{f => <div class="br-fact" classList={{ assumed: src === 'rule', need: src === 'need' }} title={f.why}><label><span>{f.label}</span><span class="v"><Show when={f.key !== 'condition'} fallback={<b>{value(f)}</b>}><input value={src === 'need' ? '' : value(f)} placeholder={src === 'need' ? HINT[f.key] ?? '' : ''} onChange={e => change(f.key, e.currentTarget.value)} aria-label={f.label} /></Show><i>{f.unit}</i></span></label><small>{f.why}<Show when={src === 'own' && (known() as any)[f.key] !== undefined}> <select value={f.source} onChange={e => origin(f.key, e.currentTarget.value as 'plans')} aria-label="Where the value comes from"><option value="plans">from plans</option><option value="measured">measured</option></select> <button class="link" onClick={() => change(f.key, '')}>undo</button></Show></small></div>}</For></Show>; }}</For>
        <Show when={rated()}><h3>What you see at the bridge</h3><Show when={rated()!.alerts.some(a => a.includes('of 9'))}><label class="br-damage"><input type="checkbox" checked={!!known().damage} onChange={e => setKnown({ ...known(), damage: e.currentTarget.checked ? 1 : undefined })} /> The values above include the damage that was found</label></Show>
          <For each={seen()}>{(o, i) => <div class="br-seen"><select value={o.kind} onChange={e => edit(i(), { kind: e.currentTarget.value as 'crack' })} aria-label="What"><option value="crack">Crack</option><option value="loss">Steel lost to rust</option></select><select value={o.face} onChange={e => edit(i(), { face: e.currentTarget.value as 'top' })} aria-label="Face"><option value="bottom">bottom, span</option><option value="top">top, pier</option></select><input type="number" min="1" max={r().spans} value={o.span + 1} onChange={e => edit(i(), { span: Math.max(0, Number(e.currentTarget.value) - 1) })} aria-label="Number of the span or pier" /><Show when={o.kind === 'loss'} fallback={<label>at <input type="number" min="0" max="100" value={Math.round(o.at * 100)} onChange={e => edit(i(), { at: Number(e.currentTarget.value) / 100 })} aria-label="Place along the span in percent" /> %</label>}><label><input type="number" min="0" max="95" value={o.percent} onChange={e => edit(i(), { percent: Number(e.currentTarget.value) })} aria-label="Loss in percent" /> % lost</label></Show><button class="link" aria-label="Remove" onClick={() => setSeen(seen().filter((_, j) => j !== i()))}>×</button></div>}</For>
          <div class="row"><button onClick={() => addSeen('crack')}>Add a crack</button><button onClick={() => addSeen('loss')}>Add lost steel</button><label class="btn">Add a photo<input type="file" accept="image/*" onChange={e => { const f = e.currentTarget.files?.[0]; if (!f) return; const fr = new FileReader(); fr.onload = () => setPhoto(String(fr.result)); fr.readAsDataURL(f); }} /></label></div>
          <Show when={photo()}>{p => <figure class="br-photo"><img src={p()} alt="Your photo of the bridge" /><figcaption>The photo stays in this browser. It changes nothing by itself: write down what you see above.</figcaption></figure>}</Show>
          <p class="muted small">A crack is written down and shown in the report. Lost steel lowers the strength.</p></Show>
      </section>
      <section class="br-scene" aria-label="The bridge in its surroundings"><div class="br-view" ref={host} />
        <div class="br-views"><For each={[['side', 'Side'], ['road', 'Driver'], ['under', 'Below'], ['top', 'Above']] as const}>{([id, name]) => <button onClick={() => scene?.view(id)}>{name}</button>}</For></div>
        <Show when={busy()}><div class="br-busy">{busy()}</div></Show>
        <Show when={rated()}><div class="br-live" classList={{ bad: !!frame()?.yielded }}><b>{frame()?.yielded ? 'The strength is used up' : `${n1(100 * (frame()?.use ?? 0), 0)} % of the strength`}</b><span>deflection {n1(frame()?.deflection ?? 0, 2)} in (drawn ×{drawn()})<Show when={frame()?.cracked}> · {frame()!.cracked} crack{frame()!.cracked === 1 ? '' : 's'}</Show></span></div>
          <div class="br-bar"><button class="primary" onClick={() => setPlay(!play())} aria-pressed={play()}>{play() ? 'Stop' : 'Drive a truck across'}</button>
            <label>Truck <input type="range" min="0.5" max="6" step="0.1" value={k()} onInput={e => { setK(Number(e.currentTarget.value)); }} aria-label="Weight of the truck" /><b>{n1(36 * k(), 0)} tons</b></label>
            <button classList={{ on: stress() }} aria-pressed={stress()} onClick={() => setStress(!stress())}>Stress colors</button><button classList={{ on: sound() }} aria-pressed={sound()} onClick={() => { setSnd(!sound()); setSound(sound()); }}>{sound() ? 'Sound on' : 'Sound off'}</button><button onClick={() => { scene?.heal(); setK(1); }}>Reset</button></div></Show>
      </section>
      <section class="br-rating" aria-label="Rating"><Show when={rated()} fallback={<Show when={shape()} fallback={<p class="muted">No rating yet.</p>}>{b => <><Alerts list={alertsOf(r())} /><div class="br-range" data-trust="part"><span>No rating yet</span><p>Enter {need(missing(b()))}, from plans or a measurement. The public record does not say it, and Nodal does not guess it.</p></div><For each={missing(b())}>{f => <label class="br-need"><span>{f.key === 'plates' ? 'Girder' : f.label}</span><input placeholder={HINT[f.key] ?? ''} aria-label={`Enter: ${f.key === 'plates' ? 'Girder' : f.label}`} onChange={e => change(f.key, e.currentTarget.value)} /><i>{f.unit}</i></label>}</For><Record r={r()} /></>}</Show>}>{q => <>
        <Alerts list={standing(q()).alerts} />
        <div class="br-range" data-trust={standing(q()).trust}><span>{standing(q()).label}, everyday traffic</span><b>{standing(q()).low < standing(q()).high - 0.5 ? `${n1(standing(q()).low, 0)} to ${n1(standing(q()).high, 0)}` : n1(standing(q()).high)} tons</b><i>{standing(q()).assumed ? `${standing(q()).assumed} of ${standing(q()).of} inputs assumed · ` : ''}{unit()}</i></div>
        <Show when={standing(q()).text}><p class="br-est">{standing(q()).text}</p></Show>
        <h3 class="br-calc">The calculation</h3>
        <div class="br-seg" role="tablist"><button role="tab" classList={{ on: method() === 'lfr' }} aria-selected={method() === 'lfr'} onClick={() => { setChosen(-1); setMethod('lfr'); }}>HS20 (LFR)</button><button role="tab" classList={{ on: method() === 'lrfr' }} aria-selected={method() === 'lrfr'} onClick={() => { setChosen(-1); setMethod('lrfr'); }}>HL-93 (LRFR)</button></div>
        <div class="br-big"><For each={['inventory', 'operating'] as const}>{lv => <div><span>{lv === 'inventory' ? 'Inventory' : 'Operating'}{standing(q()).assumed ? ', as assumed' : ''}</span><b>{rating().tons ? n1(rating().tons![lv]) : n1(rating()[lv], 2)}</b><i>{rating().tons ? `tons · factor ${n1(rating()[lv], 2)}` : 'rating factor'}</i></div>}</For></div>
        <p class="br-gov">Governed by {CHECKS[rating().governing.check]} at <b>{rating().governing.where}</b>, {rating().governing.vehicle}.</p>
        <div class="row br-act"><button class="primary" onClick={() => void report()}>Report</button><button onClick={save} title="A Nodal file. Whoever opens it gets this bridge and this rating.">Save to share</button><button onClick={toCanvas} title="One component for each step">Open on the canvas</button></div>
        <Show when={compare()}>{c => <details open><summary>Compared with the official rating</summary><For each={['inventory', 'operating'] as const}>{lv => <Show when={c()[lv]}><div class="br-cmp"><h4>{lv === 'inventory' ? 'Inventory' : 'Operating'}, tons</h4><Bar name="Here" v={36 * c().calc[lv]} max={1.04 * Math.max(36 * c().calc.operating, c().operating ?? 0, c().inventory)} cls="calc" /><Bar name="Official" v={c()[lv]!} max={1.04 * Math.max(36 * c().calc.operating, c().operating ?? 0, c().inventory)} cls="off" /></div></Show>}</For>
          <p class="muted small">Official: {METHODS[r().rating.method] ?? 'method not given'}.{c().calc.method === 'LRFR' ? ' Both are the HL-93 factor times 36 tons.' : ''} The calculation never sees these numbers.</p></details>}</Show>
        <details open><summary>Every check</summary><table class="br-table"><thead><tr><th>Section</th><th title="Dead load">Dead</th><th title="Live load with impact">Truck</th><th title="Capacity C">Strength</th><th>Inv.</th><th>Opr.</th></tr></thead><tbody><For each={rating().lines}>{(p, i) => <tr classList={{ gov: p === rating().governing, sel: p === line() }} onClick={() => setChosen(i())} title="Show its steps"><td>{p.where}<small>{p.check === 'service' ? 'stress' : p.check}</small></td><td>{n1(p.dead)}</td><td>{n1(p.live)}</td><td>{n1(p.C)}</td><td>{n1(p.inventory, 2)}</td><td>{n1(p.operating, 2)}</td></tr>}</For></tbody></table><p class="muted small">{q().form === 'slab' ? 'Moments in kip·ft per foot of width.' : 'For one inner girder: moments in kip·ft, shear in kip, stress in ksi.'} Select a line to see its steps.</p></details>
        <details><summary>Step by step: {line().where}, {line().check === 'service' ? 'stress' : line().check}</summary><div class="br-steps"><For each={line().steps}>{t => <div><span>{t.title}</span><div class="q"><Tex tex={t.tex} big /></div><Show when={t.numbers}><div class="q n"><Tex tex={t.numbers!} big /></div></Show><small title={t.refs.map(x => REFS[x].text).join('\n')}>{t.refs.map(x => REFS[x].short).join(', ')}</small></div>}</For></div></details>
        <details onToggle={e => { if (e.currentTarget.open && !push()) void toLimit(); }}><summary>Truck made heavier until the limit</summary><Show when={push()} fallback={<p class="muted small">{pushing() ? 'Running the nonlinear analysis: cracking, yielding, crushing. A few seconds…' : <button onClick={() => void toLimit()}>Run the nonlinear analysis</button>}</p>}>{p => <><div class="br-fig wide" innerHTML={pushCurve(p())} /><p class="small">The limit is <b>{n1(p().tons, 0)} tons</b>, {n1(p().limit, 1)} times an HS20 truck. One section alone would give {n1(36 * p().section, 0)} tons. This shows what is left above the rating; it is not a rating.</p></>}</Show></details>
        <For each={rating().notes}>{t => <p class="br-note">{t}</p>}</For>
        <p class="br-finger">Rating ID <b>{q().fingerprint}</b><br /><span>The same inputs and rules always give this ID and these numbers. No AI takes part in the calculation. Rules: {RULES}.</span></p>
        <p class="muted small">For study and screening, never for deciding whether a vehicle may cross. An official rating needs a licensed engineer, the plans and an inspection.</p></>}</Show></section>
    </main><footer class="br-foot">US bridges: National Bridge Inventory, U.S. Department of Transportation <a href={NBI_URL.replace('/0/query', '')} target="_blank" rel="noreferrer">(source)</a>. The surroundings are a sketch.</footer>
  </div>;
}
function Bar(p: { name: string; v: number; max: number; cls: string }): JSX.Element { return <div class={`br-b ${p.cls}`}><span>{p.name}</span><div class="t"><i style={{ width: `${Math.min(100, Math.max(0, 100 * p.v / p.max))}%` }} /></div><b>{n1(p.v)}</b></div>; }
/** What to write into the fields that a rating needs. */
const HINT: Record<string, string> = { girder: 'W36X150', plates: 'W36X150, or six sizes', Aps: '4.59', bottom: '1.6', top: '1.9', depth: '18', AsBottom: '12.5', AsTop: '8' };
function Alerts(p: { list: string[] }): JSX.Element { return <Show when={p.list.length}><div class="br-alert" role="alert"><b>Warning</b><For each={p.list}>{t => <p>{t}</p>}</For></div></Show>; }
/** The official rating, as the public record has it. */
function Record(p: { r: BridgeRecord }): JSX.Element { const o = () => officialTons(p.r); return <Show when={p.r.source === 'nbi'}><div class="br-record"><h3>Official rating on record</h3><Show when={o()} fallback={<p class="muted">None, or not by calculation.</p>}>{v => <><p><b>{n1(v().inventory)} tons</b> for everyday traffic{v().operating ? <>, <b>{n1(v().operating!)} tons</b> for a single heavy truck</> : ''}</p><p class="muted small">{METHODS[p.r.rating.method] ?? 'Method not given'}{v().lrfr ? ', HL-93 factor times 36 tons' : ''}</p></>}</Show></div></Show>; }
