# Changelog

## 0.26.1 (2027-01-02)

- **Deformed shapes are easier to read.** In buckling and vibration modes, and in every animation, only the deformed structure is drawn solid; a thin dashed line shows where it was. Before, twisted members were surrounded by the outline of the original section, and pushover and large-displacement animations moved a dashed line past the undeformed frame. Shells show the outline of the original surface in place of its whole mesh. *Undeformed overlay* turns the line off.
- Large-displacement results are animated from the start to the final shape. They no longer swing to the other side, which is not a solution.
- The templates *Beam with a brace*, *Cantilever that twists*, *Tee column* and *Cold-formed section* open with the 3D view, where the buckled shape is.
- The row of tabs fits in windows from about 1,600 px wide, and *Bridge Rating* stays on one line.
- README: the sentence about yielding solids is corrected, with a new screenshot and a new recording of the assistant.

## 0.26.0 (2027-01-02)

Buckling with twist, steel connections, foundations, import of models, files for the AI Assistant, and solids of any shape. The test cases, 265 of them, were chosen and worked out by a separate AI session that had not seen the program, from closed-form solutions, published examples and experiments, and a third session ran them. What they found was repaired before this release. The cases are in the test suite; values that still differ are listed there with the reason. 26 benchmarks are added.

**Buckling with twist and warping**

- New component *Member Buckling*: lateral-torsional, torsional, flexural-torsional and bending buckling of one beam or column. Spans, supports and braces that hold sideways movement, twist, rotation in plan and warping separately, loads at any height of the section, end moments, axial force, rigid or elastic braces. It gives the critical load factor, Mcr, the equivalent Cb and the kind of mode, draws the twisted member with its true section, and compares with the elastic Mcr of AISC 360-22 F2. Elastic buckling is not design strength.
- New component *Member Buckling From Result*: the same for a member of a solved model, with the moments about both axes and the axial force of a load case.
- *Buckling Analysis* has the option *Warping and Twist*: modes in which members twist are found for the whole structure, with members as single elements. Without the option the results are the same as before, and a note says that these modes were not searched.
- New component *Section Buckling*: local, distortional and global buckling of thin-walled sections by the finite strip method, with the signature curve and the buckled section.
- New component *Thin-Walled Section*: lipped channels, Z, unequal I, tees, angles, hats, hollow sections or a list of plates, with warping constant and shear center.
- New component *Plate Buckling Factor*: critical stress and the coefficient k from the buckling result of a plate of shells.
- Loads at any place and in any direction: *Load Height* works on level, inclined and standing members (there 1 is the side that the load pushes on), for forces on nodes as for line loads. A load on a joint acts on the member that takes it up; where several share it, the unfavorable place is taken, with a warning.
- The results say where linear elastic buckling is not the answer: bending about the weaker axis (no Mcr is given), deflections that change the geometry before buckling (shallow arches and trusses), curved shells in compression, yielding before buckling with both numbers, loads beside the shear center, and braces on the flange in tension.
- *Generic Section* has an input Cw, *Thin-Walled Section* has J and Cw for values from a table. *Warping and Twist* asks for Cw where a member of unknown warping stiffness twists in the first mode. *Plate Buckling Factor* refuses curved shells.
- Theory manual: the buckling load of shear-flexible columns follows Engesser with a small extra term that does not vanish with a finer mesh (2.3 % low at Pe/kGA = 0.5). The results are unchanged.
- Five templates, five verification problems (B130 to B134), theory manual Sections 6.5 to 6.7.

**Steel connections and foundations**

- New tab *Connections*: *Bolt Group*, *Weld Group*, *Shear Tab*, *Double Angle*, *Flange Plate Moment Connection*, *Concentrated Forces* (AISC 360, J10), *Brace Gusset*, *Base Plate* and *Anchor Group* (ACI 318-19, Chapter 17), by AISC 360-22 or 360-16, LRFD or ASD. *Design Forces* takes the forces at the ends of a member, of all members with one ID (as an import gives them), or of a support, in all combinations.
- New tab *Foundations*: *Spread Footing* (moments about both axes, exact pressure without tension, finds its size), *Punching Shear* (edges, corners, openings, studs), *Retaining Wall*, *Bearing Capacity* with settlement, *Soil Springs* and *Soil Pressure* for mats and strip footings, and *Design All Supports*: a footing or base plate for every support over all combinations.
- Each of them gives a drawing to scale with bolts, welds, bars, dimensions and pressures, a table of every limit state, and the written-out calculation. Drawings appear in Panels, in the Inspector and in the calculation report.
- Five templates: shear tab, base plate, footings under a frame, strip footing on soil springs, retaining wall. They work in SI and US units.
- Twelve verification problems (B150 to B161) against published examples; theory manual Sections 11.7 and 11.8, and user guide.
- Clauses whose text could not be opened, mainly AISC 360-22 and ACI 318-19 Chapters 17 and 22, are named in the theory manual.
- A limit state that is needed for the forces but was not checked gives *Not complete* and never OK, and the message says what to give.

**Import of models**

- **Import a model** (File menu, start screen, New and More on a phone, or drop the file on the page): IFC, DXF, STL, OBJ, 3DM and tables in CSV become ordinary components, grouped by section, that can be edited and undone in one step. The open model is not touched. Files are read in the browser; nothing is uploaded.
- A window shows the file in 3D first, with members, lengths, size, what was assumed and what was left out and why. Unit, joining distance, splitting, supports and groups can be changed there.
- IFC2x3 and IFC4: beams, columns, members, piles, slabs, walls, plates and footings with sections, materials and placements, or the structural analysis model with supports, releases and loads.
- DXF: blocks, arcs, bulges, splines, 3D faces, layers as groups, units from the header. STL, OBJ, 3DM: whether the surface is closed, number of bodies, volume and size.
- DXF files that Nodal writes now say their unit.
- Warnings and "Not imported" stand at the top of the import window, and a line beside **Add to canvas** counts them, also on a phone.
- The window asks where a file can be read in two ways: 1,200 in a table, a file with the wrong ending, a file that is on the canvas already.
- Ends that lie on another member are joined to it from the start. Overlaps on one line count once and are named.
- IFC: slabs and walls extruded downward are read. Fillets and corner radii count in area, second moments and torsion. Load group factors, self-weight of load cases and sliding releases arrive. Partial loads, combinations, eccentric connections, openings in members and classes that are not read are named.
- STL, OBJ, 3DM: hollow spaces are taken away from the volume; overlapping bodies are reported; capital letters in STL, negative numbers in OBJ lines and corners of 3DM polylines are right; solids of a 3DM file without a render mesh are named.
- DXF: files that were cut short are reported and never give a wrong member. Blocks on frozen layers stay out. External references, splines given only by points and incomplete objects are named.
- CSV: an empty coordinate is not zero; unused columns, rows and tables are listed; loads on a part of a member are not spread over all of it.
- Panels of an import no longer cover each other on the canvas.

**AI Assistant**

- Attach PDFs, DXF, IFC, STL, OBJ, 3DM, CSV and text files. PDFs go to Claude as they are, with the number of pages and the expected tokens shown first. Model files stay in the browser: Claude gets a short list of facts, which you can read before you send it, and can import the file with the choices you agree on.
- Without a key, model files open the import window. PDFs are never kept in the stored conversation.
- A PDF above the limit is refused before it is read; a DWG drawing gets the advice to save it as DXF; a second copy of a file is asked for first.

**Solid parts of any shape**

- **Mesh Solid** fills a closed surface with 10-node tetrahedra: a body from shapes, or a mesh from a file. Sharp edges and flat faces stay exact, elements get smaller on curves and in thin parts, and a table gives the quality of the mesh. Simple faults of the surface are repaired. **Check Solid Surface** shows the places of the others.
- New bodies: **Cone**, **Revolve Solid**, and **Member Solid**, which draws out any section along a line, for openings and copes in beams. Cylinder and Sphere have an input *Segments*.
- **Pick Solid Faces** by a point, a plane, a direction or a box; then **Support On Faces** (also for symmetry), **Pressure On Faces** and **Force On Faces** (total force and moment, also from a point away from the body).
- **Connect To Solid** and **Connect Shell To Solid**: beams and shells can pass moments into a solid.
- **Elastic-Plastic Solids**: yielding with von Mises and hardening, the load–displacement curve, the plastic zone and the limit load. A warning comes when beams that stay elastic in it are stressed beyond their strength.
- Warnings where a result could mislead: bodies that touch without common nodes, gaps closed by the tolerance of Assemble Model, a Poisson's ratio above 0.49, small holes with too few elements, temperature loads that reach no element or whose gradients do not act on solids.
- Results: **Solid Summary** (largest stresses with their places, estimated error, better element size, warning at sharp inner corners), **Stress Along Line**, stress contours on section cuts, smooth contours with sharp edges, and the largest value marked.
- Models above 60,000 equations with 10-node solids are solved by iteration, with less memory. **Solid Solver** sets the method. The residual is reported.
- Four templates: plate with a hole, bracket, thick pipe, beam with a web opening. Nine benchmarks (B140 to B148).
- Fixed: *Cap Holes* and extruded solids filled concave outlines such as an L or an I wrongly.

