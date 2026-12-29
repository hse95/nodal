"""Runs a batch of OpenSeesPy scripts written by Nodal's exporter in one process.

usage: batch.py models.jsonl results.jsonl
Every input line is {"seed", "script"} and optionally "extra", {function of analyses.py: parameters}; every output line has the results of the script's static() and modal(),
an error text if OpenSees failed, and the reciprocal condition number of the scaled stiffness matrix: a value near
rounding error means that the structure is a mechanism, which a sparse solver may not notice.
"""
import json, os, sys, time
os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
import numpy as np
import openseespy.opensees as ops
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import analyses


def fresh(task, *args):
    """Runs a task in a forked process: nothing of one model can reach the next, and a crash of OpenSees ends only that task."""
    a, b = os.pipe(); pid = os.fork()
    if pid == 0:
        os.close(a)
        try: out = {'ok': task(*args)}
        except BaseException as e: out = {'error': f'{type(e).__name__}: {e}'}
        with os.fdopen(b, 'w') as f: json.dump(out, f)
        os._exit(0)
    os.close(b)
    with os.fdopen(a) as f: text = f.read()
    os.waitpid(pid, 0)
    out = json.loads(text) if text else {'error': 'OpenSees ended the process'}
    if 'error' in out: raise RuntimeError(out['error'])
    return out['ok']


def rcond(ns):
    """Reciprocal condition number of the matrix of the first load set, after scaling rows and columns alike."""
    build = ns['solve']
    system = ops.system
    ops.system = lambda *a: system('FullGeneral')      # only in this forked process
    try: build(ns['LOAD_SETS'][0][1])
    except RuntimeError: pass
    n = ops.systemSize(); A = np.array(ops.printA('-ret')).reshape(n, n)
    for _ in range(6):
        d = 1 / np.sqrt(np.maximum(np.abs(A).max(axis=1), 1e-300)); A = A * d[:, None] * d[None, :]
    s = np.linalg.svd(A, compute_uv=False)
    return float(s[-1] / s[0]), n


def main():
    t0 = time.time()
    with open(sys.argv[1]) as f, open(sys.argv[2], 'w') as g:
        for line in f:
            job = json.loads(line); out = {'seed': job['seed']}; ns = {'__name__': 'model'}
            try:
                exec(compile(job['script'], f"model-{job['seed']}.py", 'exec'), ns)
                ns['fresh'] = fresh
                if job.get('condition', True): out['rcond'], out['equations'] = fresh(rcond, ns)
                if job.get('static', True): out['cases'] = ns['static']()
                if job.get('modal', True): out['modes'] = ns['modal']()
                for name, p in job.get('extra', {}).items(): out[name] = fresh(getattr(analyses, name), ns, p)
            except Exception as e: out['error'] = f'{type(e).__name__}: {e}'
            g.write(json.dumps(out) + '\n')
    print(f'{time.time() - t0:.1f} s in OpenSees', file=sys.stderr)


main()
