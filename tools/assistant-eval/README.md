# Test bench of the assistant

`harness.ts` prints the system prompt and the tool list that the app sends, and runs tool calls on a project kept in a file (its header shows the commands). It needs no key and calls no API.

## Test of 28 December 2026

**The model was played by an agent (Claude) that ran the tools itself. This was not the app talking to the API.** Limits of this test:

- The same agent wrote the new prompt and played both rounds, and it had read the source of the tools. No fresh model was available for the second round, so "after" is optimistic. It shows that the recipes and tools work as written, not how often a model follows them.
- Every request was played once, with the wording and the numbers chosen by the agent.
- "Steps" is the number of round trips to the model, estimated from which call needs the id or the result of an earlier one. In "after" a whole model is sent in one step, because calls can refer to labels. A real model may split it.
- "Errors" counts rejected tool calls. Failed analyses are named in the notes. In the portal frame row, four rejected calls caused by the script that sent the calls, not by the model, are left out.
- In the "before" round the agent read long history results (6,000 to 17,000 characters) partly with a script, because they were hard to read whole.

A result is right when the model fits the request and a main number agrees with a separate hand formula or a small script (influence lines, strain compatibility, plane frame solver). For the nonlinear cases only a part was checked: the force of an isolator from its law, the plastic mechanism load (Nodal 5 % higher, with hardening). **The peak displacements of the two time histories and the creep moment were not checked independently here.**

| Request | Units | Before: result | calls / errors / steps | After: result | calls / errors / steps |
|---|---|---|---|---|---|
| 5-story building, SDS 1.0, SD1 0.6, R 8, drift; then 7 stories, W14x90 | US | partly: x only, so the failing y direction was missed | 36 / 0 / 14 | right | 42 / 0 / 5 |
| Check all members of that building by AISC | US | partly: no notional loads, drift warning left | 17 / 0 / 3 | right (E in x) | 17 / 0 / 2 |
| W shape, 40 ft, 1.5 + 2 kip/ft, braced at third points | US | right | 38 / 4 / 14 | right (W30x108) | 30 / 0 / 2 |
| Portal frame: check members, raise the load, why does it fail | SI | right, no limit state strengths shown | 17 / 0 / 11 | right | 17 / 0 / 6 |
| HL-93, two spans of 120 ft, largest negative moment | US | right | 20 / 0 / 11 | right (−2973 kip·ft) | 21 / 0 / 2 |
| Frame with and without dampers | SI | runs | 29 / 0 / 8 | runs | 28 / 0 / 2 |
| Column 20 × 20 in, 8 #9, 600 kip, 250 kip·ft | US | right | 5 / 0 / 3 | right (0.934) | 4 / 0 / 2 |
| Deep beam in solids | SI | right | 15 / 0 / 8 | right | 12 / 0 / 2 |
| Moment–curvature of an RC beam | SI | first the wrong bending direction | 11 / 0 / 7 | right | 10 / 0 / 2 |
| Prestressed two-span beam | SI | right | 28 / 0 / 11 | right | 28 / 0 / 2 |
| Wind, 60 ft, exposure C, 115 mph | US | partly: x only | 19 / 0 / 8 | right, both directions | 31 / 0 / 2 |
| Two spans made continuous, creep | SI | runs after 4 failed analyses | 56 / 0 / 23 | runs | 24 / 0 / 2 |
| Pushover with fibers | SI | right | 25 / 0 / 10 | right | 19 / 0 / 2 |
| Base isolated 3-story building | SI | runs; loop drawn for the wrong direction | 26 / 0 / 7 | right (isolator force) | 23 / 0 / 2 |
| RC beam with 3 #8, D + L | US | right | 16 / 0 / 6 | right (1.224) | 19 / 0 / 2 |
| Simple beam, template | SI | right | 6 / 0 / 3 | right | 6 / 0 / 2 |
| Simple beam, template | US | **wrong**: SI numbers read as ft and in | 3 / 0 / 3 | right | 6 / 0 / 3 |
| Cantilever | US | right | 10 / 0 / 6 | right | 12 / 0 / 2 |
| Truss, template | SI | right | 8 / 0 / 3 | right | 8 / 0 / 2 |
| Plate, template | SI | right | 7 / 0 / 3 | right | 8 / 0 / 2 |
| Plane frame, 2 bays, 3 stories | SI | right | 13 / 0 / 6 | right | 14 / 0 / 2 |

After only: response spectrum, concrete frame, pier reaction under HL-93, timber beam, column buckling (all solved without a rejected call); concrete typed in psi (`fe.check.column` refuses it); a section typed in meters (now pointed out by the tool).

**Not tested:** what a model writes in words. The rules for "is my balcony safe?", for missing data and for the limits of a check are in the prompt, and `tests/ai.test.ts` checks that they are there, but nobody has seen a model answer under them.

Size of the prompt, in characters (tokens at about 4 characters each):

| | Before | After |
|---|---|---|
| Rules and recipes | 6,400 | 19,700 |
| Catalogue | 58,200 | 29,700 |
| System prompt | 64,700 (≈ 16,000) | 49,400 (≈ 12,000) |
| Tool list as printed | 4,600 | 5,000 |
