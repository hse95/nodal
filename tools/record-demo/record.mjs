#!/usr/bin/env node
// Records the AI Assistant demo animations for the README, honestly:
//
//   1. --live   Runs each demo once in Nodal (headless Chrome) with a real model: Claude Sonnet 5.5 through the
//               Anthropic own-key path. Every reply from Anthropic is saved, exactly as received, to
//               docs/demo/responses/<demo>.json, with the tool results Nodal sent back.
//   2. (always) Records each GIF by replaying the saved replies in Nodal's UI, so the recording is smooth and
//               repeatable. Replay keeps the model's content; it only swaps the opaque component IDs (Nodal
//               makes new random IDs on every run) and re-sends each saved reply as one block per part.
//
// The key: read from the ANTHROPIC_API_KEY environment variable, or typed at a hidden prompt if it is not set.
// It is handed to the browser's memory only. It is never written to a file, a log, a screenshot or a frame
// (the replay uses a placeholder that is not a key, and the settings panel is closed in every frame).
//
// Usage:
//   npm run demo -- --live            capture the replies, then record the GIFs
//   npm run demo                      record the GIFs from the saved replies (no key, no network)
//   npm run demo -- --only beam       one demo (beam, frame-typed, frame-sketch)
//   npm run demo -- --dry             test the whole pipeline with synthetic replies (no key; output in
//                                     tools/record-demo/out-dry, never in docs/)
// Needs: Node 20+, Chrome (or `npx playwright install chromium`), and ffmpeg on the PATH for the GIFs.
import { spawn, spawnSync } from 'node:child_process';

/** On Windows the server runs under a shell, and killing the shell leaves the server holding the port: stop the whole tree. */
function stopServer(srv) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(srv.pid), '/T', '/F'], { stdio: 'ignore' });
  else srv.kill();
}
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2), flag = f => argv.includes(f), opt = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const LIVE = flag('--live'), DRY = flag('--dry'), ONLY = opt('--only'), PORT = Number(opt('--port') ?? 4317);
const BASE = `http://localhost:${PORT}`;
const API = 'https://api.anthropic.com/v1/messages';
const MODEL = 'claude-sonnet-5-5', MODEL_NAME = 'Claude Sonnet 5.5';
const DEMO_DIR = join(ROOT, 'docs/demo'), OUT = DRY ? join(ROOT, 'tools/record-demo/out-dry') : DEMO_DIR;
const RESP = join(OUT, 'responses');
const PLACEHOLDER = 'replay-placeholder-not-a-key';
const W = 1200, H = 750, FPS = 12, MAX_GIF = 8 * 1024 * 1024;

const DEMOS = [
  { id: 'beam', gif: 'ai-beam.gif', still: 'ai-beam-result.png', image: 'sketch-beam.png', text: 'Build the model in this hand sketch and run the analysis.' },
  { id: 'frame-typed', gif: 'ai-frame-typed.gif', text: 'Make a 3-bay, 2-story 2D frame with 25 kN/m on each beam' },
  { id: 'frame-sketch', gif: 'ai-frame-sketch.gif', image: 'sketch-frame.png', text: 'Build the model in this hand sketch and run the analysis.' },
].filter(d => !ONLY || d.id === ONLY);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log('[demo]', ...a);
const die = msg => { console.error('[demo] ' + msg); process.exitCode = 1; throw new Error(msg); };

// ---- the key -------------------------------------------------------------------------------------
async function readKey() {
  const env = process.env.ANTHROPIC_API_KEY?.trim();
  if (env) return env;
  if (!process.stdin.isTTY) die('Set ANTHROPIC_API_KEY, or run in a terminal to type the key.');
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = s => { if (/Anthropic API key/.test(s)) process.stdout.write(s); };   // nothing typed is echoed
  const key = await new Promise(res => rl.question('Anthropic API key (not shown, not saved): ', a => { rl.close(); process.stdout.write('\n'); res(a.trim()); }));
  if (!key.startsWith('sk-ant-')) die('That does not look like an Anthropic API key.');
  return key;
}

