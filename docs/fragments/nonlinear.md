# Fragment: nonlinear engine (package `nonlinear`)

## Theory

### Uniaxial laws (`src/fe/uniaxial.ts`)
Every fiber keeps a committed state; a trial state is always computed from it, so iterations leave no trace. Tension is positive.

- **Elastic.** $\sigma=E\varepsilon$.
- **Bilinear, kinematic hardening.** $\sigma=\mathrm{clamp}\left(\sigma_c+E(\varepsilon-\varepsilon_c),\;bE\varepsilon-(1-b)f_y,\;bE\varepsilon+(1-b)f_y\right)$, exact for any step.
- **Giuffré–Menegotto–Pinto** (Menegotto and Pinto 1973; Filippou, Popov and Bertero, UCB/EERC-83/19, 1983), without isotropic hardening:
  $\sigma^*=b\varepsilon^*+\frac{(1-b)\varepsilon^*}{(1+|\varepsilon^*|^R)^{1/R}}$, $\varepsilon^*=\frac{\varepsilon-\varepsilon_r}{\varepsilon_0-\varepsilon_r}$, $\sigma^*=\frac{\sigma-\sigma_r}{\sigma_0-\sigma_r}$, $R=R_0\left(1-\frac{c_{R1}\xi}{c_{R2}+\xi}\right)$, $\xi=\left|\frac{\varepsilon_m-\varepsilon_0}{\varepsilon_y}\right|$, with $R_0=20$, $c_{R1}=0.925$, $c_{R2}=0.15$.
  *Partial reloading:* every reversal, however small, starts a new curve; the curve that was left is not resumed. The stress after a small unloading and reloading is therefore too high, by 6 % of $f_y$ in a test that unloads by $0.05\,\varepsilon_y$ in the middle of a reloading branch. The four-curve memory suggested in 1983 is not included.
