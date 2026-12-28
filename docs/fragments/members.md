# Package "members": design of all members of a model

Code: `src/design/` (`shapes.ts`, `aisc360.ts`, `physical.ts`, `steel-frame.ts`, `direct.ts`, `column.ts`, `concrete-frame.ts`, `calc-members.ts`), `src/data/aisc-more.ts`, `src/components/members.ts`, `src/verify/builders-members.ts`, benchmarks B73 to B86.

## Theory

### Physical members

Source: `src/design/physical.ts`. The pieces of a subdivided member (`ci` of `cn`) are one member. Elements that meet end to end in one line, with the same ID, type, section, material and orientation, are also one member when nothing else (element, support, release) is at the joint. Internal forces are read at 20 or more stations, on both sides of every node, and where a shear force passes through zero, so the largest moment is found exactly under linear loads.

A joint where only the next piece of the line is connected (another ID or shape, a hinge, or the next chord of a curve, up to a change of direction of 45°) braces nothing. Members that meet at such joints get the length of the whole line as their unbraced and effective length, with $C_b = 1$, and the program says so. A joint with other members or a support ends a member. If the line goes on straight past it, the joint counts as a brace, and the program says that too.

Otherwise the unbraced length is the length of the whole member unless brace points or lengths are given. The moment gradient factor of each unbraced segment is computed from its own moments (AISC 360, Equation F1-1):

$$C_b = \frac{12.5\,M_{max}}{2.5\,M_{max} + 3M_A + 4M_B + 3M_C},$$

and is 1 for a segment that ends at the free tip of a cantilever.

### Second-order member moments (correction)

In a second-order analysis the end forces of an element are in equilibrium on its deflected shape. The section moments inside it are therefore

$$M_y(x) = M_{y,lin}(x) + N\,[w(x) - w(0)], \qquad M_z(x) = M_{z,lin}(x) + N\,[v(x) - v(0)],$$

with $M_{lin}$ from the end forces and the distributed load, and $N$ positive in tension. Earlier versions left out the second term, so moments inside elements and at their far ends were wrong: the free tip of a cantilever with an axial load showed a moment $N\Delta$ instead of zero. Moments at the start of elements, reactions and displacements were right. Benchmark B77 covers this. Single elements with released ends keep a small moment at the hinge, because their geometric stiffness is condensed with the elastic shape: 4 % of the span moment with one element in a strongly compressed beam, 1 % with two, 0.15 % with four.

A pushover with P-Δ is first-order under gravity, and the geometric stiffness of the gravity forces $N_g$ acts during the push. There the added term is $N_g$ times the change of deflection since the start of the push. Before, a cantilever of one element showed 45 kN·m at its free tip instead of zero, with 97 kN·m at its base. End moments, plastic hinges and the capacity curve were right.

### Geometric stiffness of frame elements (replaces the sentence on the twist term and the last sentence of the approximation in Section 2.3 of the theory manual)

The geometric stiffness holds bending and sway only. The twist term $N(I_y+I_z)/(AL)$ of a uniformly compressed member is right in theory, but only together with the warping stiffness: a doubly symmetric member buckles in torsion at

$$N = \frac{A}{I_y+I_z}\left(GJ + \frac{\pi^2EC_w}{L^2}\right),$$

and an element without a warping degree of freedom has only the first part. For a W16x36 that gave 89 MPa at every length. The term is left out in second-order, buckling and pushover analysis; no benchmark depended on it. OpenSees 3.8 has no such term either: with elastic and force-based beam elements and the linear, P-Delta and corotational transformations, the twist stiffness of a column does not change with its axial force. Torsional, flexural-torsional and lateral-torsional buckling of members are therefore not found by any frame analysis in Nodal; the results say so, and the design checks cover them (E4, F2 to F10). This also holds for cruciform sections and angles, whose real torsional buckling the term did describe.

### Steel strengths

Source: `src/design/aisc360.ts`, in kips and inches, with $E$ = 29,000 ksi and $G$ = 11,200 ksi as in the Specification. LRFD and ASD.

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
| Combined forces | H1.1, H1.2; H2 at the toes and the heel for single angles; H3.2 for HSS with torsion | |

**What changed from 360-16 to 360-22 for these limit states.** Compared from the texts of both editions: the coefficient of Equation F6-4 (critical stress of slender flanges in minor-axis bending) is 0.70 instead of 0.69; Equation H3-6 is written with both bending terms and the larger of the two shear ratios; Chapter E uses $F_n$ for $F_{cr}$. The other changes listed in the preface of the 2022 Specification (E4 for bracing offset from the shear center, F13.1 for bolt holes, tension field action in end panels in G2) are outside the covered limit states. The list was compiled from machine-read text of the two documents, because AISC's own comparison document could not be opened; a reader with access to it should confirm that nothing is missing.

