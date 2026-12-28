# Solid elements, staged construction, creep and shrinkage

## Theory

### Solid elements (`src/fe/solid.ts`)

Solids have three translations per node and no rotations. Strains and stresses are ordered xx, yy, zz, xy, yz, zx in global axes; shear strains are engineering strains. The material is isotropic with E and ν (the shear modulus of the material is not used; a message says so when it differs from E/(2(1+ν)) by more than 2 %).

With the gradients $g_a$ of the shape functions and the Lamé constants $\lambda = \frac{E\nu}{(1+\nu)(1-2\nu)}$, $\mu = \frac{E}{2(1+\nu)}$, the 3 × 3 block of the stiffness between nodes a and b is

$$K_{ab} = \int \left[ \lambda\, g_a g_b^T + \mu\, g_b g_a^T + \mu\,(g_a \cdot g_b)\, I \right] dV .$$

**8-node hexahedron.** Trilinear shape functions plus the incompatible modes $1-\xi^2$, $1-\eta^2$, $1-\zeta^2$ for each displacement component (Wilson et al. 1973), treated as extra nodes with the gradients

$$\hat g_k = \frac{\det J_0}{\det J}\, J_0^{-1}\, \nabla_\xi M_k ,$$

where $J_0$ is the Jacobian at the center of the element (Taylor, Beresford and Wilson 1976). Their integral over the 2 × 2 × 2 Gauss points is zero for any shape, which is the condition for passing the patch test. The nine internal parameters are eliminated in the element. For a parallelepiped this equals the enhanced assumed strain element with nine parameters (Simo and Rifai 1990). Pure bending, with its anticlastic curvature, is exact with one element over the depth.

**6-node wedge.** Linear triangle times linear thickness, 3 × 2 integration points, with the mode $1-\zeta^2$ only: it bends correctly through its thickness and does not depend on the numbering of the triangle. In the plane of the triangle it has constant strain.

**Tetrahedra.** 4 nodes, constant strain; and 10 nodes, quadratic, with four integration points. The 4-node element gives a warning because it is much too stiff in bending.

**Stresses** are computed at the integration points, including the internal modes, and extrapolated to the nodes with the linear functions through these points. Nodal values are averaged over the elements of one material that meet at the node; there is no averaging across two materials. Principal and von Mises stresses are computed from the averaged components.

**Mass** is consistent (3 × 3 × 3 points for hexahedra, conical product rules for the others, exact for straight edges) or lumped by row sums; the 10-node tetrahedron uses the scaled diagonal of Hinton, Rock and Zienkiewicz (1976). **Body force** and **pressure** use the consistent nodal forces $\int N_a b\,dV$ and $\int N_a\,p\,n\,dA$. **Temperature** is a free strain $\alpha\Delta T$ in all three directions.

**Geometric stiffness**, for buckling and second-order analysis: $K^\sigma_{ab} = \int (\nabla N_a \cdot \sigma\, \nabla N_b)\, I\, dV$ with the stresses at the integration points and the compatible shape functions.

**Element shape.** The Jacobian is checked at the integration points. Elements given in the mirrored order are turned around, with a message. An element whose Jacobian changes sign is refused; one with a corner angle of 180° or more is accepted with a warning.

**Speed.** Elements of the same shape and material share one set of matrices.

### Staged construction (`src/fe/staged.ts`)

At the start of a stage elements and supports are placed or taken away and loads are put on or off in one instant; then time passes. Every step solves for the increment from the forces that are out of balance on the structure in place,

$$\bar K\,\Delta u = F - \sum_e B_e^T s_e ,$$

so what is taken away hands its forces to the rest without special treatment, and errors do not add up. The strain of an element comes from $u - u_0$, where $u_0$ is the displacement of its nodes when it was placed: new elements are free of stress. A support that is added holds its node where it is at that moment.

New nodes start with zero displacement (drawn position). With the option Tangent they start where the new elements carry the movement of the old nodes without strain, found by a static solution of the new elements alone. The option changes the displacements that are reported. In linear analysis it does not change any force.