## 0.25.1 (released together with 0.26.0)

Corrections from two independent reviews. There are no new features. **Some earlier results could have been wrong. Please open these projects again and compare:**

- **Buckling, second-order and direct analyses with one element per member**, the default of Beam. The buckling load of a pinned column was 21.6 % too high, which is unsafe, and that of a column with fixed ends was higher still or missing. Members are now divided inside these analyses, in as many pieces as the error asks for. Your elements, IDs and results tables stay the same. The same applies to members in **tension**: one element gave the moment without the relief from the axial force, and a tie that holds a column made the buckling load up to 10 % too high.
- **Angles, and custom sections without an axis of symmetry, used as beams.** The product of inertia was left out. An L100x100x10 cantilever moved 35 % too little under its load and not at all sideways. It is now part of every analysis, of the stresses, of Section Sizing (which chose angles that were too small) and of the OpenSees export.
- **Nonlinear Analysis of frames that showed the message *did not converge*.** It gave up on easy columns because a check of the solution was finer than the rounding error of the computer. It now reaches the full load. If it ever cannot, it shows an error with the load factor, marks the results as partial everywhere, and the design checks refuse them.
- **Nonlinear Analysis of beams between fixed supports, one element each.** They got no tension from their deflection, so the pull on the supports was missing and the moment too large. The analysis now looks at its own result and divides such members.
- **Line loads with an End Load on members that have a *Size*, and on curves.** The load started anew on every element in place of growing along the member. A 4 m cantilever with a load from 0 to 10 kN/m in four elements had 43.3 kN·m at its support in place of 53.3, and with the larger end at the support the error was on the safe side.
- **Models in which a load or a member showed an error.** The rest of the model was still solved, without it. Every structural component after the one with the error now stops and names it, also inside clusters. Compare Designs and the optimizer no longer accept designs whose analysis ended with an error.
- **Models with a division by zero.** The value passed through the analysis and came out as zero displacement. Invalid numbers are now refused at every input of a structural or bridge component and in every result, with a message that names the place.

Details and affected versions are in [known issues](docs/known-issues.md). Eight benchmarks are added in a new group, *Defaults and invalid inputs*; the 113 earlier ones did not catch these errors.

Also: Buckling Analysis warns when a truss bar reaches its own Euler load first; Section Properties gives the product of inertia; Nonlinear Analysis warns about strains above 5 % and shows an error when a straight member above its buckling load stays straight, which is an unstable equilibrium; Staged Construction with P-Delta, which does not divide members, warns when that matters; design checks refuse results of analyses that ended early or whose tension-only members did not settle; releases on a curve apply at its two ends and not at every chord; models with divided members are factorized faster.

## 0.25.0 (2027-01-01)

**Easier to start**

- A start screen asks what you want to work out. A beam, cantilever, continuous beam, frame or truss needs a few numbers and then shows its moments, shear, deflection and reactions: three clicks for a beam. The tour is offered there and no longer starts by itself. The logo and File → Start screen open it again.
- While nothing is selected, the Inspector lists the largest values and the reactions, with buttons for the moment, shear, axial force and deflection.
- US units are complete: forms and templates have round values in feet, inches, kips and ksi, and the choice is kept for new projects. Before, a template put into a US project by hand kept its metric numbers, so a 300 mm section became 300 in.
- Worked problems: nine pages with a question, the solution by hand, and a model that gives the same numbers. Free for courses.
- Embedded models show their sliders under the view.
- The search knows engineering terms: *distributed load*, *moment diagram*, *rebar*, *roller*.
- Help → Report a problem opens a form on GitHub with the version filled in. New project can be undone.
- The calculation report also covers section calculations, with a drawing of the section. Tables with the steps of a calculation wrap in a panel, so that they can be read.

**Any concrete section**

- New component *Reinforced Section*: a T, L, box, circle, precast or custom outline with its bars written in plain rows, and bonded strands if wanted. It draws itself with its bars.
- *Section Strength* (ACI 318-19): φMn in all four directions with an axial force, by strain compatibility on the true shape, with minimum steel and every step written out. *Interaction Diagram* for any direction and demands about both axes. *Cracked Section*: stresses under service loads, Icr, Mcr, Ie and bar spacing, with prestress and axial force. *Section Moment–Curvature* with concrete tension and the initial strain of the strands.
- *Prestressed Beam*: losses by the method of Zia and others, stresses at transfer and in service, camber and deflection of a simple span. It passes the section on with the calculated effective stress.
- *Composite Steel Beam* (AISC 360-22, Chapter I): full and partial composite action, studs, deck ribs, lower-bound moment of inertia.
- *Section Shear* (ACI 318-19, 22.5): reinforced and prestressed sections, round sections, axial force, the size effect, Vci and Vcw, minimum stirrups and their spacing. Stirrups are written like bars: `#4 2 legs at 8 in`.
- *Section Torsion* (22.7): solid and hollow sections, torsion with shear, equilibrium or compatibility torsion, closed stirrups and longitudinal steel. Shapes for which the stirrup cannot be derived from the outline are refused, or need its size.
- *Slender Column* (6.6.4): magnified moments for any section in nonsway and sway frames, about both axes, with the limit of 1.4, against the exact interaction surface.
- *Bar Development* (25.4, 25.5): straight bars, hooks, compression and Class B lap splices.
- Unbonded tendons in *Reinforced Section*: bending strength with the stress of Table 20.3.2.4.1, the bonded bars of 9.6.2.3, service stresses. Components that cannot treat them say so and stop.
- *Composite Steel Beam* also gives the shear strength of the steel web and, when asked, checks the steel beam alone under the wet concrete.
- Two templates, *Concrete T-section* and *Concrete beam: bending, shear and deflection*.
- Guards: steel that overlaps is refused; close bars, thin cover, a flange wider than 8 times its thickness on a side, and lightweight concrete without its modulus give a warning. Strands in axial tension count with 0.9 fpu at most, and the stress under sustained loads is checked over the whole span.

**Corrections**

- Calculation report: for second-order and direct analyses with more combinations than load cases, the summary, reactions, member forces and diagrams left out some combinations. The results on the canvas and the member checks were right. See [known issues](docs/known-issues.md).
- The report names the reduced modulus of the direct analysis method as such.
- About Nodal shows the right version again.
- Column Check: for bars given as points that are not symmetric about the center, the ratio under axial tension or compression with little or no moment was too low. The neutral axis is now searched in all directions. Symmetric layouts, and so Concrete Design, are not affected.

## 0.24.0 (2027-01-01)

**Corrections to the load rating.** Ratings made with 0.23.0 should be repeated.

- 13 published worked examples with 176 values (state DOT manuals, FHWA, NSBA) were recalculated during development. Bending agreed; shear did not always, and some errors were on the unsafe side. Corrected: shear of prestressed girders under LRFR now follows the strain-based method of LRFD 5.7.3.4.2; wheels over a support count in full for LFR shear; the reduction for slender webs (Rb); the order of construction at the piers of composite steel girders; bridges with two or three girders; sections close to supports no longer depend on the mesh.
- The printed formula for the share of a lane is now the one that was used, also for two or three girders and skewed bridges.

**No rating without the real section**

- The estimate from the public record alone is gone. In a test on 169 bridges it was little better than saying "36 tons" for every bridge, and it overestimated weak ones. Enter the girder or the steel from plans or a measurement, and Nodal calculates; until then it shows the bridge, what is missing, and the official rating on record. The theory manual has the test.
- Four worked examples with every input replace the sample bridges.
- Everything that is still assumed is listed first and can be changed, now also the place of the strands, the cover of the bars, cross-frames, stirrups, and the plates near the piers. *Partly assumed* names what is missing.
- A bridge that is closed, has a load limit or has a part in poor condition is named as such above the result.
- Impossible values (a strength in MPa, more prestress than a strand can take) and results that are negative or not finite are refused. A value that is given always counts: an unknown girder name is no longer replaced in silence.
- Rating a bridge is about six times faster, with the same numbers to the last digit.

**Every step on the canvas**

- *Load Effects*, *Capacity* and *Rating Factor*: RF = (C − ΣγD·D) / (γL·(L + I)) from the loads and the strength of every section, each with its formulas, numbers and sources. *Load Rating* still does it in one component.
- A template, *Bridge rating*, puts the whole chain on the canvas; the bridge and its section have to be filled in.
- Plates given for a continuous steel girder no longer stop the calculation.