- **Concrete.** Kent–Scott–Park envelope (Kent and Park 1971; Scott, Park and Priestley 1982) without tension: $f_c(2\eta-\eta^2)$ up to $\varepsilon_{c0}$, a straight line to $(\varepsilon_{cu},f_{cu})$, then constant. Unloading and reloading follow one straight line to the plastic strain of Karsan and Jirsa (1969), $\varepsilon_p/\varepsilon_{c0}=0.145\eta^2+0.13\eta$ for $\eta<2$, continued by $0.707(\eta-2)+0.834$; the line is not steeper than $2f_c/\varepsilon_{c0}$. For $\varepsilon_m>\varepsilon_{cu}$ the formula is still used with $\varepsilon_m$. OpenSees `Concrete01` stops the growth of $\varepsilon_p$ at $\varepsilon_{cu}$ (found by comparison: with that change both programs agree to 4e-5 %).
- **Confined concrete.** Mander, Priestley and Park (1988): $f_{cc}=f_c\left(-1.254+2.254\sqrt{1+7.94f_l'/f_c}-2f_l'/f_c\right)$, $\varepsilon_{cc}=\varepsilon_{c0}[1+5(f_{cc}/f_c-1)]$. With different pressures in the two directions the smaller one is used (safe side). $\varepsilon_{cu}=0.004+1.4\rho_sf_{yh}\varepsilon_{su}/f_{cc}$ (Priestley, Seible and Calvi 1996). Mapping to the law above: $f_c\to f_{cc}$, $\varepsilon_{c0}\to\varepsilon_{cc}$, $f_{cu}\to$ stress of Mander's curve at $\varepsilon_{cu}$. The law then starts with $2f_{cc}/\varepsilon_{cc}$, not with $E_c$.

### Fiber sections (`src/fe/fiber.ts`)
$\varepsilon=\varepsilon_0+z\kappa_y-y\kappa_z$ and $N=\sum\sigma A$, $M_y=\sum z\sigma A$, $M_z=-\sum y\sigma A$. Rectangular parts have cells with 2 × 2 fibers at the Gauss points, so $A$, $I_y$ and $I_z$ are exact for any number of cells and the plastic moment is exact when the neutral axis lies on a cell boundary. Circular parts are rings at $\sqrt{(r_1^2+r_2^2)/2}$. Fillets of rolled W shapes are added at their centroid when the tabulated area is larger than that of the outline. In reinforced sections the concrete displaced by a bar is taken out. Shear and torsion are elastic and uncoupled.

Sections with only elastic and bilinear laws are not swept fiber by fiber while the strain change stays below the smallest distance to yield; the result is the same.

**Moment–curvature.** Constant $N$, prescribed curvature about the chosen axis, zero moment about the perpendicular axis. First yield: steel at $f_y/E$ or concrete at its peak strain. Idealized yield: bilinear curve through the first-yield point with the same area up to the ultimate point.

### Force-based element
Spacone, Filippou and Taucer (1996); Neuenhofer and Filippou (1997). On the simply supported basic system the section forces are $\mathbf s(\xi)=\mathbf b(\xi)\mathbf q+\mathbf s_p(\xi)$, exact for linearly varying member loads. Compatibility: $\mathbf v=\sum_i w_iL\,\mathbf b_i^T\mathbf e_i+$ elastic shear $+$ free thermal deformation, over Gauss–Lobatto points. For given $\mathbf v$, Newton's method on $(\mathbf q,\mathbf e)$ keeps compatibility at each iteration and drives $\mathbf s(\mathbf e)-\mathbf b\mathbf q-\mathbf s_p$ below $10^{-8}$ of the section capacity; the element stiffness is the inverse of the flexibility. If this fails, the deformation is approached in 4, 16 or 64 parts, and then the global step is cut. When all fibers of a section yield, pivots of its tangent are held at $10^{-5}$ of the elastic value; this changes the tangent only, not the equilibrium. Rigid offsets are included. End releases of rotations and of the axial force set the basic force to zero; released end shears are rejected with a message.

**Localization.** A softening section concentrates the deformation in one point, and the result depends on the length it stands for, $w_1L$ ($0.05L$ for five points, $L/6$ for three). Choose element length and points so that $w_1L$ is a realistic plastic hinge length. The app warns when a section softened at any step.

### Geometry
- *P-Δ*: fiber elements and one-way bars use $N/L$ times the chord offset (subdivide a member for P-δ: with one element the elastic buckling load of a cantilever is 22 % too high, with four 2 %, and a pin-ended column with one fiber element cannot buckle); elastic members use the consistent geometric stiffness with their current axial force, as in the second-order analysis.
- *Large displacements*: the co-rotational frame of `corot.ts` carries the fiber element (or the elastic one); trusses and cables use their current chord. The tangent is the exact material part plus the geometric part by central differences.

### Links (`src/fe/links.ts`)
- *Damper*: $\dot F=k\left[v-\mathrm{sgn}(F)(|F|/C)^{1/\alpha}\right]$. The velocity varies linearly in a step, which is exactly Newmark's average acceleration. Integrated by an L-stable two-stage diagonally implicit Runge–Kutta method with step doubling and error control; the derivative $\partial F/\partial v$ is carried along. Without a spring $F=C|v|^\alpha\mathrm{sgn}\,v$, linear below 1e-6 m/s.
- *Bouc–Wen* (Wen 1976), $\beta=\gamma=1/2$: $f=rkd+(1-r)f_yz$, $dz/dx=1-|z|^n$ on loading and 1 on unloading, $x=kd/f_y$. In both shear directions: $\mathbf z'=\mathbf u'-\mathbf z|\mathbf z|^{n-2}\langle\mathbf z\cdot\mathbf u'\rangle$. This is the isotropic form of Park, Wen and Ang (1986); their own form depends slightly on the direction of the axes.
- *Friction pendulum*: $\mathbf f=\frac NR\mathbf u+\mathbf f_\mu$, $|\mathbf f_\mu|\le\mu N$, with sticking stiffness and radial return; $N$ is the current compression. No tension: the bearing lifts off and then has no shear force.
- *Gap, hook, bilinear, linear with dashpot.*
- *P-Δ of links*: two rigid arms of $L/2$ and a spring between them. The axial force works on $d_x+\theta\,d_{shear}+\frac L4(\theta_a^2+\theta_b^2)$, which gives a symmetric geometric matrix and shares the moment $P\Delta$ equally between both ends. For a friction pendulum it really acts on the side of the concave plate; that is not modeled.
- In static analyses dampers and dashpots carry no force.

### Stability
Newton's method also finds equilibrium states above a buckling load. After the gravity stage and in the static analysis the tangent stiffness is therefore checked: a negative pivot gives the message that the state is not stable. Under displacement control the stiffness $\sigma\mathbf c\mathbf c^T$ of the held displacement is included, so an ordinary falling branch gives no message. Within the steps the last factorization is used, so the message can come one step late.

### Nonlinear static analysis
Gravity, pretension and settlements first (0 to 1), then load control or displacement control. Displacement control solves $\mathbf K\,d\mathbf x-\mathbf P\,d\lambda=\mathbf r$, $\mathbf c^Td\mathbf x=g$, with $\sigma\mathbf c\mathbf c^T$ added on both sides so that a plastic mechanism does not make the matrix singular. A step that fails is halved, down to 1/4096 of the increment; then the analysis stops and says where.

### Nonlinear time history
Newmark ($\gamma=1/2$, $\beta=1/4$) or Hilber–Hughes–Taylor ($-1/3\le\alpha\le0$, $\gamma=1/2-\alpha$, $\beta=(1-\alpha)^2/4$) with Newton iterations. Old factors are kept while they still reduce the unbalance tenfold per iteration. Two rows of a record with the same time are a jump: $\mathbf M\Delta\mathbf a=\Delta\mathbf P$.

**Rayleigh damping** is $\mathbf C=a_0\mathbf M+a_1\mathbf K_d$ with $\mathbf K_d$ the material tangent at the last converged step, without links and without geometric stiffness. Damping proportional to the *initial* stiffness is available, not recommended: when a member yields, its elastic rate of deformation turns into plastic rate, and $a_1\mathbf K_0\dot{\mathbf u}$ keeps growing with it. The damping forces are then no longer in balance with a force the member can carry (Charney 2008). Links are left out because their stiffness would add damping at the isolation level that the devices do not have. The mass-proportional part $a_0\mathbf M$ still acts there: with the automatic periods the isolated mode itself is one of the two, and gets nearly the full ratio $\zeta$ (half of it when both periods are equal) on top of the damping of the bearings. For isolated structures use a small ratio, or a Period A well above the isolated period.

**Energy balance** from the start of the record, by the trapezoidal rule: input (work of $-\mathbf M\mathbf r\ddot u_g$ and of all loads, on displacements relative to the ground) = kinetic + Rayleigh damping + members + links + strain. Member and link work come from the section and link states, the input from the nodal displacements, so the error checks the state determination. It does not measure the error of the time step. With HHT it contains the numerical dissipation.

## User guide
1. Give frame elements a fiber section: **Steel Fibers** (from the member's own section and material), **RC Fibers** (rectangle or circle, cover, bars, hoops) or **Custom Fibers**. Look at it with **Moment–Curvature**.
2. Add **Damper**, **Isolator**, **Gap or Hook** or **General Link** along short lines or diagonals. An isolator goes from its bottom to its top.
3. **Nonlinear Static**: gravity case, pattern, control point, and targets such as 20, −20, 40, −40.
4. **Nonlinear Time History**: gravity case, ground motions in g for X, Y, Z, damping ratio. For isolated buildings give both damping periods.
5. **Nonlinear Plot** draws loops of links, moment–curvature of the most strained sections, and energies. Result View, tables and the animation work as for the linear history.

One element per member is enough for the spread of yielding between its ends; use two or more under strong member loads or for P-δ. Law 0 (bilinear) is several times faster than the curved law. Run again with half the time step before trusting a result.

## Changelog
- Fiber sections and force-based fiber elements; moment–curvature analysis.
- Dampers, rubber and friction pendulum isolators, gaps, hooks and a general link.
- Nonlinear Static with cyclic displacement control; Nonlinear Time History with up to three ground motions at once, energy balance and hysteresis loops.
- Synthetic Ground Motion (artificial motion, velocity pulse) and Nonlinear Plot.
- Example: steel frame with and without viscous dampers. Benchmarks B57 to B72.
- Result Table 4 also lists link forces. The report names nonlinear results and draws the load–displacement curve.

## Decisions
- Force-based element, not displacement-based: one element per member is accurate, and member loads are exact.
- Lumped mass by default in the nonlinear history (consistent is an option).
- Isotropic biaxial Bouc–Wen instead of the 1986 form, so that results do not depend on the direction of the model axes.
- Symmetric tangent throughout: the coupling of friction with the axial force and of $N$ with P-Δ is left out of the tangent. That costs iterations, not accuracy.
- Elastic members inside the nonlinear analyses use the matrices of the linear analyses, so both agree when nothing yields.
- Own option object `nl` in the analysis options and own field `nl` in the result; result kinds `nonlinear` and `history` are reused.

## Limits
- Not modeled: bond slip, bar buckling and fracture, low-cycle fatigue, shear failure, shear–flexure interaction, warping, local buckling, residual stresses, concrete tension, creep, isotropic hardening of steel, strength degradation of links, temperature or velocity effects in bearings, velocity-dependent friction, vertical motion of a pendulum bearing.
- Shells, solids and two-node springs stay linear. Shell membrane forces cause no P-Δ effect.
- Trusses do not yield; use a bilinear link for a buckling-restrained brace.
- Channel and angle fibers include the coupling of both axes, but not the offset of the shear center.
- Plastic hinges (Plastic Hinges component) are ignored here, with a message.
- No arc-length method in the nonlinear static analysis: snap-back of the control displacement cannot be followed.
- No error control of the time step; time steps are cut only when Newton's method fails.
- With the co-rotational option one element per member is not enough at large rotations with biaxial bending: in a test at a drift of 0.1 the lateral load was 45 % too high with one elastic element, 23 % with two and 5 % with four, against eight.
- Large displacements: member loads keep their direction, rigid diaphragms and the rotational inertia follow small rotations, links keep their initial axes.
- Horizontal ground motion is the same at all supports.
- Section histories are kept for the 12 most strained sections (from the end sections only in larger models) and link loops for 60 links, at most 4,000 points each.
- The consistent-mass ground load is $-\mathbf M_{ff}\mathbf r\ddot u_g$ as in the linear history: the coupling $\mathbf M_{fs}$ to the supports is neglected in both. It vanishes with lumped mass and with mesh refinement.
- The older linear Time History does not treat two rows with the same time as a jump; the nonlinear one does.
- **Not compared with laboratory tests.** The PEER/UW column database could not be reached from the build machine, and no data were digitized.

## Verification
Worst relative error over all relative checks of each benchmark:

| Benchmark | What it proves | Source of the reference | Worst error |
|---|---|---|---|
| B57 | Bilinear and Menegotto–Pinto stress along a cyclic path | equations of 1973/1983 by hand | 1e-11 % |
| B58 | Concrete envelope, unloading, plastic strain | Kent–Park, Karsan–Jirsa by hand | 1e-13 % |
| B59 | $M$–$\kappa$ and plastic moment of a rectangle and an I shape, both axes | derived integral | 0.025 % |
| B60 | Spread of plasticity in a cantilever, collapse at $1.5P_y$ | derived closed form | 0.007 % |
| B61 | Collapse loads: propped cantilever, sway and combined mechanism | plastic limit analysis | 0.03 % |
| B62 | RC section, elastic and yielding steel | derived strain compatibility | 0.002 % |
| B63 | Elastic–plastic oscillator under a half-sine pulse | exact piecewise solution | 0.008 % |
| B64 | Viscous damper, free vibration; order of convergence 2.00 | closed form | 0.004 % |
| B65 | Energy per cycle for α = 0.3, 0.5, 1, 2; Maxwell model | gamma-function formula | 0.004 % (energy), 0.13 % (force) |
| B66 | Bouc–Wen loops, n = 1 and 2 | derived closed forms | 1e-13 % |
| B67 | Friction pendulum: loop, energy $4\mu WD$, free vibration | closed forms | 1e-13 % (loop), 0.026 % (dynamic) |
| B68 | Effective stiffness and energy of a bilinear isolator | closed forms | 1e-13 % |
| B69 | Pounding against a stop | exact piecewise solution | 0.003 % |
| B70 | Biaxial isolator on an L-shaped path | derived closed form | 7e-4 % |
| B71 | P-Δ with axial force–moment interaction after yield | equilibrium, $M_{pc}=M_p[1-(P/P_y)^2]$ | 2e-4 % |
| B72 | Three ground motions at once | closed form | 0.009 % |

Independent review (`tests/nonlinear-review.test.ts`): P-Δ of links against the exact statics of a bearing with a turning top (2e-4 at 0.007 rad) and against the buckling load of a rigid column on a bearing. OpenSees `twoNodeLink -pDelta` and `elastomericBearingPlasticity` give the same moment $P\Delta/2$ at both ends but leave out the lateral component $N\theta$ of the axial force, and differ by 0.6 to 8 % there. RC and channel sections in biaxial bending with turned axes agree with OpenSees to 1e-8.

Unit tests (`tests/nonlinear-*.test.ts`) add: equality with the linear static, second-order and time history analyses when nothing yields (1e-8 or better, with releases, offsets, settlement, temperature, diaphragms, mass source and Rayleigh damping); equality with the existing co-rotational analysis; the elastica; snap-through; a pendulum released from 60°; rotation of the model in plan with fibers, isolators, dampers and floors (2e-5); tangents against finite differences; dampers for α from 0.2 to 2 against a fine integration; uplift of a rocking block; tension-only bracing; softening; error messages; SI and US units; saved files.

**OpenSees 3.8** (`scripts/crosscheck/nonlinear_export.mts`, `nonlinear_opensees.py`; largest difference over the whole curve in % of the peak, and RMS):

| Case | Peak difference | Largest | RMS |
|---|---|---|---|
| RC column, cyclic, small displacements | 0.0002 % | 0.64 % | 0.12 % |
| RC column, cyclic, P-Δ | 0.0000 % | 0.72 % | 0.14 % |
| the same two with OpenSees' rule for $\varepsilon_p$ beyond $\varepsilon_{cu}$ | 0.0000 % | 4e-5 % | 1e-5 % |
| Steel portal, cyclic, P-Δ | 0.0000 % | 2e-5 % | < 1e-5 % |
| Two-storey fiber frame, time history, 3 % Rayleigh | 0.0000 % | 3e-5 % | 1e-5 % |
| The same with P-Δ, undamped | 0.0000 % | 3e-5 % | 1e-5 % |
| Two-storey frame with nonlinear dampers: displacement / force | 0.0000 % | < 1e-5 / 3e-5 % | 1e-5 % |
| Bearing, motion along a line at 45° | 0.002 % | 0.22 % | 0.08 % |
| Bearing, two different motions: displacement X / Y | 0.30 / 0.09 % | 0.58 / 0.69 % | 0.25 / 0.30 % |
| Bearing, two different motions, against SciPy with the equation above | 0.002 / 0.02 % | 0.017 / 0.025 % | 0.010 % |
| Example frame with dampers, P-Δ, 2 % Rayleigh | 0.02 % | 0.30 % | 0.12 % |

For two different motions OpenSees uses the axis-dependent form of the biaxial law. In the last row OpenSees includes the geometric stiffness in the Rayleigh term; without damping the bare frame agrees to 1e-5 %.

**Speed** (one shared core of the build machine): 5-storey space frame, 54 nodes, 105 fiber elements with 50,400 fibers, 5 rigid floors, two ground motions, 2,000 steps: 8 s with the bilinear law, 43 s with the curved law.

References: Charney, F. A. (2008), Unintended consequences of modeling damping in structures, J. Struct. Eng. 134(4). Hilber, Hughes and Taylor (1977), Earthquake Eng. Struct. Dyn. 5. Alexander, R. (1977), SIAM J. Numer. Anal. 14.
