# Known issues

Errors found in released versions of Nodal that affect results, and limits that can surprise a user. The web app is always the newest version, and an installed copy updates itself when it is online, so a project that you open again is solved with the corrections. The version is shown under Help → About. A saved report or picture shows the results of the version that made it. If you used a result listed here, open the project again and compare.

To report an error, open an issue at [github.com/hse95/nodal](https://github.com/hse95/nodal/issues) with the project file.

## Errors in released versions

### Fixed in 0.26.0

| Versions | What was wrong | Affected results | Not affected | How it was found |
|---|---|---|---|---|
| all to 0.25.0 | **Cap Holes and extruded solids filled concave outlines, such as an L or an I, wrongly**: triangles of the cap lay outside of the outline | Volume, drawing and solid meshes of bodies with such a cap | Convex outlines, beams, shells, and solids from Solid Box | While Member Solid was built |

### Fixed in 0.25.1

Found by two independent reviews that used default settings and invalid inputs, the second one on the corrections of the first. The 113 benchmarks before it did not catch any of them: they used fine meshes, symmetric sections and load levels that happened to work.

| Versions | What was wrong | Affected results | Not affected | How it was found |
|---|---|---|---|---|
| all to 0.25.0 | **The buckling load was too high with one element per member**, which is the default of the Beam component: 21.6 % for a pinned column, more for fixed ends. This is on the unsafe side | Buckling Analysis of models with fewer than about four elements per compressed member. Second-Order Analysis and Direct Analysis of such models: moments and deflections of slender members too small. A tie drawn as one element that holds a column made the buckling load up to 10 % too high. With **tension** the moments inside one element were those of first-order theory, too large near midspan, and at a fixed end of the wrong size | Models with a *Size* of a quarter of the member length or less; the column strengths of the steel and concrete checks, which use their own formulas | Independent review |
| all to 0.25.0 | **Angles and unsymmetric custom sections** bent as if their legs were principal axes: the deflection of a 100 × 100 × 10 mm angle was 35 % too small, its sideways movement was missing, and its stresses were too low. Section Sizing chose angles that were too small | Every analysis with Angle Section, angles from AISC Shape, or a Custom Section without an axis of symmetry, used as beams: displacements, stresses, utilization, frequencies, buckling loads, and forces in statically indeterminate frames | Angles as truss members; forces in statically determinate beams; symmetric sections; the strengths in the steel checks, which used the principal axes | Independent review |
| 0.6.0 to 0.25.0 | **Nonlinear Analysis stopped early on ordinary columns**, for example at 40 % of the load, with a warning but not an error. The reactions then still belonged to the full load | Nonlinear Analysis of frames with the message *did not converge*. The results shown were those of a smaller load | Results without that message | Independent review |
| 0.6.0 to 0.25.0 | **Nonlinear Analysis of a beam between supports that cannot move**, drawn as one element, found no tension from its deflection: for one beam 0 in place of 68 kN on the supports | Horizontal reactions too small and moments too large, where such a beam was one or two elements and deflects by more than about a tenth of its depth | Beams of ten or more elements; beams that can move at one end | Second review |
| all to 0.25.0 | **Compare Designs and the optimizer accepted designs whose analysis ended with an error**, by the values of the partial result | Best designs next to or beyond buckling | Designs whose analysis was complete | Second review |
| all to 0.25.0 | **A line load with an End Load started anew on every element** of a member with a *Size*, and on every chord of a curve, in place of varying once from the start to the end of the member. A cantilever with a load from 0 to 10 kN/m in four elements: 43.3 kN·m at the support in place of 53.3 | Line Load with *End Load* on members with more than one element, in every analysis | Constant loads; members of one element | Second review |
| all to 0.25.0 | **A load or member with an error was left out** and the rest of the model was solved without it. Only the component itself showed the error | Any result after a component in the error state | Canvases without an error | Second review |
| all to 0.25.0 | **A number that is not valid (0/0) gave a result with zero displacement** and the state *ok* | Any analysis with a division by zero, or an infinite value, somewhere before it | Models with valid numbers | Independent review |

### Fixed in 0.25.0

| Versions | What was wrong | Affected results | Not affected | How it was found |
|---|---|---|---|---|
| 0.15.0 to 0.24.0 | **The calculation report left out load combinations** of second-order and direct analyses with more combinations than load cases: it skipped as many combinations as there are cases. One example: a largest moment of 138.6 kN·m in the summary, where the governing combination gives 277 kN·m | In the PDF: the largest values of the summary, reactions, member forces and diagrams of Second-Order Analysis and Direct Analysis | The results on the canvas; the member checks in the same PDF, which used every combination; reports of linear static results | Independent review for 0.25.0. Every example is now checked for it |
| 0.16.0 to 0.24.0 | **Column Check with bars given as points** that are not symmetric about the center: the ratio under axial tension or compression with little or no moment was too low | Column Check with *Points* for the bars and an unsymmetric layout | Symmetric layouts; Concrete Design | While the section tools were written |

### Fixed in 0.16.0

| Versions | What was wrong | Affected results | Not affected | How it was found |
|---|---|---|---|---|
| 0.1.0 to 0.15.0 | **Moments inside elements in second-order results** left out the axial force times the deflection. The free tip of a cantilever with an axial load showed a moment NΔ instead of zero | Second-Order Analysis: bending moments inside elements and at their far ends, and everything read from them (diagrams, utilization, envelopes, checks fed by them) | Displacements, reactions, moments at the start of each element; linear static results | While the member checks were written. Benchmark B77 now covers it |
| 0.6.0 to 0.15.0 | **Diagrams of pushover results with P-Δ** left out the same term. One example: 45 kN·m at the free tip of a cantilever of one element instead of zero, with 97 kN·m at its base | Moments inside elements in Pushover Analysis with *P-Delta* on | End moments, plastic hinges, the capacity curve; pushover without P-Δ | Independent review for 0.16.0 |
| 0.1.0 to 0.15.0 | **Open sections buckled too early.** The geometric stiffness had a twist term without the warping stiffness that belongs to it, so members of open sections became unstable in torsion at far too low a load (89 MPa for a W16x36 at every length) | Buckling factors and "not stable" messages of Second-Order Analysis and Buckling Analysis, and of Pushover Analysis with P-Δ (from 0.6.0), for frame members of open sections in compression | Linear static, modal and dynamic results | Independent review for 0.16.0. Torsional buckling is now left to the member checks |
| 0.1.0 to 0.15.0 | **Force Envelope dropped combinations** of second-order results: it skipped as many of them as the model has load cases | Force Envelope connected to a Second-Order Analysis of a model with combinations: the envelope could miss the governing one | Force Envelope of linear static results | While the member checks were written |
| 0.6.0 to 0.15.0 | **Support settlements leaked into the dynamic response.** Prescribed support displacements were added to every mode | Response Spectrum and Time History of models with a Support Displacement | Models without prescribed displacements | Independent review for 0.16.0 |
| 0.1.0 to 0.15.0 | **Reactions of shells in second-order results** left out the part of the geometric stiffness, so they did not balance the loads | Reactions of Second-Order Analysis in models with shells | Displacements; models without shells | Independent review for 0.16.0 |
| 0.1.0 to 0.15.0 | **Slack braces in second-order analysis.** Tension-only, compression-only and cable members acted as two-way bars, with a message. This was a stated limit, but it could make an X-braced frame look stiffer and share its shear between both diagonals | Second-Order Analysis of models with such members | Linear Static, which always took slack members out | Independent review for 0.16.0 |
| 0.1.0 to 0.15.0 | **Drawn deflection of members with released ends** left out a part: 20 % too small at midspan of a pin-ended beam of one element | The drawn deflected shape between nodes | Nodal displacements, forces | Independent review for 0.16.0 |
| 0.1.0 to 0.15.0 | **False equilibrium error of 100 %** for a model moved only by imposed displacements whose forces add up to zero | The equilibrium message | The results themselves | Independent review for 0.16.0 |
| Up to 0.15.0 | **Support settlements in load combinations** were multiplied by the sum of the load factors: 1.2D + 1.6L gave 2.8 times the settlement. A settlement now acts once, in full, in every load case and combination | Combinations of linear static results in models with a Support Displacement | Single load cases; second-order results | Comparison with OpenSees for 0.16.0 |
| 0.6.0 to 0.15.0 | **Ground motion with the consistent mass matrix** (the default) left out the mass between free and supported nodes. With one element, the force at the top of a cantilever was 26 % too small; the error falls quickly with more elements | Response Spectrum and Time History with few elements between the supports and the mass, when the self-mass of the members matters | Models with lumped mass; mass that sits at the floors | Comparison with OpenSees for 0.16.0 |
| Up to 0.15.0 | **Settlements in second-order results** left out the geometric stiffness of the columns on the moved support | Second-Order Analysis of models with a Support Displacement | Models without settlements | Comparison with OpenSees for 0.16.0 |
| Up to 0.15.0 | **Buckling factors above the first** could be inaccurate or missing, without a warning, when other members are in tension | Second and higher factors of Buckling Analysis | In the tests, the first factor was right | Comparison with OpenSees for 0.16.0 |
| Up to 0.15.0 | **Slack cables and one-way members** still pushed on their nodes when heated, and still pulled when their support moved | Models that combine such members with temperature loads or settlements | All others | Comparison with OpenSees for 0.16.0 |
| 0.5.0 to 0.15.0 | HSS names with mixed fractions (HSS3-1/2x3-1/2x1/4) and W6x8.5 were not found | AISC Shape gave an error | Every other shape | While the member checks were written |
| 0.5.0 to 0.15.0 | The documentation named version 15.0 of the AISC Shapes Database as the source of the W and HSS shapes. The package from which they were taken (steelpy 1.1.1) names version 16.0 | Documentation only | The values | While the license notes were checked |


### Fixed in 0.15.0

| Versions | What was wrong | Affected results | Not affected | How it was found |
|---|---|---|---|---|
| 0.1.0 to 0.14.0 | **Members that end on a support in rotated axes that can move** had wrong end forces | Member end forces and reactions at supports with a rotated *Plane* and a free direction | Displacements; models without rotated supports. The equilibrium check gave a warning | By the tests of the influence lines. Benchmark B46 now covers it |

### Earlier versions

| Versions | What was wrong | Affected results | Fixed in |
|---|---|---|---|
| 0.1.0 to 0.5.1 | Frame members stayed geometrically linear in the Nonlinear Analysis | Large displacements of frames | 0.6.0 (co-rotational frames) |
| Up to 0.12.0 | Loads on the bottom chord of a truss were drawn inside the verticals and could not be seen | The picture only; the loads were in the analysis | 0.13.0 |
| 0.10.0 | A timber or concrete structure requested from Gemini Nano (an AI option of versions 0.10 to 0.17) was built in steel, with a note | Models built by the assistant with Gemini Nano | 0.11.0 |
| 0.10.0 and 0.11.0 | "One end fixed, the other pinned" was read by Gemini Nano's basic mode as two pins | Models built by the assistant with Gemini Nano | 0.12.0 |

The AI assistant can still misread a request or a sketch. Check the model before you use its results.

## Open limits that can surprise

The complete list is in the [theory manual, Section 16](theory-manual.md#16-known-limitations). These are the ones most likely to matter without being noticed:

- **Torsional and lateral-torsional buckling** are found only by Buckling Analysis with *Warping and Twist* and by the Member Buckling components, as elastic critical loads. The other analyses do not find them. Strengths come from the member checks (Steel Design, Steel Member Check, AISC 360 Check), for the shapes they support.
- **The utilization** in the Result View is a stress ratio without buckling, unless the result comes from a design component.
- **Buckling Analysis** treats tension-only, compression-only and cable members as ordinary bars.
- **K = 1 with a linear result** is not safe for columns of unbraced frames and cantilevers. Steel Design warns; use Direct Analysis.
- **Nonlinear Static, Nonlinear Time History, Pushover Analysis and Staged Construction** do not divide members. With one element per member the effect of axial force between its ends is underestimated. Use four or more.
- **Channels, tees and angles**: twist from the offset of the shear center is not computed.
- **Prestress** cannot be combined with an analysis that uses the geometric stiffness; it stops with an error.
- **A beam or shell that ends on a solid is hinged there**, because solids have no rotations. A message says so. Connect To Solid and Connect Shell To Solid make the joint stiff.
- **Mesh Solid follows the facets of the surface it is given.** A cylinder with few segments stays a polygon. The largest stress at a hole can be several percent off at the default element size.
- **Elastic-Plastic Solids** is for metals and small strains. It has no cracking and no contact.
- **Stresses at inner corners, point loads and point supports of solids** grow without limit as the mesh is refined.
- **A softening fiber section** gives results that depend on the element length and the number of integration points. The app warns.
- **The nonlinear time history has no error control of the time step.** Run it again with half the step.
- **Against sixteen laboratory tests the nonlinear analyses give strengths between 21 % too low and 4 % too high, and beams reach their largest load at a deflection that is 26 to 40 % too small.** See Section 8.8 of the theory manual.
- **Time history values in Story Results** are taken at the stored times only. Set *Frames* to the number of steps to catch every peak.
- **ASCE 7 and AASHTO**: the texts of the standards could not be opened. The constants come from secondary sources, and a few could not be confirmed; the theory manual names them (Sections 16.5 and 16.7).
- **Creep and shrinkage** are averages. Measured values scatter by 20 to 30 % or more around both models. Shells and solids do not creep.