**Round shapes** use the resultants of the two moments and of the two shears. The torsional constant of round HSS is $C = 2J/D$, the tabulated value, which is up to 5 % less than the $\pi(D-t)^2t/2$ of the User Note. **Single angles**: $\beta_w = \frac{1}{I_w}\int z(w^2+z^2)\,dA - 2z_0$ is integrated exactly over the two legs; it agrees with Commentary Table C-F10.1 within 2 %.

### Direct analysis method

Source: `src/design/direct.ts`. AISC 360, Chapter C: every combination is solved by the second-order analysis with $0.8E$ and $0.8G$; where $\alpha P_r > 0.5P_{ns}$ the bending stiffness of the element is also multiplied by

$$\tau_b = 4\frac{\alpha P_r}{P_{ns}}\left(1 - \frac{\alpha P_r}{P_{ns}}\right),$$

and that combination is solved again until $\tau_b$ settles. $P_{ns}$ is $F_yA_g$, or $F_yA_e$ with slender elements. For ASD the analysis runs under 1.6 times the combinations and the results are divided by 1.6. Members are designed with $K = 1$.

Torsional buckling is not part of the analysis (see above); it is covered by the member strength (E4).

Notional loads (C2.2b): each gravity load gets a lateral companion of 0.002 times its vertical part at the same place, in companion load cases, and each gravity combination is replaced by one per direction with the same factors. Then $N_i = 0.002\,\alpha Y_i$ holds in every combination.

### Concrete columns

Source: `src/design/column.ts`, in pounds and inches, ACI 318-19. For a neutral axis at depth $c$ with its compression side in direction $\theta$, the strain is 0.003 at the most compressed point; the concrete carries $0.85f_c'$ over the depth $a = \beta_1c$ measured perpendicular to the neutral axis; the bars are elastic-plastic, and the concrete they displace inside the block is subtracted. The area and first moments of the block are exact (clipped polygon, circular segment). $\phi$ follows Table 21.2.2 from the strain of the extreme bar, and $\phi P_{n,max}$ Table 22.4.2.1.

The ratio is taken along the line from zero through $(P_u, M_{uy}, M_{uz})$. $\phi$ scales force and moments together, so for each $\theta$ one depth $c$ has the eccentricity of the demand, and one $\theta$ has the direction of its moment; both are found by bisection. No approximation from uniaxial curves (Bresler) is used. Because displaced concrete comes or goes at once when the edge of the block passes a bar, two neutral axes can fit the same demand; their strengths differ by up to 0.6 %.

Slenderness of nonsway columns: 6.2.5.1 and 6.6.4, with $(EI)_{eff} = (0.2E_cI_g + E_sI_{se})/(1+\beta_{dns})$, $C_m = 0.6 - 0.4M_1/M_2$ (1 with transverse loads or when $M_{2,min}$ governs), and the minimum moment about one axis at a time. Round columns are magnified by their resultant moment. Shear with axial force: Table 22.5.5.1, $\rho_w$ from the bars beyond two thirds of the depth, $d = 0.8D$ for round sections, and Section 22.5.1.11 for shear in two directions.

Beams use the existing flexure and shear check at both faces, the required steel by the closed form for a rectangular stress block (doubly reinforced beyond the tension-controlled limit), 9.6.1, 9.6.3.1, 9.7.6.2.2 and 22.5.1.2.

### References

ANSI/AISC 360-22 and 360-16, Specification for Structural Steel Buildings. AISC, Companion to the Steel Construction Manual, Volume 1: Design Examples, v15.1, and First Semester Design Examples v16.0. ACI 318-19, Building Code Requirements for Structural Concrete. StructurePoint, Interaction Diagram and Slenderness examples for ACI 318-19 (structurepoint.org). Timoshenko and Gere, Theory of Elastic Stability.

## User guide

**Steel frames.** Loads and combinations → *Notional Loads* → *Assemble Model* → *Direct Analysis* → *Steel Design*. Sections must come from *AISC Shape* or *Built-up I Section*. Without settings, every member is unbraced over its full length with K = 1; draw a member that no joint braces as one line, or read the messages about members drawn in pieces. Use *Steel Member Settings* for brace points (0.5 is midspan), lengths, Cb, Fu and Ae for rupture, or Section E5 for angles. Wire the Result output to a Result View with "Color by utilization", and Table and Calculations to Panels. With names in the Shapes input, every ID gets the lightest passing shape. The example "Steel frame with all members checked" shows all of it.

