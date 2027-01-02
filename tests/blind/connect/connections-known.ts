/**
 * Findings of the blind run of connections and foundations. Key: case / index of the expected value.
 * KNOWN: values that differ, kept as failing tests; a test that starts to pass must be taken off. The class: A the program, B the reference (or another edition or an allowed other method),
 * C not possible in the program, D open. "safe" and "unsafe": the side on which the program lies against the reference.
 */
const IC = 'B, safe: the program makes every weld break at its own deformation, [p(1.9 − 0.9p)]^0.3 below 1; J2-5 alone gives the reference', SI = 'B, safe: metric constants 0.6 and 3.7 of ACI 318M; 7 in inches is 0.581',
  CA = 'B, safe: the edge behind the tension anchors is 18.3 in. from them, less than 1.5 hef, so h′ef = 12.2 in.; the source took 8.3 in. on all sides',
  ROUND = 'B, unsafe: square column of the same area, which 22.6.4.1.2 permits; the reference has the round section π(D + d)', DIAG = 'diagnosis value or rule of an older edition, not a target', INPUT = 'step of the hand calculation, not an output', STAT = 'printed test statistics, no specimen to run',
  NET = 'B: the program divides the net capacity by the factor of safety and adds the soil again';
export const KNOWN: Record<string, string> = {
  'SB-02/5': 'A, safe: Double Angle lets the weakest bolt govern for all (246.7 kip); the sum over the bolts, as in Bolt Group, gives 281.3', 'SW-02/0': IC, 'SW-02/1': IC, 'SW-02/2': IC, 'SW-02/3': IC, 'SW-02/4': IC, 'SW-02/5': IC, 'SW-03/2': IC,
  'AN-02/0': CA, 'AN-02/1': CA, 'AN-02/2': CA, 'AN-02/3': CA, 'AN-02/4': CA, 'AN-02/5': CA, 'AN-02/8': CA, 'AN-05/3': SI, 'AN-05/5': SI, 'AN-05/7': 'B, safe: shear along both axes acts together in the program, the reference takes the larger one',
  'FT-02/12': 'B: Table 25.4.2.3 with (cb + Ktr)/db = 1.5 against 25.4.2.4 with 2.5; both are permitted',
  'FB-02/2': 'B, unsafe: Nγ of Coduto 9.18 and not of Kumbhojkar 8.34; the program names it', 'FB-02/3': NET, 'FB-04/3': NET,
  'EX-09/10': 'B: d/250 mm of the metric code against d/10 in.',
  ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => [`EX-10/${i}`, ROUND])),
};
export const NOT_RUN: Record<string, string> = {
  'SB-06/4': DIAG, 'SP-03/4': DIAG, ...Object.fromEntries([0, 1, 2, 3].map(i => [`SP-04/${i}`, 'not covered: staggered bolts in net sections'])), 'SW-03/0': 'not an output: the program has the instantaneous center in place of the two options', 'SW-03/1': 'not an output: the program has the instantaneous center in place of the two options',
  ...Object.fromEntries([1, 2, 3, 4, 5].map(i => [`SE-02/${i}`, 'not covered: end plates'])), 'SJ-01/0': 'not possible: 6k for end plates is a rule of Design Guide 4, the program has 5k of J10-2', 'SJ-02/0': INPUT, 'SJ-02/3': DIAG,
  'BP-01/2': DIAG, 'BP-01/6': INPUT, 'BP-02/3': INPUT, ...Object.fromEntries([0, 1, 2].map(i => [`BP-06/${i}`, 'not covered: triangular pressure; the program names its rectangular block'])), 'BP-09/0': 'not covered: anchor rods by AISC J3; the program uses ACI 17.6.1', 'BP-09/1': 'not covered: anchor rods by AISC J3; the program uses ACI 17.6.1', 'BP-09/3': DIAG, 'BP-09/4': 'not covered: anchor rods by AISC J3; the program uses ACI 17.7.1',
  'AN-01/7': 'not possible: futa = 90 ksi is not in the list of steels', 'AN-03/2': 'not covered: hooked anchors', 'AN-03/3': 'not covered: hooked anchors', 'AN-03/5': DIAG, 'AN-05/2': DIAG, 'AN-05/4': DIAG, 'AN-05/6': DIAG, 'AN-06/1': DIAG, 'AN-06/5': DIAG, 'AN-09/4': 'not an output: the program shows the larger of both equations', 'AN-10/4': 'not covered: the 5/3 form',
  'FT-01/0': INPUT, 'FT-01/1': INPUT, 'FT-01/2': INPUT, 'FT-01/3': INPUT, 'FT-01/5': DIAG, 'FT-02/2': INPUT, 'FT-02/7': DIAG, 'FT-04/0': INPUT, 'FT-05/0': INPUT, 'FT-05/7': 'not an output: only the largest stress is given', 'FW-02/0': INPUT, ...Object.fromEntries([6, 7, 8, 9, 10, 11, 12].map(i => [`FW-03/${i}`, 'not possible: the source doubles the end springs'])), 'FB-02/4': DIAG, 'RW-03/3': 'not covered: inclined back of the wall',
  ...Object.fromEntries([['EX-04', 6], ['EX-07', 4], ['EX-11', 4], ['EX-12', 4], ['EX-13', 3]].flatMap(([k, n]) => Array.from({ length: n as number }, (_, i) => [`${k}/${i}`, STAT]))),
};
