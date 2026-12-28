# Bridge package: moving loads and prestressing tendons

## Theory

### Moving loads

**Influence lines as exact cubics.** A response is $r=\mathbf a^T\mathbf u$, so with $\mathbf K\mathbf y=\mathbf a$ the influence ordinate of a load of 1 in direction $\mathbf d$ is $\eta(s)=\mathbf y^T\mathbf F(s)$. For a load at $\xi$ inside a frame element, $\mathbf F=\mathbf B^T\mathbf f(\xi)$ and the fixed-end vector $\mathbf f$ holds the shape functions of the element (with the shear parameter $\Phi$ for shear deformation), so $\eta$ is a cubic in $\xi$. In the element that carries the response, the load adds its own fixed-end part. With released directions $c$ condensed, the end forces from the load alone are

$$\mathbf q_0=-\left(\mathbf I-\mathbf k_{\cdot c}\mathbf k_{cc}^{-1}\mathbf S_c\right)\mathbf f(\xi),$$

and a load before the section adds its resultant on the piece $[0,x]$. Deflections inside a loaded element use the deflection of the beam with both ends held. The influence line is stored as cubic pieces with breaks at supports, joints, releases, bends and at the section. No element is divided for it, and one factorization serves all responses.

**Extreme of a train of axles.** For axles $P_i$ at offsets $o_i$ the effect $R(x)=\sum P_i\,\eta(x+o_i)$ is a cubic between the positions where an axle stands on a break. Its extreme is at one of these positions (from the left or the right where $\eta$ jumps) or at a root of the quadratic $R'(x)=0$. All of them are evaluated, for both directions of travel. No step size enters.

**One variable spacing** $v\in[v_0,v_1]$ divides the axles into two groups, $R=G_1(x_1)+G_2(x_2)$. At the extreme either $v$ is at a limit, or both groups are at a local maximum of their own. The pairs of local maxima with an admissible spacing are searched with a sliding window. The combination of two trucks is the same problem, with $v\ge 50$ ft between the trucks.

**Axles that reduce the effect** are left out by replacing $\eta$ with $\max(0,\pm\eta)$, whose extra breaks are the zeros of $\eta$. **Lane load:** $w\int\max(0,\pm\eta)\,ds$, integrated exactly.

**AASHTO LRFD live load HL-93** (3.6.1.2, 3.6.1.3, 3.6.2): design truck 8, 32, 32 kip at 14 ft and 14 to 30 ft, or tandem 25, 25 kip at 4 ft, each times $(1+IM)$ with $IM=0.33$, plus lane load 0.64 kip/ft without $IM$. For negative moment between the points of contraflexure under a uniform load on all spans, and for reactions at interior supports: 90 % of two trucks (rear spacing 14 ft, at least 50 ft between the rear axle of the first and the front axle of the second) plus 90 % of the lane load. Whether a section lies between the points of contraflexure is read from the sign of $\int\eta\,ds$ over the whole path; hogging is recognized from the direction of the load in local axes, so turned sections are covered. Fatigue truck (3.6.1.4): rear spacing 30 ft, $IM=0.15$. Deflection (3.6.1.3.2): the larger of the truck alone, or 25 % of it with the lane load. SI projects use the rounded values of the SI edition: 35, 145, 145 kN; 4.3 m, 4.3 to 9.0 m; 110 kN at 1.2 m; 9.3 kN/m; 15 m; 9.0 m.

**Largest value along the member.** Between stations, the envelope is searched by golden section next to every local maximum within 10 % of the largest one. In a simple beam this finds the section of the absolute maximum moment.

### Tendons

The tendon $\mathbf T(s)$ with force $P$ and unit tangent $\mathbf t$ acts on the concrete with $+P\mathbf t$ at the first anchor, $-P\mathbf t$ at the last one and $d(P\mathbf t)/ds$ in between (radial pressure $P\kappa$ and friction $dP/ds$). On any stretch the resultant is $\Delta(P\mathbf t)$ and its moment about $O$ is $\Delta[(\mathbf T-O)\times P\mathbf t]$. Each element gets the linear line load in local $y$ and $z$ and the uniform axial load that have exactly this resultant and moment, and each node gets the jump of $P\mathbf t$ there. The sum of all loads is therefore zero for every profile, and the section forces of the tendon at every node are exact:

$$N=-P\cos\theta,\qquad V=\pm P\sin\theta,\qquad M=-P\cos\theta\,e.$$

**Small angles.** By default the geometry is exact. *Small Angles* sets $\cos\theta=1$, $\sin\theta=\tan\theta=e'$, $ds=dx$, which gives the textbook load $w=8Pa/L^2$. For $a/L=1/40$ the anchor slope is 0.1: the small-angle form overstates the axial force at the anchor by 0.5 % and the camber by 0.06 %.

**Profile.** Inner control points are low and high points in turn with a level tangent. Between a low and a high point with the height difference $h$ and distance $l$, two parabolas meet at the distance $\lambda$ from the high point with a common tangent; their heights are $h(l-\lambda)/l$ and $h\lambda/l$. $\lambda=\beta$ times the distance between the points on both sides of the low point.

**Friction** (AASHTO LRFD 5.9.3.2.2b): $P=P_j e^{-\varphi}$, $\varphi=\mu\alpha+Kl$, with $\alpha=\int\kappa\,dl$ in space plus all kinks, and $l$ the length along the tendon. Jacked from both ends, the larger force governs.

**Anchorage slip** $\Delta$: with reverse friction $P'=P_je^{\varphi-2\varphi_z}$ in the slip zone, whose end $z$ follows from