// ---- the app -------------------------------------------------------------------------------------
async function startServer() {
  log('building Nodal…');
  const b = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (b.status !== 0) die('The build failed.');
  const srv = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore', shell: process.platform === 'win32' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) return srv; } catch { /* not up yet */ } await sleep(500); }
  stopServer(srv); die('The preview server did not start.');
}
async function launch() {
  const { chromium } = await import('playwright');
  // On Linux (no GPU in containers and CI) the 3D view is drawn in software, as in the browser tests.
  const args = process.platform === 'linux' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] : [];
  return chromium.launch({ channel: 'chrome', args }).catch(() => chromium.launch({ args }));
}
async function newPage(browser, key) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  // Only the app itself and (for --live) Anthropic: nothing else is contacted.
  await ctx.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/]|api\.anthropic\.com\/)/, r => r.abort());
  await ctx.addInitScript(([k, model]) => {
    localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1');
    localStorage.setItem('nodal.ai.provider', 'anthropic'); localStorage.setItem('nodal.ai.model', model);
    localStorage.setItem('nodal.side', 'assistant'); localStorage.setItem('nodal.sideWidth', '330'); localStorage.setItem('nodal.ribbon', '0');
    sessionStorage.setItem('nodal.ai.key', k);
  }, [key, MODEL]);
  return ctx.newPage();
}
/** Open an empty canvas with the AI Assistant shown. */
async function openApp(page) {
  await page.goto(BASE + '/?new=1');
  await page.locator('.status .ok, .status .warn').first().waitFor({ timeout: 60_000 });
  await page.locator('.as-input textarea').waitFor();
}
/** Drive one demo: attach the sketch or type the prompt, send, wait for the AI Assistant to finish. */
async function drive(page, d, { typeDelay = 38, open = true } = {}) {
  if (open) await openApp(page);
  const box = page.locator('.as-input textarea');
  await sleep(900);
  if (d.image) { await page.locator('.as-input input[type="file"]').setInputFiles(join(DEMO_DIR, d.image)); await sleep(900); }
  await box.click(); await page.keyboard.type(d.text, { delay: d.image ? 18 : typeDelay });
  await sleep(450);
  await page.keyboard.press('Enter');
  await page.locator('.as-input .primary').waitFor({ timeout: 5 * 60_000 });
  await page.locator('.status .ok, .status .warn').first().waitFor({ timeout: 60_000 });
}

// ---- replies -------------------------------------------------------------------------------------
const toolResults = body => { const last = body?.messages?.[body.messages.length - 1]; return Array.isArray(last?.content) ? last.content.filter(b => b.type === 'tool_result').map(b => String(b.content)) : []; };
/** Component and wire IDs that Nodal put in its tool results (they always contain a digit). */
const idsIn = texts => texts.flatMap(t => t.match(/\b[nwg](?=[0-9a-z]*\d)[0-9a-z]{9,16}\b/g) ?? []);
/** Turn a saved stream of events back into its parts: text, and tool calls with their full JSON input. */
function parseStream(sse) {
  const blocks = [], meta = { stop: 'end_turn', usage: { input_tokens: 0, output_tokens: 0 } };
  for (const chunk of sse.split('\n\n')) {
    const line = chunk.split('\n').find(l => l.startsWith('data: ')); if (!line) continue;
    let e; try { e = JSON.parse(line.slice(6)); } catch { continue; }
    if (e.type === 'message_start') meta.usage.input_tokens = e.message?.usage?.input_tokens ?? 0;
    if (e.type === 'content_block_start') blocks[e.index] = e.content_block.type === 'text' ? { type: 'text', text: '' } : { type: 'tool_use', id: e.content_block.id, name: e.content_block.name, json: '' };
    if (e.type === 'content_block_delta') { const b = blocks[e.index]; if (e.delta.type === 'text_delta') b.text += e.delta.text; if (e.delta.type === 'input_json_delta') b.json += e.delta.partial_json; }
    if (e.type === 'message_delta') { meta.stop = e.delta?.stop_reason ?? meta.stop; meta.usage.output_tokens = e.usage?.output_tokens ?? 0; }
  }
  return { blocks: blocks.filter(Boolean), meta };
}
/** The same parts as a stream again (one event per part), with Nodal's IDs of this run in place of the live run's. */
function streamOf({ blocks, meta }, map) {
  const swap = s => { for (const [a, b] of map) s = s.split(a).join(b); return s; };
  const ev = [{ type: 'message_start', message: { id: 'msg_replay', type: 'message', role: 'assistant', model: MODEL, content: [], usage: { input_tokens: meta.usage.input_tokens, output_tokens: 0 } } }];
  blocks.forEach((b, i) => {
    if (b.type === 'text') { ev.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }); for (let k = 0; k < b.text.length; k += 24) ev.push({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text.slice(k, k + 24) } }); }
    else { ev.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } }); ev.push({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: swap(b.json) } }); }
    ev.push({ type: 'content_block_stop', index: i });
  });
  ev.push({ type: 'message_delta', delta: { stop_reason: meta.stop }, usage: { output_tokens: meta.usage.output_tokens } }, { type: 'message_stop' });
  return ev.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

