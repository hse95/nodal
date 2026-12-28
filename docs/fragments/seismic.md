# Fragment: buildings (rigid diaphragms, mass source, story results, ASCE 7 seismic and wind loads)

## Theory

### Rigid diaphragms in every analysis
The constraint of a rigid floor (master m, slave s, offset d = (dx, dy)) is ux_s = ux_m − dy ψ, uy_s = uy_m + dx ψ, rz_s = ψ. It is eliminated exactly
from the equations (Kʹ = TᵀKT, fʹ = Tᵀf), so all matrices (elastic, geometric, mass, tangent) pass through the same T.

**Geometric stiffness of the floor.** A floor node moves on a circle about the master: d²(ux, uy)/dψ² = −(dx, dy). With r = internal − external force at
the floor nodes, the potential energy has the second derivative k_ψ = −Σ (r_x dx + r_y dy) with respect to ψ. It is added in second-order,
buckling and pushover (P-Δ) analyses and in the tangent of the nonlinear analysis. It is the counterpart of the axial force in flexible floor beams, which a
rigid floor takes out of the beams. Two opposite forces F at the distance d that press a floor together make it buckle at F d = kθ (benchmark B54).

**Large rotations.** In the geometrically nonlinear analysis the constraint is rewritten before every evaluation for the present angle ψ: D = R(ψ) d,
ux_s = ux_m + Dx − dx, uy_s = uy_m + Dy − dy, coefficients −Dy and Dx, and k_ψ with D in place of d. This is exact for any ψ (B53: 60°). A floor turns
by at most 0.5 rad per iteration.

**Ground motion.** The load vector is M r with r = 1 on every free translation in the direction of the motion. If a support on a floor makes it turn about a point,
r is not a motion of the reduced equations; then M r is formed on all degrees of freedom and reduced with Tᵀ. A support that holds a floor in its plane carries the inertia (and damping) of the
floor: its reaction is the resultant of internal, inertia and damping forces on all floor nodes. The base shear is the sum of all support forces, V = −rᵀ[M(ü + r üg) + C u̇].

**Masses.** Nodal masses are read from the lumped mass matrix of the same model without constraints. Mass source: m = Σ f_i · (downward load of case i)/g at
every node. Shift (accidental torsion in dynamic analysis): moving the floor mass by e = (ex, ey) adds ΔM(ux, ψ) = −Σm ey, ΔM(uy, ψ) = Σm ex and
ΔM(ψ, ψ) = Σm[(dx + ex)² + (dy + ey)² − dx² − dy²] at the master.

### Story results
Levels are the rigid floors, or the heights given, or every height with a horizontal member. Mass and vertical load between two levels go to them by the lever rule.
- Floor motion: plane rigid motion of the nodes of the level (exact for a rigid floor; otherwise mass-weighted mean and least-squares rotation).
- Drift at the center of mass: motion of level x at its center of mass minus the motion of the level below at the same point in plan (ASCE 7 Section 12.8.6 allows
  this projection). Edge drift: largest difference between nodes that stand straight above each other.
- Story shear: horizontal force in all members cut just below the level, from the member end forces. Overturning moment: moment of all loads (and inertia forces)
  above the cut about the bottom of the story, at the center of mass in plan.
- Stiffness K = V/Δ. Stability coefficient θ = Px Δ Ie/(Vx hsx Cd) = Px Δe/(Vx hsx) (ASCE 7-16 Eq. 12.8-16), limit 0.5/(β Cd) ≤ 0.25 (Eq. 12.8-17). In a second-order
  result θ₂ = θ₁/(1 − θ₁).
- Response spectrum: each quantity is formed in every mode with its sign and then combined by the SRSS or CQC rule of the analysis. Time history: largest value over the
  stored times.
- Ax = (δmax/1.2 δavg)², 1 ≤ Ax ≤ 3 (Eq. 12.8-14), δavg = mean of the two edges.

### ASCE 7 equivalent lateral force (Section 12.8)
V = Cs W; Cs = SDS/(R/Ie), not more than SD1/(T R/Ie) for T ≤ TL or SD1 TL/(T² R/Ie) beyond, not less than 0.044 SDS Ie ≥ 0.01 and, for S1 ≥ 0.6 g, 0.5 S1/(R/Ie)
(7-16 Eqs. 12.8-1 to 12.8-6). Ta = Ct hnˣ (Eq. 12.8-7, Table 12.8-2), T ≤ Cu Ta (Table 12.8-1). Cvx = wx hxᵏ/Σ wi hiᵏ, k = 1 for T ≤ 0.5 s, 2 for T ≥ 2.5 s, linear between
(Eqs. 12.8-11, 12.8-12). Accidental torsion Mta = Fx · 0.05 B · Ax (12.8.4.2). For 7-22 this is its two-period form ("Method 2"); calculation sheets cite sections, not
equation numbers, for 7-22, because some equations were renumbered and the text of the Standard was not available to check them.

Site coefficients (7-16): Tables 11.4-1 and 11.4-2 and Section 11.4.8 as in Supplement 3 (2021). Spectrum scaling: Section 12.9.1.4, 100 % of V.

