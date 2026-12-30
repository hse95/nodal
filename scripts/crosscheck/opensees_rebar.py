"""
Stress histories of the Dodd-Restrepo steel of OpenSees for tests/rebar.test.ts.

    python scripts/crosscheck/opensees_rebar.py > tests/fixtures/opensees-rebar.json

OpenSees takes a point on the hardening curve in place of the slope at its start; the point is computed here from the slope.
"""
import json, os, sys
from math import log, exp
import openseespy.opensees as ops

STEELS = {'Grade 380': dict(E=200000., fy=440., fu=674., esh=.0097, Esh=8391., esu=.153), 'long plateau': dict(E=205000., fy=300., fu=450., esh=.022, Esh=5000., esu=.2)}
PATHS = {'monotonic': [.12], 'one reversal': [.03, -.06], 'growing cycles': [.006, -.004, .012, -.01, .03, -.02, .05, -.04, .07], 'equal cycles': [.02, -.01] * 3 + [.035, -.01, .035],
         'compression first': [-.005, .02, -.004, .02, .04, -.02, .05], 'inner loops': [.03, -.02, -.014, -.025, 0., -.03, .03]}
N = 60


def point(m, e=.05):
    sh, su, fu = log(1 + m['esh']), log(1 + m['esu']), m['fu'] * (1 + m['esu']); g = 1 + m['esh']
    A = m['fy'] * g - fu + fu * (su - sh); P = (fu - g * (m['fy'] + g * m['Esh'])) * (su - sh) / A; x = log(1 + e)
    return e, (A * ((su - x) / (su - sh)) ** P - fu * (su - x) + fu) / (1 + e)


out = {'source': f'OpenSees {ops.version()}, uniaxialMaterial Dodd_Restrepo (scripts/crosscheck/opensees_rebar.py)', 'every': 5, 'steps': N, 'steels': STEELS, 'paths': PATHS, 'stress': {}}
keep = os.dup(1); null = os.open(os.devnull, os.O_WRONLY); os.dup2(null, 1); os.dup2(null, 2)
for k, m in STEELS.items():
    e, f = point(m)
    for name, path in PATHS.items():
        ops.wipe(); ops.model('basic', '-ndm', 1, '-ndf', 1); ops.uniaxialMaterial('Dodd_Restrepo', 1, m['fy'], m['fu'], m['esh'], m['esu'], m['E'], e, f); ops.testUniaxialMaterial(1); at = 0.; s = []
        for t in path:
            for i in range(1, N + 1): ops.setStrain(at + (t - at) * i / N); s.append(ops.getStress())
            at = t
        out['stress'][f'{k}: {name}'] = [float(f'{x:.7g}') for x in s[4::5]]
sys.stdout.flush(); os.dup2(keep, 1); print(json.dumps(out, separators=(',', ':')))
