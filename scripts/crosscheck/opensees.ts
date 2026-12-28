/** Runs exported scripts in OpenSees: one Python process for the whole batch. */
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpsResult } from './compare';

export interface Job { seed: number; script: string; static?: boolean; modal?: boolean; condition?: boolean; extra?: Record<string, unknown> }
export function runBatch(jobs: Job[], python = process.env.OPENSEES_PYTHON ?? 'python3'): Map<number, OpsResult> {
  if (!jobs.length) return new Map();
  const dir = mkdtempSync(join(tmpdir(), 'nodal-crosscheck-')), here = dirname(fileURLToPath(import.meta.url));
  writeFileSync(join(dir, 'in.jsonl'), jobs.map(j => JSON.stringify(j)).join('\n') + '\n');
  const p = spawnSync(python, [join(here, 'batch.py'), join(dir, 'in.jsonl'), join(dir, 'out.jsonl')], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30 }), log = p.stderr?.toString() ?? '';
  if (p.status !== 0) { console.error(log.slice(-3000)); throw new Error(`OpenSees batch failed (${p.status ?? p.error})`); }
  const out = new Map(readFileSync(join(dir, 'out.jsonl'), 'utf8').trim().split('\n').map(l => { const o = JSON.parse(l) as OpsResult; return [o.seed, o] as const; }));
  if (process.env.KEEP) console.log(dir); else rmSync(dir, { recursive: true });
  console.log(/.*s in OpenSees/.exec(log)?.[0] ?? '');
  return out;
}
