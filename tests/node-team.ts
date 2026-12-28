/** Real helper threads in Node: the helper is bundled once with esbuild and started with worker_threads. */
import { build } from 'esbuild';
import { Worker } from 'node:worker_threads';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Team, TeamHost } from '../src/fe/team';

let bundle: Promise<string> | null = null;
export const helperFile = (): Promise<string> => bundle ??= (async () => {
  const outfile = join(mkdtempSync(join(tmpdir(), 'nodal-')), 'helper.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../src/fe/helper-node.ts', import.meta.url))], bundle: true, format: 'esm', platform: 'node', target: 'node20', outfile, logLevel: 'error' });
  return outfile;
})();
export interface NodeHost extends TeamHost { workers: Worker[]; running(): number; leased: number }
export async function nodeTeam(cores: number): Promise<{ team: Team; host: NodeHost; stop(): Promise<void> }> {
  const file = await helperFile();
  const host: NodeHost = {
    workers: [], leased: 0, memory: 2e9, running: () => host.workers.filter(w => w.threadId > 0).length,
    start(failed) {
      const w = new Worker(file); host.workers.push(w);
      let ended = false;
      w.on('error', e => { if (!ended) failed((e as Error).message); }); w.on('exit', () => { if (!ended) failed('a helper stopped'); });
      return { post: (m, t) => w.postMessage(m, t as never), listen: on => { w.on('message', on); }, close: () => { ended = true; void w.terminate(); } };
    },
    async lease(want) { const n = Math.min(want, cores - 1 - host.leased); host.leased += n; return n; },
    giveBack(n) { host.leased -= n; },
  };
  const team = new Team(host);
  return { team, host, stop: async () => { team.stop(); await Promise.all(host.workers.map(w => w.terminate())); } };
}
