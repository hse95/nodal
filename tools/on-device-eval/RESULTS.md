# On-device AI: results (2026-12-20)

Question: can Chrome's built-in model (Gemini Nano, free, no key, runs on the user's computer) drive a "basic mode" of the AI Assistant, and how does it compare with Claude? Released in 0.10.0 as the second choice under *Settings → AI model*.

## Task

The model fills one short form (`src/ai/basic/form.ts`) from a request or a sketch: kind of structure, sizes, supports, loads. The user checks the form, then Nodal builds and solves the model (`src/ai/basic/build.ts`). Each answer is scored field by field against the correct answer (`src/ai/basic/cases.ts`; scoring checked in `tests/basic-form.test.ts`).

- Gemini Nano: Chrome 159 Prompt API, image input, JSON-schema output (`responseConstraint`), on Sam's home PC (RTX 3080 Ti, 32 GB).
- Claude Sonnet 5.5: Anthropic API, the form as a tool (this model does not accept a forced tool choice; told to call the tool, it always did). Run once, with the first instructions.

## Results

| Round | Instructions | Cases × tries | Gemini Nano fully right | Claude Sonnet 5.5 |
|---|---|---|---|---|
| 1 | v1, with worked examples | 14 × 3 | 32 of 42 (76 %) | 42 of 42 (100 %) |
| 1b | v1, six new cases (held out) | 6 × 3 | 6 of 18 (33 %) | not run |
| 2 | v2, rules and three worked examples | 20 × 3 | 37 of 60 (62 %) | not run |
| 3 | v3, rules only; units and missed phrases handled in code | 20 × 3 | 46 of 60 (77 %) | not run |
| 3b | v3, plus portal sizes and pinned bases read in code (released) | 20 × 3 | **54 of 60 (90 %)** | not run |

Median time per answer: Gemini Nano 4.3 s (one answer took 32 s), Claude 2.2 s. Nano always returned a valid form. Cost: Nano free; Claude about 76,000 tokens in and 16,000 out for 39 answers.

**Read the 90 % with care.** The six held-out cases were seen in rounds 1b and 2, and some of the code rules of round 3 (loads "at every floor", "at roof level", portal sizes, pinned bases) were written after their failures. So they are no longer unseen, and requests from real users will do worse than 90 %. Only round 1b is a fair held-out measure.

Released version (round 3b), per case:

| Case | Nano |
|---|---|
| 6 m simply supported steel beam, 10 kN/m | 3/3 |
| 3-bay, 2-story frame | 3/3 |
| Cantilever with a point load at the tip | 3/3 |
| Pratt truss spanning 12 m | 3/3 |
| Continuous beam, 3 spans of 5 m, 20 kN/m | 3/3 |
| Portal frame 8 × 4 m, fixed, 15 kN sideways at the top | 3/3 |
| 4 m timber cantilever, 2 kN at the free end, 1 kN/m | 3/3 |
| 8 m beam, 50 kN at 3 m | 3/3 |
| 20 ft beam, 2 kip/ft | 3/3 |
| 3-bay, 2-story frame, 25 kN/m | 3/3 |
| Out of scope (30-story core wall) | 3/3 |
| Beam sketch (6 m, 10 kN/m) | 3/3 |
| Beam sketch (8 m, 15 kN/m) | **0/3**: two pins instead of pin and roller (same moments under vertical load) |
| Two-story frame sketch | **0/3**: 2 bays instead of 1, sideways loads read as downward |
| Held out: 2-bay, 3-story frame, 8 kN at every floor | 3/3 |
| Held out: 3.5 m cantilever, 6 kN 2 m from the fixed end | 3/3 |
| Held out: 12 ft beam, 0.8 kip/ft | 3/3 |
| Held out: Warren truss 18 m, 2.5 m deep, 6 panels | 3/3 |
| Held out: 7 m beam fixed at both ends, 12 kN/m | 3/3 |
| Held out: portal 6 × 3.5 m, pinned, 12 kN at roof level | 3/3 |

## What changed between rounds, and why

- Round 2 added three worked examples; Nano copied their numbers into its answers (3.048 m and 14.594 kN/m from the unit example, the example portal's load height). Round 3 removed all numbered examples.
- Unit conversion is done by code before the model reads the request (`src/ai/basic/refine.ts`, `toSI`): ft, in, kip, lb, kip/ft, klf, lb/ft, plf. Nano did not multiply reliably.
- A few phrases are applied by code after the model answers (`refineForm`): "simply supported" (pin and roller), "fixed at both ends", "at the tip / free end", "at every floor", "at the top / roof level / eave", "portal" (one bay, one story, sizes from "m wide" and "m high"), "pinned" bases, and out-of-scope words (reinforcement, slab, wall, foundation). Each rule has a unit test (`tests/basic-refine.test.ts`).
- The user always sees the form and can change any field before anything is built.

## Follow-up changes (0.11.0)

After the model is built, a follow-up message ("the right support is a roller", "make it 4 stories") is a change: Gemini Nano gets the current form and the message and fills the whole form again (`src/ai/basic/correct.ts`, `correctionPrompt`). Code then keeps every field the message does not mention, moves loads that sat at the tip, midspan or a floor when the geometry changes, never lets a size become zero, and reads a few things from the message itself: a value in kN/m, "remove the point load(s)", "remove the load(s)", bay width and number of bays, story height and number of stories, number and length of spans, "a roller", "two pins", and "10 kN sideways at every floor". Run with `__corrStart({ reps: 3 })` in the eval bundle; cases in `src/ai/basic/cases.ts` (`CORRECTION_CASES`).

| Round | Cases × tries | Gemini Nano's own answer | After the code rules |
|---|---|---|---|
| 1 | 18 × 3 | 34 of 54 | 38 of 54 (70 %) |
| 2 (rules from round 1; 10 new held-out cases) | 28 × 3 | 45 of 84 | 76 of 84 (90 %); held-out 24 of 30 |
| 3 (rules from round 2; 8 more held-out cases) | 36 × 3 | 73 of 108 | 107 of 108 (99 %); new held-out 24 of 24 |

The one failure in round 3 (the model set the number of spans to 0 while changing their length) is fixed in code since. Median time per change: 2.9 s on Sam's PC (RTX 3080 Ti), slowest 4.9 s. As with the first requests, the rules were written after seeing failures, so new messages from real users will do worse than these numbers; only each round's new held-out cases measure messages the rules were not made for. Gemini Nano's own answers were right in about two thirds of the tries: without the code rules, follow-ups would often keep the old value or change a field nobody asked about.

## A correct form builds a correct model

`tests/basic-form.test.ts`: an 8 m beam with 20 kN/m gives 160 kN·m (wL²/8); a beam with a 50 kN point load at 3 of 8 m gives 93.75 kN·m with reactions summing to 50 kN; a fixed-fixed 6 m beam with 10 kN/m gives −30 and +15 kN·m; the continuous beam −50 kN·m; frames, a portal and trusses build and solve with the reactions in equilibrium.

## Limits

- 20 cases, 3 tries each, on one computer with a strong GPU. On a laptop without one it will be slower (not measured).
- Gemini Nano needs desktop Chrome 148 or later, 22 GB of free disk for the one-time download of about 4 GB, and more than 4 GB of GPU memory or 16 GB of RAM with 4 cores. Safari, Firefox and phones get nothing.
- The basic mode only fills the form. Claude, in the normal mode, builds any graph with tools.
