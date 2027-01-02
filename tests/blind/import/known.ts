/** Values that do not agree, with the finding of the blind run. They are kept as failing tests: a test that starts to pass must be taken off this list. Key: case / index of the expected value. */
const CIRCLE = 'program: the circle of the notes layer comes in as 24 beams, which the window says; without that layer the values agree (see break.test.ts)',
  SLAB = 'program: openings of a slab are named and not cut out, so the net area and volume differ',
  AXIS = 'reference: 2.0 m holds for the origins of the profiles; the program puts the axis into the centroid, which the notes of the case allow';
export const KNOWN: Record<string, string> = {
  'I09/0': CIRCLE, 'I09/1': CIRCLE, 'I09/5': CIRCLE,
  'I17/13': AXIS,
  'I18/13': AXIS,
  'I20/3': SLAB, 'I20/6': SLAB,
  'I26/3': 'program: two bodies that overlap are both counted in full; the window says so',
};