**The same bridge, the same rating, whoever asks**

- New component *Find Bridge*: give the names of the road or river and the state, coordinates, a map link or the number, and it reads the public record itself, by the same fixed rules as the Bridge Rating page. The record is stored in the file, so the file gives the same rating later and without a connection. Claude and the AI Assistant now use it for US bridges.
- Why: for one bridge, twelve fresh browsers gave the same numbers to the last digit, but six separate Claude conversations that typed the public record into *Bridge Record* by hand gave three different ratings, because they rounded and filled in the missing spans differently. With *Find Bridge*, six differently worded requests led to one record and one rating.
- The official rating travels in a closed envelope that only *Compare With Official* opens, so an assistant cannot see it before its own rating is done.
- *Bridge Record* no longer fills in spans and a width when they are missing; it asks for them.
- The search of the Bridge Rating page understands a number inside a sentence, such as "NBI 750080, Kansas".

## 0.23.0 (2026-12-31)

**Bridge Rating (beta)**

- A page of its own, from the ribbon or `?bridge` in the address. Find a US bridge by its river or road and the state, by coordinates, a map link or its number, and confirm it on a map; or enter any bridge anywhere by hand. It rates concrete slabs, T-beams, and prestressed and steel girders, simple or continuous, for HS20 (LFR) and HL-93 (LRFR).
- The calculation is fixed: the same bridge with the same inputs gives the same numbers and the same Rating ID every time. No AI takes part in it, and it never sees the official rating, which is shown only afterwards, to compare. What is not known follows from written rules, each shown with its reason and source; values from plans or measurements replace them.
- Every step is a component: *Bridge Record*, *Bridge Inputs*, *Bridge Model*, *Load Rating*, *Heavy Truck* and *Compare With Official*. A rated bridge saves as an ordinary Nodal file that gives the same rating wherever it is opened.
- *Heavy Truck*: a nonlinear analysis that makes the truck heavier until the bridge reaches its limit, with concrete that cracks and crushes, steel that yields, and prestress. The limit agrees with OpenSees within 0.1 % for four bridges.
- A report with typeset formulas, drawings and numbered references.
- The bridge stands in a sketch of its surroundings and bends and cracks under a truck of any weight, with sound.
- Checked against the examples of the Wisconsin DOT Bridge Manual (slab, prestressed girder, steel girder): most values within 1 to 3 %, shear within 6 %. From the public record alone a rating is only an estimate, and the page says so: for 104 bridges in nine states it was 0.42 to 2.91 times the official inventory rating. For the 40 of them that were rated only after the rules were final, the middle value was 1.00 and three in four lay within 25 %. Taking the design load alone does almost as well, so the gain comes with values from plans or measurements.

**Sections are drawn in their true shape**

- *Double Tee Section*, *Tee Section*, *Precast Section* (PCI double tees, AASHTO I-beams I to VI and bulb-tees, by name) and *Custom Section*: any outline, with holes. Before, such members could only be given by their properties, and the 3D view drew a plain rectangle. The computed area, centroid and moment of inertia agree with the published tables within 0.1 %, and the torsion constant with an independent finite element program within 0.5 %.
- *Generic Section* takes an *Outline*. Without one it says that the picture is only a stand-in.
- The shape is shown on the component, in the Inspector with its dimensions, and beside a beam in the 3D view. A beam with a wide section opens in the 3D view instead of from the front, and tendons are visible inside the concrete.
- Concrete in fiber sections can carry tension until it cracks, and fibers can start with a strain (prestress, construction stages).
- Fiber sections can have sloping sides, so tees and girders work in nonlinear analyses.
- A new example, *Prestressed double tee*.

**Clearer components**

- Names instead of letters on every component: *Start* and *End* instead of *A* and *B*, *Yield Fy* instead of *Fy*. Components with a chart, such as *Tendon*, show full names too.
- An input that is not wired shows its value and unit beside its name.

**Faster**

- Large-displacement analyses: the element is five times faster, whole analyses up to four times. Building a large model takes half the time or less.
- An update of the app no longer downloads the parts that have not changed.

Existing models give the same results as before.

## 0.22.2 (2026-12-30)

- The tools for Claude state the type of every parameter, and their descriptions say only what each tool does, as Claude's directory asks.

## 0.22.1 (2026-12-30)

