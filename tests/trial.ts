/** A known section for a test: the trial section that Nodal draws, given as if it came from plans. No user gets a rating this way. */
import { inferBridge, missing } from '../src/bridge/rating';
import type { Known } from '../src/bridge/infer';
import type { BridgeRecord } from '../src/bridge/record';
export function trial(r: BridgeRecord, known: Known = {}): Known { const q = inferBridge(r, known), b = q.bridge as any, k: Known = { ...known }; for (const f of missing(q)) (k as any)[f.key] = f.value; if (b.prestressed && known.strandY === undefined) k.strandY = Math.round(1000 * (b.prestressed.yb - b.prestressed.e)) / 1000; if (b.steel?.negative) { const m = b.steel.negative; k.pierPlates = [m.bt, m.tt, m.D, m.tw, m.bb, m.tb]; } return k; }
