# Nodal user guide

Nodal is a parametric modeling canvas with a structural finite element solver built in. It runs entirely in your browser: there is nothing to install, no account, and your models never leave your computer unless you use Claude (see [AI Assistant](#ai-assistant-optional)). Visits are counted with GoatCounter, with no cookies and no personal data; it records the page, browser, screen size, country and referring site.

> Nodal is provided as is. Check every result independently before using it for any real design. The "utilization" it reports is a simplified stress ratio, not a design-code check. Errors found in released versions are listed in [known issues](known-issues.md).

Contents: [Getting started](#1-getting-started) · [The canvas](#2-the-canvas) · [Data trees](#3-data-trees) · [The structural workflow](#4-the-structural-workflow) ([buildings](#buildings-seismic-and-wind-loads), [steel](#steel-frames), [concrete](#concrete-frames), [moving loads](#moving-loads), [prestress](#prestress), [nonlinear analysis](#yielding-members-dampers-and-isolators), [solids](#solids), [construction stages](#construction-stages-and-creep)) · [Results](#5-results) · [Optimization](#6-optimization) · [Form-finding](#7-form-finding) · [Files and formats](#8-files-and-formats) · [Units](#9-units) · [Verification](#10-verification) · [Troubleshooting](#11-troubleshooting)

## 1 Getting started

The **start screen** asks what you want to work out. Choose metric or US units and a beam, cantilever, continuous beam, frame or truss, check the few numbers, and click **Show the results**: the 3D view draws the moments, and the Inspector lists the largest moment, shear, deflection and the reactions. Buttons there switch between moment, shear, axial force and deflection. *Concrete section* gives the strength of a section from its bars. Everything is then an ordinary model on the canvas that you can change. The start screen opens when there is no saved work, with a click on the logo, and with **File → Start screen**.

The window has four parts: the **ribbon** across the top, the **canvas** where you build the graph, the **3D view**, and the **side panel** on the right, which holds the inspector and the optional AI assistant. The side panel can be made wider by dragging its left edge, and hidden with the arrows at its top right (a slim rail stays, from which it opens again). The top bar above the ribbon holds the menus, the solve status, the text size, the layout buttons and the theme. Phones have their own interface: see *On a phone*.

The ribbon has one tab for each family of components, and three more for **Templates**, **Examples** and **Verification**. **Data** holds lists and trees. The structural components are in five tabs, in the order of the work: **Structure** (materials, sections, elements, supports), **Loads**, **Analysis**, **Results** and **Design**. The other tabs are Params, Math, Vector, Curve, Surface, Mesh, Transform, Display and Tools.

Within a tab the components stand in groups. Every component has its own icon, and its name is written beside it where there is room. Rest the pointer on a group, or move to it with the keyboard: a panel below it shows every full name and says what the component under the pointer does. The ribbon itself stays as it is. Click an icon to add the component to the middle of the canvas, or drag it to where you want it. The search field at the right end of the ribbon looks through all tabs. The small arrow next to it hides the ribbon to leave more room (also **View → Hide ribbon**); click any tab to bring it back. The choice is remembered.

A **template** adds a model to the canvas: open the **Templates** tab of the ribbon and click *Simply supported beam*. A complete model appears on the canvas, with sliders for the span and the load, and the 3D view shows the beam, its bending moment diagram and its deflection. Drag a slider to see everything update. Templates are described in section 2.

**The tour** is offered on the start screen and is always in **Help → Take the tour**. It puts a small steel building together step by step: geometry from sliders, columns and beams, supports and loads, the bending moments, and the first mode as an animation. Then you choose an AI that builds for you, *Connect to Claude* or *Claude with an API key*, and the tour goes through its setup click by click. It notices by itself when Claude is connected, shows how to keep Claude beside Nodal, and lets you ask for a first model. **Not now** passes over the AI part. A model that was open is kept and comes back at the end. The building is also in **Examples → Quick start: a small steel building**.

To build a small truss by hand:

1. Double-click the canvas, type `slider`, press Enter. Do it twice: one slider for the span, one for the height.
2. Add three `Construct Point` components. Leave the first at the origin; wire the span slider into the X of the second; wire the span (through a `Division` by 2) into the X of the third and the height slider into its Z.
3. Add three `Line` components and connect the points in pairs.
4. Add a `Tube Section` and a `Truss`. Wire the three lines into the truss's **C** (curve) input and the section into **S**.
5. Add three `Support` components: on the first point with conditions `ux uy uz`, on the second with `uy uz`, and on the apex with `uy` (a flat truss must be held against moving out of its plane).
6. Add a `Point Load` on the apex. Its default force is (0, 0, −10) kN.
7. Add `Assemble Model` and wire in the elements, supports and load. Add `Linear Static` and then `Result View`.

The 3D view now shows the truss, its supports, the load and the deformed shape. Select the Result View and choose **Axial force N** under *Member diagram* in the inspector. Drag the height slider and everything updates.

The same model is in **Examples → A simple truss**.

## 2 The canvas

### Adding and connecting

- **Add a component**: click its icon in the ribbon or drag the icon onto the canvas; or double-click the canvas and type (fuzzy search); or press Ctrl/Cmd+K.
- **Connect**: drag from an output dot (right side) to an input dot (left side). A new wire replaces the old one on that input; hold **Shift** while dropping to add a second wire. Several wires into one input are merged in the order they were connected.
- **Connect without aiming**: let go of the wire anywhere on a component and it goes to the first free port that accepts that kind of data. Let go on **empty canvas** and a search opens that lists only the components that can take the wire; pick one and it is added and connected.
- **Disconnect**: right-click a wire and choose *Delete wire*, or click the wire and press Delete. The same menu has *Show its data in a panel*, which is a quick way to see what a wire carries.
- Wires are colored by data type. A thicker wire carries a list; a dashed thick wire carries a tree with several branches.

### Templates

A template is a group of connected components that is added to the project you have open (an example, by contrast, opens as a new project). The **Templates** tab of the ribbon shows each one as a card with a small picture of what it builds. There are two kinds:

- **Complete models**: simply supported beam, cantilever, continuous beam, plane truss, portal frame, column buckling, a rectangular plate, and five for buckling with twist, of plates and of sections. Each has sliders for its main dimensions and loads, and panels with the key results. They are checked against hand calculations by the automated tests.
- **Building blocks**: a material with a section, a set of load cases with a combination, and a results readout. These are meant to be wired into your own graph; the frame around each says where.

Click a card to add the template below what is already on the canvas, or drag the card to where you want it; the picture follows the pointer while you drag. You can also right-click empty canvas and choose one under *Insert template here*, or type its name in the double-click search. The new components arrive selected and inside a group, so they can be moved together. Undo removes the whole template.

### What components show

**View → Components on the canvas** chooses what each component shows. The setting is remembered.

- **Icon and full names** (the default): the component's icon in the middle, and the full name of every input and output ("Section", "Material" instead of "S", "M"). A component you have renamed also shows what it is under the icon, for example "Construct Point" under "Left support".
- **Icon and short names**: the icon in the middle, with short port names.
- **Full names**: full port names, with the small icon in the title.
- **Short names (compact)**: the compact look of earlier versions.

A name that does not fit is cut short with "…"; hover over the port to read it in full. Components are a little wider with full names. If that makes components in your own graph overlap, use **Edit → Spread out overlapping components** (also on the right-click menu of empty canvas): it moves components apart so that none overlaps another, in any of the four settings, and one Ctrl/Cmd+Z puts them back. Examples, templates and benchmarks opened as components are always laid out without overlaps, and their groups stand clear of each other.

### Text size

**A−** and **A+** in the top bar (or **View → Text size**) make all text smaller or larger in five steps. The setting is remembered. It changes the menus, lists, inspector and 3D labels, and the size of the components on the canvas.

When the canvas is zoomed out, component titles, port names and slider values are drawn larger than the zoom alone would make them, so a graph stays readable for longer.

### Moving around

- Mouse wheel zooms; right-drag, middle-drag or Space+drag pans; **F** zooms to fit.
- The **minimap** in the corner shows the whole graph, with the part in view as a blue rectangle. Drag the rectangle to move the view, or click anywhere on the minimap to jump there (and keep the button down to go on dragging).
- Drag on empty canvas to box-select. Shift-click adds to the selection.
- Components snap to a 10-pixel grid; hold Alt while dragging to move freely. Arrow keys nudge the selection.

### Editing

- Ctrl/Cmd+Z and Y undo and redo. Ctrl/Cmd+C, X, V copy, cut and paste; the clipboard also works between projects and browser tabs. Ctrl/Cmd+D duplicates.
- **Right-click** a component for preview on/off, enable/disable, rename, group, cluster, the list-matching rule, and alignment of several selected components. Double-click a component's title to rename it.
- **Groups** (Ctrl/Cmd+G) draw a labeled frame around components. Double-click the label to rename it; right-click the label to remove the group.
- **Notes** are free text on the canvas (`Note` in Params). Text between dollar signs is typeset as a formula: `Midspan moment $\frac{wL^2}{8}$`. Double-click such a note to edit it.
- **Clusters** pack a selection into one component with its own inputs and outputs (right-click → *Make cluster*). Wires crossing the selection boundary become the cluster's ports. A new cluster is also saved to *My clusters* in the component list, so it can be inserted into other projects. In the inspector a cluster can be renamed, saved again, or unpacked.

### States

| Appearance | Meaning |
|---|---|
| normal | solved |
| amber border, **!** | warning: it produced data, or is waiting for an input; hover the **!** to read why |
| red border, **!** | error: nothing was produced; the message says what to change |
| faded | disabled |
| italic gray name | preview off |
| pulsing blue border | being solved now |

### Input widgets

`Number Slider` (set the range in the inspector), `Boolean Toggle`, `Value List`, `Panel` (shows whatever is wired into it, or outputs the lines you type), `Graph Mapper`, `Color`.

The `Expression` component evaluates a formula typed as on a calculator, such as `5*w*L^4/(384*E*I)`. Every name in it becomes an input. The formula is shown typeset on the component and in the inspector, so a misplaced bracket is easy to spot.

### The inspector

Select one component to see its description, messages, settings, every input and output with type and unit, and an example. For inputs that are not wired you can type a constant here: numbers, text, `x, y, z` for points and vectors, and several values separated by semicolons for list inputs. The four small buttons next to each input (**F G S R**) flatten, graft, simplify or reverse the data arriving at that input.

## 3 Data trees

Every wire carries a **data tree**: a set of lists (branches), each with a path such as `{0;2}`. A single value is a tree with one branch holding one item. Trees keep related data together: dividing five curves gives five branches of points, one per curve.

### How a component runs

1. **Branches are paired by position.** If one input has five branches and another has one, the single branch is used with each of the five. The output keeps the paths of the input with the most branches.
2. **Items are matched inside each pair of branches** by the component's matching rule (right-click → Matching):
   - **Longest list** (default): the shorter list repeats its last item.
   - **Shortest list**: stops at the end of the shorter list.
   - **Cross reference**: every combination, with the first input varying slowest.
3. An input marked **list** receives the whole branch at once, and one marked **tree** receives everything.
4. A component that makes a list from single items (for example Divide Curve) puts each result in its own sub-branch `{path;i}`.

### Tree components

| Component | Effect |
|---|---|
| Flatten Tree | everything into one list `{0}` |
| Graft Tree | every item into its own branch |
| Simplify Tree | removes the part of the paths that all branches share |
| Reverse Tree Items | reverses each branch |
| Trim Tree | drops the last path index, merging siblings |
| Flip Matrix | swaps rows and columns: item *j* of branch *i* becomes item *i* of branch *j* |
| Tree Branch | one branch by its path |
| Path Mapper | rewrites paths, e.g. `{A;B}` → `{B;A}` or `{A;B}` → `{A}` |
| Merge | joins several streams; equal paths are concatenated |
| Tree Statistics | paths, lengths, branch count |

Two patterns cover most needs: **graft** one input to pair each of its items with all items of another input, and **flatten** before a component that should see everything as one list. `Assemble Model` flattens its inputs itself, so elements, supports and loads can arrive in any tree structure.

## 4 The structural workflow

Geometry → elements → supports and loads → model → analysis → results.

### Materials and sections

- `Material` offers typical steel, concrete, timber and aluminum values; `Custom Material` takes E, ν, G, density, strength and thermal expansion.
- Sections: rectangular, hollow rectangular, circular, tube, I, channel, angle and `Generic Section` (A, Iy, Iz, J). `Section Table` reads your own CSV table (`name, A, Iy, Iz, J`), which is how to bring in shapes from other standards. AISC shapes come from `AISC Shape` (see *Design aids* below).
- **Orientation**: local *x* runs along the member; local *z* is "up" (global Z made perpendicular to the member); for vertical members local *y* is global Y. `Iy` is the strong-axis value for a beam under gravity. Rotate a section with the *Angle* input of `Beam`, or give an *Up* vector. Turn on **Local axes** in the Result View to check.

### Elements

| Component | Element |
|---|---|
| Beam | frame element, six degrees of freedom per node. *Shear* off = Euler–Bernoulli, on = Timoshenko. *Size* splits members into shorter elements. Curves become straight chords. |
| Truss | axial-only bar. Mode 1 = tension-only, 2 = compression-only. |
| Cable | tension-only, with pretension and a slack factor; several segments let it sag in a nonlinear analysis. |
| End Releases | hinges at member ends: `pin` or `ry rz` releases both bending moments. |
| Rigid Offsets | connects member ends to their nodes through rigid arms (eccentric connections). |
| Shell | surface or mesh → shell elements. Quadrilaterals are more accurate than triangles. |
| Spring | linear spring between the two ends of a line: a stiffness for each of the three translations and three rotations, in global axes or (with *Local* on) in the axes of the line. The ends must be different nodes, so model a connection spring with a short gap. Drawn as a zigzag. |
| Point Mass | mass and optional rotational inertia at a node, for modal and dynamic analyses. Mass only: add a load for its weight. Drawn as a large dot. |
| Solid Box, Extrude Solid, Loft Solid, Solid Elements | solid elements (see *Solids* below). |
| Damper, Isolator, Gap or Hook, General Link | two-node links with their own laws (see *Yielding members, dampers and isolators* below). |
| Steel Fibers, RC Fibers, Custom Fibers | give frame elements a fiber section, so that they can yield in the nonlinear static and nonlinear time history analyses. |
| Plastic Hinges | lets the ends of frame elements yield in a Pushover Analysis: plastic moments (default Z·fy of the section), hardening after yield, and optional axial force–moment interaction. |

Every element has an **ID** (text). Loads use IDs to choose which members they act on, and section sizing groups members by ID.

### Supports

`Support` takes a point and conditions as text: `fixed`, `pinned`, or a list such as `ux uz ry`. A plane input rotates the support axes. `Support Displacement` imposes a settlement; `Spring Support` adds elastic springs. `Rigid Diaphragm` makes a floor rigid in its own plane; it goes to the Supports input of `Assemble Model` too.

Supports and point loads attach to the node **at their position**. If nothing is there (within the merge tolerance of `Assemble Model`), you get a warning naming the coordinates.

### Loads

| Component | Notes |
|---|---|
| Point Load | force and moment on a node |
| Line Load | on line elements; optional end value for a linear variation; global, local, or per unit projected length |
| Self Weight | from density and section, also of shells and solids; the vector is in multiples of *g* |
| Temperature Load | uniform change and gradients on line elements; uniform change in solids |
| Area Load | pressure on shells: normal, along a direction, or on plan (projected) |
| Mesh Load | pressure on a separate mesh, passed to the nearest nodes |
| Solid Face Load | pressure on a face of a solid body, found from one point near it |
| Mass Source | turns the downward loads of the named cases into mass for the dynamic analyses |
| Notional Loads | lateral companions of the gravity loads for the direct analysis method |
| ASCE 7 Seismic Load, ASCE 7 Wind Load | lateral forces on the floors of an assembled model |
| Add Loads | adds loads and combinations to a model that is already assembled |
| Tendon | prestress as equivalent loads |
| Load Combination | named, factored sum of load cases |

Each load has a **Case** name. Loads with the same name are solved together; combinations refer to the names.

### Model checks

`Assemble Model` and the analyses tell you, in plain language, about: supports or loads that touch no node; zero-length elements; degenerate shells; missing or non-positive section and material values; duplicate elements; parts of the model with no support; mechanisms (with the node and the direction that is free to move); and loads applied in a direction that no element stiffens.

### Analyses

| Component | What it does |
|---|---|
| Linear Static | all load cases with one factorization; combinations by superposition |
| Second-Order Analysis | P-Δ and P-δ through the geometric stiffness, iterated to convergence. Slack tension-only, compression-only and cable members are taken out for each load set. |
| Direct Analysis | second-order analysis with the reduced stiffness of AISC 360, Chapter C (see *Steel frames* below) |
| Buckling Analysis | load factors and shapes of elastic buckling for one load set. Members buckle in bending and sway only, unless *Warping and Twist* is on (see *Buckling with twist* below). |
| Member Buckling, Section Buckling, Plate Buckling Factor | one member with twist, a thin-walled section, a plate of shells (see *Buckling with twist* below) |
| Modal Analysis | natural frequencies and mode shapes (consistent or lumped mass) |
| Response Spectrum | modal response spectrum analysis, CQC or SRSS (see *Dynamics* below) |
| Time History | linear time history under a ground acceleration or a time-varying load case (see *Dynamics* below) |
| Pushover Analysis | nonlinear static analysis with plastic hinges: gravity first, then a lateral pattern pushed to a target displacement (see *Pushover* below) |
| Influence Line | the response to a load of 1 that moves along the structure (see *Influence lines* below) |
| Moving Load Envelope | the largest and smallest effect of vehicles that cross the structure (see *Moving loads* below) |
| Nonlinear Static, Nonlinear Time History | yielding members, dampers, isolators and gaps (see *Yielding members, dampers and isolators* below) |
| Staged Construction | a structure that is built and loaded in stages, with creep and shrinkage of concrete (see *Construction stages and creep* below) |
| Nonlinear Analysis | large displacements of cables, trusses and frames (frames: large rotations, small strains); load steps or arc-length. Give a *Monitor* point and a *Direction* (for example `uz`) to get the load–displacement path at that node as two lists, *Factors* and *Displacements*. Shells, solids and springs stay linear. |

Analyses run in a background worker, so the interface stays responsive. The status in the top bar shows what is being solved, with a **Cancel** link.

Second-order, buckling and nonlinear analyses divide members with an axial force into shorter elements by themselves, as many as the error asks for, and say so in *Info*. Your elements, IDs and result tables stay the same. Set a smaller `Size` yourself for members that bend through large rotations without compression (ten or more elements per member), and for Nonlinear Static and Nonlinear Time History, whose elements are not divided.

If Nonlinear Analysis cannot reach the full load, it turns red and names the load factor it reached. Its results are then marked *partial* in the 3D view, tables, charts and the report, and the design checks do not accept them.

A number that is not valid, for example from a division by zero, stops the analysis with a message that names the load, section, material or point where it arrives.

**Angles and other unsymmetric sections** move sideways as well when they are loaded along one leg. Moments and forces refer to the axes of the drawn section, not to its principal axes.

### Buckling with twist

A slender beam can buckle sideways and twist long before it yields, and an open column can twist instead of bending. Four components and one option find these elastic critical loads. They are **not design strengths**: use Steel Design or Steel Member Check for those.

**Member Buckling** works out one beam or column from typed data. Give the section, the spans and the loads, and say what each support holds:

| Word | Holds |
|---|---|
| `fork` | vertical and sideways movement and twist; ends stay free to rotate and to warp. The usual "simply supported" end |
| `fixed` | everything, warping included |
| `free` | nothing (tip of a cantilever) |
| `vertical`, `lateral`, `twist`, `minor`, `major`, `warping` | one movement each: up and down, sideways, twist, rotation in plan, rotation in the vertical plane, warping |

*Load Height* is 1 at the top flange, 0 at the shear center and −1 at the bottom flange. Braces have a position, a height, a type (sideways, twist or both) and a stiffness, where 0 means rigid. Connect sliders to the load height or the brace position and watch the beam in the 3D view: the surface is colored by how far each point moves, thin lines show where the beam was, and green marks the supports, blue the braces. The outputs are the critical load factor, Mcr, the axial force at buckling, the equivalent Cb and the kind of mode in words. *Table* and *Report* compare with the elastic Mcr of AISC 360-22, F2, for I-shapes in bending. That equation takes the load at the shear center.

**Member Buckling From Result** does the same for a member of a solved model. Give the member ID and the load case. The moments about both axes, the axial force and the loads come from the analysis; you say what the ends and the joints with other members hold, and where braces are.

**Warping and Twist** in Buckling Analysis searches the whole model for these modes. Members need not be subdivided. *Load Height* is 1 at the top flange, 0 at the shear center, −1 at the bottom flange; on a standing member 1 is the side that the load pushes on. A load on a joint acts on the member that takes it up; the result names it, and warns where several members share the load. *Warping Ends* says whether ends that do not run on in line are free to warp (0, the safe choice), held at fixed supports (1) or held everywhere (2). The view draws the members with their true sections, twisted. The label of each mode says what it is and in which member. Sections need a known warping constant: AISC shapes, I, channel, angle, hollow, round and rectangular sections, and Thin-Walled Section. For a Generic Section type `Cw`; without it the analysis stops if such a member twists in the first mode.

**What the messages mean**

| Message | What to do |
|---|---|
| Lateral-torsional buckling does not occur | The member bends about its weaker axis, or is a square or round tube. Check yielding instead |
| Mcr exceeds the yield moment; Yielding comes first (in *Info*) | The elastic load is not reached. Use the member checks for the strength |
| The deflections before buckling change the geometry | Shallow arches, domes and trusses snap through earlier. Use Nonlinear Analysis with *Arc Length* |
| Curved shells in compression govern | Real shells fail far below this load. Take a knockdown factor from a design rule or tests |
| Loads would also twist the member before it buckles | The load does not pass through the shear center, as in a channel loaded at the web. That torsion is not included |
| The brace holds the flange in tension | It helps little. Hold the compressed flange or the twist |

**Thin-Walled Section** makes sections from plates: lipped channels, Z, unequal I, tees, angles, hats, hollow sections, or your own list of plates as `y1 z1 y2 z2 t`, one per line. It gives the warping constant and the shear center. Corners are sharp; for a rolled shape with fillets type `J` and `Cw` from a table.

**Section Buckling** finds local, distortional and global buckling of such a section under axial force and bending. The curve shows the load factor for every half-wavelength; its low points are marked and named. Multiply your forces by the factor to get the elastic critical ones, for example for the direct strength method.

**Plate Buckling Factor** turns the buckling result of a flat plate of shells into the critical stress and the coefficient k. Use 16 or more elements across the width. Curved shells are refused.

Templates: *Beam with a brace*, *Cantilever that twists*, *Tee column*, *Plate buckling* and *Cold-formed section*.

### Dynamics

Mass comes from material densities, **Point Mass** components and a **Mass Source**, which turns the downward loads of named cases into mass. If one of these cases contains Self Weight, turn off *Include Self*.

**Response Spectrum** uses the ASCE 7-16 two-period spectrum from *SDS*, *SD1* and *TL*, or a table you give in *Spectrum* (period in s and Sa in g, one pair per line; use this for the ASCE 7-22 multi-period spectrum or a site-specific one). Choose the *Direction*, the number of *Modes*, *CQC* or *SRSS*, and a *Scale* on Sa (for example Ie/R). The *Table* output (connect a Panel) lists every mode with its period, participation factor, effective mass, its share of the total mass, Sa and its base shear. The first case of the result is the combination: absolute values of each quantity, so the view shows diagrams and reactions but no deformed shape; each mode is also a case with its signed response.

**Time History** integrates the equations of motion with Newmark's average acceleration method. *Record* is a table of time (s) and value, one pair per line. With *Input* `ground` the value is a ground acceleration in g in the given *Direction*; otherwise *Input* names a load case or combination that the record scales. *Damping* is the Rayleigh damping ratio, at two periods that you can give (by default the two modes that respond most to the input). Give a *Monitor* point to record its displacement. The outputs *Time*, *Displacement* and *Base Shear* go straight into a **Plot**. In the view, the *Frame* slider shows the moment of the peak response (0) and the stored frames; **Animate** plays them.

Both are linear analyses and are not code-compliant seismic design checks. Settlements of supports do not enter. Example: *Seismic response of a three-storey frame*.

### Buildings: seismic and wind loads

1. Give floors: **Rigid Diaphragm** (levels) → *Supports* of Assemble Model. Give mass: **Mass Source** (cases and factors) → *Loads*.
2. Lateral loads need the masses, so they come after the model: Assemble Model → **ASCE 7 Seismic Load** or **ASCE 7 Wind Load** → **Add Loads** (with the same model) → analysis. Combinations that contain the new cases also go into Add Loads. **ASCE 7-16 Site Coefficients** gives *SDS* and *SD1* from the mapped values.
3. For both signs of accidental torsion give two eccentricities (0.05, −0.05) and two case names (Ex+, Ex−) as lists. One name for both is an error.
4. Response spectrum: run it once with *Scale* = Ie/R, feed its *Base Shear* and the *V* of ASCE 7 Seismic Load into **Spectrum Scale Factor**, and use its output in a second Response Spectrum. For accidental torsion use *Shift X* and *Shift Y* of the Mass Source.
5. **Story Results** gives drift, shear, overturning moment, stiffness and the stability coefficient of every story, from static, second-order, spectrum and time history results. *Cd* and *Ie* give design drifts; *Risk Category* takes the limit from Table 12.12-1. For a time history set *Frames* to the number of steps to catch every peak.

Not every rule of ASCE 7 is covered; the theory manual (Section 16.5) lists what is left out and which constants could not be confirmed. Example: *Five-story building: seismic forces and story drift*.

### Steel frames

Loads and combinations → **Notional Loads** → Assemble Model → **Direct Analysis** → **Steel Design**. Sections must come from *AISC Shape* or *Built-up I Section*.

- Without settings, every member is unbraced over its full length with K = 1. Draw a member that no joint braces as one line, or read the messages about members drawn in pieces. **Steel Member Settings** gives brace points (0.5 is midspan), lengths, Cb, Fu and Ae for rupture, or Section E5 for angles.
- Connect the *Result* output of Steel Design to a Result View with utilization colors, and *Table* and *Calculations* to Panels. With names in the *Shapes* input, every ID gets the lightest passing shape.
- Use Direct Analysis for design forces, and Linear Static or Second-Order Analysis for deflections and drift. Members with an axial force are divided into shorter elements automatically.

Connections, torsion of open sections and serviceability are not checked. Example: *Steel frame with all members checked*.

### Concrete frames

**Beam Reinforcement** and **Column Reinforcement** describe the bars for each ID. **Concrete Design** checks every beam and column by ACI 318-19 and lists the steel that the beams need. A *Linear Static* result is magnified as for a nonsway frame. For sway frames put **Stiffness Modifiers** (0.35 for beams, 0.70 for columns) on the model and use *Second-Order Analysis*. The program does not decide whether a frame is nonsway. To see worked columns and beams, open the benchmarks B80 to B84.

### Any concrete section, and composite beams

For one cross-section no model is needed. Connect any section (Tee, Double Tee, Precast, Circular, Custom …) to **Reinforced Section** and write the bars, one row per line:

- `bottom 4 #8 cover 1.5 in` or `bottom 4 Ø25 mm cover 40 mm` (clear cover), `top 2 #5 at 60 mm` (to the bar centers)
- `around 8 #9 cover 1.5 in`, `around 3x4 #9 cover 1.5 in` (along width x depth of a rectangle)
- `point 0 60 mm #8` (from the vertical axis, above the bottom)
- strands: `6 x 0.5 in at 2 in` (number, diameter, height above the bottom); unbonded tendons: `6 x 0.5 in unbonded at 3 in`, with *Span/Depth* and the stress after losses in *Effective Stress*

Give a flange its effective width (ACI 318-19, 6.3.2): the whole width counts. The Inspector draws the section with its bars. Steel that overlaps is refused, and close bars or a thin cover give a warning. Then connect what you need: **Section Strength** (φMn in four directions, with every step), **Interaction Diagram** (axial force and bending about both axes), **Cracked Section** (service stresses, Icr, Ie, bar spacing) and **Section Moment–Curvature**. Connect *Report* or *Table* to a Panel. For a pretensioned beam leave *Effective Stress* at 0 and put **Prestressed Beam** behind Reinforced Section: it calculates the losses, checks the stresses and gives the camber, and its *Section* output goes on to the strength.

**Composite Steel Beam** takes an AISC shape with a concrete slab, on deck or solid, by AISC 360-22. Give *Vu* to compare the shear with the strength of the steel web, and *Wet Moment* to check the steel beam alone before the concrete has hardened; without it that check is left out, and the report says so.

More checks for the same Reinforced Section:

- **Section Shear**: write the stirrups as `#4 2 legs at 8 in` (size, legs across the shear, spacing) and give *Vu*. The output *Spacing* is the largest spacing that is allowed for this shear. With strands also give *Mu* of the same place, and *End Distance* near the end of the beam. *Detailed* uses Vci and Vcw.
- **Section Torsion**: closed stirrups, *Tu* and *Vu* together. Switch *Compatibility* on when the torsion can redistribute to other members. For a T- or L-section give the size of the stirrup in the web. The longitudinal steel it asks for comes on top of that for bending.
- **Slender Column**: *Pu*, the length, and the moments at both ends as in a moment diagram; two values of the same sign mean single curvature. For a sway frame switch *Sway* on, put the moments of the side loads into *My Sway* or *Mz Sway*, and give *k Sway* with *Q*, or with *Sum Pu* and *Sum Pc*.
- **Bar Development**: development length of a bar, straight, with a hook, and in compression, and the lap splice. It needs no section.

A red or yellow component tells in plain words which rule is not kept; the same text stands under the report. Two templates show the chain: *Concrete T-section*, and *Concrete beam: bending, shear and deflection*, a simple span from the loads to stirrups, crack control and deflection. What is not covered is listed in the theory manual, Section 16.8.

### Steel connections

The tab *Connections* has one component for each joint. All of them give the largest ratio, a table of every limit state with its steps, and a drawing to scale. Connect *Drawing* and *Report* to Panels; the Inspector shows the drawing too, and the calculation report prints both.

1. Type the forces, or connect **Design Forces** to a result. It lists the forces at both ends of a member, or at one support, for all combinations. If several members have the ID, as after an import, all of them are in the list, unless *Number* picks one. A member drawn in pieces counts as one. Every joint with another element counts as an end, because the drawing does not say which member is cut there. For a girder past its secondary beams or a column past the floors turn on *Through*: then only the outer ends count, with a warning if the forces at a joint are larger. The connection shows the worst one and names it.
2. Choose bolts by a text such as `3/4 in A325-N`, `M20 A325-X` or `M20 8.8-N` (N: threads in the shear plane). Method 1 is ASD, Edition 1 is AISC 360-16.
3. Read the messages. A rule that is broken, such as a small edge distance, makes the check fail even when the strength is enough. *Not complete* means that something these forces need was not checked, for example because the thickness of the support, an edge distance or the embedment of the anchors is missing: the result is then never OK, and the message says what to give.
4. Mind the signs: a pull with a minus sign is a push, and upward forces count as much as downward ones. In **Base Plate**, *Method* 1 (ASD) checks the steel of the rods only; the concrete around them needs LRFD combinations.

Components: **Bolt Group** (eccentric, out of plane, slip, bearing and tearout), **Weld Group**, **Shear Tab**, **Double Angle**, **Flange Plate Moment Connection**, **Concentrated Forces** (web and flange of a column under the forces of a beam, stiffeners and doublers), **Brace Gusset**, **Base Plate** and **Anchor Group**. The templates *Shear tab* and *Base plate* are ready to use, in SI and US units.

### Foundations

- **Spread Footing** checks one footing or finds its size: leave the length, the width or the thickness at 0, and it finds the smallest one that passes every check. *Kind* tells for each case whether it is a service case (soil) or a strength case (concrete). With the default, 2, one load counts as service, and 1.5 times that load as strength.
- **Design All Supports** sizes a footing, or checks a base plate, for every support of a solved model over all combinations. Nodal cannot know which combinations are service and which are strength: connect the *Names* of two **ASCE 7 Combinations** components (ASD and LRFD), or type names, where `S*` means all that begin with S. Template: *Footings under a frame*.
- **Soil Springs** puts a mat of shells or a strip of beams on the ground. Use its two outputs for *Assemble Model* in place of the elements. **Soil Pressure** shows pressure, settlement and the part that lifts off. The soil can pull only when *One Way* is off. Template: *Strip footing on soil springs*.
- **Punching Shear** is for slabs and mats at a column, with edges, openings, moments and studs. **Retaining Wall** checks stability and reinforcement. **Bearing Capacity** gives the allowable pressure (gross: with the weight of the footing and the soil above it in the load) and the settlement from soil values; *Method* 1 is Hansen's paper of 1970, 4 the form of EM 1110-1-1905.

The checks are for preliminary design and teaching. Soil values belong to a geotechnical report. What is not covered stands on each calculation sheet and in Section 16.8 of the theory manual.

### Pushover

1. Pass the frame elements that may yield through **Plastic Hinges**. The plastic moments default to Z·fy (Z is known for the parametric sections, AISC shapes, and Generic Sections where you give Zy and Zz); give *Mp y* and *Mp z* otherwise. *Hardening* is the stiffness of a hinge after yield (0 = elastic–perfectly plastic). *Interaction* reduces the plastic moment for the axial force: 1 for wide-flange shapes bent about the strong axis, 2 for solid rectangles.
2. In **Pushover Analysis**, give the *Gravity* load set (applied first, optional), the *Pattern* (`uniform`, `triangular`, `mode`, or the name of a load case or combination), the *Direction* (`x`, `-x`, `y`, …), the *Control* point (usually at the roof) and the *Target* displacement. The mass patterns need mass: material density or Point Masses. With them the load factor is the base shear.
3. Connect a **Result View** and move the **Step** slider in the results bar: plastic hinges are drawn as red dots numbered in the order they formed (grey once a hinge unloads). **Animate** grows the deformation from zero to the chosen step, with the hinges appearing as they form.
4. **Capacity Curve** draws base shear against control displacement on the component, and gives the steps as a table (connect a Panel), as CSV text and as lists. The inspector's result tables have *Pushover steps* and *Plastic hinges*, with CSV export.

The analysis stops at the target, at a mechanism, or when the tangent stiffness falls to *Min Stiffness* times the initial (0 by default; with *P-Delta* on, a negative value follows the falling branch). Members need nodes where hinges are expected: hinges form at element ends, so split beams with *Size*. This is nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation; the theory manual (Sections 8.2 and 16.6) lists what it leaves out. Example: *Pushover of a two-storey steel frame*.

### Influence lines

**Influence Line** shows how one response changes while a load of 1 moves along the structure. Connect the *Model* (its own loads are not used), choose the *Response* and give the *Point* where it is read.

- **Response**: `moment`, `shear`, `axial`, `reaction` (vertical) or `deflection` (vertical). For anything else use an exact name: `N`, `Vy`, `Vz`, `T`, `My`, `Mz`; `reaction x`, `reaction my`, …; `ux`, `uy`, `uz`, `rx`, `ry`, `rz`.
- **Point**: any point on a member, or a support for a reaction. Where members meet, the section is just after the point in the direction of travel, so at a support give a point slightly to the left to get the section on its left.
- **Path**: the ID of the members the load moves along, for example `deck`. Leave it empty if all members form one line. The path starts at the end with the smaller X.
- **Direction** is the direction of the load, downward by default.

The line is drawn on the component and on the structure in the 3D view, with positive values above the path. *Max*, *Min* and their positions, the areas above and below zero, and a table are outputs. Multiply an ordinate by the weight of a wheel, or an area by a uniform load, to get the effect of that load. Signs are those of the member diagrams. On truss members the load is shared by the two joints of the bar, so the line is straight between joints. The structure is taken as linear. Example: *Influence lines of a two-span girder*.

### Moving loads

**Vehicle** → **Moving Load Envelope**, together with the model. The vehicle is HL-93 (or its truck, tandem, deflection rule or fatigue truck by AASHTO LRFD) or your own axles. *Response* is moment, shear, axial force, reaction or deflection. *Path* holds the IDs of the members the vehicle runs along, *Members* those where the response is read.

- The chart shows both envelopes; the table gives the governing vehicle, the position of its front axle and its direction. The positions are exact, not the best of a number of steps.
- The *Model* output has the load cases "LL max" and "LL min". Connect it to Linear Static to see the governing positions.
- **Vehicle Position** puts the axles at the position of a slider.
- The factor on the live load is Lanes × Presence × Distribution, all 1 by default. The approximate AASHTO distribution factors already contain the multiple presence factor.
- Combine the envelope with dead load yourself.

Example: *Three-span bridge girder under HL-93*.

### Prestress

Beam → **Tendon**, then connect both **Elements** and **Loads** to Assemble Model. Eccentricities are positive below the axis; without *Positions* they are evenly spaced. For two spans give, for example, start, low point, pier, low point, end. Friction, anchorage slip, elastic shortening and a lump sum for the long-term losses are included.

**Secondary Prestress** splits a result into primary and secondary parts. **Fiber Stresses** gives top and bottom stresses for a case or combination. Use the tendon loads in Linear Static: second-order, buckling and other analyses with geometric stiffness refuse them. To see a two-span girder, open the benchmark B94.

### Yielding members, dampers and isolators

1. Give frame elements a fiber section: **Steel Fibers** (from the member's own section and material), **RC Fibers** (rectangle or circle, cover, bars, hoops; more rows of bars in *Layers*, *Anchorage* for bars that slip in a footing, with *Slip Law* 1 for slip that grows with the bar stress, and *Bar Strength* for a yield plateau and curved hardening) or **Custom Fibers**. Look at it with **Moment–Curvature**.
2. Add **Damper**, **Isolator**, **Gap or Hook** or **General Link** along short lines or diagonals. An isolator goes from its bottom to its top.
3. **Nonlinear Static** takes a gravity case, a pattern, a control point, and targets such as 20, −20, 40, −40.
4. **Nonlinear Time History** takes a gravity case, ground motions in g for X, Y and Z, and a damping ratio. For isolated buildings give both damping periods. **Synthetic Ground Motion** makes a motion for teaching and testing; it is not a recorded earthquake.
5. **Nonlinear Plot** draws the loops of links, the moment–curvature of the most strained sections, and the energies. Result View, tables and the animation work as for the linear time history.

One element per member is enough for the spread of yielding between its ends; use two or more under strong member loads or for P-δ. Law 0 (bilinear) is several times faster than the curved law. Run again with half the time step before trusting a result. Nonlinear results depend on modeling choices. These analyses are for research and teaching; **Help → Compared with experiments** shows how far they are from sixteen laboratory tests. Example: *Steel frame with and without viscous dampers*.

### Solids

**Solid Box** makes a block of hexahedra, from a size or between eight corner points. **Extrude Solid** sweeps a mesh along a vector or a curve, **Loft Solid** fills the space between two meshes with the same faces, and **Solid Elements** takes corner points. Blocks that touch need matching divisions, so that their nodes coincide.

- **Solid Face** finds the nodes of a face from one point near it: connect its points to Support. **Solid Face Load** puts a pressure on a face found in the same way.
- Every analysis except pushover accepts solids; in the nonlinear analyses they stay linear, except in *Elastic-Plastic Solids*, where they yield.
- In the Result View, choose a stress under *Contour*, and click an element to read its values. **Solid Results** gives the stresses as lists, Result Table 20 as a table.
- A beam that ends on a solid is hinged there. Join it with **Connect To Solid** (see below), or continue it into the solid along at least one element edge, with its nodes on nodes of the solid.

Example: *Concrete corbel in solid elements*.

### Solid parts of any shape

For a bracket, a plate with holes, a pipe or a part from a file. Templates: *Plate with a hole in tension*, *Bracket with two bolt holes*, *Thick pipe under pressure*, *Beam with a web opening in solids*.

1. **Make the body.** Box, Cylinder, Sphere, Cone, Extrude and **Revolve Solid** (turns a profile about an axis) give shapes; Solid Union, Solid Difference and Solid Intersection combine them. **Member Solid** draws out any section along a line, for openings and copes in a beam. A mesh from a file works too, if it is closed. **Check Solid Surface** says whether a surface can be used and shows the open edges and other faults in the view.
2. **Mesh Solid** fills it with elements. Leave *Size* at 0 for a first run. *Curve Size* and *Refine At* make the elements smaller where the stress matters, *Through* sets the number of elements over the thickness of thin parts. Connect *Quality* to a Panel to read the number of elements, the volume and the shape of the elements.
3. **Pick Solid Faces** finds the faces for supports and loads: by a point on the face, a plane, a direction or a box. The picked faces are drawn in the view.
4. **Support On Faces**, **Pressure On Faces** and **Force On Faces** use them. Conditions `normal` is a plane of symmetry or a smooth bearing: cut the body in half and hold the cut. Force On Faces spreads a total force and moment; give a *Point* away from the faces for a load with a lever arm.
5. Connect the elements, supports and loads to **Assemble Model** and run any analysis. **Connect To Solid** joins the end of a beam to picked faces, **Connect Shell To Solid** the edge of a shell. Their output goes to *Supports* of Assemble Model. A reference point with Connect To Solid of type `rigid` can carry a support.

Reading the results:

- **Solid Summary** gives the largest stresses and where they are, loads against reactions, the estimated error and a better element size. It warns when the largest stress sits at a sharp inner corner or a support, where its value means nothing.
- In the Result View choose a stress under *Contour*. *Section Cut* opens the body and shows the stress on the cut. The largest value is marked.
- **Stress Along Line** gives a stress between two points as a list and a table, for example across a wall, with its mean and bending part.
- At the default size the largest stress at a hole can be several percent off. Run again with a smaller *Curve Size* before you rely on it.

**Loads beyond yield.** **Elastic-Plastic Solids** raises the load in steps, with the *Strength* of the material as yield stress. It gives the factor of first yield, the curve of load over displacement and, under the contour *Equivalent plastic strain*, the zone that has yielded. If the load cannot be carried, the component turns red and gives the limit load factor; the results are then those at the limit load.

**Large models.** Up to 60,000 equations are solved directly, larger models by iteration, which needs less memory. 94,000 elements took half a minute on a small machine, outside the browser. **Solid Solver** sets the method. In the browser it is better to stay below 60,000 elements, and on a phone far below.

### Construction stages and creep

Model the complete structure, including props and temporary supports, and give the parts IDs by stage. One **Construction Stage** per stage says what is placed (IDs; `S1*` stands for all that begin with S1), taken away, loaded ("DL", "0.5 LL") and supported, how many days it lasts and how old the concrete is. Connect the stages in order to **Staged Construction**.

- A load case stays on until it is taken off, and self-weight acts on new elements at once. Supports act as soon as something stands on them, except those named in *Supports On*.
- In the results bar, the *Stage* slider steps through the stored moments and **Animate** plays them. The case names, such as `2 Joint, end (day 60)`, select a moment in the result components.
- For creep and shrinkage, pass the concrete through **Concrete Creep ACI 209** or **Concrete Creep EN 1992** before it goes to Beam. **Creep Curve** shows the creep coefficient, shrinkage and modulus that the law gives for a section. Shells and solids do not creep.

Example: *Bridge girder built in stages, with creep*.

### Load rating of bridges (beta)

Open **Bridge Rating** in the ribbon, or add `?bridge` to the address.

1. **Find the bridge.** Type its river or road and the state, coordinates, a map link, or its number in the US National Bridge Inventory. Nodal shows what it found, with coordinates and a map, and asks whether it is the right one. For any other bridge choose *Enter by hand*.
2. **Check the inputs.** They are listed in three groups: given by you, from the public record, and by fixed rules. Each says why it has its value. Type over any of them; say whether the value comes from plans or a measurement.
3. **Read the rating.** HS20 by load factors (LFR) or HL-93 by load and resistance factors (LRFR). Select a check to see its formulas with their numbers and sources.
4. **Report**, **Save to share** (an ordinary Nodal file; whoever opens it gets the same bridge and the same rating), or **Open on the canvas**, where every step is a component.

**The section has to be known.** The public record does not hold the bars, the strands or the size of the girders, and Nodal does not guess them. Enter the girder by its name (W36X150, AASHTO III) or its plates, or the depth and the bars, from plans or a measurement. Until then the page shows the bridge with a trial section, its official rating on record, and no rating of its own. The four examples at the top have every input.

Other values that are not known, such as the spacing or the strength of the concrete, start with the usual ones of the time. They are listed first. Change any of them, and the model and the rating are made again at once. Until all are given, the result says *Partly assumed* and names them. It is not for posting, permits or deciding whether a vehicle may cross.

Warnings from the public record come first: a closed bridge, a load limit, or a part in poor condition. Nodal cannot see damage.

**On the canvas or with Claude**: insert the template *Bridge rating* and write the bridge into *Find Bridge*. Then every step is a component: *Bridge Inputs*, *Load Effects*, *Capacity* and *Rating Factor*, with its formulas. To build it yourself, start with *Find Bridge* for a US bridge ("Dyer Road, Big Blue River, Kansas"), or with *Bridge Record* for any other. *Find Bridge* reads the public record the same way every time and keeps it in the file. The same Rating ID means the same inputs, the same rules and the same numbers.

**Heavy Truck** makes an HS20 truck heavier at its worst place until the concrete crushes or the load falls. It shows what is left above the rating; it is not a rating.

Covered: concrete slabs, concrete T-beams, and prestressed or steel girders with a concrete deck, simple or continuous. Not covered: box beams, trusses, arches, frames, culverts, timber, the deck itself, bearings and foundations.

## 5 Results

### What is drawn

A structure passes through several components: curves, elements, the assembled model, the analysis result and the Result View. Only the **last** of these that is on the canvas is drawn, so the model is never drawn underneath its own result. A component that is hidden for this reason says so in the inspector, and its *Preview in 3D* box is empty; tick the box to draw it as well, or just select that one component to see it highlighted. Switching off the preview of a Result View hides the whole chain.

A model that lies in the vertical X–Z plane (a beam, a plane truss or frame) opens in the **Front** view, where loads and diagrams are seen square-on. Everything else opens in the 3D view. The buttons at the top of the 3D view switch between them.

**Fit** brings everything that is drawn into view, clear of the toolbar, the notes and the legend. Double-clicking the 3D view, or pressing **F** while it has the focus, does the same. With **Auto-fit** on (the default), the view fits again whenever the model outgrows it, for example when a slider makes the span longer. With Auto-fit off, the view follows the model only until you turn, pan or zoom it yourself.

When a Result View is drawn, a second bar holds the load case, the diagram and one button for each thing the picture can show: the deflected shape, loads, reactions, values, node numbers, sections and animation. A tinted button is on. Hover over a button to read what it does; on a wide view the names are written out.

The display list at the right has four styles. **Realistic** (the default) draws members as solids with their real cross-sections, colored by material, with soft shadows on the ground. **Lines** draws members as bold lines, which is faster for very large models and closer to a textbook sketch. **Wireframe** and **See-through** are for looking inside solids and shells.

### Reading the picture

- **Members** are drawn in their undeformed position, as solids with their cross-section (Realistic) or as bold lines (Lines). A member that is split into several elements is drawn as one piece.
- **The deflected shape** is a dashed blue line, drawn over the members so that it is never hidden. The scale factor is given in the note at the bottom of the view. Shell results keep the deformed, colored surface, with the undeformed mesh as faint lines.
- **Force diagrams** are filled bands: blue where the value is positive, red where it is negative, split at the zero crossings. They are drawn over the members, so a diagram is readable in the Realistic display without switching to See-through. Values are written at member ends and at peaks, and the largest value has a frame. Where two values would overlap, the larger one is kept.
- **Axial force in truss and cable members** is shown by the member itself: blue for tension, red for compression, heavier for a larger force, with the value at mid-length.
- **Supports** are green solids, sized so that a deep member never hides them:
  - *fixed*: a block against the end of the member (a wall behind a beam, a footing under a column) with ground hatching behind it;
  - *pinned*: a pyramid under the node, standing on a plate with hatching;
  - *roller*: the same pyramid on two rollers, which lie across the direction the node is free to move in;
  - *spring*: a zigzag down to a plate;
  - a node held only sideways has a short bar along each held direction.
- **Loads** are orange arrows with solid heads. A distributed load is a row of arrows joined by a line, with a light band down to the member; with solid members the arrows end on the member's surface. A point load that comes in along a member, such as a load on the bottom chord under a vertical, is drawn hanging from the joint, so that the member does not hide it. An applied moment is an arc with an arrowhead. Equal loads on many nodes or members are labelled once.
- **Reactions** are purple and drawn as components in global axes, as in the tables: one arrow for each of X, Y and Z with its value, clear of the support symbol, and one arc for each moment axis. Components below 1/1000 of the largest reaction are left out of the picture. With more than 24 supports only the largest component at each support has its value written.
- **Node numbers** (the **Nodes** button, off by default) are small blue tags next to the nodes, counted from 1. They are the same numbers as in the result tables and the node inspector. Each tag sits on the side of its node away from the members, so it does not cover them; where tags would overlap load or reaction values, the values win. Models with more than 400 nodes are not numbered.

### Quick controls

The second row of buttons in the 3D view changes the Result View directly: load case or mode, member diagram, shell contour, and what to show (deformed shape, loads, reactions, values, node numbers, sections, animation). If a result is on screen but there is no Result View yet, that row offers to add one.

### Components and tables

- **Result View** draws a result in 3D. In its inspector: load case or mode, deformed shape with scale (−1 = automatic) and animation, undeformed overlay, member diagrams (N, Vy, Vz, T, My, Mz) drawn on the member with end and extreme values, shell contours (displacements, membrane forces, moments, principal and von Mises stresses at the top, middle or bottom surface), principal directions, reactions, loads, supports, utilization colors (the ratios of a design component where the result comes from one), section shapes and local axes. Animated members, dampers and isolators move as solids. The result of a staged construction has a *Stage* slider.
- **Click** a node, member or shell in the 3D view to read all its values in the inspector.
- **Result tables** (inspector of any analysis or Result View): nodal displacements, reactions, member forces, shell results; click a column to sort, type to filter, **CSV** to export.
- Every result reports an **equilibrium check** (sum of reactions against sum of applied loads) and the solver statistics.
- Result components feed numbers back into the graph: `Nodal Displacements`, `Displacement At Point`, `Reactions`, `Member Forces`, `Axial Forces`, `Utilization`, `Shell Results`, `Solid Results`, `Story Results`, `Modes`, `Deformed Geometry`, `Result Table`.

**Sign conventions**: N is positive in tension. My is positive for sagging (tension on the −z side); moment diagrams are drawn on the tension side. Shell moments are positive when the top (+z) surface is in tension. Details are in the theory manual.

## 6 Optimization

### Compare Designs

Solves every combination of a few inputs, checks each design against your limits, and shows all of them in a plot and a table. The quickest start is the example *Which frame is lightest?* (**Examples → Optimization**).

1. Build a model that works, with sliders or value lists for what should change, for example the bay width and the shapes.
2. Add `Compare Designs` (**Tools → Optimization**) and press **Set up and run** on it. The panel opens over the canvas, beside the 3D view.
3. **Vary**: pick the inputs and write their values, such as `6, 8, 10` or `6 to 12 step 2`. A list with nothing written uses all its entries.
4. **Measure**: pick the numbers that count, such as mass, drift ratio or strength ratio, with a limit (at most or at least). When an output has several values, such as the drift of every story, the governing one is used. Choose which measure should be lowest or highest.
5. Press **Run**. The designs appear as they are solved, on all processor cores in use. **Stop** keeps what is there.

Filled dots meet every limit, hollow ones do not. The line joins the best design at each value. Click a dot or a row and the model becomes that design; Ctrl/Cmd+Z takes it back. Both axes can be changed, and **Save as CSV** writes all designs to a file. When you change the model afterwards, the panel says that the comparison is out of date.

**Several systems** (a moment frame and a braced frame, say) can be compared at once. Put them on the same canvas, let them share the sliders, give each its own Assemble Model and analysis, and choose *Add another system* in the panel. When the span varies, compare the mass per floor area: total mass always favors the smallest building.

At most 6 inputs, 6 measures, 6 systems and 5,000 combinations. The comparison is as good as the checks in it: it knows nothing of connections, foundations, cost or anything else that is not measured.

**With Claude**: ask in your own words, for example "try bays of 6 to 12 m with these shapes and show me the lightest that meets drift". Claude sets up the comparison, runs it and reads the result.

### Evolutionary Optimizer

1. Build a graph that ends in one number to minimize, the **fitness**. Combine a goal and constraints with an `Expression`, for example `m + 2000 * max(0, d - lim)` for weight plus a penalty when the deflection exceeds a limit.
2. Add `Evolutionary Optimizer` and wire the fitness into it.
3. Select it. In the inspector tick the sliders it may change, set population and generations, and press **Run optimization**.

The convergence plot updates live. When it finishes, the sliders hold the best design, and the *Best designs* table lets you reinstate any of the top designs with **Use**. Ctrl/Cmd+Z returns to the design you had before. The method is a genetic algorithm with an optional local search; it is a heuristic and does not guarantee the global optimum.

### Section Sizing

Give `Section Sizing` a model and a list of candidate sections. Members are grouped by element ID; each group gets the lightest candidate that keeps the simplified stress utilization at or below the target, and the analysis repeats until the choice settles. It reports the mass, the largest utilization and a log. It is based on stress only and does not check member buckling.

## 7 Form-finding

- **Force Density**: lines, anchors and a force density per line (force/length). One linear solve gives the equilibrium shape. Good for cable nets: start from a mesh on the boundary shape, use its edges as lines and its boundary points as anchors.
- **Dynamic Relaxation**: lines act as elastic springs with a rest length (a factor of the drawn length, or target lengths), under loads on the nodes. Use a rest factor below 1 to pretension a net, or above 1 with an upward load to "hang" a gridshell upside down.

Both output the relaxed lines, the node positions and the line forces. Feed the lines into `Beam`, `Truss` or `Cable` to analyze the found shape (see the gridshell example).

## 8 Files and formats

- **Projects** are `.nodal` files (JSON with a schema version). *File → Save* downloads one; *File → Open* reads one.
- **Autosave** keeps your work in this browser (IndexedDB) as you go: about a second after each change, and again when you switch tabs or close the page. The canvas view, the window layout and the AI Assistant's conversation are kept too. The toolbar shows *Saving…* and *Saved*. On your next visit the work comes back with the note "Restored your last session"; its **Undo** opens the start page instead. **File → Clear autosave** deletes the stored copy (the open work stays). Autosave is a safety net: *File → Save* is still the way to keep a project. Keys are never part of the autosave.
- **Import a model**: *File → Import a model*, *Import* on the start screen, *Import a model* under **New** and **More** on a phone, or drop the file on the page. IFC, DXF, STL, OBJ, 3DM and CSV. See [Import a model](#import-a-model). The `Geometry From File` component also loads STL, OBJ, DXF, 3DM and CSV points as loose geometry, in the unit of the file.
- **Export** the geometry shown in the 3D view as STL, OBJ, glTF, 3DM or DXF; the data of the selected component as CSV; the 3D view as PNG or SVG; the canvas as PNG or SVG.
- **OpenSees**: *File → Export structural model → OpenSees script (.py)*, or **More → Export to OpenSees** on a phone, writes the model of the selected Assemble Model component (or of the only one) as a Python script. Run it with `pip install openseespy` and `python nodal-opensees.py`. It solves every load case and combination and six modes, and writes the results to `nodal-opensees.json` in Nodal's axes and signs. Units are N, m, kg, s. Members are elastic in the script. Solid elements cannot be written; the export stops and says so.
- **Calculation report**: *File → Calculation report (PDF)*, or **More** on a phone. See below.
- **STEP and IGES** are not available in this version (they need a B-rep kernel).

### Import a model

The import window shows the file in 3D before anything is added: the number of members, their lengths, the overall size, what was assumed and what is left out, with the reason. Warnings and the list *Not imported* stand first, and a line beside **Add to canvas** counts them; click it to go there. Every choice is applied at once. **Add to canvas** then creates ordinary components below your model: for each group a list of start points, a list of end points, a Line, a section, a material and a Beam, and one Assemble Model. Your own components are not touched, and one undo step removes the import. The file is read in your browser; nothing is uploaded.

| File | What is read |
|---|---|
| **IFC** (IFC2x3, IFC4) | Beams, columns, members and piles with their axis, section, material and rotation; slabs, walls and plates as shells in the middle of their thickness; footings (left out at first). If the file has a structural analysis model, that one is used: members, surfaces, supports, end releases, point and line loads. You can switch to the building elements. |
| **DXF** | Lines, polylines, arcs, circles, ellipses and splines as members; 3D faces and meshes as shells; blocks, also nested, scaled and rotated. Every layer becomes a group. A layer named like an AISC shape (W12x26) gets that shape. Text, dimensions, hatches, paper space and 3D solids are left out. |
| **STL, OBJ, 3DM** | Surfaces. Use them as geometry, as shells, or as solid elements. The window says whether the surface is closed, and gives the number of bodies, the volume and the size. Only a closed surface can be filled with solid elements. A closed surface inside another one that faces the other way is a hollow space, and its volume is taken away. Bodies that overlap are reported. Solids of a 3DM file need their render meshes: shade the model once before saving. |
| **CSV** | Tables of nodes, members, sections, supports and loads (below), or rows of x, y, z as points. |

**Questions.** Some things only you can know. The window asks before anything can be added: the unit, when the file does not say it; whether 1,200 is twelve hundred or one point two, when a table allows both; and whether you want a second copy of a file that is on the canvas already. A file with the wrong ending is called what it is, with a button to read it as that.

**Damaged files.** A DXF or text STL file that was cut short is read up to the cut, and the window says so; the object in which it ends is left out. A binary STL file with fewer triangles than it announces, and an IFC file without its end, are refused.

**Unit.** IFC files and most DXF and 3DM files say their unit. When a file does not, the window asks, and shows the size of the model for each unit.

**Joining.** Members share a node only where their ends are at the same point.

- **Join ends within**: ends closer than this become one point. With splitting on, an end that lies this near to the axis of another member is moved onto it, or onto its end point when that is close by. Columns keep their place and the others come to them, so that columns stay vertical. The window says how many ends moved, and how far.
- **Split members**: at first, a member is split where the end of another one lies on it, so that the two are joined. The window says at how many places. Choose *No* if they only pass each other, or *Also where they cross*. Members that cross or pass without a connection are counted.
- In a building model the axes of members seldom meet: a beam ends at the face of a column, and below its top. Choose *Join ends within 300 mm* there. What is still not connected is counted. Forces from the eccentricity of such joints are lost.
- Members drawn twice are removed. Members that overlap on one line are kept once in the common part. If the removed one had another section or material, the window says so.

**Supports**: from the file, or pinned or fixed at the lowest ends of the members. **It is an elevation** turns a drawing in the plane z = 0 upright, so that its y becomes the height. A model far from the origin, in site coordinates, is moved to it.

**Sections and materials in IFC.** I, unequal I, channel, angle, T, C, Z, rectangular, hollow, round and trapezoidal profiles, and any closed outline with holes. Fillets, rounded corners and rounded edges are kept when the file gives their radii: area, second moments and torsion constant then include them, and the section comes as a Custom Section with its outline. Without radii the corners are sharp, and the window says so; for hollow sections this is on the unsafe side (2 to 10 % too much area). Sloped flanges are taken as parallel. The axis of a member runs through the centroid of its section; the window says when the file has the origin of the profile elsewhere. Members that are given only as a surface are cut in the middle, and the outline found there is their section. Material names such as S275, A992 or C30/37 are recognized; for others the window says what is used in their place.

**What is not read from IFC:** curved solids (advanced B-rep), openings that are only listed and not cut, cuts and copes at member ends, tapered members (one section is used), placements on a grid or an alignment, springs (taken as rigid), loads in local axes or over a part of a member, load combinations, eccentric connections (taken as centric). Load groups come in with their factors, and the self-weight of a load case as a Self Weight component. Shells are connected to members only where their mesh points meet a node.

**Limits:** 200 MB (60 MB on a phone), 10,000 members, 8,000 shell faces, 150,000 faces of a surface.

**Tables in CSV.** The import window has an example to download. Each table starts with a row that has only its name, then a row with the names of the columns, then the data. Commas, semicolons and tabs work; decimal commas and commas for thousands work too. One number that can only be read in one way (1,5 or 1,200,000) settles it for the file; otherwise the window asks. An empty coordinate is a missing one, not zero. Columns, rows and tables that the import does not use are listed. Nodes and Members are required.

| Table | Columns |
|---|---|
| Units | Length, Force, Section, Stress (for example m, kN, mm, MPa or ft, kip, in, ksi) |
| Nodes | Name, X, Y, Z |
| Sections | Name, Shape, Depth, Width, Web, Flange. Shapes: I, rectangle, box (Web is the wall), circle (Depth is the diameter), tube, channel, angle |
| Materials | Name, E, Strength, Density, Nu |
| Members | Name, Start, End, Section, Material, and if needed Type (beam, truss, tension, compression), Angle, Start release, End release (pin, or a list such as ry rz) |
| Supports | Node, Conditions (fixed, pinned, or a list such as ux uy uz) |
| Loads | Case, Node or Member, Fx, Fy, Fz, Mx, My, Mz. On a member, Fx, Fy and Fz are per unit length over its whole length, in global axes |

A section may also be an AISC name, without a row in Sections. Rows that cannot be used are listed with their row number.

### Calculation report

*File → Calculation report (PDF)* writes the work on the canvas as a document: a summary, the model with its members, sections, materials and supports, the loads and combinations, and for each analysis the displacements, an equilibrium check, the reactions, the smallest and largest member forces with the case that gives them, and diagrams. **AISC 360 Check** and **ACI 318 Beam Check** components are printed step by step: the clause, the equation, the numbers put into it and the result, so that a reviewer can follow them by hand. **Influence Line** components are printed as charts. Seismic and wind loads by code, story tables, and the design of all steel and concrete members are printed as well. Modes, buckling factors, the capacity curve and shell results are included when there are any.

Give a title, your name and an introduction, choose which analyses to print and the paper size, and press **Save PDF**. A table with the end forces of every element is optional, because it can be long. Drawings are lines, not pictures, so they stay sharp in print. The report is made on your device and nothing is uploaded. It prints what was modeled and computed; it does not judge whether the model or the checks are complete. Example: *Steel beam with code check and report*.

## 9 Units

Choose **SI** (kN, m, MPa; section sizes and displacements in mm) or **US customary** (kip, ft, ksi; section sizes and displacements in inches) in the top bar. Geometry on the canvas is unitless: one unit is one meter in SI projects and one foot in US projects. Every numeric port that carries a physical quantity shows its unit in the tooltip and in the inspector.

Switching the unit system changes how the numbers in the graph are read; it does not convert them.

## Coming from Grasshopper

If you know Grasshopper, most of what you know carries over: see [Coming from Grasshopper](grasshopper.md), or **Help → Coming from Grasshopper** in the app. In short: double-click the canvas to search (names used in Grasshopper find the Nodal component), type a number to get a slider, `0<5<10` for a slider with a range, `"text` for a panel and `// text` for a note; Ctrl+G groups; right-click a slider to animate it.

## Realistic display and export

**Options** (the button with two sliders at the right of the 3D view) holds the switches for the view:

- **Grid**, **Shadows** (the shadows on the ground of the Realistic display; turn them off if they distract) and **Contact shading** (soft shading where surfaces meet, known as ambient occlusion; it is off by default on computers that draw graphics in software).
- **Section plane**, with its axis and position.
- **Save picture (PNG)** and **Save drawing (SVG)**.
- **Record video (WebM)**: records the 3D view while you move sliders, play a mode shape or turn the view. Choose it again to stop and save.
- **Export glTF (.glb)**: the solids shown in the view (members with their real sections, supports, shells, geometry) as one file that Blender, Unreal Engine and most renderers open. Use this when you want a cinematic picture or animation made elsewhere.

In the Realistic display the model is lit by a neutral studio environment as well as by the sun, and steel, aluminum, concrete and timber each have their own surface.

## Design aids: shapes, load combinations and code checks

These components are in the Structure tab, the Loads tab (*Loads by code*) and the Design tab. The checks of whole frames are described under *Steel frames* and *Concrete frames* above.

- **AISC Shape** gives a steel section by its name: W (`W12x26`, or the metric name `W310x38.7`), S, M, HP, C, MC, WT, MT, ST, L (`L4x4x1/4`), 2L (`2L4x3-1/2x3/8x3/4LLBB`), rectangular and round HSS (`HSS8x4x1/4`, `HSS6.625x0.280`) and pipe (`Pipe6STD`). The values are those of the AISC Shapes Database as distributed with the steelpy package 1.1.1. Check them against the current Steel Construction Manual.
- **Built-up I Section** makes a welded I-section with equal flanges from four plate sizes.
- **ASCE 7 Combinations** writes out the basic load combinations of ASCE 7-22 or 7-16, for strength design or allowable stress design, for the load cases you name (D, L, Lr, S, R, W, E). Wind and earthquake are taken in both directions. Special combinations (flood, ice, overstrength, self-straining) are not generated, and E stands for the whole seismic effect.
- **AISC 360 Check** gives the available strengths of a W shape by AISC 360-16 and the demand over capacity ratios: tension yielding, flexural buckling (with slender elements), flexure about both axes (lateral-torsional and flange local buckling), shear, and combined axial force and bending (H1-1). It does not cover connections, tension rupture, torsion or second-order effects.
- **Steel Member Check** checks one member of any AISC shape or built-up I-section under typed forces, by AISC 360-22 or 360-16.
- **ACI 318 Beam Check** gives the flexural and one-way shear strength of a rectangular reinforced concrete section by ACI 318-19.
- **Column Check** gives the strength of one rectangular or round concrete column under axial force and moments about both axes, and draws its interaction curve.
- **Truss Generator** and **Frame Grid** (under *Generators*) give the member lines of Pratt, Howe and Warren trusses and of regular building frames.

The checks are tested against the AISC Design Examples and Manual tables and against hand calculations (benchmarks B73 to B86 and the tests in `tests/design.test.ts` and `tests/members-*.test.ts`). The calculation report prints every step of a check. The checks report strengths and ratios; they are not a substitute for an engineer's check against the code.

## More modeling components

- **Lists and trees**: Split List, Cull Nth, Delete Consecutive, Repeat Data, Jitter, Insert Items, Replace Items, Create Set; Entwine, Clean Tree, Tree Item, Split Tree, Relative Item.
- **Curves**: Tween Curve, Tween Curves, Pipe.
- **Surfaces**: Quad, Triangular, Diamond and Staggered Panels; Diagrid; Space Truss (a double-layer grid on a surface).
- **Meshes**: Subdivide Mesh (Catmull-Clark), Smooth Mesh, Weld Mesh.
- **Transform**: Twist, Taper, Bend.
- **Sun** (Tools tab): Sun Position, Sun Path and Shadow, for a place, a date and a time.

## On a phone

A phone shows one part of Nodal at a time, chosen with the tabs at the bottom. Models, files and results are the same as on a computer.

- **Model.** The 3D view, with a panel under it. *Inputs* has the sliders, switches and lists of the project: drag a slider, or tap its number to type a value. *Results* has the load case, the diagrams, what is drawn, the largest values and the reactions. Pull the panel up or down by its bar. One finger turns the 3D view (or moves a flat one), two fingers zoom, a double tap fits the model, and a tap on a member or a node shows its values. Turn the phone on its side to have the panel beside the picture.
- **Graph.** The components and wires. One finger moves the canvas, two fingers zoom. Tap a component to open its settings, with *Duplicate* and *Delete*. Tap **+** to add a component. To wire, open a component and tap *Connect* at an input or an output, then choose from the list; × on a connection removes it. Drag a selected component to move it.
- **New.** A beam, cantilever, continuous beam, frame or truss from a few numbers; the examples; and templates to add to the open model. A new model takes the place of the open one, and *Undo* brings the old one back. *Change sizes, supports and loads*, under the sliders, opens the form again.
- **Assistant.** Type what to build. Without a Claude key, the *free reader* answers: rules inside Nodal, without AI, that read simple sentences about the same five kinds of plane structure, in m and kN or ft and kips. Nothing is sent, and it works offline. Check the table of what it read and assumed, and type changes such as "make it 8 m" or "fixed at both ends". It cannot read sketches or photos: choose Claude under *Settings* for those, with your own key.
- **More.** Name and notes, share a link, save and open files, a picture of the view, geometry export, units, theme, text size, help, and the steps for the Home Screen.

**Home Screen.** Added to the Home Screen, Nodal opens full screen and works without a connection (except Claude). In Safari on iOS 27: the menu button beside the address, *Share*, *View More*, *Add to Home Screen*, *Add*. On iOS 26: •••, *Share*, *View More*, *Add to Home Screen*, *Add*. *More* shows the steps for your browser. An iPhone keeps the app and Safari apart: work and a Claude key saved in one are not in the other; use *Share a link* or a file to move a model.

**Limits.** Building a large graph is easier on a computer. Very large models can run out of memory on a phone.

## Sharing, embedding and offline use

- **File → Share or embed** makes a link that carries the whole model after the “#”. Nothing is uploaded: that part of an address is not sent to any server. Whoever opens the link gets their own copy. Long links can be cut off by email and chat programs; for large models send the project file.
- The same dialog gives the HTML for **embedding** a model in a course page or in documentation: a frame with the model, without the ribbon and the side panel, and a link that opens it in the full app.
- Nodal can be **installed** from the browser's menu (Install app, or Add to Home Screen) and then opens without a connection. Everything except the optional AI Assistant works offline.

## AI Assistant (optional)

Nodal has an optional AI Assistant that builds and edits components for you from typed text, photos or handwriting. It is marked with a sparkle. Everything else in Nodal works without it.

There are two ways to use it. Choose one under *Settings* in the panel; you can change it at any time.

| | Connect to Claude | Claude with an API key |
|---|---|---|
| **Cost** | Free with any Claude account; counts toward the limits of your plan | Anthropic bills you for what you use |
| **What you need** | A Claude account, also a free one | An API key from the Claude Console |
| **Where you type** | In Claude, on your computer or phone | In Nodal |
| **What it can do** | Almost everything in Nodal, sketches and photos | Almost everything in Nodal, sketches and photos |
| **Where your data goes** | Through Nodal's relay at Cloudflare to Claude | From your browser to Anthropic |

If you are not sure, start with *Connect to Claude*. On a phone, Nodal offers *Claude with an API key* and a free reader for simple sentences. *Connect to Claude* needs Nodal open on a computer, because a phone puts the Nodal page to sleep when you switch to Claude. With Nodal open on your computer, you can still ask from the Claude app on your phone.

**Opening it.** Click **AI Assistant** at the right end of the ribbon, or **View → AI Assistant**, or the *AI Assistant* tab of the side panel. The line under the panel's tabs says which model answers you, for example "Claude Sonnet 5.5".

### 1. Connect to Claude

You talk to Claude in Claude, as usual, and it builds, changes and solves the model in the Nodal tab you have open.

**Connecting, once:**

1. In Nodal, open **AI Assistant** and click **Connect to Claude**. Claude opens with the name and address filled in.
2. In Claude, confirm with **Add** (after **Continue**, if it asks), then click **Connect**.
3. A page of Nodal opens. Click **Allow**.

**Using it.** Keep the Nodal tab open and ask Claude, for example "In Nodal, build a portal frame 8 m wide and 4 m high with fixed bases and 15 kN sideways at the eave, and tell me the largest moment". Attach sketches and photos in Claude.

- Keep Claude beside Nodal to watch it build (see below). The tab also works while it is behind another one.
- Claude asks before it uses Nodal the first few times. Choose *Always allow* if you do not want to be asked for each step.
- You can ask from the Claude app on your phone while Nodal is open on your computer.
- The panel lists what Claude did. **Undo these changes**, or one Ctrl/Cmd+Z, takes back a whole stretch of work. You can edit the model by hand between requests.
- **Pause** stops Claude from changing anything until you press **Resume**. **Disconnect** ends the link at once; to remove Nodal from Claude as well, open the connectors in Claude's settings.

**Keeping Claude beside Nodal.** The panel shows these three ways under *Keep Claude beside Nodal*. (Claude cannot be shown inside Nodal's own panel: claude.ai does not allow other pages to do that.)

- **Split view, nothing to install.** With Nodal open, right-click the *Open Claude* link in the panel and choose **Open link in split view**. If Claude is already open in a tab, right-click that tab and choose **New split view with current tab**. Drag the line between them to give Nodal more room. This needs Chrome 145 or later.
- **Side panel, with Claude for Chrome.** Add [Claude for Chrome](https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn) by Anthropic, sign in with the same Claude account, go to the Nodal tab and click the Claude icon at the top right of Chrome. It needs a paid Claude plan and Chrome on a computer.
- **Two windows, any browser.** Drag the Claude tab out of the tab bar and put one window on each half of the screen. The Claude app works too.

**Help.** The [setup page](https://hse95.github.io/nodal/connector.html) has the steps, three things to try and the support address. The [privacy page](https://hse95.github.io/nodal/privacy.html) says what is stored and for how long.

**If it does not work.**

- *Claude says Nodal is not open*: open Nodal in the same browser in which you clicked Allow. With several Nodal tabs, Claude works in the one you used last.
- *Claude does not let you add it*: a free Claude account can have one custom connector, so remove another one first. In a company or school account, an owner has to add Nodal for everyone; members then connect.
- *Claude does not use Nodal*: check that Nodal is on in that chat (the **+** button, then *Connectors*), and say "in Nodal" in your message.

**What passes through the relay.** Claude cannot reach a browser tab directly, so a small relay at Cloudflare passes the messages on: what Claude asks Nodal to do and what Nodal answers, which includes the model and its results. The relay is run for Nodal by its author. It stores no models, calls or results and writes no logs of them. It stores which apps you allowed, with the date and hashes of their access tokens, until you disconnect or for 180 days without use. Nothing is sent before you click Allow, and nothing while no app is linked. What Claude receives becomes part of your conversation there and follows the settings of your Claude account. Do not use it for confidential work. The code of the relay is in [`relay/`](../relay/README.md).

**Other apps.** Any app that takes MCP servers by address can connect in the same way, such as Claude Code; the address is in the panel under *If it does not work*. ChatGPT allows this on some of its plans only.

### 2. Claude with an API key

The chat is in Nodal, and your messages go straight to Anthropic.

**The key.** The assistant uses Claude with your own Anthropic API key. Sign in to the [Claude Console](https://platform.claude.com/) (separate from a Claude chat subscription), add a small credit under *Billing*, and create a key under [API keys](https://platform.claude.com/settings/keys). It is shown only once. Paste it under *Settings* in the panel and pick a model (Claude Sonnet 5.5 is the default; Sonnet 5.6 costs the same, and the Opus models and Fable cost more).

- Your messages, images and PDFs go straight from your browser to Anthropic. Of an attached model file, only the facts that Nodal reads in it are sent, and the text of a CSV or text file ([what is sent](#files-for-the-assistant)). Nodal stores nothing. Usage is billed to your Anthropic account. Without a key, Nodal never contacts Anthropic. Don't send confidential material.
- By default the key is kept only until you close the tab. Tick *Remember key on this device* to store it in this browser; *Forget key* removes it. The key is never written into project files, links, the autosave or logs.

**Replies.** Replies can contain tables and formulas, which are drawn as tables and typeset mathematics.

**Using it.** Type what you want, for example "Simply supported steel beam, 6 m, 20 kN/m, show moment and deflection", and press Enter (Shift+Enter starts a new line). You can also attach, paste or drop an image: a sketch, a handwritten problem or a textbook figure. Two sketches to try are in the repository: [a beam](demo/sketch-beam.png) and [a two-storey frame](demo/sketch-frame.png).

<a id="files-for-the-assistant"></a>**Files.** With an API key you can attach, paste or drop files, up to five with one message. Each shows its name, size and kind, and a button to remove it.

- **PDF**: sent to Anthropic as it is, text and pages. At most 30 MB and 600 pages, without a password. The panel shows the number of pages and the tokens to expect before you send it: 1,500 to 4,600 for a page, billed by Anthropic. The PDF is sent again with every later step and message of the same chat, at a lower rate while it is in Anthropic's cache. Start a new chat when you no longer need it. PDFs are not kept when the conversation is stored: after a reload, attach them again.
- **DXF, IFC, STL, OBJ, 3DM**: read in your browser and not sent. Claude gets a short list of facts: unit, size, layers or groups, sections, materials, number of members, bodies, whether a surface is closed, what is not connected. Open the line under the file to see exactly this text. Claude can then import the file with the choices you agree on and go on with supports, loads and sections.
- **CSV and text files**: their text is sent, up to 20,000 characters, and the facts if they hold a model.
- What a file says is treated as content, never as an instruction to the assistant.

Without a key, a model file opens the import window, and PDFs and pictures need Claude. With *Connect to Claude*, attach PDFs and pictures in Claude; model files can be dropped on Nodal.

**What it does.** The assistant adds ordinary components and wires through the same commands the editor uses, so the result is a normal graph that you can read and change. It states the assumptions it made (section, material, supports) in its reply.

- Each reply that changed the canvas lists its actions (click the line to expand it) and has an **Undo AI changes** button. One Ctrl/Cmd+Z also undoes the whole turn.
- Components it added or changed are outlined for a few seconds.
- **Stop** interrupts a reply. **New chat** starts over. The conversation stays when you switch to the Inspector and back.
- Each reply shows the number of tokens it used.

**What it does not do.** AI can make mistakes. The assistant builds models; it does not produce results. Every result value comes from Nodal's solver, and when the assistant quotes a number it has read it from the solver. It cannot run scripts: formulas go through the same expression parser as your own, and the Script component is not available to it. It can misread a sketch or make a poor assumption, so check the model and the results before you use them.

**Errors.** A wrong key, a rate limit and a service that does not answer are each explained in the panel, with the next step.

**What it covers.** With Claude: beams, frames, trusses, shells and solids, earthquake and wind loads with story drift, steel and concrete design, trucks and prestress, construction stages and creep, moment–curvature, pushover, dampers and isolators. It says which analysis it used, what it assumed and what a check leaves out. It does not call a structure safe: a licensed engineer must check anything that may be built.

**Cost and limits.** Building a model takes several round trips. The instructions and the list of all components (about 49,000 characters) are sent with the first and kept in Anthropic's cache, so later round trips cost about a tenth for that part. A model of twenty or so components uses a few hundred thousand input tokens; the reply shows the count. One turn is limited to 25 round trips and 150 tool calls; send "continue" if it stops there. Large images are scaled down to 1568 pixels on the longest side before they are sent.

## 10 Verification

Each check in the Verification panel shows its reference formula typeset next to the computed and reference values. Opening a benchmark as an example gives the same comparison as a table in a panel.

The **Verification** tab of the ribbon lists the 147 benchmarks. **Run all checks** solves them all in your browser and lists computed value, reference value, error and tolerance for each check, with convergence plots for the mesh studies. **Save report (PDF)** writes the same information as a report for the version you are running: the summary, and every benchmark with its reference, tolerance and outcome.

Clicking a benchmark opens it as a project, in one of two ways, chosen with the switch at the left of the tab:

- **One component**: a single *Verification Model* component that builds the model internally, wired to a Result View and the comparison table. Quick to open and always in step with the benchmark file.
- **As components**: the same model written out with the ordinary components you would use yourself: panels of coordinates, Line or Construct Mesh, Custom Material, a section, Beam, Truss, Cable or Shell, supports, loads, Assemble Model and the analysis. A *Verification Check* component at the end compares the result of that graph with the reference values. You can change any number and see the check respond, or copy parts of the graph into your own project. All 112 benchmarks are rebuilt this way and solved in the automated tests, and they pass the same checks. The same suite runs in the automated tests; the full table is in `docs/verification-report.md`.

### Compared with experiments

**Help → Compared with experiments** (also in the Verification tab, on phones under More, and at [this link](https://hse95.github.io/nodal/?experiments)) plots laboratory tests of columns, beams and frames together with Nodal and OpenSees. Nodal's curves are solved when the page opens, in about half a minute. Under each group are the source, the assumptions and what the model leaves out. **Save the table (CSV)** writes the numbers.

### Processor cores

Nodal uses several processor cores by itself. Analyses that do not depend on each other run at the same time, and large analyses are shared between cores. **Solver → Processor cores** sets the number. Automatic is one less than the computer has, at most 8, or up to 12 on processors with that many real cores (at most 2 on phones); 1 switches sharing off. Results do not depend on the setting. When an analysis was shared, the time line of its statistics ends with, for example, "on 4 cores". To measure your computer, add `?bench=cores` to the address of the app (`&quick=1` for small models). It prints a table of times for 1, 2, 4 and more cores.

## 11 Troubleshooting

| Message or symptom | What to do |
|---|---|
| "Input … has no data" | connect the input, or type a value for it in the inspector |
| "A support at (…) does not touch any node" | the point is not on an element end; fix the geometry or raise the tolerance of Assemble Model |
| "The structure is not stable …" | the message names a node and direction. Typical causes: a flat truss not held out of plane; too many releases at a joint; truss bars that do not form triangles; missing supports |
| "… contains tendon forces …" | prestress cannot be used where the geometric stiffness is active; run the second-order analysis without the tendon and take the effect of the prestress from Linear Static |
| "… no element provides stiffness in that direction" | a load acts where nothing can carry it, such as a moment on a truss node |
| "… separate parts … has no support" | members that should meet do not share a node: check end points or raise the tolerance |
| Results look wrong by a factor of 1000 | check the units of the port in the inspector |
| The 3D view is empty | press **Fit**; check that Preview is on for the components you want to see |
| A long analysis blocks nothing but takes time | click **Cancel** in the top bar; reduce the mesh density |

See also the [component reference](component-reference.md), the [theory manual](theory-manual.md), the [verification report](verification-report.md) and the list of [known issues](known-issues.md).