- A [setup page](https://hse95.github.io/nodal/connector.html) for connecting Claude, with three things to try, and a [privacy page](https://hse95.github.io/nodal/privacy.html).
- The page that asks for permission says so when you are on a phone, where the connection cannot work.
- Claude can ask for a part of the modeling guide instead of all of it.
- The relay deletes a linking code that is not used after one day. Before, it could stay until the next link.

## 0.22.0 (2026-12-30)

- **Bar slip that grows with the bar stress** in RC Fibers: *Slip Law* 1 together with *Anchorage* (Sezen and Setzler 2008). The fixed length stays the default. On the eight Canterbury columns the mean error of the largest force falls from 10 to 7 %, and of the first cycle from 16 to 9 %.
- **Two columns from other laboratories**, Berkeley 1975 and Japan 1988, as a new blind check on the *Compared with experiments* page. There the new law is no better than the fixed length: the largest force is 14 % too low on average, against 15 %. The page now shows all columns with the new law.
- **Displacement-controlled analyses no longer stop** where a crushed section cannot hold the axial load. The model moves on to the next state of equilibrium, and a message says where.
- A new benchmark, B113 (113 in all).

Existing models give the same results as before, except analyses that used to stop early at such a point.

## 0.21.0 (2026-12-30)

- **A realistic steel curve for reinforcing bars** (Dodd and Restrepo-Posada 1995): yield plateau, curved hardening up to the ultimate strength, and the softer curve after a reversal. Give *Bar Strength* in RC Fibers to use it, or a `rebar` line in Custom Fibers. Off unless you choose it.
- **Four more laboratory columns** on the *Compared with experiments* page, chosen and stored before the new curve was run on any column. Their largest force comes out 10 % too low on average; with the straight hardening line it would be 11 %.
- A new benchmark, B112 (112 in all).

Existing models give the same results as before.

## 0.20.0 (2026-12-30)

**Compared with experiments**

- A new page plots ten laboratory tests (four concrete columns, three concrete beams, three steel frames) with Nodal and OpenSees on the same axes. Nodal and OpenSees agree within 0.01 % on the largest loads. Both are 1 to 21 % below the tests. Three of the columns were a blind check. Open it from Help, the Verification tab, or `?experiments` in the address.

**Reinforced concrete fiber sections**

- *Anchorage* in RC Fibers: bars that slip in a footing (strain penetration, 0.022 fy db). Off unless you choose it. Custom Fibers has the same as two lengths.
- *Layers* in RC Fibers: more rows of bars, each with its own height, number, diameter and yield stress.
- A new benchmark, B111 (111 in all).

Existing models give the same results as before.

## 0.19.0 (2026-12-29)

**Compare Designs**

- A new component solves every combination of a few inputs (spans, shapes, loads), checks each design against your limits, and shows all of them in a plot and a table beside the 3D view. Click a design and the model becomes it. Several systems on the same canvas can be compared at once.
- Claude can do it too: ask "try bays of 6 to 12 m and show me the lightest that meets drift", through *Connect to Claude* or with an API key.
- While it runs, the panel shows the best design so far.
- New example: *Which frame is lightest?*, 300 designs of a four-story steel building with three framing systems.

**Faster, with identical results**

- Steel checks and second-order member forces take less than half the time (data that does not change along a member is computed once).
- The 3D view no longer compiles its shaders again after every change, so dragging a slider is smoother.
- On processors with more than 16 threads, Nodal now uses up to 12 cores by itself instead of 8.

**Fixed**

- The load case menu of the 3D view could show the wrong name after another Result View was chosen.

## 0.18.0 (2026-12-29)

- **Gemini Nano is removed** from the AI Assistant, the tour and the documents. It depends on the browser and the computer, gave errors, and often misread requests and sketches. Two options remain: *Connect to Claude*, free with any Claude account, and *Claude with an API key*. A browser that had Gemini Nano chosen now shows *Connect to Claude*. Models built with it stay as they are. Phones keep the free reader for simple sentences.

## 0.17.2 (2026-12-29)

- On a phone, the AI Assistant says that you can connect your Claude account for free on a computer.
- Fixed on phones: the circles of the AI options covered the first letter of their names.

## 0.17.1 (2026-12-29)

- The tour is written for people who have never used Nodal. It says what the parts of the window are, lets you choose which AI builds for you (*Connect to Claude* is recommended), and goes through the setup of that one click by click. Steps are ticked off by themselves: when Claude is connected, when a key is saved, and when Claude has built the first model.
- Fixed: starting the tour from the Help menu replaced the open model. The model is now kept and comes back after the tour, also when the page is closed in between.
- *Keep Claude beside Nodal* in the AI Assistant and in the tour: Chrome's split view, the Claude for Chrome side panel, or two windows, each with its steps.

## 0.17.0 (2026-12-29)

**Connect to Claude**

- Claude itself can now build, change and solve models in the open Nodal tab, with the Claude account you already have, also a free one. No API key. Open AI Assistant, click *Connect to Claude*, confirm in Claude, click *Allow*.
- The AI Assistant shows its three options side by side: *Connect to Claude*, *Claude with an API key* and *Gemini Nano*, with what each costs and can do.
- The panel lists what Claude did and undoes a whole stretch of work with one click. *Pause* and *Disconnect* are always there. It also works while the Nodal tab is in the background.
- A small relay (`relay/`, on Cloudflare's free plan) joins Claude and the tab. It stores no models. The user guide says what passes through it.

**Fixed**

- The assistant was told that the label of every component it added was already taken by another component, when it was taken by that component itself.

## 0.16.2 (2026-12-29)

- The ribbon stays still. Resting the pointer on a group opens a panel below it with every full name and a description; before, the group grew inside the ribbon, the other groups shrank and slid aside, and names ran off the edge.
- On smaller screens all tabs of the ribbon fit, and groups name whole columns.

## 0.16.1 (2026-12-28)

- A fixed support always stands straight in the 3D view: a level footing under a column, an upright wall behind a beam. It leaned where a brace or a second member met the column at the support. Only the drawing was wrong; the analysis never used this direction.
- Reactions are drawn as components: one arrow for each of X, Y and Z and one arc for each moment axis, with the same values as the tables. Before, one slanted arrow showed the resultant.
- A node number whose place is taken by a load or reaction value moves around its node instead of disappearing.

## 0.16.0 (2026-12-28)

Buildings, member design, moving loads and prestress, yielding members with dampers and isolators, solids, and construction stages with creep. Several results of earlier versions were wrong; they are listed under *Fixed*, and in [known issues](docs/known-issues.md).

**Buildings, seismic and wind loads**

- *Rigid Diaphragm* and *Mass Source* work in every analysis, including pushover, time history and large displacements (any floor rotation). The constraint is exact, not a stiff spring.
- *ASCE 7 Seismic Load* (equivalent lateral force procedure), *ASCE 7 Wind Load* (directional procedure, load cases 1 to 4), *ASCE 7-16 Site Coefficients*, *Spectrum Scale Factor*, and *Add Loads* to put such loads into an assembled model.
- *Story Results*: drift, story shear, overturning moment, stiffness and stability coefficient, with a drift check. Accidental torsion as loads or as a shift of the floor masses.
- Example: five-story building. Benchmarks B47 to B56.

**Design of members**

- *Steel Design* checks every steel member of a model by AISC 360-22 or 360-16, in all combinations, and can pick the lightest passing shape for each ID. *Steel Member Check* does it for one member. With them: *Steel Member Settings*, *Built-up I Section*, *Notional Loads* and *Direct Analysis* (AISC 360, Chapter C).
- *Concrete Design* checks beams and columns by ACI 318-19 with *Beam Reinforcement* and *Column Reinforcement*; *Column Check* treats one column with moments about both axes. *Stiffness Modifiers* for cracked members.
- *AISC Shape* also has S, M, HP, C, MC, WT, MT, ST, L, 2L, round HSS and pipe.
- The Result View colors members by the ratio of a design.
- Example: steel frame with all members checked. Benchmarks B73 to B86.

**Bridges**

- *Vehicle*, *Moving Load Envelope* and *Vehicle Position*: AASHTO LRFD HL-93, fatigue truck and own vehicles. The governing positions are exact and come back as load cases.
- *Tendon*, *Secondary Prestress* and *Fiber Stresses*: friction, anchorage slip, elastic shortening, lump-sum losses and elongation.
- The chart on a component can show an envelope with two lines.
- Example: three-span bridge girder under HL-93. Benchmarks B87 to B96.

**Nonlinear analysis (for research and teaching)**

- Fiber sections (*Steel Fibers*, *RC Fibers*, *Custom Fibers*) with force-based elements, and *Moment–Curvature*.
- *Damper*, *Isolator* (rubber or friction pendulum), *Gap or Hook* and *General Link*.
- *Nonlinear Static* with cyclic displacement control, and *Nonlinear Time History* with up to three ground motions at once, energy balance and hysteresis loops. *Synthetic Ground Motion* and *Nonlinear Plot*.
- Result Table 4 also lists link forces. The report names nonlinear results and draws the load–displacement curve.
- Example: steel frame with and without viscous dampers. Benchmarks B57 to B72.

**Solids and construction stages**

- Solid elements: 8-node hexahedron with incompatible modes, 6-node wedge, 4-node and 10-node tetrahedron, in linear, second-order, buckling, modal, response spectrum and time history analysis (linear part in the nonlinear analyses). Components: *Solid Elements*, *Solid Box*, *Extrude Solid*, *Loft Solid*, *Solid Face*, *Solid Face Load*, *Solid Results*. Temperature Load and Self Weight also act on solids.
- *Construction Stage* and *Staged Construction*: elements, supports and loads come and go; displacements, forces and reactions at every stage; optional P-Delta.
- Creep and shrinkage of concrete members: *Concrete Creep ACI 209*, *Concrete Creep EN 1992*, *Rate Of Creep*, *Creep Curve*.
- The Result View draws solids with stress contours, steps through construction stages and animates them.
- Examples: concrete corbel in solid elements; bridge girder built in stages, with creep. Benchmarks B97 to B110.

**Second-order analysis**

- Second-Order Analysis and Direct Analysis take slack tension-only, compression-only and cable members out for each load set. Before, they acted as two-way bars there, with a message.

**Speed**

- Nodal uses several processor cores: independent analyses run at the same time, and the load sets of second-order, nonlinear and tension-only analyses and the factorization of large matrices are shared. The results are the same to the last bit for any number of cores. Solver > Processor cores sets the number; `?bench=cores` at the end of the address measures your computer.
- New WebAssembly kernel and faster model setup. A plate with 48,600 equations takes 0.6 s instead of 2.3 s on one core of the build machine. A changed load, section or slider reuses the ordering of the model.
- The optimizer evaluates the designs of a generation at the same time. The result for a given seed is the same; the screen updates after each generation.

**OpenSees**

- Export of a structural model as an OpenSeesPy script (File > Export structural model; on phones More > Export to OpenSees).
- Comparison with OpenSees on 2,500 random models and 1,000 second-order, buckling, spectrum and time history analyses. It found errors in Nodal, which are corrected: settlements in load combinations, the mass between free and supported nodes under ground motion, settlements in second-order analysis, higher buckling factors beside members in tension, and slack cables with temperature or settlements. **Some results change**; see [known issues](docs/known-issues.md).
- The mass source no longer counts the restraint forces of temperature loads. A load set without forces says that there is nothing to buckle.

**AI assistant**

- The assistant (with an Anthropic key) knows the new areas: earthquake and wind loads with drift, steel and concrete design, trucks and prestress, solids, stages and creep, moment–curvature, pushover, dampers and isolators. It says what it assumed and what a check leaves out. Its instructions are a quarter shorter.
- It gets results with units, member IDs and governing cases. Templates that it inserts into a US project come in US units; before, a 6 m beam became a 6 ft beam.
- The free on-device mode still builds plane beams, trusses and frames, and says so when asked for more.

**Interface**

- **Ribbon.** Rest the pointer on a group and it slides open with the full names; the other groups shrink to icons. Lists and trees share the tab *Data*. The structural components are in five tabs: *Structure*, *Loads*, *Analysis*, *Results* and *Design*.
- **New tour.** It builds a small steel building, shows its bending moments and its first mode in motion, lets the assistant build a frame from one sentence, and explains how to get an Anthropic API key. The building is also the new quick-start example.
- Members, dampers and isolators move as solids in animations.
- The calculation report prints seismic and wind loads by code, rigid floors, the mass source, story tables, and the design of all members.

**Fixed: results of earlier versions that were wrong**

- **Moments inside elements in second-order results** (0.1.0 to 0.15.0) left out the axial force times the deflection. Bending moment diagrams, utilization and envelopes of Second-Order Analysis were affected. Displacements, reactions and moments at the start of elements were right.
- **Diagrams of pushover results with P-Δ** (0.6.0 to 0.15.0) left out the same term. End moments, hinges and the capacity curve were right.
- **Open sections buckled too early** (0.1.0 to 0.15.0). Second-order, buckling and P-Δ pushover analysis had a twist term without the warping stiffness that belongs to it, and reported members of open sections as unstable in torsion far too early. Torsional buckling now belongs to the member checks only.
- **Force Envelope** (0.1.0 to 0.15.0) dropped combinations of second-order results: as many as the model has load cases.
- **Support settlements** (0.6.0 to 0.15.0) leaked into the modes of a response spectrum analysis and into the time history.
- **Reactions of shells in second-order analysis** (0.1.0 to 0.15.0) left out the P-Δ part, so they did not balance the loads.
- **The drawn deflection** of a loaded member with released ends (0.1.0 to 0.15.0) left out a part: 20 % too small for a pin-ended beam of one element. Nodal displacements were right.
- A model moved only by imposed displacements whose forces add up to zero reported a false equilibrium error of 100 %.
- HSS names with mixed fractions (HSS3-1/2x3-1/2x1/4) and W6x8.5 were not found.
- The documentation named version 15.0 of the AISC Shapes Database; the source package names version 16.0. The values are unchanged.

**Limits**

- The nonlinear analyses are for research and teaching. They were compared with closed-form solutions and with OpenSees, not with laboratory tests.
- Torsional, flexural-torsional and lateral-torsional buckling are found by the member checks only.
- Prestress cannot be used in analyses with geometric stiffness; they refuse it.
- The text of ASCE 7, AASHTO LRFD and EN 1992-1-1 could not be opened. Constants and formulas were checked against secondary sources, and the few that could not be confirmed are named in the theory manual.
- The design components do not cover connections, detailing or seismic provisions. They are not a substitute for an engineer's check.
- All limits, by topic: [theory manual, Section 16](docs/theory-manual.md#16-known-limitations).

**Tests**

- 64 new benchmarks (110 in all). 50 new components (350 in all). 1,398 unit tests.

## 0.15.0 (2026-12-26)

- **Calculation report.** *File → Calculation report (PDF)*, also on a phone: summary, model, sections, materials, supports, loads and combinations; displacements, equilibrium, reactions, member forces with their governing cases, and diagrams for each analysis; modes, buckling factors, capacity curve and shell results when there are any. The AISC 360 and ACI 318 checks are written out step by step with clause, equation, numbers and result. Made on your device from vector drawings.
- **Influence lines.** The new *Influence Line* component gives the moment, shear, axial force, reaction or deflection at a point while a load of 1 moves along beams, frames or trusses. It is drawn on the component and on the structure, with extremes, areas and a table.
- **Fixed: supports in rotated axes.** At a member that ends on a support with a rotated *Plane* that can move, the member end forces and the reactions were wrong in all versions so far (displacements were right, and the equilibrium check gave a warning). Models without rotated supports are not affected. Benchmark B46 now covers this case.
- **Removed:** the *Stiffness method, step by step* window.
- Four new benchmarks (B43 to B46; 46 in all) and two new examples: *Steel beam with code check and report* and *Influence lines of a two-span girder*. PDF files now show Greek letters, subscripts and exponents.

## 0.14.0 (2026-12-21)

Nodal on a phone, made for the iPhone. On computers and tablets the interface is the same as in 0.13.0, and so are the solver and the results.

- **An interface for phones.** A phone no longer gets a small copy of the desktop. Five tabs at the thumb hold the parts: *Model* (the 3D view with large sliders and the results in a panel under it), *Graph*, *New*, *Assistant* and *More*. The panel is pulled up and down; with the phone on its side it sits beside the picture. Everything also works in dark mode.
- **Touch.** One finger moves the graph and turns the 3D view, two fingers zoom, a tap opens a component or a member. Wires are made from lists instead of being dragged between dots: an input lists what can feed it, an output what can take it.
- **A structure from a few numbers.** *New* builds a beam, a cantilever, a continuous beam, a frame or a truss from a short form, and the form can be opened again to change it.
- **Home Screen app.** Added to the Home Screen, Nodal opens full screen, works without a connection, and keeps your work. The steps for your browser are in *More*. With a weak signal it opens from its own copy after a few seconds instead of waiting.
- **Free reader.** Phones have no built-in model that a web page can use, so without a Claude key the assistant on a phone reads simple sentences with rules inside Nodal: "two-bay frame, 6 m bays, 3.5 m high, 20 kN/m". No AI, nothing sent, works offline. It covers the five kinds of plane structure, shows what it read and assumed, takes follow-ups such as "make it 8 m", and says so when a request is outside of what it can build. For sketches and photos, choose Claude.
- **Claude Opus 5.6 and Sonnet 5.6** can be chosen in the assistant's settings, on every device. Sonnet 5.5 stays the default. Claude's reasoning is now passed back within a turn, as the 5.6 models need, and a declined or cut-off answer is explained.
- New tests: `e2e/phone.spec.ts` (also run in WebKit), `tests/basic-reader.test.ts`, and a manual workflow that walks through Nodal in Apple's iPhone simulator (`tools/iphone`).

## 0.13.0 (2026-12-21)

A pass over the whole interface. The solver and the results are unchanged.

- **3D view.** The controls sit in two slim bars that cover much less of the model: the camera and the display in one, the load case, the diagram and what is drawn in the other. What is on is tinted instead of solid blue. Every button has an icon and a tooltip, and its name where the view is wide enough.
- **Render is removed**, with the path tracer it used. *Export glTF* stays for pictures made in other programs.
- **Ribbon.** Component names are written beside the icons where they fit, in three rows. Tooltips open under the ribbon, so they no longer cover the icons next to them. Nothing runs off a narrow window any more.
- **Icons.** 42 component icons are redrawn: larger, readable at small size, and closer to what they mean (a load combination is "D+L", a lumped mass stands on a stick, the deformed shape is a swayed frame). The symbols in the top bar, the menus and the canvas are drawn icons instead of text characters.
- **Canvas.** Component titles are tinted by category, and unconnected inputs are small rings in the color of their data type. In every example, template and benchmark opened as components, groups no longer cross and no other component stands inside a group.
- **Start screen.** An empty canvas offers four ways to start: a beam, the AI Assistant, templates and examples.
- **Side panel.** It opened at its smallest width for new visitors; it now opens at the intended one. The project panel is a short table, with the canvas help folded away. The AI Assistant's opening text is shorter, and says what Gemini Nano needs as a list.
- **Phones.** Nodal starts with the model in view, the side panel and the ribbon closed, and menus that fit the screen.
- **Fixed:** *Fit* now leaves room for the values above the model, which could slide under the toolbar. Value labels no longer flash in the corner of the 3D view for a moment when they are switched on. Loads on the bottom chord of a truss were drawn inside the verticals and could not be seen; they now hang below the chord. The *Coming from Grasshopper* page was cut off at the right.
- New tests: `e2e/interface.spec.ts` (window sizes from 1920 px to a phone, names, tooltips, start screen) and a check of the group frames in `tests/canvas-layout.test.ts`.

## 0.12.0 (2026-12-21)

- **Gemini Nano reads hand sketches better.** Measured on random hand-drawn sketches with known answers (beams, cantilevers, continuous beams, frames and trusses, in SI and US units), Gemini Nano filling the whole form from a sketch was right about 1 time in 10. A sketch is now read with two short questions: what is drawn (beam, frame or truss, the symbol at each end, the units, the material), then the numbers as written. Code does the rest: the kind and supports from the symbols, feet and kips to meters and kN, lengths from the dimension line, and where the point loads sit (at the tick marks, as they are drawn). On 24 new sketches kept aside for the test, two runs each, the model was fully right 16 times out of 48, against 5 with the old way: cantilevers 7 of 10, simple beams 5 of 14, continuous beams 2 of 6, frames 2 of 10, trusses 0 of 8 (it cannot count truss panels). The reply now says what to check after reading a sketch. Details and what was learned: `tools/on-device-eval/RESULTS.md`.
- **A beam fixed at one end and pinned at the other.** The basic mode now has "fixed at the left, pinned at the right" and the reverse (a propped cantilever), in the form, the table and *edit the values*. Before, "the one on the right is fixed, the one on the left is pinned" became "Two pins". Saying which side is fixed or pinned now changes only that side.
- **Follow-ups fixed:** "8 meters", "kilonewtons" and "kN per meter" are read; "20 kN point load 2 m from the right end" is placed from the right; "make it a 4 m cantilever with 5 kN at the end" drops the old uniform load; "half the load" and "double the load" scale the load in code; "single bay", depths of trusses, and loads "at the roof" are read; a change the basic mode cannot show (unequal spans, one story height, one base support, one bay width) is answered before the model is asked. The *edit the values* dropdowns now show the current value (they showed the first option).
- New tests: the sketch reading rules (`tests/basic-sketch.test.ts`), a sketch read in the browser with a stand-in for Chrome's model, and the follow-up cases from Sam's screenshot.

## 0.11.0 (2026-12-20)

- **Gemini Nano builds at once, and you fix it by typing.** In the AI Assistant's Gemini Nano mode, Nodal now builds and solves the model as soon as Gemini Nano has read your request or sketch, and shows what it read and what Nodal assumed in a table under the reply (assumed values, such as the section, are marked). To change it, type the change: "the right support is a roller", "make the load 20 kN/m", "add a 30 kN point load at midspan", "make it 4 stories", "use a Warren truss". Gemini Nano gets the current values and your message; code keeps every value your message does not mention, and reads some changes from the message itself (values in kN/m, removing loads, bays, stories, spans, rollers and pins, "at every floor"). Nodal then removes the old model and builds the new one in its place, in one undo step, and the reply lists what changed ("Supports: Two pins → Pin and roller"). A message that starts with "Make a …" or has an image builds a new structure next to the first. **edit the values** under the latest table lets you type the values and **Rebuild**. In tests on Sam's PC, 36 kinds of change, three tries each, the result was right 107 times out of 108; Gemini Nano alone was right 73 times.
- **Found in an independent test and fixed:** a follow-up keeps span, load and other values you changed with a template's sliders on the canvas (other canvas edits are replaced, the reply says so, and undo brings them back); undoing a reply also marks the later replies as undone, so no stale Undo button is left; "Make a roller at the right end" is a change, "a new 5 m cantilever …" is a new structure; an upward load is built and shown as up; a two-story portal keeps its two stories; the value editor closes when a later change makes it stale, and fills in sizes when you switch the kind of structure; a request in US units is refused before the model reads it; a double click on Send no longer stops the reply; results are shown to two decimals (303.75 kN·m, not 303.7).
- **Material from the request.** A timber or concrete beam or frame now uses that material (Timber GL24h, Concrete C30/37) instead of steel.
- **Tables and formulas in replies.** Chat replies now show markdown tables as tables, and formulas written as `$…$` or `$$…$$` (also `\(…\)` and `\[…\]`) as typeset mathematics; prices such as "$5 and $10" stay text. Model text is still never turned into HTML: tables are built from text nodes, and formulas are drawn by KaTeX with links, classes and styles turned off. Claude's instructions now say that tables and formulas are shown.

## 0.10.0 (2026-12-20)

- **Gemini Nano, free, on your computer.** The AI Assistant has a second model under *Settings → AI model*: Gemini Nano, the small model built into desktop Chrome (148 or later). No key, no account, and nothing you type or attach leaves your computer. Chrome downloads it once, about 4 GB, only when you click *Download Gemini Nano (about 4 GB)*; it needs 22 GB of free disk space and a graphics card with more than 4 GB of memory, or 16 GB of RAM and 4 cores. The panel shows the progress, or says why the model cannot run in this browser. Expect it to be slower than Claude (about 4 s per answer on a good graphics card). The choice is remembered.
- **Basic mode.** Gemini Nano only fills in a short form: simple beam, cantilever, continuous beam, plane truss or plane frame, with sizes, supports and loads. You check and correct the form in the panel, then *Build this model*: Nodal builds it from ordinary components (a template where one fits), solves it and reports moments, the largest displacement and reactions from its solver, with one *Undo AI changes*. Feet, kips and pounds are converted to meters and kN by code before the model reads the request, and a few phrases it tends to miss ("at the free end", "at every floor", "at roof level", "simply supported", portal sizes, pinned bases) are applied by code. In tests on 20 requests and sketches, three tries each, the form was fully right 54 times out of 60; hand-drawn frames are read poorly. Anything else needs Claude, and the panel says so. Details: `tools/on-device-eval/RESULTS.md`.
- **Clearer instructions for Claude.** The system prompt is rewritten as numbered steps (read, decide, build, check, report), short rules, the conventions (axes, units, loads, the support codes for beams, frames and trusses), recipes for beams, frames and trusses, the list of templates, and every component, grouped by category with what it does and its inputs and outputs. It is longer (about 48,000 characters) but is cached by Anthropic after the first request.
- New tests: the unit conversion and phrase rules, the form builders against hand formulas, and the Gemini Nano panel in a browser with a stand-in for Chrome's model (download from a click only, progress, a browser without the model, editing and building a beam and a frame, a refused request, the choice remembered, nothing sent to Anthropic).

## 0.9.0 (2026-12-20)

- **Clearer components on the canvas.** By default a component now shows its icon in the middle and the full names of its inputs and outputs ("Section", "Material" instead of "S", "M"); a renamed component also shows what it is under the icon ("Construct Point" under "Left support"). **View → Components on the canvas** chooses between *Icon and full names*, *Icon and short names*, *Full names* and *Short names (compact)*, the look of earlier versions. Sizes use the real width of the text in the browser's font; a component grows by at most 40 units, and a name that still does not fit is cut short with "…" (the tooltip has it in full). Every component shows its icon once, in the middle or, where the middle has no room, in the title.
- **No overlaps.** Every example, template and benchmark opened as components is laid out so that no component overlaps another in any of the four settings (before, 145 pairs overlapped or touched). Components with a slider, panel or chart are never narrower than their title. **Edit → Spread out overlapping components** does the same for your own graph, in one undo step. Component titles in compact mode are no longer cut off ("Assemble Mo…").
- **Minimap.** Dragging on the minimap works again (it stopped after the first move). Drag the view rectangle from where you grab it, or click elsewhere to jump there and keep dragging; the drag goes on past the minimap's edge.
- The demo recorder (`npm run demo`) is removed.
- New tests: every example, template and benchmark in all four settings, laid out in the unit tests and measured in a browser with real fonts (no overlaps, no cut-off names at 100 % zoom, icons clear of labels, labels of a row not touching), the minimap by click and by drag, and the spreading command.

## 0.8.0 (2026-12-20)

- **OpenRouter sign-in removed.** The AI Assistant again uses only your own Anthropic API key. In testing on the live site, every free OpenRouter model failed within the same hour, for reasons outside Nodal: one model's only provider was down, NVIDIA's content-safety screening was unavailable, and Google's free quota, shared by all free users, was used up. A paid model would have worked, but then a key from Anthropic is as simple and needs no second account. Removed: the provider choice, the sign-in, the model list and availability checks, and the model test bench (`?dev=1`). Anything the sign-in left in the browser (its key, the chosen provider and model) is deleted when Nodal opens. If you signed in, also delete the key named "Nodal" on your OpenRouter keys page.
- Kept from 0.7: autosave with restore and undo, the "AI Assistant" label and icon, the privacy note, the demo sketches and the demo recorder, and an image-only message without an empty bubble.

## 0.7.2 (2026-12-20)

- **"Rate limit reached" only when it is your limit.** OpenRouter answers 429 both when the account has used its free requests and when the provider of a free model is busy for everyone who uses it for free. Nodal now reads which one it was (`error.metadata.limit_source`, else the wording): the daily limit keeps its message and adds when the free requests start again; the per-minute limit says to wait a minute; a busy provider says "This free model is busy at its provider right now … This is not your daily limit." Any other 429 adds OpenRouter's own words.

## 0.7.1 (2026-12-20)

- **Models that are down are shown as such.** Free models on OpenRouter often have a single provider, which is sometimes down (NVIDIA Nemotron 3 Nano Omni was, on the day of 0.7.0, with no answers in 30 minutes). The AI Assistant now reads OpenRouter's public figures on which providers are answering (no key needed, cached for five minutes), marks such models *(not answering now)* in the list, and shows "… is not answering on OpenRouter right now. Pick another model." before anything is sent. After a request that gets no answer, the model is checked again.
- When a model does not answer, the message now ends with OpenRouter's status and its own reason, for example "(OpenRouter: 502, Provider returned error (provider: Nvidia))", with anything that looks like a key removed.
- A message with only an image no longer shows an empty speech bubble.

## 0.7.0 (2026-12-20)

Sign in with OpenRouter for the AI Assistant, a model policy enforced in code, autosave with restore and undo, and a clear AI label. The solver, components and benchmarks are unchanged (42 of 42 pass).
- **Sign in with OpenRouter.** The AI Assistant has a second provider, now the default: click *Sign in with OpenRouter*, sign in there (a Google account works), and come back to your work with a key tied to your own OpenRouter account. No key to find or copy. It uses OpenRouter's OAuth flow with PKCE, entirely in the browser; the code and state are removed from the address bar at once, and a wrong state, a canceled sign-in or an expired code is explained with *Try again*. The key is kept in this tab's memory unless *Stay signed in on this device* is ticked. *View usage and credits* opens the key's page on OpenRouter; *Sign out* forgets it here.
- **Anthropic (your own API key)** works exactly as before, as the second option.
- **Models: American labs only, images required.** Only IDs from Anthropic, OpenAI, Google, xAI, NVIDIA and Meta that accept image input can be used, also when typed under *Advanced: other model ID*; automatic routers are never used. Four free models (NVIDIA Nemotron 3.5 Super VL, the default; NVIDIA Nemotron 3 Nano Omni; Google Gemma 4 31B and 26B A4B) and six paid ones. OpenRouter's public model list is read when the assistant opens, to hide models that no longer exist, show prices per million tokens and see which models call tools; models without tool calling answer in JSON instead.
- **Plain error messages** for an exhausted credit (with the usage link), the free daily limit (50 requests, or 1,000 after a one-time $10 credit purchase), a service that does not answer, and an expired or revoked key (which brings the sign-in back).
- **Autosave.** The project, the canvas view, the window layout and the AI Assistant's conversation are saved in the browser about a second after each change and when the page is hidden or closed (with a small rescue copy for the moment the page closes). "Restored your last session" with **Undo** on the next visit, a quiet *Saving… / Saved* in the toolbar, and **File → Clear autosave**. Keys are never saved with the work.
- **"AI Assistant" label.** The panel and its button are called AI Assistant, with an original sparkle icon and an "AI" badge; the panel says which provider and model are answering, and ends with "AI can make mistakes. Check the model and results before you use them." The settings have a privacy note.
- **Model test bench** at `?dev=1` (for the maintainer): six standard tasks (four typed prompts and two hand sketches) on any chosen models, with success, a valid-graph check, time, the raw replies and a CSV export. It works on throw-away canvases and never touches the autosaved work.
- **Demo material.** Two handwritten sketches (`docs/demo/sketch-beam.png`, `sketch-frame.png`, with editable SVG sources drawn by `npm run sketches`) and `npm run demo`, which captures real replies from Claude Sonnet 5.5 once and records the README animations by replaying them.

## 0.6.0 (2026-12-16)

Faster solver, large rotations of frames, two-node springs and point masses, pushover with plastic hinges, response spectrum and time history; a visit counter; the assistant's conversation is kept. 42 benchmarks (14 new), all passing.
- **Faster solver.** A supernodal LDLᵀ factorization whose numeric part runs in WebAssembly with SIMD, and a nested-dissection ordering for large models. On the build machine the 3D building frame of `npm run bench` (50,700 DOF) is solved in 3.9 s instead of 34 s, the 91 × 91 shell plate in 2.0 s instead of 7.0 s, and the plane frame in 1.0 s instead of 2.2 s. The previous TypeScript factorization is kept as the reference and can be chosen in the new **Solver** menu, with a TypeScript version of the new factorization as the third option and as the automatic fallback. All three give the same results to rounding error; every benchmark and the random cross-check run on all three. The kernel used is shown in the solver statistics. `npm run solver` includes the kernel (call `initSolver()`).
- The README states the largest model measured in a browser: 811,200 degrees of freedom with the WebAssembly kernel (its 4 GB limit) in 68 s on GitHub's runner; larger models fall back to the slower TypeScript kernel (1.2 million degrees of freedom in 14 minutes).
- **Large rotations of frames.** The Nonlinear Analysis now follows frame members through large displacements and rotations (small strains), with a co-rotational formulation built on the existing beam element. Before, frames stayed linear in this analysis. Shells and springs still do, with a note on the result. New inputs *Monitor* (a point) and *Direction* (`ux` … `rz`) record the displacement of that node at every step, given as two lists (*Factors* and *Displacements*) for a load–displacement plot. New benchmarks: B29 a cantilever rolled into a full circle by an end moment, B30 Lee's frame (NAFEMS NL7, limit load within 0.16 %), B31 the Williams toggle (limit load within 0.21 % of the exact elastica).
- **Two-node springs and point masses.** The **Spring** component joins the two ends of a line with a stiffness for each of the six relative motions, in global axes or in the axes of the line; spring forces are in the results. The **Point Mass** component adds a mass and rotational inertia at a node for modal analysis (and the dynamic analyses to come); it adds no weight. New benchmarks B32 (springs) and B33 (point masses), exact against closed forms.
- **Pushover analysis with plastic hinges.** New components **Plastic Hinges** (plastic moments from Z·fy or given, elastic–perfectly plastic or with hardening, optional axial force–moment interaction for wide-flange shapes or rectangles), **Pushover Analysis** (gravity first, then a uniform, triangular, first-mode or load-case pattern under displacement control at a node; stops at the target, at a mechanism or at a stiffness limit; optional P-Δ) and **Capacity Curve** (the curve drawn on the component, a table for a Panel, CSV). In the 3D view, hinges are numbered in the order they form; a step slider and **Animate** show the sequence. Sections now know their plastic moduli (Generic Section takes Zy and Zz). New example: pushover of a two-storey steel frame. New benchmarks B34–B38 reproduce the collapse loads of simple plastic theory to round-off; the two-storey capacity curve agrees with OpenSeesPy within 0.2 %. This is nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation.
- **Response spectrum and time history.** **Response Spectrum** runs a modal response spectrum analysis with the ASCE 7-16 two-period spectrum (SDS, SD1, TL) or any spectrum given as a table (for example the ASCE 7-22 multi-period spectrum), combined by CQC or SRSS, with a table of modal participation and the combined base shear. **Time History** integrates a ground acceleration record or a load case scaled by a record with Newmark's average acceleration method and Rayleigh damping, with the response at a chosen node and the base shear at every step; the view has a frame slider and animates the response. A new **Plot** component draws any two lists, such as time and displacement. New example: seismic response of a three-storey frame. New benchmarks B39–B42 (response spectrum of an oscillator and of a shear building, harmonic and free vibration in time) against closed forms. These are linear analyses and not code-compliant seismic design checks.
- **Visit counter.** Visits to the live site are counted with GoatCounter, with no cookies and no personal data. It records the page, browser, screen size, country and referring site; your models never leave your computer. Only one page view per load is counted, with a fixed page name (`/` or `/embed`), never the part of the address after `?` or `#`. Not counted: local copies, automated browsers, and browsers that send Do Not Track or Global Privacy Control. The README, the user guide and the About dialog say so, with a link to GoatCounter's privacy policy.
- **The assistant's conversation is kept** when the side panel switches to the Inspector and back, and a turn that is running goes on (Stop still works). It is saved with the autosaved project and comes back after a reload. File > New, opening a file, an example or a link starts a new conversation; so does the **New chat** button. The conversation is never written into `.nodal` files or share links. Older images are dropped first if the stored conversation grows beyond about 4 MB. The API key is handled exactly as before.
- `npm run solver` writes the solver as one stand-alone ES module (`dist-solver/nodal-solver.js`) for use by other apps such as Nodal XR. No change to the solver.

## 0.5.1 (2026-12-01)

- **Node numbers in the 3D view.** A new **Nodes** button in the results bar (and "Node numbers" in the Result View inspector) numbers the nodes. Each number sits on the side of its node away from the members, so it does not cover them, and gives way to load and reaction values where they would overlap.
- Nodes, members and shells are now counted from 1 everywhere people read them: the result tables (and their CSV export), the node and element inspector, and the step-by-step view, which already did. Component outputs that are lists still count from 0, as before.
- No change to the solver; all benchmarks give the same values.

## 0.5.0 (2026-11-22)

Familiar ground for Grasshopper users, design aids, a more realistic view with rendering, teaching and sharing tools. No change to the solver; all 28 benchmarks give the same values as before.

**For Grasshopper users**

- The search finds components by the names used in Grasshopper and in common add-ons (for example "IntCrv", "Galapagos", "Sweep1", "Catmull-Clark").
- Typing shortcuts in the canvas search: a number makes a slider, `0<5<10` a slider with that range, `"text` a panel, `// text` a note.
- A guide, *Coming from Grasshopper*, in the Help menu and in `docs/grasshopper.md`.
- Right-click a slider to animate it; record the 3D view as a video.

**37 new components**

- Lists: Split List, Cull Nth, Delete Consecutive, Repeat Data, Jitter, Insert Items, Replace Items, Create Set.
- Trees: Entwine, Clean Tree, Tree Item, Split Tree (with masks), Relative Item.
- Curves: Tween Curve, Tween Curves, Pipe. Surfaces: Quad, Triangular, Diamond and Staggered Panels, Diagrid, Space Truss.
- Meshes: Subdivide Mesh (Catmull-Clark), Smooth Mesh, Weld Mesh. Transform: Twist, Taper, Bend.
- Structure: Truss Generator (Pratt, Howe, Warren), Frame Grid, AISC Shape, ASCE 7 Combinations, AISC 360 Check, ACI 318 Beam Check.
- Sun: Sun Position, Sun Path, Shadow.

**Design aids, with benchmarks**

- AISC shapes table: 289 W shapes and 525 rectangular HSS, by US or metric name.
- ASCE 7-22 and 7-16 basic load combinations, strength design and ASD.
- AISC 360-16 member check for W shapes, tested against the AISC Design Examples (D.1, E.1A, F.1-1A, F.1-2A, F.1-3A, H.1A) and Manual Table 3-2 within 0.5 %.
- ACI 318-19 rectangular beam check (flexure and one-way shear), tested against hand calculations.

**3D view**

- Image-based lighting from a studio environment; steel, aluminum, concrete and timber each have their own surface.
- Optional contact shading (ambient occlusion).
- **Shadows can be turned off** (Options → Shadows).
- One *Options* menu replaces the grid, section and save controls.
- **Render**: a path-traced still picture of the current view.
- **Export glTF (.glb)** of the solids shown, for Blender or Unreal Engine.

**Verification, teaching, sharing**

- The verification report can be saved as a PDF for the version you are running.
- *Stiffness method, step by step*: nodes, member matrices, assembly, supports, solution and reactions for small frames and trusses, compared with the solver's answer.
- Share links that carry the model in the address, an embed mode for web pages, and offline use (installable app).

**AI assistant**

- The conversation so far is marked as cacheable, which cut the uncached input tokens of a typical build from about 135,000 to about 12,000.
- Verified with a live call to the Anthropic API (a W12x26 beam with an AISC 360 check, built in one turn).

**Tests**

- 321 unit tests (new: design benchmarks, new components, step-by-step method, PDF writer, aliases, icon uniqueness) and 31 browser tests.

**Speed**

- Dragging a large canvas is smoother on computers without a graphics card: the canvas now moves as one picture while it is dragged instead of being redrawn every frame.
- The canvas speed test now compares against the machine's own baseline and checks that the 3D view stays idle while the canvas is dragged.

## 0.4.0 (2026-11-22)

An optional AI assistant, and a side panel that can be hidden. No change to the solver.

**AI assistant (optional, off by default)**

- A chat panel in which Claude builds and edits components from a description, a sketch or a photo of a problem. The result is an ordinary graph.
- Bring your own Anthropic API key. Nodal has no server: requests go from the browser straight to Anthropic, and nothing is sent unless the assistant is open and has a key.
- The key is kept for the session only unless you tick *Remember key on this device*; *Forget key* removes it. It is never written to project files, links or logs.
- The assistant edits the canvas only through validated tools that use the editor's own commands. Unknown components, unknown ports, incompatible types, out-of-range values and loops are rejected with a message that it can act on.
- One undo step per assistant turn, an *Undo AI changes* button on each reply, a list of the actions taken, and a brief outline around what was added or changed.
- The assistant never produces results: values it quotes are read from Nodal's solver. Formulas go through the existing expression parser; the Script component is not available to it. Its text is drawn as plain text, never as markup.
- Streaming replies, token use per reply, a Stop button, and plain messages for a rejected key, rate limits (with retry) and network failures.
- The component list in its instructions is generated from the component registry, so it cannot drift from the real components.

**Side panel**

- The inspector and the assistant share the panel on the right. It can be resized by its left edge and hidden with the » button; a slim rail remains for opening it again.

**Tests**

- 273 unit tests (26 new for the assistant: tool validation, undo grouping, key storage, safe text, prompt generation, the API client with a replaced `fetch`) and 27 browser tests (7 new, with a scripted stand-in for the API: beam, cantilever and portal frame checked against hand formulas, a truss from an image, a corrected invalid call, 401, 429 and Stop). No test contacts Anthropic.

## 0.3.0 (2026-11-21)

A ribbon with icons, a more realistic 3D view, and verification models built from ordinary components. No change to the solver; all 28 benchmarks give the same values as before.

**Ribbon**

- The component list on the left is replaced by a ribbon across the top, with a tab for each family of components and tabs for Templates, Examples and Verification.
- Every component has its own icon (255 of them, drawn for Nodal), shown in the ribbon, on the component itself and in the search results. Hovering over an icon shows the name and a one-line description.
- Click an icon to add the component, or drag it onto the canvas. The search field looks through all tabs.
- Icons on canvas components are drawn as cached images, so a canvas with 500 components pans as fast as before.
- The ribbon can be hidden with the arrow at its right end or from the View menu; the choice is remembered.
- Templates and examples are cards with a thumbnail. A template can be clicked or dragged, and its thumbnail follows the pointer.

**3D view**

- New default display, *Realistic*: members are solids with their real cross-sections, colored by material, lit from above with soft shadows. *Lines* gives the previous look.
- Supports are solid symbols that show what they do: a fixed support is a block with ground hatching against the member end, a pin is a pyramid on a plate, a roller is a pyramid on two rollers, a spring is a zigzag. Symbols grow with the member so a deep beam cannot hide them.
- Loads have solid arrowheads; distributed loads have a light band and end on the surface of the member; applied moments and reaction moments are arcs with arrowheads and values.
- With results on, members stay in their undeformed position and the deflected shape is a dashed blue line on top.
- Force diagrams are drawn over the members, so they are readable without the see-through display.
- *Fit all* button, **F** key and double-click fit everything into the clear part of the view (not under the toolbar, notes or legend). *Auto* keeps the model fitted as it changes. The view also fits again when the pane changes shape.
- The legend is smaller and sits in the bottom corner.

**Verification**

- Every benchmark can be opened *as components*: the same model written out with ordinary components (points, lines or mesh, material, section, elements, supports, loads, assembly, analysis) and a new *Verification Check* component that compares the result with the reference values. All 28 rebuilt models are solved in the tests and pass the same checks.

**Tests**

- 247 unit tests (new: all benchmarks rebuilt from components; every component has an icon and every template, example and benchmark has a thumbnail) and 20 browser tests (new: ribbon, verification as components, fit and display styles).

## 0.2.0 (2026-11-21)

Clearer results, templates and easier editing. No change to the solver; all 28 benchmarks give the same values as in 0.1.0.

**3D view**

- Only the last stage of a structural chain is drawn (curves, elements, model, result, Result View), so a model is no longer drawn on top of its own results. Hidden components say why in the inspector, and ticking Preview draws them anyway.
- Plane models in the X–Z plane open in the Front view.
- Members are bold lines; force diagrams are filled bands split at zero crossings, with values at member ends and peaks only. Labels are placed outside the diagram, kept inside the view, and no longer overlap.
- Axial force in truss and cable members is shown by color and line weight.
- Equal loads are labelled once. Clearer support symbols (pin, roller, fixed, sideways restraint).
- Section shapes are see-through in result views.
- Quick result controls in the 3D view (load case, diagram, contour, what to show). The view toolbar is more compact.
- Zoom to fit follows the drawn points instead of a bounding sphere, and the view keeps following the model as sliders change it until the view is moved by hand.
- SVG export includes thick lines, diagram fills and the labels as placed.

**Canvas**

- Templates tab with seven complete models and three building blocks; also in the right-click menu and the search.
- Right-click a wire to delete it or to show its data in a panel.
- Drop a wire on a component to connect to its first fitting port; drop it on empty canvas to choose a component that fits.
- Components can be dragged from the list onto the canvas.
- Text size setting (A−, A+ and View menu), remembered between visits. Titles, port names and slider values stay legible when zoomed out.
- Formulas are typeset with KaTeX: on Expression components, in notes (between dollar signs), in the benchmark comparison panel and in the Verification dialog.
- Panels show table data as a table.
- Double-click a title to rename a component. Undo and redo work wherever the focus is.
- A new project opens at a readable zoom instead of fitting everything.

**Fixes**

- Undo did nothing after clicking in the component list.
- The view button stayed highlighted after turning a top, front or right view by hand.
- The "Sections" option of the Result View had no effect.

## 0.1.0 (2026-11-19)

First release.

- Node canvas with data trees, 250+ components, groups, clusters, undo/redo, search and command palette.
- Native geometry kernel: lines, arcs, NURBS curves and surfaces, meshes; Manifold booleans; STL, OBJ, DXF, 3DM, CSV, glTF.
- Structural solver: frame, truss, cable and shell elements; linear static, second-order, buckling, modal and nonlinear cable analysis; sparse LDLᵀ in a worker.
- Results: deformed shapes, member diagrams, shell contours, reactions, utilization, tables, click-to-inspect, equilibrium check.
- Form-finding (dynamic relaxation, force density), evolutionary optimizer, section sizing.
- Verification suite of 28 benchmarks with an in-app panel; independent reference solver; example gallery.
- Documentation: user guide, theory manual, verification report, component reference.

Milestones in this release, in the order they were committed:

1. Core engine: data trees, graph evaluation, geometry kernel, FE solver, benchmarks 1–21.
2. Shell benchmarks 22–28, randomized cross-check against the reference solver, performance script.
3. Component library, units, section sizing, form-finding, optimizer.
4. App shell, canvas, 3D viewport, inspector, examples, verification panel, file formats, browser tests.
5. Browser feature tests, 3DM in the browser, adaptive arc-length, nonlinear tests, theory manual.
6. Documentation, README media, force envelopes.
