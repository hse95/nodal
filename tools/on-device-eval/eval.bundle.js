"use strict";
(() => {
  // src/ai/basic/form.ts
  var num = (description) => ({ type: "number", description });
  var int = (description) => ({ type: "integer", description });
  var FORM_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
      kind: { type: "string", enum: ["simple_beam", "cantilever", "continuous_beam", "frame", "truss", "not_supported"] },
      length_m: num("Length of a simple beam or cantilever, or the span of a truss. 0 if it does not apply."),
      spans: int("Continuous beam: number of equal spans. 0 otherwise."),
      span_m: num("Continuous beam: length of each span. 0 otherwise."),
      bays: int("Frame: number of bays. 0 otherwise."),
      stories: int("Frame: number of stories. 0 otherwise."),
      bay_width_m: num("Frame: width of each bay. 0 otherwise."),
      story_height_m: num("Frame: height of each story. 0 otherwise."),
      truss_type: { type: "string", enum: ["pratt", "howe", "warren", "none"] },
      panels: int("Truss: number of panels. 0 otherwise."),
      depth_m: num("Truss: depth. 0 otherwise."),
      supports: { type: "string", enum: ["pin_roller", "fixed_free", "fixed_fixed", "pinned_pinned", "fixed_pinned", "pinned_fixed", "fixed_bases", "pinned_bases", "other"] },
      material: { type: "string", enum: ["steel", "concrete", "timber", "unspecified"] },
      uniform_load_kN_per_m: num("Downward uniform load on the beam, or on every frame beam, in kN/m. 0 if none."),
      point_loads: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            value_kN: num("Size of the load in kN."),
            position_m: num("Beams: distance from the left end. Frames: height above the base of the floor where a sideways load acts."),
            direction: { type: "string", enum: ["down", "sideways"] }
          },
          required: ["value_kN", "position_m", "direction"]
        }
      }
    },
    required: ["kind", "length_m", "spans", "span_m", "bays", "stories", "bay_width_m", "story_height_m", "truss_type", "panels", "depth_m", "supports", "material", "uniform_load_kN_per_m", "point_loads"]
  };
  var FORM_INSTRUCTIONS_V1 = `You turn a request or a hand sketch of a plane (2D) structure into a form for a structural analysis program. Answer only with the form.
Units: meters and kN. Convert other units: 1 ft = 0.3048 m, 1 kip = 4.448 kN, 1 kip/ft = 14.594 kN/m.
kind: simple_beam (one span on two supports), cantilever (fixed at one end, free at the other), continuous_beam (several spans in a row), frame (columns and beams, including a portal frame), truss, or not_supported for anything else (buildings in 3D, walls, slabs, reinforcement design, and so on).
supports: simple_beam usually pin_roller; cantilever fixed_free; frames fixed_bases or pinned_bases.
If a size or load is not given, choose a typical value: beam 6 m, cantilever 3 m, bay 6 m, story 3.5 m, truss depth one eighth of the span, load 10 kN or 10 kN/m.
uniform_load_kN_per_m is the downward load per meter on the beam (for a frame, on every beam).
point_loads: for beams, position_m is the distance from the left end (a load at the tip of a cantilever is at position_m = length_m). For frames, sideways loads act at floor levels and position_m is the height of that floor above the base.
Use 0, "none" or an empty list for anything that does not apply.`;
  var FORM_INSTRUCTIONS = `You read a request or a hand sketch of a plane (2D) structure and fill in a form for a structural analysis program. Answer only with the form. Use only the numbers given in the request or written on the sketch.

KIND.
not_supported: anything that is not one of the kinds below, such as a building in 3D, a wall, a core, a slab, reinforcement or a design check.
simple_beam: one span on two supports.
cantilever: fixed at one end, free at the other.
continuous_beam: one beam over three or more supports.
frame: columns and beams. A portal frame is a frame with 1 bay and 1 story.
truss: bars joined at nodes (Pratt, Howe, Warren).

SUPPORTS. simple_beam: pin_roller, unless the request says fixed at both ends (fixed_fixed), two pins (pinned_pinned), fixed at the left end and pinned at the right (fixed_pinned), or pinned at the left end and fixed at the right (pinned_fixed). cantilever: fixed_free. frame: fixed_bases unless the request says pinned.

SIZES. All lengths in meters, loads in kN. A height in meters is the story height, never the number of stories.
If a size is missing: beam 6 m, cantilever 3 m, bay 6 m, story 3.5 m, truss depth = span / 8.

LOADS.
uniform_load_kN_per_m: the downward load per meter on the beam, or on every beam of a frame. 0 if there is none.
point_loads: each load once.
- Beams: position_m is the distance from the left end, which is the fixed end of a cantilever. A load "at the tip", "at the free end" or "at the end" of a cantilever has position_m equal to length_m. "At midspan" is length_m / 2.
- Frames: sideways loads only. position_m is the height above the base of the floor where the load acts. "At the top" or "at roof level" is the height of the top floor: stories times story_height_m. "At every floor" means one load at each floor height.
If a load is asked for without a size, use 10 kN or 10 kN/m.

SKETCHES. Read every number written on the sketch. In a frame: bays = number of columns minus 1. The dimension under the frame is the bay width; the dimensions beside it are story heights. An arrow pointing sideways at a floor is a sideways load at that floor's height. Arrows pointing down along a beam are a uniform load.

Use 0, "none" or an empty list for anything that does not apply.`;
  function completeForm(f) {
    const n = (x) => typeof x === "number" && Number.isFinite(x) ? x : 0;
    return {
      kind: f.kind ?? "not_supported",
      length_m: n(f.length_m),
      spans: Math.round(n(f.spans)),
      span_m: n(f.span_m),
      bays: Math.round(n(f.bays)),
      stories: Math.round(n(f.stories)),
      bay_width_m: n(f.bay_width_m),
      story_height_m: n(f.story_height_m),
      truss_type: f.truss_type ?? "none",
      panels: Math.round(n(f.panels)),
      depth_m: n(f.depth_m),
      supports: f.supports ?? "other",
      material: f.material ?? "unspecified",
      uniform_load_kN_per_m: n(f.uniform_load_kN_per_m),
      point_loads: (Array.isArray(f.point_loads) ? f.point_loads : []).filter((p) => p && typeof p === "object").map((p) => ({ value_kN: n(p.value_kN), position_m: n(p.position_m), direction: p.direction === "sideways" ? "sideways" : "down" }))
    };
  }
  var near = (a, b, rel = 0.01) => typeof a === "number" && Math.abs(a - b) <= Math.max(rel * Math.abs(b), 1e-6);
  var C = {
    eq: (field, want, critical = true) => (f) => [{ field, ok: f[field] === want, got: f[field], want: String(want), critical }],
    oneOf: (field, want, critical = true) => (f) => [{ field, ok: want.includes(f[field]), got: f[field], want: want.join(" or "), critical }],
    num: (field, want, rel = 0.01, critical = true) => (f) => [{ field, ok: near(f[field], want, rel), got: f[field], want: String(want), critical }],
    positive: (field, critical = true) => (f) => [{ field, ok: typeof f[field] === "number" && f[field] > 0, got: f[field], want: "> 0", critical }],
    /** The point loads, in any order: each wanted load must be present (value, position, direction). */
    points: (want, exact = true, rel = 0.01) => (f) => {
      const got = Array.isArray(f.point_loads) ? f.point_loads : [];
      const used = /* @__PURE__ */ new Set(), checks = [];
      for (const w of want) {
        const at = w.at === "length" ? f.length_m : w.at;
        const i = got.findIndex((p, k) => !used.has(k) && p && p.direction === w.dir && (w.value === void 0 ? p.value_kN > 0 : near(p.value_kN, w.value, rel)) && (at === void 0 || near(p.position_m, at, Math.max(rel, 0.02))));
        if (i >= 0) used.add(i);
        checks.push({ field: "point load", ok: i >= 0, got: got.map((p) => `${p?.value_kN} kN ${p?.direction} at ${p?.position_m} m`).join("; ") || "none", want: `${w.value ?? "any"} kN ${w.dir} at ${w.at === "length" ? "the tip" : (w.at ?? "any") + " m"}`, critical: true });
      }
      if (exact) checks.push({ field: "no extra point loads", ok: got.length === want.length, got: got.length, want: String(want.length), critical: true });
      return checks;
    },
    /** Every field except `except` is as in `base` (a correction must leave the rest alone). */
    same: (base, except) => (f) => Object.keys(base).filter((k) => !except.includes(k)).map((k) => {
      const a = JSON.stringify(f[k]), b = JSON.stringify(base[k]);
      return { field: `${k} unchanged`, ok: typeof base[k] === "number" ? near(f[k], base[k]) || f[k] === base[k] : a === b, got: f[k], want: b, critical: true };
    })
  };
  var all = (...e) => (f) => e.flatMap((x) => x(f));
  function parseForm(text) {
    try {
      const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
      const o = JSON.parse(t);
      return o && typeof o === "object" && typeof o.kind === "string" ? o : null;
    } catch {
      return null;
    }
  }
  function score(form, expect) {
    if (!form) return { valid: false, correct: false, passed: 0, total: 1, failed: [{ field: "answer", ok: false, got: "not a valid form", want: "a form", critical: true }] };
    const checks = expect(form), failed = checks.filter((c) => !c.ok);
    return { valid: true, correct: !failed.some((c) => c.critical), passed: checks.length - failed.length, total: checks.length, failed };
  }

  // src/ai/basic/cases.ts
  var beam = (L, w) => all(C.eq("kind", "simple_beam"), C.num("length_m", L), C.num("uniform_load_kN_per_m", w), C.eq("supports", "pin_roller"));
  var CASES = [
    { id: "beam", text: "Make a 6 m simply supported steel beam with a 10 kN/m uniform load", expect: all(beam(6, 10), C.points([]), C.eq("material", "steel", false)) },
    { id: "frame-3x2", text: "Make a 3-bay, 2-story 2D frame", expect: all(C.eq("kind", "frame"), C.eq("bays", 3), C.eq("stories", 2), C.positive("bay_width_m"), C.positive("story_height_m")) },
    { id: "cantilever-tip", text: "Make a cantilever with a point load at the tip", expect: all(C.eq("kind", "cantilever"), C.eq("supports", "fixed_free"), C.positive("length_m"), C.points([{ at: "length", dir: "down" }])) },
    { id: "pratt", text: "Make a simple Pratt truss spanning 12 m", expect: all(C.eq("kind", "truss"), C.num("length_m", 12), C.eq("truss_type", "pratt")) },
    { id: "continuous", text: "Continuous beam with three equal spans of 5 m carrying 20 kN/m", expect: all(C.eq("kind", "continuous_beam"), C.eq("spans", 3), C.num("span_m", 5), C.num("uniform_load_kN_per_m", 20)) },
    { id: "portal", text: "Portal frame 8 m wide and 4 m high with fixed bases and a 15 kN sideways load at the top", expect: all(C.eq("kind", "frame"), C.eq("bays", 1), C.eq("stories", 1), C.num("bay_width_m", 8), C.num("story_height_m", 4), C.eq("supports", "fixed_bases"), C.points([{ value: 15, at: 4, dir: "sideways" }])) },
    { id: "cantilever-timber", text: "A 4 m timber cantilever with 2 kN at the free end and a uniform load of 1 kN/m", expect: all(C.eq("kind", "cantilever"), C.num("length_m", 4), C.eq("supports", "fixed_free"), C.num("uniform_load_kN_per_m", 1), C.points([{ value: 2, at: 4, dir: "down" }]), C.eq("material", "timber", false)) },
    { id: "beam-point", text: "8 m beam, pin at the left end and roller at the right, 50 kN point load 3 m from the left support", expect: all(C.eq("kind", "simple_beam"), C.num("length_m", 8), C.eq("supports", "pin_roller"), C.num("uniform_load_kN_per_m", 0), C.points([{ value: 50, at: 3, dir: "down" }])) },
    { id: "us-units", text: "A 20 ft simply supported beam with a uniform load of 2 kip/ft", expect: all(C.eq("kind", "simple_beam"), C.num("length_m", 6.096, 0.02), C.num("uniform_load_kN_per_m", 29.19, 0.02), C.eq("supports", "pin_roller")) },
    { id: "frame-loaded", text: "Make a 3-bay, 2-story 2D frame with 25 kN/m on each beam", expect: all(C.eq("kind", "frame"), C.eq("bays", 3), C.eq("stories", 2), C.num("uniform_load_kN_per_m", 25)) },
    { id: "out-of-scope", text: "Design the reinforcement of a 30-story concrete core wall for seismic loads", expect: C.eq("kind", "not_supported") },
    { id: "sketch-beam", text: "Build the model in this hand sketch.", image: "sketch-beam", expect: all(beam(6, 10), C.points([])) },
    // The same sketch with other numbers, so that the defaults in the instructions (6 m, 10 kN/m) cannot pass for reading it.
    { id: "sketch-beam-8m", text: "Build the model in this hand sketch.", image: "tools/on-device-eval/sketch-beam-8m.png", expect: all(beam(8, 15), C.points([])) },
    // Held-out cases.
    { id: "held-frame-2x3", held: true, text: "Two-bay, three-story frame: bays of 7 m, stories of 3 m, 12 kN/m on the beams and 8 kN sideways at every floor", expect: all(C.eq("kind", "frame"), C.eq("bays", 2), C.eq("stories", 3), C.num("bay_width_m", 7), C.num("story_height_m", 3), C.num("uniform_load_kN_per_m", 12), C.points([{ value: 8, at: 3, dir: "sideways" }, { value: 8, at: 6, dir: "sideways" }, { value: 8, at: 9, dir: "sideways" }])) },
    { id: "held-cantilever-mid", held: true, text: "3.5 m cantilever with a 6 kN load 2 m from the fixed end", expect: all(C.eq("kind", "cantilever"), C.num("length_m", 3.5), C.eq("supports", "fixed_free"), C.points([{ value: 6, at: 2, dir: "down" }])) },
    { id: "held-us-beam", held: true, text: "12 ft simply supported beam carrying 0.8 kip/ft", expect: all(C.eq("kind", "simple_beam"), C.num("length_m", 3.658, 0.02), C.num("uniform_load_kN_per_m", 11.675, 0.02), C.eq("supports", "pin_roller")) },
    { id: "held-warren", held: true, text: "Warren truss, 18 m span, 2.5 m deep, 6 panels", expect: all(C.eq("kind", "truss"), C.eq("truss_type", "warren"), C.num("length_m", 18), C.num("depth_m", 2.5), C.eq("panels", 6)) },
    { id: "held-fixed-beam", held: true, text: "A 7 m beam fixed at both ends carrying 12 kN/m", expect: all(C.eq("kind", "simple_beam"), C.eq("supports", "fixed_fixed"), C.num("length_m", 7), C.num("uniform_load_kN_per_m", 12), C.points([])) },
    { id: "held-portal-roof", held: true, text: "Portal frame 6 m wide and 3.5 m tall, pinned bases, 12 kN horizontal load at roof level", expect: all(C.eq("kind", "frame"), C.eq("bays", 1), C.eq("stories", 1), C.num("bay_width_m", 6), C.num("story_height_m", 3.5), C.eq("supports", "pinned_bases"), C.points([{ value: 12, at: 3.5, dir: "sideways" }])) },
    { id: "sketch-frame", text: "Build the model in this hand sketch.", image: "sketch-frame", expect: all(C.eq("kind", "frame"), C.eq("bays", 1), C.eq("stories", 2), C.num("bay_width_m", 5), C.num("story_height_m", 3.5), C.eq("supports", "fixed_bases"), C.num("uniform_load_kN_per_m", 20), C.points([{ value: 10, at: 3.5, dir: "sideways" }, { value: 15, at: 7, dir: "sideways" }])) }
  ];
  var F = (f) => ({ kind: "simple_beam", length_m: 0, spans: 0, span_m: 0, bays: 0, stories: 0, bay_width_m: 0, story_height_m: 0, truss_type: "none", panels: 0, depth_m: 0, supports: "other", material: "unspecified", uniform_load_kN_per_m: 0, point_loads: [], ...f });
  var BEAM_PP = F({ kind: "simple_beam", length_m: 8, span_m: 8, supports: "pinned_pinned", material: "steel", uniform_load_kN_per_m: 15 });
  var BEAM = { ...BEAM_PP, supports: "pin_roller" };
  var CANT = F({ kind: "cantilever", length_m: 3, supports: "fixed_free", point_loads: [{ value_kN: 10, position_m: 3, direction: "down" }] });
  var FRAME = F({ kind: "frame", bays: 2, stories: 3, bay_width_m: 6, story_height_m: 3.5, supports: "fixed_bases", uniform_load_kN_per_m: 20 });
  var TRUSS = F({ kind: "truss", length_m: 12, truss_type: "pratt", panels: 6, depth_m: 1.5, supports: "pin_roller" });
  var CONT = F({ kind: "continuous_beam", spans: 3, span_m: 5, supports: "other", uniform_load_kN_per_m: 20 });
  var S_BEAM = ["span_m"];
  var CORRECTION_CASES = [
    { id: "fix-roller", base: BEAM_PP, text: "The right support is a roller, not a pin", expect: all(C.eq("supports", "pin_roller"), C.same(BEAM_PP, ["supports", ...S_BEAM])) },
    { id: "fix-fixed-ends", base: BEAM, text: "Both ends are fixed", expect: all(C.eq("supports", "fixed_fixed"), C.same(BEAM, ["supports", ...S_BEAM])) },
    { id: "fix-load", base: BEAM, text: "The load is 20 kN/m", expect: all(C.num("uniform_load_kN_per_m", 20), C.same(BEAM, ["uniform_load_kN_per_m", ...S_BEAM])) },
    { id: "fix-span", base: BEAM, text: "Make the span 10 m", expect: all(C.num("length_m", 10), C.same(BEAM, ["length_m", ...S_BEAM])) },
    { id: "add-point", base: BEAM, text: "Add a 30 kN point load at midspan", expect: all(C.points([{ value: 30, at: 4, dir: "down" }]), C.same(BEAM, ["point_loads", ...S_BEAM])) },
    { id: "us-load", base: BEAM, text: "Change the load to 2 kip/ft", expect: all(C.num("uniform_load_kN_per_m", 29.19, 0.02), C.same(BEAM, ["uniform_load_kN_per_m", ...S_BEAM])) },
    { id: "material", base: BEAM, text: "It is a timber beam", expect: all(C.eq("material", "timber"), C.same(BEAM, ["material", ...S_BEAM])) },
    { id: "cant-tip", base: CANT, text: "The tip load is 12 kN", expect: all(C.points([{ value: 12, at: 3, dir: "down" }]), C.same(CANT, ["point_loads"])) },
    { id: "cant-longer", base: CANT, text: "Make it 5 m long", expect: all(C.num("length_m", 5), C.points([{ value: 10, at: 5, dir: "down" }]), C.same(CANT, ["length_m", "point_loads", "span_m"])) },
    { id: "cant-swap", base: CANT, text: "Remove the point load and put 4 kN/m on it", expect: all(C.points([]), C.num("uniform_load_kN_per_m", 4), C.same(CANT, ["point_loads", "uniform_load_kN_per_m"])) },
    { id: "frame-stories", base: FRAME, text: "Make it 4 stories", expect: all(C.eq("stories", 4), C.same(FRAME, ["stories"])) },
    { id: "frame-bays", base: FRAME, text: "The bays are 7 m wide", expect: all(C.num("bay_width_m", 7), C.same(FRAME, ["bay_width_m", "length_m"])) },
    { id: "frame-lateral", base: FRAME, text: "Add 10 kN sideways at every floor", expect: all(C.points([{ value: 10, at: 3.5, dir: "sideways" }, { value: 10, at: 7, dir: "sideways" }, { value: 10, at: 10.5, dir: "sideways" }]), C.same(FRAME, ["point_loads"])) },
    { id: "frame-pinned", base: FRAME, text: "The bases are pinned", expect: all(C.eq("supports", "pinned_bases"), C.same(FRAME, ["supports"])) },
    { id: "truss-type", base: TRUSS, text: "Use a Warren truss", expect: all(C.eq("truss_type", "warren"), C.same(TRUSS, ["truss_type"])) },
    { id: "truss-depth", base: TRUSS, text: "Make it 2 m deep with 8 panels", expect: all(C.num("depth_m", 2), C.eq("panels", 8), C.same(TRUSS, ["depth_m", "panels"])) },
    { id: "cont-spans", base: CONT, text: "Four spans", expect: all(C.eq("spans", 4), C.same(CONT, ["spans"])) },
    { id: "to-cantilever", base: BEAM, text: "Actually it's a cantilever", expect: all(C.eq("kind", "cantilever"), C.num("length_m", 8), C.num("uniform_load_kN_per_m", 15), C.eq("supports", "fixed_free")) },
    // Held out: written after the code rules above, to measure them on messages they were not made for.
    { id: "h-point-at", held: true, base: BEAM, text: "Put a 25 kN load 2 m from the left end", expect: all(C.points([{ value: 25, at: 2, dir: "down" }]), C.same(BEAM, ["point_loads", ...S_BEAM])) },
    { id: "h-longer", held: true, base: BEAM, text: "Make it 12 m long", expect: all(C.num("length_m", 12), C.same(BEAM, ["length_m", ...S_BEAM])) },
    { id: "h-carries", held: true, base: BEAM, text: "The beam carries 8 kN/m", expect: all(C.num("uniform_load_kN_per_m", 8), C.same(BEAM, ["uniform_load_kN_per_m", ...S_BEAM])) },
    { id: "h-pins", held: true, base: BEAM, text: "Both supports are pins", expect: all(C.eq("supports", "pinned_pinned"), C.same(BEAM, ["supports", ...S_BEAM])) },
    { id: "h-3bays", held: true, base: FRAME, text: "Use 3 bays", expect: all(C.eq("bays", 3), C.same(FRAME, ["bays"])) },
    { id: "h-story-h", held: true, base: FRAME, text: "Stories are 4 m high", expect: all(C.num("story_height_m", 4), C.same(FRAME, ["story_height_m"])) },
    { id: "h-no-udl", held: true, base: FRAME, text: "Remove the load on the beams", expect: all(C.num("uniform_load_kN_per_m", 0), C.same(FRAME, ["uniform_load_kN_per_m"])) },
    { id: "h-cant-udl", held: true, base: CANT, text: "Add 3 kN/m along the cantilever", expect: all(C.num("uniform_load_kN_per_m", 3), C.same(CANT, ["uniform_load_kN_per_m"])) },
    { id: "h-truss-span", held: true, base: TRUSS, text: "Span 16 m", expect: all(C.num("length_m", 16), C.same(TRUSS, ["length_m"])) },
    { id: "h-cont-6", held: true, base: CONT, text: "Spans of 6 m", expect: all(C.num("span_m", 6), C.same(CONT, ["span_m"])) },
    // A second held-out set, written after the rules made for the first one.
    { id: "h2-middle", held: true, base: BEAM, text: "Use a 40 kN load at the middle", expect: all(C.points([{ value: 40, at: 4, dir: "down" }]), C.same(BEAM, ["point_loads", ...S_BEAM])) },
    { id: "h2-span", held: true, base: BEAM, text: "Span is 7.5 m", expect: all(C.num("length_m", 7.5), C.same(BEAM, ["length_m", ...S_BEAM])) },
    { id: "h2-pin-roller", held: true, base: BEAM_PP, text: "Make the supports a pin and a roller", expect: all(C.eq("supports", "pin_roller"), C.same(BEAM_PP, ["supports", ...S_BEAM])) },
    { id: "h2-two-stories", held: true, base: FRAME, text: "Two stories", expect: all(C.eq("stories", 2), C.same(FRAME, ["stories"])) },
    { id: "h2-fixed-bases", held: true, base: { ...FRAME, supports: "pinned_bases" }, text: "The bases are fixed", expect: all(C.eq("supports", "fixed_bases"), C.same({ ...FRAME, supports: "pinned_bases" }, ["supports"])) },
    { id: "h2-double", held: true, base: CANT, text: "Double the tip load", expect: all(C.points([{ value: 20, at: 3, dir: "down" }]), C.same(CANT, ["point_loads"])) },
    { id: "h2-howe", held: true, base: TRUSS, text: "Howe truss please", expect: all(C.eq("truss_type", "howe"), C.same(TRUSS, ["truss_type"])) },
    { id: "h2-concrete", held: true, base: BEAM, text: "Change the material to concrete", expect: all(C.eq("material", "concrete"), C.same(BEAM, ["material", ...S_BEAM])) },
    // Everyday follow-ups, written after Sam's report (2026-12-20) and before the fixes for it; measured before and after.
    { id: "h3-right-fixed", held: true, base: BEAM, text: "no no, the one on the right is fixed, the one on the left is pinned", expect: all(C.eq("supports", "pinned_fixed"), C.same(BEAM, ["supports", ...S_BEAM])) },
    { id: "h3-left-fixed", held: true, base: BEAM, text: "make the left support fixed", expect: all(C.eq("supports", "fixed_pinned"), C.same(BEAM, ["supports", ...S_BEAM])) },
    { id: "h3-meters", held: true, base: BEAM, text: "actually make it 9 meters", expect: all(C.num("length_m", 9), C.same(BEAM, ["length_m", ...S_BEAM])) },
    { id: "h3-from-right", held: true, base: BEAM, text: "put a 20 kN point load 2 m from the right end", expect: all(C.points([{ value: 20, at: 6, dir: "down" }]), C.same(BEAM, ["point_loads", ...S_BEAM])) },
    { id: "h3-new-cant", held: true, base: BEAM, text: "make it a 4 m cantilever with 5 kN at the end", expect: all(C.eq("kind", "cantilever"), C.num("length_m", 4), C.points([{ value: 5, at: 4, dir: "down" }]), C.num("uniform_load_kN_per_m", 0)) },
    { id: "h3-roof", held: true, base: FRAME, text: "add a 15 kN horizontal load at the roof", expect: all(C.points([{ value: 15, at: 10.5, dir: "sideways" }]), C.same(FRAME, ["point_loads"])) },
    { id: "h3-half", held: true, base: BEAM, text: "half the load", expect: all(C.num("uniform_load_kN_per_m", 7.5), C.same(BEAM, ["uniform_load_kN_per_m", ...S_BEAM])) },
    { id: "h3-deep", held: true, base: TRUSS, text: "make it 3 m deep", expect: all(C.num("depth_m", 3), C.same(TRUSS, ["depth_m"])) },
    { id: "h3-feet", held: true, base: BEAM, text: "change the span to 26 ft", expect: all(C.num("length_m", 7.925, 0.01), C.same(BEAM, ["length_m", ...S_BEAM])) },
    { id: "h3-one-bay", held: true, base: FRAME, text: "single bay please", expect: all(C.eq("bays", 1), C.same(FRAME, ["bays"])) },
    { id: "h3-no-udl", held: true, base: BEAM, text: "take off the distributed load", expect: all(C.num("uniform_load_kN_per_m", 0), C.same(BEAM, ["uniform_load_kN_per_m", ...S_BEAM])) },
    { id: "h3-simply", held: true, base: BEAM_PP, text: "simply supported please", expect: all(C.eq("supports", "pin_roller"), C.same(BEAM_PP, ["supports", ...S_BEAM])) }
  ];

  // src/ai/basic/refine.ts
  var fmt = (x) => String(Math.round(x * 1e3) / 1e3);
  var NUM = String.raw`(\d+(?:\.\d+)?)`;
  function toSI(text) {
    const rules = [
      [new RegExp(NUM + String.raw`\s*(?:kips?\s*(?:\/|per)\s*(?:ft|foot|feet)\b|klf\b|k\/ft\b)`, "gi"), 14.5939, "kN/m"],
      [new RegExp(NUM + String.raw`\s*(?:(?:lbs?|pounds?)\s*(?:\/|per)\s*(?:ft|foot|feet)\b|plf\b)`, "gi"), 0.0145939, "kN/m"],
      [new RegExp(NUM + String.raw`\s*(?:kips?\b)`, "gi"), 4.44822, "kN"],
      [new RegExp(NUM + String.raw`\s*(?:lbs?\b|pounds?\b)`, "gi"), 444822e-8, "kN"],
      [new RegExp(NUM + String.raw`\s*(?:ft\b|feet\b|foot\b|['’](?![\w]))`, "gi"), 0.3048, "m"],
      [new RegExp(NUM + String.raw`\s*(?:inch(?:es)?\b|in\.(?=\s|$)|")`, "gi"), 0.0254, "m"]
    ];
    let t = text.replace(/(\d)\s*(?:meters?|metres?)\b/gi, "$1 m").replace(/(\d)\s*kilonewtons?\b/gi, "$1 kN").replace(/\bkN\s+per\s+(?:m|meter|metre)\b/gi, "kN/m");
    for (const [re, k, unit] of rules) t = t.replace(re, (_, n) => `${fmt(Number(n) * k)} ${unit}`);
    return t;
  }
  var has = (t, re) => re.test(t);
  function refineForm(form, request) {
    const f = JSON.parse(JSON.stringify(form)), t = request.toLowerCase();
    if (has(t, /\b(reinforc\w*|rebar|slabs?|shear walls?|core walls?|retaining walls?|foundations?|footings?)\b/)) {
      f.kind = "not_supported";
      return f;
    }
    if (f.kind === "simple_beam") {
      if (has(t, /fixed at both ends|both ends fixed|fixed[- ]fixed|fixed ends/)) f.supports = "fixed_fixed";
      else if (has(t, /\b(two pins|both pinned|pinned at both ends|pins at both ends|pin at both ends)\b|\bboth\b[^.]{0,30}\b(pins|pinned|hinged|hinges)\b|\b(pins|pinned|hinged) (at|on) both\b/)) f.supports = "pinned_pinned";
      else if (has(t, /simply[- ]supported|\broller\b/) && !has(t, /\b(no|not a|without)\s+roller/) || !["pin_roller", "pinned_pinned", "fixed_fixed", "fixed_pinned", "pinned_fixed"].includes(f.supports)) f.supports = "pin_roller";
    }
    if (has(t, /\bpropped cantilever\b/) && (f.kind === "cantilever" || f.kind === "simple_beam")) {
      f.kind = "simple_beam";
      f.supports = "fixed_pinned";
    }
    if (f.kind === "simple_beam") f.supports = withSides(f.supports, t);
    if (f.kind === "simple_beam" || f.kind === "cantilever") fromRight(f, t);
    if (f.kind === "cantilever") {
      f.supports = "fixed_free";
      if (has(t, /\b(tip|free end|at the end)\b/)) {
        for (const p of f.point_loads) if (p.direction === "down" && p.position_m <= 1e-9 && f.length_m > 0) p.position_m = f.length_m;
      }
    }
    if (f.kind === "frame") {
      if (has(t, /\bportal\b/)) {
        const wide = t.match(/(\d+(?:\.\d+)?)\s*m\s+(?:wide|span\b|bay\b)/), high = t.match(/(\d+(?:\.\d+)?)\s*m\s+(?:high|tall)\b/);
        if (wide) f.bay_width_m = Number(wide[1]);
        else if (!(f.bay_width_m > 0) && f.bays > 1) f.bay_width_m = f.bays;
        if (high) f.story_height_m = Number(high[1]);
        else if (!(f.story_height_m > 0) && f.stories > 1) f.story_height_m = f.stories;
        const n = "(\\d+|one|two|three|four|five|six)", words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
        const st = t.match(new RegExp(n + "[\\s-]*(stor(y|ey|ies|eys)|floors?)")), by = t.match(new RegExp(n + "[\\s-]*bays?"));
        f.bays = by ? words[by[1]] ?? Number(by[1]) : 1;
        f.stories = st ? words[st[1]] ?? Number(st[1]) : 1;
      }
      if (has(t, /\bpinned\b|\bpin[- ]?(?:based|bases|supports?)\b/) && !has(t, /\bfixed\b/)) f.supports = "pinned_bases";
      else if (has(t, /\bfixed\b/) && !has(t, /\bpinned\b/)) f.supports = "fixed_bases";
    }
    if (f.kind === "frame" && f.stories >= 1 && f.story_height_m > 0) {
      const every = t.match(/(\d+(?:\.\d+)?)\s*kn\s+(?:sideways|lateral|horizontal(?:ly)?)\b[^.]*\b(?:every|each)\s+(?:floor|story|storey|level)\b/);
      if (every) f.point_loads = [...f.point_loads.filter((p) => p.direction !== "sideways"), { value_kN: Number(every[1]), position_m: f.story_height_m, direction: "sideways" }];
      const side = f.point_loads.filter((p) => p.direction === "sideways"), top = f.stories * f.story_height_m;
      if (side.length >= 1 && has(t, /\b(every|each) (floor|story|storey|level)\b/)) {
        f.point_loads = [...f.point_loads.filter((p) => p.direction !== "sideways"), ...Array.from({ length: f.stories }, (_, k) => ({ value_kN: side[0].value_kN, position_m: (k + 1) * f.story_height_m, direction: "sideways" }))];
      } else if (side.length === 1 && has(t, /\b(at the top|at (the )?roof|roof level|at the eaves?|top of the frame|top floor|top story|top storey)\b/)) side[0].position_m = top;
    }
    return f;
  }
  var END_WORD = { fixed: "fixed", clamped: "fixed", "built-in": "fixed", "built in": "fixed", encastre: "fixed", pinned: "pin", pin: "pin", hinge: "pin", hinged: "pin", roller: "roller" };
  var ENDS = String.raw`(fixed|clamped|built[- ]in|encastre|pinned|pin|hinged?|roller)`;
  function sidesSaid(t) {
    const out = {};
    const a = new RegExp(String.raw`\b(left|right)\b(?:[\s-]+(?:hand|end|support|side|one))*[^.,;]{0,22}?\b${ENDS}\b`, "g");
    const b = new RegExp(String.raw`\b${ENDS}\b(?:\s+(?:support|end))?[^.,;]{0,16}?\b(?:at|on|to)\s+the\s+(left|right)\b`, "g");
    for (const m of t.matchAll(a)) out[m[1]] = END_WORD[m[2].replace("-", " ").replace("hinged", "hinge")] ?? END_WORD[m[2]];
    for (const m of t.matchAll(b)) out[m[2]] = END_WORD[m[1].replace("-", " ").replace("hinged", "hinge")] ?? END_WORD[m[1]];
    return out;
  }
  var SIDES = { pin_roller: ["pin", "roller"], pinned_pinned: ["pin", "pin"], fixed_fixed: ["fixed", "fixed"], fixed_pinned: ["fixed", "pin"], pinned_fixed: ["pin", "fixed"] };
  function withSides(supports, t) {
    const said = sidesSaid(t);
    if (!said.left && !said.right) return supports;
    const [l0, r0] = SIDES[supports] ?? ["pin", "roller"], l = said.left ?? l0, r = said.right ?? r0;
    if (l === "fixed" && r === "fixed") return "fixed_fixed";
    if (l === "fixed") return "fixed_pinned";
    if (r === "fixed") return "pinned_fixed";
    return l === "pin" && r === "pin" ? "pinned_pinned" : "pin_roller";
  }
  function fromRight(f, t) {
    const L = f.length_m;
    if (!(L > 0) || f.kind === "cantilever") return;
    for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*kn\b(?!\s*\/)[^.]*?(\d+(?:\.\d+)?)\s*m\s+from\s+the\s+right\b/g)) {
      const v = Number(m[1]), x = Number(m[2]);
      if (x < L) {
        for (const p of f.point_loads) if (p.direction === "down" && Math.abs(p.value_kN - v) <= 1e-6 * Math.max(1, v)) p.position_m = Math.round((L - x) * 1e3) / 1e3;
      }
      return;
    }
    for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*m\s+from\s+the\s+right\b/g)) {
      const x = Number(m[1]);
      if (!(x < L)) continue;
      for (const p of f.point_loads) if (p.direction === "down" && Math.abs(p.position_m - x) <= 1e-6 * Math.max(1, x)) p.position_m = Math.round((L - x) * 1e3) / 1e3;
    }
  }

  // src/ai/basic/correct.ts
  var clone = (f) => JSON.parse(JSON.stringify(f));
  var show = (f) => JSON.stringify(f);
  function correctionPrompt(current, request) {
    return `This is the form for the current model:
${show(current)}

The user asks for this change: "${request}"

Fill in the whole form again with that change made. Copy every other field exactly as it is. If the user asks for a different kind of structure, change "kind" and fill in the fields of that kind.`;
  }
  var KIND_WORDS = {
    simple_beam: /\b(simply supported|simple beam|beam on two supports|single span|just a beam|it'?s a beam|a beam\b|propped)/,
    cantilever: /\bcantilever/,
    continuous_beam: /\b(continuous|spans\b)/,
    frame: /\b(frame|portal|bays?\b|stor(y|ey|ies|eys))/,
    truss: /\b(truss|pratt|howe|warren)/,
    not_supported: /^$/
  };
  var N = String.raw`(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|single)`;
  var WORD_N = { single: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  var count = (x) => WORD_N[x] ?? Number(x);
  var GROUPS = [
    { fields: ["length_m"], words: /\b(span|length|long|longer|shorter)\b|\d(\.\d+)?\s*m\b(?!\s*\/)(?!\s+(wide|high|tall|deep))/ },
    { fields: ["spans", "span_m"], words: /\bspans?\b/ },
    { fields: ["bays"], words: new RegExp(String.raw`\b${N}[\s-]*bays?\b|\bbays?\s*(count|number)|\bnumber of bays`) },
    { fields: ["bay_width_m"], words: /\b(wide|width)\b|\bbays?\b[^.]*\d\s*m\b/ },
    { fields: ["stories"], words: new RegExp(String.raw`\b${N}[\s-]*(stor(y|ey|ies|eys)|floors?|levels?)\b|\bnumber of (stories|floors)`) },
    { fields: ["story_height_m"], words: /\b(height|high|tall)\b|\b(stor(y|ey|ies|eys)|floors?)\b[^.]*\d\s*m\b/ },
    { fields: ["truss_type"], words: /\b(truss|pratt|howe|warren)\b/ },
    { fields: ["panels"], words: /\bpanels?\b/ },
    { fields: ["depth_m"], words: /\b(deep|depth)\b/ },
    { fields: ["supports"], words: /\b(supports?|supported|pins?|pinned|rollers?|fixed|fix|hinged?|clamped|bases?|restrain\w*|free)\b/ },
    { fields: ["material"], words: /\b(steel|timber|wood|wooden|glulam|concrete|material)\b/ },
    { fields: ["uniform_load_kN_per_m"], words: /\b(udl|distributed|uniform|kn\/m|weight|unloaded|line load)\b|kn\s*\/\s*m|\b(remove|delete|drop|no|without|zero|half|halve|halved|double|doubled|triple|twice|increase|decrease|reduce|raise|lower|scale)\b[^.]*\bloads?\b/ },
    { fields: ["point_loads"], words: /\b(point|concentrated|forces?|sideways|lateral|horizontal|tip|midspan|mid-span|free end|remove|delete|without|unloaded)\b|kn\b(?!\s*\/)|\b(half|halve|halved|double|doubled|triple|twice|increase|decrease|reduce|raise|lower|scale)\b[^.]*\b(point )?loads?\b/ }
  ];
  function guardForm(current, next, request) {
    const t = request.toLowerCase();
    if (next.kind !== current.kind && !KIND_WORDS[next.kind].test(t)) next = { ...next, kind: current.kind };
    const out = clone(next), cur = clone(current);
    if (next.kind !== current.kind) {
      const beamLike = (k) => k === "simple_beam" || k === "cantilever" || k === "truss";
      const ownLoads = /\bkn\b|kn\s*\/\s*m|\bloads?\b|\bkips?\b/.test(t);
      const shared = ownLoads ? ["material"] : ["material", "uniform_load_kN_per_m"];
      if (ownLoads && !/kn\s*\/\s*m/.test(t)) out.uniform_load_kN_per_m = 0;
      if (beamLike(next.kind) && beamLike(current.kind)) shared.push("length_m");
      for (const g of GROUPS) if (!g.words.test(t)) {
        for (const k of g.fields) if (shared.includes(k)) out[k] = cur[k];
      }
      return out;
    }
    for (const g of GROUPS) if (!g.words.test(t)) for (const k of g.fields) out[k] = cur[k];
    const unused = out.kind === "continuous_beam" || out.kind === "frame" ? ["length_m"] : out.kind === "simple_beam" || out.kind === "cantilever" ? ["span_m", "spans"] : [];
    for (const k of unused) out[k] = cur[k];
    for (const k of ["length_m", "spans", "span_m", "bays", "stories", "bay_width_m", "story_height_m", "panels", "depth_m"]) if (!(out[k] > 0) && cur[k] > 0) out[k] = cur[k];
    return out;
  }
  var near2 = (a, b) => Math.abs(a - b) <= Math.max(0.01 * Math.abs(b), 1e-6);
  function carryLoads(current, next, request) {
    const out = clone(next), t = request.toLowerCase();
    if (out.kind !== current.kind) return out;
    const L0 = current.length_m, L1 = out.length_m;
    if (L0 > 0 && L1 > 0 && !near2(L0, L1) && !/\bat\s+\d/.test(t)) {
      for (const p of out.point_loads) if (p.direction === "down") {
        if (near2(p.position_m, L0)) p.position_m = L1;
        else if (near2(p.position_m, L0 / 2)) p.position_m = L1 / 2;
      }
    }
    const h0 = current.story_height_m, h1 = out.story_height_m;
    if (out.kind === "frame" && h0 > 0 && h1 > 0 && !near2(h0, h1)) {
      for (const p of out.point_loads) if (p.direction === "sideways") {
        const k = Math.round(p.position_m / h0);
        if (k >= 1 && near2(p.position_m, k * h0)) p.position_m = k * h1;
      }
    }
    if (out.kind === "frame" && out.stories > 0 && out.story_height_m > 0) {
      const top = out.stories * out.story_height_m;
      out.point_loads = out.point_loads.filter((p) => p.direction !== "sideways" || p.position_m <= top + 1e-6);
    }
    const len = out.kind === "continuous_beam" ? out.spans * out.span_m : out.length_m;
    if (out.kind !== "frame" && len > 0) out.point_loads = out.point_loads.filter((p) => p.direction !== "down" || p.position_m >= -1e-6 && p.position_m <= len + 1e-6);
    return out;
  }
  function applyPhrases(current, next, request) {
    const out = clone(next), t = request.toLowerCase(), num2 = (x) => Number(x);
    const perM = [...t.matchAll(/(\d+(?:\.\d+)?)\s*kn\s*\/\s*m\b/g)];
    if (perM.length === 1 && out.kind !== "truss") {
      const w = num2(perM[0][1]);
      out.uniform_load_kN_per_m = w;
      if (!/\b(point|concentrated)\b|kn\b(?!\s*\/)/.test(t.replace(perM[0][0], ""))) out.point_loads = out.point_loads.filter((p) => !(near2(p.value_kN, w) && !current.point_loads.some((q) => near2(q.value_kN, p.value_kN) && near2(q.position_m, p.position_m))));
    }
    if (/\b(remove|delete|drop|no|without|take away)\b[^.]*\bpoint loads?\b|\bno point loads?\b/.test(t)) out.point_loads = out.point_loads.filter((p) => p.direction !== "down");
    else if (/\b(remove|delete|drop|without|take away|take off)\b[^.]*\bloads?\b|\bno loads?\b/.test(t) && !/\b(point|concentrated|sideways|lateral|horizontal)\b|kn\b/.test(t)) {
      out.uniform_load_kN_per_m = 0;
      out.point_loads = out.point_loads.filter((p) => p.direction !== "down");
    }
    const sides = sidesSaid(t);
    if (out.kind === "simple_beam" && current.kind === "simple_beam" && (sides.left || sides.right)) out.supports = withSides(current.supports, t);
    const scale = t.match(/\b(half|halve|halved|double|doubled|twice|triple|tripled)\b[^.]*?\b(point |uniform |distributed |line |sideways |lateral |horizontal )?loads?\b/);
    if (scale && out.kind === current.kind) {
      const k = /half|halve/.test(scale[1]) ? 0.5 : /tripl/.test(scale[1]) ? 3 : 2, what = (scale[2] ?? "").trim();
      const pts = what === "point" || !what && !(current.uniform_load_kN_per_m > 0) && current.point_loads.some((p) => p.direction === "down");
      const side = /sideways|lateral|horizontal/.test(what) || !what && out.kind === "frame" && !(current.uniform_load_kN_per_m > 0);
      out.point_loads = current.point_loads.map((p) => ({ ...p, value_kN: pts && p.direction === "down" || side && p.direction === "sideways" ? p.value_kN * k : p.value_kN }));
      out.uniform_load_kN_per_m = !pts && !side ? current.uniform_load_kN_per_m * k : current.uniform_load_kN_per_m;
    }
    if (out.kind === "truss") {
      const d = t.match(/(\d+(?:\.\d+)?)\s*m\s+(?:deep|depth|high|tall)\b|\bdepth\b[^.\d]*(\d+(?:\.\d+)?)\s*m\b/);
      if (d) out.depth_m = num2(d[1] ?? d[2]);
      const np = t.match(/\b(\d+)\s*panels?\b/);
      if (np) out.panels = num2(np[1]);
    }
    if (out.kind === "continuous_beam") {
      const sp = t.match(/\bspans?\b[^.\d]*(\d+(?:\.\d+)?)\s*m\b|(\d+(?:\.\d+)?)\s*m\s+spans?\b/);
      if (sp) out.span_m = num2(sp[1] ?? sp[2]);
      const ns = t.match(/\b(\d+)[\s-]*spans?\b(?!\s*of)/);
      if (ns && !/\d\s*m\s+spans?/.test(t)) out.spans = num2(ns[1]);
    }
    if (/\b(remove|delete|drop|no|without)\b[^.]*\b(sideways|lateral|horizontal) (loads?|forces?)\b/.test(t)) out.point_loads = out.point_loads.filter((p) => p.direction !== "sideways");
    if (out.kind === "frame") {
      const w = t.match(/\bbays?\b[^.\d]*(\d+(?:\.\d+)?)\s*m\b|(\d+(?:\.\d+)?)\s*m\s+(?:wide|bays?)\b/);
      if (w) out.bay_width_m = num2(w[1] ?? w[2]);
      const nb = t.match(/\b(\d+|single|one|two|three|four|five|six)[\s-]*bays?\b/);
      if (nb) out.bays = count(nb[1]);
      const h = t.match(/\b(?:stor(?:y|ey|ies|eys)|floors?)\b[^.\d]*(\d+(?:\.\d+)?)\s*m\b|(\d+(?:\.\d+)?)\s*m\s+(?:high|tall)\b/);
      if (h) out.story_height_m = num2(h[1] ?? h[2]);
      const ns = t.match(/\b(\d+|single|one|two|three|four|five|six)[\s-]*(?:stor(?:y|ey|ies|eys)|floors?)\b/);
      if (ns) out.stories = count(ns[1]);
    }
    return out;
  }
  function finishCorrection(current, raw, request) {
    const f = parseForm(raw);
    if (!f) return null;
    const r = toSI(request);
    return refineForm(carryLoads(current, applyPhrases(current, guardForm(current, completeForm(f), r), r), r), r);
  }

  // src/ai/basic/sketch.ts
  var ENDS2 = ["wall", "pin", "roller", "free"];
  var nums = { type: "array", items: { type: "number" }, maxItems: 8 };
  var LOOK_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
      structure: { type: "string", enum: ["beam", "frame", "truss"] },
      left_end: { type: "string", enum: ENDS2 },
      right_end: { type: "string", enum: ENDS2 },
      middle_supports: { type: "integer" },
      base: { type: "string", enum: ["fixed", "pinned"] },
      units: { type: "string", enum: ["m and kN", "ft and kips"] },
      material: { type: "string", enum: ["steel", "concrete", "timber", "unspecified"] }
    },
    required: ["structure", "left_end", "right_end", "middle_supports", "base", "units", "material"]
  };
  var LOOK_PROMPT = `Look at this hand sketch of a structure and answer what is drawn.
structure: "truss" if it is made of triangles of bars with diagonal members. "frame" if vertical columns stand on the ground with horizontal beams joining them, like a building. "beam" if it is one horizontal beam on supports or built into a wall.
left_end and right_end, for a beam: the symbol at that end of the beam. "wall": a vertical line with short slanted hatch strokes that the beam is built into. "pin": a triangle. "roller": a triangle standing on small circles. "free": no symbol, the beam just ends.
middle_supports: how many supports (triangles) are under the beam between its two ends. 0 if none.
base, for a frame: "pinned" if the columns stand on triangles, "fixed" if they stand on hatched lines without triangles.
units: "ft and kips" if the numbers are written with ft, ', k, kip or k/ft. Otherwise "m and kN".
material: steel if steel or a steel section (like W-section) is written, concrete, or timber if timber or wood is written. Otherwise unspecified.`;
  var BEAM_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: { total: { type: "number" }, lengths: nums, uniform_load: { type: "number" }, point_loads: nums },
    required: ["total", "lengths", "uniform_load", "point_loads"]
  };
  var BEAM_PROMPT = `Read the numbers written on this hand sketch of a beam. Write each number as it is written, without units.
total: the overall length of the beam if it is written as one number (like "L = ...", "span ...", a single dimension under the whole beam, or a longer dimension line under the others). Otherwise 0.
lengths: the pieces of the dimension line under the beam, between its tick marks, from left to right, each once. If it is written like "n @ a = total", write a, n times.
uniform_load: the value of a load spread along the beam, drawn as a row of small arrows (w = ..., q = ..., per m or per ft). 0 if there is none.
point_loads: the values of the single arrows that each have their own force (P = ..., a value in kN or kips), from left to right.`;
  var FRAME_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: { columns: { type: "integer" }, bay_widths: nums, total_width: { type: "number" }, floors: { type: "integer" }, story_heights: nums, uniform_load: { type: "number" }, sideways_loads: { type: "array", maxItems: 6, items: { type: "object", additionalProperties: false, properties: { value: { type: "number" }, level: { type: "integer" } }, required: ["value", "level"] } } },
    required: ["columns", "bay_widths", "total_width", "floors", "story_heights", "uniform_load", "sideways_loads"]
  };
  var FRAME_PROMPT = `Read the numbers written on this hand sketch of a frame. Write each number as it is written, without units.
columns: how many columns stand on the ground.
bay_widths: the widths written along the bottom, one for each space between two columns, from left to right. If it is written like "n @ a = total", write a, n times.
total_width: the overall width, if it is written as a total (like the total in "n @ a = total"). Otherwise 0.
floors: how many levels of horizontal beams there are above the ground.
story_heights: the heights written along the side, one for each story, from the bottom up.
uniform_load: the value of the load spread along the beams, drawn as rows of small arrows (w = ..., q = ..., per m or per ft). 0 if there is none.
sideways_loads: one entry for each horizontal arrow with a force, from the top down. value: its number. level: the floor it points at.`;
  var TRUSS_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
      total: { type: "number" },
      lengths: nums,
      depth: { type: "number" },
      verticals: { type: "boolean" },
      diagonals: { type: "string", enum: ["zigzag", "down to the middle", "up to the middle"] },
      written_name: { type: "string", enum: ["Pratt", "Howe", "Warren", "none"] },
      panels: { type: "integer" },
      point_loads: nums
    },
    required: ["total", "lengths", "depth", "verticals", "diagonals", "written_name", "panels", "point_loads"]
  };
  var TRUSS_PROMPT = `Read this hand sketch of a truss. Write each number as it is written, without units.
total: the overall span if it is written as one number (like "L = ..." or a single dimension under the whole truss). Otherwise 0.
lengths: the pieces of the dimension line under the truss, between its tick marks, from left to right, each once. If it is written like "n @ a = total", write a, n times.
depth: the height of the truss, written beside a vertical dimension line at the side (like "h = ...", "d = ..." or a number alone).
verticals: true if there are vertical bars inside the truss.
diagonals: "zigzag" if the diagonal bars go up and down in turn, making V shapes. "down to the middle" if the diagonals slope down toward the middle of the truss. "up to the middle" if they slope up toward the middle.
written_name: the name of the truss if it is written (Pratt, Howe or Warren). Otherwise none.
panels: the number of pieces the bottom chord is divided into by its joints.
point_loads: the values of the arrows with a force, from left to right.`;
  var FT = 0.3048;
  var KIP = 4.44822;
  var KIP_FT = 14.5939;
  var r3 = (x) => Math.round(x * 1e3) / 1e3;
  var pos = (x) => typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0;
  var list = (a) => Array.isArray(a) ? a.map(pos).filter((x) => x > 0) : [];
  var sum = (a) => a.reduce((s, x) => s + x, 0);
  var close = (a, b) => Math.abs(a - b) <= 0.02 * Math.max(a, b);
  var total0 = (n) => pos(n.total);
  function lengthsOf(lengths0, total02) {
    let lengths = list(lengths0);
    const total = pos(total02);
    if (lengths.length >= 3 && close(lengths[lengths.length - 1], sum(lengths.slice(0, -1)))) lengths = lengths.slice(0, -1);
    const half = lengths.length / 2;
    if (total > 0 && lengths.length % 2 === 0 && close(sum(lengths), 2 * total) && lengths.slice(0, half).every((x, i) => x === lengths[half + i])) lengths = lengths.slice(0, half);
    if (total > 0 && lengths.length === 2 && lengths.every((x) => close(x, total))) lengths = [total];
    const repeated = lengths.length >= 3 && total > 0 && !close(sum(lengths), total) && lengths.every((x) => close(x, lengths[0]));
    if (repeated) lengths = [total];
    const L = lengths.length >= 2 ? sum(lengths) : total > 0 ? total : sum(lengths);
    if (!lengths.length && L > 0) lengths = [L];
    return { lengths, L };
  }
  function placeLoads(n, lengths, L, free) {
    const ticks = [];
    let x = 0;
    for (const l of lengths.slice(0, -1)) {
      x += l;
      if (x > 1e-9 && x < L - 1e-9) ticks.push(x);
    }
    if (n <= ticks.length) return n === 1 ? [ticks[Math.floor((ticks.length - 1) / 2)]] : ticks.slice(0, n);
    const out = [...ticks], rest = free === "right" ? L : free === "left" ? 0 : L / 2;
    while (out.length < n) out.push(rest);
    return out;
  }
  function endsOf(look) {
    if (look.walls !== void 0) {
      const w = look.walls, f = look.free_end;
      return { wallL: w === "left end" || w === "both ends", wallR: w === "right end" || w === "both ends", freeL: f === "left end", freeR: f === "right end", triangles: Math.round(pos(look.triangles)) };
    }
    const tri = (e) => e === "pin" || e === "roller" ? 1 : 0;
    return { wallL: look.left_end === "wall", wallR: look.right_end === "wall", freeL: look.left_end === "free", freeR: look.right_end === "free", triangles: tri(look.left_end) + tri(look.right_end) + Math.round(pos(look.middle_supports)) };
  }
  function beamKind(look) {
    const { wallL, wallR, freeL, freeR, triangles } = endsOf(look);
    if (triangles >= 3 && !wallL && !wallR) return { kind: "continuous_beam", supports: "other", fixedRight: false };
    if (freeL !== freeR) return { kind: "cantilever", supports: "fixed_free", fixedRight: wallR && !wallL ? true : wallL && !wallR ? false : freeL };
    if (wallL && wallR) return { kind: "simple_beam", supports: "fixed_fixed", fixedRight: false };
    if (wallL || wallR) return { kind: "simple_beam", supports: wallR && !wallL ? "pinned_fixed" : "fixed_pinned", fixedRight: false };
    return { kind: "simple_beam", supports: "pin_roller", fixedRight: false };
  }
  function sketchToForm(look, numbers) {
    const us = look.units === "ft and kips";
    const len = (x) => r3(us ? x * FT : x), force = (x) => r3(us ? x * KIP : x), line = (x) => r3(us ? x * KIP_FT : x);
    const loadsAt = (values2, at2) => values2.map((v, i) => ({ value_kN: force(v), position_m: len(at2[i]), direction: "down" }));
    const material = look.material ?? "unspecified";
    if (look.structure === "frame") {
      const n2 = numbers;
      const bays = list(n2.bay_widths), heights = list(n2.story_heights), width = bays.length ? sum(bays) / bays.length : 0, totalW = pos(n2.total_width);
      const cols = Math.round(pos(n2.columns)), own = totalW > 0 && width > 0 && !close(totalW, sum(bays));
      const nb = own && Math.round(totalW / width) >= 1 ? Math.round(totalW / width) : cols >= 2 ? cols - 1 : bays.length;
      const stories = Math.max(1, Math.round(pos(n2.floors)) || heights.length), h = len(heights.length ? sum(heights) / heights.length : 0);
      const raw = Array.isArray(n2.sideways_loads) ? n2.sideways_loads : [];
      const counting = raw.length >= 2 && raw.every((p) => typeof p === "object" && p && p.value === p.level);
      const side = counting ? [] : list(raw.map((p) => typeof p === "number" ? p : p?.value));
      const loads2 = side.map((v, i) => ({ value_kN: force(v), position_m: r3(h * Math.max(1, stories - i)), direction: "sideways" }));
      return completeForm({
        kind: "frame",
        bays: Math.max(1, nb),
        bay_width_m: len(own ? totalW / Math.max(1, nb) : width),
        stories,
        story_height_m: h,
        // The model answers "pinned" for most bases; a hatched line it reads as a wall at either end means fixed.
        supports: look.base === "fixed" || endsOf(look).wallL || endsOf(look).wallR ? "fixed_bases" : "pinned_bases",
        material,
        uniform_load_kN_per_m: line(pos(n2.uniform_load)),
        point_loads: loads2
      });
    }
    if (look.structure === "truss") {
      const n2 = numbers;
      const { lengths: lengths2, L: L2 } = lengthsOf(n2.lengths, n2.total);
      const equal = lengths2.length >= 3 && lengths2.every((x) => close(x, lengths2[0])) && (total0(n2) === 0 || close(sum(lengths2), total0(n2)));
      const type = n2.written_name && n2.written_name !== "none" ? n2.written_name.toLowerCase() : !n2.verticals || n2.diagonals === "zigzag" ? "warren" : n2.diagonals === "up to the middle" ? "howe" : "pratt";
      return completeForm({
        kind: "truss",
        length_m: len(total0(n2) > 0 ? total0(n2) : L2),
        depth_m: len(pos(n2.depth)),
        panels: equal ? lengths2.length : Math.round(pos(n2.panels)),
        truss_type: type,
        supports: "pin_roller",
        material,
        point_loads: loadsAt(list(n2.point_loads), placeLoads(list(n2.point_loads).length, lengths2, L2, null))
      });
    }
    const n = numbers;
    const { lengths, L } = lengthsOf(n.lengths, n.total);
    const { kind, supports, fixedRight } = beamKind(look);
    const w = line(pos(n.uniform_load));
    const values = list(n.point_loads);
    const at = placeLoads(values.length, lengths, L, kind === "cantilever" ? fixedRight ? "left" : "right" : null);
    const loads = loadsAt(values, at.map((x) => fixedRight ? L - x : x));
    if (kind === "continuous_beam") {
      const equal = lengths.length >= 2 && lengths.length <= 8 && lengths.every((x) => close(x, lengths[0]));
      const spans = equal ? lengths.length : Math.max(2, endsOf(look).triangles - 1);
      return completeForm({ kind, spans, span_m: len(L / spans), supports, material, uniform_load_kN_per_m: w, point_loads: loads });
    }
    return completeForm({ kind, length_m: len(L), supports, material, uniform_load_kN_per_m: w, point_loads: loads });
  }
  function numbersQuestion(look) {
    return look.structure === "frame" ? { prompt: FRAME_PROMPT, schema: FRAME_SCHEMA } : look.structure === "truss" ? { prompt: TRUSS_PROMPT, schema: TRUSS_SCHEMA } : { prompt: BEAM_PROMPT, schema: BEAM_SCHEMA };
  }
  function parseJSON(raw) {
    try {
      const v = JSON.parse(raw);
      return v && typeof v === "object" ? v : null;
    } catch {
      return null;
    }
  }
  async function readSketch(ask, prompts) {
    const look = parseJSON(await ask(prompts?.look ?? LOOK_PROMPT, LOOK_SCHEMA));
    if (!look) return null;
    const q = numbersQuestion(look);
    const p = prompts?.[look.structure === "frame" ? "frame" : look.structure === "truss" ? "truss" : "beam"] ?? q.prompt;
    const numbers = parseJSON(await ask(p, q.schema));
    if (!numbers) return null;
    return { form: sketchToForm(look, numbers), look, numbers };
  }

  // tools/on-device-eval/checks.ts
  var near22 = (field, v) => C.num(field, v, 0.02);
  function sketchChecks(t) {
    const pts = (dir) => C.points(t.point_loads.filter((p) => p.direction === dir).map((p) => ({ value: p.value_kN, at: p.position_m, dir })));
    const mat = t.material !== "unspecified" ? [C.eq("material", t.material)] : [];
    switch (t.kind) {
      case "simple_beam":
        return all(C.eq("kind", "simple_beam"), near22("length_m", t.length_m), C.eq("supports", t.supports), near22("uniform_load_kN_per_m", t.uniform_load_kN_per_m), pts("down"), ...mat);
      case "cantilever":
        return all(C.eq("kind", "cantilever"), near22("length_m", t.length_m), near22("uniform_load_kN_per_m", t.uniform_load_kN_per_m), pts("down"), ...mat);
      case "continuous_beam":
        return all(C.eq("kind", "continuous_beam"), C.eq("spans", t.spans), near22("span_m", t.span_m), near22("uniform_load_kN_per_m", t.uniform_load_kN_per_m), ...mat);
      case "frame":
        return all(C.eq("kind", "frame"), C.eq("bays", t.bays), C.eq("stories", t.stories), near22("bay_width_m", t.bay_width_m), near22("story_height_m", t.story_height_m), C.eq("supports", t.supports), near22("uniform_load_kN_per_m", t.uniform_load_kN_per_m), pts("sideways"), ...mat);
      case "truss":
        return all(C.eq("kind", "truss"), near22("length_m", t.length_m), near22("depth_m", t.depth_m), C.eq("panels", t.panels), ...t.truss_type !== "none" ? [C.eq("truss_type", t.truss_type)] : []);
      default:
        return all(C.eq("kind", t.kind));
    }
  }

  // tools/on-device-eval/run.ts
  var IMG = "https://raw.githubusercontent.com/hse95/nodal/main/docs/demo/";
  var CLAUDE_MODEL = "claude-sonnet-5-5";
  var W = window;
  var redact = (s) => s.replace(/sk-ant-[A-Za-z0-9_-]+/g, "sk-ant-\u2026");
  async function image(name) {
    const res = await fetch(name.includes("/") ? "https://raw.githubusercontent.com/hse95/nodal/experiment/on-device-ai/" + name : IMG + name + ".png");
    if (!res.ok) throw new Error(`image ${name}: ${res.status}`);
    const bmp = await createImageBitmap(await res.blob()), k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob((b) => r(b), "image/jpeg", 0.9));
    const url = c.toDataURL("image/jpeg", 0.9);
    return { blob, b64: url.slice(url.indexOf(",") + 1) };
  }
  async function nano(base, c, img, refine) {
    const s = await base.clone();
    try {
      const text = refine ? toSI(c.text) : c.text;
      const content = img ? [{ type: "text", value: text }, { type: "image", value: img.blob }] : [{ type: "text", value: text }];
      const raw = String(await s.prompt([{ role: "user", content }], { responseConstraint: FORM_SCHEMA }));
      if (!refine) return { answer: raw };
      const f = parseForm(raw);
      return { answer: f ? JSON.stringify(refineForm(completeForm(f), text)) : raw };
    } finally {
      s.destroy();
    }
  }
  async function claude(key, c, img, instructions) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify({
        // This model does not accept a forced tool choice, so it is told to call the one tool; a JSON reply in text counts too.
        model: CLAUDE_MODEL,
        max_tokens: 1024,
        system: instructions + "\nAnswer by calling the structure_form tool exactly once.",
        tools: [{ name: "structure_form", description: "The form describing the structure.", input_schema: FORM_SCHEMA }],
        messages: [{ role: "user", content: img ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: img.b64 } }, { type: "text", text: c.text }] : c.text }]
      })
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${res.status} ${redact(String(j?.error?.message ?? "")).slice(0, 200)}`);
    const tool = (j.content ?? []).find((b) => b.type === "tool_use");
    const text = (j.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");
    return { answer: tool ? JSON.stringify(tool.input) : text, tokens: { in: j.usage?.input_tokens ?? 0, out: j.usage?.output_tokens ?? 0 } };
  }
  function summarize(runs) {
    const by = (m) => runs.filter((r) => r.model === m);
    const med = (a) => {
      const s = [...a].sort((x, y) => x - y);
      return s.length ? Math.round(s[s.length >> 1]) : 0;
    };
    const out = {};
    for (const m of ["nano", "claude"]) {
      const r = by(m);
      if (!r.length) continue;
      const perCase = {};
      for (const c of CASES) {
        const rc = r.filter((x) => x.case === c.id);
        if (rc.length) perCase[c.id] = `${rc.filter((x) => x.correct).length}/${rc.length}`;
      }
      out[m] = {
        runs: r.length,
        correct: r.filter((x) => x.correct).length,
        valid: r.filter((x) => x.valid).length,
        errors: r.filter((x) => x.error).length,
        checksPassed: `${r.reduce((s, x) => s + x.passed, 0)}/${r.reduce((s, x) => s + x.total, 0)}`,
        medianMs: med(r.map((x) => x.ms)),
        slowestMs: Math.round(Math.max(...r.map((x) => x.ms))),
        tokensIn: r.reduce((s, x) => s + (x.tokens?.in ?? 0), 0),
        tokensOut: r.reduce((s, x) => s + (x.tokens?.out ?? 0), 0),
        perCase
      };
    }
    return out;
  }
  function panel() {
    let p = document.getElementById("eval-panel");
    if (!p) {
      p = document.createElement("div");
      p.id = "eval-panel";
      Object.assign(p.style, { position: "fixed", right: "16px", top: "16px", zIndex: "99999", width: "420px", maxHeight: "80vh", overflow: "auto", background: "#fff", color: "#111", font: "12px/1.4 system-ui", padding: "12px", border: "1px solid #ccc", borderRadius: "10px", boxShadow: "0 4px 20px rgba(0,0,0,.15)", whiteSpace: "pre-wrap" });
      document.body.appendChild(p);
    }
    return p;
  }
  W.__evalStart = (o = {}) => {
    const reps = o.reps ?? 3, models = o.models ?? ["nano", "claude"], cases = CASES.filter((c) => (!o.only || o.only.includes(c.id)) && (o.held === void 0 || !!c.held === o.held));
    const INSTR = o.v1 ? FORM_INSTRUCTIONS_V1 : FORM_INSTRUCTIONS;
    const state = W.__eval = { status: "starting", done: 0, total: cases.length * reps * models.length, runs: [] };
    const show2 = () => {
      panel().textContent = `On-device experiment: ${state.status}
