# Nodal

Parametric modeling and structural analysis in your browser. Free and open source, with nothing to install and no account.

**[Open Nodal](https://hse95.github.io/nodal/)**

[![Nodal: a parametric portal frame building with bending moment diagrams](docs/media/hero.png)](https://hse95.github.io/nodal/)

Place components on a canvas, wire them together, and drag a slider: the geometry, the structural model and the results update together.

> [!IMPORTANT]
> Nodal is for exploration, teaching and early-stage design. Check every result independently before using it for real design. It does not replace the judgment of a licensed engineer.

## What it does

- **Start from a few numbers**: a beam, frame, truss or concrete section with its moments, shear, deflections and reactions in three clicks, in metric or US units.
- **Model anything else**: components for geometry, meshes, structures, form-finding and optimization ([coming from Grasshopper?](docs/grasshopper.md)).
- **Analyze**: frames, trusses, cables, shells and solids; linear, second-order, buckling (also lateral-torsional and local), modal, pushover, response spectrum, time history, influence lines and construction stages.
- **Design**: steel members by AISC 360-22, concrete members and any concrete section by ACI 318-19, ASCE 7 seismic and wind loads, AASHTO HL-93 moving loads.
- **Connections and foundations**: bolts, welds, shear tabs, base plates, anchors, spread footings and retaining walls, each with a drawing and every limit state.
- **Import**: IFC, DXF, STL, OBJ, 3DM and tables become ordinary components.
- **Rate bridges** (beta): give the section of a slab, T-beam, prestressed or steel girder bridge and follow its load rating step by step ([how it works](docs/user-guide.md#load-rating-of-bridges-beta)).
- **Compare**: every combination of spans, shapes and systems, checked against your limits.
- **Report and share**: a calculation report as a PDF, and a link or an embedded view that carries the model.
- **Teach**: [worked problems](https://hse95.github.io/nodal/learn/) with the solution by hand beside a model that students can change.

It also works on a phone and, once installed, without a connection.

## Compare designs

[![Nodal solves 300 designs of a steel building, plots them, and shows the lightest one that meets the limits](docs/media/compare.gif)](https://hse95.github.io/nodal/?example=compare-frames)

Choose what may change and set the limits. Nodal solves every combination; click a design and the model becomes it. [Try this example](https://hse95.github.io/nodal/?example=compare-frames) (the animation is sped up).

## Build with Claude (optional)

[![Claude reads a hand sketch of a two-storey frame, builds it from components, runs the analysis and reports the moments and reactions](docs/media/ai-claude.gif)](docs/user-guide.md#ai-assistant-optional)

Describe a structure or attach a sketch, a PDF or a model file. Claude builds it from ordinary components that you can change, and every result comes from Nodal's solver. Open **AI Assistant** and pick one:

| | Connect to Claude | Claude with an API key |
|---|---|---|
| Cost | Free with any Claude account | Billed by Anthropic for what you use |
| You type in | Claude | Nodal |

The app shows each step, and so does the [user guide](docs/user-guide.md#ai-assistant-optional). AI can make mistakes: check the model and the results before you use them.

## Verification

All 147 benchmarks pass, most against closed-form solutions, the others against published values or OpenSees. Each shows its source, error and tolerance in the app and in the [verification report](docs/verification-report.md). Another 3,500 random models and analyses were compared with OpenSees, and none differ. Nonlinear results are [compared with 16 laboratory tests](https://hse95.github.io/nodal/?experiments), with OpenSees on the same plots: the computed strength lies between 21 % below and 4 % above the tests. These analyses are for research and teaching. Errors found in released versions are in [known issues](docs/known-issues.md).

## Limits

- **Not a complete design program.** The checks cover members and common connections and footings, not all detailing or seismic provisions.
- **Nonlinear analysis is limited.** Frames follow large displacements with small strains; shells stay linear, and solids can yield with small displacements. Pushover and nonlinear time history are not an ASCE 41 evaluation.
- **Not a CAD kernel.** No trimmed surfaces, STEP or IGES. Solids are meshed from closed surfaces.
- **Size.** About 50,000 degrees of freedom solve in 1 to 3 s. In Chrome the WebAssembly solver reaches about 800,000 degrees of freedom (4 GB memory limit); larger models use a slower fallback.

Details: [theory manual](docs/theory-manual.md#16-known-limitations).

## Privacy

Projects are saved as `.nodal` files and in your browser's storage. Visits are counted with [GoatCounter](https://www.goatcounter.com/help/privacy), with no cookies and no personal data; it records the page, browser, screen size, country and referring site; your models never leave your computer unless you use Claude.

- **Connect to Claude**: what Claude asks and what Nodal answers, the model and its results, pass through a relay at Cloudflare. It stores no models, calls or results, only which apps you allowed. Nothing is sent before you click Allow, and Disconnect ends it. Do not use it for confidential work.
- **Importing a file** (IFC, DXF, STL, OBJ, 3DM, CSV): it is read in your browser and not uploaded.
- **Claude with an API key**: your messages, images, PDFs and the current model go straight from your browser to Anthropic. Of an attached model file only the facts that Nodal reads in it are sent, and the text of a CSV or text file.

Keys are never stored in projects, links or the autosave. The full text is on the [privacy page](https://hse95.github.io/nodal/privacy.html).

## Run it yourself

```bash
git clone https://github.com/hse95/nodal.git
cd nodal
npm install
npm run dev        # development server
npm test           # unit tests and all 147 benchmarks
npm run test:ui    # browser tests
```

## Documentation

[User guide](docs/user-guide.md) · [Theory manual](docs/theory-manual.md) · [Verification report](docs/verification-report.md) · [Known issues](docs/known-issues.md) · [Component reference](docs/component-reference.md) · [Guide for Grasshopper users](docs/grasshopper.md)

## Credits

Built by Dr. Sam Smith ([drsamsmith.com](https://drsamsmith.com))

Uses [Solid](https://www.solidjs.com/), [Three.js](https://threejs.org/), [Manifold](https://github.com/elalish/manifold) and [rhino3dm](https://github.com/mcneel/rhino3dm); see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). [MIT license](LICENSE).
