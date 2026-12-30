/**
 * Runs every tool of Nodal Connect the way Claude does: through the real relay program (started here with wrangler), the
 * OAuth link with a click on Allow, and a Nodal tab in Chrome. For the check before a listing or a release.
 *     npm run build && (cd relay && npm install) && node scripts/connect-check.mjs [folder for screenshots]
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { chromium } from '@playwright/test';

const APP = 'http://localhost:4173/', RELAY = 'http://localhost:8787', shots = process.argv[2], b64 = b => b.toString('base64url'), wait = ms => new Promise(r => setTimeout(r, ms));
const run = [spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore', detached: true }), spawn('npx', ['wrangler', 'dev', '--port', '8787', '--var', `APP:${APP}`], { cwd: 'relay', stdio: 'ignore', detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } })];
const up = async u => { for (let i = 0; i < 120; i++) { try { if ((await fetch(u)).ok) return; } catch { /* not yet */ } await wait(500); } throw new Error(`${u} did not start`); };
let browser, back; const rows = [], ok = (what, good, note = '') => { rows.push(good); console.log(good ? 'ok  ' : 'FAIL', what, note); };
try {
  await Promise.all([up(APP), up(RELAY + '/')]);
  // ---- linking, as an app does it -----------------------------------------------------------
  const got = new Promise(done => { back = createServer((q, s) => { s.end('linked'); done(new URL(q.url, 'http://localhost').searchParams); }).listen(8899); }), redirect = 'http://localhost:8899/callback';
  const first = await fetch(RELAY + '/mcp', { method: 'POST', body: '{}' }); ok('401 with a pointer to the metadata', first.status === 401 && /resource_metadata=/.test(first.headers.get('www-authenticate')));
  const meta = await (await fetch(RELAY + '/.well-known/oauth-protected-resource/mcp')).json(), auth = await (await fetch(meta.authorization_servers[0] + '/.well-known/oauth-authorization-server')).json();
  ok('metadata', meta.resource === RELAY + '/mcp' && auth.code_challenge_methods_supported.includes('S256'));
  const client = await (await fetch(auth.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [redirect], client_name: 'check' }) })).json(), verifier = b64(randomBytes(40));
  browser = await chromium.launch({ channel: 'chrome' }); const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  await context.addInitScript(r => { try { localStorage.setItem('nodal.test.relay', r); localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); } catch { /* another site */ } }, RELAY);
  const allow = await context.newPage();
  await allow.goto(auth.authorization_endpoint + '?' + new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'st', scope: 'nodal', resource: meta.resource }));
  await allow.getByRole('button', { name: 'Allow' }).waitFor(); if (shots) await allow.screenshot({ path: shots + '/allow.png' });
  await allow.getByRole('button', { name: 'Allow' }).click(); const q = await got; ok('Allow leads back with a code', !!q.get('code') && q.get('state') === 'st');
  const post = o => fetch(auth.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: client.client_id, ...o }) });
  let tokens = await (await post({ grant_type: 'authorization_code', code: q.get('code'), code_verifier: verifier, redirect_uri: redirect })).json(); ok('code for tokens', !!tokens.access_token);
  tokens = await (await post({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })).json(); ok('refresh', !!tokens.access_token);
  let n = 0; const rpc = async (method, params = {}) => (await fetch(RELAY + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + tokens.access_token }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) })).json();
  const seen = new Set(), call = async (name, args = {}) => { seen.add(name); const r = (await rpc('tools/call', { name, arguments: args })).result; const text = r.content[0].text; let v; try { v = JSON.parse(text); } catch { v = { text }; } return Object.assign(v, { isError: r.isError, size: text.length }); };
  ok('initialize', (await rpc('initialize', { protocolVersion: '2025-11-25' })).result.serverInfo.name === 'nodal');
  const tools = (await rpc('tools/list')).result.tools; ok(`${tools.length} tools with title and hints`, tools.every(t => t.annotations.title && typeof t.annotations.readOnlyHint === 'boolean' && typeof t.annotations.destructiveHint === 'boolean' && t.name.length <= 64));
  const closed = await call('get_graph'); ok('without a Nodal tab: a message that says what to do', closed.isError && /Ask the user to open/.test(closed.error), closed.error);

  // ---- the Nodal tab ------------------------------------------------------------------------
  const page = await context.newPage(); await page.goto(APP + '?new=1'); for (let i = 0; i < 60 && (await call('get_graph')).isError; i++) await wait(500);
  const w = (from, output) => ({ from, output }), good = (what, r, test = true, note = '') => ok(what, !r.isError && !!test, r.isError ? r.error : note);
  const whole = await call('modeling_guide'), basics = await call('modeling_guide', { part: 'basics' }), comps = await call('modeling_guide', { part: 'components' }); good('modeling_guide', whole, basics.size < 22000 && comps.size < 34000, `${whole.size}, ${basics.size}, ${comps.size} characters`);
  let r = await call('list_component_types', { query: 'support' }); good('list_component_types', r); r = await call('describe_components', { types: ['fe.beam', 'fe.support'] }); good('describe_components', r);

  // Example 1: a beam. wL²/8 = 160 kNm and 5wL⁴/384EI.
  r = await call('add_components', { components: [
    { type: 'param.slider', label: 'Span', settings: { value: 8, min: 4, max: 14 } }, { type: 'param.slider', label: 'Load', settings: { value: 20, min: 1, max: 40 } }, { type: 'vec.point', label: 'End', inputs: { X: w('Span'), Y: 0, Z: 0 } }, { type: 'crv.line', label: 'Axis', inputs: { A: '0, 0, 0', B: w('End') } },
    { type: 'fe.material', label: 'Steel' }, { type: 'fe.sec.aisc', label: 'Shape', inputs: { Name: 'W410x60' } }, { type: 'fe.beam', label: 'Beam', inputs: { Curve: w('Axis'), Section: w('Shape'), Material: w('Steel'), ID: 'beam', Size: 0.5 } },
    { type: 'fe.support', label: 'Pin', inputs: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' } }, { type: 'fe.support', label: 'Roller', inputs: { Point: w('End'), Conditions: 'uy uz' } }, { type: 'math.neg', label: 'Down', inputs: { x: w('Load') } }, { type: 'vec.point', label: 'Line load', inputs: { X: 0, Y: 0, Z: w('Down') } },
    { type: 'fe.load.line', label: 'Uniform', inputs: { Load: w('Line load') } }, { type: 'fe.assemble', label: 'Model', inputs: { Elements: w('Beam'), Supports: [w('Pin'), w('Roller')], Loads: w('Uniform') } }, { type: 'fe.static', label: 'Static', inputs: { Model: w('Model') } }, { type: 'fe.view', label: 'View', inputs: { Result: w('Static') } }] });
  good('add_components', r, r.added === 15 && !r.rejected, `${r.added} added, ${r.rejected ?? 0} rejected ${JSON.stringify(r.results?.filter(x => x.error))}`);
  r = await call('run_analysis'); good('run_analysis', r, r.errors === 0, r.status + JSON.stringify(r.issues ?? '').slice(0, 300));
  const result = async () => (await call('get_results', { id: 'Static' })).outputs.Result.cases[0], peak = async () => { const f = (await result()).member_forces.My; return Math.max(Math.abs(f.min), Math.abs(f.max)); };
  let m = await peak(); ok('get_results: wL²/8 = 160 kNm', Math.abs(m - 160) < 0.5, m); m = (await result()).max_displacement.value; ok('deflection 5wL⁴/384EI = 23.6 mm', Math.abs(m - 23.558) < 0.01, m); if (shots) { await call('arrange'); await wait(1500); await page.bringToFront(); await page.screenshot({ path: shots + '/beam.png' }); }
  r = await call('set_parameter', { id: 'Span', name: 'value', value: 10 }); good('set_parameter', r); m = await peak(); ok('after 10 m: 250 kNm', Math.abs(m - 250) < 0.5, m);
  r = await call('compare_designs', { vary: [{ id: 'Span', values: '5 to 9 step 1' }], maximize: true, measures: [{ name: 'Span', from: w('Span') }, { name: 'Deflection', unit: 'mm', at_most: 20, from: w('Static', 'Max Displacement') }] }); good('compare_designs: 7 m is the longest', r, r.designs === 5 && r.best.Span === 7, JSON.stringify(r).slice(0, 400));
  r = await call('disconnect', { to_id: 'View', input: 'Result' }); good('disconnect', r); r = await call('connect', { from_id: 'Static', output: 'Result', to_id: 'View', input: 'Result' }); good('connect', r);
  r = await call('arrange'); good('arrange', r); r = await call('delete_component', { id: 'View' }); good('delete_component', r); r = await call('get_graph'); good('get_graph', r, !JSON.stringify(r).includes('"View"'));
  r = await call('load_template'); good('load_template, list', r, r.templates.length > 3); const template = r.templates[0].name; r = await call('load_template', { name: template }); good(`load_template ${template}`, r);
  r = await call('load_example'); good('load_example, list', r, r.examples.length > 3); console.log('     examples:', r.examples.map(x => x.name).join(', '));
  r = await call('load_example', { name: 'portal-building' }); good('load_example', r, r.components > 5, r.title); r = await call('run_analysis'); good('the example solves', r, r.errors === 0, r.status);
  r = await call('get_results'); const env = r.results[0].result.envelope; good('portal building: 12.7 mm and 87.7 kNm', r, Math.abs(env.max_displacement.value - 12.744) < 0.01 && Math.abs(env.member_forces_by_id.col.My.max - 87.721) < 0.01, `${env.max_displacement.value} mm, ${env.member_forces_by_id.col.My.max} kNm`);
  // ---- wrong input: every answer says what is wrong ------------------------------------------
  for (const [name, args] of [['modeling_guide', { part: 'x' }], ['describe_components', { types: ['nope'] }], ['set_parameter', { id: 'nope', name: 'value', value: 1 }], ['connect', { from_id: 'a', output: 'b', to_id: 'c', input: 'd' }], ['disconnect', { to_id: 'nope', input: 'x' }], ['delete_component', { id: 'nope' }], ['get_results', { id: 'nope' }], ['compare_designs', {}], ['load_template', { name: 'nope' }], ['load_example', { name: 'nope' }], ['add_components', { components: [] }], ['add_components', {}]]) { r = await call(name, args); const text = JSON.stringify(r); ok(`wrong input to ${name}`, /error|unknown|not found/i.test(text) && !/undefined|TypeError|Cannot read/.test(text), text.slice(0, 150)); }
  ok('every tool was called', tools.every(t => seen.has(t.name)), tools.filter(t => !seen.has(t.name)).map(t => t.name).join(', '));
} catch (e) { ok('run', false, e.stack); }
finally { await browser?.close(); back?.close(); for (const p of run) try { process.kill(-p.pid); } catch { /* gone */ } }
console.log(`${rows.filter(Boolean).length} of ${rows.length} checks passed`); process.exitCode = rows.every(Boolean) ? 0 : 1;
