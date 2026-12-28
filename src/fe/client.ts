/**
 * Entry point used by graph components to run solver jobs.
 *
 * In the browser the app installs a runner that forwards jobs to a Web Worker
 * (see ui/feworker.ts) so the interface stays responsive and long analyses can
 * be cancelled. In Node (tests, scripts) jobs run directly.
 */
import type { FEModel, Section } from './model';
import { analysisSteps, AnalysisOptions } from './analysis';
import { runSerial, Steps } from './parallel';
import { sizeSectionsSteps, SizingResult } from './sizing';
import { influenceSteps, InfluenceOptions, InfluenceResult } from './influence';
import type { FEResult } from './system';

export type FEJob =
  | { type: 'analysis'; model: FEModel; options: AnalysisOptions }
  | { type: 'sizing'; model: FEModel; sections: Section[]; target: number; maxIter: number }
  | { type: 'influence'; model: FEModel; options: InfluenceOptions };
export type FEJobResult = FEResult | SizingResult | InfluenceResult;

/** A job as steps, which the solver worker can share with helper workers (parallel.ts). */
export function jobSteps(job: FEJob, cancelled?: () => boolean): Steps<FEJobResult> {
  if (job.type === 'analysis') return analysisSteps(job.model, job.options, cancelled);
  if (job.type === 'influence') return influenceSteps(job.model, job.options, cancelled);
  return sizeSectionsSteps(job.model, job.sections, job.target, job.maxIter, cancelled);
}
/** Executes a job synchronously on this thread. */
export const executeJob = (job: FEJob, cancelled?: () => boolean): FEJobResult => runSerial(jobSteps(job, cancelled));
type Runner = (job: FEJob, cancelled: () => boolean) => Promise<FEJobResult>;
let runner: Runner = async (job, cancelled) => executeJob(job, cancelled);
export function setFERunner(r: Runner): void { runner = r; }
export function runJob(job: FEJob, cancelled: () => boolean = () => false): Promise<FEJobResult> { return runner(job, cancelled); }
