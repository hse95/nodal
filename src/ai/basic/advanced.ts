/**
 * Requests that the free reader and Gemini Nano cannot answer although they name a beam or a frame: loads and checks by
 * code, bridges, dynamics, nonlinear analysis, and whether something real is safe. Building the plain structure instead
 * would look like an answer, so the reply says what is missing and where Nodal has it.
 */
const CLAUDE = 'Choose Claude in Settings to have it built';
/** What is asked, how to call it, and the example (or component) that shows it. */
const TOPICS: [RegExp, string, string][] = [
  [/\b(dampers?|time histor\w*|ground motions?|accelerograms?)\b/, 'dampers or a ground motion', 'Steel frame with and without viscous dampers'],
  [/\b(base[- ]isolat\w*|isolators?|isolated)\b/, 'base isolation', 'component:Isolator'],
  [/\b(pushover|plastic hinges?|fib(?:er|re) sections?)\b/, 'a pushover analysis', 'Pushover of a two-storey steel frame'],
  [/\bmoment[- –]curvature\b/, 'a cross-section analysis', 'component:Moment–Curvature'],
  [/\binteraction (?:diagram|curve)\b/, 'the strength of a column section', 'component:Column Check'],
  [/\b(hl[- ]?93|moving loads?|trucks?|vehicles?|influence lines?)\b/, 'moving loads', 'Three-span bridge girder under HL-93'],
  [/\b(pre-?stress\w*|post-?tension\w*|tendons?)\b/, 'prestress', 'component:Tendon'],
  [/\b(creep|shrinkage|construction stages?|staged construction|built in stages|made continuous)\b/, 'construction stages or creep', 'Bridge girder built in stages, with creep'],
  [/\b(solid elements?|3d solids?|deep beams?|corbels?)\b/, 'solid elements', 'Concrete corbel in solid elements'],
  [/\b(story drifts?|storey drifts?|response spectrum|rigid diaphragms?|asce ?7|sds|sd1|exposure [bcd]|mph)\b/, 'earthquake or wind loads by a code, or story drift', 'Five-story building: seismic forces and story drift'],
  [/\b(aisc|aci ?318|direct analysis|code check|w ?shapes?|(?:what|which) (?:section|size|beam|shape)|check (?:all |the |every )?(?:steel )?members?)\b/, 'a check or a choice of members by a design code', 'Steel frame with all members checked'],
  [/\b(natural frequenc\w*|modal|mode shapes?)\b/, 'frequencies', 'Tower with lateral loads and modal analysis'],
  [/\bbuckling\b/, 'buckling', 'component:Buckling Analysis'],
];
/** What to say about such a request, or null when it can be read as a simple plane structure. */
export function advanced(text: string): string | null {
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  if (/\b(?:is|are|will|would|does|do|can|could)\b[^.?]*\b(?:safe|unsafe|strong enough|collapse|fall down|hold (?:up|me|us)|dangerous)\b/.test(t)) return 'Nodal cannot tell whether a real structure is safe. A licensed structural engineer has to look at it. If you see cracks, sagging, rust or loose parts, keep people off it.';
  const hit = TOPICS.find(x => x[0].test(t)) ?? (/\b(earthquakes?|seismic)\b/.test(t) && !/\d\s*kn\b/.test(t) ? TOPICS.find(x => x[2].startsWith('Five-story')) : undefined);
  return hit ? `This basic mode builds plane beams, trusses and frames only. It cannot include ${hit[1]}. ${CLAUDE}, or ${hit[2].startsWith('component:') ? `use the component "${hit[2].slice(10)}" on the canvas` : `open the example "${hit[2]}"`}.` : null;
}
/** The examples and components named above (a test checks them against the real lists). */
export const ADVANCED_NAMES = [...new Set(TOPICS.map(x => x[2]))];
