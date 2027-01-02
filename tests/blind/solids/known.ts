/** Absolute limits for expected values of zero, from the text beside them in the case file. */
export const ABS: Record<string, number> = { 'S01/3': 1e-8, 'S03/3': 1e-8, 'S04/1': 1e3, 'S04/3': 1, 'S05/0': 1e4, 'S07/3': 0, 'S09/0': 1, 'S09/1': 3, 'S11/1': 0, 'S12/1': 0.5, 'S17/1': 6, 'S37/5': 0.3, 'S53/2': 2 };

/** Values that do not agree, with the finding of the blind run. They are kept as failing tests: one that starts to pass must be taken off this list. Key: case / index of the expected value. */
const ROUND = 'reference: typed with 7 digits, compared to 1e-8', CURVED = 'program: curved elements are integrated with 4 points, so a uniform state is not kept exactly; with flat elements (4 nodes) it is exact', COARSE = 'program: plastic solids converge slowly in stress and displacement; the error falls with the element size (6.6, 3.7, 2.2 % for 0.03, 0.022, 0.017 m)', POINT = 'program: since the run First Yield goes by the elastic stresses at the nodes, which are 1.5 % high here (safe)';
export const KNOWN: Record<string, string> = {
  'S01/0': ROUND, 'S01/1': ROUND, 'S04/0': CURVED, 'S04/1': CURVED,
  'S08/0': 'program: two bodies 1 mm apart are still joined by the merge tolerance of Assemble Model; since the run a warning gives the distance',
  'S12/1': 'facets of the given surface (96 around the circle): with 384 facets the error is 0.01 %',
  'S13/3': 'reference: the two materials also widen differently, which adds stress near the joint; the end reaction over the area is exactly 17.325 MPa',
  'S33/1': 'reference: the limit of 40 % contradicts its own text (more than 1.9); the ratio is 5.7',
  'S34/3': 'reference: a line support of a solid is singular and the frequency falls with refinement, as the README of the cases says',
  'S47/0': POINT, 'S48/1': COARSE, 'S48/2': COARSE, 'S48/3': COARSE,
};
