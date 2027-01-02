/** Values that do not agree, with the finding of the blind run. They are kept as failing tests: a test that starts to pass must be taken off this list. Key: case / index of the expected value. */
const MIDLINE = 'reference: section constants of the angle from middle lines; the program uses the solid plates and is nearer to a finite element solution of the section';
export const KNOWN: Record<string, string> = {
  'COL-05/0': MIDLINE, 'COL-06/0': MIDLINE, 'COL-06/1': MIDLINE, 'COL-06/2': MIDLINE,
  'PLT-05/1': 'reference: the crowd of equal modes belongs to the shallow-shell (Donnell) theory; with the Sanders equations only the twin of the first mode is within 2 %',
  'PLT-06/1': 'program: no knockdown factor', 'PLT-06/2': 'program: no knockdown factor',
  'REF-07/1': 'reference: names the wrong value that a silent Cw = 0 would give; the program refuses an unknown Cw',
};
