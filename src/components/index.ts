/** Registers every component. Import this once before using the registry. */
import './basic';
import './geometry';
import './structure';
import './extra';
import './design';
import './seismic';
import './nonlinear';
import './members';
import './bridge';
import './solids';
import '../verify/component';
export { registry } from '../core/graph';