**One steel member.** *Steel Member Check* takes any shape and typed forces. The older *AISC 360 Check* (W-shapes, 360-16) is unchanged.

**Concrete frames.** *Beam Reinforcement* and *Column Reinforcement* describe the bars per ID; *Concrete Design* checks everything and lists the steel that the beams need. A *Linear Static* result is magnified as for a nonsway frame. For sway frames put *Stiffness Modifiers* (0.35 beams, 0.70 columns) on the model and use *Second-Order Analysis*. *Column Check* treats one column and draws its interaction curve.

**Which analysis?** Steel: Direct Analysis for design forces, Linear Static or Second-Order Analysis for deflections and drift. Use four or more elements per member in second-order analyses.

The calculation report prints the table of all members and the governing member of each ID step by step.

## Changelog

- AISC Shape: S, M, HP, C, MC, WT, MT, ST, L, 2L, round HSS and pipe besides W and rectangular HSS.
- New components: Built-up I Section, Stiffness Modifiers, Notional Loads, Direct Analysis, Steel Member Settings, Steel Design, Steel Member Check, Beam Reinforcement, Column Reinforcement, Concrete Design, Column Check.
- The Result View colors members by the ratio of a design, and the calculation report prints the design of all members.
- New example: Steel frame with all members checked.
- Fixed: bending moments inside elements in second-order results left out the axial force times the deflection.
- Fixed: the same term was missing in the diagrams of pushover results with P-Δ.
- Fixed: second-order, buckling and pushover analysis reported open sections as unstable in torsion far too early. Torsional buckling now belongs to the member checks only.
- Fixed: the drawn deflection of a loaded member with released ends left out a part (20 % too small for a pin-ended beam of one element).
- Fixed: Force Envelope dropped combinations of second-order results (it skipped as many of them as the model has load cases).
- Fixed: HSS names with mixed fractions (HSS3-1/2x3-1/2x1/4) and W6x8.5 were not found.

## Decisions

- One function per strength writes its own steps, so a report cannot show other numbers than those used.
- The length of a member is not cut at joints on its own: the program cannot know whether a joint braces it. It says so and offers Joints.
- Shapes or clauses that are not covered count as "not OK", never as a pass.
- Combined ratio for columns: along the line of constant eccentricity, not at constant axial force.
- The model of a direct analysis carries 0.8E, because its displacements belong to that stiffness; Steel Design hands on the model with full stiffness.
- Pipe20XS is left out: its tabulated area does not agree with its wall thickness by 3.3 % in the source.

For THIRD_PARTY_LICENSES.md, replacing the row on AISC shapes: "AISC shape dimensions and properties (W, S, M, HP, C, MC, WT, MT, ST, L, rectangular and round HSS, pipe), values of the AISC Shapes Database as distributed with the steelpy package 1.1.1 | AISC Shape, Steel Design and the steel checks | steelpy: Apache-2.0. Only numbers were taken; the tests compare them with formulas for the dimensions. The values are published by the American Institute of Steel Construction; check them against the current Steel Construction Manual."

## Limits

Steel
- Not covered: connections, block shear and holes (rupture only with a given Ae), concentrated forces on webs and flanges (J10), tension field action, stiffeners, composite members (Chapter I), torsion of open sections (reported when it is more than 5 % of the available shear stress), H1.3, fatigue, seismic provisions (AISC 341), serviceability.
- E4 for bracing offset from the shear center (new in 360-22) is not covered.
- No Rm factor and no destabilizing loads above the shear center for lateral-torsional buckling. The increase of Cb by axial tension (H1.2) is not used; this is on the safe side.
- Tapered members, unequal flanges, crane girders, HSS with slender webs in flexure and noncompact channels are not covered (the last two are reported as such).
- The analysis bends single angles about axes parallel to their legs, without the product of inertia, and ignores the shear center offset of channels, tees and angles: their deflections and any torsion from that offset are not computed. The checks do use the principal axes.
- Tees and double angles in minor-axis bending follow the Commentary, not the Specification.
- An angle bar in a truss is treated as concentrically loaded unless Section E5 is chosen; eccentric end moments are not added.
- E = 29,000 ksi is always used in the strengths. Material E in the model affects only the analysis.
- Shapes from the Tube, I Section, Channel or Angle components carry no design data and are listed as not checked. Metric names exist for W-shapes only.
- Torsional and lateral-torsional buckling are not found by second-order, buckling, direct and pushover analysis, only by the member checks. Cruciform and other sections without a check have no torsional check at all.
- Second-order and direct analysis treat tension-only and compression-only members as ordinary bars. When one of them carries the wrong sign, Steel Design marks these members as not covered and says that the forces of the bracing are not right. The tension in an X brace is then only about half of the real one.
- With a linear result K = 1 is used, which is not safe for columns of unbraced frames and cantilevers; there is a warning.
- Local buckling of unequal angles about the minor axis uses the long leg with the section modulus of the farther toe. This is on the safe side, by up to about 40 % of that strength.
- Built-up girders beyond the limits of Section F13.2 without stiffeners (h/tw above 260 or 0.40E/Fy, web area above 10 times the flange area) are reported as not covered.
- The numbers of the equations for lateral-torsional buckling of HSS (F7-10 to F7-13) are those of 360-16 and the first printing of 360-22; the errata of January 2025 renumber them F7-8 to F7-11.