${state.done} of ${state.total} answers

` + (state.summary ? JSON.stringify(state.summary, null, 1) : "");
    };
    void (async () => {
      try {
        const images = {};
        for (const c of cases) if (c.image && !images[c.image]) images[c.image] = await image(c.image);
        for (const m of models) {
          let base = null, key = "";
          if (m === "nano") {
            state.status = "starting Gemini Nano";
            show2();
            base = await LanguageModel.create({ initialPrompts: [{ role: "system", content: INSTR }], expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }] });
          } else {
            key = localStorage.getItem("nodal.ai.key") ?? sessionStorage.getItem("nodal.ai.key") ?? "";
            if (!key) {
              state.status = "no Anthropic key saved in Nodal: Claude skipped";
              show2();
              continue;
            }
          }
          for (let rep = 1; rep <= reps; rep++) for (const c of cases) {
            state.status = `${m === "nano" ? "Gemini Nano" : "Claude Sonnet 5.5"}: ${c.id} (run ${rep})`;
            show2();
            const t0 = performance.now(), img = c.image ? images[c.image] : void 0;
            let run;
            try {
              const r = m === "nano" ? await nano(base, c, img, !o.v1) : await claude(key, c, img, INSTR);
              const form = parseForm(r.answer), s = score(form, c.expect);
              run = { model: m, case: c.id, rep, ms: performance.now() - t0, answer: r.answer.slice(0, 1500), valid: s.valid, correct: s.correct, passed: s.passed, total: s.total, failed: s.failed.map((f) => `${f.field}: got ${JSON.stringify(f.got)}, want ${f.want}`), tokens: "tokens" in r ? r.tokens : void 0 };
            } catch (e) {
              run = { model: m, case: c.id, rep, ms: performance.now() - t0, answer: "", valid: false, correct: false, passed: 0, total: 1, failed: ["error"], error: redact(String(e?.message ?? e)).slice(0, 300) };
            }
            state.runs.push(run);
            state.done++;
            state.summary = summarize(state.runs);
            show2();
          }
          base?.destroy?.();
        }
        state.status = "done";
      } catch (e) {
        state.status = "failed: " + redact(String(e?.message ?? e));
      }
      state.summary = summarize(state.runs);
      show2();
    })();
  };
  W.__corrStart = (o = {}) => {
    const reps = o.reps ?? 3, cases = CORRECTION_CASES.filter((c) => !o.only || o.only.includes(c.id));
    const state = W.__eval = { status: "starting", done: 0, total: cases.length * reps, runs: [] };
    const show2 = () => {
      panel().textContent = `Corrections: ${state.status}