### ASCE 7 wind, directional procedure (Chapter 27)
Kz = c (z/zg)^(2/α), z ≥ 15 ft; 7-16: c = 2.01, (α, zg) = B (7.0, 1200 ft), C (9.5, 900), D (11.5, 700); 7-22: c = 2.41, B (7.5, 3280), C (9.8, 2460), D (11.5, 1935).
qz = 0.00256 Kz Kzt Kd Ke V² (psf, mph; 0.613 in N/m², m/s) in 7-16; in 7-22 Kd is in p = q Kd G Cp − qi Kd (GCpi). Walls: Cp = 0.8 windward, −0.5/−0.3/−0.2 leeward for
L/B ≤ 1/2/≥ 4 (linear between), −0.7 side. Floor force = B ∫ (pw − pl) dz over the strip between story mid-heights, with the integral of Kz in closed form; at least
16 psf on the strip. Load cases (Figure 27.3-8): 1: 100 %; 2: 75 % with MT = 0.75 (PW + PL) B e, e = ±0.15 B; 3: 75 % in both directions; 4: 56.3 % in both directions with both torsions.

## User guide
1. Give floors: `Rigid Diaphragm` (levels) → Supports of Assemble Model. Give mass: `Mass Source` (cases and factors) → Loads. If a mass source case contains Self Weight,
   turn off Include Self.
2. Lateral loads need the masses, so they come after the model: Assemble Model → `ASCE 7 Seismic Load` / `ASCE 7 Wind Load` → `Add Loads` (with the same model) → analysis. Combinations
   that contain the new cases also go into Add Loads.
3. Both signs of accidental torsion: two eccentricities (0.05, −0.05) and two case names (Ex+, Ex−) as lists. One name for both is an error.
4. Response spectrum: run once with Scale = Ie/R, feed its Base Shear and the V of ASCE 7 Seismic Load into `Spectrum Scale Factor`, and use its output in a second Response Spectrum. For
   accidental torsion use Shift X / Shift Y of the Mass Source.
5. `Story Results` works on static, second-order, spectrum and time history results. Cd and Ie give design drifts; Risk Category takes the limit from Table 12.12-1. For a time history set Frames
   to the number of steps to catch every peak.
6. The calculation report prints the seismic and wind calculations ("Loads by code"), the story table and the drift check. Example: "Five-story building: seismic forces and story drift".

Why Add Loads: the alternatives were a second Assemble Model with all inputs wired twice, or a chain in which every load component passes the model on, which leaves combinations without a place.

## Changelog
- New components: Rigid Diaphragm, Mass Source, Add Loads, Story Results, ASCE 7 Seismic Load, ASCE 7 Wind Load, ASCE 7-16 Site Coefficients, Spectrum Scale Factor.
- Rigid diaphragms and the mass source work in all analyses, including pushover, time history and large displacements (any floor rotation).
- Accidental torsion as loads or as a shift of the floor masses.
- The calculation report prints loads by code, rigid floors, the mass source and story tables.
- New example: five-story building. Benchmarks B47 to B56.

## Decisions
- Lateral load components take a model and output loads; `Add Loads` puts them into the model.
- Forces on a rigid floor are applied at its master node as a force and a moment (statically equivalent, so exact).
- Wind pressure follows Kz continuously; the common hand method uses steps. Totals differ slightly from step tables.
- The minimum wind load is applied floor by floor (largest of the two), which is on the safe side of applying it as a separate load case.
- Story shear is taken from member forces, not from applied loads, so it is also right for spectrum, time history and buildings held by other supports.
- An "open" enclosure is refused: open buildings have no walls for this procedure.
- `tests/examples.test.ts` now expects at least 46 benchmarks instead of exactly 46.

## Limits
- Diaphragms are horizontal, rigid in plane and free out of plane. No semi-rigid diaphragms, no diaphragm forces (chords, collectors, Fpx).
- Large displacements: a floor held by supports in its plane must also be held against rotation, else the analysis stops with a message. The floor stays level; its rotation about Z and the finite tilts of its nodes are combined by
  spins, which is exact for a floor that turns while its nodes tilt little.
- Influence lines of in-plane reactions of supports on a rigid floor are not available (error).
- Several separate rigid floors at one level (towers on a common model) are one story in Story Results: V, K and θ are sums and the drift at the center of mass is an average (a note says so). Where an outline leaves nodes of the level outside the floor, the drift at
  the center of mass is the mean motion of all nodes of the level, not that of the rigid floor alone.
- Two supports that fix the same direction and are less than a millionth of the floor size out of line count as in line. Further out of line they lock the rotation of a rigid floor, as the exact constraint demands, with very large opposite reactions.
- Reactions of more supports in the plane of a floor than statics needs are shared by a least-squares rule; only their resultant is exact.
- Response spectrum and time history leave out prescribed support movements (settlements).
- The nonlinear analysis can stop converging well below the buckling load for slender columns, with or without rigid floors; it then gives a message.
- Story results: not for the large-displacement analysis; solid elements are not counted in story shears (a note says so); time history values are taken at stored times only; Ax and the edge ratio only for single static cases.
  Drift checks use one direction at a time. ASCE 7-22 also asks for β ≥ 1.25/Ω0 and sets θmax ≥ 0.1; neither is applied.