Concrete
- Not covered: T-sections, beams with axial tension, torsion above the threshold (reported), two-way slabs, walls, joints, bar spacing, laps and development, crack control, deflection, Chapter 18, prestress, lightweight concrete, f′c dependent limits of high-strength bars.
- Slenderness from a linear analysis is for nonsway frames only; the program does not decide whether a frame is nonsway. Sway frames need a second-order analysis with reduced stiffness set by the user. The limit of 1.4 on second-order over first-order moments (6.2.5.3) is not checked.
- Beam shear is taken at the node, not at d from the support; this is on the safe side. Compression steel is not counted in the strength of given beams.
- fy above 80 ksi is limited only in Po; bars above 100 ksi are refused (Table 20.2.2.4(a)).

Both: the bars, shapes and checks are not a substitute for an engineer's check.

## Verification

| Benchmark | What it proves | Source of the reference |
|---|---|---|
| B73 | compression of W, 2L, WT, HSS, pipe, L and welded shapes, from a solved model | AISC design examples E.1D, E.2, E.3, E.5 to E.11, E.14 |
| B74 | flexure, with Cb from the analysis | examples F.1-2B, F.1-3B, F.2-2B, F.3B, F.5, F.7B, F.8B, F.9B, F.10 |
| B75 | combined forces, biaxial single angle, recognition of a member | examples H.1B, F.11C |
| B76 | shear and torsion | examples G.1B, G.2B, G.3 to G.7, H.5A, H.5B |
| B77 | moments inside elements in second-order analysis | exact beam-column; printed values of AISC 360-22 Commentary Figure C-C2.2 |
| B78 | direct analysis with τb, LRFD and ASD | exact cantilever beam-column |
| B79 | notional loads and combinations | statics |
| B80, B81 | tied and spiral columns, seven control points each | StructurePoint examples |
| B82 | biaxial bending with an inclined neutral axis | StructurePoint examples |
| B83 | moment magnification | StructurePoint example and the equations written out |
| B84 | beam steel, bending, shear, stirrups | closed forms of ACI 318-19 |
| B85 | selection of the lightest shape | examples E.1A, E.1B, F.2-1A |
| B86 | direct analysis and design of a whole frame | OpenSees 3.8 and an independent AISC check in Python, `scripts/crosscheck/opensees_direct_analysis.py` (stored numbers) |

The published examples were read as text extracted from the PDF files; values that were garbled there were not used. The design examples are printed for 360-16 (v15.1); the first-semester examples v16.0 give the same strengths for 360-22 where both have the example.

Independent review: a second implementation of Chapters D to H and of ACI 318-19 (22.2 to 22.5, 6.6.4) in Python, compared on 5,200 random steel checks over all shape families, 189 beams and beam-columns from the analysis to the governing ratio, and 420 random columns. The strengths agree to 1e-13 or better, except single angles (2e-4 from the integration of βw, and the safe-side choice listed under Limits). The cases that failed are in `tests/members-review.test.ts`.

Unit tests (`tests/members-*.test.ts`): every shape against formulas for its dimensions; all W-shapes against the earlier check; equations of E4, E5, F5, F9 written out; continuity at the limits; signs and symmetry; random members; columns against a section cut into a million cells and against a brute-force search over neutral axes; members independent of subdivision, direction and rotation; error messages; saved files; report.

OpenSees comparison (plane frame, direct analysis): roof sway 16.6697 mm against 16.6687 mm, base moments 13.991, 55.664, 85.446 kN·m against 13.989, 55.667, 85.447, largest ratios 0.61052 and 0.91925 against 0.61053 and 0.91925.
