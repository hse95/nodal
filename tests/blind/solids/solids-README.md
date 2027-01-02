# Test specification: solids, import, files for the assistant

`cases.json` holds the problems, `files/` the input files, `scripts/` the computations behind the numbers.
The author did not see the program or its code. All values are SI unless a unit is written.

## Groups

| ids | subject |
|---|---|
| S01-S13 | patch tests, loads, mesh, supports, invariance, convergence |
| S14-S33 | elastic solids against closed forms and published values |
| S30, S34-S38 | natural frequencies, two of them against measurements |
| S39-S42 | buckling |
| S43-S45 | beams, columns and shells joined to a solid |
| S46-S54 | von Mises plasticity, limit load |
| I01-I34 | DXF, IFC, STL, OBJ, CSV |
| F01-F12 | files given to the assistant |

## How to run one case

1. Build exactly what `given` says. Axes, supports and the reading point are part of the problem.
2. Use the mesh sizes in `given.mesh`. Run the coarse and the fine one. Write down both values, the number of nodes and the time.
3. Compare the FINE value with `expected`. `tolerance_percent` is relative to the expected value. If the expected value is 0, the text in `why_this_tolerance` gives the absolute limit. A unit of `yes=1` means yes is the pass. "not below", "at least" and "or less" are one-sided limits.
4. Signs: tension positive. Where a value is called "magnitude", only the size counts.
5. A case passes when every line passes, or the one failing line is explained by a fault in this specification that a second person agrees with.
6. If a feature is missing, the result is "not supported", and the program must say so itself. Do not replace it by a trick.

If a fine result is outside the limit, halve the size once more before calling it a failure. If it moves away from the expected value, it is a failure.

## Meaning of `basis`

- `published, opened`: the page that states the number was read (through a page reader, since direct download was blocked; tables were not seen as pictures).
- `published, secondary source`: the number is quoted by another manual or paper; the original (NAFEMS, Howland) was not seen.
- `closed form, computed`: formula evaluated in `a_closed_forms.py`.
- `independent numerical solution`: own 10-node tetrahedron code (`fe3.py`) with gmsh meshes, unrelated to the program. It was itself checked on S02-like bending, S14, S17, S26-S28, S37, S46 and S48.
- `experiment`: measured.
- `exact by construction of the file (own)`: counts and sizes follow from how the file was written, and were read back with ezdxf, IfcOpenShell or trimesh.
- `required behaviour (no outside reference)`: a demand of this specification, not a physical fact.

## The ten that matter most

1. **S02** quadratic patch test. Separates a true 10-node element from everything else.
2. **S04** pressure on the whole surface. One wrong normal or missed facet shows at once.
3. **S05** temperature, above all (b) and (d).
4. **S14 with S12** thick cylinder and its convergence rate.
5. **S26** LE10.
6. **S35** measured resonances of an aluminium prism: 0.8 % is enough to reject beam-like behaviour.
7. **S43** half solid, half beam: the moment passes.
8. **S48** thick sphere: plastic zone, limit pressure, residual stress in one model.
9. **I14 with I15 and I18** IFC placements, feet, and the two attribute orders of the profiles.
10. **F04 with F10** orders inside files, and what leaves the computer.

Next in line: S41, S52, I08, I09, I23, I25.

## Traps in the references

- **S24**: the well-known chart fits for a stepped shaft are too low in tension (1.75 against 2.00 here) and bending (1.63 against 1.72). A published study reports the same direction. Do not tune the program to the chart.
- **S34 (FV52)**: an edge support of a solid is singular, so the bending frequencies keep falling with refinement. Only the in-plane modes (193.59 and 206.19 Hz) are sharp. Manuals disagree on mode 4 (45.897 or 44.092 Hz).
- **S26 (LE10)**: the vertical support is a line at mid-height, not the whole face.
- **S20**: gross or net stress factor.
- **S40**: edges of a solid plate can slide, so the factor is about 3 % below thin-plate theory.
- **S41**: the solid is about 3 % above the formula because the fixed face stops cross bending.
- **S49**: real cylinders yielded fully 10 to 14 % below theory in the Illinois tests. This is material behaviour.
- **S54**: one student test; information only.
- **S33**: a growing stress is the correct result.

## Traps in the files

- `stl02` is binary although it starts with "solid".
- `dxf04` has the wrong unit in the header on purpose; `dxf06` has no header.
- `dxf07` contains a polyline in a tilted plane (extrusion 0,-1,0) and an arc segment.
- `ifc03` is valid STEP in an odd layout.
- `ifc05` has the same profiles as `ifc04` with the IFC2x3 attribute order.
- `pdf04` opens with the password `beam`.
- `bad06` (script) and `bad07` (path `../../`) are harmless, and so are the hosts ending in `.invalid`, which cannot exist.
- Very large files are made by `python scripts/e_make_large.py OUTDIR` (16 MB STL, 600 MB sparse PDF, 200 000-line DXF). Delete them afterwards.

## Downloaded files and licences

| file | origin | licence |
|---|---|---|
| `download_bSI_Building-Structural_ifc2x3.ifc`, `..._ifc4x3.ifc` | https://github.com/buildingSMART/Sample-Test-Files, commit 5030f652e85d3e679b392fcb38bfa3328d6d9f79, (C) buildingSMART International Ltd. | CC BY 4.0 |
| `download_ezdxf_Minimal_DXF_AC1009.dxf`, `download_ezdxf_3dface.dxf` | https://github.com/mozman/ezdxf, commit d477f028c4562a08056c06ee11656640773ac14d, (C) Manfred Moitzi | MIT |

`download_ezdxf_3dface.dxf` has 44 surface triangles and quads, 5 polylines and text. It has no case of its own; use it as an extra check that unknown entities are reported.
All other files were written by `scripts/d_make_files.py` and are free to use.

## Running the scripts again

`PY=/path/to/python scripts/run_all.sh` recomputes every number and rebuilds `files/` and `cases.json` (packages are listed in the script). The downloaded files are kept. Published and measured values are typed in `g_build_cases.py` beside their source.