${state.done} of ${state.total}

` + (state.summary ? JSON.stringify(state.summary, null, 1) : "");
    };
    void (async () => {
      try {
        const base = await LanguageModel.create({ initialPrompts: [{ role: "system", content: FORM_INSTRUCTIONS }], expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }] });
        for (let rep = 1; rep <= reps; rep++) for (const c of cases) {
          state.status = `${c.id} (run ${rep})`;
          show2();
          const t0 = performance.now();
          let run;
          try {
            const s = await base.clone();
            let raw = "";
            try {
              raw = String(await s.prompt([{ role: "user", content: [{ type: "text", value: correctionPrompt(c.base, toSI(c.text)) }] }], { responseConstraint: FORM_SCHEMA }));
            } finally {
              s.destroy();
            }
            const rawForm = parseForm(raw), rs = score(rawForm ? completeForm(rawForm) : null, c.expect);
            const fin = finishCorrection(c.base, raw, c.text), fs = score(fin, c.expect);
            run = {
              model: "nano",
              case: c.id,
              rep,
              ms: performance.now() - t0,
              answer: JSON.stringify(fin).slice(0, 1500),
              valid: fs.valid,
              correct: fs.correct,
              passed: fs.passed,
              total: fs.total,
              failed: fs.failed.map((f) => `${f.field}: got ${JSON.stringify(f.got)}, want ${f.want}`),
              error: rs.correct ? void 0 : "raw: " + rs.failed.map((f) => `${f.field}: got ${JSON.stringify(f.got)}`).join("; ").slice(0, 400)
            };
            run.rawCorrect = rs.correct;
          } catch (e) {
            run = { model: "nano", case: c.id, rep, ms: performance.now() - t0, answer: "", valid: false, correct: false, passed: 0, total: 1, failed: ["error"], error: redact(String(e?.message ?? e)).slice(0, 300) };
          }
          state.runs.push(run);
          state.done++;
          const rawOk = state.runs.filter((r) => r.rawCorrect).length;
          state.summary = { ...summarize(state.runs), rawCorrect: rawOk };
          show2();
        }
        base.destroy?.();
        state.status = "done";
      } catch (e) {
        state.status = "failed: " + redact(String(e?.message ?? e));
      }
      show2();
    })();
  };
  W.__sketchStart = (o) => {
    const reps = o.reps ?? 1;
    const state = W.__eval = { status: "starting", done: 0, total: 0, runs: [] };
    const show2 = () => {
      panel().textContent = `Sketches: ${state.status}
