# Nodal theory manual

This manual states what the solver computes, with the formulas, the sign conventions and the known limitations. The source files named in each section carry the same information as comments next to the code. Where an approximation is made, it is stated here. Section 16 collects what is not covered. Errors found in released versions are listed in [known issues](known-issues.md).

Internal units are SI throughout: N, m, kg, s, K (stresses in Pa, moments in N·m). Unit conversion happens only at component inputs and outputs (`src/fe/units.ts`).

Contents: [1 Coordinates and degrees of freedom](#1-coordinates-and-degrees-of-freedom) · [2 Line elements](#2-line-elements) · [3 Shell and solid elements](#3-shell-and-solid-elements) · [4 Loads](#4-loads) · [5 Assembly, supports and solution](#5-assembly-supports-and-solution) · [6 Second-order and buckling](#6-second-order-analysis-and-buckling) · [7 Dynamics](#7-dynamics) · [8 Nonlinear analysis](#8-nonlinear-analysis) · [9 Results](#9-results-and-sign-conventions) · [10 Staged construction, creep and shrinkage](#10-staged-construction-creep-and-shrinkage) · [11 Member design](#11-member-design) · [12 Form-finding](#12-form-finding) · [13 Optimization](#13-optimization) · [14 Geometry kernel](#14-geometry-kernel) · [15 Verification](#15-verification) · [16 Known limitations](#16-known-limitations) · [References](#references)

## 1 Coordinates and degrees of freedom

Global axes are right-handed with $Z$ up. Every node has six degrees of freedom $[u_x, u_y, u_z, \theta_x, \theta_y, \theta_z]$; solid elements use the three translations only. Rotations are right-handed rotation vectors and are assumed small in all analyses except those with large displacements (Section 8).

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

with the corresponding sign changes in the $x$–$z$ plane. Truss members use the string stiffness $N/L$ in both transverse directions.

**No torsional buckling.** The matrix holds bending and sway only. The twist term $N(I_y+I_z)/(AL)$ of a uniformly compressed member is right in theory, but only together with the warping stiffness: a doubly symmetric member buckles in torsion at

$$N = \frac{A}{I_y+I_z}\left(GJ + \frac{\pi^2EC_w}{L^2}\right),$$

and an element without a warping degree of freedom has only the first part. For a W16x36 that gives 89 MPa at every length. The term, which versions before 0.16.0 included, is therefore left out in second-order, buckling and pushover analysis; no benchmark depended on it. In OpenSees 3.8, with elastic and force-based beam elements and the linear, P-Delta and corotational transformations, the twist stiffness of a column does not change with its axial force either. Torsional, flexural-torsional and lateral-torsional buckling of members are found by the Buckling Analysis with its option "Warping and Twist" and by the member components (Section 6.5), not by the other frame analyses. The results say so, and the member checks of Section 11.2 cover them (AISC 360, E4 and F2 to F10). This also holds for cruciform sections and angles, whose real torsional buckling the term did describe.

*Approximation.* Shear deformation is not included in $\mathbf{k}_g$, whose slopes at the ends are the rotations $\theta$ of the section. With Timoshenko members $v' = \theta+\gamma$, and for short elements the matrix holds $N\int(v'^2+\tfrac15\gamma^2)\,\mathrm{d}x$ in place of $N\int v'^2\,\mathrm{d}x$. The first term alone is the theory of Engesser, in which the axial force acts on the whole slope: $P = P_e/(1+P_e/kGA)$. The second does not vanish with a finer mesh. A pinned column therefore converges to the root of $P = P_eS/(P_e+S)$ with $S = kGA-P/5$, which is lower than Engesser's load by 0.2 % at $P_e/kGA = 0.1$, 0.8 % at 0.25 and 2.3 % at 0.5. Haringx's theory gives more than either (at 0.5 about 10 % more than Engesser's). For steel and concrete members $P_e/kGA$ is usually below 0.05, and the difference below 0.05 %. It is on the safe side and was left as it is. Test: `tests/stability-checks.test.ts`.

### 2.4 Mass

Consistent mass uses the Hermite cubics for bending ($\rho A L/420$ times the usual $[156, 22L, 54, -13L; \dots]$ matrix), linear functions for axial and torsional motion ($\rho A L/6\,[2,1;1,2]$ and $\rho (I_y+I_z) L/6\,[2,1;1,2]$). Rotary inertia of the cross-section in bending is neglected. Lumped mass places $\rho A L/2$ on the translations of each node and $\rho (I_y+I_z)L/2$ on the twist.

**Point masses** (component Point Mass) add a mass $m$ to the three translations of a node and, optionally, rotational inertias $I_X, I_Y, I_Z$ about global axes to its rotations (turned into the axes of a rotated support where there is one). They add mass only, not weight: a load for their weight is added separately. Loads can also be turned into mass (Section 7.1).

### 2.5 Cross-section properties

Source: `src/fe/model.ts`. $A$, $I_y$, $I_z$ are exact for the idealized shapes (sharp corners, no fillets). Torsion constants: solid rectangle by the series approximation $J = a c^3\left[\tfrac13 - 0.21\tfrac{c}{a}\left(1 - \tfrac{c^4}{12a^4}\right)\right]$ ($a \ge c$); closed hollow sections by Bredt's formula $J = 4A_m^2 t/p_m$; open sections by $\sum b t^3/3$. Shear areas are the usual estimates ($5A/6$ for solid rectangles, $0.9A$ for solid circles, $A/2$ for tubes, web area for I and channel sections). Channel and angle sections ignore the shear-center offset; this is stated in the component help.

**Unsymmetric sections** (angles, and custom outlines without an axis of symmetry). Local $y$ and $z$ stay the axes of forces, moments and section properties. With the product of inertia $I_{yz} = \int yz\,\mathrm{d}A$ the two bending directions are coupled:

$$\begin{bmatrix}M_y\\M_z\end{bmatrix} = E\begin{bmatrix}I_y & I_{yz}\\ I_{yz} & I_z\end{bmatrix}\begin{bmatrix}\kappa_y\\ \kappa_z\end{bmatrix}, \qquad \tan2\alpha = \frac{2I_{yz}}{I_z-I_y}.$$

The element is formed in the principal axes, turned by $\alpha$, and turned back, so stiffness, load vectors, deflections, temperature gradients and influence lines are as exact as for a symmetric section. The axial geometric stiffness and the mass are the same in all directions and need no change. Shear areas are estimates for $y$ and $z$; their flexibilities are turned into the principal axes, without the small coupling between the two. The normal stress is

$$\sigma = \frac NA - az - by, \qquad a = \frac{M_yI_z - M_zI_{yz}}{I_yI_z-I_{yz}^2}, \quad b = \frac{M_zI_y - M_yI_{yz}}{I_yI_z-I_{yz}^2},$$

read at the corners of the outline for the utilization. For angles of the AISC table, $I_{yz}$ follows from the tabulated $r_z$. Generic Section and Section Table have no $I_{yz}$: their $y$ and $z$ are taken as principal axes. Versions before 0.25.1 left $I_{yz}$ out. Benchmark B117.

### 2.6 Two-node springs

Source: `src/fe/system.ts`. A spring joins two nodes with a stiffness $k_d$ for each of the six relative motions $d$, in global axes or in the axes of the line between its ends (x from start to end, y and z by the same rule as for beams). With $\mathbf{\Lambda}$ the rotation to the spring axes, the element stiffness is

$$\mathbf{K} = \begin{bmatrix}\mathbf{\Lambda}^{\mathsf T}\mathbf{k}\mathbf{\Lambda} & -\mathbf{\Lambda}^{\mathsf T}\mathbf{k}\mathbf{\Lambda}\\ -\mathbf{\Lambda}^{\mathsf T}\mathbf{k}\mathbf{\Lambda} & \mathbf{\Lambda}^{\mathsf T}\mathbf{k}\mathbf{\Lambda}\end{bmatrix}, \qquad \mathbf{k} = \operatorname{diag}(k_1,\dots,k_6).$$

The reported spring force is $\mathbf{k}\,\mathbf{\Lambda}(\mathbf{u}_b - \mathbf{u}_a)$, tension positive. The rotational terms couple the rotations of the two nodes only; a spring does not transfer moment from a force acting across its length (it has no length in this sense). The two ends must be different nodes, so a connection spring is modeled with a short gap. Springs have no mass and no geometric stiffness, and stay linear (in fixed axes) in nonlinear analysis. Nonlinear two-node links are described in Section 8.5.

## 3 Shell and solid elements

Source: `src/fe/shell.ts` for shells (Sections 3.1 to 3.5), `src/fe/solid.ts` for solids (Section 3.6). Shells are flat elements: a membrane part and a plate-bending part are formed in the element plane and superposed, then rotated into global axes. Six degrees of freedom per node are kept, with the rotation about the normal (the drilling rotation) given stiffness as described below.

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

### 3.5 What to expect from shells

Measured against the standard benchmarks (see the verification report for the tables and convergence plots): Scordelis–Lo roof 0.2 % from the reference with 16 × 16 quadrilaterals; pinched cylinder 1.1 % with 32 × 32; pinched hemisphere 0.07 % with 16 × 16; thin square plates within 0.1 % with 16 × 16. Triangles need roughly twice the mesh density for membrane-dominated problems.

### 3.6 Solid elements

Source: `src/fe/solid.ts`. Solids have three translations per node and no rotations. Strains and stresses are ordered $xx, yy, zz, xy, yz, zx$ in global axes; shear strains are engineering strains. The material is isotropic with $E$ and $\nu$. The shear modulus of the material is not used; a message says so when it differs from $E/(2(1+\nu))$ by more than 2 %.

With the gradients $\mathbf{g}_a$ of the shape functions and the Lamé constants $\lambda = \dfrac{E\nu}{(1+\nu)(1-2\nu)}$ and $\mu = \dfrac{E}{2(1+\nu)}$, the $3\times3$ block of the stiffness between nodes $a$ and $b$ is

$$\mathbf{K}_{ab} = \int \left[ \lambda\,\mathbf{g}_a\mathbf{g}_b^{\mathsf T} + \mu\,\mathbf{g}_b\mathbf{g}_a^{\mathsf T} + \mu\,(\mathbf{g}_a\cdot\mathbf{g}_b)\,\mathbf{I} \right]\mathrm{d}V .$$

**8-node hexahedron.** Trilinear shape functions plus the incompatible modes $1-\xi^2$, $1-\eta^2$, $1-\zeta^2$ for each displacement component (Wilson et al. 1973), treated as extra nodes with the gradients

$$\hat{\mathbf{g}}_k = \frac{\det\mathbf{J}_0}{\det\mathbf{J}}\,\mathbf{J}_0^{-1}\,\nabla_\xi M_k ,$$

where $\mathbf{J}_0$ is the Jacobian at the center of the element (Taylor, Beresford & Wilson 1976), as for the membrane of Section 3.1. Their integral over the $2\times2\times2$ Gauss points is zero for any shape, which is the condition for passing the patch test. The nine internal parameters are eliminated in the element. For a parallelepiped this equals the enhanced assumed strain element with nine parameters (Simo & Rifai 1990). Pure bending, with its anticlastic curvature, is exact with one element over the depth.

**6-node wedge.** Linear triangle times linear thickness, $3\times2$ integration points, with the mode $1-\zeta^2$ only. It bends correctly through its thickness and does not depend on the numbering of the triangle. In the plane of the triangle it has constant strain.

**Tetrahedra.** Four nodes with constant strain, or ten nodes, quadratic, with four integration points. The 4-node element gives a warning because it is much too stiff in bending.

**Stresses** are computed at the integration points, including the internal modes, and extrapolated to the nodes with the linear functions through these points. Nodal values are averaged over the elements of one material that meet at the node; there is no averaging across two materials. Principal and von Mises stresses are computed from the averaged components.

**Mass and loads.** Mass is consistent ($3\times3\times3$ points for hexahedra, conical product rules for the others, exact for straight edges) or lumped by row sums; the 10-node tetrahedron uses the scaled diagonal of Hinton, Rock & Zienkiewicz (1976). Body force and pressure use the consistent nodal forces $\int N_a\mathbf{b}\,\mathrm{d}V$ and $\int N_a\,p\,\mathbf{n}\,\mathrm{d}A$. Temperature is a free strain $\alpha\Delta T$ in all three directions.

**Geometric stiffness**, for buckling and second-order analysis: $\mathbf{K}^\sigma_{ab} = \int (\nabla N_a \cdot \boldsymbol\sigma\,\nabla N_b)\,\mathbf{I}\,\mathrm{d}V$, with the stresses at the integration points and the compatible shape functions only.

**Element shape.** The Jacobian is checked at the integration points. Elements given in the mirrored order are turned around, with a message. An element whose Jacobian changes sign is refused; one with a corner angle of 180° or more is accepted with a warning. Elements of the same shape and material share one set of matrices.

