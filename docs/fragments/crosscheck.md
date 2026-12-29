# Comparison with OpenSees, and the OpenSees export

## Theory

**What is compared.** A seeded generator (`scripts/crosscheck/random-models.ts`) draws structures at random. Nodal solves each one, writes it as an OpenSeesPy script (`src/io/opensees.ts`), and OpenSees solves that script. Displacements, reactions, member end forces, spring forces, frequencies and mode shapes are compared number by number. The error of a quantity is the largest difference divided by the largest value of the same kind in the structure.

**How the model is written so that nothing is approximated.** Let $\mathbf{e}$ be a local axis and $\mathbf{u}$, $\boldsymbol\theta$ the displacement and rotation of a node.

- *End releases.* The member ends in a node of its own at the same place. In each direction that is not released, $\mathbf{e}\cdot(\mathbf{u}_{end}-\mathbf{u}_{joint}) = 0$ (and the same for rotations).
- *Rigid offsets.* $\mathbf{u}_{end} = \mathbf{u}_{joint} + \boldsymbol\theta_{joint}\times\mathbf{o}$, by `rigidLink`.
- *Rotated supports.* $\mathbf{e}\cdot\mathbf{u} = \bar u$ for each fixed direction of the support.
- *Line loads that vary linearly.* The nodal forces are integrals of a linear load times cubic shape functions, a polynomial of degree 4. The three-point Gauss rule is exact up to degree 5, so three point loads $w_k L\,q(x_k)$ at the Gauss points give the same displacements and end forces. The Timoshenko element of OpenSees takes no point loads; the member is divided at these points instead.
- *Temperature.* Restraint forces $EA\alpha\Delta T$ and $EI\alpha g$ on the member ends, taken off the end forces again; an initial strain $-\alpha\Delta T$ in bars.
- *Mass.* The consistent matrix is carried by a second element with $10^{-12}$ of the stiffness and the polar inertia $\rho(I_y+I_z)$.
- *Skewed equations* need Lagrange multipliers. In an eigenvalue analysis OpenSees then returns two extra eigenvalues of 1 per equation; the masses are scaled by $10^{-6}$, which moves the eigenvalues of the structure far above 1.

**Buckling with members in tension.** $\mathbf{K}\boldsymbol\phi = -\lambda\mathbf{K}_g\boldsymbol\phi$ has negative eigenvalues when some members are in tension. They slow subspace iteration down and can hide a positive one. The result is now checked by Sylvester's law of inertia: the number of negative pivots of $\mathbf{K}+s\mathbf{K}_g$ is the number of factors in $0<\lambda<s$. If the check fails, the shifted problem

$$\mathbf{(K}+s\mathbf{K}_g)\boldsymbol\phi = m\,\mathbf{K}\boldsymbol\phi,\qquad m = 1-s/\lambda,\qquad 0<s<\lambda_1$$

is solved. All its eigenvalues are positive, the buckling factors have $m<1$ and come first, and the negative ones have $m>1$. (Spectral transformations of this kind: Grimes, Lewis and Simon, SIAM J. Matrix Anal. Appl. 15, 1994.)

**Ground motion with a consistent mass matrix.** The effective force is $-(\mathbf{M}_{ff}\mathbf{r}+\mathbf{M}_{fs}\mathbf{r}_s)\,a_g$ (Chopra, *Dynamics of Structures*, section 9.7). The second term, the mass between free and supported nodes, is zero for lumped masses. It was missing. The participation factors use the same vector $\mathbf{p}$, and the mass that can follow the ground motion is $\mathbf{p}^T\mathbf{M}_{ff}^{-1}\mathbf{p}$, the sum of the effective masses of all modes.

## User guide

**File > Export structural model > OpenSees script (.py)** (on phones: More > Export to OpenSees) writes the model of the selected Assemble Model component, or of the only one, as a Python script. Run it with `pip install openseespy` and `python nodal-opensees.py`. It solves every load case and combination and six modes, and writes displacements, reactions, member end forces and frequencies to `nodal-opensees.json`, in Nodal's axes and signs. Units are N, m, kg, s. Node and member numbers start at 1 there and at 0 in Nodal's tables. If something cannot be written (solid elements), the export stops and says so.

## Changelog

- Export of the structural model as an OpenSeesPy script, on the desktop and on phones.
- Comparison with OpenSees on 2500 random models and 1000 further second-order, buckling, response spectrum and time history analyses; 53 stored cases run with the unit tests.
- **Fixed: support movements in load combinations** were multiplied by the sum of the load factors (1.2D + 1.6L gave 2.8 times the settlement). They now act once in every load set. *Results change* for linear static combinations of models with a Support Displacement.
- **Fixed: second-order analysis with support movements** left the geometric stiffness of the supported columns out of the load vector.
- **Fixed: second-order reactions of shells** left out the forces of the geometric stiffness (9 % error in the horizontal reaction of a shell column at half its critical load). Displacements were right.
- **Fixed: buckling factors above the first** could be inaccurate or missing when other members are in tension, without a warning.
- **Fixed: slack cables and tension- or compression-only members** still pushed on their nodes under a temperature change, and still pulled when their support moved.
- **Fixed: time history and response spectrum with the consistent mass matrix** (the default) left out the mass between free and supported nodes. *Results change*, mostly for members with few elements: with one element, the effective force at the top of a cantilever was 26 % too small.
- **Fixed: the mass source** counted the restraint forces of temperature loads as weight.
- **Fixed: a false warning** "equilibrium check is off by 100 %" for the settlement of a statically determinate structure.
- A load set without forces now says that there is nothing to buckle instead of giving factors of the order of 1e14.

