/** Rates similar bridges beside the page, so that it stays usable. The numbers are the same as in the page. */
import type { BridgeRecord } from './record';
import { judge } from './similar';
self.onmessage = (e: MessageEvent<{ i: number; record: BridgeRecord }>) => { self.postMessage({ i: e.data.i, got: judge(e.data.record) }); };
