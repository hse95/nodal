/** Runs the nonlinear analysis beside the page, so that the picture keeps moving. */
import { pushTruck } from './push';
self.onmessage = (e: MessageEvent) => { try { (self as unknown as Worker).postMessage({ push: pushTruck(e.data) }); } catch (x) { (self as unknown as Worker).postMessage({ error: (x as Error).message }); } };
