/**
 * Runs the assistant's tools from the command line, so that any language model (or a person) can stand in for the
 * assistant without an API key: it gets exactly the system prompt and the tools of the app, and its tool calls act on a
 * project that is kept in a file between calls.
 *
 *   npx vite-node tools/assistant-eval/harness.ts prompt [SI|US]            print the system prompt and the tool list
 *   npx vite-node tools/assistant-eval/harness.ts <session.json> <calls>    run tool calls; <calls> is a JSON file with
 *                                                                          [{"name": "...", "input": {...}}, ...]
 *   npx vite-node tools/assistant-eval/harness.ts new <session.json> SI     start an empty project
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import '../../src/components';
import { Engine, emptyProject } from '../../src/core/graph';
import type { ProjectFile } from '../../src/core/types';
import { GraphHost, TOOL_DEFS, executeTool } from '../../src/ai/tools';
import { buildSystemPrompt } from '../../src/ai/catalogue';

const [a, b, c] = process.argv.slice(2);
if (a === 'prompt') {
  console.log(buildSystemPrompt(b === 'US' ? 'US' : 'SI')); console.log('\n# Tools\n');
  for (const t of TOOL_DEFS) console.log(`## ${t.name}\n${t.description}\nInput schema: ${JSON.stringify(t.input_schema)}\n`);
} else if (a === 'new') {
  const p = emptyProject('Assistant test') as ProjectFile; p.units = c === 'US' ? 'US' : 'SI';
  writeFileSync(b, JSON.stringify({ project: p, calls: 0, errors: 0, log: [] })); console.log(`New ${p.units} project in ${b}`);
} else {
  if (!existsSync(a)) throw new Error(`No session file ${a}; start one with "new".`);
  const s = JSON.parse(readFileSync(a, 'utf8')) as { project: ProjectFile; calls: number; errors: number; log: unknown[] }, engine = new Engine();
  const host: GraphHost = { project: () => s.project, mutate: fn => { const n = JSON.parse(JSON.stringify(s.project)); fn(n); s.project = n; }, settle: () => engine.run(JSON.parse(JSON.stringify(s.project))), engine };
  await host.settle();
  for (const u of JSON.parse(readFileSync(b, 'utf8')) as { name: string; input: unknown }[]) {
    const out = await executeTool(host, u.name, u.input), text = JSON.stringify(out.result);
    s.calls++; if ('error' in out.result) s.errors++;
    s.log.push({ name: u.name, input: u.input, result: text.length > 1500 ? text.slice(0, 1500) + '…' : text });
    console.log(`>> ${u.name}\n${text}`);
  }
  writeFileSync(a, JSON.stringify(s));
}
