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
import { movingLoads, vehicleSteps, MovingOptions, MovingResult, StepOptions } from './moving';
import { solveDirect, DirectOptions } from '../design/direct';
import { steelDesign, SteelOptions, SteelDesign } from '../design/steel-frame';
import { concreteDesign, ConcreteOptions, ConcreteDesign } from '../design/concrete-frame';
import type { FEResult } from './system';
import { ModelError } from './system';
import { badSetting, badResult } from './finite';
import { meshSolid, MeshRequest, SolidMesh } from './tet/mesher';
import { solveSolidPlasticSteps, PlasticOptions } from './solid-plastic';

export type FEJob =
  | { type: 'analysis'; model: FEModel; options: AnalysisOptions }
  | { type: 'sizing'; model: FEModel; sections: Section[]; target: number; maxIter: number }
  | { type: 'influence'; model: FEModel; options: InfluenceOptions }
  | { type: 'moving'; model: FEModel; options: MovingOptions }
  | { type: 'steps'; model: FEModel; options: StepOptions }
  | { type: 'direct'; model: FEModel; options: DirectOptions }
  | { type: 'steel-design'; result: FEResult; options: SteelOptions }
  | { type: 'concrete-design'; result: FEResult; options: ConcreteOptions }
  | { type: 'solid-mesh'; request: MeshRequest }
  | { type: 'solid-plastic'; model: FEModel; options: PlasticOptions };
export type FEJobResult = FEResult | SizingResult | InfluenceResult | MovingResult | ReturnType<typeof vehicleSteps> | SteelDesign | ConcreteDesign | SolidMesh;

/** The model that a job works on. */
export const jobModel = (job: FEJob): FEModel => ('model' in job ? job.model : 'result' in job ? job.result.model : NO_MODEL);
/** Stands for the model of a job that has none yet: the making of a mesh. */
const NO_MODEL = { k: 'model', nodes: [], beams: [], shells: [] } as unknown as FEModel;
/** A job as steps, which the solver worker can share with helper workers (parallel.ts). */
export function* jobSteps(job: FEJob, cancelled?: () => boolean): Steps<FEJobResult> {
  const fail = (bad: string | null): void => { if (bad) throw new ModelError(bad); };
  if ('options' in job) fail(badSetting(job.options, job.type === 'moving' || job.type === 'steps'));
  const r = yield* jobOf(job, cancelled);
  if (job.type === 'influence' || job.type === 'moving' || job.type === 'sizing') fail(badResult(r, ['model', 'result', 'vehicles']));
  return r;
}
function* jobOf(job: FEJob, cancelled?: () => boolean): Steps<FEJobResult> {
  if (['influence', 'moving', 'steps'].includes(job.type) && jobModel(job).couplings?.length) throw new ModelError('Influence lines and moving loads do not take the connections between solids and members or shells (Connect To Solid). Take the solids out of the model for them.');
  if (job.type === 'analysis') return yield* analysisSteps(job.model, job.options, cancelled);
  if (job.type === 'solid-mesh') return meshSolid(job.request, cancelled);
  if (job.type === 'solid-plastic') return yield* solveSolidPlasticSteps(job.model, job.options, cancelled);
  if (job.type === 'influence') return yield* influenceSteps(job.model, job.options, cancelled);
  if (job.type === 'moving') return movingLoads(job.model, job.options, cancelled);
  if (job.type === 'steps') return vehicleSteps(job.model, job.options, cancelled);
  if (job.type === 'direct') return solveDirect(job.model, job.options, cancelled);
  if (job.type === 'steel-design') return steelDesign(job.result, job.options, cancelled);
  if (job.type === 'concrete-design') return concreteDesign(job.result, job.options, cancelled);
  return yield* sizeSectionsSteps(job.model, job.sections, job.target, job.maxIter, cancelled);
}
/** Executes a job synchronously on this thread. */
export const executeJob = (job: FEJob, cancelled?: () => boolean): FEJobResult => runSerial(jobSteps(job, cancelled));
type Runner = (job: FEJob, cancelled: () => boolean) => Promise<FEJobResult>;
let runner: Runner = async (job, cancelled) => executeJob(job, cancelled);
export function setFERunner(r: Runner): void { runner = r; }
export function runJob(job: FEJob, cancelled: () => boolean = () => false): Promise<FEJobResult> { return runner(job, cancelled); }
