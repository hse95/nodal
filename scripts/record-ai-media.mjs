// Records the README's AI Assistant animations (docs/media/ai-claude.gif and ai-nano.gif) from the running app.
// The models' answers are real, recorded once through Nodal's own assistant, and replayed here so that no key,
// account or model is needed: Claude's from scripts/ai-demo/claude-frame.json, Gemini Nano's (in Chrome on the
// author's PC) from scripts/ai-demo/nano-film.json. The building, the solving and every number are the app's own.
// Usage: npm run build && npx vite preview --port 4173 &   then   node scripts/record-ai-media.mjs [claude] [nano]
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = join(root, 'docs/media'), tmp = '/tmp/nodal-ai-frames';
const rec = JSON.parse(readFileSync(join(root, 'scripts/ai-demo/claude-frame.json'), 'utf8'));
const API = 'https://api.anthropic.com/v1/messages';

/** A streamed reply in the Messages API's event format, from recorded blocks; tool_use ids are tu_<reply>_<block>. */
function sse(blocks, k) {
  const ev = [{ type: 'message_start', message: { usage: { input_tokens: 0, output_tokens: 0 } } }];
  blocks.forEach((b, i) => {
    if (b.type === 'text') { ev.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }); for (let p = 0; p < b.text.length; p += 40) ev.push({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text.slice(p, p + 40) } }); }
    else { ev.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: `tu_${k}_${i}`, name: b.name, input: {} } }, { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } }); }
    ev.push({ type: 'content_block_stop', index: i });
  });
  ev.push({ type: 'message_delta', delta: { stop_reason: blocks.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 0 } }, { type: 'message_stop' });
  return ev.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}
/** The recorded reply k, with the component ids of the recording replaced by those this run's tool results gave. */
function replay(k, body) {
  const map = {}, uses = {};
  for (const m of body.messages) for (const b of m.content ?? []) {
    if (b.type === 'tool_use') uses[b.id] = b;
    if (b.type === 'tool_result' && uses[b.tool_use_id]?.name === 'add_component') {
      const label = uses[b.tool_use_id].input.label, id = /"id":"([^"]+)"/.exec(String(b.content))?.[1];
      if (label && id && rec.ids[label]) map[rec.ids[label]] = id;
    }
  }
  let text = JSON.stringify(rec.replies[k].blocks);
  for (const [a, b] of Object.entries(map)) text = text.split(a).join(b);
  return sse(JSON.parse(text), k);
}

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
const want = n => process.argv.length < 3 || process.argv.includes(n);
const opened = async page => {
  page.on('pageerror', e => console.log('PAGE ERROR', String(e))); page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
};
/** Frames of a page, saved as one animation. */
function recorder(page) {
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  let i = 0;
  return {
    shot: async (n = 1) => { for (let j = 0; j < n; j++) await page.screenshot({ path: join(tmp, `f${String(i++).padStart(3, '0')}.png`) }); },
    save: name => { console.log(name, i, 'frames'); execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '6', '-i', join(tmp, 'f%03d.png'), '-vf', 'scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', join(out, name)]); },
  };
}