// ---- live capture (or the synthetic stand-in for --dry) -----------------------------------------
async function capture(browser, d, key) {
  const page = await newPage(browser, key), rounds = [];
  let dryRound = 0; const dryIds = {};
  await page.route(API, async route => {
    const body = route.request().postDataJSON(), results = toolResults(body);
    if (rounds.length) rounds[rounds.length - 1].toolResultsAfter = results;
    if (DRY) {
      const text = drySse(dryRound++, results.map(r => JSON.parse(r)), dryIds);
      rounds.push({ status: 200, body: text });
      return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body: text });
    }
    const res = await route.fetch();
    const text = await res.text();
    rounds.push({ status: res.status(), body: text });
    await route.fulfill({ status: res.status(), headers: { 'content-type': res.headers()['content-type'] ?? 'text/event-stream', 'access-control-allow-origin': '*' }, body: text });
  });
  log(`${d.id}: running ${DRY ? 'the synthetic stand-in' : MODEL_NAME}…`);
  await drive(page, d, { typeDelay: 0 });
  const bad = rounds.find(r => r.status !== 200);
  if (bad) die(`${d.id}: Anthropic answered with status ${bad.status}. Nothing was saved. Check the key and your credit, then run again.`);
  const err = await page.locator('.as-error').allTextContents();
  if (err.length) die(`${d.id}: the AI Assistant reported: ${err.join(' ')}. Nothing was saved.`);
  const viewText = await page.locator('.viewport').innerText().catch(() => '');
  await page.context().close();
  const rec = { demo: d.id, model: DRY ? 'synthetic (dry run, not a model)' : MODEL, model_name: DRY ? 'synthetic stand-in' : MODEL_NAME, recorded_at: new Date().toISOString(), nodal_version: JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version, prompt: d.text, image: d.image ?? null, rounds };
  mkdirSync(RESP, { recursive: true });
  writeFileSync(join(RESP, d.id + '.json'), JSON.stringify(rec, null, 1));
  log(`${d.id}: saved ${rounds.length} replies to ${join(RESP, d.id + '.json').replace(ROOT + '/', '')}`);
  return { rec, viewText };
}
/** The check the README promises for the beam: reactions of 30 kN and a largest moment of wL²/8 = 45 kN·m. */
function checkBeam(rec, viewText) {
  const nums = []; const walk = (o, path) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, path + '.' + k); else if (typeof o === 'number' && /My\.(max|min)$/.test(path)) nums.push(Math.abs(o)); };
  for (const r of rec.rounds) for (const t of r.toolResultsAfter ?? []) { try { walk(JSON.parse(t), ''); } catch { /* not JSON */ } }
  const m = viewText.match(/Bending moment My:\s*(-?[\d.]+)\s*to\s*(-?[\d.]+)/);
  if (m) nums.push(Math.abs(Number(m[1])), Math.abs(Number(m[2])));
  const best = nums.length ? Math.max(...nums) : NaN;
  const ok = Math.abs(best - 45) < 0.5;
  log(`beam check: largest bending moment found ${Number.isFinite(best) ? best.toFixed(2) + ' kN·m' : '(not reported)'}; expected 45 kN·m → ${ok ? 'OK' : 'NOT OK'}`);
  return ok;
}

