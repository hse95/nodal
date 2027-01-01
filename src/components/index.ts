/** Registers every component. Import this once before using the registry. */
import './basic';
import './geometry';
import './structure';
import './extra';
import './design';
import './seismic';
import './nonlinear';
import './members';
import './sections';
import './section-checks';
import './connections';
import './foundations';
import './bridge';
import './bridges';
import './solids';
import '../verify/component';
export { registry } from '../core/graph';