if (want('claude')) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 1 });
  await opened(page);
  // A stand-in key for the local app (the replay answers instead of Anthropic).
  await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.sideWidth', '400'); localStorage.setItem('nodal.ai.engine', 'claude'); localStorage.setItem('nodal.ai.key', 'replay-stand-in-key'); });
  let k = 0;
  await page.route(API, async route => {
    const body = route.request().postDataJSON(), n = k++;
    await new Promise(r => setTimeout(r, Math.min(2600, 700 + rec.replies[n].ms / 6)));   // a sixth of the real time
    await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'text/event-stream', body: replay(n, body) });
  });
  await page.goto('http://localhost:4173/?new=1');
  await page.waitForSelector('.status .ok, .status .warn', { timeout: 60000 });
  if (!(await page.locator('.assistant').count())) await page.locator('.rb-ai').click();
  await page.mouse.move(1278, 758); await page.waitForTimeout(800);

  const { shot, save } = recorder(page);
  await shot(3);
  await page.locator('.as-attach input[type="file"]').setInputFiles(join(root, 'docs/demo/sketch-frame.png')); await page.waitForTimeout(400); await shot(3);
  const msg = 'Build this frame from my sketch and show the bending moments.';
  for (let c = 6; c <= msg.length; c += 6) { await page.locator('.as-input textarea').fill(msg.slice(0, c)); await shot(); }
  await page.locator('.as-input textarea').fill(msg); await shot(2);
  await page.locator('.as-input button', { hasText: 'Send' }).click();
  const done = () => page.evaluate(() => [...document.querySelectorAll('.as-msg')].some(m => m.textContent.includes('Undo AI changes') && m.textContent.includes('equilibrium check passes')));
  for (let s = 0; s < 200 && !(await done()); s++) { await shot(); await page.waitForTimeout(300); }
  await page.waitForTimeout(800);
  await page.locator('.viewport button, .view3d button', { hasText: /^Front$/ }).first().click().catch(() => undefined); await page.waitForTimeout(600);
  // End on the whole graph and on the table of results in Claude's reply.
  await page.locator('.canvas').click({ position: { x: 40, y: 560 } }); await page.keyboard.press('f'); await page.waitForTimeout(600);
  await page.evaluate(() => [...document.querySelectorAll('.as-msg table')].pop()?.scrollIntoView({ block: 'center' })); await page.mouse.move(1278, 758); await page.waitForTimeout(500);
  await shot(18);
  console.log(k, 'replies replayed');
  save('ai-claude.gif');
  await page.close();
}

if (want('nano')) {
  const answers = JSON.parse(readFileSync(join(root, 'scripts/ai-demo/nano-film.json'), 'utf8')).answers.slice(0, 3);   // the beam sketch (two questions) and the typed change
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 1 }); await opened(page);
  await page.addInitScript(a => {
    localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.sideWidth', '400'); localStorage.setItem('nodal.ai.engine', 'nano');
    const session = { clone: async () => session, destroy() {}, prompt: async () => { const r = a.shift(); await new Promise(f => setTimeout(f, r.ms / 2)); return JSON.stringify(r.answer); } };   // at twice the real speed
    window.LanguageModel = { availability: async () => 'available', create: async () => session };
  }, answers);
  await page.goto('http://localhost:4173/?new=1');
  await page.waitForSelector('.status .ok, .status .warn', { timeout: 60000 });
  if (!(await page.locator('.assistant').count())) await page.locator('.rb-ai').click();
  await page.locator('.rb-toggle').click();
  await page.mouse.move(1278, 758); await page.waitForTimeout(800);
  const { shot, save } = recorder(page), built = word => page.evaluate(w => [...document.querySelectorAll('.as-msg')].some(m => m.textContent.includes(w)), word);
  await shot(3);
  await page.locator('.as-attach input[type="file"]').setInputFiles(join(root, 'docs/demo/sketch-beam-point-load.jpg')); await page.waitForTimeout(400); await shot(5);
  await page.locator('.as-input button', { hasText: 'Send' }).click();
  for (let s = 0; s < 80 && !(await built('solved')); s++) { await shot(); await page.waitForTimeout(150); }
  await page.waitForTimeout(900); await page.mouse.move(1278, 758);
  await page.locator('.canvas').click({ position: { x: 20, y: 640 } }); await page.keyboard.press('f'); await page.waitForTimeout(400); await shot(14);
  const msg = 'the right end is fixed';
  for (let c = 3; c < msg.length; c += 3) { await page.locator('.as-input textarea').fill(msg.slice(0, c)); await shot(); }
  await page.locator('.as-input textarea').fill(msg); await shot(3);
  await page.locator('.as-input button', { hasText: 'Send' }).click();
  for (let s = 0; s < 80 && !(await built('Rebuilt and solved')); s++) { await shot(); await page.waitForTimeout(150); }
  await page.waitForTimeout(900); await page.mouse.move(1278, 758); await page.waitForTimeout(200); await shot(18);
  save('ai-nano.gif');
  await page.close();
}
await browser.close();