Verification: B97 (patch test on strongly distorted meshes, all four elements), B98 (bar under its own weight), B99 (pure bending), B100 (straight, curved and twisted beams of MacNeal and Harder 1985), B101 (thick cylinder at $\nu = 0.3$ and $0.4999$), B102 (frequencies with consistent and lumped mass), B103 (buckling about both axes, with Engesser's shear correction), B104 (temperature). Unit tests add six zero eigenvalues, independence of the numbering and of the global axes, load and mass resultants, face selection, two materials, a second-order column, and a member embedded in a solid against its closed form. Section 15.3 has the comparison with OpenSees.

### 3.7 Free meshes of tetrahedra

Sources: `src/fe/tet`, `src/fe/solid-mesh.ts`, `src/fe/tet10.ts`. Mesh Solid fills a closed surface with 10-node tetrahedra. The method is put together from published parts; no code of another mesher was used or consulted.

1. **Surface.** Equal vertices are joined, faces without area are taken out, and all faces are turned outward. The surface must then be closed, every edge must belong to two faces, no two faces may cut each other, and there must be one body (closed cavities inside are allowed). If not, it is refused and the places are named. Edges that turn by more than the given angle (30° by default) are sharp. They divide the surface into faces, flat or curved, which meet in curves and corners.
2. **Size.** The target edge length is the size asked for, reduced on curved faces (20 elements around a full circle, or *Curve Size*), where two sharp edges run close together, where the body is thin (*Through* elements over the thickness), and at places given by the user. It grows away from such places with a slope of 0.35.
3. **New surface triangles** of that size by splitting, joining and turning edges and moving vertices along the surface (Botsch & Kobbelt 2004). Corners stay, vertices of a sharp edge move only along it, and vertices of a flat face only in its plane. Flat faces and straight edges are therefore exact.
4. **Delaunay tetrahedra** of these vertices (Bowyer 1981; Watson 1981). The two geometric tests are evaluated in floating-point numbers with an error bound, and in exact integer arithmetic where the bound does not decide. Triangles of the surface that are missing are divided until all are there (Shewchuk 1998). The surface then separates inside from outside.
5. **Points inside** on a body-centered cubic lattice, in cubes that follow the target size (Labelle & Shewchuk 2007).
6. **Improvement** of flat elements by exchanging edges and faces and by moving vertices, as long as the worst element concerned gets better (Freitag & Ollivier-Gooch 1997; Klingner & Shewchuk 2007).
7. **Midside nodes** are put on the surface. An element must keep a positive Jacobian everywhere, not only at its integration points; the Bézier coefficients of the Jacobian decide (Johnen, Remacle & Geuzaine 2013). Where that fails the midside node goes back to the middle of the edge, and the number of such nodes is reported.

The same input gives the same mesh. The report gives the size, the smallest and largest angle between faces of an element, the aspect ratios and the volume against that of the surface. On boxes, cylinders, balls, pipes, plates with holes, brackets and I-beams the smallest angle was 27° to 30° and the volume agreed to $10^{-5}$ or better (ball: $1.5\times10^{-4}$). A wedge with an edge of 11° has no better element than that edge. A curved face given by flat facets is as accurate as these facets; Check Solid Surface and Mesh Solid say when they are coarse.

**Element.** The 10-node tetrahedron of Section 3.6 with four integration points. With straight edges the stiffness is exact. With curved edges it is not, and the patch test is then passed to about $10^{-5}$ of the stress instead of to rounding. In meshes of more than 3,000 elements the matrices are not stored but computed when they are needed.

**How accurate.** Displacements are within about 0.1 to 0.5 % at the default size. Stresses inside the body are within 1 to 3 %. The largest stress at the edge of a hole came out between 1 % below and 8 % above the value of the formula, at 20 to 40 elements around it; in the plate of B142 it converges to 3.04 (formula: 3.03) at 110 and more. A part of this is real, because the formulas are two-dimensional. For a stress that decides, run the mesh again with a smaller *Curve Size*.

Verification: B140 to B145 and B148, and `tests/solids-mesher.test.ts`, `tests/solids-results.test.ts`.

## 4 Loads

### 4.1 Load types

Source: `buildLoads` in `src/fe/system.ts`.

- **Nodal forces and moments**, in global axes.
- **Member loads** varying linearly from $\mathbf{w}_1$ to $\mathbf{w}_2$: global, local, or global per unit *projected* length (the intensity is multiplied by $\sin\varphi$, $\varphi$ being the angle between the member and the load direction). Equivalent nodal loads are $\int \mathbf{N}^{\mathsf T}\mathbf{w}\,\mathrm{d}x$ with the element's own (Timoshenko) shape functions, integrated by four-point Gauss quadrature, which is exact. On truss members transverse loads are simply shared between the two nodes.
- **Self-weight**: $\rho A g$ per unit length on line elements and $\rho t g$ per unit area on shells and $\rho g$ per unit volume in solids, times the user's direction vector (default $(0,0,-1)$). $g = 9.80665\ \mathrm{m/s^2}$.
- **Temperature** on line elements. A uniform change $\Delta T$ gives equivalent end forces $\mp EA\alpha\Delta T$. Gradients $g_z = \partial T/\partial z$ and $g_y$ give end moments $\mp E I_y \alpha g_z$ and $\pm E I_z \alpha g_y$ (the warmer face lengthens). Solids take a uniform change of temperature. Shell temperature loads are not implemented.
- **Pressure on shells**: along the element normal, or along a given direction per unit surface area, or per unit projected area. It is lumped to the nodes with the integral of each shape function (tributary areas), without consistent nodal moments. Pressure on a face of a solid body uses the consistent nodal forces of Section 3.6.
- **Mesh loads**: a pressure on a separate load mesh is converted to point loads at the mesh vertices (tributary areas), each applied to the nearest structural node.
- **Prescribed support displacements** enter the right-hand side as $-\mathbf{K}_{fc}\mathbf{u}_c$.
- **Cable pretension** $P_0$ and an unstressed-length factor $\lambda_0$ (unstressed length / drawn length) enter linear analyses as an initial force $P_0 + EA(1/\lambda_0 - 1)$.

Load cases are solved separately and combined linearly with the factors of each combination. With tension- or compression-only members superposition is not valid, and every case and combination is solved on its own (Section 5.3).

### 4.2 Equivalent lateral forces (ASCE 7, Section 12.8)

Source: `src/design/asce7.ts`, `src/fe/lateral.ts`. Used by the component ASCE 7 Seismic Load; the seismic weight $W$ of every level comes from the masses of the model (Section 7.1). The base shear is $V = C_sW$ with

$$C_s = \frac{S_{DS}}{R/I_e} \le \begin{cases}\dfrac{S_{D1}}{T\,(R/I_e)} & T \le T_L\\[2ex] \dfrac{S_{D1}T_L}{T^2\,(R/I_e)} & T > T_L\end{cases}, \qquad C_s \ge 0.044\,S_{DS}I_e \ge 0.01,$$

and, for $S_1 \ge 0.6\,g$, $C_s \ge 0.5S_1/(R/I_e)$ (ASCE 7-16 Eqs. 12.8-1 to 12.8-6). The approximate period is $T_a = C_th_n^x$ (Eq. 12.8-7, Table 12.8-2), and a computed period is limited to $C_uT_a$ (Table 12.8-1). The vertical distribution is

$$C_{vx} = \frac{w_xh_x^k}{\sum_i w_ih_i^k}, \qquad k = 1\ (T \le 0.5\ \mathrm{s}),\quad 2\ (T \ge 2.5\ \mathrm{s}),\quad\text{linear between}$$

(Eqs. 12.8-11 and 12.8-12). Accidental torsion is $M_{ta} = F_x\cdot0.05B\cdot A_x$ (Section 12.8.4.2). For ASCE 7-22 this is its two-period form ("Method 2"). Calculation sheets cite sections, not equation numbers, for 7-22, because some equations were renumbered and the text of the Standard was not available to check them.

Forces on a rigid floor are applied at its master node as a force and a moment, which is statically equivalent and therefore exact. The site coefficients of ASCE 7-16 are those of Tables 11.4-1 and 11.4-2 and Section 11.4.8 as in Supplement 3 (2021). The component Spectrum Scale Factor scales the forces of a response spectrum analysis to 100 % of $V$ (Section 12.9.1.4).

Verification: B50 (accidental torsion and $A_x$), B52 (period limit, $C_s$, $C_{vx}$ and story shears of a 4-story and an 8-story building in NIST TN 1863-1; all forces agree after rounding to 1 kip, the precision of the report).

### 4.3 Wind loads (ASCE 7, Chapter 27)

Source: `src/design/asce7.ts`, `src/fe/lateral.ts`. The component ASCE 7 Wind Load uses the directional procedure for rigid rectangular buildings. The velocity pressure exposure coefficient is $K_z = c\,(z/z_g)^{2/\alpha}$ for $z \ge 15$ ft, with

| Edition | $c$ | Exposure B: $\alpha$, $z_g$ | Exposure C | Exposure D |
|---|---|---|---|---|
| 7-16 | 2.01 | 7.0, 1,200 ft | 9.5, 900 ft | 11.5, 700 ft |
| 7-22 | 2.41 | 7.5, 3,280 ft | 9.8, 2,460 ft | 11.5, 1,935 ft |

In 7-16, $q_z = 0.00256\,K_zK_{zt}K_dK_eV^2$ (psf, mph; the factor is 0.613 in N/m² and m/s). In 7-22 the directionality factor is in the pressure instead: $p = qK_dGC_p - q_iK_d(GC_{pi})$. Wall coefficients: $C_p = 0.8$ windward; $-0.5$, $-0.3$, $-0.2$ leeward for $L/B \le 1$, $= 2$, $\ge 4$, linear between; $-0.7$ on side walls. The force on a floor is $B\int(p_w-p_l)\,\mathrm{d}z$ over the strip between the mid-heights of the stories, with the integral of $K_z$ in closed form, and at least 16 psf on the strip.

Load cases (Figure 27.3-8): 1, 100 %; 2, 75 % with $M_T = 0.75(P_W+P_L)Be$ and $e = \pm0.15B$; 3, 75 % in both directions; 4, 56.3 % in both directions with both torsions. The pressure follows $K_z$ continuously; the common hand method uses steps, so totals differ slightly from step tables. The minimum load is applied floor by floor, which is on the safe side of applying it as a separate load case.

Verification: B55 (integral of $K_z$ by Simpson's rule; $K_z$, $q_z$, wall pressures, base shear and moment against published examples). The largest error of B55, 0.5 %, comes from the rounding of the published values.

### 4.4 Prestressing tendons as loads

Source: `src/fe/tendon.ts`. A tendon $\mathbf{T}(s)$ with force $P$ and unit tangent $\mathbf{t}$ acts on the concrete with $+P\mathbf{t}$ at the first anchor, $-P\mathbf{t}$ at the last one, and $\mathrm{d}(P\mathbf{t})/\mathrm{d}s$ in between (radial pressure $P\kappa$ and friction $\mathrm{d}P/\mathrm{d}s$). On any stretch the resultant is $\Delta(P\mathbf{t})$ and its moment about $O$ is $\Delta[(\mathbf{T}-O)\times P\mathbf{t}]$. Each element gets the linear line load in local $y$ and $z$ and the uniform axial load that have exactly this resultant and moment, and each node gets the jump of $P\mathbf{t}$ there. The sum of all loads is therefore zero for every profile, and the section forces of the tendon at every node are exact:

$$N = -P\cos\theta, \qquad V = \pm P\sin\theta, \qquad M = -P\cos\theta\,e .$$

**Small angles.** By default the geometry is exact. The option *Small Angles* sets $\cos\theta = 1$, $\sin\theta = \tan\theta = e'$ and $\mathrm{d}s = \mathrm{d}x$, which gives the textbook load $w = 8Pa/L^2$ (Lin 1963). For $a/L = 1/40$ the slope at the anchor is 0.1, and the small-angle form overstates the axial force there by 0.5 % and the camber by 0.06 %.

**Profile.** Inner control points are low and high points in turn, with a level tangent. Between a low and a high point with the height difference $h$ and the distance $l$, two parabolas meet at the distance $\lambda$ from the high point with a common tangent; their heights are $h(l-\lambda)/l$ and $h\lambda/l$. $\lambda$ is $\beta$ times the distance between the points on both sides of the low point.

**Friction** (AASHTO LRFD 5.9.3.2.2b): $P = P_je^{-\varphi}$ with $\varphi = \mu\alpha + Kl$, where $\alpha = \int\kappa\,\mathrm{d}l$ in space plus all kinks, and $l$ is the length along the tendon. When both ends are jacked, the larger force governs.

**Anchorage slip** $\Delta$. With reverse friction, $P' = P_je^{\varphi-2\varphi_z}$ in the slip zone, whose end $z$ follows from

$$\int_0^{z}(P-P')\,\mathrm{d}l = \Delta\,E_pA_{ps} .$$

If the zone reaches a dead end, $P' = ce^{\varphi}$ with $c$ from the same condition over the whole length. If the zones of two jacked ends meet, the meeting point does not move: both slip conditions and the continuity of the force give the point and the two force levels.

**Elastic shortening** (share $f$): $\Delta\sigma = fE_p\,\overline{\varepsilon_c}$, with the mean concrete strain beside the tendon under the reduced force, $\varepsilon_c = \dfrac{P}{E_c}\left(\dfrac1A+\dfrac{e^2}{I}\right)$. Self-weight is not included in $\varepsilon_c$, which makes the loss a little larger. **Long-term losses** are a given lump sum.

**Secondary moment.** $M_2 = M - M_1$, with $M_1 = -P\cos\theta\,e$ from the tendon alone and $M$ from the frame analysis. It comes from the support reactions and is linear between supports. For a tendon raised or lowered over an inner support without a change of its shape in the spans, $M$ stays the same (linear transformation, Lin & Burns 1981).

**No geometric stiffness.** As external loads the tendon forces would act like a compression $P$. A tendon inside the member follows its deflection, so its tension cancels the geometric stiffness of that compression. The tendon loads carry a mark, and second-order, buckling, nonlinear (except with small displacements), pushover with P-Δ and staged analysis with P-Delta stop with an error when a chosen load set contains them.

Verification: B92 (load balancing, exact anchor components), B93 (friction, slip zones at one end, over the full length and overlapping, elongation), B94 (secondary moment, concordant tendon, linear transformation), B95 (profile with inflection points, harped tendon), B96 (elastic shortening, camber, equilibrium of all loads). Unit tests add tendons in space, on arches and along members drawn backward, and the friction factor (0.907) and slip length (94.37 ft) of an example in Caltrans Bridge Design Practice; the slip length agrees within 3 %, because the example takes friction as a straight line.

### 4.5 Loads on picked faces

Source: `src/fe/faces.ts`. Pick Solid Faces finds faces by a point (with all that continues the face without a sharp edge), a plane, a direction or a box. A pressure or traction $t$ gives the nodal forces $\int N_a\,\mathbf{t}\,\mathrm{d}A$, with six integration points per triangle. A total force $\mathbf F$ and moment $\mathbf M$ about the centroid $c$ of the faces become the traction

$$\mathbf t(\mathbf x) = \frac{\mathbf F}{A} + \boldsymbol\omega\times(\mathbf x-\mathbf c), \qquad \mathbf J\boldsymbol\omega = \mathbf M, \qquad \mathbf J = \int \left( r^2\mathbf I - \mathbf r\mathbf r^{\mathsf T}\right)\mathrm dA .$$

For a bar this is the stress of beam theory in tension and bending. In twist it is that of a round bar; in other sections the stress finds its own pattern within about one depth. A force given at another point brings its moment about $c$ with it.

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

Where more than a tenth of the nodes have at most two neighbors, as in members divided into elements, a fourth candidate eliminates those nodes first and orders the rest by the methods above (from version 0.25.1).

The factorization is $\mathbf{K} = \mathbf{L}\mathbf{D}\mathbf{L}^{\mathsf T}$ without pivoting. From version 0.6 it is **supernodal** (`src/fe/supernodal.ts`): consecutive columns whose patterns below the diagonal are the same (at least the free DOFs of one node, and whole chains of nodes near the top of the elimination tree; Liu, Ng and Peyton 1993) form a supernode, stored as one dense, row-major panel. Each panel is factorized in blocks of 48 columns (dense $\mathbf{L}\mathbf{D}\mathbf{L}^{\mathsf T}$ of the diagonal block, then a triangular solve for the rows below), and its contribution $\mathbf{L}_b\mathbf{D}\mathbf{L}_b^{\mathsf T}$ is subtracted from the panels of the later supernodes that own those rows (right-looking; Ng and Peyton 1993). The columns are eliminated in exactly the order of the up-looking factorization of versions 0.1 to 0.5 (Davis 2005), which is kept in `src/fe/sparse.ts` as the reference, so the pivots, the zero-pivot test and the inertia are the same; only the order of the additions differs.

The numeric part runs in **WebAssembly** with 128-bit SIMD (`src/fe/kernel/kernel.c`, compiled with Clang); the same steps in TypeScript serve as a fallback if WebAssembly cannot be loaded or the factor does not fit in its memory, and the reference factorization can also be chosen (Solver menu). All three are run on every benchmark and on the 55 random models of the cross-check. WebAssembly memory is 32-bit, so a factor can use at most 4 GB. All load cases reuse one factorization.

**Multifrontal kernel** (from version 0.16). The WebAssembly kernel is multifrontal (Duff and Reid 1983; Liu 1992). Each group of columns with nearly the same pattern (a relaxed supernode, Ashcraft and Grimes 1989) is a *front*: a dense matrix over its own $c$ equations (1) and the $m$ later equations they are coupled to (2). A front collects its entries of $\mathbf{K}$ and the update matrices of its children, then

$$\mathbf{F}_{11} = \mathbf{L}_{11}\mathbf{D}\mathbf{L}_{11}^{\mathsf T},\qquad \mathbf{L}_{21} = \mathbf{F}_{21}\mathbf{L}_{11}^{-\mathsf T}\mathbf{D}^{-1},\qquad \mathbf{U} = \mathbf{F}_{22}-\mathbf{L}_{21}\mathbf{D}\mathbf{L}_{21}^{\mathsf T},$$

and $\mathbf{U}$ goes to the parent front. There is no pivoting; zero pivots and the inertia are found as before.

**Several processor cores.** Analyses that do not depend on each other run side by side. Within one analysis, the load sets of second-order, nonlinear and tension- or compression-only analyses are shared, and so is the factorization of a large matrix: subtrees of the elimination tree need nothing from outside and are dealt out to the workers (Geist and Ng 1989), and each large front near the top is divided by block columns over a group of workers. Every entry of a front receives the same operations in the same order whichever worker holds it, so **the results are the same to the last bit for any number of cores**. Work is shared only when the predicted gain is larger than the cost: a factorization from about 1 to 2.5 Gflop. On two cores the factorization alone ran 1.6 to 1.8 times as fast, whole analyses in Chrome 1.2 to 1.6 times. The first large solve gains little, because the workers have to start. On a desktop with 10 cores (Chrome), whole static analyses with 6 to 10 cores ran 1.6 to 1.9 times as fast for models of 48,600 to 194,400 equations, and 2.6 to 2.9 times for a building with 105,840 equations (12.0 s on one core, 4.1 s on eight). More than 6 to 8 cores brought no further gain. The results were the same to the last bit. Modal, buckling, spectrum and time history analyses share only their factorization; the pushover shares nothing.

$\mathbf{L}\mathbf{D}\mathbf{L}^{\mathsf T}$ is used instead of Cholesky so that indefinite matrices can be factorized and the number of negative pivots is available (Sylvester's law of inertia); the second-order and nonlinear analyses use it as a stability check.

**Singularity.** A pivot smaller than $10^{-12}$ times the original diagonal entry is treated as zero. The factorization then continues with a stiff artificial pivot so that all such pivots are found in one pass, and the analysis stops with a message naming the node and direction of each unrestrained motion.

**Other checks before solving** (`checkModel` in `src/fe/analysis.ts`): no elements, no supports, zero-length elements, degenerate shells, non-positive material or section properties, duplicate elements (warning), and separate parts of the model without any support.

**Equilibrium check.** After each solution the residual $\mathbf{r} = \sum_e \mathbf{B}_e^{\mathsf T}\mathbf{q}_e - \mathbf{P}$ is formed from the element end forces. Its values at supported degrees of freedom are the reactions. The sum of reactions is compared with the sum of applied loads, and the error is reported with every result, as an absolute force and relative to the total load.

### 5.3 Tension-only, compression-only and cable members

These are solved by an active-set iteration: solve; compute the axial force each such member would carry; switch off (stiffness factor $10^{-9}$) the members whose force has the wrong sign and switch on those that would now be loaded correctly; repeat until the set does not change (at most 60 iterations). Slack members carry no pretension. Section 6.1 describes the same procedure for second-order analysis.

### 5.4 Rigid diaphragms

Source: `src/fe/constraints.ts`. All nodes of a rigid floor move together in plan. With the master node $m$, a floor node $s$ at the offset $\mathbf{d} = (d_x, d_y)$ from it, and the rotation $\psi$ of the floor about $Z$,

$$u_{x,s} = u_{x,m} - d_y\psi, \qquad u_{y,s} = u_{y,m} + d_x\psi, \qquad \theta_{z,s} = \psi .$$

The constraint is eliminated exactly from the equations, $\mathbf{K}' = \mathbf{T}^{\mathsf T}\mathbf{K}\mathbf{T}$ and $\mathbf{f}' = \mathbf{T}^{\mathsf T}\mathbf{f}$; there is no stiff spring and no penalty factor. All matrices (elastic, geometric, mass, tangent) pass through the same $\mathbf{T}$, so the floor is rigid in every analysis. The nodes still move up and down and tilt freely. Members and shells that lie within a floor add nothing to its motion in plan, so a floor that nothing holds is found and reported. Supports may hold a floor in its plane; their reactions are recovered from the balance of the floor.

**Geometric stiffness of the floor.** A floor node moves on a circle about the master, $\mathrm{d}^2(u_x, u_y)/\mathrm{d}\psi^2 = -(d_x, d_y)$. With $\mathbf{r}$ the internal minus the external force at the floor nodes, the second derivative of the potential energy with respect to $\psi$ is

$$k_\psi = -\sum\left(r_xd_x + r_yd_y\right).$$

It is added in second-order, buckling and pushover (P-Δ) analysis and in the tangent of the nonlinear analysis. It is the counterpart of the axial force in flexible floor beams, which a rigid floor takes out of the beams. Two opposite forces $F$ at the distance $d$ that press a floor together make it buckle at $Fd = k_\theta$ (B54).

**Large rotations.** In the analysis of Section 8.1 the constraint is rewritten for the present angle $\psi$ before every evaluation: with $\mathbf{D} = \mathbf{R}(\psi)\,\mathbf{d}$,

$$u_{x,s} = u_{x,m} + D_x - d_x, \qquad u_{y,s} = u_{y,m} + D_y - d_y,$$

with the coefficients $-D_y$ and $D_x$, and $k_\psi$ with $\mathbf{D}$ in place of $\mathbf{d}$. This is exact for any $\psi$ (B53 turns a floor by 60°). A floor turns by at most 0.5 rad per iteration.

Verification: B47 to B51 and B56 with rigid floors in static, modal and spectrum analysis; B51 (P-Δ amplification $1/(1-\theta)$ through the floor); B53; B54.

### 5.5 Members and shells that continue into a solid

Source: `src/fe/faces.ts`. Solids have no rotations, so a member that ends on one is hinged there unless it is connected. Connect To Solid joins its end node $r$ to picked faces:

- **Distributing.** The end moves with the mean displacement and the mean rotation of the faces, $\boldsymbol\theta = \mathbf J^{-1}\sum_i \mathbf b_i\times\mathbf u_i$ and $\mathbf u_r = \sum_i w_i\mathbf u_i/A + \boldsymbol\theta\times(\mathbf x_r-\mathbf c)$ with $w_i = \int N_i\,\mathrm dA$ and $\mathbf b_i = \int N_i\,\mathbf r\,\mathrm dA$. These are the movements that do work with the traction of Section 4.5, so that traction is what the solid receives. Nothing is stiffened.
- **Rigid.** Every node of the faces follows the end as one rigid piece, $\mathbf u_i = \mathbf u_r + \boldsymbol\theta\times(\mathbf x_i-\mathbf x_r)$. The faces cannot widen or warp.
- **Shell edge** (Connect Shell To Solid). The nodes of the solid within half the thickness of the shell follow the displacement and the rotation of the edge, which is interpolated between its nodes.

All are exact constraints, eliminated as in Section 5.4, not stiff springs. Reactions of a support at a reference point are recovered from the balance of the faces. Linear static, second-order, buckling, modal, response spectrum, time history and elastic-plastic analysis take them; the others refuse. A cantilever that is a solid for a third of its length and a beam for the rest agrees with one beam to 0.01 % in deflection and 0.6 % in twist (B145). A column whose free part is one beam element is divided for buckling (Section 6.4) and then agrees with Engesser's load within 0.6 %. A strip that is half shell and half solid bends like one strip within 0.1 %.

### 5.6 Solution of large solid meshes by iteration

Sources: `src/fe/multigrid.ts`, `src/fe/solid-solver.ts`. Above 60,000 equations, models with 10-node tetrahedra are solved by conjugate gradients instead of by factorization. Solid Solver sets either method. The preconditioner has two levels: a symmetric pair of Gauss–Seidel sweeps over all equations, and between them a correction on the corner nodes alone, whose matrix is factored. The iteration stops when the unbalanced force is $10^{-10}$ of the load and the result states the number of iterations and the residual that was reached. If it is not reached in 800 iterations the analysis stops with an error. Beams, shells and reference nodes belong to both levels. Natural frequencies and buckling loads are found with the block method of Knyazev (2001) and the same preconditioner.

Measured in Node.js on two shared cores, a bracket with a fixed face and pressure, linear static:

| Elements | Free equations | Factorization: time, memory | Iteration: time, memory |
|---|---|---|---|
| 8,500 | 39,500 | 3.9 s, 0.5 GB | |
| 18,600 | 84,000 | 7.9 s, 0.9 GB | 5.2 s, 0.4 GB |
| 28,000 | 126,000 | 30 s, 1.4 GB | 7.9 s, 0.5 GB |
| 65,800 | 283,000 | | 19 s, 1.0 GB |
| 94,300 | 404,000 | | 28 s, 1.2 GB |

Times vary by a factor of two with the load of the machine. Making the mesh took 3 to 12 s for 34,000 to 94,000 elements. The mesher stops at 60,000 elements unless *Limit* is raised, at most to 150,000. Other analyses of the same bracket, with other programs running: six frequencies took 24 s at 39,500 equations and 59 s at 84,000, and an elastic-plastic analysis with 5 load steps and 21 iterations 41 s and 90 s (1.3 GB). None of this was measured in a browser.

## 6 Second-order analysis and buckling

Source: `solveSecondOrder`, `solveBuckling`, `subspaceIteration` in `src/fe/analysis.ts`.

### 6.1 Second-order analysis

For each load set,

$$\left[\mathbf{K} + \mathbf{K}_g(\mathbf{N}^{(i)})\right]\mathbf{u}^{(i+1)} = \mathbf{P},$$

starting from the linear solution, with $\mathbf{N}^{(i)}$ the member axial forces, the shell membrane forces and the stresses of solids of the previous iterate, until $\lVert\mathbf{u}^{(i+1)}-\mathbf{u}^{(i)}\rVert \le 10^{-8}\lVert\mathbf{u}^{(i+1)}\rVert$. Because $\mathbf{K}_g$ is the consistent matrix it represents both the sway effect (P-Δ) and the member-curvature effect (P-δ); the latter needs a few elements per member, which the program makes itself (Section 6.4; benchmark B20 uses 8 and matches the exact beam-column solution to $3\times10^{-5}$ %). Member end forces and the reactions of shells and solids include the part of $\mathbf{K}_g\mathbf{u}$. If the tangent matrix is not positive definite the load set is at or above the elastic critical load and the analysis says so.

**Tension-only, compression-only and cable members.** Each load set finds its own set of active members, as in the static analysis (Section 5.3): the second-order iteration runs for a given set, then the sign of every one-way member is checked, slack members are taken out, and the solution is repeated until the set does not change (at most 60 passes). A test with an X-braced bay compares the result with the model without the slack diagonal. The direct analysis method (Section 11.3) uses the same procedure.

### 6.2 Section moments inside elements

In a second-order analysis the end forces of an element are in equilibrium on its deflected shape. The section moments inside it are therefore

$$M_y(x) = M_{y,lin}(x) + N\,[w(x) - w(0)], \qquad M_z(x) = M_{z,lin}(x) + N\,[v(x) - v(0)],$$

with $M_{lin}$ from the end forces and the distributed load (Section 9), and $N$ positive in tension. Single elements with released ends keep a small moment at the hinge, because their geometric stiffness is condensed with the elastic shape: in a strongly compressed beam 4 % of the span moment with one element, 1 % with two, 0.15 % with four. Benchmark B77 compares the moments along a member with the exact beam-column and with the printed values of AISC 360-22 Commentary Figure C-C2.2.

In a pushover with P-Δ (Section 8.2) the gravity stage is first-order, and the geometric stiffness of the gravity forces $N_g$ acts during the push. There the added term is $N_g$ times the change of deflection since the start of the push.

Versions before 0.16.0 left these terms out; see [known issues](known-issues.md).

### 6.3 Linear buckling

A linear static solution for the reference load set gives $\mathbf{N}_{ref}$; then

$$\left[\mathbf{K} + \lambda\,\mathbf{K}_g(\mathbf{N}_{ref})\right]\boldsymbol\phi = \mathbf{0}.$$

The smallest positive $\lambda$ are found by subspace iteration (Bathe 1996, section 11.6) on $\mathbf{K}^{-1}(-\mathbf{K}_g)$, with a block of $\min(2p, p+8)$ vectors, Gram–Schmidt orthonormalization and an exact solution of the projected problem (Cholesky reduction and Jacobi rotations), until the first $p$ eigenvalues change by less than $10^{-10}$ relative. Tension-only, compression-only and cable members act as ordinary two-way bars here, with a message, because the eigenvalue problem is linear.

**Members in tension** give negative eigenvalues, which slow the iteration down and can hide a positive one. The result is checked by Sylvester's law of inertia: the number of negative pivots of $\mathbf{K}+s\mathbf{K}_g$ is the number of factors in $0<\lambda<s$. If the check fails, the shifted problem $(\mathbf{K}+s\mathbf{K}_g)\boldsymbol\phi = \mu\,\mathbf{K}\boldsymbol\phi$ with $\mu = 1-s/\lambda$ and $0<s<\lambda_1$ is solved, whose eigenvalues are all positive and whose smallest ones belong to the smallest buckling factors (Grimes, Lewis and Simon 1994).


### 6.4 Members with an axial force are divided

Source: `src/fe/refine.ts`. $\mathbf{k}_g$ belongs to a cubic deflection. With one element a pinned column buckles at $12EI/L^2$, 21.6 % above $\pi^2EI/L^2$, and a fixed-fixed one not at all. With $r = |N|L_e^2/(\pi^2EI_{min})$, the axial force over the Euler load of one element of length $L_e$, the relative error of the buckling load is close to $(\pi^2r)^2/720$. Inside an element the moments are those of first-order theory plus the axial force times the chord offset, so the part from the curvature of the element is missing. Before a buckling, second-order or nonlinear analysis the frame elements are therefore divided into equal pieces, at most 32 per element, and only as many as the error asks for. This concerns compression and tension: tension reduces the moment, and a tie that holds a column is too stiff as one element, which made buckling loads up to 10 % too high.

- *Buckling.* $r \le 0.085$ in each piece at the first buckling factor and $r \le 0.27$ at the highest one that is asked for (errors of about 0.1 % and 1 %). It runs first with the drawn elements, whose factors are never too low, then with the divided ones, and again if a factor still asks for more pieces.
- *Second-order.* $r \le 0.085$ in each piece for the stiffness. For the moments, a member of ratio $r$ in $k$ pieces misses a share of about $r/k^4$ of the moment from its own load; $k$ is chosen for 0.2 %. A member with $r<0.002$ stays whole.
- *Nonlinear.* The elements have no geometric stiffness of their own and their error is close to $\pi^2r/12$; the limit is $r \le 0.002$. After the analysis its own result is looked at, because a linear analysis does not show the tension of a beam between fixed supports, nor large rotations. Elements whose slope changes by more than 0.7 rad are divided. So are elements that bow out by $\delta$ between their ends with $(\delta/i)^2/4 > 0.01$: a straight element does not stretch when it bows, and the tension from that is then missing. The analysis is repeated until nothing more is asked for, except with Arc Length, where a message says what is too coarse. If the repeated analysis does not reach the full load, or finds an unstable equilibrium (a beam without lateral support that would buckle sideways), the result is an error. At 85 % of the buckling load and above, moments are up to 2 % too small. More than 32 pieces are not made; a message says where that is not enough.
- *Axial force that changes along a member*, such as self-weight or a load along a column. Each piece carries the mean force. With $d = |\Delta N|L^2/(\pi^2EI_{min})$ the error is about $d/(2k^2)$; $k$ is chosen for 0.3 %. A cantilever that buckles under a load along its axis (exact: $7.837\,EI/L^2$) gets twelve pieces.
- $N$ comes from a linear static analysis. A member that is drawn as several elements needs the pieces together, so a mesh that is already fine does not change.

The nodes inside members are eliminated first in the factorization (Section 5.2). They add no fill there, so that a frame of 3,000 members with three times as many equations takes about a third longer in second-order analysis and about twice as long in buckling analysis, which solves the problem twice.

The results are given for the nodes and elements of the model. End forces are those of the outer pieces; forces and deflections inside a member, and mode shapes, are read from the pieces. Nodal quantities such as *Max Displacement* refer to the nodes of the model. A note says how many elements were divided. If more than 40,000 elements would be added, the rest stay whole and a warning says that their buckling load may be too high and their moments wrong. Truss bars have no bending; a warning names those that reach their own Euler load before the structure buckles. Fiber elements of Nonlinear Static and Nonlinear Time History (Section 8) are not divided, because their result depends on their length. Staged Construction and Pushover Analysis do not divide members either; both warn when that matters. Benchmarks B115, B116, B118, B120 and B121.

### 6.5 Buckling with twist and warping

Source: `src/stability/`. Used by the option "Warping and Twist" of Buckling Analysis (`frame.ts`) and by the components Member Buckling and Member Buckling From Result (`member.ts`). All results are elastic critical loads of a perfect structure, not design strengths.

**Section constants** (`thinwall.ts`). The sectorial coordinate $\omega$ is the longitudinal displacement for a unit rate of twist, $U = -\omega\varphi'$ (Vlasov 1961). On the middle line of a plate $\mathrm{d}\omega/\mathrm{d}s = \rho$, its distance from the shear center, less the flow of a closed cell, $2A_m/(t\oint\mathrm{d}s/t)$. Through the thickness $\omega$ changes by $n\,s$, with $s$ measured from the foot of the perpendicular. This part is the only warping of angles, tees and cruciforms; it gives $b^3t^3/36$ for a plate that ends at the shear center. The shear center $(y_s, z_s)$, measured from the centroid, makes $\int\omega y\,\mathrm{d}A = \int\omega z\,\mathrm{d}A = 0$, and $C_w = \int\omega^2\,\mathrm{d}A$ with $\int\omega\,\mathrm{d}A = 0$. AISC shapes take $A$, $I$, $J$, $C_w$ and, for channels and tees, the shear center from the table; what the table does not give comes from sharp-cornered plates. The integrals $P_y = \int y\,r^2\mathrm{d}A$ and $P_z = \int z\,r^2\mathrm{d}A$, with $r$ the distance from the shear center, give for principal axes

$$\beta_y = \frac{P_z}{I_y} = \frac1{I_y}\int z\,(y^2+z^2)\,\mathrm{d}A - 2z_s, \qquad \beta_z = \frac{P_y}{I_z}, \qquad r_0^2 = \frac{I_y+I_z}{A}+y_s^2+z_s^2 .$$

**Element** (`element.ts`). Seven freedoms per node: the six of Section 1 and the rate of twist $\chi = \varphi'$. With $v$, $w$ the displacements of the shear center and cubic shape functions for $v$, $w$ and $\varphi$, the elastic energy adds $\tfrac12\int(GJ\varphi'^2 + EC_w\varphi''^2)\,\mathrm{d}x$ to bending, and the stresses of the state before buckling give

$$\Pi_g = \tfrac12\int_0^L\Big[N(v'^2+w'^2) + 2Nz_sv'\varphi' - 2Ny_sw'\varphi' + K\varphi'^2 - 2M_yv''\varphi + 2M_zw''\varphi + T(w'v''-v'w'') + q_z(z_q-z_s)\varphi^2\Big]\mathrm{d}x,$$

$$K = \int\sigma r^2\,\mathrm{d}A = Nr_0^2 - M_y\beta_y - M_z\beta_z \quad\text{(principal axes)} .$$

$N$ is positive in tension; $M_y$, $M_z$ and $T$ have the signs of Section 9 ($M_y>0$: tension at $-z$), so $\int\sigma z\,\mathrm{d}A = -M_y$. The load $q_z$ is positive along $+z$ and acts at the height $z_q$; a downward load above the shear center makes the last term negative. Shear stresses do no work on the second-order strains of a section that keeps its shape. For $N$ alone this is the flexural-torsional theory of Timoshenko and Gere (1961); for $M_y$ alone in a beam with fork ends it gives $M_{cr} = \frac{\pi}{L}\sqrt{EI_zGJ+(\pi E/L)^2I_zC_w}$.

**Joints of a space frame.** Joints turn by a rotation vector $\boldsymbol\theta$. To second order the slopes of an element are then $v' = \theta_z+\tfrac12\theta_x\theta_y$ and $-w' = \theta_y-\tfrac12\theta_x\theta_z$, and the shear center beside a node at the centroid moves by $-\tfrac12(y_s,z_s)\varphi^2$. The forces $Q_y, Q_z$ and moments $M_y^e, M_z^e$ acting on each element end do work on both:

$$\Delta\Pi_g = \sum_{ends}\left[\tfrac12M_z^e\theta_x\theta_y - \tfrac12M_y^e\theta_x\theta_z - \tfrac12(Q_yy_s+Q_zz_s)\theta_x^2\right].$$

In a straight line of elements these terms cancel. At a corner they keep the joint in equilibrium in its turned position (Argyris et al. 1979; Yang & Kuo 1994). Two checks: a rigid rotation of a loaded element does no work, to round-off, for unsymmetric sections with all six resultants; and the right-angled frame of benchmark B133 buckles at $\pm(\pi/L)\sqrt{EI\,GJ}$. External moments applied to joints are semitangential.

**Whole models.** Frame members are divided into at least 8 pieces, and into more where the axial force asks for it by the rule of Section 6.4. The state before buckling is that of Linear Static; loads are taken in the plane through the shear center, so they do not twist a channel before it buckles; a warning says so where the load would twist the section. Self-weight acts at the centroid. The rate of twist is continuous from a member to the next one in line with parallel section axes. Every other end is free to warp, or held if the input says so. A released end gets a freedom of its own, so nothing is condensed. Trusses, shells, solids, springs, links, rigid floors and supports take part as in Section 6.3.

**Place of the loads.** A load that acts at the point $(y_q, z_q)$ of the section adds $\tfrac12[q_y(y_q-y_s)+q_z(z_q-z_s)]\varphi^2$ per unit length. A force $\mathbf{F}$ on a node would act at the centroid, because the nodes lie there. It gets the term $\tfrac12(F_yy_q+F_zz_q)\varphi^2$, with $\varphi$ the rotation of the joint about the axis of the member. Together with the terms $-\tfrac12(Q_yy_s+Q_zz_s)\theta_x^2$ above, whose forces $\mathbf{Q}$ add up to $\mathbf{F}$, this is the same as for a distributed load, in every position of the member and for every direction of the force. *Load Height* 0 is the shear center. On a member that is not steeper than 60°, 1 is the top: the height is measured along the local axis that is closer to the vertical, and the part of the load along the other axis acts at the shear center. On a steeper member, 1 is the side that the load pushes on.

At a joint of several members, the load acts on the one that takes it up. This is read from the end forces before buckling: a member (or two in line) that passes on 90 % or more of the force carries it. A column takes a vertical load along its axis, so nothing is added. Where several members share the load, each gets the full term about its own axis if that lowers the factor, and a warning names them: no choice of one member gives a lower factor. Where shells, springs or trusses take the load up, it stays on the axis of the joint, with a warning. `tests/stability-loads.test.ts` compares forces on nodes with the same forces spread over 20 mm (within $2\times10^{-4}$) and with a Ritz solution (within 0.2 %) for level, standing and inclined members and both load directions.

**Bending about the weaker axis.** With $I_1$ for the axis of bending and $I_2$ for the other one, the curvature before buckling, which linear theory leaves out, raises the critical uniform moment by about $1/\sqrt{1-I_2/I_1}$. For $I_1 \le I_2$ there is no lateral-torsional buckling. The factor that linear theory still gives is then named as such, and no $M_{cr}$ is stated.

**Sections that are not known.** A generic section has no warping constant unless it is typed. If such a member twists in the first mode, the analysis stops and asks for it; otherwise a warning remains for the higher modes.

**One member.** Supports and braces hold vertical movement, sideways movement at a given height, twist, the two rotations and warping separately, rigidly or with springs. The moments of a typed beam are those of beam theory over its supports. The reaction of a support that lets the member twist acts at the bottom of the section. Member Buckling From Result reads the forces of a case along a straight line of elements and includes $M_z$; the rest of the frame acts only through these forces and what the user says the joints hold.

**Eigenvalues.** The largest eigenvalues $1/\lambda$ of $-\mathbf{K}^{-1}\mathbf{K}_g$ come from the Lanczos method with full reorthogonalization. The number of negative pivots of $\mathbf{K}+s\mathbf{K}_g$ then proves that no factor below the last one is missing; if one is, the shifted problem of Section 6.3 is solved.

**Names of the modes** follow from the strain energy of the mode: twist below 0.5 % is bending, above 99.5 % torsional buckling. In between it is lateral-torsional where moments do most of the work, flexural-torsional where the axial force does. The comparison with AISC 360-22 uses F2-4 in the form with $C_w$, $C_b$ of F1-1 and the $E$ and $G$ of the material. The *equivalent* $C_b$ is $M_{cr}$ of the analysis over the critical uniform moment of the governing unbraced length.

Verification: B130 to B133; `tests/stability-member.test.ts` integrates the differential equations of the theory with a Runge–Kutta method for uniform, single, off-center, gradient and cantilever loads at three heights (agreement to $5\times10^{-5}$), and compares with published approximations for cantilevers (within 3 to 5 %); `tests/stability-frame.test.ts` compares a beam with unequal flanges with a model of shells (within 3 %).

### 6.6 Buckling of thin-walled sections by finite strips

Source: `src/stability/strip.ts`, component Section Buckling. The member is cut into strips along its length (Cheung 1976; Bradford & Hancock 1984). Across a strip the in-plane displacements $U$ and $V$ are linear and the deflection $W$ is cubic; along the half-wavelength $a$, $U$ and $W$ follow $\sin(\pi x/a)$ and $V$ follows $\cos(\pi x/a)$: the ends are simply supported and free to warp. With $k=\pi/a$, $D=Et^3/[12(1-\nu^2)]$ and the compression $\sigma$, linear across the strip, the energies per $a/2$ are

$$t\!\int\!\Big[\tfrac{E}{1-\nu^2}(U'^2+k^2V^2-2\nu kU'V)+G(kU+V')^2\Big]\mathrm{d}s + D\!\int\!\big[W''^2+k^4W^2-2\nu k^2WW''+2(1-\nu)k^2W'^2\big]\mathrm{d}s \;=\; \lambda\, t\!\int\!\sigma k^2(U^2+V^2+W^2)\,\mathrm{d}s .$$

The lowest $\lambda$ over $a$ is the signature curve. A minimum is *local* if the fold lines move by less than 15 % of the largest movement, *global* if the section moves as a rigid body (less than 3 % of the squared movement is left), and *distortional* otherwise. This is a judgment of the shape of the mode, not a constrained finite strip analysis, and modes near the limits can be named either way. Corners are sharp.

Verification (`tests/stability-strip.test.ts`): plates with supported, clamped and free edges ($k$ = 4.00, 6.97, 5.41, 1.28, 0.425, 23.9 in bending, 39.6 clamped in bending), a square tube ($k$ = 4), and the thin-walled beam at long half-wavelengths for six sections in compression and bending (within 3 %).

### 6.7 Buckling of plates and shells

The Buckling Analysis of Section 6.3 covers plates and shells. With 16 elements across the width, $k$ of a simply supported plate is 0.5 % high in compression, 1.7 % in bending and 3.1 % in shear (benchmark B134); with 24 it is 0.2, 0.6 and 1.2 %. The membrane force is constant in each element, so gradients need the finer mesh. An axially loaded cylinder ($R/t$ = 50, $L/R$ = 1) reaches 1.007 of $0.605Et/R$ with 48 × 20 elements. The component Plate Buckling Factor turns a result into the critical stress and $k$ of $\sigma_{cr} = k\,\pi^2E/[12(1-\nu^2)]\,(t/b)^2$. Its reference for shear, $k = 5.34+4(b/a)^2$, is an approximation that is up to 4 % low near $a/b$ = 2.

Real shells buckle far below the value of a perfect cylinder, and plates carry load after buckling. Neither is covered. If curved shells do more than half of the work of the stresses before buckling in the first mode, the result says that a knockdown factor is needed. Shells count as curved where the normal turns by 0.3° to 40° from one element to the next. No factor is proposed.

### 6.8 Limits of linear buckling that the program looks for

Source: `src/stability/checks.ts`. These checks follow every Buckling Analysis. They add messages and change no result.

**Deflections before buckling.** Linear buckling keeps the geometry of the unloaded structure. A shallow truss or arch flattens under the load and snaps through earlier. With the energy $\tfrac{EA}{2L}(e+\tfrac12L\theta^2)^2$ of a line element ($e$ elongation, $\theta$ chord rotation), the state $\rho\lambda_1\mathbf{u}_1$ adds to the stiffness of a mode

$$a = \frac{\sum 2EA\,e_\phi\,\boldsymbol\theta_u\!\cdot\!\boldsymbol\theta_\phi}{\boldsymbol\phi^{\mathsf T}\mathbf{K}\boldsymbol\phi}, \qquad b = \frac{\sum N_2L\,\theta_\phi^2}{\boldsymbol\phi^{\mathsf T}\mathbf{K}\boldsymbol\phi}, \qquad 1-\rho\frac{\lambda_1}{\lambda_i}+a\rho+b\rho^2 = 0 .$$

$N_2$ is the axial force of second order, from one more solution with the factorized $\mathbf{K}$. The smallest root $\rho$ over the calculated modes estimates the limit load over $\lambda_1$ (the first step of Koiter's analysis of a nonlinear state before buckling). Below 0.9 a warning points to Nonlinear Analysis with Arc Length. A shallow truss of two bars has $\rho = 0.30$; its limit point is at 0.19. A pinned arch of 10 m span and 0.1 × 0.1 m section under a central load has $\rho$ = 0.88 at a rise of 0.2 m and 0.96 at 0.4 m; the nonlinear analysis with a sideways load of 0.1 % gives 0.81 and 0.89. So $\rho$ is a sign and not a replacement for the nonlinear analysis, and it can be too high. Columns and portal frames have $\rho$ near 1. The warning is left out where yielding comes at less than half of the estimated load, as in ordinary trusses of bars, whose elastic factors are in the hundreds or more. Shells and solids are not looked at.

**Yielding.** Where the first factor is above the one at which $|N|/A+|M_y|/W_y+|M_z|/W_z$ first reaches the strength of the material, a note in *Info* gives both factors. Member Buckling warns with $M_{cr}$ and the yield moment.

**Braces on the flange in tension.** Member Buckling solves the member again without them and warns if they raise the factor by less than 25 %.

## 7 Dynamics

### 7.1 Mass and modal analysis

$\mathbf{K}\boldsymbol\phi = \omega^2\mathbf{M}\boldsymbol\phi$ is solved by the same subspace iteration. Frequencies are reported in Hz ($f = \omega/2\pi$) with the periods. Mode shapes are scaled to a largest translation of one. The mass comes from the density of the elements, from point masses (Section 2.4) and from a mass source.

**Mass source** (`src/fe/mass.ts`). Loads become mass: at every node $m = \sum_i f_i\,(\text{downward load of case } i)/g$, with a factor $f_i$ for each named load case. The mass of the elements is added unless it is switched off, which is needed when one of the cases already contains the self-weight.

**Shift of floor masses** (accidental torsion in dynamic analysis). Moving the mass of a rigid floor by $\mathbf{e} = (e_x, e_y)$ adds, at the master node,

$$\Delta M(u_x,\psi) = -\sum m\,e_y, \qquad \Delta M(u_y,\psi) = \sum m\,e_x, \qquad \Delta M(\psi,\psi) = \sum m\left[(d_x+e_x)^2 + (d_y+e_y)^2 - d_x^2 - d_y^2\right].$$

Where masses at single nodes are needed (mass patterns, seismic weight), they are read from the lumped mass matrix of the same model without the rigid floors.

Verification: B18 and B19 (modes of beams), B33 (point masses), B47 (eccentric rigid floor: coupled periods, effective mass, mass source), B48 (all periods of a five-story shear building), B102 (solids).

### 7.2 Response spectrum analysis

Source: `solveSpectrum` in `src/fe/dynamics.ts`. Not a code-compliant seismic design check.

The lowest $p$ modes are found as in Section 7.1. With $\mathbf{r}$ the rigid-body unit translation in the direction of the ground motion (in the axes of each node), the ground motion loads the free nodes with $-\mathbf{q}\,a_g$, where

$$\mathbf{q} = \mathbf{M}_{ff}\mathbf{r}_f+\mathbf{M}_{fs}\mathbf{r}_s .$$

The second part is the mass that a consistent mass matrix puts between the free nodes $f$ and the supported nodes $s$ (Chopra 2017, structures under support excitation). It is zero for lumped masses. Each mode has the participation factor and effective mass

$$\Gamma_n = \frac{\boldsymbol\phi_n^{\mathsf T}\mathbf{q}}{\boldsymbol\phi_n^{\mathsf T}\mathbf{M}\boldsymbol\phi_n}, \qquad M_n^* = \frac{(\boldsymbol\phi_n^{\mathsf T}\mathbf{q})^2}{\boldsymbol\phi_n^{\mathsf T}\mathbf{M}\boldsymbol\phi_n},$$

and the peak modal response is the static response to the displacements $\mathbf{u}_n = \Gamma_n\boldsymbol\phi_n A_n/\omega_n^2$, with $A_n = S_a(T_n)\,g$ times an optional scale factor; its base shear is the sum of the elastic support forces, $V_n = \Gamma_n A_n\,\mathbf{r}_f^{\mathsf T}\mathbf{M}_{ff}\boldsymbol\phi_n$, which is $M_n^* A_n$ for lumped masses. The total mass is $\mathbf{q}^{\mathsf T}\mathbf{M}_{ff}^{-1}\mathbf{q}$, the sum of the effective masses of all modes (mass at supports does not move). Prescribed support movements do not enter. A message is given when the modes used carry less than 90 % of it.

Spectrum: the two-period design spectrum of ASCE 7-16 Section 11.4.6,

$$S_a = S_{DS}\left(0.4 + 0.6\frac{T}{T_0}\right)\ (T < T_0), \quad S_{DS}\ (T_0 \le T \le T_S), \quad \frac{S_{D1}}{T}\ (T_S < T \le T_L), \quad \frac{S_{D1}T_L}{T^2}\ (T > T_L),$$

with $T_0 = 0.2S_{D1}/S_{DS}$ and $T_S = S_{D1}/S_{DS}$; or a table of $(T, S_a)$ interpolated linearly (constant beyond its ends). ASCE 7-22 keeps a two-period spectrum (Section 11.4.5.2) that differs from the 7-16 one, and requires the multi-period spectrum (Section 11.4.5.1) for modal response spectrum analysis; enter that as a table.

Combination of every response quantity $R$ (each displacement, member end force, reaction, and the base shear): SRSS, $R = \sqrt{\sum_n R_n^2}$, or CQC, $R = \sqrt{\sum_i\sum_j \rho_{ij}R_iR_j}$ with, for equal damping $\zeta$ and $\beta = \omega_j/\omega_i$ (Der Kiureghian 1981),

$$\rho_{ij} = \frac{8\zeta^2(1+\beta)\beta^{3/2}}{(1-\beta^2)^2 + 4\zeta^2\beta(1+\beta)^2}.$$

The combined case holds absolute values (an envelope): each value is the combination of that quantity alone, so the values are not one equilibrium state and have no sign; the view draws no deformed shape for it. Each mode is also kept as a case with its signed response.

**Rigid floors.** The load vector is $\mathbf{q}$ with $\mathbf{r} = 1$ on every translation in the direction of the motion. If a support on a floor makes it turn about a point, $\mathbf{r}$ is not a motion of the reduced equations of Section 5.4. Therefore $\mathbf{q}$ is formed on all degrees of freedom and reduced with $\mathbf{T}^{\mathsf T}$. A support that holds a floor in its plane carries the inertia of the floor. The same holds for the time history, where such a support also carries the damping forces: its reaction is the resultant of internal, inertia and damping forces on all floor nodes.

### 7.3 Linear time history analysis

Source: `solveHistory` in `src/fe/dynamics.ts`. Not a code-compliant seismic design check.

$\mathbf{M}\ddot{\mathbf{u}} + \mathbf{C}\dot{\mathbf{u}} + \mathbf{K}\mathbf{u} = \mathbf{p}(t)$ with $\mathbf{p}(t) = -\mathbf{q}\,a_g(t)$ for a ground acceleration (relative displacements; $\mathbf{q}$ from Section 7.2), or $\mathbf{p}(t) = f(t)\,\mathbf{P}$ for a load set $\mathbf{P}$ scaled by the record. The record is linear between its points. Rayleigh damping $\mathbf{C} = a_0\mathbf{M} + a_1\mathbf{K}$ gives the ratio $\zeta$ at two periods $T_a$, $T_b$: $a_0 = 2\zeta\omega_a\omega_b/(\omega_a+\omega_b)$, $a_1 = 2\zeta/(\omega_a+\omega_b)$. By default these are the periods of the two modes (of the twelve lowest) that respond most to the input: largest effective mass in the direction of a ground motion, or largest $(\boldsymbol\phi^{\mathsf T}\mathbf{P})^2/\boldsymbol\phi^{\mathsf T}\mathbf{M}\boldsymbol\phi$ for a load.

Integration: Newmark's average acceleration method ($\gamma = 1/2$, $\beta = 1/4$; Newmark 1959), unconditionally stable and without numerical damping, with a constant step $\Delta t$ and one factorization of $\mathbf{K} + (2/\Delta t)\mathbf{C} + (4/\Delta t^2)\mathbf{M}$. Its period error is about $(\omega\Delta t)^2/12$; a message is given when $\Delta t$ exceeds a tenth of $T_a$. The analysis starts at rest in static equilibrium with the first value of the record ($\mathbf{K}\mathbf{u}_0 = \mathbf{p}(t_0)$, $\dot{\mathbf{u}}_0 = \ddot{\mathbf{u}}_0 = 0$), which also makes it well defined for degrees of freedom without mass; a free vibration therefore starts from a load at $t_0$ that the record removes. A step in the record inside the first time step acts as a ramp over that step.

Output at every step: the displacement of a monitored node and the base shear, $V = \mathbf{r}^{\mathsf T}\left[\mathbf{p}-\mathbf{M}\ddot{\mathbf{u}}-\mathbf{C}\dot{\mathbf{u}}\right]$, the sum of the elastic support forces in the direction of motion. When no support holds a rigid floor in its plane, this equals $\mathbf{r}^{\mathsf T}\mathbf{K}\mathbf{u}$ by the equation of motion; damping forces that go directly into the supports are not included. The full state (member forces by static recovery from the displacements, with the member loads of a load set at that time) is kept at the peak of the monitored response and at a number of frames spaced by a whole number of steps, for the view and its animation.

Section 16.5 lists the limitations of 7.2 and 7.3. Accidental torsion is available as a load (Section 4.2) or as a shift of the floor masses (Section 7.1), and the scale factor to the equivalent lateral force base shear comes from a component (Section 4.2).

Verification: B39 (single-degree-of-freedom spectrum, ASCE 7-16 branches and a table), B40 (two-storey shear building, SRSS and CQC against the hand calculation), B41 (harmonic load, closed form within 0.1 %), B42 (damped free vibration, logarithmic decrement within 0.1 %), B47 to B49 and B56 (buildings with rigid floors).

## 8 Nonlinear analysis

Four analyses: large displacements of elastic structures (8.1), pushover with plastic hinges (8.2), and nonlinear static (8.6) and nonlinear time history analysis (8.7) with fiber sections and links (8.3 to 8.5).

### 8.1 Large displacements

Source: `solveNonlinear` in `src/fe/analysis.ts`.

**Kinematics.** Truss, cable and tension-/compression-only members are exact co-rotational bars. With current length $l$, natural length $l_n = \lambda_0 L_0/(1 + P_0/EA)$ and unit vector $\mathbf{e}$ along the current chord,

$$N = EA\,\frac{l - l_n}{l_n}, \qquad \mathbf{f}_{int} = N\begin{bmatrix}-\mathbf{e}\\ \mathbf{e}\end{bmatrix}, \qquad \mathbf{K}_t = \frac{EA}{l_n}\,\mathbf{e}\mathbf{e}^{\mathsf T} + \frac{N}{l}\left(\mathbf{I}-\mathbf{e}\mathbf{e}^{\mathsf T}\right)$$

(as $\pm$ blocks on the two nodes). Cables and tension-only members have $N = 0$ and no material stiffness when $l < l_n$.

**Frame members: co-rotational formulation.** Frame members follow large displacements and rotations with small strains, by a co-rotational formulation after Crisfield (1990) and Battini & Pacoste (2002). The rotation of each node is stored as a rotation matrix $\mathbf{R}_i$ and updated by spins, $\mathbf{R} \leftarrow \exp(\widetilde{\Delta\boldsymbol\theta})\,\mathbf{R}$. For a member with initial axes $\mathbf{R}_0$, the end triads are $\mathbf{T}_i = \mathbf{R}_i\mathbf{R}_0$. A frame $\mathbf{R}_r = [\mathbf{r}_1, \mathbf{r}_2, \mathbf{r}_3]$ moves with the member: $\mathbf{r}_1$ along the current chord between the member ends (rigid end offsets turn with their nodes), $\mathbf{r}_3 = \mathbf{r}_1\times\mathbf{q}/\lVert\mathbf{r}_1\times\mathbf{q}\rVert$ and $\mathbf{r}_2 = \mathbf{r}_3\times\mathbf{r}_1$, where $\mathbf{q}$ is the mean of the second axes of $\mathbf{T}_1$ and $\mathbf{T}_2$. In this frame the member has seven local deformations,

$$\bar u = l - l_0, \qquad \bar{\boldsymbol\theta}_i = \log\!\left(\mathbf{R}_r^{\mathsf T}\mathbf{T}_i\right), \quad i = 1, 2,$$

and the strain energy $U = \tfrac12\,\mathbf{p}^{\mathsf T}\mathbf{k}_7\,\mathbf{p}$ with $\mathbf{p} = [\bar u, \bar{\boldsymbol\theta}_1, \bar{\boldsymbol\theta}_2]$ and $\mathbf{k}_7$ the linear member stiffness of Section 2.1 for these seven deformations (Euler–Bernoulli or Timoshenko; released end rotations are condensed out). The nodal forces are the exact gradient of $U$ with respect to the nodal translations and spins: the end moments are $\mathbf{J}^{-\mathsf T}(\bar{\boldsymbol\theta}_i)\,\mathbf{m}_i$, with $\mathbf{J}^{-1}$ the inverse of the tangent map of the rotation vector, and the spin of the co-rotated frame adds the terms of the matrix $\mathbf{G}$ of Battini & Pacoste (2002). A unit test compares these forces with finite differences of the energy and checks that a rigid-body motion gives no strain.

The tangent stiffness is computed by central differences of these exact forces (steps $10^{-7}l_0$ and $10^{-7}$ rad) and its symmetric part is used. The exact tangent in spin variables is not symmetric away from equilibrium; the symmetric part keeps the $\mathbf{L}\mathbf{D}\mathbf{L}^{\mathsf T}$ factorization, costs some iterations near large rotations, and does not change the converged solution, which is set by the exact forces. In the undeformed state it equals the linear stiffness (unit test).

Rigid floors follow any rotation about $Z$ (Section 5.4). Shells, solids and two-node springs stay geometrically linear. Section 16.6 lists the limitations.

Verification: B29 (a cantilever rolled into a full circle by an end moment), B30 (Lee's frame, NAFEMS NL7) and B31 (the Williams toggle against the exact elastica).

**Newton–Raphson with load steps.** At each step the residual $\lambda\mathbf{P} - \mathbf{f}_{int}(\mathbf{u})$ is driven below $10^{-8}\lVert\mathbf{P}\rVert$. Slack cables make the tangent singular, so the iteration is safeguarded: if the tangent is not positive definite it is regularized as $\mathbf{K}_t + \mu\,\bar k\,\mathbf{I}$ ($\bar k$ the mean diagonal, $\mu$ increased tenfold until the factorization succeeds and reduced again after full steps), and a step is accepted only if a backtracking line search finds a decrease of the total potential energy $\Pi = U(\mathbf{u}) - \lambda\mathbf{P}^{\mathsf T}\mathbf{u}$. For cable nets, whose energy is convex, this behaves as a globally convergent minimization. Benchmark B21 starts from a straight, slack chord and converges to the elastic catenary.

**Arc-length method.** Optional cylindrical arc-length control (Crisfield 1981): the load factor is an extra unknown, constrained by $\lVert\Delta\mathbf{u}\rVert = \Delta l$; of the two roots of the constraint equation the one closest to the previous direction is taken; the step is halved on failure. It follows limit points (snap-through) of bar and frame structures and returns the load–displacement path: the load factor and the displacement norm at each step, and, when a node and direction are given (inputs Monitor and Direction), the displacement of that node. The first limit point is located from the path by a parabola through the largest load factor and its neighbours.

**Acceptance of a step, and smaller steps.** A Newton step is accepted if it lowers the total potential energy. Near equilibrium the energy changes by less than its own rounding error, which comes from strains computed as differences of coordinates: in a 5 m column under 1 kN the predicted change was $10^{-14}$ J and the error $10^{-12}$ J. There the step is accepted if it does not increase the unbalanced force. Versions before 0.25.1 judged by the energy alone, rejected good steps at random and stopped early. The iteration ends when the unbalanced force is below $10^{-8}$ of the load, or below the rounding error of the internal forces. A load step that does not converge is taken back and repeated with half its size, down to 1/64, and the size grows again after a success. If the full load is not reached, the component shows an error with the load factor, the reactions and forces belong to that factor, the name of the case says "partial" wherever it appears, and the steel, concrete and direct-analysis checks refuse the result. If the tangent stiffness at the full load has a negative pivot, the equilibrium is unstable (a perfectly straight column above its buckling load), and the result is an error as well. Frame members that strain by more than 5 % give a warning, because the formulation assumes small strains. Benchmark B115 compares with the exact elastica below and above the Euler load.

### 8.2 Plastic hinges and pushover

Source: `src/fe/pushover.ts`. Nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation.

**Hinges.** Frame elements that pass through the Plastic Hinges component can yield at both ends, in bending about local $y$ and local $z$ separately (no biaxial interaction). The plastic moment is $M_p = Z f_y$, with $Z$ the plastic section modulus (exact for rectangles, circles, tubes and I sections, from the outline for channels and angles by locating the plastic neutral axis that halves the area, tabulated for AISC shapes), or a value given on the component. Two hinge laws: elastic–perfectly plastic, and bilinear, $M = M_p + K_h\theta_p$ with the hardening stiffness $K_h$ given as a rotational stiffness. Optional axial force–moment interaction, with $p = |N|/P_y$ and $P_y = A f_y$:

$$\text{wide-flange, strong axis:}\quad M_{pc} = 1.18\,M_p\,(1-p) \le M_p, \qquad \text{solid rectangle:}\quad M_{pc} = M_p\,(1-p^2).$$

The first is the formula of the ASCE–WRC *Plastic Design in Steel* (ASCE Manual 41, 1971) used by the AISC plastic design rules of 1969 to 1989; the second is exact for a rectangle (Neal 1977). The axial force is the one in the element when the hinge forms; afterwards the hinge keeps that moment (a stated approximation: the moment is not moved along the interaction curve as the axial force changes).

**Event-to-event solution** (the step-by-step elastic–plastic hinge analysis of Jennings & Majid 1965). Between two events the structure is linear. A yielded elastic–perfectly plastic hinge is an end release of that bending component (Section 2.2), so it carries its plastic moment as a constant and takes no increment; a yielded bilinear hinge connects the element end to a copy of the node through a two-node spring that is stiff ($10^6$ times the element's own stiffness) in every component except the hinge rotation, where it has $K_h$. Each segment is solved for a unit load. The next event is the smallest step at which an elastic hinge reaches its yield moment (in closed form without interaction; by bisection on $|M(t)| - M_{pc}(N(t))$ with interaction), a yielded hinge starts to unload (its plastic rotation rate, node rotation minus element-end rotation, changes sign relative to its moment; the hinge is then elastic again and keeps its plastic rotation), or the end of the stage. Hinges that reach yield at the same step form together. For elastic–perfectly plastic hinges and first-order analysis this gives the exact collapse load of simple plastic theory, by the uniqueness theorem, provided that hinges can form at the critical sections (element ends; subdivide members so that a node lies where a span hinge is expected).

At a joint where every member end bending in one plane has yielded, releasing them all would leave the joint free to turn and the split of plastic rotation between the hinges undetermined. One of them (the last to form) is kept connected; it still carries its plastic moment by equilibrium of the joint and is drawn as a hinge, and the others take the plastic rotation.

**Stages.** The gravity load set, if any, is applied first under load control from 0 to 1, with hinges forming as they reach yield (a mechanism here ends the analysis). Then the lateral pattern is increased under displacement control at the control node: with $\Delta\mathbf{u}$ the solution for the unit pattern and $\delta_c$ the control displacement it causes, a step $\Delta\delta$ of the control displacement changes the load factor by $\Delta\delta/\delta_c$. Patterns: *uniform* ($F_i = m_i$), *triangular* ($F_i = m_i z_i$, height above the lowest support), *mode* ($F_i = m_i\phi_i$ in the push direction, for the mode among the six lowest with the largest effective mass in that direction), or a load case or combination. The nodal masses $m_i$ are the lumped masses of the elements (density), the point masses and the mass source (Section 7.1). Mass patterns are scaled so that their forces add up to 1 N, which makes the load factor the base shear; for a load-case pattern the base shear is the load factor times the pattern's resultant in the push direction.

**P-Δ (optional).** The geometric stiffness of the axial forces at the end of the gravity stage (Section 2.3) is added to the stiffness of every segment of the push, and the member forces include its contribution, also inside the elements (Section 6.2). For rigid floors $k_\psi$ of Section 5.4 is summed over the gravity stage and added. The gravity stage itself is first-order. With P-Δ the tangent stiffness can become negative after a mechanism forms; displacement control follows the descending branch.

**Stopping.** The analysis stops at the target displacement of the control node, at a mechanism (a zero pivot in the factorization, or a control displacement $10^{10}$ times its first value), when the tangent stiffness $V_{unit}/\delta_c$ falls to the given fraction of the first segment's (0 by default, which stops where it reaches zero; a negative value follows a descending branch), or at the step limit.

**Output.** Every event is a step with the full state (displacements, member forces, reactions), so the Result View can show any step; the capacity curve (base shear against control displacement, with the load factor and the tangent stiffness ratio), and each hinge with its event number, the step at which it formed, its yield moment, $N/P_y$ when it formed, its plastic rotation at every step, and the step at which it unloaded.

Section 16.6 lists the limitations. It is not an evaluation to ASCE 41 or any other standard.

Verification: B34 (fixed–fixed beam, $w_c = 16M_p/L^2$), B35 (propped cantilever, $w_c = (6+4\sqrt2)M_p/L^2$), B36 (portal frame, the three mechanisms), B37 (two-storey frame, the kinematic theorem evaluated exactly, and the whole capacity curve against OpenSeesPy within 0.2 %), B38 (hardening and both interaction formulas).

### 8.3 Uniaxial laws

Source: `src/fe/uniaxial.ts`. Used by the fiber sections of Section 8.4. Every fiber keeps a committed state, and a trial state is always computed from it, so iterations leave no trace. Tension is positive.

- **Elastic.** $\sigma = E\varepsilon$.
- **Bilinear with kinematic hardening.** $\sigma = \operatorname{clamp}\left(\sigma_c+E(\varepsilon-\varepsilon_c),\ bE\varepsilon-(1-b)f_y,\ bE\varepsilon+(1-b)f_y\right)$, with the committed point $(\varepsilon_c, \sigma_c)$; exact for any step.
- **Giuffré–Menegotto–Pinto** (Menegotto & Pinto 1973; Filippou, Popov & Bertero 1983), without isotropic hardening:

$$\sigma^* = b\varepsilon^* + \frac{(1-b)\,\varepsilon^*}{(1+|\varepsilon^*|^R)^{1/R}}, \quad \varepsilon^* = \frac{\varepsilon-\varepsilon_r}{\varepsilon_0-\varepsilon_r}, \quad \sigma^* = \frac{\sigma-\sigma_r}{\sigma_0-\sigma_r}, \quad R = R_0\left(1-\frac{c_{R1}\xi}{c_{R2}+\xi}\right), \quad \xi = \left|\frac{\varepsilon_m-\varepsilon_0}{\varepsilon_y}\right|,$$

  with $R_0 = 20$, $c_{R1} = 0.925$, $c_{R2} = 0.15$. Every reversal, however small, starts a new curve, and the curve that was left is not resumed. The stress after a small unloading and reloading is therefore a little too high. The memory of four curves suggested in 1983 is not included.
- **Reinforcing steel** (Dodd & Restrepo-Posada 1995; `src/fe/rebar.ts`), in natural coordinates $\varepsilon' = \ln(1+\varepsilon)$, $f' = \sigma(1+\varepsilon)$: elastic, a yield plateau $\sigma = f_y$ up to $\varepsilon_{sh}$, then

$$f' = A\,r^P-f_u'(\varepsilon_u'-x)+f_u', \quad r = \frac{\varepsilon_u'-x}{\varepsilon_u'-\varepsilon_{sh}'}, \quad A = f_{sh}'-f_u'+f_u'(\varepsilon_u'-\varepsilon_{sh}'),$$

  where $f_u' = f_u(1+\varepsilon_u)$, $P$ gives the slope $E_{sh}$ at $\varepsilon_{sh}$, and $x$ is the strain from an origin that yielding in the other direction shifts. After a reversal the path is straight over the stress $f_y$ with $E_u = E\left[0.82+1/(5.55+1000\varepsilon_M)\right]$, then curved, $f_N = [1-(1-\varepsilon_N)^2]^{P'}$ in axes scaled between the start and a target point. $P' = 0.35$ within the plateau and for inner loops; after strain hardening it follows from the shape measure $\Omega$ of the authors, with the change of 2011 that is used in OpenSees ($\Omega$ no longer depends on $\varepsilon_u$). Beyond $\varepsilon_u$ the stress stays constant. Buckling and fracture are not modeled. Two points differ from OpenSees: a small unloading in strain hardening resumes the curve that was left, where OpenSees jumps back to it (by 55 MPa in one example); and the bend of the reversal curves is solved to rounding, where OpenSees stops after ten iterations. Along twelve strain histories the median difference is below 0.02 MPa and the largest 12 MPa, at such bends.
- **Concrete.** Kent–Scott–Park envelope (Kent & Park 1971; Scott, Park & Priestley 1982) without tension: with $\eta = \varepsilon/\varepsilon_{c0}$, $f_c(2\eta-\eta^2)$ up to $\varepsilon_{c0}$, a straight line to $(\varepsilon_{cu}, f_{cu})$, then constant. Unloading and reloading follow one straight line to the plastic strain of Karsan & Jirsa (1969), $\varepsilon_p/\varepsilon_{c0} = 0.145\eta^2+0.13\eta$ for $\eta < 2$, continued by $0.707(\eta-2)+0.834$; the line is not steeper than $2f_c/\varepsilon_{c0}$. Beyond $\varepsilon_{cu}$ the formula is still used with the largest strain reached, $\varepsilon_m$. OpenSees `Concrete01` stops the growth of $\varepsilon_p$ at $\varepsilon_{cu}$ (found by comparison: with that change both programs agree to $4\times10^{-5}$ %).
- **Confined concrete.** Mander, Priestley & Park (1988):

$$f_{cc} = f_c\left(-1.254+2.254\sqrt{1+\frac{7.94f_l'}{f_c}}-\frac{2f_l'}{f_c}\right), \qquad \varepsilon_{cc} = \varepsilon_{c0}\left[1+5\left(\frac{f_{cc}}{f_c}-1\right)\right].$$

  With different pressures in the two directions the smaller one is used, which is on the safe side. $\varepsilon_{cu} = 0.004+1.4\rho_sf_{yh}\varepsilon_{su}/f_{cc}$ (Priestley, Seible & Calvi 1996). The law above is used with $f_{cc}$ for $f_c$, $\varepsilon_{cc}$ for $\varepsilon_{c0}$, and the stress of Mander's curve at $\varepsilon_{cu}$ for $f_{cu}$. It then starts with the slope $2f_{cc}/\varepsilon_{cc}$, not with $E_c$.

Verification: B57 (steel laws along a cyclic path), B58 (concrete envelope, unloading, plastic strain), B112 (reinforcing steel on the monotonic curve and in unloading), B113 (slip of a bar against its stress).

### 8.4 Fiber sections and force-based elements

Source: `src/fe/fiber.ts`.

**Section.** $\varepsilon = \varepsilon_0+z\kappa_y-y\kappa_z$, and $N = \sum\sigma A$, $M_y = \sum z\sigma A$, $M_z = -\sum y\sigma A$. Rectangular parts are divided into cells with $2\times2$ fibers at the Gauss points, so $A$, $I_y$ and $I_z$ are exact for any number of cells, and the plastic moment is exact when the neutral axis lies on a cell boundary. Circular parts are rings of fibers at the radius $\sqrt{(r_1^2+r_2^2)/2}$. Fillets of rolled W shapes are added at their centroid when the tabulated area is larger than that of the outline. In reinforced sections the concrete displaced by a bar is taken out. Shear and torsion are elastic and uncoupled from the fibers. Sections with only elastic and bilinear laws are not swept fiber by fiber while the strain change stays below the smallest distance to yield; the result is the same.

**Moment–curvature.** Constant $N$, prescribed curvature about the chosen axis, zero moment about the perpendicular axis. First yield is steel at $f_y/E$ or concrete at its peak strain. The idealized yield point is that of a bilinear curve through the first-yield point with the same area up to the ultimate point.

**Force-based element** (Spacone, Filippou & Taucer 1996; Neuenhofer & Filippou 1997). On the simply supported basic system with the end forces $\mathbf{q}$ the section forces are $\mathbf{s}(\xi) = \mathbf{b}(\xi)\mathbf{q}+\mathbf{s}_p(\xi)$, exact for linearly varying member loads. Compatibility is

$$\mathbf{v} = \sum_i w_iL\,\mathbf{b}_i^{\mathsf T}\mathbf{e}_i + \text{elastic shear} + \text{free thermal deformation}$$

over Gauss–Lobatto points, with the section deformations $\mathbf{e}$. For given $\mathbf{v}$, Newton's method on $(\mathbf{q}, \mathbf{e})$ keeps compatibility at each iteration and drives $\mathbf{s}(\mathbf{e})-\mathbf{b}\mathbf{q}-\mathbf{s}_p$ below $10^{-8}$ of the section capacity; the element stiffness is the inverse of the flexibility. If this fails, the deformation is approached in 4, 16 or 64 parts, and then the global step is cut. When all fibers of a section yield, the pivots of its tangent are held at $10^{-5}$ of the elastic value; this changes the tangent only, not the equilibrium. Rigid offsets are included. End releases of rotations and of the axial force set the basic force to zero; released end shears are rejected with a message.

**Localization.** A softening section concentrates the deformation in one integration point, and the result depends on the length that the point stands for, $w_1L$ ($0.05L$ for five points, $L/6$ for three). Choose the element length and the number of points so that $w_1L$ is a realistic plastic hinge length. The app warns when a section softens.

**Bars that slip in a footing.** The bars of a column go on yielding inside the footing, and the bar strain there turns the column at its base. *RC Fibers* can add this at the member ends (input *Anchorage*, off unless chosen), in one of two ways (input *Slip Law*).

*Slip that grows with the bar stress* (Slip Law 1). Uniform bond stress $\sqrt{f_c}$ along the part of the bar that is elastic and $\frac12\sqrt{f_c}$ where it yields (MPa) gives the slip at the face of the footing (Sezen & Setzler 2008):

$$s = \frac{\varepsilon_sf_sd_b}{8\sqrt{f_c}}\ (f_s\le f_y), \qquad s = s_y+\frac{(\varepsilon_s+\varepsilon_y)(f_s-f_y)d_b}{4\sqrt{f_c}}\ (f_s>f_y), \qquad s_y = \frac{\varepsilon_yf_yd_b}{8\sqrt{f_c}},$$

with $f_s(\varepsilon_s)$ from the hardening law of the bar. The joint is one more section at the end of the element, in series with it. Its depth is $h = 25.4$ mm, the unit length of the zero-length section of Zhao & Sritharan (2007), and it enters the compatibility of the element as a point at $\xi = 0$ or 1 with the length $h$. The bars there follow $f_s(s)$ with $s = \varepsilon h$. All concrete of the joint is confined by the footing: the law of the core, with at least 80 % of its strength after the peak. Under cyclic loading, unloading has the slope $2f_y/s_y$ (steeper for slips below $s_y$, in the ratio of the secants), and reloading is a straight line to the largest slip so far on that side; on a side not loaded yet it aims at the largest slip of the other side, but not beyond $s_y$. This cyclic rule is an assumption of Nodal, because the publication gives the slip under rising stress only. Bars that are too short to anchor are not covered.

*Fixed length* (Slip Law 0; also in *Custom Fibers*). The end section keeps its deformation over the further length $L_{sp} = 0.022f_yd_b$ (MPa; Priestley, Calvi & Kowalsky 2007): $w_1L$ becomes $w_1L+L_{sp}$, while the position of the point and the equilibrium stay as they are. With four points $w_1L = L/12$, so the plastic hinge length is close to $0.08L+0.022f_yd_b$. The same length is used at all stress levels, and it also acts in compression and axially, so bars that yield slip too much. In the tests of Section 8.8 it made the columns too soft.

**Bars in layers.** Each layer has its own height, number of bars, diameter and yield stress. All bars share the hardening ratio, or the hardening curve.

Verification: B59 (moment–curvature and plastic moment of a rectangle and an I shape), B60 (spread of plasticity and collapse of a cantilever), B61 (collapse loads by plastic limit analysis), B62 (reinforced concrete section), B71 (P-Δ with axial force–moment interaction after yield), B111 (strain penetration, closed form).

### 8.5 Links

Source: `src/fe/links.ts`. A link joins two nodes and has its own law in each of the six directions of its axes ($x$ along the line). The shear deformation is measured at mid-length, so a shear force $V$ is balanced by end moments $VL/2$. Linear analyses use the initial stiffness of linear, bilinear, Bouc–Wen and friction laws; gaps, hooks and dampers carry nothing there. In static analyses dampers and dashpots carry no force.

- **Damper**, $F = C|v|^\alpha\operatorname{sgn}v$ in series with a spring $k$: $\dot F = k\left[v-\operatorname{sgn}(F)(|F|/C)^{1/\alpha}\right]$. The velocity varies linearly in a step, which is exactly Newmark's average acceleration. The equation is integrated by an L-stable two-stage diagonally implicit Runge–Kutta method (Alexander 1977) with step doubling and error control; the derivative $\partial F/\partial v$ is carried along. Without a spring $F = C|v|^\alpha\operatorname{sgn}v$, linear below $10^{-6}$ m/s.
- **Bouc–Wen** (Wen 1976), $\beta = \gamma = 1/2$: $f = rkd+(1-r)f_yz$, $\mathrm{d}z/\mathrm{d}x = 1-|z|^n$ on loading and 1 on unloading, $x = kd/f_y$. In both shear directions $\mathbf{z}' = \mathbf{u}'-\mathbf{z}|\mathbf{z}|^{n-2}\langle\mathbf{z}\cdot\mathbf{u}'\rangle$, where $\langle\cdot\rangle$ keeps positive values only. This is the isotropic form of the model of Park, Wen & Ang (1986); their own form depends slightly on the direction of the axes.
- **Friction pendulum**: $\mathbf{f} = \dfrac{N}{R}\mathbf{u}+\mathbf{f}_\mu$, $|\mathbf{f}_\mu|\le\mu N$, with a sticking stiffness and radial return; $N$ is the current compression. There is no tension: the bearing lifts off and then has no shear force.
- **Gap, hook, bilinear, linear with dashpot.**

**P-Δ of links.** Two rigid arms of $L/2$ with a spring between them. The axial force works on $d_x+\theta\,d_{shear}+\frac L4(\theta_a^2+\theta_b^2)$, which gives a symmetric geometric matrix and shares the moment $P\Delta$ equally between both ends. In a friction pendulum this moment acts on the side of the concave plate; that is not modeled.

Verification: B64 (viscous damper in free vibration, order of convergence 2.00), B65 (energy per cycle for $\alpha$ = 0.3, 0.5, 1 and 2; Maxwell model), B66 (Bouc–Wen loops), B67 (friction pendulum), B68 (bilinear isolator), B69 (pounding), B70 (biaxial isolator on an L-shaped path).

### 8.6 Nonlinear static analysis

Source: `solveNLStatic` in `src/fe/nonlinear.ts`. Frame elements with a fiber section, links and one-way bars are nonlinear; every other element keeps its linear stiffness. Elastic members use the matrices of the linear analyses, so both agree when nothing yields. Nonlinear results depend on modeling choices. The analysis is for research and teaching; it is not a code evaluation.

**Geometry** (also for Section 8.7), one of three:

- *Small displacements.*
- *P-Δ.* Fiber elements and one-way bars use $N/L$ times the chord offset (subdivide a member for P-δ: with one element the elastic buckling load of a cantilever is 22 % too high, with four 2 %, and a pin-ended column of one fiber element cannot buckle); elastic members use the consistent geometric stiffness with their current axial force, as in Section 6.1.
- *Large displacements.* The co-rotational frame of Section 8.1 carries the fiber element or the elastic one; trusses and cables use their current chord. The tangent is the exact material part plus the geometric part by central differences.

**Procedure.** Gravity, pretension and settlements come first (0 to 1), then load control or displacement control through one or more targets. Displacement control solves $\mathbf{K}\,\mathrm{d}\mathbf{x}-\mathbf{P}\,\mathrm{d}\lambda = \mathbf{r}$ with $\mathbf{c}^{\mathsf T}\mathrm{d}\mathbf{x} = g$, where $\sigma\mathbf{c}\mathbf{c}^{\mathsf T}$ is added on both sides so that a plastic mechanism does not make the matrix singular. The tangent is symmetric throughout: the coupling of friction with the axial force, and of $N$ with P-Δ, is left out of it, which costs iterations but not accuracy. A step that fails is halved, down to 1/4096 of the increment.

*Snap-through.* A crushed section can lose the capacity to carry the axial load at the present displacement. Then no equilibrium lies next to the present state, and smaller steps do not help. Under displacement control the structure is moved along $\mathbf{K}_0^{-1}\mathbf{r}$, with the unbalance $\mathbf{r}$ and the initial stiffness $\mathbf{K}_0$, in growing steps while the unbalance keeps its direction. When it turns round, Newton's method finds the equilibrium in between. A message names the displacement and the change of the load. The movement in between is dynamic and not part of the analysis; the energy balance has a gap there. If no state is found, or the load changes by more than a quarter of its peak, the analysis stops and says where.

**Stability.** Newton's method also finds equilibrium states above a buckling load. The tangent stiffness is therefore checked after the gravity stage and in the static analysis: a negative pivot gives the message that the state is not stable. Under displacement control the held displacement is included, so an ordinary falling branch gives no message. The message can come one step late. With large rotations and biaxial bending one element per member is not enough: at a drift of 0.1 the lateral load of a test column was 45 % too high with one elastic element and 5 % with four.

### 8.7 Nonlinear time history

Source: `solveNLHistory` in `src/fe/nonlinear.ts`. The elements and the geometry are those of Section 8.6. Up to three ground motions act at once, or a load set scaled by a record. The integration is Newmark's method ($\gamma = 1/2$, $\beta = 1/4$) or that of Hilber, Hughes & Taylor (1977) ($-1/3\le\alpha\le0$, $\gamma = 1/2-\alpha$, $\beta = (1-\alpha)^2/4$) with Newton iterations. Old factors are kept while they still reduce the unbalance tenfold per iteration. Two rows of a record with the same time are a jump: $\mathbf{M}\Delta\mathbf{a} = \Delta\mathbf{P}$. The mass is lumped by default; consistent mass is an option.

**Rayleigh damping** is $\mathbf{C} = a_0\mathbf{M}+a_1\mathbf{K}_d$, with $\mathbf{K}_d$ the material tangent at the last converged step, without links and without geometric stiffness. Damping proportional to the *initial* stiffness is available but not recommended: when a member yields, its elastic rate of deformation turns into plastic rate, and $a_1\mathbf{K}_0\dot{\mathbf{u}}$ keeps growing with it. The damping forces are then no longer in balance with a force the member can carry (Charney 2008). Links are left out because their stiffness would add damping at the isolation level that the devices do not have. The mass-proportional part $a_0\mathbf{M}$ still acts there: with the automatic periods the isolated mode is one of the two and gets nearly the full ratio $\zeta$ on top of the damping of the bearings. For isolated structures use a small ratio.

**Energy balance** from the start of the record, by the trapezoidal rule: input (work of $-\mathbf{M}\mathbf{r}\ddot u_g$ and of all loads, on displacements relative to the ground) = kinetic + Rayleigh damping + members + links + strain. Member and link work come from the section and link states, the input from the nodal displacements, so the error checks the state determination. It does not measure the error of the time step. With the Hilber–Hughes–Taylor method it contains the numerical dissipation.

Verification of 8.6 and 8.7: B63 (elastic–plastic oscillator under a half-sine pulse), B64 to B72. Unit tests add equality with the linear static, second-order and time history analyses when nothing yields ($10^{-8}$ or better, with releases, offsets, settlement, temperature, rigid floors, mass source and Rayleigh damping); equality with the analysis of Section 8.1; the elastica; snap-through; a pendulum released from 60°; rotation of the model in plan with fibers, isolators, dampers and floors ($2\times10^{-5}$); tangents against finite differences; dampers for $\alpha$ from 0.2 to 2 against a fine integration; uplift of a rocking block; tension-only bracing; softening. Section 15.3 has the comparison with OpenSees. Section 8.8 has the comparison with laboratory tests.

### 8.8 Comparison with laboratory tests

Source: `src/experiments`. In the app: Help → *Compared with experiments*, or [this link](https://hse95.github.io/nodal/?experiments). The benchmarks ask whether the equations are solved correctly. These tests ask how close the equations come to a real structure, so there is no pass or fail. Dimensions and strengths are the published ones and nothing was fitted to the measured curves. The same models, with the same fibers, laws and displacement steps, were solved in OpenSees (`scripts/crosscheck/experiments_opensees.py`): the largest loads agree within 0.1 %. In the twelve tests that ran with equal steps, the largest difference at any point of any curve is 1.0 % of the largest force. It comes from the bends of the steel law (Section 8.3) and from the plastic strain of concrete beyond its ultimate strain, which `Concrete01` holds constant. For Tanaka & Park No. 1 OpenSees needed smaller steps, and in No. 5 Nodal cut a few steps in two, so these two were compared by their peaks.

| Test | Quantity | Test | Nodal | Difference |
|---|---|---|---:|---:|
| Column, Tanaka & Park 1990, No. 1 | largest force, push / pull | 166.8 / 167.1 kN | 155.9 / 159.3 kN | −6.5 / −4.7 % |
| | first cycle (8 mm) / last push (130 mm) | 120.6 / 114.6 kN | 121.6 / 149.8 kN | +0.8 / +30.6 % |
| | energy in all cycles | 116.9 kJ | 138.7 kJ | +18.7 % |
| Portal frames, Wilkinson & Hancock 1999, 1 / 2 / 3 | collapse load | 68.2 / 71.5 / 45.7 kN | 64.6 / 68.1 / 44.3 kN | −5.2 / −4.7 / −3.0 % |
| Beams, Vecchio & Shim 2004, A3 / B3 / C3 | largest load | 420 / 342 / 265 kN | 417 / 335 / 251 kN | −0.7 / −2.1 / −5.1 % |
| | deflection at the largest load | 51.0 / 59.6 / 44.3 mm | 37.0 / 35.5 / 33.0 mm | −27.5 / −40.4 / −25.5 % |
| Column, Soesianawati et al. 1986, No. 1 | largest force, push / pull | 199.6 / 186.2 kN | 192.1 / 193.3 kN | −3.8 / +3.8 % |
| Column, Zahn et al. 1986, No. 7 | largest force, push / pull | 213.3 / 196.5 kN | 183.7 / 186.6 kN | −13.9 / −5.0 % |
| Column, Watson & Park 1989, No. 5 | largest force, push / pull | 292.0 / 281.5 kN | 255.9 / 257.6 kN | −12.4 / −8.5 % |
| Column, Ang et al. 1981, No. 4 | largest force, push / pull | 169.2 / 162.4 kN | 162.8 / 165.8 kN | −3.8 / +2.1 % |
| Column, Soesianawati et al. 1986, No. 2 | largest force, push / pull | 279.3 / 250.3 kN | 244.8 / 253.0 kN | −12.3 / +1.1 % |
| Column, Watson & Park 1989, No. 7 | largest force, push / pull | 295.6 / 235.3 kN | 238.8 / 245.2 kN | −19.2 / +4.2 % |
| Column, Tanaka & Park 1990, No. 5 | largest force, push / pull | 385.6 / 383.8 kN | 365.4 / 371.5 kN | −5.2 / −3.2 % |
| Column, Atalay & Penzien 1975, No. 1S1 (blind) | largest force, push / pull | 61.7 / 57.7 kN | 53.0 / 53.7 kN | −14.1 / −7.0 % |
| | first cycle (9 mm) / last push (41 mm) | 42.4 / 58.0 kN | 43.1 / 50.6 kN | +1.6 / −12.8 % |
| Column, Kanda et al. 1988, 85STC-1 (blind) | largest force, push / pull | 76.4 / 81.9 kN | 66.5 / 65.1 kN | −13.0 / −20.5 % |
| | cycle at 2.5 mm / last push (52 mm) | 44.3 / 46.6 kN | 48.8 / 54.1 kN | +10.0 / +16.2 % |

The bars of the columns follow the law of Dodd and Restrepo-Posada with their measured $f_y$ and $f_u$. The other three values are means of New Zealand Grade 380 bars found by Andriono & Park (1986): $\varepsilon_{sh} = 0.0097$, $E_{sh} = 8391$ MPa, $\varepsilon_u = 0.153$ (three bars only). They are used for the two blind columns too, although these have other steels, because their hardening was not reported.

**How the slip law was chosen.** Two published laws were run on the eight Canterbury columns: uniform bond (Sezen & Setzler 2008) and the fit to pull-out tests of Zhao & Sritharan (2007). The measure was set beforehand: the mean error of the largest forces and of the first cycle. Mean errors, computed against measured:

| Bar slip | largest force | first cycle | last push |
|---|---:|---:|---:|
| uniform bond, grows with the stress (used) | 6.9 % | 9.3 % | 13.1 % |
| fit to pull-out tests, grows with the stress | 6.8 % | 10.3 % | 14.3 % |
| fixed length $0.022f_yd_b$ (up to version 0.21.0) | 10.4 % | 16.4 % | 11.7 % |
| none | 6.2 % | 14.0 % | 15.6 % |

**The blind check.** Two columns from laboratories outside New Zealand were then stored in the repository, with the rule for their choice, before the model was run on them. More series were considered, but their bar strength was not reported, their force had been measured in another way, or their record could not be read in full. Two columns are a small sample. On them the law gives a mean error of the largest force of 14 %, the fixed length 15 %; of the first larger cycle 6 % against 4 %.

What this shows:

- The slip law that grows with the stress is better than the fixed length on the columns where it was chosen, and no better on the two new ones.
- Almost every computed strength is on the low side, by up to 21 %. For the two blind columns this is so with every slip law, also without slip, so the reason lies elsewhere. Their hardening is assumed, and the footing confines the section next to it, which the model leaves out.
- The late cycles come out too strong in most columns, because buckling and fracture of the bars are not modeled. For Tanaka No. 1 this is worse than with the fixed length: the last push is 31 % too high (before 17 %) and the energy 19 % too high (before 8 % too low). The larger fixed slip had hidden part of it.
- At an axial load of 70 % of the concrete strength (Watson No. 7) the model is much too soft at first: the force of the first cycle is 39 % too low.
- The deflection at the largest load of beams is not reliable. The model softens as soon as the cover crushes; the real beams went on.

**Against OpenSees.** The largest forces of all sixteen tests agree within 0.4 %. In late cycles under high axial load single points of three columns differ by up to 18 % of the largest force (Zahn No. 7, Watson No. 5, Soesianawati No. 2). The core is crushed there far beyond $\varepsilon_{cu}$. OpenSees' Concrete01 then keeps the plastic strain that belongs to $\varepsilon_{cu}$, while in Nodal it goes on growing by the formula of Section 8.3. The slip and steel laws of both programs agree on the same strain paths.

The data of the frames and beams were taken from later publications that quote them, and the column records from the UW–PEER Structural Performance Database. Each data file lists its sources and assumptions. To add a test, add a data file; the runner, the unit tests and the page in the app pick it up.

### 8.9 Elastic-plastic solids

Source: `src/fe/solid-plastic.ts`. Small strains, the yield condition of von Mises, associated flow and linear isotropic hardening. The yield stress is the *Strength* of the material; *Hardening* is the slope $E_t/E$ of the tension test after yield, so $H = E_t/(1-E_t/E)$.

**Stress.** With the trial deviator $\mathbf s^{tr}$ and $q = \sqrt{3/2}\,|\mathbf s^{tr}|$, plastic flow takes place when $q > \sigma_y + H\bar\varepsilon^p$. Then (radial return, Wilkins 1964)

$$\Delta\bar\varepsilon^p = \frac{q-\sigma_y-H\bar\varepsilon^p}{3\mu+H}, \qquad \mathbf s = \left(1-\frac{3\mu\,\Delta\bar\varepsilon^p}{q}\right)\mathbf s^{tr} .$$

The tangent is the derivative of this formula (Simo & Taylor 1985), so Newton's method converges in a few iterations. The change of volume is taken as one mean value per element (Hughes 1980). Without this, elements lock when they flow, because flow keeps the volume. 4-node tetrahedra lock even so and are refused. Hexahedra and wedges keep their internal modes. A share of $10^{-4}$ of the elastic stiffness stays in the tangent in the direction of flow, so that a bar without hardening that flows all over can be solved. It changes the path of the iteration only, not the balance of forces.

**Load steps.** The load, the temperature and the movement of supports grow together. The first step goes to the first yield, found from an elastic solution. Steps get longer or shorter with the number of iterations. When no step can be made any more, or the structure is a thousand times softer than it was, the last state in balance is the result and its factor is reported as the limit load. Such a result is an error of the component, its case is named with the factor, and the design checks do not accept it.

**Checks.** Limit pressure of a thick pipe in plane strain $\tfrac{2}{\sqrt3}\sigma_y\ln\tfrac ba$: 0.5 % below (B146). Limit pressure of a hollow ball $2\sigma_y\ln\tfrac ba$: 2.2 % below with 530 elements and 1.5 % with 830 (B147). Plastic moment of a square bar: 0.7 % above 1.5 times the moment of first yield. The stress–strain curve with hardening is followed to seven digits by hexahedra, wedges and 10-node tetrahedra.

Before yield the results differ a little from Linear Static (by the mean volume change), by less than the error of the mesh. Plastic flow is followed at the integration points, which lie a little inside the surface, so the first flow in the analysis comes 3 to 5 % after the first yield that is reported. Displacements of a body that flows freely without hardening are not unique; only the load is.

**Steps.** For given loads the state in balance makes the energy of the step smallest, which is a convex problem for this material. Newton's method is therefore ended, in every iteration, where that energy stops falling along its direction; the same is done for the inner modes of hexahedra and wedges. A step that fails is made again at half its length, and longer steps are tried again after two that went well, so that one failure does not set the limit. The load is called a limit load when steps of 0.02 % of it fail.

**Stresses at nodes.** The mean stress is one value in each element. At a node it is read from a linear function fitted to the values at the middles of the elements around it. In a thick sphere at the onset of full yielding (case S48 in `tests/blind`) this brings the radial stress at the bore from 8 % to 3.5 % of its exact value. First yield is the load factor at which the elastic von Mises stress at a node reaches the strength.

## 9 Results and sign conventions

Source: `src/fe/beam.ts` (`sectionForces`), `src/fe/post.ts`.

**Member forces** at a distance $x$ from the start follow from equilibrium of the piece $[0, x]$, using the end forces $\mathbf{q}$ and the distributed load. They are therefore exact along the member for a linear analysis, including between nodes. In second-order results the axial force acts on the deflection as well (Section 6.2). Reported components:

| Symbol | Meaning | Positive when |
|---|---|---|
| $N$ | axial force | tension |
| $V_y$, $V_z$ | shear forces | the force on the $+x$ face of the cut points along $+y$ / $+z$ |
| $T$ | torque | the moment vector on the $+x$ face points along $+x$ |
| $M_y$ | bending moment about local $y$ | the $-z$ fiber is in tension (sagging for a beam with $z$ up) |
| $M_z$ | bending moment about local $z$ | the $-y$ fiber is in tension |

With these conventions $\mathrm{d}M_y/\mathrm{d}x = -V_z$ and $\mathrm{d}M_z/\mathrm{d}x = -V_y$. Moment diagrams are drawn on the tension side.

**Deflected shape.** Between nodes the displayed member axis is the shape-function interpolation of the end displacements (those of released ends included) plus the fixed-end particular solution for a linearly varying load (Euler–Bernoulli), $w_p = \dfrac{L^4\xi^2(1-\xi)^2}{120EI}\left[(3-\xi)q_1 + (2+\xi)q_2\right]$. For Timoshenko members the displayed curve between nodes is an approximation; nodal values are not affected.

**Shell results** are evaluated at the element center in local axes: membrane forces $N_x, N_y, N_{xy}$ (per unit width, tension positive), moments $M_x, M_y, M_{xy}$ ($M_x > 0$ puts the top, $+z$, surface in tension), shears $Q_x, Q_y$ (quadrilaterals only). Surface stresses are $\sigma = N/t \pm 6M/t^2$; principal values and von Mises stress follow from them. Contours average the center values of the elements meeting at each node. Averaging smooths real jumps (at folds, thickness changes and supports) and does not extrapolate to the element corners, so peak values at edges are underestimated on coarse meshes.

**Utilization** of a line element is the largest value, over stations along the member, of

$$\frac{1}{f_y}\left(\frac{|N|}{A} + \frac{|M_y|}{W_y} + \frac{|M_z|}{W_z}\right).$$

It is an elastic stress ratio. It ignores member buckling, lateral–torsional buckling, shear, torsion, net sections and every code factor. The design components of Section 11 give the ratios of a code check instead. **It is not a design-code check**, and the app labels it "simplified" wherever it appears. Section sizing (`src/fe/sizing.ts`) uses the same ratio.

### 9.1 Influence lines

Source: `src/fe/influence.ts`.

A response $r$ of a linear structure is $r = \mathbf{a}^{\mathsf T}\mathbf{u}$ plus the part of a load that stands straight on a restrained degree of freedom, and $\mathbf{u} = \mathbf{K}^{-1}\mathbf{F}$. With $\mathbf{K}\mathbf{y} = \mathbf{a}$ this is $r = \mathbf{y}^{\mathsf T}\mathbf{F}$: one solution gives the influence of a load at every node (Maxwell–Betti reciprocity). For a section force, $\mathbf{a}$ holds the end-force rows of the member stiffness; for a reaction, the rows of the stiffness at the support (or the spring stiffness); for a displacement, a one at its degree of freedom.

The frame members of the path are divided at the load positions, and the member that carries the response at the section, so every load stands on a node and no fixed-end forces are needed. The ordinates are therefore exact at every load position, also with shear deformation, releases, offsets, springs and supports in rotated axes. A section force jumps by the load when the load passes the section; both values are given. A truss bar cannot carry a load between its joints: the load is shared by the two joints, as by stringers and floor beams. Settlements, pretension and the loads of the model do not enter, and tension- or compression-only members are treated as two-way bars. Areas use the trapezoidal rule between load positions.

Benchmarks B43 to B45 compare the lines with exact expressions for a simple beam, a two-span beam and a Pratt truss. A test compares every kind of response of a space frame with ordinary solutions, one for each load position.

### 9.2 Moving loads

Source: `src/fe/moving.ts`.

**Influence lines as exact cubics.** With $\mathbf{K}\mathbf{y} = \mathbf{a}$ as in Section 9.1, the influence ordinate of a load of 1 in direction $\mathbf{d}$ is $\eta(s) = \mathbf{y}^{\mathsf T}\mathbf{F}(s)$. For a load at $\xi$ inside a frame element, $\mathbf{F} = \mathbf{B}^{\mathsf T}\mathbf{f}(\xi)$, and the fixed-end vector $\mathbf{f}$ holds the shape functions of the element (with the shear parameter $\Phi$ for shear deformation), so $\eta$ is a cubic in $\xi$. In the element that carries the response, the load adds its own fixed-end part. With the released directions $c$ condensed, the end forces from the load alone are

$$\mathbf{q}_0 = -\left(\mathbf{I}-\mathbf{k}_{\cdot c}\mathbf{k}_{cc}^{-1}\mathbf{S}_c\right)\mathbf{f}(\xi),$$

and a load before the section adds its resultant on the piece $[0, x]$. Deflections inside a loaded element use the deflection of the beam with both ends held. The influence line is stored as cubic pieces with breaks at supports, joints, releases, bends and at the section. No element is divided for it, and one factorization serves all responses.

**Extreme of a train of axles.** For axles $P_i$ at the offsets $o_i$, the effect $R(x) = \sum P_i\,\eta(x+o_i)$ is a cubic between the positions where an axle stands on a break. Its extreme is at one of these positions (from the left or the right where $\eta$ jumps) or at a root of the quadratic $R'(x) = 0$. All of them are evaluated, for both directions of travel. No step size enters.

**One variable spacing** $v\in[v_0, v_1]$ divides the axles into two groups, $R = G_1(x_1)+G_2(x_2)$. At the extreme either $v$ is at a limit, or both groups are at a local maximum of their own. The pairs of local maxima with an admissible spacing are searched with a sliding window. The combination of two trucks is the same problem, with $v\ge50$ ft between the trucks.

**Axles that reduce the effect** are left out by replacing $\eta$ with $\max(0, \pm\eta)$, whose extra breaks are the zeros of $\eta$. This is done for HL-93 and, by default, for user-defined vehicles; the fatigue truck always keeps all axles. **Lane load:** $w\int\max(0, \pm\eta)\,\mathrm{d}s$, integrated exactly.

**AASHTO LRFD live load HL-93** (3.6.1.2, 3.6.1.3, 3.6.2): the design truck (8, 32, 32 kip at 14 ft and 14 to 30 ft) or the tandem (25, 25 kip at 4 ft), each times $(1+IM)$ with $IM = 0.33$, plus the lane load of 0.64 kip/ft without $IM$. For negative moment between the points of contraflexure under a uniform load on all spans, and for reactions at interior supports: 90 % of two trucks (rear spacing 14 ft, at least 50 ft between the rear axle of the first and the front axle of the second) plus 90 % of the lane load. Whether a section lies between the points of contraflexure is read from the sign of $\int\eta\,\mathrm{d}s$ over the whole path; hogging is recognized from the direction of the load in local axes, so turned sections are covered. Fatigue truck (3.6.1.4): rear spacing 30 ft, $IM = 0.15$. Deflection (3.6.1.3.2): the larger of the truck alone, or 25 % of it with the lane load. SI projects use the rounded values of the SI edition: 35, 145, 145 kN; 4.3 m, 4.3 to 9.0 m; 110 kN at 1.2 m; 9.3 kN/m; 15 m; 9.0 m.

**Largest value along the member.** Between stations, the envelope is searched by golden section next to every local maximum within 10 % of the largest one. In a simple beam this finds the section of the absolute maximum moment.

Verification: B87 (absolute maximum moment, section and shear under truck and tandem), B88 (truck or tandem with lane load on 40, 100 and 200 ft against Caltrans Bridge Design Memo 4.7, Table 4.7.2, to the last printed digit), B89 (single axle; variable spacing at and away from its limits; reversal), B90 (patterned lane load on two spans), B91 (three spans with the complete HL-93, against a brute-force search on influence ordinates written by hand). Formula checks agree to $10^{-11}$ or better, except positions of flat maxima (about $10^{-8}$). B91 lies above its search by at most $5\times10^{-8}$, as it must. Unit tests compare the influence cubics with Section 9.1 for all responses of a space frame, the returned load cases with static analyses, and random broken cubics with brute force. Section 15.3 has the comparison with OpenSees.

### 9.3 Story results

Source: `src/fe/story.ts`. Levels are the rigid floors, or the heights given, or every height with a horizontal member. Mass and vertical load between two levels go to them by the lever rule.

- **Floor motion:** plane rigid motion of the nodes of the level (exact for a rigid floor; otherwise the mass-weighted mean and the least-squares rotation).
- **Drift at the center of mass:** motion of level $x$ at its center of mass minus the motion of the level below at the same point in plan (ASCE 7 Section 12.8.6 allows this projection). **Edge drift:** the largest difference between nodes that stand straight above each other.
- **Story shear:** horizontal force in all members, shells, springs, links and solids cut just below the level, from their end or nodal forces, not from the applied loads. It is therefore also right for spectrum and time history results and for buildings held by other supports. **Overturning moment:** moment of all loads (and inertia forces) above the cut about the bottom of the story, at the center of mass in plan.
- **Stiffness** $K = V/\Delta$. **Stability coefficient** $\theta = P_x\Delta I_e/(V_xh_{sx}C_d) = P_x\Delta_e/(V_xh_{sx})$ (ASCE 7-16 Eq. 12.8-16), limit $0.5/(\beta C_d)\le0.25$ (Eq. 12.8-17). In a second-order result $\theta_2 = \theta_1/(1-\theta_1)$.
- **Response spectrum:** each quantity is formed in every mode with its sign and then combined by the SRSS or CQC rule of the analysis. **Time history:** the largest value over the stored times.
- **Torsional amplification** $A_x = (\delta_{max}/1.2\delta_{avg})^2$, $1\le A_x\le3$ (Eq. 12.8-14), with $\delta_{avg}$ the mean of the two edges.

Verification: B47, B48 (five-story shear building: SRSS shears, drifts, overturning), B49 (drift combined over the modes, not subtracted), B50, B51 (stability coefficient), and B56 (L-shaped three-story frame against OpenSees). Unit tests add balance of loads and story forces, rotation of the building in plan, a floor pinned at a corner, undamped step motion, an eccentric mass, a pushover of two frames against one, separate towers, trusses held only by the floor, and a cut through a solid wall and a column.

### 9.4 Results inside solids

Sources: `src/fe/solid-post.ts`, `src/ui/scene.ts`. Values between nodes come from the averaged nodal stresses and the shape functions of the element at that point. *Stress Along Line* also gives the mean value and the linear part with the same moment, as the stress classification of pressure vessels uses them. *Section Cut* draws the cut faces with the same contour.

The **error** of a mesh is estimated by comparing the stresses of each element with the averaged ones in the energy norm (Zienkiewicz & Zhu 1987). Solid Summary gives the value for the whole body and the factor on the element size for an error of 5 %, from the rate of convergence of a smooth solution. It is an estimate of the mean error; the error at one peak can be larger. The summary also says when the largest stress sits at a sharp inner corner, a support or a point load. Elastic theory has no limit there and no mesh will settle.

## 10 Staged construction, creep and shrinkage

### 10.1 Staged construction

Source: `src/fe/staged.ts`. At the start of a stage elements and supports are placed or taken away and loads are put on or off in one instant; then time passes. Every step solves for the increment from the forces that are out of balance on the structure in place,

$$\bar{\mathbf{K}}\,\Delta\mathbf{u} = \mathbf{F} - \sum_e \mathbf{B}_e^{\mathsf T}\mathbf{s}_e ,$$

so what is taken away hands its forces to the rest without special treatment, and errors do not add up. The strain of an element comes from $\mathbf{u}-\mathbf{u}_0$, where $\mathbf{u}_0$ is the displacement of its nodes when it was placed: new elements are free of stress. A support that is added holds its node where it is at that moment.

New nodes start with zero displacement (drawn position). With the option *Tangent* they start where the new elements carry the movement of the old nodes without strain, found by a static solution of the new elements alone. The option changes the displacements that are reported. In linear analysis it does not change any force.

Within one stage the new elements take part in carrying the forces released by what is removed. A stage of zero days in between separates the two.

**P-Delta** adds the geometric stiffness of the line elements for their current axial forces, iterated in every step.

Verification: B105 (spans joined after the dead load; prop removed; prop added), B106 (column shortening story by story, tangent option, force transfer on removal). Unit tests compare one stage with the linear static result for a model with every kind of element.

### 10.2 Creep and shrinkage

Source: `src/fe/creep.ts`. Linear aging viscoelasticity: $\varepsilon(t) = \int J(t,t')\,\mathrm{d}\sigma(t')+\varepsilon_{sh}(t)$, with the compliance function $J$. For a member of one material the stiffness is proportional to $E$. With $\mathbf{k}$ the stiffness for the modulus at 28 days and $\mathbf{s}$ the end forces without the fixed-end part of the member loads,

$$\mathbf{k}\,\mathbf{d}(t) = \int E_{28}\,J(t,t')\,\mathrm{d}\mathbf{s}(t')+\mathbf{k}\,\mathbf{d}_{free}(t)$$

holds for every component of $\mathbf{s}$ (correspondence principle). The integral over the whole history is taken with the trapezoidal rule (Bažant 1972). With $\bar J_{n,i} = \tfrac12E_{28}\left[J(t_n,t_i)+J(t_n,t_{i-1})\right]$,

$$\Delta\mathbf{s}_n = \frac{1}{\bar J_{n,n}}\left[\mathbf{k}\,\Delta\mathbf{d}_n-\sum_{i<n}(\bar J_{n,i}-\bar J_{n-1,i})\,\Delta\mathbf{s}_i-\mathbf{k}\,\Delta\mathbf{d}_{free,n}\right].$$

A change of load is a step of zero length and enters exactly. Time steps grow in geometric progression from 0.01 day, by default with 12 steps per factor of ten. Shrinkage and temperature are free strains. The full history is kept, instead of a Kelvin or Maxwell chain, so there is no fitting error; the cost grows with the square of the number of steps.

**Error of the time steps.** It falls with the square of the time step when $J$ is smooth (rate of creep). With ACI 209R-92 and EN 1992-1-1, whose creep rate has no limit at the moment of loading, it falls more slowly, with an order of about 1.3. With the default 12 steps it was 0.2 % for relaxation and up to 0.8 % for the force in a small member beside a stiffer one, compared with independent solutions; with 96 steps it was 0.05 %.

**ACI 209R-92**, as printed in ACI 209.2R-08, Appendix A.1:

$$J = \frac{1+\varphi}{E_c(t')}, \quad \varphi = 2.35\,\gamma_c\,\frac{(t-t')^{0.6}}{10+(t-t')^{0.6}}, \quad E_c(t) = E_{28}\sqrt{\frac{t}{a+bt}}, \quad \varepsilon_{sh} = 780\cdot10^{-6}\,\gamma_{sh}\,\frac{t-t_c}{f+t-t_c},$$

with $f$ = 35 days (moist curing) or 55 days (steam), and the correction factors for age, humidity, size, slump, fines, air and cement. The modulus of the material replaces the formula for $E_{28}$.

**EN 1992-1-1:2004**, 3.1.3, 3.1.4 and Annex B: $J = 1/E_{cm}(t')+\varphi(t,t')/(1.05\,E_{cm})$; creep by (B.1) to (B.9), drying shrinkage by (3.9), (3.10), (B.11), (B.12) and Table 3.3, autogenous shrinkage by (3.11) to (3.13), modulus by (3.5).

**Rate of creep** (Dischinger 1937): $J = [1+\varphi(t)-\varphi(t')]/E$, $\varphi(t) = \varphi_\infty(1-e^{-t/\tau})$. It is not a code model; it has closed-form solutions.

The notional size $h_0 = 2A/u$ is taken from the outline of the section, including the inside of hollow sections, unless it is given; $V/S = h_0/2$.

**Sources.** ACI 209.2R-08 (Appendices A.1 and C.1) was read. EN 1992-1-1 itself could not be opened. Its formulas were checked through every intermediate value of the SOFiSTiK example DCE-EN18 (cement class N, $f_{cm}$ = 43 MPa, $h_0$ = 500 mm), example A1 of *Composite Structures according to Eurocode 4: Worked Examples* (class N, $f_{cm}$ = 28 MPa: $\varphi(90, 28)$ = 1.55), and the expected values in the tests of the open-source package structuralcodes of fib (class R, $f_{cm}$ = 43 MPa: $\varphi$ = 2.567, $\varepsilon$ = $6.560\cdot10^{-4}$; class N, $f_{cm}$ = 28 MPa: $\varphi$ = 3.748).

Verification: B107 (functions of both models, through the solver), B108 (creep moment of spans made continuous, $M_0(1-e^{-\varphi})$, and second-order convergence in time), B109 (concrete with steel under creep and shrinkage; restrained shrinkage), B110 (relaxation with both code models against a separate solution of the integral equation; creep buckling). Unit tests add both theorems of linear viscoelasticity with the code models, the estimate with the aging coefficient (Trost, Bažant; within 10 %) and members of different age. Staged construction and creep were not compared with another program.

## 11 Member design

Source: `src/design/`. The checks report strengths and ratios of members. They are not a substitute for an engineer's check. One function per strength writes its own calculation steps, so the report cannot show other numbers than those used. A shape or clause that is not covered counts as "not OK", never as a pass.

### 11.1 Physical members

Source: `src/design/physical.ts`. The pieces of a subdivided member are one member. Elements that meet end to end in one line, with the same ID, type, section, material and orientation, are also one member when nothing else (element, support, release) is at the joint. Internal forces are read at 20 or more stations, on both sides of every node, and where a shear force passes through zero, so the largest moment is found exactly under linear loads.

A joint where only the next piece of the line is connected (another ID or shape, a hinge, or the next chord of a curve, up to a change of direction of 45°) braces nothing. Members that meet at such joints get the length of the whole line as their unbraced and effective length, with $C_b = 1$, and the program says so. A joint with other members or a support ends a member. If the line goes on straight past it, the joint counts as a brace, and the program says that too.

Otherwise the unbraced length is the length of the whole member unless brace points or lengths are given. The moment gradient factor of each unbraced segment is computed from its own moments (AISC 360, Equation F1-1):

$$C_b = \frac{12.5\,M_{max}}{2.5\,M_{max}+3M_A+4M_B+3M_C},$$

and is 1 for a segment that ends at the free tip of a cantilever.

### 11.2 Steel strengths

Source: `src/design/aisc360.ts`, in kips and inches, with $E$ = 29,000 ksi and $G$ = 11,200 ksi as in the Specification; LRFD and ASD, by AISC 360-22 or 360-16.

| Limit state | Sections | Shapes |
|---|---|---|
| Tension yielding; rupture when $A_e$ and $F_u$ are given | D2 | all |
| Flexural buckling | E3 | all |
| Torsional and flexural-torsional buckling | E4 | I (when $L_{cz} > L_{cy}$), welded I, C, WT, 2L; L when $b/t > 0.71\sqrt{E/F_y}$ (cubic E4-4) |
| Angles loaded through one leg | E5 | L |
| Connector spacing | E6.1(b), E6.2 | 2L |
| Slender elements | E7 | all |
| Strong-axis bending | F2, F3; F4 and F5 for noncompact and slender webs | I, welded I; C by F2 (compact only) |
| Weak-axis bending | F6 | I, welded I, C; tees and 2L with the guidance of Commentary F9 |
| HSS | F7 (with lateral-torsional buckling), F8 | rectangular, round, pipe |
| Tees and double angles in the plane of symmetry | F9 | WT, MT, ST, 2L |
| Single angles about the principal axes | F10 | L |
| Shear | G2.1 (no tension field action), G3 to G6 | all |
| Torsion | H3.1, H3.2 | HSS and pipe |
| Combined forces | H1.1, H1.2; H2 at the toes and the heel for single angles; H3.2 for HSS with torsion | all |

**From 360-16 to 360-22.** For these limit states the texts of both editions differ as follows: the coefficient of Equation F6-4 (critical stress of slender flanges in minor-axis bending) is 0.70 instead of 0.69; Equation H3-6 is written with both bending terms and the larger of the two shear ratios; Chapter E uses $F_n$ for $F_{cr}$. The other changes listed in the preface of the 2022 Specification (E4 for bracing offset from the shear center, F13.1 for bolt holes, tension field action in end panels in G2) are outside the covered limit states. The list was compiled from machine-read text of the two documents, because AISC's own comparison document could not be opened. A reader with access to it should confirm that nothing is missing.

**Round shapes** use the resultants of the two moments and of the two shears. The torsional constant of round HSS is $C = 2J/D$, the tabulated value, which is up to 5 % less than the $\pi(D-t)^2t/2$ of the User Note. **Single angles:** $\beta_w = \dfrac{1}{I_w}\displaystyle\int z(w^2+z^2)\,\mathrm{d}A-2z_0$ is integrated exactly over the two legs; it agrees with Commentary Table C-F10.1 within 2 %.

Verification: B73 (compression), B74 (flexure, with $C_b$ from the analysis), B75 (combined forces, a biaxial single angle, recognition of a member), B76 (shear and torsion), B85 (lightest shape), all against the AISC design examples. The examples were read as text extracted from the PDF files; values that were garbled there were not used. They are printed for 360-16 (v15.1); the first-semester examples v16.0 give the same strengths for 360-22 where both have the example.

### 11.3 Direct analysis method and notional loads

Source: `src/design/direct.ts`. AISC 360, Chapter C: every combination is solved by the second-order analysis of Section 6.1 with $0.8E$ and $0.8G$. Where $\alpha P_r > 0.5P_{ns}$ the bending stiffness of the element is also multiplied by

$$\tau_b = 4\,\frac{\alpha P_r}{P_{ns}}\left(1-\frac{\alpha P_r}{P_{ns}}\right),$$

and that combination is solved again until $\tau_b$ settles. $P_{ns}$ is $F_yA_g$, or $F_yA_e$ with slender elements. For ASD the analysis runs under 1.6 times the combinations and the results are divided by 1.6. Members are designed with $K = 1$. Torsional buckling is not part of the analysis (Section 2.3); it is covered by the member strength (E4). The displacements belong to the reduced stiffness; Steel Design hands on the model with its full stiffness.

**Notional loads** (C2.2b): each gravity load gets a lateral companion of 0.002 times its vertical part at the same place, in companion load cases, and each gravity combination is replaced by one per direction with the same factors. Then $N_i = 0.002\,\alpha Y_i$ holds in every combination.

Verification: B78 (exact cantilever beam-column, with $\tau_b$, LRFD and ASD), B79 (notional loads and combinations), B86 (analysis and design of a whole frame against OpenSees and an independent check in Python; stored numbers).

### 11.4 Concrete columns and beams

Source: `src/design/column.ts`, `src/design/concrete-frame.ts`, in pounds and inches, by ACI 318-19.

**Columns.** For a neutral axis at the depth $c$ with its compression side in the direction $\theta$, the strain is 0.003 at the most compressed point. The concrete carries $0.85f_c'$ over the depth $a = \beta_1c$ measured perpendicular to the neutral axis; the bars are elastic-plastic, and the concrete they displace inside the block is subtracted. The area and the first moments of the block are exact (clipped polygon, circular segment). $\phi$ follows Table 21.2.2 from the strain of the extreme bar, and $\phi P_{n,max}$ Table 22.4.2.1.

The ratio is taken along the line from zero through $(P_u, M_{uy}, M_{uz})$, that is, at constant eccentricity and not at constant axial force. $\phi$ scales force and moments together, so for each $\theta$ one depth $c$ has the eccentricity of the demand, and one $\theta$ has the direction of its moment; both are found by bisection. No approximation from uniaxial curves (Bresler) is used. Because displaced concrete comes or goes at once when the edge of the block passes a bar, two neutral axes can fit the same demand; their strengths differ by up to 0.6 %.

**Slenderness of nonsway columns:** 6.2.5.1 and 6.6.4, with $(EI)_{eff} = (0.2E_cI_g+E_sI_{se})/(1+\beta_{dns})$, $C_m = 0.6-0.4M_1/M_2$ (1 with transverse loads or when $M_{2,min}$ governs), and the minimum moment about one axis at a time. Round columns are magnified by their resultant moment. **Shear with axial force:** Table 22.5.5.1, $\rho_w$ from the bars beyond two thirds of the depth, $d = 0.8D$ for round sections, and Section 22.5.1.11 for shear in two directions.

**Beams** use the flexure and shear check of the component ACI 318 Beam Check at both faces, the required steel by the closed form for a rectangular stress block (doubly reinforced beyond the tension-controlled limit), and 9.6.1, 9.6.3.1, 9.7.6.2.2 and 22.5.1.2.

Verification: B80 and B81 (tied and spiral columns, seven control points each), B82 (biaxial bending with an inclined neutral axis) and B83 (moment magnification) against StructurePoint examples; B84 (beam steel, bending, shear, stirrups) against closed forms. Section 15.2 describes the independent second implementation.

### 11.5 Load rating of bridges

Code: `src/bridge`. Sources are listed in `refs.ts` and printed with each report. US customary units.

**Model.** Slabs: a strip one foot wide with the true depth along the spans. Girders: one inner girder with its part of the deck; girder and wet deck act on the girder alone, later loads on the composite section (3n for lasting loads on steel girders). Live loads move over the line by the method of section 4.

**Rating factor.** `RF = (C − Σ γD D) / (γL (L + I))`. LFR: 1.3 for dead load, 2.17 (inventory) and 1.3 (operating) for live load, HS20 truck or lane. LRFR: 1.25 and 1.5, 1.75 and 1.35, HL-93, with the condition factor and the system factor.

**Share of a lane.** Slabs: the strips of LRFD 4.6.2.3, or a wheel line over 4 + 0.06 S (at most 7 ft). Girders: LRFD 4.6.2.2, or S/5.5 (S/6 for T-beams) of a wheel line. Three girders: not more than the lever rule with two lanes gives; two girders: the lever rule. For LFR shear a wheel at the support is spread as on a simple beam between the girders.

**Strength.** Reinforced concrete: rectangular stress block. Prestressed: LRFD 5.6.3 or the average strand stress of the Standard Specifications; tension in the concrete by Service III (0.19 √f′c ≤ 0.6 ksi) or 6 √f′c (psi). Steel: plastic moment of the composite section with the reduction for its ductility, `Mn = My + 0.4 (Mu − Ms)` at the pier for LFR in continuous spans, flange buckling between cross-frames by LRFD 6.10.8, webs by 6.10.9, and overload (0.95 Fy, or 0.80 Fy when not composite). Composite steel at a pier: the moment of each construction stage on the section of that stage; slender webs with the load-shedding factor Rb. Shear of concrete members only when the stirrups are given: LRFR by LRFD 5.7.3.4.2 (εs not below −0.0004, at most 0.18 f′c bv dv + Vp at a simple support), LFR by Vci and Vcw. Sections where shear is checked are nodes of the mesh. Not checked: the outer girder (a note appears when it takes more truck load than the inner one), the tie of the strands at the support, bars cut off in the span, legal and permit loads.

**What has to be given.** The section itself: depth and bars of a slab or T-beam, the girder and its strands, the steel girder by its name or its plates. Without it there is no rating. The page then draws a trial section, sized for the design load of the record, and says so. Other inputs that the record does not hold are usual values with their reason (strengths by year of construction from the Manual for Bridge Evaluation, layout, cover, cross-frames); they are marked as assumed, and the result as *Partly assumed*, until they are given. For steel girders it then also gives the rating without the help of the deck. Values outside of what is possible (`LIMITS` in `rating.ts`), and results that are negative or not finite, are refused.

**Warnings.** A bridge that is closed, posted or needs a load limit (items 41 and 70), or has a deck, superstructure or substructure in poor condition (items 58 to 60), is named as such above the result, which is marked *Do not rely on this result*. A poor condition becomes a remark once someone states that the values include the damage. The warnings change no number. The name of the official method decides which of the two results comes first; the official result itself is never used.

**Limit.** `push.ts`: force-based fiber elements. Concrete by Kent, Scott and Park with a tensile strength of 4 √f′c (psi) that falls to zero at a strain of 0.001; bilinear steel, Giuffré–Menegotto–Pinto strands. Fibers of an unshored girder start with the strains of the stage in which it stood alone. Girders that are made continuous for live load carry all their loads as a continuous beam here. The limit is the largest load before the first concrete fiber reaches a strain of 0.0033 or the load falls.

**Verification.** `tests/bridge-rating.test.ts`, `tests/bridge-push.test.ts`, `tests/bridge-canvas.test.ts`: WisDOT Bridge Manual E45-1, E45-2, E45-4, E45-5, E45-6 and E45-8; limits against OpenSees for four bridges (within 0.1 %); and `tests/bridge-published.test.ts`. Besides these tests, 13 published examples with 176 values were recalculated once during development: half of the values within 0.25 %, 144 within 3 %.

**Why there is no estimate from the public record alone.** One was built and tested, and taken out in version 0.24.0. The girder or its bars were found by designing the bridge again, and the result was corrected by the ten most similar bridges of the same state. For 169 bridges drawn at random, rated before their official ratings were read:

| Inventory rating against the official one | Within 25 % | Within 50 % |
|---|---|---|
| "36 tons" for every bridge | 59 % | |
| Designed again | 57 % | 85 % |
| Designed again, corrected by similar bridges | 70 % | 87 % |

That is little more than a guess, and it fails where it matters: of 8 bridges with an official rating below 20 tons, 6 were estimated at twice that or more. Plans for 100 of these bridges were looked for on the web; about four gave a usable section, and open photos none.

### 11.6 Any concrete section, and the composite steel beam

Source: `src/design/section.ts`, `section-shear.ts`, `section-torsion.ts`, `slender.ts`, `development.ts`, `cracked.ts`, `section-curvature.ts`, `prestressed-beam.ts` and `composite-beam.ts`; the strength functions are those of `column.ts` (Section 11.4). Everything is about the centroid of the gross concrete.

**Strength (ACI 318-19).** The outline may have holes and re-entrant corners; the stress block is cut from it exactly, for every direction of the neutral axis, and circles are true circles. The strain of a bonded strand is $\varepsilon_{ps} = f_{se}/E_p + \varepsilon_{ce} + 0.003(d_p - c)/c$, where $\varepsilon_{ce}$ is the compression strain of the concrete beside it under the effective prestress alone, from $P_e/A + M_ey/I$ of the gross section. Curves for strand, $E_p$ = 28,500 ksi: those of the PCI Design Handbook, $f_{ps} = 270 - 0.04/(\varepsilon - 0.007)$ ksi above $\varepsilon$ = 0.0086 (Grade 250: $250 - 0.04/(\varepsilon - 0.0064)$ above 0.0076), or the lower bound of Devalapura and Tadros, $f_{ps} = \varepsilon[887 + 27613/(1 + (112.4\varepsilon)^{7.36})^{1/7.36}] \le 270$ ksi, which just meets ASTM A416. $\phi$ follows the steel with the largest net tensile strain, with $\varepsilon_{ty}$ = 0.002 for strands. For bending about one axis the neutral axis turns until the moment about the other axis is zero; of several states with $\phi P_n = P_u$ the one with the smallest $\phi M_n$ counts. In axial tension the strands count with at most $f_{py} = 0.9f_{pu}$ (22.4.3.1). When the steel is not symmetric, an axial force alone strains the section unevenly: the largest axial force at the centroid is then searched over all directions, and can be far below that of all the steel.

**Input.** Bars or strands that overlap are refused. Warnings appear for bars closer than 25.2 allows, strands closer than 25.2.4, a clear cover below 0.75 in., and a flange that reaches farther than $8h_f$ from the web; the effective width of 6.3.2 has to be given by the user, because it also depends on the span and the spacing of the beams.

**Minimum steel.** 9.6.1.2 with the bars in the tension half and $b_w$, the smallest width between them and the centroid of the stress block, unless it is given; 9.6.2.1 ($\phi M_n \ge 1.2M_{cr}$) with strands; 10.6.1.1 from $P_u = 0.10f_c'A_g$.

**Cracked section.** Linear concrete without tension, linear steel, plane strains: $\varepsilon = \varepsilon_0 + az + by$ with the compressed part cut from the outline, solved by Newton's method for given $P$, $M_y$, $M_z$. The prestress enters through the initial strain of the strands, so decompression needs no extra step. $I_{cr}$ is that of the transformed section in bending without axial force. $I_e$ follows Table 24.2.3.5, and Equation 24.2.3.9a with strands; $M_{cr} = (f_r + f_{pe} + P/A_g)I_g/y_t$.

**Moment–curvature** uses the fibers of Section 8.3 with tension of the concrete up to $f_r$ and a falling branch. With strands the curve starts at the curvature for which the moment is zero. It ends when the concrete at its edge, a bar, or a strand (0.035 in total, the least elongation of ASTM A416) reaches its ultimate strain.

**Prestressed beam.** Losses after Zia, Preston, Scott and Workman (1979) for pretensioned members at midspan: $f_{cir} = 0.9(P_i/A + P_ie^2/I) - M_ge/I$, $ES = (E_p/E_{ci})f_{cir}$, $CR = K_{cr}(E_p/E_c)(f_{cir} - f_{cds})$, $SH = 8.2\cdot10^{-6}E_p(1 - 0.06V/S)(100 - RH)$, $RE = [K_{re} - J(SH + CR + ES)]C$ with $K_{re}$, $J$ and $C$ for low-relaxation strand. Stresses are those of the gross section, at 50 strand diameters from the end, at the hold-down points, where the tension in service is largest and where the compression under sustained loads is largest. Multipliers for the camber: Martin (1977), without composite topping.

**Unbonded tendons.** They are forces, not strains. At the bending strength their stress is that of Table 20.3.2.4.1, the least of $f_{se} + 10000 + f_c'/(100\rho_p)$, $f_{se} + 60000$ and $f_{py} = 0.9f_{pu}$ [psi] for a span over depth of at most 35, and of $f_{se} + 10000 + f_c'/(300\rho_p)$, $f_{se} + 30000$ and $f_{py}$ above it. In $\rho_p = A_{ps}/(bd_p)$ the width $b$ is the mean width of the stress block. It equals the width of the compression face while the block lies in the flange, and is smaller, on the safe side, when it reaches the web. The table applies to tendons in the half of the depth in tension; others keep $f_{se}$. $\phi$ follows the bonded bars in tension. Required: $f_{se} \ge 0.5f_{pu}$, bonded bars of at least $0.004A_{ct}$ (9.6.2.3), and no axial force. In the cracked section the tendons are an outside force $A_{ps}f_{se}$ without stiffness; the small increase of their stress with the load is left out, so the bars carry slightly more. Interaction Diagram, Slender Column, Moment–Curvature and Prestressed Beam refuse unbonded tendons, and so do sections with both kinds of strand.

**Shear (22.5).** $d$ goes to the centroid of the steel in the half of the depth in tension, at least $0.8h$ with prestress; round sections have $d = 0.8D$ and $b_w = D$, or twice the wall thickness (22.5.2.2). $b_w$ is the smallest width between 10 % of the depth and the steel in tension, with all webs together. $\rho_w$ counts the bars deeper than two thirds of the depth (R22.5.5.1). $V_c$ follows Table 22.5.5.1: the larger of (a) and (b) with minimum stirrups, (c) with $\lambda_s = \sqrt{2/(1 + d/10)} \le 1$ without, $N_u/(6A_g) \le 0.05f_c'$, and $0 \le V_c \le 5\lambda\sqrt{f_c'}b_wd$. "With minimum stirrups" means the area of 9.6.3.4 at a spacing of at most $d/2$ and 24 in. Prestressed: Table 22.5.6.2, or $V_{ci}$ and $V_{cw}$ of 22.5.6.3, which are always used when $A_{ps}f_{se} < 0.4(A_{ps}f_{pu} + A_sf_y)$. $f_{pc}$ is taken at the centroid, or where the web meets the flange if the centroid lies in the flange and the value there is smaller. Within 50 strand diameters of the end the prestress grows linearly, and $V_c$ is at most $V_{cw}$ with the reduced prestress (22.5.7). Minimum stirrups are required above $\phi\lambda\sqrt{f_c'}b_wd$ in beams, $0.5\phi V_c$ in prestressed beams and columns, and $\phi V_c$ in one-way slabs and beams of at most 10 in.; the exception for beams cast with a slab is not used. A beam with $N_u \ge 0.1f_c'A_g$ is treated as a column. Stirrups farther apart than $d$ ($0.75h$ with prestress) count as nothing.

**Torsion (22.7).** The formulas of the source file `section-torsion.ts`, with $A_o = 0.85A_{oh}$ and $\theta$ = 45°, or 37.5° when the prestress is at least 40 % of the tensile strength. $A_{oh}$ and $p_h$ belong to the centerline of the stirrup. They follow from the outline moved inward only when the outline is round, or has no re-entrant corner and no corner sharper than 60°. For T-, L- and I-sections the stirrup in the web has to be given; the flanges then count in $A_{cp}$ and $p_{cp}$ by 9.2.4.4, or are left out where that gives more. Hollow sections ($A_g < 0.95A_{cp}$) use $A_g^2$ for the threshold, $A_{cp}^2$ for the cracking torsion, the sum of the two stresses, and $T_u/(1.7A_{oh}t)$ where the thinnest wall is thinner than $A_{oh}/p_h$. An outer leg carries $A_t/s + (A_v/s)/n$ for $n$ legs. The design torsion $\phi T_n$ is what the stirrups can take after the shear, what the longitudinal steel can take if it is given, and what 22.7.7.1 allows, whichever is least.

**Slender columns (6.6.4).** Column Check, Concrete Design and Slender Column use the same function, `magnify` in `column.ts`, here with the gross and steel inertia of any outline and the three formulas of 6.6.4.4.4. In a sway frame the end moments are $M_{ns} + \delta_sM_s$; $\delta_s$ from $Q$ is accepted up to 1.5. If $\Sigma P_u$ and $\Sigma P_c$ are given too, the larger one counts; where $Q$ gives more than 1.5, only the sums may be used (6.6.4.6.2), and if these give less than 1.5 the inputs contradict each other and the check does not pass. The moments of both ends, the magnified moments, and these with the minimum moment about one axis at a time are compared with the exact interaction surface; the worst case governs. The factor of 6.2.5.3 is the design moment over the first-order one, or over $M_{2,min}$ where that is larger and required. Sections whose axes are not principal axes are refused, because they buckle about an inclined axis.

**Development (25.4, 25.5).** Equation 25.4.2.4a with $c_b$ the smaller of the distance to the face and half of the spacing, Equation 25.4.3.1 for hooks, 25.4.9.2 for compression, $1.3l_d$ for Class B laps, $l_d$ there without its minimum of 12 in. $\psi_g$ goes up in steps, so a yield strength between two grades counts as the higher one.

**Composite beam (AISC 360-22, I3).** The shear strength is that of the steel web (I4.2, G2.1), and the steel alone under the wet concrete follows Section F2 (I3.1b), both with the functions of Section 11.2. Plastic stress distribution with the slab force $\min(0.85f_c'A_c, F_yA_s, \Sigma Q_n)$; the fillets of rolled shapes are bands with the area that the three plates lack. Studs by I8.2a; lower-bound moment of inertia by Equation C-I3-1 of the Commentary. The concrete in the ribs is left out.

Verification (`tests/section-engine.test.ts`, `section-unbonded.test.ts`, `section-shear.test.ts`, `section-torsion.test.ts`, `section-slender.test.ts`, `section-development.test.ts`; the links are in the tests):

| Check | Reference | Nodal |
|---|---|---|
| T-section, 9 #11 and 5 #8, StructurePoint 4.4.5: $M_n$ | 2240.1 kip·ft | 2240.4 kip·ft |
| T-section, 8 #8, StructurePoint 4.4.1: $M_n$ | 770 kip·ft | 769.9 kip·ft |
| Two layers of strand, Purdue CE 572, Example 24.4: $M_n$ | 365 kip·ft | within 0.3 % |
| W21x50 with slab, AISC Design Example I.1: $\phi M_n$; $I_{LB}$ | 769 kip·ft; 2520 in⁴ | within 0.2 %; 0.5 % |
| Bar spacing for $f_s$ = 40 ksi and 2 in. cover, R24.3.2 | 10 in. | 10 in. |
| Unbonded tendons, increments for twelve tested beams (2025): 281, 176, 140, 105 MPa | as listed | within 1 % |
| Shear, StructurePoint simple beam: $\phi V_c$; required $V_s$ | 20.85 kip; 10.23 kip | within 0.1 %; 0.3 % |
| Shear, Dlubal 001666: (a), (b), $A_v/s$ | 35.0 kip; 24.5 kip; 0.41 in²/ft | within 0.1 %; 0.2 %; 1 % |
| Shear, PCI Journal 2023, hollow-core slab: $V_{ci}$; $V_{cw}$ | 47.3 kN; 80.7 kN | within 0.5 % |
| Torsion, StructurePoint cantilever: $\phi T_{cr}$; stress; $A_l$ | 23.49 kip·ft; 325.6 psi; 1.265 in² | within 0.2 % |
| Torsion, ACI 445.1R-12 box girder: $A_t/s$; $A_l$ | 0.414 mm²/mm; 4086 mm² | within 0.3 % |
| Sway column, StructurePoint (PCA Notes): $\delta_s$; $P_c$; $M_c$ | 1.378; 11,120 kip; 173.2 kip·ft | within 0.1 % |
| Development length, 107 values for Grade 100 (CMC) | 12 to 100 in. | within 0.75 in. |
| W21x50 alone, AISC Example I.1: $\phi V_n$; $\phi M_n$ | 237 kip; 413 kip·ft | within 0.2 % |

Further checks: rectangles and circles against the older functions ($10^{-9}$), T-sections against the bridge rating ($10^{-9}$), a pretensioned T-section against the LRFD formula (2 %), an L-shape with a hole against a million cells (0.2 %) and, cracked, against the fiber code (0.3 %, concrete stress 1 %), cracked rectangles, T-sections and prestressed sections against closed forms ($10^{-9}$), camber against double integration ($10^{-5}$).

### 11.7 Steel connections and anchors

Source: `src/design/conn-bolts.ts`, `conn-welds.ts`, `conn-groups.ts`, `conn-shear.ts`, `conn-forces.ts`, `conn-moment.ts`, `conn-base.ts` and `anchors.ts`. The engines work in kips, inches and ksi. Each limit state is one object with its demand, strength and written-out steps, from which the table, the calculation sheet and the ratio are made. A limit state that these forces need but that could not be checked, because a dimension is missing or the method does not cover it, is named as *Not complete*, and the result is then never OK. The drawings (`figure.ts`, `conn-figures.ts`) are to scale and are the same on the canvas and in the report.

**Bolts (J3).** $r_n = F_{nv}A_b$ for each shear plane; combined tension by J3-3; tearout and bearing for every bolt with its own clear distance in the direction of its own force. The strength of a joint is the sum over its bolts, each with the least of its shear, bearing and tearout in all connected parts (user note of J3.7); *Double Angle*, *Flange Plate Moment Connection* and *Brace Gusset* use the same sum. *Shear Tab* keeps the weakest bolt of Part 10 of the Manual, which is on the safe side. $F_{nv}$ counts with 83.3 % when the pattern is longer than 38 in. (950 mm) along the force (note to Table J3.2); the note is for end-loaded joints, and it is used for the ends of beams too. Slip: $\mu D_uh_fT_bn_s$ with $D_u$ = 1.13 and $k_{sc}$. Prying follows Part 9 of the AISC Manual for each part with its own thickness and $F_u$. The width of plate for a bolt is at most its spacing and $3.5b$ ([Modern Steel Construction, July 2016](https://www.aisc.org/globalassets/modern-steel/archives/2016/07/a-slightly-longer-look-at-prying_july-2016.pdf)); at the end of the plate it is at most the distance to the end and $1.75b$ on that side.

**Eccentric groups.** The instantaneous center is found by Newton's method for the three equations of equilibrium, with a bisection as a fallback. Bolts: $R = R_{ult}(1 - e^{-10\Delta})^{0.55}$, 0.34 in. at the farthest bolt. With bearing and tearout $R_{ult}$ is the least strength of each bolt in the direction of its own force, found anew at every step: the modified method of Denavit et al. ([AISC report FRR-2024-04](https://www.aisc.org/globalassets/aisc/research-library/210009_denavit_bolt-bearing-and-tearout-follow-up/aisc-frr-2024-04_denavit-bolt-bearing-and-tearout.pdf)). Without eccentricity it becomes the sum above, within the 2 % that the law leaves at 0.34 in. The elastic method checks the bolts one by one. Welds are cut into short pieces with $0.60F_{EXX}(1 + 0.50\sin^{1.5}\theta)[p(1.9 - 0.9p)]^{0.3}$; the piece that reaches its own ultimate deformation first controls. The elastic method takes the same groups with $I_p$; forces out of the plane always use it, without the directional increase and without contact of the parts.

**Shear tab.** The conventional configuration applies to one line of 2 to 12 bolts with $a \le 3\tfrac12$ in. and the limits on the thickness; the eccentricity of the bolts is $a/2$. Otherwise the extended one: eccentricity from the weld to the center of the bolts, shear with bending of the plate, its lateral-torsional buckling (F11), flexural rupture, and the largest thickness for which the plate yields before the bolts break. The weld must have $5/8$ of the thickness of the plate. Plate and angles must stand on the flat part of the web; with a cope at the top the bolts are measured from its edge. Coped webs: shear, block shear, and bending at the cope with the local buckling of Dowswell (2018).

**Concentrated forces (J10.1 to J10.8).** Flange bending, web yielding, crippling, sidesway and compression buckling, and the panel zone with and without its inelastic deformation. The stiffeners and the doubler that are needed follow from the largest shortfall. A pull with a negative sign is a push and the other way round, here and in *Brace Gusset*.

**Gusset welds.** They are loaded at their end: $\beta = 1.2 - 0.002l/w$ beyond 100 sizes and $180w$ beyond 300 (J2-1). Least size by the thinner part, Table J2.4.

**Base plate.** Design Guide 1, 2nd edition: concentric load, small and large moment, and uplift. The length $Y$ and the rod force follow from equilibrium with the bearing strength $0.85f_c'\sqrt{A_2/A_1} \le 1.7f_c'$. The plate in tension is checked over the whole width, as in the guide; the thickness for a spread of 45° is written beside it. When the pressure cannot balance the forces, no tension and no thickness are given. With ASD the steel of the rods is checked by AISC J3 ($F_{nt} = 0.75F_u$, $F_{nv} = 0.45F_u$, $\Omega$ = 2.00, J3-3b); the concrete around them has no allowable strength in ACI 318, so a base with forces in its rods is not complete with ASD. The bearing of the rods on the plate is not checked.

**Anchors (ACI 318-19, Chapter 17).** Steel, breakout, pullout, side-face blowout, pryout and the interaction. Projected areas are exact unions of rectangles. With three or four close edges $h_{ef}$ is limited to $c_{a,max}/1.5$ or $s/3$. Shear toward an edge is checked for the first row with all of the shear, or the last row when the washers are welded. A cover below 3/4 in. (19 mm) is not accepted; below 2 in. (50 mm), and for spacings or edges below six diameters, a message names the rules of 17.9.2. For $h_{ef}$ above 25 in. (635 mm) the 5/3 power law does not hold and $h_{ef}^{1.5}$ is used. Earthquake forces need *Overstrength*, because ductility is not checked.

**What could not be read.** AISC 360-22 could not be opened. Its equations and section numbers are those quoted in the AISC design examples v16.0; the text of AISC 360-16 was read for Sections J1 to J10, except for some equations of J10 that the copy shows badly (J10-5b, J10-6, J10-7, J10-10 to J10-12), which are from general knowledge and checked with the values of example II.B-1. The pretension of F3148 bolts could not be confirmed, so they are refused in slip-critical joints. The 15th and 16th edition of the Manual could not be opened: Table 10-9 for six and more rows is not confirmed. The text of ACI 318-19, Chapters 17 and 22, could not be opened; the equations come from examples that quote it.

Verification (benchmarks B150 to B156, `tests/connections-*.test.ts`):

| Checked | Against | Agreement |
|---|---|---|
| Coefficient C of bolt groups | Brandt (1982) 1.40; AISC II.A-20 3.07, II.A-24 3.55; an example of Maple Flow 4.467 | 0.6 % or better |
| C-shaped weld, inclined load | a public [spreadsheet](https://docs.google.com/spreadsheets/d/1mERCS0Ox1mBiwGvuVq9D5JJpXBzIYUw0): 70.11 kip, elastic 41.07 kip | 0.7 %, 0.1 % |
| Bolts, slip, welds | AISC First Semester Design Examples v16.0, J.1 to J.5 | 0.5 % |
| Shear tab, double angle, flange plates, J10 | AISC II.A-18, II.A-1A, II.B-1, LRFD and ASD, as listed by [SDS2](https://techsupport.sds2.com/main/Engineering/AISC16/AISC-II.A-18.htm) | 0.6 % |
| Coped W18x35 | Dowswell (2018), 1030 kip·in | 2 % (fillets left out) |
| Two bolts under an eccentric load, bearing | Denavit et al., FRR-2024-04, Table 25: 36.99 kip | 1 % |
| Base plates | Design Guide 1, Examples 4.1, 4.6, 4.7 | 0.5 %, 2 %, 1 % |
| Anchors | ACI 355.3R Examples 1, 5, 6; an example of SkyCiv; an ACI webinar | 0.5 %; 2 % |

### 11.8 Foundations

Source: `src/design/soil.ts`, `footing.ts`, `punching.ts`, `retaining.ts` and `src/components/foundations.ts`.

**Soil pressure.** The soil takes no tension: $q = \max(0, a + bx + cy)$. The plane that balances $N$, $Ne_x$ and $Ne_y$ is the minimum of a convex function, found by Newton's method with a line search, for any resultant inside the footing. The pressed area is a polygon, and the integrals over it are exact. All shears and moments of the footing come from integrals of this pressure less the weight of footing and soil, so no approximation is made for moments about both axes or partial contact. The effective area of Meyerhof can be chosen for the soil.

**Spread footing.** Service combinations are compared with the allowable pressure, overturning and sliding; strength combinations design the concrete. Which is which is an input. One-way shear follows Table 22.5.5.1(c) of ACI 318-19 with $\rho_w$, which gives less than $2\sqrt{f_c'}$ for lightly reinforced footings: older examples do not show this. 13.2.6.2 permits to leave out $\lambda_s$; the default keeps it. Least steel 0.0018 of the gross section, band of 13.3.3.3, development from the critical section of 13.2.7, bearing of the column and dowels. When a size is 0 it grows in steps of 3 in. or 50 mm until every check passes, the development of the bars too, and the thickness is then trimmed. When the section at $d/2$ lies outside of the footing on two opposite sides, two-way shear is reported as not applicable. Under a net uplift the footing is pulled at the top, where it has no steel: shear and bending then have the strength of plain concrete (14.5.2 and Table 14.5.5.1, $\phi$ = 0.60, 2 in. less thickness for bending).

**Punching.** The perimeter at $d/2$ is made of short pieces, so columns at an edge, at a corner and beside openings use the same code. Near an edge the closed and the open perimeter are both checked. $\gamma_v$ acts on the moment about the centroid of the perimeter. A load inside of the section acts at its own center. The stress with the largest size governs, whichever way it acts. Openings within $4h$ take away the part between their tangents. Studs and stirrups: Tables 22.6.6.1 to 22.6.6.3 and the outer section.

**Retaining wall.** Rankine or Coulomb pressure on the vertical plane through the heel. The surcharge loads the soil under the base but does not count against overturning and sliding. Stem, toe and heel use 1.2D + 1.6H and 0.9D + 1.6H with and without the surcharge on the heel. Where toe or heel bends the other way, it counts as plain concrete.

**Bearing capacity and settlement.** The general equation with the factors of Vesić, Hansen, Meyerhof or Terzaghi and the water table through effective unit weights. *Hansen* follows Brinch Hansen's paper of 1970 (Danish Geotechnical Institute, Bulletin 28): $s_q = 1 + (B/L)i_q\sin\phi$, and for $\phi$ = 0 sums, $(\pi + 2)s_u(1 + s_c + d_c - i_c) + q$ with $s_c = 0.2B/L$, $d_c = 0.4D/B$ and $i_c = 0.5 - 0.5\sqrt{1 - H/(As_u)}$. The paper was read in a [scan](https://www.scribd.com/document/593639107/Brinch) with poor text: the added $q$ and the factor $1 - i_c$ on $s_c$ under an inclined load are our reading. EM 1110-1-1905 gives $\tan\phi$ and products under his name; that form is a method of its own. For cohesion with friction both use the factors tabulated by Bowles; the paper writes $(q + c\cot\phi)N_qs_qd_qi_q - c\cot\phi$, which is less (8 % for a footing of 1.8 m with $\phi$ = 36° and $c$ = 20 kPa). The allowable pressure is gross: the net capacity over the factor of safety plus the soil that was there before. $N_\gamma$ of Terzaghi is an approximation within 10 % of his table. Settlement: influence factors of Steinbrenner (1934) for a rectangle on a layer; a rigid footing settles 0.93 times the center.

**Soil springs.** Winkler's model: at each node of a mat or strip a spring $k_sA_i$ with the tributary area. One-way springs are short bars that carry compression only, which the linear static analysis takes out where they would pull (Section 5.3). A strip along X or Y also gets the rolling stiffness $k_sb^3/12$ per length.

Verification (benchmarks B157 to B161, `tests/foundations-*.test.ts`):

| Checked | Against | Agreement |
|---|---|---|
| Soil pressure, one and two eccentricities | closed forms of [Irles and Irles](https://core.ac.uk/download/230689783.pdf); 400 random resultants in equilibrium | 0.1 % |
| Bearing capacity | EM 1110-1-1905; an example of the New Jersey Institute of Technology, 504 kPa; Hansen after Bowles, 5050 kPa | 0.5 %, 1 %, 0.5 % |
| Settlement | half-space 1.122 and 0.561; integral of Boussinesq's strains | 0.1 %, 1 % |
| Spread footing | ACI example, 12 ft square; StructurePoint | 1 %; 1.5 % |
| Punching | StructurePoint (interior, edge, round); ACI 421.1R Example 2; Dlubal 9962 | 0.5 %; 4 % outer section |
| Retaining wall | StructurePoint (ACI 318-19); a course example of Kansas State University | 0.3 %; 3.5 % (rounded $K_a$) |
| Strip on springs | Hetényi (1946), load in the middle and at the end; triangle of pressure after lift-off | 0.4 %; 3 % |

## 12 Form-finding

Source: `src/geom/formfind.ts`.

**Force density method** (Schek 1974). With the branch–node matrix split into free and fixed parts $\mathbf{C} = [\mathbf{C}_f\ \mathbf{C}_x]$ and $\mathbf{Q} = \mathrm{diag}(q_j)$, $q_j = T_j/l_j$:

$$\left(\mathbf{C}_f^{\mathsf T}\mathbf{Q}\mathbf{C}_f\right)\mathbf{x}_f = \mathbf{p}_x - \mathbf{C}_f^{\mathsf T}\mathbf{Q}\mathbf{C}_x\,\mathbf{x}_x,$$

and likewise for $y$ and $z$. One sparse factorization serves the three coordinates.

**Dynamic relaxation with kinetic damping** (Barnes 1999). Each node has a fictitious mass $m_i = 0.55\sum_j \left(EA_j/l_{0j} + |T_j|/l_j\right)$ over the lines meeting at it, which keeps the explicit integration with unit time step stable. Velocities are updated from the residual forces; when the total kinetic energy falls, the nodes are moved back half a step and all velocities are reset to zero. Iteration stops when the largest residual is below the tolerance times the largest force. Lines are linear springs with rest length $l_0$ (a factor of the drawn length, or a target length), optionally tension-only; free nodes may also be tied to their starting positions by a spring.

## 13 Optimization

**Evolutionary optimizer** (`src/core/optimize.ts`): real-coded genetic algorithm with binary tournament selection, blend crossover (BLX with a 25 % overshoot), Gaussian mutation (standard deviation 10 % of each range), elitism, and an optional Hooke–Jeeves pattern search from the best individual. Evaluated designs are cached. It is a heuristic: it does not guarantee a global optimum, and results depend on the seed.

**Section sizing** (`src/fe/sizing.ts`): members are grouped by element ID; each pass gives every group the lightest candidate whose utilization (Section 9) is at most the target under the current forces, re-analyses, and repeats until no group changes. In statically indeterminate structures the result can depend on the starting point and need not be the global minimum weight.

## 14 Geometry kernel

Source: `src/geom`. Curves are lines, polylines, circular arcs, rational B-splines (NURBS) and chains of these. Surfaces are untrimmed NURBS patches. NURBS evaluation, knot insertion and global interpolation follow Piegl & Tiller (1997). Exact: arcs and circles as rational quadratics, extrusions, surfaces of revolution, iso-curves, sub-curves. Approximate (built by interpolating sampled points, or by sampling): loft, sweep, surface from points, surface offset, curve offset of free-form curves, curve–curve intersection, closest point, surface morph. Solids are closed meshes; booleans use the Manifold library.

## 15 Verification

### 15.1 What is checked, and against what

- **Benchmarks.** Every benchmark compares results of the solver with reference values, mostly closed-form solutions evaluated from the benchmark's own parameters, otherwise published values, independent numerical solutions or stored OpenSees results. The [verification report](verification-report.md) lists each one with its source, error and tolerance. All benchmarks run on the three factorization kernels in every test run and can be run in the app. Every benchmark is also rebuilt from ordinary components and solved again.
- **Independent reference solver** (`src/ref/refsolver.ts`), which shares no code with the main solver: 55 random space frames and trusses in every test run.
- **OpenSees** (Section 15.3). The comparisons were run by hand with the scripts in `scripts/crosscheck`; the stored numbers are checked in the tests where a fixture or a benchmark exists.
- **Independent review** (Section 15.2).

### 15.2 Independent review of the packages of 0.16.0

The theory and code of each new package were reviewed by an agent other than its author. The reviews used separate implementations and hand solutions where that was practical. The cases that failed before a correction are kept as tests (`tests/nonlinear-review.test.ts`, `seismic-review.test.ts`, `bridge-review.test.ts`, `members-review.test.ts`, and cases in `solids.test.ts` and `staged.test.ts`).

- **Moving loads:** a separate frame solver with a brute-force search in Python for 13 bridges (472 extremes: odd spans, unequal elements, a grade of 14 %, a frame with columns, elastic supports, trains longer than the bridge, variable spacing inside the vehicle, patterned lane load on five spans). Largest difference $4.4\times10^{-6}$ of the peak, from the grid of the search.
- **Tendons:** nine tendons against a numerical integration of friction and slip and the force method: tendon force within $3\times10^{-6}$ (steep profile; $6\times10^{-7}$ otherwise), secondary moment converging with the element size.
- **Member design:** a second implementation of AISC 360 Chapters D to H and of ACI 318-19 (22.2 to 22.5, 6.6.4) in Python, compared on 5,200 random steel checks over all shape families, 189 beams and beam-columns from the analysis to the governing ratio, and 420 random columns. The strengths agree to $10^{-13}$ or better, except single angles ($2\times10^{-4}$ from the integration of $\beta_w$, and the safe-side choice listed in Section 16.8).
- **Buildings:** free floors, dropped loads, supports out of line by rounding, second-order shear in shell walls, and reactions of supports that hold a floor in dynamic analyses.
- **Nonlinear analyses:** about 30 separate cases. The steel and concrete laws against a second implementation under random cycles ($4\times10^{-15}$); the damper against an exact integration ($8\times10^{-7}$); tangents against finite differences; a biaxially bent concrete column and a skew channel against OpenSees ($10^{-8}$); P-Δ of bearings against exact statics ($2\times10^{-4}$ at 0.007 rad) and against the buckling load of a rigid column on a bearing. No wrong formula was found. Three errors in messages and load input were corrected: equilibrium above the buckling load was not reported, a softening warning could be lost, and a jump in a record could be smeared over one step by rounding.
- **Solids and stages:** second-order reactions of shells and solids, the order of support stages, the equilibrium error after unloading, and published values for EN 1992-1-1.

Unit tests of the member design package add every shape against formulas for its dimensions, all W shapes against the earlier check, equations of E4, E5, F5 and F9 written out, continuity at the limits, signs and symmetry, columns against a section cut into a million cells and against a brute-force search over neutral axes, and members independent of subdivision, direction and rotation.

A review does not prove that a program is free of errors. Errors found later are listed in [known issues](known-issues.md).

### 15.3 Comparison with OpenSees

Version 3.8 (openseespy).

**Plastic hinges.** The capacity curve of a two-storey frame (B37) agrees within 0.2 %.

**Building** (`opensees_seismic.py`, B56). L-shaped three-story frame with rigid floors: static analysis, six periods, CQC. Largest relative difference $4\times10^{-12}$.

**Direct analysis** (`opensees_direct_analysis.py`, B86). Plane frame: roof sway 16.6697 mm in Nodal against 16.6687 mm; base moments 13.991, 55.664 and 85.446 kN·m against 13.989, 55.667 and 85.447; largest ratios 0.61052 and 0.91925 against 0.61053 and 0.91925.

**Moving loads** (`opensees_moving.py`). Girder of 100 + 140 + 100 ft in 1 ft elements, 681 analyses, all axle positions on the 1 ft grid, spacings 14 to 30 ft:

| | OpenSees, 1 ft grid | Nodal |
|---|---|---|
| Largest moment at 170 ft | 2729.079 kip ft | 2729.079 kip ft |
| Pier moment | −2768.367 kip ft | −2768.415 kip ft |
| Pier reaction | 224.5907 kip | 224.5908 kip |
| Uplift at the abutment | −19.0585 kip | −19.0585 kip |

The envelope is never below the stepped result. At 69 sections the differences are below 1.5 kip ft; they come from the 1 ft grid.

**Solids** (`opensees_solids.py`). On a distorted block of 144 tetrahedra the 4-node element agrees to 12 digits. The 10-node element agrees to 12 digits after division by 6: openseespy returns displacements six times larger, because this element has one sixth of its stiffness there. This was shown without Nodal: a unit cube of six such elements stretched by $\varepsilon$ gives the reaction $EA\varepsilon/6$ in openseespy, and $EA\varepsilon$, the exact value, with its 4-node element. A cantilever block in shear with hexahedra (deflection in 10⁻⁴ m):

| Mesh | Nodal | SSPbrick | bbarBrick | stdBrick |
|---|---|---|---|---|
| 16 × 4 × 4 | 1.05648 | 1.05652 | 1.05200 | 1.02646 |
| 32 × 8 × 8 | 1.05995 | 1.05995 | 1.05867 | 1.05210 |
| 48 × 12 × 12 | 1.06078 | 1.06078 | 1.06020 | 1.05722 |

**Nonlinear analyses** (`nonlinear_export.mts`, `nonlinear_opensees.py`). Largest difference over the whole curve in % of the peak, and root mean square (RMS):

| Case | Peak difference | Largest | RMS |
|---|---|---|---|
| RC column, cyclic, small displacements | 0.0002 % | 0.64 % | 0.12 % |
| RC column, cyclic, P-Δ | 0.0000 % | 0.72 % | 0.14 % |
| The same two with OpenSees' rule for $\varepsilon_p$ beyond $\varepsilon_{cu}$ (Section 8.3) | 0.0000 % | 4e-5 % | 1e-5 % |
| Steel portal, cyclic, P-Δ | 0.0000 % | 2e-5 % | < 1e-5 % |
| Two-story fiber frame, time history, 3 % Rayleigh damping | 0.0000 % | 3e-5 % | 1e-5 % |
| The same with P-Δ, undamped | 0.0000 % | 3e-5 % | 1e-5 % |
| Two-story frame with nonlinear dampers: displacement / force | 0.0000 % | < 1e-5 / 3e-5 % | 1e-5 % |
| Bearing, motion along a line at 45° | 0.002 % | 0.22 % | 0.08 % |
| Bearing, two different motions: displacement X / Y | 0.30 / 0.09 % | 0.58 / 0.69 % | 0.25 / 0.30 % |
| Bearing, two different motions, against SciPy with the equation of Section 8.5 | 0.002 / 0.02 % | 0.017 / 0.025 % | 0.010 % |
| Example frame with dampers, P-Δ, 2 % Rayleigh damping | 0.02 % | 0.30 % | 0.12 % |

For two different motions OpenSees uses the axis-dependent form of the biaxial law. In the last row OpenSees includes the geometric stiffness in the Rayleigh term; without damping the bare frame agrees to $10^{-5}$ %.

**Random models** (`run.ts`, `analyses.ts`, `shells.ts`). A seeded generator draws frames, trusses and plates with releases, rigid offsets, rotated and moving supports, springs, links, rigid floors, cables, temperature and line loads. Nodal writes each model as an OpenSeesPy script with its own export (File > Export structural model), and OpenSees solves the script. Displacements, reactions, end forces, spring forces, frequencies and mode shapes are compared number by number. The error is the largest difference divided by the largest value of the same kind in the structure.

| Comparison | Models | Result |
|---|---|---|
| Static and modal | 2,500 | 2,239 agree within $10^{-6}$ (7,794 load sets, 9,620 modes); 257 are unstable, and both programs say so; 4 have a load where nothing is stiff, and the export refuses them; none differ |
| Second-order | 250 | all agree, worst $3\times10^{-9}$ |
| Buckling, first 3 factors of each load set | 250 | all agree, worst $6\times10^{-6}$ |
| Time history, 200 steps | 250 | all agree, worst $5\times10^{-10}$ |
| Response spectrum, SRSS and CQC | 250 | all agree, forces $1.0\times10^{-5}$ |
| Shells, three meshes | 5 | plates on the same mesh $10^{-11}$; extrapolated: wall 0.015 %, cylindrical roof 0.26 % |

**Unsymmetric sections** (0.25.1). 271 random models in which every section is an angle or a Z (910 load sets, with releases, offsets, temperature gradients, rotated members and modes) agree with OpenSees to $1.6\times10^{-8}$. Until 0.25.0 this comparison could not find the missing product of inertia, because the export gave OpenSees the same two inertias. Second-order and buckling comparisons use the drawn elements in both programs (`asDrawn`), so they do not show the error of a coarse mesh.

Limits of this comparison: shells are not in the random static models, because the two programs have different membrane elements. Spectra use lumped masses, because the participation factors of OpenSees leave out $\mathbf{M}_{fs}$; the consistent case is checked against the closed form of the uniform cantilever. Frequencies are not compared where a release frees a translation or the twist of a member end: Nodal condenses the mass of that end, which made the first frequency of a test frame 14 to 20 % different with one element per member and $10^{-6}$ with 16. Second-order and buckling cover frames without shear deformation, releases, bars, temperature and axial line loads. OpenSees keeps a rigid floor flat with linear equations, so the forces on it get no lever arm when it turns; Nodal includes that effect (B54), and it is switched off for this comparison only. The largest random model has 65 members: this tests the formulation, not the size. The export uses the member axes of Nodal, so an error in the axes would show on both sides; the axes have their own tests.

Creep, construction stages, prestress and concrete design were not compared with OpenSees.


## 16 Known limitations

This section lists what the program does not do or does only approximately, by topic. Errors of released versions are in [known issues](known-issues.md).

### 16.1 General

- The results are for exploration, teaching, research and early-stage design. They are not a substitute for the judgment of a licensed engineer.
- Linear analyses are linear elastic with small displacements. Member and shell properties are constant along an element; there are no tapered elements.
- No B-rep kernel: no trimmed surfaces, no solid fillets or shelling, no STEP or IGES.
- Size and speed: the factorization runs in WebAssembly with at most 4 GB for the factor (Section 5.2). Measured times and the largest model that fits in a browser are in `PROGRESS.md` and the README.

### 16.2 Line elements

- No warping torsion (uniform torsion only) and no shear-center offset for channels, tees and angles: twist and torsion caused by that offset are not computed. The buckling analysis with "Warping and Twist" has both, but starts from forces without them.
- **Torsional, flexural-torsional and lateral-torsional buckling are not found** by second-order, direct, nonlinear or pushover analysis, nor by the buckling analysis while "Warping and Twist" is off. With it, and in the member components of Section 6.5, they are found as elastic critical loads; strengths come from the member checks (Section 11.2). Cruciform and other sections without a check have no strength check at all.
- Plastic hinges on unsymmetric sections (angles) form separately about $y$ and $z$; the pushover analysis warns. Generic Section and Section Table have no product of inertia.
- The geometric stiffness leaves out shear deformation, which makes very shear-flexible columns up to some percent weaker than in Engesser's theory, and it is a Guyan reduction at released ends (Sections 2.2 and 2.3). Members with an axial force are divided automatically (Section 6.4).
- The drawn deflected shape between nodes is approximate for Timoshenko members.
- Two-node springs are linear, have no mass and no geometric stiffness.

### 16.3 Shells and solids

Shells:

- Triangles use a constant-strain membrane; prefer quadrilaterals.
- Loads are lumped to nodes. Temperature loads on shells and line loads on shell edges are not implemented.
- Stresses are center values averaged at nodes, so peaks at edges are underestimated on coarse meshes.
- Linear elastic in every analysis, and geometrically linear in the nonlinear analyses.

Solids:

- Isotropic, small strains. Linear elastic, except in Elastic-Plastic Solids (von Mises, linear isotropic hardening, one load set at a time, no unloading cycles between load sets). No cracking, crushing, contact, large displacements or incompressible material. Above $\nu = 0.49$ the mean stress, and with it the normal and principal stresses, jumps between elements and can be far off (a thick pipe with $\nu = 0.4999$: three times the pressure), while displacements and von Mises stresses stay right; a warning says so. The yield condition is for metals, not for concrete or soil.
- Trapezoidal elements in a slender beam lock: with six trapezoids along the beam of MacNeal and Harder the deflection is a small fraction of the exact one, as they report for other 8-node bricks. Rectangular elements do not have this problem. Keep elements near-rectangular where bending matters.
- Wedges are stiff when they bend in the plane of the triangle; 4-node tetrahedra are stiff in all bending.
- Hexahedra do not contain the quadratic field under self-weight exactly; the error falls with the square of the element size.
- Mesh Solid takes one closed body at a time. Bodies that touch must be united first, so that they have one material; there is no tie between different meshes and no contact. Assemble Model warns when faces touch without common nodes, and when its tolerance closes a gap between bodies. Blocks from Solid Box must have matching nodes.
- The mesher refuses surfaces with open edges, faces that cut each other, and knife edges where two faces nearly touch. Of 80 random combinations of boxes, cylinders and balls with very thin slivers, about one in eight could not be meshed. It follows the facets of the given surface; it does not know the true cylinder behind them.
- A part thinner than the size asked for gets *Through* elements over its thickness where that is possible. Otherwise a warning says how many it has. Thin sheets are better modeled as shells.
- There is no adaptive refinement. The summary suggests a size; the user sets it.
- Members and shells share only translations with solids. A member that ends on a solid is hinged there unless Connect To Solid joins it (Section 5.5). Influence lines, moving loads, staged construction, pushover, the nonlinear frame analyses and the OpenSees export do not take these connections and say so. A node of a connection cannot have a prescribed movement or a second connection. Rotations of the connection are small. A distributing connection follows the mean rotation, so a local load near it is not exact. A member may also be continued into the solid. A member held by nodes of the solid a distance $a$ apart still turns at its end by $Ma/(3EI)$ with one element inside.
- The stress at a re-entrant corner, a point load or a point support has no limit as the mesh is refined.
- Not in pushover (refused). Geometrically linear in the nonlinear analyses (a note says so). Solid Results does not give principal and von Mises stresses of a response spectrum combination; the view shows them with a remark.
- The geometric stiffness ignores the incompatible modes; it converges with refinement.
- Temperature is uniform in each element; there are no gradients and no heat flow.
- A total force or moment on faces is a traction that varies linearly over them. Near its full plastic moment an end face loaded in this way yields locally first; load it through a rigid connection for a limit load.
- Results of the iterative solution have the accuracy given in Solid Solver, $10^{-10}$ of the load by default. It applies to meshes with 10-node tetrahedra only.
- Material names, sections and code checks do not apply to solids. The simplified utilization covers line elements only.

### 16.4 Stability and one-way members

- Second-order analysis is for small rotations; loads keep their direction, and the geometry is not updated.
- Buckling analysis treats tension-only, compression-only and cable members as ordinary bars, with a message.
- Linear buckling keeps the geometry of the unloaded structure. A warning appears where the estimate of Section 6.8 finds that this matters; it looks at line elements only, and its threshold is a judgment.
- Buckling with warping and twist (Section 6.5): elastic and perfect; no yielding, residual stress or initial crookedness, and no change of the section's shape (local and distortional buckling belong to Section Buckling or to shells). Deflections, torsion from eccentric loads and bimoments before buckling have no effect on the factors. There is no second-order analysis with warping: without an initial twist it would only repeat the buckling load, and an analysis with imperfections is not available.
- Sections whose warping constant is not known (custom outlines, generic sections without a typed $C_w$, tapered tees, double angles) are refused by the member components, and by the whole model where such a member twists in the first mode. In the other modes they twist against uniform torsion about their centroid, with a message. A typed $C_w$ of a generic section goes with a shear center at the centroid.
- Thin-Walled Section has sharp corners. The fillets of rolled shapes are missing in $J$: the critical moment of an IPE 500 over 8 m is 6.7 % too low. $J$ and $C_w$ can be typed.
- At a joint, *Load Height* belongs to the member that takes the load up (Section 6.5). The second-order effect of rigid offsets of a member from its nodes is not included.
- At joints that are not in line, warping is either free or fully held; no stiffness of the joint and no transfer of warping from a beam into a column. Where a line changes its section the rate of twist is continuous, which is approximate when the depth changes.
- Member Buckling From Result takes one member with the supports the user names. Sidesway and the help of neighboring members are not included, and end releases or offsets inside the member are ignored with a message.
- Section Buckling: one half-wave between simply supported ends, constant stress along the member, one cell at most, no holes, no rounded corners. Names of modes are a judgment (Section 6.6).
- Response spectrum, modal and linear time history analysis, influence lines, moving loads, pushover and staged construction also treat them as ordinary bars. Static, second-order, direct and the nonlinear analyses follow them.

### 16.5 Buildings, seismic and wind loads

Rigid diaphragms and masses:

- Diaphragms are horizontal, rigid in plane and free out of plane. No semi-rigid diaphragms and no diaphragm forces (chords, collectors, $F_{px}$).
- With large displacements, a floor held by supports in its plane must also be held against rotation, else the analysis stops with a message. The floor stays level. Its rotation about $Z$ and the finite tilts of its nodes are combined by spins, which is exact for a floor that turns while its nodes tilt little.
- Influence lines and moving-load envelopes of in-plane reactions of supports on a rigid floor are not available (error). Supports with rotated axes and prescribed movements in the plane of a floor are refused.
- Two supports that fix the same direction and are less than a millionth of the floor size out of line count as in line. Further out of line they lock the rotation of a rigid floor, as the exact constraint demands, with very large opposite reactions.
- Reactions of more supports in the plane of a floor than statics needs are shared by a least-squares rule; only their resultant is exact.
- The accidental shift moves the lumped masses at the floor nodes; the mass of column parts between floors stays.

Linear dynamics:

- Response spectrum and linear time history take one direction of ground motion at a time and have no P-Δ. Damping is of the Rayleigh type (time history). Inertia forces on members are lumped at the nodes when member forces are recovered.
- Prescribed support movements (settlements) are left out of the response spectrum and time history.
- They are not code-compliant seismic design checks by themselves.

Story results:

- Not for the large-displacement analysis. Time history values are taken at stored times only. $A_x$ and the edge ratio are given only for single static cases.
- Drift checks use one direction at a time. ASCE 7-22 also asks for $\beta \ge 1.25/\Omega_0$ and sets $\theta_{max} \ge 0.1$; neither is applied.
- Several separate rigid floors at one level (towers on a common model) are one story: $V$, $K$ and $\theta$ are sums and the drift at the center of mass is an average (a note says so). Where an outline leaves nodes of the level outside the floor, the drift at the center of mass is the mean motion of all nodes of the level, not that of the rigid floor alone.
- The forces of solids in a story cut leave out the effect of temperature.

Equivalent lateral forces:

- Not covered: the limits on the use of the procedure (Table 12.6-1), redundancy $\rho$, $E_v$, overstrength, orthogonal 100/30 combination, irregularity checks, the two-stage procedure, soil–structure interaction, the cap on $S_{DS}$ of 12.8.1.3, period formulas 12.8-8 to 12.8-10, and the multi-period form (Method 1) of 7-22. Whether snow, partitions or storage live load belong to $W$ is the user's choice in Mass Source.
- Site coefficients: 7-16 only; of the exceptions in 11.4.8 only the 50 % increase of $S_{M1}$ is available.

Wind:

- Rigid buildings only (the gust factor $G$ is an input; there is no calculation for flexible ones), rectangular plan, flat roof, walls only (no roof uplift or parapets), no low-rise torsion exemption, no escarpment calculation for $K_{zt}$, one floor per level when rigid floors are used. Open buildings are refused.

Sources: the text of ASCE 7 itself could not be opened. Constants were checked against secondary sources:

- ASCE 7-16 Supplement 3 (sbcc.wa.gov): Tables 11.4-1 and 11.4-2, Section 11.4.8. S. K. Ghosh Associates: $F_a$, $F_v$.
- ideCAD help: Tables 12.8-1 and 12.12-1, the exponent $k$, $C_u$, $A_x$ and its limits. IISEE/BRI: Table 12.8-2 (ft values). Bentley RAM help: $C_t$ and $x$ for buckling-restrained frames. ICC, "Method 1 vs Method 2": minimum $C_s$ and the two-period form in 7-22. NIST TN 1863-1: results of the procedure.
- Dlubal KB 001877: $\theta_{max}$, also its 7-22 lower bound of 0.1. Tekla help: $A_x$ and its limits.
- Wind: prose-eng.com and Tekla help (7-22 constants of $K_z$, $K_d$); ICC slides and SkyCiv ($\alpha$, $z_g$ of both editions, $K_e$); Dlubal KB 002021 and a reproduction of ASCE 7-10 Figure 27.4-8 (load cases and pressures); Bentley and Dlubal KB 002021 ($e = 0.15B$, 75 %, 56.3 %); ASCE Collaborate, quoting 7-10 Section 27.4.7 (16 psf); a published wind example ($-0.7$ on side walls, and $-0.34$ leeward at $L/B = 1.8$, which fits $-0.3$ at $L/B = 2$).
- **Not confirmed in any source that could be opened:** leeward $C_p = -0.2$ for $L/B \ge 4$; $GC_{pi} = 0.18$ for partially open buildings; linear interpolation of $C_u$ between the rows of Table 12.8-1; $F_a \ge 1.2$ for the default Site Class D; that 7-22 keeps 100 % scaling of the modal base shear and Table 12.12-1.

### 16.6 Nonlinear analysis

Large-displacement analysis (Section 8.1):

- Strains stay small: the material is linear in the local deformations, so the formulation is accurate for large rotations of slender members, not for large stretching. Shear deformation is included only through $\mathbf{k}_7$.
- Applied moments keep their direction in space. With rotations about more than one axis such moments do no conservative work, and the energy used by the line search is then approximate (plane problems are exact).
- Frame members with released translations (an axial release, for example) stay geometrically linear, with a note. Rotated supports are treated as supports in global axes for these members, with a message. Shells, solids and two-node springs stay geometrically linear, with a note.

Pushover with plastic hinges (Section 8.2):

- Concentrated hinges only: no spread of plasticity along a member, no shear or axial yielding, no strength degradation or rotation capacity. Uncoupled bending hinges about $y$ and $z$. The axial force interaction is applied when a hinge forms and is then kept.
- Small displacements; P-Δ from gravity only, and the gravity stage is first-order. Tension-only, compression-only and cable members are ordinary bars. Shells and springs stay elastic.
- It is not an evaluation to ASCE 41 or any other standard.

Nonlinear static and time history analysis (Sections 8.3 to 8.7), for research and teaching:

- Not modeled: bond slip along a member, bar buckling and fracture, low-cycle fatigue, shear failure, shear–flexure interaction, warping, local buckling, residual stresses, concrete tension, creep, isotropic hardening of steel, strength degradation of links, temperature or velocity effects in bearings, velocity-dependent friction, vertical motion of a pendulum bearing.
- Shells, solids and two-node springs stay linear (yielding of solids has its own analysis, Section 8.9). Shell membrane forces cause no P-Δ effect.
- Trusses do not yield; use a bilinear link for a buckling-restrained brace.
- Channel and angle fibers include the coupling of both axes, but not the offset of the shear center.
- The hinges of the Plastic Hinges component are ignored here, with a message.
- The result of a softening section depends on the element length and the number of integration points (Section 8.4).
- No arc-length method in the nonlinear static analysis: snap-back of the control displacement cannot be followed.
- No error control of the time step; time steps are cut only when Newton's method fails. Run again with half the step.
- With large displacements, member loads keep their direction, rigid diaphragms and the rotational inertia follow small rotations, and links keep their initial axes.
- Horizontal ground motion is the same at all supports.
- Section histories are kept for the 12 most strained sections (from the end sections only in larger models) and link loops for 60 links, at most 4,000 points each.
- The consistent-mass ground load is $-\mathbf{M}_{ff}\mathbf{r}\,\ddot u_g$ as in the linear time history: the coupling $\mathbf{M}_{fs}$ to the supports is neglected in both. It vanishes with lumped mass and with mesh refinement.
- Compared with sixteen laboratory tests only (Section 8.8): strength between 21 % low and 4 % high; the deflection at the largest load of beams 26 to 40 % low.

### 16.7 Moving loads and prestress

Moving loads:

- Linear structures and one line of members. No transverse distribution, no influence surfaces, no centrifugal or braking force, no wheel lines.
- Not enforced: that the two trucks stand in adjacent spans (AASHTO LRFD). The envelope takes the worst position with at least 50 ft between them, which is the same or on the safe side.
- The two-truck combination for reactions applies to supports whose nearest path point is more than 1 % of the path length from the path ends. For a pier modeled with columns, moments and axial forces in the columns do not get it.
- The multiple presence factor is never applied by itself, and must not be used with the fatigue truck. The optional pair of tandems for negative moment in the AASHTO commentary is not included.
- No permit trucks, no design lane of other codes, no pedestrian load, no tire contact area. Load combinations of the envelope with dead load must be made by the user.
- Concurrent forces are given for the governing position only (moment with shear, and the other way round).
- Wheels that govern exactly at a jump (shear at a support) are placed 0.02 % of the path length inside in the returned load case, so its value is slightly smaller than the envelope.
- Rotations are not available. The time grows with elements × stations: about 2 s for 180 path elements with 361 stations on the build machine.

Tendons:

- **No prestress in analyses with geometric stiffness** (Section 4.4): they stop with an error. Second-order effects of the other loads on a prestressed member must be run without the tendon and combined by the user. External tendons between deviators are not modeled.
- Loads only: no tendon stiffness, no bond, no stress increase under load, no strength or crack check, no time-dependent analysis (creep, shrinkage and relaxation are one given number).
- Elastic shortening uses the prestress alone and one average for the tendon.
- A tendon given as a curve needs straight members. With eccentricities, cranked or curved members work, but the tendon follows the chords of the elements.
- Friction at an eccentricity is a distributed moment. Line loads follow it exactly only from node to node, so secondary moments depend slightly on the mesh when friction or exact geometry is on. At the default size (a twentieth of the tendon length) the secondary moment was off by 0.16 % in a two-span test, by up to 0.09 % in a review of two- and three-span girders with usual profiles, and by 0.8 % for a very steep profile (sag 1.2 m in spans of 10 and 12 m); the error falls about with the square of the element size. Without friction and with small angles there is no such error.
- Members along a tendon must have their local $z$ axes on the same side. A vertical member drawn downward has its $z$ axis opposite to one drawn upward; the component stops with an error when the two meet.
- Anchors cannot sit at released member ends. Tendons do not pass their force through hinges.
- Fiber stresses: gross elastic section, bending about local $y$ only.

Sources: the text of the AASHTO LRFD specification could not be opened. The truck, tandem, lane, 90 % and 50 ft values were confirmed in secondary sources (Caltrans BDM 4.7, Louisiana DOTD LADV-11 development report, University of Maryland course notes), and so were the SI values 15 m, 145 kN and 4.3 m of the two-truck rule (Bentley CONSPAN help). That axles which do not contribute are neglected is stated in Caltrans Bridge Design Practice, chapter 3 (October 2022). **Not checked in a primary source:** the 25 % deflection rule, the placement of the two trucks in adjacent spans, the friction coefficient range 0.15 to 0.25, and the SI value 9.0 m.

### 16.8 Member design

Steel:

- Not covered here: connections (Section 11.7), block shear and holes (rupture only with a given $A_e$), concentrated forces on webs and flanges (J10), tension field action, stiffeners, composite members (Chapter I), torsion of open sections (reported when it is more than 5 % of the available shear stress), H1.3, fatigue, seismic provisions (AISC 341), serviceability.
- E4 for bracing offset from the shear center (new in 360-22) is not covered.
- No $R_m$ factor and no destabilizing loads above the shear center for lateral-torsional buckling. The increase of $C_b$ by axial tension (H1.2) is not used; this is on the safe side.
- Tapered members, unequal flanges, crane girders, HSS with slender webs in flexure and noncompact channels are not covered (the last two are reported as such).
- Tees and double angles in minor-axis bending follow the Commentary, not the Specification.
- An angle bar in a truss is treated as concentrically loaded unless Section E5 is chosen; eccentric end moments are not added.
- $E$ = 29,000 ksi is always used in the strengths. The $E$ of the material in the model affects only the analysis.
- Shapes from the Tube, I Section, Channel or Angle components carry no design data and are listed as not checked. Metric names exist for W shapes only. Pipe20XS is left out, because its tabulated area does not agree with its wall thickness by 3.3 % in the source.
- With a linear result $K = 1$ is used, which is not safe for columns of unbraced frames and cantilevers; there is a warning.
- Local buckling of unequal angles about the minor axis uses the long leg with the section modulus of the farther toe. This is on the safe side, by up to about 40 % of that strength.
- Built-up girders beyond the limits of Section F13.2 without stiffeners ($h/t_w$ above 260 or $0.40E/F_y$, web area above 10 times the flange area) are reported as not covered.
- The numbers of the equations for lateral-torsional buckling of HSS (F7-10 to F7-13) are those of 360-16 and the first printing of 360-22; the errata of January 2025 renumber them F7-8 to F7-11.
- The older component AISC 360 Check covers single W shapes by 360-16.

Concrete:

- Concrete Design and Column Check do not cover (the components of Section 11.6 do for some of it): T-sections, beams with axial tension, torsion above the threshold (reported), two-way slabs, walls, joints, bar spacing, laps and development, crack control, deflection, Chapter 18, prestress, lightweight concrete, limits of high-strength bars that depend on $f_c'$.
- Slenderness from a linear analysis is for nonsway frames only; the program does not decide whether a frame is nonsway. Sway frames need a second-order analysis with reduced stiffness set by the user. Concrete Design and Column Check do not check the limit of 1.4 on second-order over first-order moments (6.2.5.3); Slender Column does, and covers sway frames with $Q$ or $\Sigma P_u/\Sigma P_c$.
- Beam shear is taken at the node, not at $d$ from the support; this is on the safe side. Compression steel is not counted in the strength of given beams.
- $f_y$ above 80 ksi is limited only in $P_o$; bars above 100 ksi are refused (Table 20.2.2.4(a)).

Any concrete section, and the composite beam (Section 11.6):

- Not covered: grouted post-tensioning, bonded and unbonded strands in one section, unbonded tendons with an axial force, the transfer and development length of strands in bending, confined concrete, time-dependent cracked sections, composite topping on prestressed beams, debonded strands, continuous prestressed beams.
- Shear: one way only. Two-way shear, shear about both axes together (22.5.1.11), deep beams, strut-and-tie, shear friction, bent-up bars, axial tension with prestress, and the anchorage of stirrups are not covered. The component checks the section it is given; finding the critical section (9.4.3.2) is up to the user.
- Torsion: no sections with several webs side by side, no hollow sections with flanges, no check of bending with torsion at the same time, no reduction of the steel in the compressed zone (9.5.4.5), no warping.
- Slender columns: one column at a time. The program does not decide whether a frame is nonsway and does not calculate $k$, $Q$ or $\Sigma P_c$. The stiffness formulas were made for columns with 1 to 8 % of bars; prestressed columns give a warning.
- Development: no headed bars, bundled bars, welded wire, splices in compression, excess reinforcement (25.4.10), cutoff points, or strands.
- Composite steel beams: no negative moment, no elastic method for slender webs, no check of the stud spacing, no deflection under wet concrete. The steel alone under wet concrete is checked only when its moment is given.
- The constants of ACI 318-19 in psi are used in SI projects too; ACI 318M rounds them slightly differently.
- Losses are an estimate for usual members; their scatter in tests is large. The camber multipliers are averages.
- Connections: the forces are typed or taken from the analysis; the joints stay rigid, pinned or released in the model. Not covered: end plates with bolts in tension for moments, seismic connections (AISC 341 and 358), the uniform force method at the edges of a gusset, shear lag of the brace, welds of stiffeners, HSS and truss connections, and fire. A concrete footing under a base plate is checked with Spread Footing.
- Base plates: no moments about both axes, no shear lugs, no stiffened plates, rods in the two outer rows only, no bearing of the rods on the plate; with ASD the concrete around the rods is not checked. Anchors: cast-in with heads only; of the seismic rules only the factor 0.75 and, as an input, the overstrength. A weld longer than 100 times its size in *Weld Group* is reduced only when *End Loaded* is on; otherwise a message asks for it.
- Footings: one column, constant thickness, no top bars, no soil layers, and no check of the moment and the horizontal force in the joint with the column. Strips and mats: forces and pressures come from the analysis; their bars are designed with the section components. Winkler springs do not act on each other, so settlement beside the loaded area is not predicted. Pile caps are not covered.
- Punching: no drop panels or capitals, no prestress, no shift of the unbalanced moment to bending (8.4.2.2.4), no integrity steel.
- Retaining walls: no groundwater, earthquake pressure, counterforts, sloping back, global stability or settlement.
- Clauses whose text could not be opened are named in Sections 11.7 and 11.8.

The utilization of Section 9 is a simplified stress ratio, not a code check.

### 16.9 Staged construction, creep and shrinkage

Stages:

- Linear elastic or linear viscoelastic. Cables, tension-only and compression-only members act as ordinary bars; nonlinear links use their elastic stiffness. Plastic hinges and fiber sections are ignored.
- Tendon loads can be used as constant external loads when P-Delta is off; with P-Delta they are refused. Loss of prestress by creep, shrinkage and relaxation is not followed.
- No change of the section of a member, no camber or launching. Moving a support means removing one and adding another.
- A temperature load that is on also acts on elements placed later, in full. If they are placed at the new temperature already, give the load the IDs of the older elements only.
- An element can be placed once and removed once, and so can a support; a support that is removed first and set later is refused. Model a prop that comes back as bars with different IDs. A support is added or removed as a whole, not by direction: put a temporary tie on another node.
- P-Delta covers line elements only, not shells or solids.
- Inside a member, the deflected line between the nodes uses the elastic deflection of the member load. Nodal values are exact; use several elements per member to see creep deflections inside it.
- Mass, modal and buckling analysis of a single stage are not available.

Creep and shrinkage:

- Line elements only. Shells and solids of a creeping material stay elastic (a message says so). Every member needs one material; model composite sections as separate members side by side.
- Uncracked concrete, no tension stiffening, no reinforcement inside the section. Creep is proportional to stress; a warning appears above $0.40f_c$ (ACI) or $0.45f_{ck}$ (EN), measured with the strength of the material.
- Shear and torsion creep with the same function as bending and axial force (constant Poisson's ratio).
- Uniform shrinkage over the section: no curvature from one-sided drying or from reinforcement.
- ACI 209R-92: standard time functions ($\psi$ = 0.6, $d$ = 10, $f$ = 35 or 55), with the size in the correction factors. The minimum shrinkage values of the guide are not applied. The age function of the guide holds from 7 days (moist) or 1 to 3 days (steam) on; younger ages are extrapolated.
- EN 1992-1-1: no temperature correction of the age (B.10), no silica fume classes, no nonlinear creep (3.7). Cement class S follows the formulas, but was not compared with a published number.
- The results are averages. Measured creep and shrinkage scatter by 20 to 30 % or more around both models.

### 16.10 Import of models

- An imported model is a proposal. The axis of a member is the centroid line of its extruded profile, or of the outline found by cutting its surface at the middle of its length. Work points, eccentricities, copes and tapers of the original are not kept.
- Fillets and corner radii that an IFC profile gives are kept as arcs of eight chords per quarter circle; area, second moments and torsion constant come from that outline (Custom Section). Compared with the tables of steel producers for IPE 300 (STAD: area and second moments) and HE 200 B (Stahlwerk Thüringen: second moments and torsion constant), and with the equations of EN 10219-2, Annex B, for a hollow section 200 × 100 × 8 with radii of 16 and 8 mm: area and second moments within 0.2 %, torsion constant within 3 %. The torsion constant of IPE 300 (20.12 cm⁴), the area of HE 200 B (78.08 cm²) and the equations of EN 10219-2 are quoted from memory; the standards EN 10365 and EN 10219-2 were not opened. Without radii in the file, sharp corners are used and the window says so.
- Ends that lie on another member within the distance split it, unless the user says no. Of members that overlap on one line, the common part is kept once.
- Ends within the chosen distance are put on one point: first the ends of near-vertical members, then those of longer members, keep their place. The moment from the distance that an end is moved is lost.
- Supports and loads are read from CSV tables and from IFC structural analysis models only. In IFC, springs count as rigid, and loads in local axes, on projected lengths, over a part of a member, over areas and from temperature are left out. The coefficients of load groups are multiplied along the way from the load to its load case, and the self-weight coefficients of a case become a Self Weight component. End releases, also in translation, are taken in the axes of the member.
- Plates and walls become shells in their middle plane. Openings that an IFC file lists without cutting them are not cut. Shells and members are connected only where a mesh point meets a node, and shells of different elements only where their mesh points coincide.
- Volume of a surface: the divergence theorem gives each connected closed part a signed volume. A part whose points lie inside another one (winding number from solid angles; Van Oosterom and Strackee 1983) and that has the opposite sign is a hollow space. Overlap of two parts is found from edges that pass through faces, with a point in both parts where an edge only meets the border of a face. Overlaps thinner than about 10⁻⁵ of the size of the model are not seen, and very large surfaces are not checked; the window says the latter.
- DXF holds no sections, IFC often no strengths: what stands in for them is listed in the import window, and is an assumption of the importer, not of the file.
- Checked against the geometry kernel of IfcOpenShell (corner points and volumes of 336 members with 14 profile types in eight files of both schemas, in mm, m, ft and in) and ezdxf (73 entities with nested, mirrored, scaled and arrayed blocks). Corner points agree within 0.1 mm, except for two profile types. Z profiles: Nodal measures the flange from the far face of the web, IfcOpenShell from its middle; the text of the IFC definition could not be opened to settle it. Derived profiles: version 0.9 of IfcOpenShell applies their transformation twice, Nodal once, as the schema describes it. The public sample files of buildingSMART were read as well. Files exported by commercial programs were not available for testing.

## References

The full source of each benchmark is given in the verification report. The curved steel law of Section 8.3 is that of M. Menegotto and P. E. Pinto (1973), and the rate-of-creep law of Section 10.2 that of F. Dischinger (1937). ACI 209.2R-08, MacNeal & Harder (1985) and Freyermuth (1969) were opened while Sections 3.6 and 10.2 were written. The other journal papers of these two sections were not; they are cited for the method, and no number here comes from them. The same holds for the papers of Sections 3.7, 5.6, 8.9 and 9.4.

- ACI Committee 209 (2008). *Guide for Modeling and Calculating Shrinkage and Creep in Hardened Concrete*, ACI 209.2R-08.
- ACI Committee 318 (2019). *Building Code Requirements for Structural Concrete*, ACI 318-19.
- AISC (2016, 2022). *Specification for Structural Steel Buildings*, ANSI/AISC 360-16 and 360-22.
- AISC. *Companion to the Steel Construction Manual, Volume 1: Design Examples*, v15.1, and *First Semester Design Examples*, v16.0.
- Alexander, R. (1977). Diagonally implicit Runge–Kutta methods for stiff O.D.E.'s. *SIAM Journal on Numerical Analysis* 14.
- Andrade, A., Camotim, D. & Providência e Costa, P. (2007). On the evaluation of elastic critical moments in doubly and singly symmetric I-section cantilevers. *Journal of Constructional Steel Research* 63.
- Andriono, T. & Park, R. (1986). Seismic design considerations of the properties of New Zealand manufactured steel reinforcing bars. *Bulletin of the New Zealand National Society for Earthquake Engineering* 19(3), 213–246.
- Argyris, J. H., Hilpert, O., Malejannakis, G. A. & Scharpf, D. W. (1979). On the geometrical stiffness of a beam in space: a consistent V.W. approach. *Computer Methods in Applied Mechanics and Engineering* 20, 105–131.
- ASCE (2017). *Minimum Design Loads and Associated Criteria for Buildings and Other Structures*, ASCE/SEI 7-16. American Society of Civil Engineers.
- ASCE–WRC (1971). *Plastic Design in Steel: A Guide and Commentary*, 2nd ed. ASCE Manual 41. American Society of Civil Engineers.
- Ashcraft, C., & Grimes, R. (1989). The influence of relaxed supernode partitions on the multifrontal method. *ACM Transactions on Mathematical Software*, 15(4).
- Barnes, M. R. (1999). Form finding and analysis of tension structures by dynamic relaxation. *International Journal of Space Structures* 14(2), 89–104.
- Barsoum, R. S. & Gallagher, R. H. (1970). Finite element analysis of torsional and torsional–flexural stability problems. *International Journal for Numerical Methods in Engineering* 2, 335–352.
- Bathe, K. J. & Dvorkin, E. N. (1985). A four-node plate bending element based on Mindlin/Reissner plate theory and a mixed interpolation. *International Journal for Numerical Methods in Engineering* 21, 367–383.
- Bathe, K. J. (1996). *Finite Element Procedures*. Prentice Hall.
- Batoz, J. L., Bathe, K. J. & Ho, L. W. (1980). A study of three-node triangular plate bending elements. *International Journal for Numerical Methods in Engineering* 15, 1771–1812.
- Battini, J.-M. & Pacoste, C. (2002). Co-rotational beam elements with warping effects in instability problems. *Computer Methods in Applied Mechanics and Engineering* 191, 1755–1789.
- Bažant, Z. P. (1972). Numerical determination of long-range stress history from strain history in concrete. *Materials and Structures* 5, 135–141.
- Belytschko, T., Stolarski, H., Liu, W. K., Carpenter, N. & Ong, J. S. J. (1985). Stress projection for membrane and shear locking in shell finite elements. *Computer Methods in Applied Mechanics and Engineering* 51, 221–258.
- Botsch, M. & Kobbelt, L. (2004). A remeshing approach to multiresolution modeling. *Symposium on Geometry Processing*, 185–192.
- Bowyer, A. (1981). Computing Dirichlet tessellations. *The Computer Journal* 24, 162–166.
- Bradford, M. A. & Hancock, G. J. (1984). Elastic interaction of local and lateral buckling in beams. *Thin-Walled Structures* 2, 1–25.
- Charney, F. A. (2008). Unintended consequences of modeling damping in structures. *Journal of Structural Engineering* 134(4).
- Cheung, Y. K. (1976). *Finite Strip Method in Structural Analysis*. Pergamon.
- Chopra, A. K. (2017). *Dynamics of Structures: Theory and Applications to Earthquake Engineering*, 5th ed. Pearson.
- Crisfield, M. A. (1981). A fast incremental/iterative solution procedure that handles "snap-through". *Computers & Structures* 13, 55–62.
- Crisfield, M. A. (1990). A consistent co-rotational formulation for non-linear, three-dimensional, beam-elements. *Computer Methods in Applied Mechanics and Engineering* 81, 131–150.
- Davis, T. A. (2005). Algorithm 849: a concise sparse Cholesky factorization package. *ACM Transactions on Mathematical Software* 31(4), 587–591.
- Der Kiureghian, A. (1981). A response spectrum method for random vibration analysis of MDF systems. *Earthquake Engineering and Structural Dynamics* 9(5), 419–435.
- Dodd, L. L. & Restrepo-Posada, J. I. (1995). Model for predicting cyclic behavior of reinforcing steel. *Journal of Structural Engineering* 121(3), 433–445.
- Dowswell, B. (2004). Lateral-torsional buckling of wide flange cantilever beams. *Engineering Journal* (AISC) 41.
- Duff, I. S., & Reid, J. K. (1983). The multifrontal solution of indefinite sparse symmetric linear equations. *ACM Transactions on Mathematical Software*, 9(3).
- Dvorkin, E. N. & Bathe, K. J. (1984). A continuum mechanics based four-node shell element for general nonlinear analysis. *Engineering Computations* 1, 77–88.
- EN 1992-1-1:2004. *Eurocode 2: Design of concrete structures, Part 1-1*.
- Filippou, F. C., Popov, E. P. & Bertero, V. V. (1983). Report UCB/EERC-83/19. University of California, Berkeley.
- Freitag, L. A. & Ollivier-Gooch, C. (1997). Tetrahedral mesh improvement using swapping and smoothing. *International Journal for Numerical Methods in Engineering* 40, 3979–4002.
- Freyermuth, C. L. (1969). Design of continuous highway bridges with precast, prestressed concrete girders. *Journal of the Prestressed Concrete Institute* 14(2).
- Friedman, Z. & Kosmatka, J. B. (1993). An improved two-node Timoshenko beam finite element. *Computers & Structures* 47, 473–481.
- Geist, A., & Ng, E. (1989). Task scheduling for parallel sparse Cholesky factorization. *International Journal of Parallel Programming*, 18(4).
- George, A. (1973). Nested dissection of a regular finite element mesh. *SIAM Journal on Numerical Analysis*, 10(2), 345–363.
- George, A., and Liu, J. W. H. (1981). *Computer Solution of Large Sparse Positive Definite Systems*. Prentice-Hall.
- Goodier, J. N. (1933). Concentration of stress around spherical and cylindrical inclusions and flaws. *Journal of Applied Mechanics* 55, 39–44.
- Grimes, R. G., Lewis, J. G., & Simon, H. D. (1994). A shifted block Lanczos algorithm for solving sparse symmetric generalized eigenproblems. *SIAM Journal on Matrix Analysis and Applications*, 15(1).
- Hilber, H. M., Hughes, T. J. R. & Taylor, R. L. (1977). Improved numerical dissipation for time integration algorithms in structural dynamics. *Earthquake Engineering and Structural Dynamics* 5.
- Hill, R. (1950). *The Mathematical Theory of Plasticity*. Oxford University Press.
- Hinton, E., Rock, T. & Zienkiewicz, O. C. (1976). A note on mass lumping and related processes in the finite element method. *Earthquake Engineering and Structural Dynamics* 4, 245–249.
- Hooke, R. & Jeeves, T. A. (1961). "Direct search" solution of numerical and statistical problems. *Journal of the ACM* 8, 212–229.
- Horne, M. R. (1979). *Plastic Theory of Structures*, 2nd ed. Pergamon.
- Hughes, T. J. R. & Brezzi, F. (1989). On drilling degrees of freedom. *Computer Methods in Applied Mechanics and Engineering* 72, 105–121.
- Hughes, T. J. R. (1980). Generalization of selective integration procedures to anisotropic and nonlinear media. *International Journal for Numerical Methods in Engineering* 15, 1413–1418.
- Irvine, H. M. (1981). *Cable Structures*. MIT Press.
- Jennings, A. & Majid, K. (1965). An elastic-plastic analysis by computer for framed structures loaded up to collapse. *The Structural Engineer* 43(12).
- Jirásek, M., La Malfa Ribolla, E. & Horák, M. (2021). Efficient finite difference formulation of a geometrically nonlinear beam element. *International Journal for Numerical Methods in Engineering*; arXiv:2104.09262.
- Johnen, A., Remacle, J.-F. & Geuzaine, C. (2013). Geometrical validity of curvilinear finite elements. *Journal of Computational Physics* 233, 359–372.
- Karsan, I. D. & Jirsa, J. O. (1969). Behavior of concrete under compressive loadings. *Journal of the Structural Division (ASCE)* 95.
- Kent, D. C. & Park, R. (1971). Flexural members with confined concrete. *Journal of the Structural Division (ASCE)* 97.
- Klingner, B. M. & Shewchuk, J. R. (2007). Aggressive tetrahedral mesh improvement. *16th International Meshing Roundtable*, 3–23.
- Knyazev, A. V. (2001). Toward the optimal preconditioned eigensolver: locally optimal block preconditioned conjugate gradient method. *SIAM Journal on Scientific Computing* 23, 517–541.
- Krysl, P. & Chen, J.-S. (2022). Benchmarking computational shell models. *Archives of Computational Methods in Engineering*.
- Labelle, F. & Shewchuk, J. R. (2007). Isosurface stuffing: fast tetrahedral meshes with good dihedral angles. *ACM Transactions on Graphics* 26(3).
- Lanczos, C. (1950). An iteration method for the solution of the eigenvalue problem of linear differential and integral operators. *Journal of Research of the National Bureau of Standards* 45.
- Lee, S.-L., Manuel, F. S. & Rossow, E. C. (1968). Large deflections and stability of elastic frames. *Journal of the Engineering Mechanics Division (ASCE)* 94(2), 521–548.
- Lin, T. Y. & Burns, N. H. (1981). *Design of Prestressed Concrete Structures*, 3rd ed.
- Lin, T. Y. (1963). Load-balancing method for design and analysis of prestressed concrete structures. *ACI Journal* 60.
- Liu, J. W. H. (1992). The multifrontal method for sparse matrix solution: theory and practice. *SIAM Review*, 34(1).
- Liu, J. W. H., Ng, E. G., and Peyton, B. W. (1993). On finding supernodes for sparse matrix computations. *SIAM Journal on Matrix Analysis and Applications*, 14(1), 242–252.
- MacNeal, R. H. & Harder, R. L. (1985). A proposed standard set of problems to test finite element accuracy. *Finite Elements in Analysis and Design* 1, 3–20.
- MacNeal, R. H. (1978). A simple quadrilateral shell element. *Computers & Structures* 8, 175–183.
- Mander, J. B., Priestley, M. J. N. & Park, R. (1988). Theoretical stress–strain model for confined concrete. *Journal of Structural Engineering* 114(8).
- McGuire, W., Gallagher, R. H. & Ziemian, R. D. (2000). *Matrix Structural Analysis*, 2nd ed. Wiley.
- NAFEMS (1989). *NAFEMS Non-Linear Benchmarks*, Publication NNB, Rev. 1.
- Neal, B. G. & Symonds, P. S. (1952). The rapid calculation of the plastic collapse load for a framed structure. *Proceedings of the Institution of Civil Engineers* 1(2), 58–71.
- Neal, B. G. (1977). *The Plastic Methods of Structural Analysis*, 3rd ed. Chapman & Hall.
- Neuenhofer, A. & Filippou, F. C. (1997). Evaluation of nonlinear frame finite-element models. *Journal of Structural Engineering* 123(7).
- Newmark, N. M. (1959). A method of computation for structural dynamics. *Journal of the Engineering Mechanics Division (ASCE)* 85(EM3), 67–94.
- Ng, E. G., and Peyton, B. W. (1993). Block sparse Cholesky algorithms on advanced uniprocessor computers. *SIAM Journal on Scientific Computing*, 14(5), 1034–1056.
- NIST (2015). TN 1863-1, Harris, J. L. & Speicher, M. S., *Assessment of First Generation Performance-Based Seismic Design Methods for New Steel Buildings, Volume 1*.
- Park, Y. J., Wen, Y. K. & Ang, A. H.-S. (1986). Random vibration of hysteretic systems under bi-directional ground motions. *Earthquake Engineering and Structural Dynamics* 14.
- Piegl, L. & Tiller, W. (1997). *The NURBS Book*, 2nd ed. Springer.
- Priestley, M. J. N., Calvi, G. M. & Kowalsky, M. J. (2007). *Displacement-Based Seismic Design of Structures*. IUSS Press.
- Priestley, M. J. N., Seible, F. & Calvi, G. M. (1996). *Seismic Design and Retrofit of Bridges*. Wiley.
- Przemieniecki, J. S. (1968). *Theory of Matrix Structural Analysis*. McGraw-Hill.
- Rønquist, E. M. & Patera, A. T. (1987). Spectral element multigrid. I. Formulation and numerical results. *Journal of Scientific Computing* 2, 389–406.
- Schek, H.-J. (1974). The force density method for form finding and computation of general networks. *Computer Methods in Applied Mechanics and Engineering* 3, 115–134.
- Scott, B. D., Park, R. & Priestley, M. J. N. (1982). Stress–strain behavior of concrete confined by overlapping hoops at low and high strain rates. *ACI Journal*.
- Sezen, H. & Setzler, E. J. (2008). Reinforcement slip in reinforced concrete columns. *ACI Structural Journal* 105(3), 280–289.
- Shewchuk, J. R. (1998). Tetrahedral mesh generation by Delaunay refinement. *14th Annual Symposium on Computational Geometry*, 86–95.
- Simo, J. C. & Rifai, M. S. (1990). A class of mixed assumed strain methods and the method of incompatible modes. *International Journal for Numerical Methods in Engineering* 29, 1595–1638.
- Simo, J. C. & Taylor, R. L. (1985). Consistent tangent operators for rate-independent elastoplasticity. *Computer Methods in Applied Mechanics and Engineering* 48, 101–118.
- Spacone, E., Filippou, F. C. & Taucer, F. F. (1996). Fibre beam-column model for non-linear analysis of R/C frames: Part I. Formulation. *Earthquake Engineering and Structural Dynamics* 25.
- StructurePoint. Interaction diagram and slenderness examples for ACI 318-19 (structurepoint.org).
- Taylor, R. L., Beresford, P. J. & Wilson, E. L. (1976). A non-conforming element for stress analysis. *International Journal for Numerical Methods in Engineering* 10, 1211–1219.
- Timoshenko, S. P. & Gere, J. M. (1961). *Theory of Elastic Stability*, 2nd ed. McGraw-Hill.
- Timoshenko, S. P. & Goodier, J. N. *Theory of Elasticity*. McGraw-Hill.
- American Institute of Steel Construction. *Companion to the AISC Steel Construction Manual, Volume 1: Design Examples*, v16.0, and *First Semester Design Examples*, v16.0.
- American Concrete Institute. ACI 421.1R, *Guide to Shear Reinforcement for Slabs*; ACI 355.3R, *Guide for Design of Anchorage to Concrete*.
- Brinch Hansen, J. (1970). A revised and extended formula for bearing capacity. Danish Geotechnical Institute, *Bulletin* 28.
- Brandt, G. D. (1982). Rapid determination of ultimate strength of eccentrically loaded bolt groups. *Engineering Journal* (AISC) 19(2).
- Dowswell, B. (2006). Effective length factors for gusset plate buckling. *Engineering Journal* (AISC) 43(2).
- Dowswell, B. (2018). Local strength of single-coped beams. *Engineering Journal* (AISC).
- Fisher, J. M. & Kloiber, L. A. (2006). *Base Plate and Anchor Rod Design*, AISC Design Guide 1, 2nd ed.
- Hetényi, M. (1946). *Beams on Elastic Foundation*. University of Michigan Press.
- Irles Más, R. & Irles Más, F. (1992). Explicit stresses under rectangular detached footings with biaxial bending (in Spanish). *Informes de la Construcción* 44(419), 78–89.
- Steinbrenner, W. (1934). Tafeln zur Setzungsberechnung. *Die Straße* 1.
- U.S. Army Corps of Engineers (1992). *Bearing Capacity of Soils*, EM 1110-1-1905.
- Devalapura, R. K. & Tadros, M. K. (1992). Stress-strain modeling of 270 ksi low-relaxation prestressing strands. *PCI Journal* 37(2), 100–106.
- Martin, L. D. (1977). A rational method for estimating camber and deflection of precast prestressed members. *PCI Journal* 22(1), 100–108.
- Trahair, N. S. (1993). *Flexural-Torsional Buckling of Structures*. CRC Press.
- Vlasov, V. Z. (1961). *Thin-Walled Elastic Beams*, 2nd ed. Israel Program for Scientific Translations.
- Watson, D. F. (1981). Computing the n-dimensional Delaunay tessellation with application to Voronoi polytopes. *The Computer Journal* 24, 167–172.
- Wilkins, M. L. (1964). Calculation of elastic-plastic flow. In *Methods in Computational Physics* 3, Academic Press, 211–263.
- Yang, Y. B. & Kuo, S. R. (1994). *Theory and Analysis of Nonlinear Framed Structures*. Prentice Hall.
- Zia, P., Preston, H. K., Scott, N. L. & Workman, E. B. (1979). Estimating prestress losses. *Concrete International* 1(6), 32–38.
- Timoshenko, S. P. & Woinowsky-Krieger, S. (1959). *Theory of Plates and Shells*, 2nd ed. McGraw-Hill.
- Van Oosterom, A. & Strackee, J. (1983). The solid angle of a plane triangle. *IEEE Transactions on Biomedical Engineering* 30(2), 125–126.
- Wen, Y. K. (1976). Method for random vibration of hysteretic systems. *Journal of the Engineering Mechanics Division (ASCE)* 102.
- Williams, F. W. (1964). An approach to the non-linear behaviour of the members of a rigid jointed plane framework with finite deflections. *Quarterly Journal of Mechanics and Applied Mathematics* 17(4), 451–469.
- Wilson, E. L., Taylor, R. L., Doherty, W. P. & Ghaboussi, J. (1973). Incompatible displacement models. In *Numerical and Computer Methods in Structural Mechanics*, Academic Press, 43–57.
- Zhao, J. & Sritharan, S. (2007). Modeling of strain penetration effects in fiber-based analysis of reinforced concrete structures. *ACI Structural Journal* 104(2), 133–141.
- Zienkiewicz, O. C. & Zhu, J. Z. (1987). A simple error estimator and adaptive procedure for practical engineering analysis. *International Journal for Numerical Methods in Engineering* 24, 337–357.
