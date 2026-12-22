(() => {
  // ../../home/claude/nodal/src/ai/basic/form.ts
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

  // ../../home/claude/nodal/src/ai/basic/refine.ts
  var NUM = String.raw`(\d+(?:\.\d+)?)`;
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
        const n = "(\\d+|one|two|three|four|five|six)", words2 = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
        const st = t.match(new RegExp(n + "[\\s-]*(stor(y|ey|ies|eys)|floors?)")), by = t.match(new RegExp(n + "[\\s-]*bays?"));
        f.bays = by ? words2[by[1]] ?? Number(by[1]) : 1;
        f.stories = st ? words2[st[1]] ?? Number(st[1]) : 1;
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

  // ../../home/claude/nodal/src/ai/basic/sketch.ts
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

  // ../../home/claude/nodal/tools/on-device-eval/checks.ts
  var near2 = (field, v) => C.num(field, v, 0.02);
  function sketchChecks(t) {
    const pts = (dir) => C.points(t.point_loads.filter((p) => p.direction === dir).map((p) => ({ value: p.value_kN, at: p.position_m, dir })));
    const mat = t.material !== "unspecified" ? [C.eq("material", t.material)] : [];
    switch (t.kind) {
      case "simple_beam":
        return all(C.eq("kind", "simple_beam"), near2("length_m", t.length_m), C.eq("supports", t.supports), near2("uniform_load_kN_per_m", t.uniform_load_kN_per_m), pts("down"), ...mat);
      case "cantilever":
        return all(C.eq("kind", "cantilever"), near2("length_m", t.length_m), near2("uniform_load_kN_per_m", t.uniform_load_kN_per_m), pts("down"), ...mat);
      case "continuous_beam":
        return all(C.eq("kind", "continuous_beam"), C.eq("spans", t.spans), near2("span_m", t.span_m), near2("uniform_load_kN_per_m", t.uniform_load_kN_per_m), ...mat);
      case "frame":
        return all(C.eq("kind", "frame"), C.eq("bays", t.bays), C.eq("stories", t.stories), near2("bay_width_m", t.bay_width_m), near2("story_height_m", t.story_height_m), C.eq("supports", t.supports), near2("uniform_load_kN_per_m", t.uniform_load_kN_per_m), pts("sideways"), ...mat);
      case "truss":
        return all(C.eq("kind", "truss"), near2("length_m", t.length_m), near2("depth_m", t.depth_m), C.eq("panels", t.panels), ...t.truss_type !== "none" ? [C.eq("truss_type", t.truss_type)] : []);
      default:
        return all(C.eq("kind", t.kind));
    }
  }

  // compare.ts
  var W = window;
  var opts = { expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
  var bases = /* @__PURE__ */ new Map();
  W.__nanoFresh = () => {
    for (const b of bases.values()) b.destroy();
    bases.clear();
  };
  var nano = async (r) => {
    const k = r.system ?? "";
    if (!bases.has(k)) bases.set(k, await LanguageModel.create({ ...opts, ...k ? { initialPrompts: [{ role: "system", content: k }] } : {} }));
    const s = await bases.get(k).clone();
    try {
      return String(await s.prompt([{ role: "user", content: [{ type: "text", value: r.prompt }, { type: "image", value: r.image }] }], r.schema ? { responseConstraint: r.schema } : {}));
    } finally {
      s.destroy();
    }
  };
  var G = W.__G ?? null;
  W.__gemmaLoad = (id = "onnx-community/gemma-4-E2B-it-ONNX", dtype = "q4f16", version = "") => {
    const st = W.__load = { status: "starting", files: {} };
    void (async () => {
      try {
        const T = await import(
          /* @vite-ignore */
          `https://cdn.jsdelivr.net/npm/@huggingface/transformers${version}`
        );
        st.version = T.env?.version;
        const progress_callback = (p) => {
          if (p.status === "progress") st.files[p.file.split("/").pop()] = Math.round(p.progress);
        };
        const processor = await T.AutoProcessor.from_pretrained(id, { progress_callback });
        st.status = "processor ready";
        st.image = JSON.stringify(processor.image_processor?.config ?? {}).slice(0, 700);
        const model = await T.Gemma4ForConditionalGeneration.from_pretrained(id, { dtype, device: "webgpu", progress_callback });
        G = { T, processor, model, id };
        W.__G = G;
        st.status = "ready";
      } catch (e) {
        st.status = "failed: " + String(e?.stack ?? e).slice(0, 600);
      }
    })();
  };
  W.__gemmaKw = {};
  W.__gOpt = W.__gOpt ?? {};
  var gemma = async (r) => {
    const { T, processor, model } = G;
    const text = r.schema ? `${r.prompt}

Reply with only one JSON object that follows this JSON schema, with nothing before or after it:
${JSON.stringify(r.schema)}` : r.prompt;
    const messages = [...r.system ? [{ role: "system", content: r.system }] : [], { role: "user", content: W.__gOpt.textFirst ? [{ type: "text", text }, { type: "image" }] : [{ type: "image" }, { type: "text", text }] }];
    const prompt = processor.apply_chat_template(messages, { enable_thinking: !!W.__gOpt.think, add_generation_prompt: true });
    if (processor.image_processor && W.__gOpt.budget) {
      processor.image_processor.max_soft_tokens = W.__gOpt.budget;
      processor.image_processor.image_seq_length = W.__gOpt.budget;
    }
    const image = await T.RawImage.fromBlob(r.image);
    const inputs = await processor(prompt, image, null, { add_special_tokens: false, ...W.__gemmaKw });
    W.__lastTokens = inputs.input_ids.dims.at(-1);
    const out = await model.generate({ ...inputs, max_new_tokens: W.__gOpt.think ? 2500 : 700, do_sample: false });
    const full = processor.batch_decode(out.slice(null, [inputs.input_ids.dims.at(-1), null]), { skip_special_tokens: false })[0];
    W.__lastFull = full;
    const t = full.split("<channel|>").pop().replace(/<[^<>\n]{1,24}>/g, "").trim();
    return r.schema ? /\{[\s\S]*\}/.exec(t)?.[0] ?? t : t;
  };
  var get = async (u) => (await fetch(u)).blob();
  var clean = (s) => s.toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/×/g, "x").replace(/\s+/g, "").replace(/^[-*•]+|[.,;:]+$/g, "");
  function found(labels, answer) {
    const lines = answer.split(/\n|\||;/).map(clean).filter(Boolean), hit = [], miss = [];
    const exact = [...lines];
    const left = [];
    for (const l of labels) {
      const i = exact.indexOf(clean(l));
      if (i >= 0) {
        exact.splice(i, 1);
        hit.push(l);
      } else left.push(l);
    }
    for (const l of left) {
      const i = exact.findIndex((x) => x.includes(clean(l)) && clean(l).length > 1);
      if (i >= 0) {
        exact[i] = exact[i].replace(clean(l), "");
        hit.push(l);
      } else miss.push(l);
    }
    return { hit, miss, extra: exact.filter((x) => x.length > 0) };
  }
  var words = (s) => s.toLowerCase().replace(/[’‘`]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/ '|' /g, " ").split(/\s+/).filter(Boolean);
  function dist(a, b) {
    let p = b.map((_, j) => j + 1);
    p.unshift(0);
    for (let i = 1; i <= a.length; i++) {
      const q = [i];
      for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      p = q;
    }
    return p[b.length];
  }
  async function pages(n) {
    const out = [];
    for (let p = 0; p < n; p++) {
      const j = await (await fetch(`https://datasets-server.huggingface.co/rows?dataset=Teklia%2FIAM-line&config=default&split=test&offset=${p * 180}&length=4`)).json();
      const c = document.createElement("canvas");
      c.width = 1200;
      c.height = 900;
      const g = c.getContext("2d");
      g.fillStyle = "#fff";
      g.fillRect(0, 0, 1200, 900);
      let y = 120;
      for (const r of j.rows) {
        const b = await createImageBitmap(await get(r.row.image.src)), k = Math.min(1080 / b.width, 0.9);
        g.drawImage(b, 60, y, b.width * k, b.height * k);
        y += Math.max(110, b.height * k + 50);
      }
      out.push({ id: "iam-" + p, blob: await new Promise((r) => c.toBlob((b) => r(b), "image/jpeg", 0.9)), text: j.rows.map((r) => r.row.text).join(" ") });
    }
    return out;
  }
  var LABELS = "Write down every word, number and label that is handwritten on this sketch, exactly as written, one per line. If the same label is written several times, write it as many times. Nothing else.";
  var TEXT = "Write down the handwritten text on this page exactly as it is written. Reply with the text only.";
  W.__compare = (o) => {
    const ask = o.model === "nano" ? nano : gemma, st = W.__cmp = { status: "starting", done: 0, total: 0, runs: [] };
    void (async () => {
      try {
        if (o.model === "nano") W.__nanoFresh();
        const cases = (await (await fetch(o.base + "cases.json")).json()).slice(0, o.n ?? 999), tests = o.tests ?? ["two", "one", "labels", "text"];
        const iam = tests.includes("text") ? (W.__pages ??= await pages(15)).slice(0, o.n ?? 99) : [];
        st.total = cases.length * tests.filter((t) => t !== "text").length + iam.length;
        const rec = async (test, id, f) => {
          st.status = `${test} ${id}`;
          const t0 = performance.now();
          let r;
          try {
            r = await f();
          } catch (e) {
            r = { error: String(e?.message ?? e).slice(0, 200) };
          }
          st.runs.push({ model: o.tag ?? o.model, rep: o.rep ?? 1, test, id, ms: Math.round(performance.now() - t0), ...r });
          st.done++;
        };
        const graded = (f, truth, extra = {}) => {
          const s = score(f, sketchChecks(truth));
          return { correct: s.correct, valid: s.valid, passed: s.passed, total: s.total, failed: s.failed.map((x) => `${x.field}: got ${JSON.stringify(x.got)}, want ${x.want}`), ...extra };
        };
        for (const t of tests) {
          if (t === "text") {
            for (const p of iam) await rec(t, p.id, async () => {
              const a = await ask({ prompt: TEXT, image: p.blob }), w = words(p.text), g = words(a), cw = w.join(" "), cg = g.join(" ");
              return { words: w.length, wordErrors: dist(w, g), chars: cw.length, charErrors: dist([...cw], [...cg]), answer: a.slice(0, 700), want: p.text };
            });
            continue;
          }
          for (const c of cases) {
            const image = await get(o.base + c.image), kind = c.truth.kind;
            if (t === "two") await rec(t, c.id, async () => {
              const raw = [];
              const got = await readSketch(async (prompt, schema) => {
                const a = await ask({ prompt, image, schema });
                raw.push(a.slice(0, 500));
                return a;
              });
              return graded(got?.form ?? null, c.truth, { kind, look: got?.look, numbers: got?.numbers, raw: got ? void 0 : raw });
            });
            if (t === "one") await rec(t, c.id, async () => {
              const q = "Build the model in this hand sketch.", a = await ask({ system: FORM_INSTRUCTIONS, prompt: q, image, schema: FORM_SCHEMA }), f = parseForm(a);
              return graded(f ? refineForm(completeForm(f), q) : null, c.truth, { kind, raw: f ? void 0 : a.slice(0, 400) });
            });
            if (t === "simple") await rec(t, c.id, async () => {
              const a = await ask({ prompt: "What is drawn in this hand sketch: a beam, a frame with columns, or a truss? Answer with one word: beam, frame or truss.", image }), k = (/beam|frame|truss/i.exec(a)?.[0] ?? "").toLowerCase(), want = kind === "frame" ? "frame" : kind === "truss" ? "truss" : "beam";
              const b = await ask({ prompt: "How many supports does the structure in this hand sketch stand on? A support is a triangle, a triangle on small circles, or a hatched wall or base. Answer with one number.", image }), n = Number(/\d+/.exec(b)?.[0] ?? NaN), wn = kind === "cantilever" ? 1 : kind === "continuous_beam" ? c.truth.spans + 1 : kind === "frame" ? c.truth.bays + 1 : 2;
              return { kind, kindOK: k === want, gotKind: k, supOK: n === wn, gotSup: n, wantSup: wn };
            });
            if (t === "labels") await rec(t, c.id, async () => {
              const a = await ask({ prompt: LABELS, image }), r = found(c.labels, a);
              return { kind, hit: r.hit.length, of: c.labels.length, miss: r.miss, extra: r.extra, answer: a.slice(0, 500) };
            });
          }
        }
        st.status = "done";
      } catch (e) {
        st.status = "failed: " + String(e?.stack ?? e).slice(0, 500);
      }
    })();
  };
  W.__cmpReady = true;
})();