Within one stage the new elements take part in carrying the forces released by what is removed. Use a stage of zero days in between to separate the two.

**P-Delta** adds the geometric stiffness of the line elements for their current axial forces, iterated in every step.

### Creep and shrinkage (`src/fe/creep.ts`)

Linear aging viscoelasticity: $\varepsilon(t) = \int J(t,t')\,d\sigma(t') + \varepsilon_{sh}(t)$. For a member of one material the stiffness is proportional to E, so with $k$ the stiffness for the modulus at 28 days and $s$ the end forces without the fixed-end part of the member loads

$$k\,d(t) = \int E_{28}\,J(t,t')\,ds(t') + k\,d_{free}(t)$$

holds for every component of $s$ (correspondence principle). The integral over the whole history is taken with the trapezoidal rule (Bažant 1972). With $\bar J_{n,i} = \tfrac12 E_{28}[J(t_n,t_i)+J(t_n,t_{i-1})]$,

$$\Delta s_n = \frac{1}{\bar J_{n,n}}\left[k\,\Delta d_n - \sum_{i<n}(\bar J_{n,i}-\bar J_{n-1,i})\,\Delta s_i - k\,\Delta d_{free,n}\right].$$

A change of load is a step of zero length and enters exactly. Time steps grow in geometric progression from 0.01 day, by default with 12 steps per factor of ten. Shrinkage and temperature are free strains. The error falls with the square of the time step when J is smooth (rate of creep). With ACI 209R-92 and EN 1992-1-1, whose creep rate has no limit at the moment of loading, it falls more slowly, with an order of about 1.3: with the default 12 steps it was 0.2 % for relaxation and up to 0.8 % for the force in a small member beside a stiffer one, compared with independent solutions; with 96 steps 0.05 %.

