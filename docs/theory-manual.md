# Nodal theory manual

This manual states what the solver computes, with the formulas, the sign conventions and the known limitations. The source files named in each section carry the same information as comments next to the code. Where an approximation is made, it is stated here.

Internal units are SI throughout: N, m, kg, s, K (stresses in Pa, moments in N·m). Unit conversion happens only at component inputs and outputs (`src/fe/units.ts`).

Contents: [1 Coordinates and degrees of freedom](#1-coordinates-and-degrees-of-freedom) · [2 Line elements](#2-line-elements) · [3 Shell elements](#3-shell-elements) · [4 Loads](#4-loads) · [5 Assembly, supports and solution](#5-assembly-supports-and-solution) · [6 Second-order and buckling](#6-second-order-analysis-and-buckling) · [7 Modal analysis](#7-modal-analysis) · [8 Nonlinear analysis](#8-geometrically-nonlinear-analysis) · [9 Results](#9-results-and-sign-conventions) · [10 Form-finding](#10-form-finding) · [11 Optimization](#11-optimization) · [12 Geometry kernel](#12-geometry-kernel) · [13 Known limitations](#13-known-limitations) · [References](#references)

## 1 Coordinates and degrees of freedom

Global axes are right-handed with $Z$ up. Every node has six degrees of freedom $[u_x, u_y, u_z, \theta_x, \theta_y, \theta_z]$; rotations are right-handed rotation vectors and are assumed small in all analyses except the co-rotational bar of Section 8.

**Local axes of a line element** (`memberAxes` in `src/fe/model.ts`):

- local $x$ runs from the start node to the end node;
- local $z$ is the reference direction (global $Z$ by default, or the user's "Up" vector) made perpendicular to $x$;
- local $y = z \times x$;
- if the member is parallel to the reference direction (a vertical column), $y$ is global $Y$ and $z = x \times y$;
- finally $y$ and $z$ are rotated about $x$ by the orientation angle.

With this convention a horizontal beam has its local $z$ pointing up, and $I_y$ (bending about local $y$, deflection along $z$) is the strong-axis second moment of area for gravity loading.

**Local axes of a shell element** (`shellGeometry` in `src/fe/shell.ts`): $e_3$ is the normal of the mean plane (cross product of the diagonals for a quadrilateral); $e_1$ is global $X$ projected onto the element plane (global $Y$ when $X$ is within about 18° of the normal); $e_2 = e_3 \times e_1$. Local stress components therefore have a consistent direction over a surface.

## 2 Line elements

Source: `src/fe/beam.ts`. Local degrees of freedom are ordered $[u, v, w, \theta_x, \theta_y, \theta_z]$ at the start node and then at the end node. Note that $\theta_y = -\,\mathrm{d}w/\mathrm{d}x$ and $\theta_z = +\,\mathrm{d}v/\mathrm{d}x$.

### 2.1 Stiffness

The frame element uses the exact stiffness matrix of a prismatic Timoshenko beam with St. Venant torsion (Przemieniecki 1968, section 5.6). With the shear parameters

$$\Phi_y = \frac{12 E I_z}{G A_{sy} L^2}, \qquad \Phi_z = \frac{12 E I_y}{G A_{sz} L^2},$$

the bending block in the $x$–$y$ plane, for $[v_1, \theta_{z1}, v_2, \theta_{z2}]$, is

$$\mathbf{k}_{xy} = \frac{E I_z}{(1+\Phi_y) L^3}
\begin{bmatrix}
12 & 6L & -12 & 6L \\
 & (4+\Phi_y)L^2 & -6L & (2-\Phi_y)L^2 \\
 & & 12 & -6L \\
\text{sym.} & & & (4+\Phi_y)L^2
\end{bmatrix}.$$

The $x$–$z$ block for $[w_1, \theta_{y1}, w_2, \theta_{y2}]$ has the same entries with $I_y$, $\Phi_z$, and opposite signs on the terms that couple translation and rotation. Axial and torsional stiffness are $EA/L$ and $GJ/L$. Setting $\Phi = 0$ gives the Euler–Bernoulli element; the user chooses per member ("Shear" input of the Beam component).

Truss, cable, tension-only and compression-only members keep only the axial term.

Because the stiffness is exact for a prismatic member with nodal loads, nodal displacements are exact to round-off regardless of the number of elements (benchmarks B01 to B09).

### 2.2 Coordinate transformation, offsets and releases

With $\mathbf{R}$ the $3\times3$ matrix whose rows are the local axes, local end displacements are obtained from global nodal displacements by $\mathbf{d}_\ell = \mathbf{T}_g \mathbf{d}$, where $\mathbf{T}_g$ contains $\mathbf{R}$ on its four diagonal blocks.

**Rigid offsets.** If a member end is displaced from its node by a rigid arm $\mathbf{o}$ (global components), the end displacement is $\mathbf{u}_{end} = \mathbf{u} + \boldsymbol\theta \times \mathbf{o}$ and $\boldsymbol\theta_{end} = \boldsymbol\theta$. This adds the block $\mathbf{R}\,\mathbf{S}(\mathbf{o})$ to $\mathbf{T}_g$, with

$$\mathbf{S}(\mathbf{o}) = \begin{bmatrix} 0 & o_z & -o_y \\ -o_z & 0 & o_x \\ o_y & -o_x & 0 \end{bmatrix}.$$

The element length and axes are those of the offset member.

**End releases.** Released local degrees of freedom $c$ carry no force. They are eliminated by static condensation, written as a transformation so that every element matrix is reduced consistently:

$$\mathbf{d}_c = -\mathbf{k}_{cc}^{-1}\mathbf{k}_{cr}\,\mathbf{d}_r + \mathbf{k}_{cc}^{-1}\mathbf{f}_c, \qquad \mathbf{T}_c = \begin{bmatrix}\mathbf{I} \\ -\mathbf{k}_{cc}^{-1}\mathbf{k}_{cr}\end{bmatrix},$$

$$\mathbf{k}^\* = \mathbf{T}_c^{\mathsf T}\mathbf{k}\,\mathbf{T}_c, \quad \mathbf{f}^\* = \mathbf{T}_c^{\mathsf T}\mathbf{f}, \quad \mathbf{k}_g^\* = \mathbf{T}_c^{\mathsf T}\mathbf{k}_g\mathbf{T}_c, \quad \mathbf{m}^\* = \mathbf{T}_c^{\mathsf T}\mathbf{m}\,\mathbf{T}_c .$$

The reduction is exact for stiffness and loads. For the geometric stiffness and the mass it is a Guyan reduction, which is an approximation. If $\mathbf{k}_{cc}$ is singular (for example the same release at both ends) the member is reported as unstable.

The element matrix in global degrees of freedom is $\mathbf{K}_e = \mathbf{B}^{\mathsf T}\mathbf{k}\,\mathbf{B}$ with $\mathbf{B} = \mathbf{T}_c\mathbf{T}_g$.

### 2.3 Geometric stiffness

For an axial force $N$ (tension positive) the consistent geometric stiffness on cubic Hermite shape functions is used (McGuire, Gallagher & Ziemian 2000, chapter 9). In the $x$–$y$ plane:

$$\mathbf{k}_{g,xy} = \frac{N}{30L}
\begin{bmatrix}
36 & 3L & -36 & 3L \\
 & 4L^2 & -3L & -L^2 \\
 & & 36 & -3L \\
\text{sym.} & & & 4L^2
\end{bmatrix},$$

with the corresponding sign changes in the $x$–$z$ plane, and the twist term $N (I_y + I_z)/(A L)\,[1, -1; -1, 1]$. Truss members use the string stiffness $N/L$ in both transverse directions.

*Approximation.* Shear deformation is not included in $\mathbf{k}_g$, so with Timoshenko members it is slightly inconsistent with $\mathbf{k}$; the effect vanishes with mesh refinement. Coupling terms from bending moments and torque (lateral–torsional buckling) are not included: Nodal finds flexural and uniform-torsion buckling of members and frames, not lateral–torsional buckling.

### 2.4 Mass

Consistent mass uses the Hermite cubics for bending ($\rho A L/420$ times the usual $[156, 22L, 54, -13L; \dots]$ matrix), linear functions for axial and torsional motion ($\rho A L/6\,[2,1;1,2]$ and $\rho (I_y+I_z) L/6\,[2,1;1,2]$). Rotary inertia of the cross-section in bending is neglected. Lumped mass places $\rho A L/2$ on the translations of each node and $\rho (I_y+I_z)L/2$ on the twist.

**Point masses** (component Point Mass) add a mass $m$ to the three translations of a node and, optionally, rotational inertias $I_X, I_Y, I_Z$ about global axes to its rotations (turned into the axes of a rotated support where there is one). They add mass only, not weight: a load for their weight is added separately.

### 2.5 Cross-section properties

Source: `src/fe/model.ts`. $A$, $I_y$, $I_z$ are exact for the idealized shapes (sharp corners, no fillets). Torsion constants: solid rectangle by the series approximation $J = a c^3\left[\tfrac13 - 0.21\tfrac{c}{a}\left(1 - \tfrac{c^4}{12a^4}\right)\right]$ ($a \ge c$); closed hollow sections by Bredt's formula $J = 4A_m^2 t/p_m$; open sections by $\sum b t^3/3$. Shear areas are the usual estimates ($5A/6$ for solid rectangles, $0.9A$ for solid circles, $A/2$ for tubes, web area for I and channel sections). Channel and angle sections ignore the shear-center offset, and the angle ignores the rotation of its principal axes; both are stated in the component help.

### 2.6 Two-node springs

Source: `src/fe/system.ts`. A spring joins two nodes with a stiffness $k_d$ for each of the six relative motions $d$, in global axes or in the axes of the line between its ends (x from start to end, y and z by the same rule as for beams). With $\mathbf{\Lambda}$ the rotation to the spring axes, the element stiffness is

$$\mathbf{K} = \begin{bmatrix}\mathbf{\Lambda}^{\mathsf T}\mathbf{k}\mathbf{\Lambda} & -\mathbf{\Lambda}^{\mathsf T}\mathbf{k}\mathbf{\Lambda}\\ -\mathbf{\Lambda}^{\mathsf T}\mathbf{k}\mathbf{\Lambda} & \mathbf{\Lambda}^{\mathsf T}\mathbf{k}\mathbf{\Lambda}\end{bmatrix}, \qquad \mathbf{k} = \operatorname{diag}(k_1,\dots,k_6).$$

The reported spring force is $\mathbf{k}\,\mathbf{\Lambda}(\mathbf{u}_b - \mathbf{u}_a)$, tension positive. The rotational terms couple the rotations of the two nodes only; a spring does not transfer moment from a force acting across its length (it has no length in this sense). The two ends must be different nodes, so a connection spring is modeled with a short gap. Springs have no mass and no geometric stiffness, and stay linear (in fixed axes) in nonlinear analysis.

## 3 Shell elements

Source: `src/fe/shell.ts`. Shells are flat elements: a membrane part and a plate-bending part are formed in the element plane and superposed, then rotated into global axes. Six degrees of freedom per node are kept, with the rotation about the normal (the drilling rotation) given stiffness as described below.

### 3.1 Membrane

**Quadrilateral.** Bilinear displacements enriched by four incompatible modes,

$$u = \sum_i N_i u_i + (1-\xi^2)\,a_1 + (1-\eta^2)\,a_2, \qquad v = \sum_i N_i v_i + (1-\xi^2)\,a_3 + (1-\eta^2)\,a_4,$$

(Wilson et al. 1973). The gradients of the incompatible modes are evaluated with the Jacobian at the element center and scaled by $\det\mathbf{J}_0/\det\mathbf{J}$, the modification of Taylor, Beresford & Wilson (1976) that makes the element pass the patch test for any shape (often called QM6). The internal parameters $a_i$ are condensed element by element. Benchmark B28 confirms the patch test to round-off.

**Triangle.** Constant-strain triangle (CST). It passes the patch test but is stiff in in-plane bending, so triangles converge more slowly than quadrilaterals (compare the two rows of benchmark B22).

**Drilling rotation.** The rotation about the normal is tied to the in-plane rotation of the displacement field by the penalty functional of Hughes & Brezzi (1989),

$$\Pi_\theta = \tfrac12\,\alpha\,G\,t \int_A \left[\theta_z - \tfrac12\left(\frac{\partial v}{\partial x} - \frac{\partial u}{\partial y}\right)\right]^2 \mathrm{d}A, \qquad \alpha = 10^{-2},$$

integrated with the full rule. The small factor removes the singularity of the drilling freedom and lets a beam transfer torque into a shell without noticeably stiffening the membrane. Results are insensitive to $\alpha$ over several orders of magnitude; the value is a constant in the source (`ALPHA_DRILL`).

### 3.2 Plate bending

The rotations of the normal are $\beta_x = \theta_y$ and $\beta_y = -\theta_x$, so that $u = z\beta_x$ and $v = z\beta_y$. Curvatures and moments:

$$\boldsymbol\kappa = \begin{bmatrix}\beta_{x,x} \\ \beta_{y,y} \\ \beta_{x,y}+\beta_{y,x}\end{bmatrix}, \qquad \mathbf{M} = \frac{E t^3}{12(1-\nu^2)}\begin{bmatrix}1 & \nu & 0\\ \nu & 1 & 0 \\ 0 & 0 & \tfrac{1-\nu}{2}\end{bmatrix}\boldsymbol\kappa .$$

**Quadrilateral: MITC4** (Dvorkin & Bathe 1984; Bathe & Dvorkin 1985). Reissner–Mindlin kinematics with bilinear $w$, $\beta_x$, $\beta_y$. To avoid shear locking the covariant transverse shear strains are not computed from the displacement interpolation but interpolated from their values at the four edge mid-points:

$$\gamma_{\xi z} = \tfrac12(1-\eta)\,\gamma_{\xi z}^{A} + \tfrac12(1+\eta)\,\gamma_{\xi z}^{C}, \qquad \gamma_{\eta z} = \tfrac12(1-\xi)\,\gamma_{\eta z}^{D} + \tfrac12(1+\xi)\,\gamma_{\eta z}^{B},$$

where, for an edge from node $a$ to node $b$, $\gamma^{ab} = \tfrac12(w_b - w_a) + \tfrac14(x_b-x_a)(\beta_{x,a}+\beta_{x,b}) + \tfrac14(y_b-y_a)(\beta_{y,a}+\beta_{y,b})$. They are transformed to Cartesian components with the inverse Jacobian. Shear stiffness is $\kappa G t$ with $\kappa = 5/6$. Integration is $2\times2$ Gauss.

**Triangle: DKT** (Batoz, Bathe & Ho 1980). A thin-plate (Kirchhoff) element. The rotations vary quadratically; their mid-side values follow from two constraints on each side of length $l$ with tangent $s$ and normal $n$:

$$\beta_s^{mid} = -\frac{3}{2l}(w_b - w_a) - \frac14\left(\beta_{s,a}+\beta_{s,b}\right), \qquad \beta_n^{mid} = \frac12\left(\beta_{n,a}+\beta_{n,b}\right).$$

The first says that $w$ is cubic along the side and the shear strain vanishes at its mid-point; the second that the normal slope varies linearly. The code builds the element directly from these constraints rather than from the tabulated closed form. Integration uses the three mid-side points. DKT has no transverse shear deformation, so shear forces are reported as zero for triangles.

### 3.3 Warped quadrilaterals

The four nodes of a quadrilateral on a doubly curved surface are not coplanar. The element is formed on its mean plane, and each projected corner is connected to the true node by a rigid link of length $z_i$ along the normal (MacNeal 1978):

$$u' = u - z_i\,\theta_y, \qquad v' = v + z_i\,\theta_x .$$

This keeps rigid-body motions strain-free and is what allows the flat element to pass the pinched hemisphere (B24).

### 3.4 Shell mass and geometric stiffness

Lumped mass puts the tributary mass $\rho t A_i$ on the translations and a small rotary inertia $\rho t^3 A_i/12$ on the rotations. The consistent option uses the (bi)linear shape functions for the translations. The geometric stiffness is that of a membrane with resultants $N_x, N_y, N_{xy}$ acting on the gradients of the three translations,

$$\mathbf{K}_g = \int_A \mathbf{G}^{\mathsf T}\begin{bmatrix}N_x & N_{xy}\\ N_{xy} & N_y\end{bmatrix}\mathbf{G}\;\mathrm{d}A ,$$

using the membrane forces at the element center.

### 3.5 What to expect

Measured against the standard benchmarks (see the verification report for the tables and convergence plots): Scordelis–Lo roof 0.2 % from the reference with 16 × 16 quadrilaterals; pinched cylinder 1.1 % with 32 × 32; pinched hemisphere 0.07 % with 16 × 16; thin square plates within 0.1 % with 16 × 16. Triangles need roughly twice the mesh density for membrane-dominated problems.

## 4 Loads

Source: `buildLoads` in `src/fe/system.ts`.

- **Nodal forces and moments**, in global axes.
- **Member loads** varying linearly from $\mathbf{w}_1$ to $\mathbf{w}_2$: global, local, or global per unit *projected* length (the intensity is multiplied by $\sin\varphi$, $\varphi$ being the angle between the member and the load direction). Equivalent nodal loads are $\int \mathbf{N}^{\mathsf T}\mathbf{w}\,\mathrm{d}x$ with the element's own (Timoshenko) shape functions, integrated by four-point Gauss quadrature, which is exact. On truss members transverse loads are simply shared between the two nodes.
- **Self-weight**: $\rho A g$ per unit length on line elements and $\rho t g$ per unit area on shells, times the user's direction vector (default $(0,0,-1)$). $g = 9.80665\ \mathrm{m/s^2}$.
- **Temperature** on line elements. A uniform change $\Delta T$ gives equivalent end forces $\mp EA\alpha\Delta T$. Gradients $g_z = \partial T/\partial z$ and $g_y$ give end moments $\mp E I_y \alpha g_z$ and $\pm E I_z \alpha g_y$ (the warmer face lengthens). Shell temperature loads are not implemented.
- **Pressure on shells**: along the element normal, or along a given direction per unit surface area, or per unit projected area. It is lumped to the nodes with the integral of each shape function (tributary areas), without consistent nodal moments.
- **Mesh loads**: a pressure on a separate load mesh is converted to point loads at the mesh vertices (tributary areas), each applied to the nearest structural node.
- **Prescribed support displacements** enter the right-hand side as $-\mathbf{K}_{fc}\mathbf{u}_c$.
- **Cable pretension** $P_0$ and an unstressed-length factor $\lambda_0$ (unstressed length / drawn length) enter linear analyses as an initial force $P_0 + EA(1/\lambda_0 - 1)$.

Load cases are solved separately and combined linearly with the factors of each combination. With tension- or compression-only members superposition is not valid, and every case and combination is solved on its own (Section 5.3).

## 5 Assembly, supports and solution

Source: `src/fe/system.ts`, `src/fe/sparse.ts`.

### 5.1 Supports

Any of the six degrees of freedom of a node can be fixed, optionally in rotated axes. For a support with axes $\mathbf{Q}$ (rows are its axes) the node's degrees of freedom are carried in those axes, $\mathbf{u} = \mathbf{Q}^{\mathsf T}\mathbf{u}_s$; the rotation is folded into each connected element's $\mathbf{B}$ matrix. Spring supports add to the diagonal; springs between two nodes are elements (Section 2.6).

Degrees of freedom that receive no stiffness from any element (for example the rotations of a node where only truss bars meet, or the out-of-plane translation of a planar truss) are switched off automatically and counted in the solver statistics. If a load acts on such a degree of freedom the analysis stops with a message, because the load cannot be carried.

### 5.2 Linear solver

The stiffness matrix is stored as the upper triangle in compressed-column form. Nodes are reordered to reduce fill; a node's degrees of freedom stay together, so the orderings work on the node graph (`src/fe/ordering.ts`). Three candidates are compared by their predicted work, $\sum_j (c_j+1)^2$ with $c_j$ the column counts of the factor on the node graph, and the cheapest is used:

- **nested dissection** (from version 0.6): the graph is split by a separator, the smallest level of a breadth-first level structure from a pseudo-peripheral node that leaves at least a quarter of the nodes on each side; both parts are ordered first, recursively, and the separator last; parts of up to 120 nodes are ordered by minimum degree (George 1973; George and Liu 1981);
- **minimum degree** (quotient-graph form with element absorption and exact external degrees), tried for models of up to 3,000 nodes, above which it becomes slow;
- **reverse Cuthill–McKee**, which suits long, thin models.

The factorization is $\mathbf{K} = \mathbf{L}\mathbf{D}\mathbf{L}^{\mathsf T}$ without pivoting. From version 0.6 it is **supernodal** (`src/fe/supernodal.ts`): consecutive columns whose patterns below the diagonal are the same (at least the free DOFs of one node, and whole chains of nodes near the top of the elimination tree; Liu, Ng and Peyton 1993) form a supernode, stored as one dense, row-major panel. Each panel is factorized in blocks of 48 columns (dense $\mathbf{L}\mathbf{D}\mathbf{L}^{\mathsf T}$ of the diagonal block, then a triangular solve for the rows below), and its contribution $\mathbf{L}_b\mathbf{D}\mathbf{L}_b^{\mathsf T}$ is subtracted from the panels of the later supernodes that own those rows (right-looking; Ng and Peyton 1993). The columns are eliminated in exactly the order of the up-looking factorization of versions 0.1 to 0.5 (Davis 2005), which is kept in `src/fe/sparse.ts` as the reference, so the pivots, the zero-pivot test and the inertia are the same; only the order of the additions differs.

The numeric part runs in **WebAssembly** with 128-bit SIMD (`src/fe/kernel/kernel.c`, compiled with Clang); the same steps in TypeScript serve as a fallback if WebAssembly cannot be loaded or the factor does not fit in its memory, and the reference factorization can also be chosen (Solver menu). All three are run on every benchmark and on the 55 random models of the cross-check. WebAssembly memory is 32-bit, so a factor can use at most 4 GB; the solver is single-threaded. All load cases reuse one factorization.

$\mathbf{L}\mathbf{D}\mathbf{L}^{\mathsf T}$ is used instead of Cholesky so that indefinite matrices can be factorized and the number of negative pivots is available (Sylvester's law of inertia); the second-order and nonlinear analyses use it as a stability check.

**Singularity.** A pivot smaller than $10^{-12}$ times the original diagonal entry is treated as zero. The factorization then continues with a stiff artificial pivot so that all such pivots are found in one pass, and the analysis stops with a message naming the node and direction of each unrestrained motion.

**Other checks before solving** (`checkModel` in `src/fe/analysis.ts`): no elements, no supports, zero-length elements, degenerate shells, non-positive material or section properties, duplicate elements (warning), and separate parts of the model without any support.

**Equilibrium check.** After each solution the residual $\mathbf{r} = \sum_e \mathbf{B}_e^{\mathsf T}\mathbf{q}_e - \mathbf{P}$ is formed from the element end forces. Its values at supported degrees of freedom are the reactions. The sum of reactions is compared with the sum of applied loads, and the error is reported with every result, as an absolute force and relative to the total load.

### 5.3 Tension-only, compression-only and cable members

These are solved by an active-set iteration: solve; compute the axial force each such member would carry; switch off (stiffness factor $10^{-9}$) the members whose force has the wrong sign and switch on those that would now be loaded correctly; repeat until the set does not change (at most 60 iterations). Slack members carry no pretension.

## 6 Second-order analysis and buckling

Source: `solveSecondOrder`, `solveBuckling`, `subspaceIteration` in `src/fe/analysis.ts`.

**Second-order analysis.** For each load set,

$$\left[\mathbf{K} + \mathbf{K}_g(\mathbf{N}^{(i)})\right]\mathbf{u}^{(i+1)} = \mathbf{P},$$

starting from the linear solution, with $\mathbf{N}^{(i)}$ the member axial forces and shell membrane forces of the previous iterate, until $\lVert\mathbf{u}^{(i+1)}-\mathbf{u}^{(i)}\rVert \le 10^{-8}\lVert\mathbf{u}^{(i+1)}\rVert$. Because $\mathbf{K}_g$ is the consistent matrix it represents both the sway effect (P-Δ) and the member-curvature effect (P-δ); the latter needs a few elements per member (benchmark B20 uses 8 and matches the exact beam-column solution to $3\times10^{-5}$ %). Member end forces include $\mathbf{k}_g\mathbf{d}$. If the tangent matrix is not positive definite the load set is at or above the elastic critical load and the analysis says so.

*Limitation.* The loads keep their direction (no follower forces), and the geometry is not updated; this is a second-order theory for small rotations, not a large-displacement analysis.

**Linear buckling.** A linear static solution for the reference load set gives $\mathbf{N}_{ref}$; then

$$\left[\mathbf{K} + \lambda\,\mathbf{K}_g(\mathbf{N}_{ref})\right]\boldsymbol\phi = \mathbf{0}.$$

The smallest positive $\lambda$ are found by subspace iteration (Bathe 1996, section 11.6) on $\mathbf{K}^{-1}(-\mathbf{K}_g)$, with a block of $\min(2p, p+8)$ vectors, Gram–Schmidt orthonormalization and an exact solution of the projected problem (Cholesky reduction and Jacobi rotations), until the first $p$ eigenvalues change by less than $10^{-10}$ relative.

## 7 Dynamics

### 7.1 Modal analysis

$\mathbf{K}\boldsymbol\phi = \omega^2\mathbf{M}\boldsymbol\phi$ is solved by the same subspace iteration. Frequencies are reported in Hz ($f = \omega/2\pi$) with the periods. Mode shapes are scaled to a largest translation of one. The mass comes from the density of the elements and from point masses (Section 2.4). There is no component that converts loads to mass; add the mass of superimposed dead load as point masses.

### 7.2 Response spectrum analysis

Source: `solveSpectrum` in `src/fe/dynamics.ts`. Not a code-compliant seismic design check.

The lowest $p$ modes are found as in Section 7.1. With $\mathbf{r}$ the rigid-body unit translation in the direction of the ground motion (in the axes of each node), each mode has the participation factor and effective mass

$$\Gamma_n = \frac{\boldsymbol\phi_n^{\mathsf T}\mathbf{M}\mathbf{r}}{\boldsymbol\phi_n^{\mathsf T}\mathbf{M}\boldsymbol\phi_n}, \qquad M_n^* = \frac{(\boldsymbol\phi_n^{\mathsf T}\mathbf{M}\mathbf{r})^2}{\boldsymbol\phi_n^{\mathsf T}\mathbf{M}\boldsymbol\phi_n},$$

and the peak modal response is the static response to the displacements $\mathbf{u}_n = \Gamma_n\boldsymbol\phi_n A_n/\omega_n^2$, with $A_n = S_a(T_n)\,g$ times an optional scale factor; its base shear is $V_n = M_n^* A_n$. The total mass is $\mathbf{r}^{\mathsf T}\mathbf{M}\mathbf{r}$ over the free degrees of freedom (mass at supports does not move). A message is given when the modes used carry less than 90 % of it.

Spectrum: the two-period design spectrum of ASCE 7-16 Section 11.4.6,

$$S_a = S_{DS}\left(0.4 + 0.6\frac{T}{T_0}\right)\ (T < T_0), \quad S_{DS}\ (T_0 \le T \le T_S), \quad \frac{S_{D1}}{T}\ (T_S < T \le T_L), \quad \frac{S_{D1}T_L}{T^2}\ (T > T_L),$$

with $T_0 = 0.2S_{D1}/S_{DS}$ and $T_S = S_{D1}/S_{DS}$; or a table of $(T, S_a)$ interpolated linearly (constant beyond its ends). ASCE 7-22 keeps a two-period spectrum (Section 11.4.5.2) that differs from the 7-16 one, and requires the multi-period spectrum (Section 11.4.5.1) for modal response spectrum analysis; enter that as a table.

Combination of every response quantity $R$ (each displacement, member end force, reaction, and the base shear): SRSS, $R = \sqrt{\sum_n R_n^2}$, or CQC, $R = \sqrt{\sum_i\sum_j \rho_{ij}R_iR_j}$ with, for equal damping $\zeta$ and $\beta = \omega_j/\omega_i$ (Der Kiureghian 1981),

$$\rho_{ij} = \frac{8\zeta^2(1+\beta)\beta^{3/2}}{(1-\beta^2)^2 + 4\zeta^2\beta(1+\beta)^2}.$$

The combined case holds absolute values (an envelope): each value is the combination of that quantity alone, so the values are not one equilibrium state and have no sign; the view draws no deformed shape for it. Each mode is also kept as a case with its signed response.

### 7.3 Linear time history analysis

Source: `solveHistory` in `src/fe/dynamics.ts`. Not a code-compliant seismic design check.

$\mathbf{M}\ddot{\mathbf{u}} + \mathbf{C}\dot{\mathbf{u}} + \mathbf{K}\mathbf{u} = \mathbf{p}(t)$ with $\mathbf{p}(t) = -\mathbf{M}\mathbf{r}\,a_g(t)$ for a ground acceleration (relative displacements), or $\mathbf{p}(t) = f(t)\,\mathbf{P}$ for a load set $\mathbf{P}$ scaled by the record. The record is linear between its points. Rayleigh damping $\mathbf{C} = a_0\mathbf{M} + a_1\mathbf{K}$ gives the ratio $\zeta$ at two periods $T_a$, $T_b$: $a_0 = 2\zeta\omega_a\omega_b/(\omega_a+\omega_b)$, $a_1 = 2\zeta/(\omega_a+\omega_b)$. By default these are the periods of the two modes (of the twelve lowest) that respond most to the input: largest effective mass in the direction of a ground motion, or largest $(\boldsymbol\phi^{\mathsf T}\mathbf{P})^2/\boldsymbol\phi^{\mathsf T}\mathbf{M}\boldsymbol\phi$ for a load.

Integration: Newmark's average acceleration method ($\gamma = 1/2$, $\beta = 1/4$; Newmark 1959), unconditionally stable and without numerical damping, with a constant step $\Delta t$ and one factorization of $\mathbf{K} + (2/\Delta t)\mathbf{C} + (4/\Delta t^2)\mathbf{M}$. Its period error is about $(\omega\Delta t)^2/12$; a message is given when $\Delta t$ exceeds a tenth of $T_a$. The analysis starts at rest in static equilibrium with the first value of the record ($\mathbf{K}\mathbf{u}_0 = \mathbf{p}(t_0)$, $\dot{\mathbf{u}}_0 = \ddot{\mathbf{u}}_0 = 0$), which also makes it well defined for degrees of freedom without mass; a free vibration therefore starts from a load at $t_0$ that the record removes. A step in the record inside the first time step acts as a ramp over that step.

Output at every step: the displacement of a monitored node and the base shear, taken as the resultant of the elastic forces $\mathbf{r}^{\mathsf T}\mathbf{K}\mathbf{u}$ in the direction (damping forces not included). The full state (member forces by static recovery from the displacements, with the member loads of a load set at that time) is kept at the peak of the monitored response and at a number of frames spaced by a whole number of steps, for the view and its animation.

*Limitations of 7.2 and 7.3.* Linear elastic only; one horizontal component at a time (combine directions yourself); no accidental torsion, no scaling to the equivalent lateral force base shear, no P-Δ; damping by Rayleigh only; inertia forces on members are lumped at the nodes when member forces are recovered.

Verification: B33 (point masses), B39 (single-degree-of-freedom spectrum, ASCE 7-16 branches and a table), B40 (two-storey shear building, SRSS and CQC against the hand calculation), B41 (harmonic load, closed form within 0.1 %), B42 (damped free vibration, logarithmic decrement within 0.1 %).

## 8 Nonlinear analysis

### 8.1 Large displacements

Source: `solveNonlinear` in `src/fe/analysis.ts`.

**Kinematics.** Truss, cable and tension-/compression-only members are exact co-rotational bars. With current length $l$, natural length $l_n = \lambda_0 L_0/(1 + P_0/EA)$ and unit vector $\mathbf{e}$ along the current chord,

$$N = EA\,\frac{l - l_n}{l_n}, \qquad \mathbf{f}_{int} = N\begin{bmatrix}-\mathbf{e}\\ \mathbf{e}\end{bmatrix}, \qquad \mathbf{K}_t = \frac{EA}{l_n}\,\mathbf{e}\mathbf{e}^{\mathsf T} + \frac{N}{l}\left(\mathbf{I}-\mathbf{e}\mathbf{e}^{\mathsf T}\right)$$

(as $\pm$ blocks on the two nodes). Cables and tension-only members have $N = 0$ and no material stiffness when $l < l_n$.

**Frame members: co-rotational formulation.** Frame members follow large displacements and rotations with small strains, by a co-rotational formulation after Crisfield (1990) and Battini & Pacoste (2002). The rotation of each node is stored as a rotation matrix $\mathbf{R}_i$ and updated by spins, $\mathbf{R} \leftarrow \exp(\widetilde{\Delta\boldsymbol\theta})\,\mathbf{R}$. For a member with initial axes $\mathbf{R}_0$, the end triads are $\mathbf{T}_i = \mathbf{R}_i\mathbf{R}_0$. A frame $\mathbf{R}_r = [\mathbf{r}_1, \mathbf{r}_2, \mathbf{r}_3]$ moves with the member: $\mathbf{r}_1$ along the current chord between the member ends (rigid end offsets turn with their nodes), $\mathbf{r}_3 = \mathbf{r}_1\times\mathbf{q}/\lVert\mathbf{r}_1\times\mathbf{q}\rVert$ and $\mathbf{r}_2 = \mathbf{r}_3\times\mathbf{r}_1$, where $\mathbf{q}$ is the mean of the second axes of $\mathbf{T}_1$ and $\mathbf{T}_2$. In this frame the member has seven local deformations,

$$\bar u = l - l_0, \qquad \bar{\boldsymbol\theta}_i = \log\!\left(\mathbf{R}_r^{\mathsf T}\mathbf{T}_i\right), \quad i = 1, 2,$$

and the strain energy $U = \tfrac12\,\mathbf{p}^{\mathsf T}\mathbf{k}_7\,\mathbf{p}$ with $\mathbf{p} = [\bar u, \bar{\boldsymbol\theta}_1, \bar{\boldsymbol\theta}_2]$ and $\mathbf{k}_7$ the linear member stiffness of Section 2.1 for these seven deformations (Euler–Bernoulli or Timoshenko; released end rotations are condensed out). The nodal forces are the exact gradient of $U$ with respect to the nodal translations and spins: the end moments are $\mathbf{J}^{-\mathsf T}(\bar{\boldsymbol\theta}_i)\,\mathbf{m}_i$, with $\mathbf{J}^{-1}$ the inverse of the tangent map of the rotation vector, and the spin of the co-rotated frame adds the terms of the matrix $\mathbf{G}$ of Battini & Pacoste (2002). A unit test compares these forces with finite differences of the energy and checks that a rigid-body motion gives no strain.

The tangent stiffness is computed by central differences of these exact forces (steps $10^{-7}l_0$ and $10^{-7}$ rad) and its symmetric part is used. The exact tangent in spin variables is not symmetric away from equilibrium; the symmetric part keeps the $\mathbf{L}\mathbf{D}\mathbf{L}^{\mathsf T}$ factorization, costs some iterations near large rotations, and does not change the converged solution, which is set by the exact forces. In the undeformed state it equals the linear stiffness (unit test).

*Limitations.* Strains stay small: the material is linear in the local deformations, so the formulation is accurate for large rotations of slender members, not for large stretching. Shear deformation is included only through $\mathbf{k}_7$. Warping and lateral–torsional coupling are not included (Section 2.3). Applied moments keep their direction in space; with rotations about more than one axis such moments do no conservative work, and the energy used by the line search is then approximate (plane problems are exact). Frame members with released translations (an axial release, for example) stay geometrically linear, with a note. Rotated supports are treated as supports in global axes for these members, with a message. **Shells and two-node springs stay geometrically linear in this analysis**, with a note.

Verification: B29 (a cantilever rolled into a full circle by an end moment), B30 (Lee's frame, NAFEMS NL7) and B31 (the Williams toggle against the exact elastica).

**Newton–Raphson with load steps.** At each step the residual $\lambda\mathbf{P} - \mathbf{f}_{int}(\mathbf{u})$ is driven below $10^{-8}\lVert\mathbf{P}\rVert$. Slack cables make the tangent singular, so the iteration is safeguarded: if the tangent is not positive definite it is regularized as $\mathbf{K}_t + \mu\,\bar k\,\mathbf{I}$ ($\bar k$ the mean diagonal, $\mu$ increased tenfold until the factorization succeeds and reduced again after full steps), and a step is accepted only if a backtracking line search finds a decrease of the total potential energy $\Pi = U(\mathbf{u}) - \lambda\mathbf{P}^{\mathsf T}\mathbf{u}$. For cable nets, whose energy is convex, this behaves as a globally convergent minimization. Benchmark B21 starts from a straight, slack chord and converges to the elastic catenary.

**Arc-length method.** Optional cylindrical arc-length control (Crisfield 1981): the load factor is an extra unknown, constrained by $\lVert\Delta\mathbf{u}\rVert = \Delta l$; of the two roots of the constraint equation the one closest to the previous direction is taken; the step is halved on failure. It follows limit points (snap-through) of bar and frame structures and returns the load–displacement path: the load factor and the displacement norm at each step, and, when a node and direction are given (inputs Monitor and Direction), the displacement of that node. The first limit point is located from the path by a parabola through the largest load factor and its neighbours.

### 8.2 Plastic hinges and pushover

Source: `src/fe/pushover.ts`. Nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation.

**Hinges.** Frame elements that pass through the Plastic Hinges component can yield at both ends, in bending about local $y$ and local $z$ separately (no biaxial interaction). The plastic moment is $M_p = Z f_y$, with $Z$ the plastic section modulus (exact for rectangles, circles, tubes and I sections, from the outline for channels and angles by locating the plastic neutral axis that halves the area, tabulated for AISC shapes), or a value given on the component. Two hinge laws: elastic–perfectly plastic, and bilinear, $M = M_p + K_h\theta_p$ with the hardening stiffness $K_h$ given as a rotational stiffness. Optional axial force–moment interaction, with $p = |N|/P_y$ and $P_y = A f_y$:

$$\text{wide-flange, strong axis:}\quad M_{pc} = 1.18\,M_p\,(1-p) \le M_p, \qquad \text{solid rectangle:}\quad M_{pc} = M_p\,(1-p^2).$$

The first is the formula of the ASCE–WRC *Plastic Design in Steel* (ASCE Manual 41, 1971) used by the AISC plastic design rules of 1969 to 1989; the second is exact for a rectangle (Neal 1977). The axial force is the one in the element when the hinge forms; afterwards the hinge keeps that moment (a stated approximation: the moment is not moved along the interaction curve as the axial force changes).

**Event-to-event solution** (the step-by-step elastic–plastic hinge analysis of Jennings & Majid 1965). Between two events the structure is linear. A yielded elastic–perfectly plastic hinge is an end release of that bending component (Section 2.2), so it carries its plastic moment as a constant and takes no increment; a yielded bilinear hinge connects the element end to a copy of the node through a two-node spring that is stiff ($10^6$ times the element's own stiffness) in every component except the hinge rotation, where it has $K_h$. Each segment is solved for a unit load. The next event is the smallest step at which an elastic hinge reaches its yield moment (in closed form without interaction; by bisection on $|M(t)| - M_{pc}(N(t))$ with interaction), a yielded hinge starts to unload (its plastic rotation rate, node rotation minus element-end rotation, changes sign relative to its moment; the hinge is then elastic again and keeps its plastic rotation), or the end of the stage. Hinges that reach yield at the same step form together. For elastic–perfectly plastic hinges and first-order analysis this gives the exact collapse load of simple plastic theory, by the uniqueness theorem, provided that hinges can form at the critical sections (element ends; subdivide members so that a node lies where a span hinge is expected).

At a joint where every member end bending in one plane has yielded, releasing them all would leave the joint free to turn and the split of plastic rotation between the hinges undetermined. One of them (the last to form) is kept connected; it still carries its plastic moment by equilibrium of the joint and is drawn as a hinge, and the others take the plastic rotation.

**Stages.** The gravity load set, if any, is applied first under load control from 0 to 1, with hinges forming as they reach yield (a mechanism here ends the analysis). Then the lateral pattern is increased under displacement control at the control node: with $\Delta\mathbf{u}$ the solution for the unit pattern and $\delta_c$ the control displacement it causes, a step $\Delta\delta$ of the control displacement changes the load factor by $\Delta\delta/\delta_c$. Patterns: *uniform* ($F_i = m_i$), *triangular* ($F_i = m_i z_i$, height above the lowest support), *mode* ($F_i = m_i\phi_i$ in the push direction, for the mode among the six lowest with the largest effective mass in that direction), or a load case or combination. The nodal masses $m_i$ are the lumped masses of the elements (density) and the point masses. Mass patterns are scaled so that their forces add up to 1 N, which makes the load factor the base shear; for a load-case pattern the base shear is the load factor times the pattern's resultant in the push direction.

**P-Δ (optional).** The geometric stiffness of the axial forces at the end of the gravity stage (Section 2.3) is added to the stiffness of every segment of the push, and the member forces include its contribution. The gravity stage itself is first-order. With P-Δ the tangent stiffness can become negative after a mechanism forms; displacement control follows the descending branch.

**Stopping.** The analysis stops at the target displacement of the control node, at a mechanism (a zero pivot in the factorization, or a control displacement $10^{10}$ times its first value), when the tangent stiffness $V_{unit}/\delta_c$ falls to the given fraction of the first segment's (0 by default, which stops where it reaches zero; a negative value follows a descending branch), or at the step limit.

**Output.** Every event is a step with the full state (displacements, member forces, reactions), so the Result View can show any step; the capacity curve (base shear against control displacement, with the load factor and the tangent stiffness ratio), and each hinge with its event number, the step at which it formed, its yield moment, $N/P_y$ when it formed, its plastic rotation at every step, and the step at which it unloaded.

*Limitations.* Concentrated hinges only (no spread of plasticity along a member, no shear or axial yielding, no strength degradation or rotation capacity); uncoupled bending hinges about $y$ and $z$; the interaction is applied at formation only; small displacements (P-Δ from gravity only); tension- and compression-only members and cables are ordinary bars; shells and springs stay elastic. It is not an evaluation to ASCE 41 or any other standard.

Verification: B34 (fixed–fixed beam, $w_c = 16M_p/L^2$), B35 (propped cantilever, $w_c = (6+4\sqrt2)M_p/L^2$), B36 (portal frame, the three mechanisms), B37 (two-storey frame, the kinematic theorem evaluated exactly, and the whole capacity curve against OpenSeesPy within 0.2 %), B38 (hardening and both interaction formulas).

## 9 Results and sign conventions

Source: `src/fe/beam.ts` (`sectionForces`), `src/fe/post.ts`.

**Member forces** at a distance $x$ from the start follow from equilibrium of the piece $[0, x]$, using the end forces $\mathbf{q}$ and the distributed load. They are therefore exact along the member for a linear analysis, including between nodes. Reported components:

| Symbol | Meaning | Positive when |
|---|---|---|
| $N$ | axial force | tension |
| $V_y$, $V_z$ | shear forces | the force on the $+x$ face of the cut points along $+y$ / $+z$ |
| $T$ | torque | the moment vector on the $+x$ face points along $+x$ |
| $M_y$ | bending moment about local $y$ | the $-z$ fiber is in tension (sagging for a beam with $z$ up) |
| $M_z$ | bending moment about local $z$ | the $-y$ fiber is in tension |

With these conventions $\mathrm{d}M_y/\mathrm{d}x = -V_z$ and $\mathrm{d}M_z/\mathrm{d}x = -V_y$. Moment diagrams are drawn on the tension side.

**Deflected shape.** Between nodes the displayed member axis is the shape-function interpolation of the end displacements plus, for members without bending releases, the fixed-end particular solution for a linearly varying load (Euler–Bernoulli), $w_p = \dfrac{L^4\xi^2(1-\xi)^2}{120EI}\left[(3-\xi)q_1 + (2+\xi)q_2\right]$. For Timoshenko members and members with releases the displayed curve between nodes is an approximation; nodal values are not affected.

**Shell results** are evaluated at the element center in local axes: membrane forces $N_x, N_y, N_{xy}$ (per unit width, tension positive), moments $M_x, M_y, M_{xy}$ ($M_x > 0$ puts the top, $+z$, surface in tension), shears $Q_x, Q_y$ (quadrilaterals only). Surface stresses are $\sigma = N/t \pm 6M/t^2$; principal values and von Mises stress follow from them. Contours average the center values of the elements meeting at each node. Averaging smooths real jumps (at folds, thickness changes and supports) and does not extrapolate to the element corners, so peak values at edges are underestimated on coarse meshes.

**Utilization** of a line element is the largest value, over stations along the member, of

$$\frac{1}{f_y}\left(\frac{|N|}{A} + \frac{|M_y|}{W_y} + \frac{|M_z|}{W_z}\right).$$

It is an elastic stress ratio. It ignores member buckling, lateral–torsional buckling, shear, torsion, net sections and every code factor. **It is not a design-code check**, and the app labels it "simplified" wherever it appears. Section sizing (`src/fe/sizing.ts`) uses the same ratio.

### 9.1 Influence lines

Source: `src/fe/influence.ts`.

A response $r$ of a linear structure is $r = \mathbf{a}^{\mathsf T}\mathbf{u}$ plus the part of a load that stands straight on a restrained degree of freedom, and $\mathbf{u} = \mathbf{K}^{-1}\mathbf{F}$. With $\mathbf{K}\mathbf{y} = \mathbf{a}$ this is $r = \mathbf{y}^{\mathsf T}\mathbf{F}$: one solution gives the influence of a load at every node (Maxwell–Betti reciprocity). For a section force, $\mathbf{a}$ holds the end-force rows of the member stiffness; for a reaction, the rows of the stiffness at the support (or the spring stiffness); for a displacement, a one at its degree of freedom.

The frame members of the path are divided at the load positions, and the member that carries the response at the section, so every load stands on a node and no fixed-end forces are needed. The ordinates are therefore exact at every load position, also with shear deformation, releases, offsets, springs and supports in rotated axes. A section force jumps by the load when the load passes the section; both values are given. A truss bar cannot carry a load between its joints: the load is shared by the two joints, as by stringers and floor beams. Settlements, pretension and the loads of the model do not enter, and tension- or compression-only members are treated as two-way bars. Areas use the trapezoidal rule between load positions.

Benchmarks B43 to B45 compare the lines with exact expressions for a simple beam, a two-span beam and a Pratt truss. A test compares every kind of response of a space frame with ordinary solutions, one for each load position.

## 10 Form-finding

Source: `src/geom/formfind.ts`.

**Force density method** (Schek 1974). With the branch–node matrix split into free and fixed parts $\mathbf{C} = [\mathbf{C}_f\ \mathbf{C}_x]$ and $\mathbf{Q} = \mathrm{diag}(q_j)$, $q_j = T_j/l_j$:

$$\left(\mathbf{C}_f^{\mathsf T}\mathbf{Q}\mathbf{C}_f\right)\mathbf{x}_f = \mathbf{p}_x - \mathbf{C}_f^{\mathsf T}\mathbf{Q}\mathbf{C}_x\,\mathbf{x}_x,$$

and likewise for $y$ and $z$. One sparse factorization serves the three coordinates.

**Dynamic relaxation with kinetic damping** (Barnes 1999). Each node has a fictitious mass $m_i = 0.55\sum_j \left(EA_j/l_{0j} + |T_j|/l_j\right)$ over the lines meeting at it, which keeps the explicit integration with unit time step stable. Velocities are updated from the residual forces; when the total kinetic energy falls, the nodes are moved back half a step and all velocities are reset to zero. Iteration stops when the largest residual is below the tolerance times the largest force. Lines are linear springs with rest length $l_0$ (a factor of the drawn length, or a target length), optionally tension-only; free nodes may also be tied to their starting positions by a spring.

## 11 Optimization

**Evolutionary optimizer** (`src/core/optimize.ts`): real-coded genetic algorithm with binary tournament selection, blend crossover (BLX with a 25 % overshoot), Gaussian mutation (standard deviation 10 % of each range), elitism, and an optional Hooke–Jeeves pattern search from the best individual. Evaluated designs are cached. It is a heuristic: it does not guarantee a global optimum, and results depend on the seed.

**Section sizing** (`src/fe/sizing.ts`): members are grouped by element ID; each pass gives every group the lightest candidate whose utilization (Section 9) is at most the target under the current forces, re-analyses, and repeats until no group changes. In statically indeterminate structures the result can depend on the starting point and need not be the global minimum weight.

## 12 Geometry kernel

Source: `src/geom`. Curves are lines, polylines, circular arcs, rational B-splines (NURBS) and chains of these. Surfaces are untrimmed NURBS patches. NURBS evaluation, knot insertion and global interpolation follow Piegl & Tiller (1997). Exact: arcs and circles as rational quadratics, extrusions, surfaces of revolution, iso-curves, sub-curves. Approximate (built by interpolating sampled points, or by sampling): loft, sweep, surface from points, surface offset, curve offset of free-form curves, curve–curve intersection, closest point, surface morph. Solids are closed meshes; booleans use the Manifold library.

## 13 Known limitations

- No B-rep kernel: no trimmed surfaces, no solid fillets or shelling, no STEP or IGES. Solids are meshes.
- Shells and two-node springs are geometrically linear in the nonlinear analysis; frames follow large rotations with small strains (Section 8).
- Material nonlinearity only through concentrated plastic hinges at frame-element ends in the pushover analysis (Section 8.2).
- No lateral–torsional or warping-torsion effects in line elements (uniform torsion only); no shear-center offset for channels and angles.
- Triangular shells use a constant-strain membrane; prefer quadrilaterals.
- Shell loads are lumped to nodes; shell temperature loads and line loads on shell edges are not implemented.
- Shell stresses are center values averaged at nodes.
- Modal, response spectrum and time history analyses use element mass and point masses; loads are not converted to mass. The dynamic analyses are linear and are not code-compliant seismic design checks (Section 7).
- Second-order analysis treats tension-/compression-only members as ordinary bars.
- The utilization is a simplified stress ratio, not a code check. The code checks cover single members only: W shapes by AISC 360-16 and rectangular concrete beams by ACI 318-19. Connections, torsion, detailing and serviceability are not checked.
- Performance: the factorization is a single-threaded supernodal kernel in WebAssembly (Section 5.2). Measured times and the largest model that fits in a browser are in `PROGRESS.md` and the README.

## References

- ASCE (2017). *Minimum Design Loads and Associated Criteria for Buildings and Other Structures*, ASCE/SEI 7-16. American Society of Civil Engineers.
- ASCE–WRC (1971). *Plastic Design in Steel: A Guide and Commentary*, 2nd ed. ASCE Manual 41. American Society of Civil Engineers.
- Barnes, M. R. (1999). Form finding and analysis of tension structures by dynamic relaxation. *International Journal of Space Structures* 14(2), 89–104.
- Bathe, K. J. (1996). *Finite Element Procedures*. Prentice Hall.
- Bathe, K. J. & Dvorkin, E. N. (1985). A four-node plate bending element based on Mindlin/Reissner plate theory and a mixed interpolation. *International Journal for Numerical Methods in Engineering* 21, 367–383.
- Batoz, J. L., Bathe, K. J. & Ho, L. W. (1980). A study of three-node triangular plate bending elements. *International Journal for Numerical Methods in Engineering* 15, 1771–1812.
- Battini, J.-M. & Pacoste, C. (2002). Co-rotational beam elements with warping effects in instability problems. *Computer Methods in Applied Mechanics and Engineering* 191, 1755–1789.
- Belytschko, T., Stolarski, H., Liu, W. K., Carpenter, N. & Ong, J. S. J. (1985). Stress projection for membrane and shear locking in shell finite elements. *Computer Methods in Applied Mechanics and Engineering* 51, 221–258.
- Chopra, A. K. (2017). *Dynamics of Structures: Theory and Applications to Earthquake Engineering*, 5th ed. Pearson.
- Crisfield, M. A. (1981). A fast incremental/iterative solution procedure that handles "snap-through". *Computers & Structures* 13, 55–62.
- Crisfield, M. A. (1990). A consistent co-rotational formulation for non-linear, three-dimensional, beam-elements. *Computer Methods in Applied Mechanics and Engineering* 81, 131–150.
- Davis, T. A. (2005). Algorithm 849: a concise sparse Cholesky factorization package. *ACM Transactions on Mathematical Software* 31(4), 587–591.
- Der Kiureghian, A. (1981). A response spectrum method for random vibration analysis of MDF systems. *Earthquake Engineering and Structural Dynamics* 9(5), 419–435.
- Dvorkin, E. N. & Bathe, K. J. (1984). A continuum mechanics based four-node shell element for general nonlinear analysis. *Engineering Computations* 1, 77–88.
- Friedman, Z. & Kosmatka, J. B. (1993). An improved two-node Timoshenko beam finite element. *Computers & Structures* 47, 473–481.
- George, A. (1973). Nested dissection of a regular finite element mesh. *SIAM Journal on Numerical Analysis*, 10(2), 345–363.
- George, A., and Liu, J. W. H. (1981). *Computer Solution of Large Sparse Positive Definite Systems*. Prentice-Hall.
- Hooke, R. & Jeeves, T. A. (1961). "Direct search" solution of numerical and statistical problems. *Journal of the ACM* 8, 212–229.
- Horne, M. R. (1979). *Plastic Theory of Structures*, 2nd ed. Pergamon.
- Hughes, T. J. R. & Brezzi, F. (1989). On drilling degrees of freedom. *Computer Methods in Applied Mechanics and Engineering* 72, 105–121.
- Irvine, H. M. (1981). *Cable Structures*. MIT Press.
- Jennings, A. & Majid, K. (1965). An elastic-plastic analysis by computer for framed structures loaded up to collapse. *The Structural Engineer* 43(12).
- Jirásek, M., La Malfa Ribolla, E. & Horák, M. (2021). Efficient finite difference formulation of a geometrically nonlinear beam element. *International Journal for Numerical Methods in Engineering*; arXiv:2104.09262.
- Krysl, P. & Chen, J.-S. (2022). Benchmarking computational shell models. *Archives of Computational Methods in Engineering*.
- Lee, S.-L., Manuel, F. S. & Rossow, E. C. (1968). Large deflections and stability of elastic frames. *Journal of the Engineering Mechanics Division (ASCE)* 94(2), 521–548.
- Liu, J. W. H., Ng, E. G., and Peyton, B. W. (1993). On finding supernodes for sparse matrix computations. *SIAM Journal on Matrix Analysis and Applications*, 14(1), 242–252.
- MacNeal, R. H. (1978). A simple quadrilateral shell element. *Computers & Structures* 8, 175–183.
- MacNeal, R. H. & Harder, R. L. (1985). A proposed standard set of problems to test finite element accuracy. *Finite Elements in Analysis and Design* 1, 3–20.
- McGuire, W., Gallagher, R. H. & Ziemian, R. D. (2000). *Matrix Structural Analysis*, 2nd ed. Wiley.
- NAFEMS (1989). *NAFEMS Non-Linear Benchmarks*, Publication NNB, Rev. 1.
- Neal, B. G. (1977). *The Plastic Methods of Structural Analysis*, 3rd ed. Chapman & Hall.
- Neal, B. G. & Symonds, P. S. (1952). The rapid calculation of the plastic collapse load for a framed structure. *Proceedings of the Institution of Civil Engineers* 1(2), 58–71.
- Newmark, N. M. (1959). A method of computation for structural dynamics. *Journal of the Engineering Mechanics Division (ASCE)* 85(EM3), 67–94.
- Ng, E. G., and Peyton, B. W. (1993). Block sparse Cholesky algorithms on advanced uniprocessor computers. *SIAM Journal on Scientific Computing*, 14(5), 1034–1056.
- Piegl, L. & Tiller, W. (1997). *The NURBS Book*, 2nd ed. Springer.
- Przemieniecki, J. S. (1968). *Theory of Matrix Structural Analysis*. McGraw-Hill.
- Schek, H.-J. (1974). The force density method for form finding and computation of general networks. *Computer Methods in Applied Mechanics and Engineering* 3, 115–134.
- Taylor, R. L., Beresford, P. J. & Wilson, E. L. (1976). A non-conforming element for stress analysis. *International Journal for Numerical Methods in Engineering* 10, 1211–1219.
- Timoshenko, S. P. & Gere, J. M. (1961). *Theory of Elastic Stability*, 2nd ed. McGraw-Hill.
- Timoshenko, S. P. & Woinowsky-Krieger, S. (1959). *Theory of Plates and Shells*, 2nd ed. McGraw-Hill.
- Williams, F. W. (1964). An approach to the non-linear behaviour of the members of a rigid jointed plane framework with finite deflections. *Quarterly Journal of Mechanics and Applied Mathematics* 17(4), 451–469.
- Wilson, E. L., Taylor, R. L., Doherty, W. P. & Ghaboussi, J. (1973). Incompatible displacement models. In *Numerical and Computer Methods in Structural Mechanics*, Academic Press, 43–57.
