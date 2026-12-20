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
      supports: { type: "string", enum: ["pin_roller", "fixed_free", "fixed_fixed", "pinned_pinned", "fixed_bases", "pinned_bases", "other"] },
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

SUPPORTS. simple_beam: pin_roller, unless the request says fixed at both ends (fixed_fixed) or two pins (pinned_pinned). cantilever: fixed_free. frame: fixed_bases unless the request says pinned.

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
    }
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
    let t = text;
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
      else if (has(t, /simply[- ]supported/) || !["pin_roller", "pinned_pinned", "fixed_fixed"].includes(f.supports)) f.supports = "pin_roller";
    }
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
        f.bays = 1;
        f.stories = 1;
      }
      if (has(t, /\bpinned\b|\bpin[- ]?(?:based|bases|supports?)\b/) && !has(t, /\bfixed\b/)) f.supports = "pinned_bases";
      else if (has(t, /\bfixed\b/) && !has(t, /\bpinned\b/)) f.supports = "fixed_bases";
    }
    if (f.kind === "frame" && f.stories >= 1 && f.story_height_m > 0) {
      const side = f.point_loads.filter((p) => p.direction === "sideways"), top = f.stories * f.story_height_m;
      if (side.length >= 1 && has(t, /\b(every|each) (floor|story|storey|level)\b/)) {
        f.point_loads = [...f.point_loads.filter((p) => p.direction !== "sideways"), ...Array.from({ length: f.stories }, (_, k) => ({ value_kN: side[0].value_kN, position_m: (k + 1) * f.story_height_m, direction: "sideways" }))];
      } else if (side.length === 1 && has(t, /\b(at the top|at roof|roof level|at the eaves?|top of the frame)\b/)) side[0].position_m = top;
    }
    return f;
  }

  // node_modules/solid-js/dist/solid.js
  var IS_DEV = false;
  var equalFn = (a, b) => a === b;
  var signalOptions = {
    equals: equalFn
  };
  var ERROR = null;
  var runEffects = runQueue;
  var STALE = 1;
  var PENDING = 2;
  var Owner = null;
  var Transition = null;
  var Scheduler = null;
  var ExternalSourceConfig = null;
  var Listener = null;
  var Updates = null;
  var Effects = null;
  var ExecCount = 0;
  function createSignal(value, options) {
    options = options ? Object.assign({}, signalOptions, options) : signalOptions;
    const s = {
      value,
      observers: null,
      observerSlots: null,
      comparator: options.equals || void 0
    };
    const setter = (value2) => {
      if (typeof value2 === "function") {
        if (Transition && Transition.running && Transition.sources.has(s)) value2 = value2(s.tValue);
        else value2 = value2(s.value);
      }
      return writeSignal(s, value2);
    };
    return [readSignal.bind(s), setter];
  }
  function untrack(fn) {
    if (!ExternalSourceConfig && Listener === null) return fn();
    const listener = Listener;
    Listener = null;
    try {
      if (ExternalSourceConfig) return ExternalSourceConfig.untrack(fn);
      return fn();
    } finally {
      Listener = listener;
    }
  }
  var [transPending, setTransPending] = /* @__PURE__ */ createSignal(false);
  function repairObserverSlots(source) {
    source.observerSlots = source.observers.map((observer, slot) => {
      const sources = observer.sources;
      if (!sources) return -1;
      for (let i = sources.length - 1; i >= 0; i--) {
        if (sources[i] === source && observer.sourceSlots && observer.sourceSlots[i] === slot) return i;
      }
      return sources.lastIndexOf(source);
    });
  }
  function readSignal() {
    const runningTransition = Transition && Transition.running;
    if (this.sources && (runningTransition ? this.tState : this.state)) {
      if ((runningTransition ? this.tState : this.state) === STALE) updateComputation(this);
      else {
        const updates = Updates;
        Updates = null;
        runUpdates(() => lookUpstream(this), false);
        Updates = updates;
      }
    }
    if (Listener) {
      const observers = this.observers;
      if (!observers || observers[observers.length - 1] !== Listener) {
        const sSlot = observers ? observers.length : 0;
        if (!Listener.sources) {
          const sources = [this];
          const sourceSlots = [sSlot];
          Listener.sources = sources;
          Listener.sourceSlots = sourceSlots;
        } else {
          Listener.sources.push(this);
          Listener.sourceSlots.push(sSlot);
        }
        if (!observers) {
          const newObservers = [Listener];
          const newObserverSlots = [Listener.sources.length - 1];
          this.observers = newObservers;
          this.observerSlots = newObserverSlots;
        } else {
          if (!this.observerSlots || this.observerSlots.length !== observers.length) repairObserverSlots(this);
          observers.push(Listener);
          this.observerSlots.push(Listener.sources.length - 1);
        }
      }
    }
    if (runningTransition && Transition.sources.has(this)) return this.tValue;
    return this.value;
  }
  function writeSignal(node, value, isComp) {
    let current = Transition && Transition.running && Transition.sources.has(node) ? node.tValue : node.value;
    if (!node.comparator || !node.comparator(current, value)) {
      if (Transition) {
        const TransitionRunning = Transition.running;
        if (TransitionRunning || !isComp && Transition.sources.has(node)) {
          Transition.sources.add(node);
          node.tValue = value;
        }
        if (!TransitionRunning) node.value = value;
      } else node.value = value;
      if (node.observers && node.observers.length) {
        runUpdates(() => {
          for (let i = 0; i < node.observers.length; i += 1) {
            const o = node.observers[i];
            const TransitionRunning = Transition && Transition.running;
            if (TransitionRunning && Transition.disposed.has(o)) continue;
            if (TransitionRunning ? !o.tState : !o.state) {
              if (o.pure) Updates.push(o);
              else Effects.push(o);
              if (o.observers) markDownstream(o);
            }
            if (!TransitionRunning) o.state = STALE;
            else o.tState = STALE;
          }
          if (Updates.length > 1e6) {
            Updates = [];
            if (IS_DEV) ;
            throw new Error();
          }
        }, false);
      }
    }
    return value;
  }
  function updateComputation(node) {
    if (!node.fn) return;
    cleanNode(node, true);
    const time = ExecCount;
    runComputation(node, Transition && Transition.running && Transition.sources.has(node) ? node.tValue : node.value, time);
    if (Transition && !Transition.running && Transition.sources.has(node)) {
      queueMicrotask(() => {
        runUpdates(() => {
          Transition && (Transition.running = true);
          Listener = Owner = node;
          runComputation(node, node.tValue, time);
          Listener = Owner = null;
        }, false);
      });
    }
  }
  function runComputation(node, value, time) {
    let nextValue;
    const owner = Owner, listener = Listener;
    Listener = Owner = node;
    try {
      nextValue = node.fn(value);
    } catch (err) {
      if (node.pure) {
        if (Transition && Transition.running) {
          node.tState = STALE;
          node.tOwned && node.tOwned.forEach((n) => cleanNode(n));
          node.tOwned = void 0;
        } else {
          node.state = STALE;
          node.owned && node.owned.forEach((n) => cleanNode(n));
          node.owned = null;
        }
      }
      node.updatedAt = time + 1;
      return handleError(err);
    } finally {
      Listener = listener;
      Owner = owner;
    }
    if (!node.updatedAt || node.updatedAt <= time) {
      if (node.updatedAt != null && "observers" in node) {
        writeSignal(node, nextValue, true);
      } else if (Transition && Transition.running && node.pure) {
        if (!Transition.sources.has(node)) node.value = nextValue;
        Transition.sources.add(node);
        node.tValue = nextValue;
      } else node.value = nextValue;
      node.updatedAt = time;
    }
  }
  function runTop(node) {
    const runningTransition = Transition && Transition.running;
    if ((runningTransition ? node.tState : node.state) === 0) return;
    if ((runningTransition ? node.tState : node.state) === PENDING) return lookUpstream(node);
    if (node.suspense && untrack(node.suspense.inFallback)) return node.suspense.effects.push(node);
    const ancestors = [node];
    while ((node = node.owner) && (!node.updatedAt || node.updatedAt < ExecCount)) {
      if (runningTransition && Transition.disposed.has(node)) return;
      if (runningTransition ? node.tState : node.state) ancestors.push(node);
    }
    for (let i = ancestors.length - 1; i >= 0; i--) {
      node = ancestors[i];
      if (runningTransition) {
        let top = node, prev = ancestors[i + 1];
        while ((top = top.owner) && top !== prev) {
          if (Transition.disposed.has(top)) return;
        }
      }
      if ((runningTransition ? node.tState : node.state) === STALE) {
        updateComputation(node);
      } else if ((runningTransition ? node.tState : node.state) === PENDING) {
        const updates = Updates;
        Updates = null;
        runUpdates(() => lookUpstream(node, ancestors[0]), false);
        Updates = updates;
      }
    }
  }
  function runUpdates(fn, init) {
    if (Updates) return fn();
    let wait = false;
    if (!init) Updates = [];
    if (Effects) wait = true;
    else Effects = [];
    ExecCount++;
    try {
      const res = fn();
      completeUpdates(wait);
      return res;
    } catch (err) {
      if (!wait) Effects = null;
      Updates = null;
      handleError(err);
    }
  }
  function completeUpdates(wait) {
    if (Updates) {
      if (Scheduler && Transition && Transition.running) scheduleQueue(Updates);
      else runQueue(Updates);
      Updates = null;
    }
    if (wait) return;
    let res;
    if (Transition) {
      if (!Transition.promises.size && !Transition.queue.size) {
        const sources = Transition.sources;
        const disposed = Transition.disposed;
        Effects.push.apply(Effects, Transition.effects);
        res = Transition.resolve;
        for (const e2 of Effects) {
          "tState" in e2 && (e2.state = e2.tState);
          delete e2.tState;
        }
        Transition = null;
        runUpdates(() => {
          for (const d of disposed) cleanNode(d);
          for (const v of sources) {
            v.value = v.tValue;
            if (v.owned) {
              for (let i = 0, len = v.owned.length; i < len; i++) cleanNode(v.owned[i]);
            }
            if (v.tOwned) v.owned = v.tOwned;
            delete v.tValue;
            delete v.tOwned;
            v.tState = 0;
          }
          setTransPending(false);
        }, false);
      } else if (Transition.running) {
        Transition.running = false;
        Transition.effects.push.apply(Transition.effects, Effects);
        Effects = null;
        setTransPending(true);
        return;
      }
    }
    const e = Effects;
    Effects = null;
    if (e.length) runUpdates(() => runEffects(e), false);
    if (res) res();
  }
  function runQueue(queue) {
    for (let i = 0; i < queue.length; i++) runTop(queue[i]);
  }
  function scheduleQueue(queue) {
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      const tasks = Transition.queue;
      if (!tasks.has(item)) {
        tasks.add(item);
        Scheduler(() => {
          tasks.delete(item);
          runUpdates(() => {
            Transition.running = true;
            runTop(item);
          }, false);
          Transition && (Transition.running = false);
        });
      }
    }
  }
  function lookUpstream(node, ignore) {
    const runningTransition = Transition && Transition.running;
    if (runningTransition) node.tState = 0;
    else node.state = 0;
    for (let i = 0; i < node.sources.length; i += 1) {
      const source = node.sources[i];
      if (source.sources) {
        const state = runningTransition ? source.tState : source.state;
        if (state === STALE) {
          if (source !== ignore && (!source.updatedAt || source.updatedAt < ExecCount)) runTop(source);
        } else if (state === PENDING) lookUpstream(source, ignore);
      }
    }
  }
  function markDownstream(node) {
    const runningTransition = Transition && Transition.running;
    for (let i = 0; i < node.observers.length; i += 1) {
      const o = node.observers[i];
      if (runningTransition ? !o.tState : !o.state) {
        if (runningTransition) o.tState = PENDING;
        else o.state = PENDING;
        if (o.pure) Updates.push(o);
        else Effects.push(o);
        o.observers && markDownstream(o);
      }
    }
  }
  function releaseTransitionSource(node) {
    if (Transition && Transition.sources.has(node)) {
      Transition.sources.delete(node);
      delete node.tValue;
    }
  }
  function cleanNode(node, recompute) {
    let i;
    if (node.sources) {
      while (node.sources.length) {
        const source = node.sources.pop(), index = node.sourceSlots.pop(), obs = source.observers;
        if (obs && obs.length) {
          if (!source.observerSlots || source.observerSlots.length !== obs.length) repairObserverSlots(source);
          const n = obs.pop(), s = source.observerSlots.pop();
          if (index < obs.length) {
            n.sourceSlots[s] = index;
            obs[index] = n;
            source.observerSlots[index] = s;
          }
        }
        if (!recompute && (!obs || !obs.length) && Transition) releaseTransitionSource(source);
      }
    }
    if (node.tOwned) {
      for (i = node.tOwned.length - 1; i >= 0; i--) cleanNode(node.tOwned[i]);
      delete node.tOwned;
    }
    if (Transition && Transition.running && node.pure) {
      reset(node, true);
    } else if (node.owned) {
      for (i = node.owned.length - 1; i >= 0; i--) cleanNode(node.owned[i]);
      node.owned = null;
    }
    if (!recompute) releaseTransitionSource(node);
    if (node.cleanups) {
      for (i = node.cleanups.length - 1; i >= 0; i--) node.cleanups[i]();
      node.cleanups = null;
    }
    if (Transition && Transition.running) node.tState = 0;
    else node.state = 0;
  }
  function reset(node, top) {
    if (!top) {
      node.tState = 0;
      Transition.disposed.add(node);
      releaseTransitionSource(node);
    }
    if (node.owned) {
      for (let i = 0; i < node.owned.length; i++) reset(node.owned[i]);
    }
  }
  function castError(err) {
    if (err instanceof Error) return err;
    return new Error(typeof err === "string" ? err : "Unknown error", {
      cause: err
    });
  }
  function runErrors(err, fns, owner) {
    try {
      for (const f of fns) f(err);
    } catch (e) {
      handleError(e, owner && owner.owner || null);
    }
  }
  function handleError(err, owner = Owner) {
    const fns = ERROR && owner && owner.context && owner.context[ERROR];
    const error = castError(err);
    if (!fns) throw error;
    if (Effects) Effects.push({
      fn() {
        runErrors(error, fns, owner);
      },
      state: STALE
    });
    else runErrors(error, fns, owner);
  }

  // src/ai/nano.ts
  var [nanoState, setNanoState] = createSignal("checking");
  var [nanoProgress, setNanoProgress] = createSignal(0);
  var [nanoError, setNanoError] = createSignal("");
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
    const show = () => {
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
            show();
            base = await LanguageModel.create({ initialPrompts: [{ role: "system", content: INSTR }], expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }] });
          } else {
            key = localStorage.getItem("nodal.ai.key") ?? sessionStorage.getItem("nodal.ai.key") ?? "";
            if (!key) {
              state.status = "no Anthropic key saved in Nodal: Claude skipped";
              show();
              continue;
            }
          }
          for (let rep = 1; rep <= reps; rep++) for (const c of cases) {
            state.status = `${m === "nano" ? "Gemini Nano" : "Claude Sonnet 5.5"}: ${c.id} (run ${rep})`;
            show();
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
            show();
          }
          base?.destroy?.();
        }
        state.status = "done";
      } catch (e) {
        state.status = "failed: " + redact(String(e?.message ?? e));
      }
      state.summary = summarize(state.runs);
      show();
    })();
  };
})();
