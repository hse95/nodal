# Demo recorder

Records the AI Assistant animations in the README from real model output.

```bash
npm run demo -- --live     # capture real replies from Claude Sonnet 5.5, then record the GIFs
npm run demo               # record the GIFs again from the saved replies (no key, no network)
npm run demo -- --dry      # test the pipeline with synthetic replies (output in tools/record-demo/out-dry)
npm run demo -- --live --only beam    # one demo: beam, frame-typed or frame-sketch
```

**The key.** `--live` reads `ANTHROPIC_API_KEY`, or asks for it at a hidden prompt. It is passed to the browser's memory only and never written to a file, a log, a screenshot or a frame. Recording uses a placeholder that is not a key, with the settings panel closed.

**What is saved.** `docs/demo/responses/<demo>.json` holds every reply from Anthropic exactly as received (the streamed events), the tool results Nodal sent back, the prompt, the model and the date. Requests (which hold the image and the key header) are not saved.

**Honest replay.** The GIFs replay the saved replies in Nodal's UI so that the recording is smooth and repeatable. The replay keeps the model's content as it is. It changes two things only: Nodal gives components new random IDs on every run, so the live run's IDs are replaced by this run's; and each saved reply is sent as one event per part instead of in the original small pieces. Replies are paced so a GIF lasts 8 to 20 seconds.

**If a live run gets something wrong** (for example a wrong load value), do not edit the saved reply. Run the demo again, or decide what to do. The beam demo is checked automatically: its largest bending moment must be wL²/8 = 45 kN·m.

**Outputs.** `docs/demo/ai-beam.gif`, `ai-frame-typed.gif`, `ai-frame-sketch.gif` (1200 px wide, 12 fps, under 8 MB, two-pass ffmpeg palette) and `ai-beam-result.png` (the last frame of the beam demo, for social previews). ffmpeg must be on the PATH; without it the replies are still saved and `npm run demo` records the GIFs later.

**Sketches.** `npm run sketches` redraws `docs/demo/sketch-beam` and `sketch-frame` (SVG and PNG). The PNG file names stay fixed, so a photo of a real hand sketch can replace either one without code changes.