// ---- replay and recording -------------------------------------------------------------------------
async function replay(browser, d, rec) {
  const page = await newPage(browser, PLACEHOLDER), map = new Map(), parsed = rec.rounds.map(r => parseStream(r.body));
  let i = 0, failed = '';
  const typing = d.image ? d.text.length * 18 + 900 : d.text.length * 38;
  const pace = Math.max(220, Math.min(900, (13_000 - typing) / Math.max(1, parsed.length)));
  await page.route(API, async route => {
    const results = toolResults(route.request().postDataJSON());
    if (i > 0) {
      const live = idsIn(rec.rounds[i - 1].toolResultsAfter ?? []), now = idsIn(results);
      if (live.length !== now.length) failed = `replay out of step after reply ${i}`;
      live.forEach((a, k) => { if (map.has(a) && map.get(a) !== now[k]) failed = 'replay IDs do not line up'; if (a !== now[k]) map.set(a, now[k]); });
    }
    const p = parsed[i++];
    if (!p || failed) { failed ||= 'the app asked for more replies than were saved'; return route.abort(); }
    await sleep(pace);
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body: streamOf(p, map) });
  });
  const tmp = join(ROOT, 'tools/record-demo/.frames', d.id); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  await openApp(page);
  const frames = []; let on = true;
  const loop = (async () => { while (on) { const t = Date.now(), f = join(tmp, `f${String(frames.length).padStart(5, '0')}.jpg`); await page.screenshot({ path: f, type: 'jpeg', quality: 92 }); frames.push({ f, t }); const dt = Date.now() - t; if (dt < 1000 / FPS) await sleep(1000 / FPS - dt); } })();
  await drive(page, d, { open: false });
  await sleep(900);                                     // the analysis and the 3D view settle
  if (await page.locator('.as-error').count()) failed ||= 'the replay ended with an error in the panel';
  await sleep(2000);                                    // end on the result
  on = false; await loop;
  if (d.still) await page.screenshot({ path: join(OUT, d.still) });
  await page.context().close();
  if (failed) die(`${d.id}: ${failed}. The saved replies do not match this version of Nodal; capture them again with --live.`);
  return { frames, tmp };
}
function gif(d, frames, tmp) {
  const list = join(tmp, 'list.txt'), out = join(OUT, d.gif);
  const lines = ['ffconcat version 1.0'];
  frames.forEach((fr, k) => { lines.push(`file '${fr.f.replace(/\\/g, '/')}'`); lines.push(`duration ${((frames[k + 1]?.t ?? fr.t + 500) - fr.t) / 1000}`); });
  lines.push(`file '${frames[frames.length - 1].f.replace(/\\/g, '/')}'`);
  writeFileSync(list, lines.join('\n'));
  const run = (width, fps) => spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', `fps=${fps},scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=192:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`, '-loop', '0', out], { stdio: 'inherit' });
  for (const [width, fps] of [[W, FPS], [1080, 12], [960, 10]]) {
    if (run(width, fps).status !== 0) die('ffmpeg failed.');
    const size = statSync(out).size;
    if (size <= MAX_GIF) { const secs = (frames[frames.length - 1].t - frames[0].t) / 1000 + 0.5; log(`${d.gif}: ${(size / 1048576).toFixed(1)} MB, ${secs.toFixed(1)} s, ${width} px, ${fps} fps`); return; }
  }
  die(`${d.gif} is over 8 MB even at 960 px.`);
}

