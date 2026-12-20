# On-device AI experiment: results (2026-12-20)

Branch `experiment/on-device-ai`, not merged. Question: can Chrome's built-in model (Gemini Nano, free, no key, runs on the user's computer) drive a "basic mode" of the AI Assistant, and how does it compare with Claude?

## Task

Both models fill the same short form (`src/ai/basic/form.ts`) from the same request or sketch, with the same instructions: kind of structure, sizes, supports, loads. Nodal then builds the model from its templates (`src/ai/basic/build.ts`). 14 test cases (`src/ai/basic/cases.ts`), 3 runs each per model, every answer scored field by field against the correct answer (scoring checked in `tests/basic-form.test.ts`).

- Gemini Nano: Chrome 159 Prompt API, image input, JSON-schema output (`responseConstraint`). Sam's home PC (RTX 3080 Ti, 32 GB).
- Claude Sonnet 5.5: Anthropic API, the form as a tool (this model does not accept a forced tool choice; it was told to call the tool, and always did).

## Results

| | Gemini Nano (on device) | Claude Sonnet 5.5 |
|---|---|---|
| Answers fully right | 32 of 42 (76 %) | 42 of 42 (100 %) |
| Checks passed | 180 of 204 in the first 39 runs (88 %) | 204 of 204 |
| Valid form every time | yes | yes |
| Median time per answer | 4.2 s (slowest 5.6 s) | 2.2 s (slowest 2.7 s) |
| Cost | free | about 76,000 tokens in and 16,000 out for 39 answers (cents) |

| Case | Nano | Claude |
|---|---|---|
| 6 m simply supported steel beam, 10 kN/m | 3/3 | 3/3 |
| 3-bay, 2-story frame | 3/3 | 3/3 |
| Cantilever with a point load at the tip | 3/3 | 3/3 |
| Pratt truss spanning 12 m | 3/3 | 3/3 |
| Continuous beam, 3 spans of 5 m, 20 kN/m | 3/3 | 3/3 |
| Portal frame 8 × 4 m, fixed, 15 kN sideways at the top | **0/3** | 3/3 |
| 4 m timber cantilever, 2 kN at the end, 1 kN/m | 2/3 | 3/3 |
| 8 m beam, 50 kN at 3 m | 3/3 | 3/3 |
| 20 ft beam, 2 kip/ft (unit conversion) | **0/3** | 3/3 |
| 3-bay, 2-story frame, 25 kN/m | 3/3 | 3/3 |
| Out of scope (30-story core wall) | 3/3 | 3/3 |
| Beam sketch (6 m, 10 kN/m) | 3/3 | 3/3 |
| Beam sketch with other numbers (8 m, 15 kN/m) | 3/3 | 3/3 |
| Two-story frame sketch (loads, sizes) | **0/3** | 3/3 |

The second beam sketch was added because the instructions' defaults (6 m, 10 kN/m) equal the first sketch; Nano read the 8 m / 15 kN/m sketch correctly every time, so it does read simple sketches.

## Where Nano goes wrong

- Load positions: a load "at the top" of the portal or "at the free end" of the cantilever placed at 0 m.
- The portal frame: 4 stories instead of one (it took the 4 m height as a count).
- Unit conversion: 20 ft converted to 6 m, but 2 kip/ft left as 2 kN/m.
- The frame sketch: wrong number of bays, the bay width taken as 3 or 3.5 m instead of 5 m, the sideways loads missing or turned into downward loads.

## A correct form builds a correct model

`tests/basic-form.test.ts`: an 8 m beam with 20 kN/m gives 160 kN·m (wL²/8), the sketched beam 45 kN·m, the cantilever −8 kN·m, the continuous beam −50 kN·m; the portal frame and the truss build and solve. Not built yet (refused or listed as not built): frames with more than one bay or story, point loads on simple beams, uniform loads on cantilevers, truss patterns other than the template's.

## Limits of this test

- 14 cases, 3 runs each: a first measure, not a full study.
- One computer with a strong GPU; on a laptop that runs the model on the CPU it will be slower (not measured).
- Gemini Nano needs desktop Chrome, 22 GB of free disk, and more than 4 GB of GPU memory or 16 GB of RAM; Safari, Firefox and phones get nothing.
- The task is the narrow form-filling task, where a small model does best. Claude in Nodal's normal mode does much more (any graph, with tools).