- ELF: not covered are the limits on its use (Table 12.6-1), redundancy ρ, Ev, overstrength, orthogonal 100/30 combination, irregularity checks, two-stage procedure, soil–structure interaction, the cap on SDS of 12.8.1.3, period formulas
  12.8-8 to 12.8-10, and the multi-period form (Method 1) of 7-22. Whether snow, partitions or storage live load belong to W is the user's choice in Mass Source.
- Accidental torsion shift moves the lumped masses at the floor nodes; mass of column parts between floors stays.
- Site coefficients: 7-16 only; of the exceptions in 11.4.8 only the 50 % increase of SM1 is available.
- Wind: rigid buildings (G is an input; no calculation for flexible ones), rectangular plan, flat roof, walls only (no roof uplift or parapets), no low-rise torsion exemption, no escarpment calculation for Kzt, one floor per level when rigid floors are used.
- Not confirmed in any source that could be opened: leeward Cp = −0.2 for L/B ≥ 4, GCpi = 0.18 for partially open buildings, linear interpolation of Cu between the rows of Table 12.8-1, Fa ≥ 1.2 for the default Site Class D, that 7-22 keeps 100 % scaling of the modal base shear and Table 12.12-1.
- The text of ASCE 7 itself could not be opened. Constants were checked against secondary sources: ASCE 7-16 Supplement 3 (sbcc.wa.gov), S. K. Ghosh Associates (Fa, Fv), ideCAD (Tables 12.8-1, 12.12-1), IISEE/BRI (Table 12.8-2, ft values), NIST TN 1863-1 (ELF results),
  prose-eng.com and Tekla help (7-22 Kz constants, Kd), Dlubal KB 002021 and a reproduction of ASCE 7-10 Figure 27.4-8 (wind load cases and pressures). An independent review also found: Tables 11.4-1, 11.4-2 and Section 11.4.8 in the Supplement 3 copy at sbcc.wa.gov; the k exponent, Cu and Table 12.12-1 (ideCAD help); the minimum Cs values and the
  two-period form in 7-22 (ICC, "Method 1 vs Method 2"); Ct and x with buckling-restrained frames (Bentley RAM help); Ax and its limits (Tekla help, ideCAD); θmax, also its 7-22 lower bound 0.1 (Dlubal KB 001877); (α, zg) of both editions and Ke (ICC slides, SkyCiv); 16 psf (ASCE Collaborate, quoting 7-10 Section 27.4.7);
  side walls −0.7 and leeward −0.34 at L/B = 1.8 (published wind example), which fits −0.3 at L/B = 2; e = 0.15 B, 75 % and 56.3 % (Bentley, Dlubal KB 002021).

## Verification
| Benchmark | What it proves | Source of the reference |
|---|---|---|
| B47 | Eccentric rigid floor: coupled periods, effective mass, CQC base shear, edge displacements, story drift; mass source | closed form (2-DOF eigenproblem) |
| B48 | Five-story shear building: all periods, SRSS shears, drifts, overturning | closed form of the uniform chain |
| B49 | Drift must be combined over the modes, not subtracted | two-mode hand solution |
| B50 | Accidental torsion: edge displacements, story torsion, Ax | statics |
| B51 | P-Δ amplification 1/(1 − θ) through the rigid floor; θ of Story Results | closed form (leaning columns) |
| B52 | ELF: period limit, Cs, Cvx, story shears of 4- and 8-story buildings | NIST TN 1863-1, Tables 2-4, B-4, B-5, B-7, B-11 |
| B53 | Rigid floor turning by 60° in the nonlinear analysis | closed form (multifilar suspension) |
| B54 | In-plane buckling of a rigid floor | closed form, F d = kθ |
| B55 | Wind: Kz, qz, wall pressures, base shear and moment | Simpson integral; ICC slides Example 5.12; Dlubal KB 002021 |
| B56 | L-shaped three-story frame: static, six periods, CQC | OpenSees 3.8, `scripts/crosscheck/opensees_seismic.py` |

Largest relative errors: B47 to B51, B53 and B54 below 1e-10 (tolerances 1e-7 to 1e-9); B56 against OpenSees 4e-12. B52 and B55 are limited by the rounding of the published values: all forces of B52 agree after rounding to 1 kip.
Unit tests: `tests/story.test.ts` (balance, rotation of the building in plan, a floor pinned at a corner, undamped step motion, eccentric mass, pushover of two frames against one, separate towers, trusses held only by the floor, reciprocity),
`tests/seismic-review.test.ts` (independent review: free floors, dropped loads, supports out of line by rounding, second-order shear in shell walls, reactions of supports that hold a floor in dynamic analyses), `tests/asce7.test.ts` (tables, branches, continuity, θ of NIST TN 1863-1 Table B-10), `tests/seismic.test.ts` (components, SI against US units, saved file, messages, report).