## Decisions

- Support movements belong to the supports, not to a load case: they act in full, once, in every case and combination. Combinations of such models are solved on their own instead of being added up. Second-order analyses already did this.
- The script contains plain OpenSees commands, one per node and element, so that a user can read and change it.
- Any support on a node that others follow, and any chain of constraints, uses the Lagrange handler: with the Transformation handler OpenSees 3.8 gave a wrong time history for a floor whose master node is supported.
- `wipe()` of OpenSees 3.8 does not remove equation constraints. Scripts that need them run every load set in a process of its own.
- OpenSees is not a dependency and is not shipped. The tests use stored answers.

## Limits

- *Shells* use the same plate bending elements in both programs (they agree to 1e-11 on the same mesh), but different membrane elements. They are compared on three meshes and extrapolated, not in the random models.
- *Mass of released directions.* If a release frees a translation or the twist of a member end, Nodal condenses the mass of that end statically; OpenSees keeps it as a degree of freedom. With one element per member the first frequency of a test frame differed by 14 % (consistent) and 20 % (lumped); with 16 elements by 1e-6 and 2e-6. OpenSees is the more exact one. Such models are left out of the comparison of frequencies, and so are released members with consistent mass (they are compared with lumped mass).
- *Response spectra* are compared with lumped masses only: the participation factors of OpenSees leave out the mass between free and supported nodes. The consistent case is checked against the closed form of the uniform cantilever.
- *Second-order and buckling* are compared for frames without shear deformation, releases, bars, temperature, and line loads along the member. OpenSees keeps a rigid floor flat with linear equations, so the forces on its nodes get no lever arm when the floor turns; Nodal includes that effect (checked against the closed form in B54), and it is switched off for this comparison only.
- *Tension- and compression-only members* are found slack by iteration in both programs. Pretension is compared for cables only.
- In rigid floors that are held by supports, only the sum of the in-plane reactions is compared; how they share it is not unique.
- Frequencies are not compared for more than six modes, and the largest random model has 65 members. This is a test of formulation, not of size.
- The exporter does not write solid elements, plastic hinges, fiber sections, the nonlinear laws of links, or the nonlinear and dynamic analyses. Hinges, fibers and link laws are named in the remarks of the script.
- The exporter uses Nodal's list of directions without stiffness and Nodal's member axes. An error in the axes would be the same on both sides; the axes have their own tests.

## Verification

Results are in `scripts/crosscheck/results/`. OpenSeesPy 3.8.0.

| Comparison | Models | Result |
|---|---|---|
| Static and modal, random models (`run.ts`) | 2500 | 2239 agree within 1e-6 (7794 load sets, 9620 modes); 257 are unstable and both programs say so; 4 have a load where nothing is stiff, which the export refuses; 0 differ. Worst: displacements 5.1e-7, reactions 6.1e-8, end forces 5.7e-8, spring forces 7e-11, frequencies 4.0e-8, 1 − MAC 5e-11 |
| Second-order (`analyses.ts`) | 250 | all agree; worst 3.1e-9 |
| Buckling, first 3 factors of every load set | 250 | all agree; worst 5.5e-6 |
| Time history, 200 steps | 250 | all agree; worst 5.2e-10 |
| Response spectrum, SRSS and CQC | 250 | all agree; periods 3.7e-9, displacements 8.8e-6, forces 1.0e-5 |
| Shells, three meshes (`shells.ts`) | 5 | same mesh: plates 1e-11; extrapolated: wall 0.015 %, cylindrical roof 0.26 %, slab with beams and columns 6e-7 |

Tolerances: 1e-6; 1e-5 for buckling, where the geometric stiffness is the small difference of two printed matrices; 5e-5 for modal forces in response spectra, because eigenvectors are known to about the square root of the tolerance of the eigenvalues (1e-10).

`tests/crosscheck-opensees.test.ts` repeats 32 static and modal models, 6 mechanisms and 15 other analyses with stored OpenSees numbers. `tests/crosscheck-fixes.test.ts` checks every correction above against a closed form: the propped cantilever with settlement; the guided column pushed sideways under axial force, $V = dP/[L(\tan u/u-1)]$; Euler loads of eight columns beside tensioned ones; effective modal masses $8/\pi^2$ (axial) and 0.6131 (bending) of the uniform cantilever; global equilibrium of a deflected shell column.

To repeat: `npx tsx scripts/crosscheck/run.ts 1 2500 <python with openseespy>`, then `analyses.ts 250`, `shells.ts` and, if the generator or exporter changed, `fixture.ts`.
