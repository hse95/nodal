/**
 * Entry point used by graph components to run solver jobs.
 *
 * In the browser the app installs a runner that forwards jobs to a Web Worker
 * (see ui/feworker.ts) so the interface stays responsive and long analyses can
 * be cancelled. In Node (tests, scripts) jobs run directly.
 */
import type { FEModel, Section } from './model';
import { runAnalysis, AnalysisOptions } from './analysis';
import { sizeSections, SizingResult } from './sizing';
import { influenceLine, InfluenceOptions, InfluenceResult } from './influence';
import { movingLoads, vehicleSteps, MovingOptions, MovingResult, StepOptions } from './moving';
import { solveDirect, DirectOptions } from '../design/direct';
import { steelDesign, SteelOptions, SteelDesign } from '../design/steel-frame';
import { concreteDesign, ConcreteOptions, ConcreteDesign } from '../design/concrete-frame';
import type { FEResult } from './system';

export type FEJob =
  | { type: 'analysis'; model: FEModel; options: AnalysisOptions }
  | { type: 'sizing'; model: FEModel; sections: Section[]; target: number; maxIter: number }
  | { type: 'influence'; model: FEModel; options: InfluenceOptions }
  | { type: 'moving'; model: FEModel; options: MovingOptions }
  | { type: 'steps'; model: FEModel; options: StepOptions }
  | { type: 'direct'; model: FEModel; options: DirectOptions }
  | { type: 'steel-design'; result: FEResult; options: SteelOptions }
  | { type: 'concrete-design'; result: FEResult; options: ConcreteOptions };
export type FEJobResult = FEResult | SizingResult | InfluenceResult | MovingResult | ReturnType<typeof vehicleSteps> | SteelDesign | ConcreteDesign;

/** Executes a job synchronously; shared by the worker and the direct runner. */
export function executeJob(job: FEJob, cancelled?: () => boolean): FEJobResult {
  if (job.type === 'analysis') return runAnalysis(job.model, job.options, cancelled);
  if (job.type === 'influence') return influenceLine(job.model, job.options, cancelled);
  if (job.type === 'moving') return movingLoads(job.model, job.options, cancelled);
  if (job.type === 'steps') return vehicleSteps(job.model, job.options, cancelled);
  if (job.type === 'direct') return solveDirect(job.model, job.options, cancelled);
  if (job.type === 'steel-design') return steelDesign(job.result, job.options, cancelled);
  if (job.type === 'concrete-design') return concreteDesign(job.result, job.options, cancelled);
  return sizeSections(job.model, job.sections, job.target, job.maxIter, cancelled);
}
type Runner = (job: FEJob, cancelled: () => boolean) => Promise<FEJobResult>;
let runner: Runner = async (job, cancelled) => executeJob(job, cancelled);
export function setFERunner(r: Runner): void { runner = r; }
export function runJob(job: FEJob, cancelled: () => boolean = () => false): Promise<FEJobResult> { return runner(job, cancelled); }
