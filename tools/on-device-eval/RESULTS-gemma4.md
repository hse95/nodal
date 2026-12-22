# Gemini Nano against Gemma 4 E2B on handwriting and hand sketches (2026-12-22)

Both on Sam's home PC (RTX 3080 Ti, Chrome 159), on the same images. Gemini Nano: Chrome's Prompt API with a JSON schema, two runs. Gemma 4 E2B: `onnx-community/gemma-4-E2B-it-ONNX` (q4f16) in Transformers.js 4.3.2 on WebGPU, not Chrome's own build; no schema enforcement (schema given in the prompt); greedy, one run per setting; 280 image tokens (Nano about 260). Sketches: 40 new ones, seeds 2001-2040, seen by neither and not used for tuning. Runner: `compare2.bundle.js` (`__compare`).

| Test | Gemini Nano | Gemma 4 E2B |
|---|---|---|
| Labels written on the sketches | 252 and 248 of 257 | 252 of 257 |
| Real handwriting (IAM test lines, 15 pages, 512 words): words wrong | 67 and 62 | 66 |
| Sketch fully right, Nodal's two questions | 20 and 17 of 40 | 9 of 40 (text before image), 3 of 40 (image first) |
| Sketch fully right, one question, whole form | 7 and 6 of 40 | 8 of 40 |
| Simple question: beam, frame or truss | 31 of 40 | 40 of 40 (text first), 34 of 40 (image first) |
| Simple question: number of supports | 5 of 40 | 7 of 40 |
| Median time, two questions | 4.2 s | 6.2 s |

Two questions by kind (Nano runs 1 and 2; Gemma): cantilevers 7, 5; 1 of 8. Simple beams 5, 6; 5 of 11. Continuous 3, 2; 2 of 5. Frames 4, 4; 1 of 10. Trusses 1, 0; 0 of 6. Most label misses are "HW 3 – Prob. 2" (the dash), a fault of the scoring.

Gemma's settings were compared on the tuning set: thinking on, 2 of 12 against 2 of 12 without, at 67 s a sketch; text before image, 3 of 20 against 2 of 20. The two questions were tuned on Nano's mistakes, so they favor it.