**ACI 209R-92**, as printed in ACI 209.2R-08, Appendix A.1: $J = (1+\varphi)/E_c(t')$, $\varphi = 2.35\,\gamma_c\,\frac{(t-t')^{0.6}}{10+(t-t')^{0.6}}$, $E_c(t) = E_{28}\sqrt{t/(a+bt)}$, $\varepsilon_{sh} = 780\cdot10^{-6}\,\gamma_{sh}\,\frac{t-t_c}{f+t-t_c}$ with f = 35 (moist) or 55 days (steam), and the correction factors for age, humidity, size, slump, fines, air and cement. The modulus of the material replaces the formula for $E_{28}$.

**EN 1992-1-1:2004**, 3.1.3, 3.1.4 and Annex B: $J = 1/E_{cm}(t') + \varphi(t,t')/(1.05\,E_{cm})$; creep by (B.1) to (B.9), drying shrinkage by (3.9), (3.10), (B.11), (B.12) and Table 3.3, autogenous shrinkage by (3.11) to (3.13), modulus by (3.5).

**Rate of creep** (Dischinger 1937): $J = [1+\varphi(t)-\varphi(t')]/E$, $\varphi(t) = \varphi_\infty(1-e^{-t/\tau})$. Not a code model; it has closed-form solutions.

The notional size $h_0 = 2A/u$ is taken from the outline of the section, including the inside of hollow sections, unless it is given; V/S = h₀/2.

### References

- ACI Committee 209 (2008). *Guide for Modeling and Calculating Shrinkage and Creep in Hardened Concrete*, ACI 209.2R-08.
- Bažant, Z. P. (1972). Numerical determination of long-range stress history from strain history in concrete. *Materials and Structures* 5, 135–141.
- EN 1992-1-1:2004. *Eurocode 2: Design of concrete structures, Part 1-1*.
- Freyermuth, C. L. (1969). Design of continuous highway bridges with precast, prestressed concrete girders. *Journal of the Prestressed Concrete Institute* 14(2).
- Hinton, E., Rock, T., Zienkiewicz, O. C. (1976). A note on mass lumping and related processes in the finite element method. *Earthquake Engineering and Structural Dynamics* 4, 245–249.
- MacNeal, R. H., Harder, R. L. (1985). A proposed standard set of problems to test finite element accuracy. *Finite Elements in Analysis and Design* 1, 3–20.
- Simo, J. C., Rifai, M. S. (1990). A class of mixed assumed strain methods and the method of incompatible modes. *International Journal for Numerical Methods in Engineering* 29, 1595–1638.
- Taylor, R. L., Beresford, P. J., Wilson, E. L. (1976). A non-conforming element for stress analysis. *International Journal for Numerical Methods in Engineering* 10, 1211–1219.

Opened while this was written: ACI 209.2R-08 (Appendices A.1 and C.1), MacNeal and Harder (1985), Freyermuth (1969), and the SOFiSTiK example DCE-EN18. EN 1992-1-1 itself could not be opened; its formulas were checked through every intermediate value of DCE-EN18 (cement class N, fcm = 43 MPa, h₀ = 500 mm), example A1 of *Composite Structures according to Eurocode 4: Worked Examples* (class N, fcm = 28 MPa: φ(90, 28) = 1.55), and the expected values in the tests of the open-source package structuralcodes of fib (class R, fcm = 43 MPa: φ = 2.567, ε = 6.560·10⁻⁴; class N, fcm = 28 MPa: φ = 3.748). The other papers were not opened; they are cited for the method, and no number here comes from them. Title, year and journal of the six journal papers were checked in OpenAlex.

## User guide

**Solids.** Solid Box makes a block of hexahedra, from a size or between eight corner points. Extrude Solid sweeps a mesh along a vector or a curve, Loft Solid fills the space between two meshes with the same faces, and Solid Elements takes corner points. Blocks that touch need matching divisions, so that their nodes coincide. Solid Face finds the nodes of a face from one point near it: connect its points to Support. Solid Face Load puts a pressure on a face found in the same way. Every analysis except pushover accepts solids. In the Result View, choose a stress under Contour; click an element to read its values. Solid Results gives the stresses as lists, Result Table 20 as a table.

A beam that ends on a solid is hinged there. To pass a moment, continue it into the solid along at least one element edge, with its nodes on nodes of the solid. It is then held like a beam on supports a node distance a apart: the end still turns by M a/(3EI) with one element inside.

**Stages.** Model the complete structure, including props and temporary supports, and give the parts IDs by stage. One Construction Stage component per stage says what is placed (IDs, `S1*` for all that begin with S1), taken away, loaded ("DL", "0.5 LL") and supported, how many days it lasts and how old the concrete is. Connect the stages in order to Staged Construction. A load case stays on until it is taken off, and self-weight acts on new elements at once. Supports act as soon as something stands on them, except those named in Supports On. In the results bar, the Stage slider steps through the stored moments and Animate plays them. The case names, such as `2 Joint, end (day 60)`, select a moment in the result components.

**Creep.** Pass the concrete through Concrete Creep ACI 209 or Concrete Creep EN 1992 before it goes to Beam. Creep Curve shows the creep coefficient, shrinkage and modulus that the law gives for a section.

## Changelog

- Solid elements: 8-node hexahedron with incompatible modes, 6-node wedge, 4-node and 10-node tetrahedron, in linear, second-order, buckling, modal, response spectrum and time history analysis (linear part in the nonlinear analysis).
- Components: Solid Elements, Solid Box, Extrude Solid, Loft Solid, Solid Face, Solid Face Load, Solid Results.
- Staged Construction with Construction Stage: elements, supports and loads come and go; displacements, forces and reactions at every stage; optional P-Delta.
- Creep and shrinkage of concrete members: Concrete Creep ACI 209, Concrete Creep EN 1992, Rate Of Creep, Creep Curve.
- The Result View draws solids with stress contours, steps through construction stages and animates them.
- Temperature Load and Self Weight also act on solids.
- Fixed: the reactions of shells in second-order analysis left out the part of the geometric stiffness, so that they did not balance the loads.
- Fixed: a model moved only by imposed displacements whose forces add up to zero reported a false equilibrium error of 100 %.
- Benchmarks B97 to B110.

## Decisions

- Incompatible modes in the form of Taylor, Beresford and Wilson instead of more enhanced modes: nine internal parameters, no parameter to choose, and no locking for ν up to 0.4999 in the thick cylinder.
- Solids have three DOFs per node in the element, so 10,000 hexahedra fit into the browser.
- The faces for loads and supports are found from one point and an angle, so that nobody has to number faces.
- Creep works on the end forces of a member with a scalar compliance function. No creep strain is integrated over a section, so every member needs one material; composite sections are modeled as separate members side by side.
- The full history is kept instead of a Kelvin or Maxwell chain: no fitting error, at a cost that grows with the square of the number of steps.
- Solid stresses and stages are result tables 20 and 21, to leave room for other tables.

## Limits

Solids
- Isotropic, linear elastic, small strains. No plasticity, cracking, contact or incompressible material (ν < 0.5; checked up to 0.4999).
- Trapezoidal elements in a slender beam lock: with six trapezoids along the beam of MacNeal and Harder the deflection is a small fraction of the exact one, as they report for other 8-node bricks. Rectangular elements do not have this problem. Keep elements near-rectangular where bending matters.
- Wedges are stiff when they bend in the plane of the triangle; 4-node tetrahedra are stiff in all bending.
- Hexahedra do not contain the quadratic field under self-weight exactly: the error falls with the square of the element size.
- No automatic tetrahedral mesher and no mesh from an imported solid. Neighboring blocks must have matching nodes; there is no tie between different meshes.
- Members and shells share only translations with solids. There is no rigid link or embedding constraint; continue the member into the solid instead.
- Stress at a re-entrant corner, a point load or a point support has no limit as the mesh is refined.
- Not in pushover (refused). Geometrically linear in the nonlinear analysis (a note says so). Principal and von Mises stresses of a response spectrum combination are not given by Solid Results; the view shows them with a remark.
- Geometric stiffness ignores the incompatible modes; it converges with refinement.
- Temperature is uniform in each element; there are no gradients and no heat flow.
- Material names, sections and code checks do not apply to solids. The simplified utilization covers line elements only.

Staged construction
- Linear elastic or linear viscoelastic. Cables, tension-only and compression-only members act as ordinary bars; nonlinear links use their elastic stiffness. Plastic hinges and fiber sections are ignored.
- No prestress tendons, no relaxation of steel, no change of the section of a member, no camber or launching. Moving a support means removing one and adding another.
- A temperature load that is on also acts on elements placed later, in full. If they are placed at the new temperature already, give the load the IDs of the older elements only.
- An element can be placed once and removed once, and so can a support; a support that is removed first and set later is refused. Model a prop that comes back as bars with different IDs. A support is added or removed as a whole, not by direction: put a temporary tie on another node.
- P-Delta covers line elements only, not shells or solids.
- Inside a member, the deflected line between the nodes uses the elastic deflection of the member load. Nodal values are exact; use several elements per member to see creep deflections inside it.
- Mass, modal and buckling analysis of a single stage are not available.

Creep and shrinkage
- Line elements only. Shells and solids of a creeping material stay elastic (a message says so).
- Uncracked concrete, no tension stiffening, no reinforcement inside the section. Creep proportional to stress; a warning appears above 0.40 fc (ACI) or 0.45 fck (EN), measured with the strength of the material.
- Shear and torsion creep with the same function as bending and axial force (constant Poisson's ratio).
- Uniform shrinkage over the section: no curvature from one-sided drying or from reinforcement.
- ACI 209R-92: standard time functions (ψ = 0.6, d = 10, f = 35 or 55), with the size in the correction factors. The minimum shrinkage values of the guide are not applied. The age function of the guide holds from 7 days (moist) or 1 to 3 days (steam) on; younger ages are extrapolated.
- EN 1992-1-1: no temperature correction of the age (B.10), no silica fume classes, no nonlinear creep (3.7). Cement class S follows the formulas, but was not compared with a published number.
- The results are averages. Measured creep and shrinkage scatter by 20 to 30 % or more around both models.

## Verification

| Benchmark | What it proves | Reference |
|---|---|---|
| B97 | Constant stress on strongly distorted meshes, all four elements, to round-off | MacNeal and Harder 1985; Lamé constants |
| B98 | Body force, linear stress, curved cross-sections; 10-node tetrahedra exact, hexahedra 0.04 % | Timoshenko and Goodier |
| B99 | Pure bending exact with one element over the depth, ν = 0.3 | Timoshenko and Goodier |
| B100 | Straight, curved, twisted (warped elements) slender beams | MacNeal and Harder 1985, Table 3; Golovin's curved bar |
| B101 | Thick cylinder at ν = 0.3 and 0.4999, no locking; hoop stress | Lamé |
| B102 | Mass: bending and axial frequencies, consistent and lumped | exact Timoshenko beam |
| B103 | Geometric stiffness: buckling about both axes | Euler with Engesser's shear correction |
| B104 | Temperature, free and restrained | Hooke's law |
| B105 | Spans joined after the dead load; prop removed; prop added | statics, three-moment equation |
| B106 | Column shortening story by story, tangent option, force transfer on removal | derived closed form |
| B107 | ACI 209R-92 and EN 1992-1-1 functions, through the solver | ACI 209.2R-08 Appendix C; SOFiSTiK DCE-EN18 |
| B108 | Creep moment of spans made continuous, M₀(1 − e^−φ), and second-order convergence in time | Dischinger; PCA method |
| B109 | Concrete with steel under creep and shrinkage; restrained shrinkage | derived closed form; PCA method |
| B110 | Relaxation with both code models; creep buckling | separate Volterra solution; derived closed form |

Unit tests (`tests/solids.test.ts`, `tests/staged.test.ts`, `tests/solids-view.test.ts`) add: six zero eigenvalues, independence of numbering and of the global axes, mass and load resultants, face selection, two materials, second-order column, embedded member against its closed form, one stage against the linear static result for a model with every kind of element, both theorems of linear viscoelasticity with the code models, the estimate with the aging coefficient (Trost, Bažant; within 10 %), members of different age, and error messages.

**OpenSees** (`scripts/crosscheck/opensees_solids.py`, openseespy 3.8): on a distorted block of 144 tetrahedra the 4-node element agrees to 12 digits (−5.0236908214e-5 m). The 10-node element agrees to 12 digits after division by 6: openseespy returns displacements six times larger, because this element has one sixth of its stiffness there. Proof without Nodal: a unit cube of six such elements stretched by ε gives the reaction EAε/6 in openseespy, and EAε with its 4-node element, which is the exact value. For a cantilever block in shear with hexahedra (deflection in 10⁻⁴ m):

| Mesh | Nodal | SSPbrick | bbarBrick | stdBrick |
|---|---|---|---|---|
| 16 × 4 × 4 | 1.05648 | 1.05652 | 1.05200 | 1.02646 |
| 32 × 8 × 8 | 1.05995 | 1.05995 | 1.05867 | 1.05210 |
| 48 × 12 × 12 | 1.06078 | 1.06078 | 1.06020 | 1.05722 |

Staged construction and creep were not compared with another program.

**Speed** (Node, WebAssembly kernel, one of two shared cores): 10,240 hexahedra (40 × 16 × 16, 34,680 equations): 0.5 s to build the model, 0.7 s setup, 4.3 s factorization, 5.6 s in all, 344 MB of WebAssembly memory. A cube of 22 × 22 × 21: 5.2 s, 392 MB. A bar of 100 × 10 × 10: 4.6 s.