// ---- main ---------------------------------------------------------------------------------------
// Synthetic replies for --dry: the same kind of tool calls a model makes, so the pipeline can be tested without a key.
function drySse(n, r, ids) {
  const add = (type, extra = {}) => ({ name: 'add_component', input: { type, ...extra } }), w = (from, output) => ({ from, ...(output ? { output } : {}) });
  const steps = [
    () => ['(Synthetic dry-run reply.) Building the beam. ', add('param.slider', { label: 'Span [m]', settings: { min: 1, max: 20, value: 6 } }), add('param.slider', { label: 'Load [kN/m]', settings: { min: 0, max: 100, value: 10 } }), add('fe.sec.i')],
    () => { [ids.L, ids.w, ids.sec] = r.map(x => x.id); return [add('vec.point', { label: 'Right end', inputs: { X: w(ids.L) } }), add('math.neg', { inputs: { X: w(ids.w) } })]; },
    () => { [ids.B, ids.neg] = r.map(x => x.id); return [add('crv.line', { label: 'Beam axis', inputs: { A: '0, 0, 0', B: w(ids.B) } }), add('vec.vector', { label: 'Load vector', inputs: { Z: w(ids.neg) } }), add('fe.support', { label: 'Pin', inputs: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' } }), add('fe.support', { label: 'Roller', inputs: { Point: w(ids.B), Conditions: 'uy uz' } })]; },
    () => { [ids.line, ids.wv, ids.pin, ids.roller] = r.map(x => x.id); return [add('fe.beam', { inputs: { Curve: w(ids.line), Section: w(ids.sec), Size: 0.75 } }), add('fe.load.line', { inputs: { Load: w(ids.wv) } })]; },
    () => { [ids.beam, ids.load] = r.map(x => x.id); return [add('fe.assemble', { inputs: { Elements: w(ids.beam), Supports: [w(ids.pin), w(ids.roller)], Loads: w(ids.load) } })]; },
    () => { ids.model = r[0].id; return [add('fe.static', { inputs: { Model: w(ids.model, 'Model') } })]; },
    () => { ids.stat = r[0].id; return [add('fe.view', { inputs: { Result: w(ids.stat, 'Result') }, settings: { diagram: 'My' } }), { name: 'arrange', input: {} }, { name: 'run_analysis', input: {} }]; },
    () => [{ name: 'get_results', input: { id: ids.stat } }],
    () => ['(Synthetic.) Done.'],
  ];
  const out = (steps[n] ?? steps[steps.length - 1])();
  const ev = [{ type: 'message_start', message: { usage: { input_tokens: 1000, output_tokens: 0 } } }];
  out.forEach((o, i) => {
    if (typeof o === 'string') { ev.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: o } }); }
    else { const json = JSON.stringify(o.input); ev.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: `tu_${n}_${i}`, name: o.name, input: {} } }, { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: json.slice(0, 7) } }, { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: json.slice(7) } }); }
    ev.push({ type: 'content_block_stop', index: i });
  });
  ev.push({ type: 'message_delta', delta: { stop_reason: out.some(o => typeof o !== 'string') ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 50 } }, { type: 'message_stop' });
  return ev.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

async function main() {
  if (LIVE && DRY) die('Use --live or --dry, not both.');
  const haveFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
  const key = LIVE ? await readKey() : PLACEHOLDER;
  const srv = await startServer();
  const browser = await launch();
  try {
    const recs = {};
    for (const d of DEMOS) {
      if (LIVE || DRY) {
        const { rec, viewText } = await capture(browser, d, key);
        if (d.id === 'beam' && !DRY && !checkBeam(rec, viewText)) log('The beam did not come out at 45 kN·m. Do not edit the saved reply: run `npm run demo -- --live --only beam` again, or decide with Sam.');
        recs[d.id] = rec;
      } else {
        const f = join(RESP, d.id + '.json');
        if (!existsSync(f)) die(`No saved replies for ${d.id} (${f}). Capture them with: npm run demo -- --live`);
        recs[d.id] = JSON.parse(readFileSync(f, 'utf8'));
      }
    }
    if (!haveFfmpeg) { log('ffmpeg is not on the PATH, so the GIFs were not recorded. The replies are saved; install ffmpeg (Windows: winget install Gyan.FFmpeg) and run `npm run demo` (no key needed).'); return; }
    for (const d of DEMOS) { log(`${d.id}: recording…`); const { frames, tmp } = await replay(browser, d, recs[d.id]); gif(d, frames, tmp); rmSync(tmp, { recursive: true, force: true }); }
    log(`done. Files in ${OUT.replace(ROOT + '/', '')}`);
  } finally { await browser.close(); stopServer(srv); }
}
main().catch(e => { if (!process.exitCode) { console.error(e); process.exitCode = 1; } });