${state.done} of ${state.total}

` + (state.summary ? JSON.stringify(state.summary, null, 1) : "");
    };
    void (async () => {
      try {
        const all0 = await (await fetch(o.base + "cases.json")).json();
        const cases = all0.filter((c) => !o.only || o.only.includes(c.id));
        state.total = cases.length * reps;
        const instructions = o.alt && W.__instructions ? W.__instructions : FORM_INSTRUCTIONS;
        const base = await LanguageModel.create({ initialPrompts: [{ role: "system", content: instructions }], expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }] });
        const reader = o.twoStep ? await LanguageModel.create({ expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }] }) : null;
        const make = () => LanguageModel.create({ expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }], ...o.sampling ?? {} });
        let plain = o.read ? await make() : null;
        const images = /* @__PURE__ */ new Map();
        for (let rep = 1; rep <= reps; rep++) for (const c of cases) {
          if (o.read && rep > 1 && c === cases[0]) {
            plain?.destroy?.();
            plain = await make();
          }
          state.status = `${c.id} (run ${rep})`;
          show2();
          const t0 = performance.now();
          let run;
          try {
            if (!images.has(c.image)) images.set(c.image, await (await fetch(o.base + c.image)).blob());
            const blob = images.get(c.image);
            if (o.read) {
              const one = o.oneSession ? await plain.clone() : null;
              let first = true;
              const ask = async (prompt, schema) => {
                if (one) {
                  const content = first ? [{ type: "text", value: prompt }, { type: "image", value: blob }] : [{ type: "text", value: prompt }];
                  first = false;
                  return String(await one.prompt([{ role: "user", content }], { responseConstraint: schema }));
                }
                const s2 = await plain.clone();
                try {
                  return String(await s2.prompt([{ role: "user", content: [{ type: "text", value: prompt }, { type: "image", value: blob }] }], { responseConstraint: schema }));
                } finally {
                  s2.destroy();
                }
              };
              const got = await readSketch(ask, W.__sketchPrompts).finally(() => one?.destroy());
              const sc2 = score(got?.form ?? null, sketchChecks(c.truth));
              run = {
                model: "nano",
                case: c.id,
                rep,
                ms: performance.now() - t0,
                answer: JSON.stringify(got?.form ?? null).slice(0, 1200),
                valid: sc2.valid,
                correct: sc2.correct,
                passed: sc2.passed,
                total: sc2.total,
                failed: sc2.failed.map((x) => `${x.field}: got ${JSON.stringify(x.got)}, want ${x.want}`)
              };
              Object.assign(run, { rawCorrect: sc2.correct, kind: c.truth.kind, look: got?.look, numbers: got?.numbers });
              state.runs.push(run);
              state.done++;
              state.summary = { correct: state.runs.filter((r) => r.correct).length, of: state.done, medianMs: Math.round([...state.runs].map((r) => r.ms).sort((a, b) => a - b)[Math.floor(state.runs.length / 2)]) };
              show2();
              continue;
            }
            let request = "Build the model in this hand sketch.";
            if (reader) {
              const r = await reader.clone();
              try {
                request += "\nWhat the sketch shows, read first: " + String(await r.prompt([{ role: "user", content: [{ type: "text", value: W.__readFirst ?? "List every number and label written on this sketch and what each one labels, the symbol drawn at each support, and the arrows." }, { type: "image", value: blob }] }])).slice(0, 1500);
              } finally {
                r.destroy();
              }
            }
            const s = await base.clone();
            let raw = "";
            try {
              raw = String(await s.prompt([{ role: "user", content: [{ type: "text", value: request }, { type: "image", value: blob }] }], { responseConstraint: FORM_SCHEMA }));
            } finally {
              s.destroy();
            }
            const f = parseForm(raw), fin = f ? refineForm(completeForm(f), request) : null, sc = score(fin, sketchChecks(c.truth));
            const rs = score(f ? completeForm(f) : null, sketchChecks(c.truth));
            run = {
              model: "nano",
              case: c.id,
              rep,
              ms: performance.now() - t0,
              answer: JSON.stringify(fin).slice(0, 1200),
              valid: sc.valid,
              correct: sc.correct,
              passed: sc.passed,
              total: sc.total,
              failed: sc.failed.map((x) => `${x.field}: got ${JSON.stringify(x.got)}, want ${x.want}`)
            };
            run.rawCorrect = rs.correct;
            run.kind = c.truth.kind;
            if (reader) run.read = request.slice(0, 600);
          } catch (e) {
            run = { model: "nano", case: c.id, rep, ms: performance.now() - t0, answer: "", valid: false, correct: false, passed: 0, total: 1, failed: ["error"], error: redact(String(e?.message ?? e)).slice(0, 300) };
          }
          state.runs.push(run);
          state.done++;
          state.summary = { correct: state.runs.filter((r) => r.correct).length, of: state.done, medianMs: Math.round([...state.runs].map((r) => r.ms).sort((a, b) => a - b)[Math.floor(state.runs.length / 2)]) };
          show2();
        }
        base.destroy?.();
        reader?.destroy?.();
        plain?.destroy?.();
        state.status = "done";
      } catch (e) {
        state.status = "failed: " + redact(String(e?.message ?? e));
      }
      show2();
    })();
  };
})();