$$\int_0^{z}(P-P')\,dl=\Delta E_pA_{ps}.$$

If the zone reaches a dead end, $P'=ce^{\varphi}$ with $c$ from the same condition over the whole length. If the zones of two jacked ends meet, the meeting point does not move: both slip conditions and the continuity of the force give the point and the two force levels.

**Elastic shortening** (share $f$): $\Delta\sigma=fE_p\,\overline{\varepsilon_c}$, with the mean concrete strain beside the tendon under the reduced force, $\varepsilon_c=\frac{P}{E_c}\left(\frac1A+\frac{e^2}{I}\right)$. Self-weight is not included in $\varepsilon_c$, which makes the loss a little larger. **Long-term losses** are a given lump sum.

**Secondary moment.** $M_2=M-M_1$ with $M_1=-P\cos\theta\,e$ from the tendon alone and $M$ from the frame analysis. It comes from the support reactions and is linear between supports. For a tendon raised or lowered over an inner support without changing its shape in the spans, $M$ stays the same (linear transformation, Lin and Burns).

## User guide

**Moving loads.** *Vehicle* (HL-93, HL-93 truck, HL-93 tandem, HL-93 deflection, Fatigue, or your own axles) → *Moving Load Envelope* with the model. Response: moment, shear, axial, reaction or deflection. *Path* holds the IDs of the members the vehicle runs along, *Members* those where the response is read. The chart shows both envelopes, the table the governing vehicle, front axle position and direction. The *Model* output has the load cases "LL max" and "LL min": connect it to Linear Static to see the governing positions. *Vehicle Position* puts the axles at a slider position.

Factor = Lanes × Presence × Distribution, all 1 by default. The approximate AASHTO distribution factors already contain the multiple presence factor.

**Prestress.** Beam → *Tendon*, then connect both **Elements** and **Loads** to Assemble Model. Eccentricities are positive below the axis; without Positions they are evenly spaced. Example for two spans: start, low point, pier, low point, end. *Secondary Prestress* splits a result into primary and secondary parts. *Fiber Stresses* gives top and bottom stresses for a case or combination.

## Changelog

- New: Vehicle, Moving Load Envelope and Vehicle Position (AASHTO LRFD HL-93, fatigue truck, own vehicles). Governing positions are exact and come back as load cases.
- New: Tendon, Secondary Prestress and Fiber Stresses. Friction, anchorage slip, elastic shortening, lump-sum losses, elongation.
- New example: three-span bridge girder under HL-93. New benchmarks B87 to B96.
- The chart on a component can show an envelope with two lines.

## Decisions

- Influence lines are kept as cubics instead of sampling them, so the envelope has no step size to choose.
- Axles that reduce an effect are left out for HL-93 and, by default, for own vehicles (switch *Skip Axles*). The fatigue truck always keeps all axles.
- Tendon loads are ordinary point and line loads with a mark, so linear analyses, tables and reports work with them, and analyses with geometric stiffness can refuse them. Line loads have a new optional field `at` (two points): only elements inside that stretch take the load, so a second tendon may divide the members further.
- The Tendon component returns divided elements. If the original elements are connected instead, Assemble Model warns that the prestress is not complete.
- Exact tendon geometry is the default; small angles are an option for comparison with hand calculations.

## Limits

Moving loads:
- Linear structures and one line of members. No transverse distribution, no influence surfaces, no centrifugal or braking force, no wheel lines.
- Not enforced: that the two trucks stand in adjacent spans (AASHTO LRFD). The envelope takes the worst position with at least 50 ft between them, which is the same or on the safe side.
- The two-truck combination for reactions applies to supports whose nearest path point is more than 1 % of the path length from the path ends. For a pier modeled with columns, moments and axial forces in the columns do not get it.
- The multiple presence factor is never applied by itself, and must not be used with the fatigue truck. The optional pair of tandems for negative moment in the AASHTO commentary is not included.
- No permit trucks, no design lane of other codes, no pedestrian load, no tire contact area. Load combinations of the envelope with dead load must be made by the user.
- Concurrent forces are given for the governing position only (moment with shear, and the other way round).
- Wheels that govern exactly at a jump (shear at a support) are placed 0.02 % of the path length inside in the returned load case, so its value is slightly smaller than the envelope.
- Rotations are not available. Reactions in the plane of a rigid diaphragm are not available.
- About 2 s for 180 path elements with 361 stations in the container (shared machine). The time grows with elements × stations.

Tendons:
- **No prestress in analyses with geometric stiffness.** As external loads the tendon forces would act like a compression P in Second-Order, Buckling, Nonlinear and Pushover with P-Δ. A tendon inside the member follows its deflection, so its tension cancels the geometric stiffness of that compression. The tendon loads carry a mark, and these analyses stop with an error when the chosen load set contains them. Second-order effects of the other loads on a prestressed member must be run without the tendon and combined by the user. External tendons between deviators are not modeled.
- Loads only: no tendon stiffness, no bond, no stress increase under load, no strength or crack check, no time-dependent analysis (creep, shrinkage and relaxation are one given number), no construction stages.
- Elastic shortening uses the prestress alone and one average for the tendon.
- A tendon given as a curve needs straight members. With eccentricities, cranked or curved members work, but the tendon follows the chords of the elements.
- Friction at an eccentricity is a distributed moment. Line loads follow it exactly only from node to node, so secondary moments depend slightly on the mesh when friction or exact geometry is on. At the default size (a twentieth of the tendon length) the secondary moment was off by 0.16 % in a two-span test, by up to 0.09 % in a review of two- and three-span girders with usual profiles, and by 0.8 % for a very steep profile (sag 1.2 m in spans of 10 and 12 m); the error falls about with the square of the element size. Without friction and with small angles there is no such error.
- Members along a tendon must have their local z axes on the same side. A vertical member drawn downwards has its z axis opposite to one drawn upwards; the component stops with an error when the two meet.
- Anchors cannot sit at released member ends. Tendons do not pass their force through hinges.
- Fiber stresses: gross elastic section, bending about local y only.

Not checked in a primary source: the 25 % deflection rule, the placement of the two trucks in adjacent spans, the friction coefficient range 0.15 to 0.25, and the SI value 9.0 m are from knowledge of the specification. The text of the specification could not be opened. The truck, tandem, lane, 90 % and 50 ft values were confirmed in secondary sources (Caltrans BDM 4.7, Louisiana DOTD LADV-11 development report, University of Maryland course notes), and so were the SI values 15 m, 145 kN and 4.3 m of the two-truck rule (Bentley CONSPAN help). That axles which do not contribute are neglected is stated in Caltrans Bridge Design Practice, chapter 3 (Oct. 2022).

The components, icons and chart were tested without a browser: the 3D drawing of the envelope reuses the influence-line drawing and has not been looked at on screen.

## Verification

| | What it proves | Reference |
|---|---|---|
| B87 | Absolute maximum moment, section and shear under truck and tandem on simple spans | Closed forms: 18L − 280 + 392/L and 12.5L − 50 + 50/L (kip ft), 72 − 672/L (kip) |
| B88 | Truck or tandem + lane, with and without IM, 40, 100 and 200 ft | Caltrans Bridge Design Memo 4.7 (Oct. 2023), Table 4.7.2, to the last printed digit |
| B89 | Single axle = influence line extreme; variable spacing at and away from its limits; reversal | Three-moment equation, closed forms |
| B90 | Patterned lane load on two spans | Beam tables: −1/8, 49/512, 7/16, 5/8, 5/4, −1/16 |
| B91 | Three spans, complete HL-93 with two trucks | Brute-force search on hand-written influence ordinates |
| B92 | Load balancing, exact anchor components | w = 8Pa/L², Lin (1963) |
| B93 | Friction, slip zone (one end, full length, overlapping), elongation, arc length | Closed forms for a constant loss rate |
| B94 | Secondary moment, concordant tendon, linear transformation, straight tendon | P(a − b), 3Pa/2; Lin and Burns |
| B95 | Profile with inflection points, harped tendon | Force method with the integral done by hand |
| B96 | Elastic shortening, camber, equilibrium of all loads | P/(1 + nρ(1 + e²A/I)), PeL²/8EI, zero |

Formula checks agree to 1e-11 or better except positions of flat maxima (about 1e-8). B91 lies above its search by at most 5e-8, as it must.

**OpenSees** (`scripts/crosscheck/opensees_moving.py`, numbers in `tests/fixtures/opensees-moving.json`): 100 + 140 + 100 ft, 1 ft elements, 681 analyses, all axle positions on the 1 ft grid, spacings 14 to 30 ft.

| | OpenSees, 1 ft grid | Nodal |
|---|---|---|
| Largest moment at 170 ft | 2729.079 kip ft | 2729.079 kip ft |
| Pier moment | −2768.367 | −2768.415 |
| Pier reaction | 224.5907 kip | 224.5908 kip |
| Uplift at the abutment | −19.0585 kip | −19.0585 kip |

The envelope is never below the stepped result. At 69 sections the differences are below 1.5 kip ft, from the 1 ft grid.

**Independent review**: own frame solver and brute-force search in Python for 13 bridges (472 extremes: odd spans, unequal elements, grade of 14 %, frame with columns, elastic supports, trains longer than the bridge, variable spacing inside the vehicle, patterned lane load on five spans), largest difference 4.4e-6 of the peak, from the grid of the search. Nine tendons against a numerical integration of friction and slip and the force method: tendon force within 3e-6 (steep profile; 6e-7 otherwise), secondary moment converging with the element size. `tests/bridge-review.test.ts` holds the cases that failed before a correction.

**Unit tests**: `tests/bridge.test.ts`, `bridge-tendon.test.ts`, `bridge-components.test.ts`. Influence cubics against `influence.ts` for all responses of a space frame (hinge, offset, turned section, springs, rotated support, shear deformation); returned load cases against static analyses; random broken cubics against brute force; overhang, Gerber beam, truss deck, span shorter than the truck; rotated models; tendons in 3D, on arches and backward members; Caltrans Bridge Design Practice 5.2 example values for friction (0.907) and slip length (94.37 ft; within 3 %, since the example takes friction as a straight line).
