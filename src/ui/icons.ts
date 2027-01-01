/**
 * Icons for every component, and thumbnails for templates, examples and
 * benchmarks. All of them are drawn here, as line drawings on a 24 x 24 grid
 * (thumbnails: 48 x 32), in one small notation so that 250 icons stay short
 * and consistent. Each icon is a list of shapes separated by "|":
 *
 *   p <path>            line in the text color        a <path>   line in the accent color
 *   F <path>            accent outline, lightly filled f <path>   solid accent fill
 *   l x1 y1 x2 y2       line                           L ...      accent line
 *   c x y r             circle                         o x y r    accent circle
 *   C x y r             accent dot (filled)            d x y      small dot in the text color
 *   r x y w h [rx]      rectangle                      R ...      accent rectangle
 *   t x y size text     text                           T ...      accent text
 *
 * The accent color is the color of the component's category, set by the
 * element that shows the icon (CSS variable --ic).
 */

const I: Record<string, string> = {
  // ---- Params
  'param.slider': 'l 2.5 9.5 21.5 9.5|C 9 9.5 4.2|p M4 17v3M12 17v3M20 17v3',
  'param.toggle': 'r 3 7 18 10 5|C 16 12 3',
  'param.valuelist': 'r 4 4 16 16 2|l 8 9 16 9|L 8 12 16 12|l 8 15 13 15',
  'param.panel': 'r 3 4 18 16 2|L 3 8.5 21 8.5|l 6.5 12.5 14 12.5|l 6.5 16 17 16',
  'param.graph': 'r 3 3 18 18 2|a M5.5 18C11 18 10 6 18.5 6',
  'param.color': 'c 12 12 8.5|C 8.5 9.5 1.8|C 15.5 9.5 1.8|C 12 15.5 1.8',
  'param.note': 'p M5 4h14v11l-5 5H5z|a M19 15h-5v5',
  'param.file': 'p M6 3h8l4 4v14H6zM14 3v4h4|a M12 10v7M9 14l3 3 3-3',
  'param.number': 't 12 16.2 11 1.5',
  'param.integer': 't 12 16.2 11 123',
  'param.boolean': 't 12 16 9.5 T/F',
  'param.text': 't 12 16.5 13 Aa',
  'param.point': 'C 12 12 3|l 12 3 12 7|l 12 17 12 21|l 3 12 7 12|l 17 12 21 12',
  'param.vector': 'a M5 19L18.5 5.5M12 5.5h6.5V12|d 5 19',
  'param.plane': 'p M3 17l6-8h12l-6 8z|a M12 13V4',
  'param.curve': 'a M3 17C8 3 14 21 21 7',
  'param.surface': 'F M4 8c5-3 9 3 16 0v8c-7 3-11-3-16 0z',
  'param.mesh': 'p M4 18L12 5l8 13z|a M8 11.5h8l-4 6.5z',
  'param.brep': 'p M4 8v8l8 4 8-4V8|F M4 8l8-4 8 4-8 4z|p M12 12v8',
  'param.geometry': 'c 8 9 4.5|R 11 11 9.5 9.5 1',

  // ---- Math
  'math.add': 't 12 18.5 20 +', 'math.sub': 't 12 18.5 20 −', 'math.mul': 't 12 18.5 20 ×', 'math.div': 't 12 18.5 20 ÷',
  'math.neg': 't 12 16.5 13 −x', 'math.abs': 't 12 16.5 13 ∣x∣', 'math.sqrt': 't 12 16.5 13 √x',
  'math.sin': 't 12 16 10.5 sin', 'math.cos': 't 12 16 10.5 cos', 'math.tan': 't 12 16 10.5 tan',
  'math.asin': 't 12 9.6 9 arc|T 12 20.5 11 sin', 'math.acos': 't 12 9.6 9 arc|T 12 20.5 11 cos', 'math.atan': 't 12 9.6 9 arc|T 12 20.5 11 tan', 'math.atan2': 't 12 9.6 10 tan|T 12 21.5 11 y/x',
  'math.deg': 't 12 16 9.5 deg', 'math.rad': 't 12 16 9.5 rad', 'math.exp': 't 12 17 13 eˣ', 'math.ln': 't 12 16.5 12 ln', 'math.log10': 't 12 16 10 log',
  'math.pow': 't 12 17 13 xʸ', 'math.mod': 't 12 17.5 15 %', 'math.pi': 't 12 17.5 17 π',
  'math.min': 't 12 16 9.5 min', 'math.max': 't 12 16 9.5 max', 'math.sum': 't 12 18 17 Σ', 'math.avg': 't 12 16 9.5 avg',
  'math.bounds': 'p M7 5H4v14h3M17 5h3v14h-3|C 9.5 12 1.6|C 14.5 12 1.6',
  'math.expr': 't 12 16 10 f(x)',
  'math.domain': 'a M4 12h16|p M4 7v10M20 7v10',
  'math.dedomain': 'p M3 4.5v6M21 4.5v6M3 7.5h18|C 5 18 2.7|C 19 18 2.7',
  'math.remap': 'l 3 7 13 7|l 9 17 21 17|a M6 9l6 6M12 9l6 6',
  'math.range': 'p M3 4.5v6M21 4.5v6M3 7.5h18|C 3.6 18 2|C 9.2 18 2|C 14.8 18 2|C 20.4 18 2',
  'math.series': 'a M4 19h4v-4h4v-4h4V7h4',
  'math.random': 'r 4 4 16 16 3|C 8.5 8.5 1.4|C 15.5 15.5 1.4|C 12 12 1.4|C 15.5 8.5 1.4|C 8.5 15.5 1.4',
  'math.round': 't 12 16.5 11 ≈1', 'math.clamp': 'p M7 5H5v14h2M17 5h2v14h-2|L 9 12 15 12',
  'math.gt': 't 12 18 18 >', 'math.lt': 't 12 18 18 <', 'math.gte': 't 12 18 18 ≥', 'math.lte': 't 12 18 18 ≤', 'math.eq': 't 12 18 18 =', 'math.similar': 't 12 18 18 ≈',
  'math.and': 't 12 17.5 16 ∧', 'math.or': 't 12 17.5 16 ∨', 'math.xor': 'c 12 12 7.5|l 12 4.5 12 19.5|l 4.5 12 19.5 12', 'math.not': 't 12 19 21 ¬', 'math.pick': 't 12 16.5 12 ?:',

  // ---- Lists
  'list.item': 'l 5 7 19 7|L 5 12 19 12|l 5 17 19 17|C 5 12 1.6',
  'list.length': 'l 4 7 13 7|l 4 12 13 12|l 4 17 13 17|T 18 16 11 n',
  'list.reverse': 'a M8 20V4M5 7l3-3 3 3|p M16 4v16M13 17l3 3 3-3',
  'list.shift': 'l 5 8 14 8|l 5 13 14 13|l 5 18 14 18|a M19 5v13M16.5 15.5L19 18l2.5-2.5',
  'list.sort': 'l 4 6 9 6|l 4 12 13 12|l 4 18 17 18|a M20.5 5v8M18.5 11l2 2.5 2-2.5',
  'list.cullpattern': 'C 6 7 1.7|c 6 12 1.7|C 6 17 1.7|l 10 7 19 7|l 10 17 19 17',
  'list.cullindex': 'l 5 6 19 6|l 5 18 19 18|a M9 9.5l6 5M15 9.5l-6 5',
  'list.dispatch': 'p M3 12h6M9 12c5 0 4 6 12 6|a M9 12c5 0 4-6 12-6',
  'list.weave': 'a M3 6c8 0 7 6 12 6|p M3 18c8 0 7-6 12-6M15 12h6',
  'list.sublist': 'l 5 5 19 5|l 5 19 19 19|R 4 8.5 16 7 1.5|L 7 12 17 12',
  'list.duplicate': 'r 4 8 11 11 2|a M9 8V5h11v11h-5',
  'list.merge': 'p M3 5c8 0 6 7 12 7M3 19c8 0 6-7 12-7|a M3 12h18',
  'list.partition': 'l 5 5 14 5|l 5 9 14 9|l 5 15 14 15|l 5 19 14 19|a M17 4h2v6h-2M17 14h2v6h-2',
  'list.first': 'L 5 6 19 6|l 5 12 19 12|L 5 18 19 18',

  // ---- Trees
  'tree.flatten': 'C 5 6 1.7|C 5 12 1.7|C 5 18 1.7|a M8 6c5 0 4 6 7 6M8 18c5 0 4-6 7-6M8 12h7|d 19 12',
  'tree.graft': 'd 5 12|a M8 12c5 0 4-6 7-6M8 12c5 0 4 6 7 6M8 12h7|C 18.5 6 1.7|C 18.5 12 1.7|C 18.5 18 1.7',
  'tree.simplify': 't 12 16 10 {n}',
  'tree.reverse': 'p M12 21v-7M12 14L6 8M12 14l6-6|a M8 4h8M13.5 2l2.5 2-2.5 2',
  'tree.trim': 'p M12 21v-8M12 13L7 8M12 13l5-5|a M3 10.5h18',
  'tree.flip': 'r 4 4 16 16 1|l 4 12 20 12|l 12 4 12 20|a M7 17L17 7M12.5 7H17v4.5',
  'tree.branch': 'p M12 21v-7M12 14L6 8M12 14V6|a M12 14l6-6|C 18.5 7.5 1.9',
  'tree.pathmap': 't 12 15.5 7.5 {a;b}',
  'tree.stats': 'p M9 21v-7M9 14L4 8M9 14l5-6|T 18.5 19 10 #',

  // ---- Vector, planes, grids
  'vec.point': 'C 13 11 2.8|p M13 8V3M15.6 12.2L21 15M10.6 12.8L5 17',
  'vec.depoint': 'C 7 12 2.8|a M11 12h9M10.5 10l7-5M10.5 14l7 5',
  'vec.vector': 'a M5 19L18.5 5.5M12 5.5h6.5V12',
  'vec.devector': 'a M5 18L17 6M11 6h6v6|p M5 18h12M17 18v-3',
  'vec.unitx': 'p M7 16V4M7 16l7-6|a M7 16h13M17 13l3 3-3 3|T 13.5 8 7 X',
  'vec.unity': 'p M7 16V4M7 16h13|a M7 16l8-7M10.5 9H15v4.5|T 19 9 7 Y',
  'vec.unitz': 'p M7 16h13M7 16l7-6|a M7 16V3M4 6l3-3 3 3|T 14 7 7 Z',
  'vec.2pt': 'c 5 18.5 1.8|c 19 5.5 1.8|a M6.8 16.8L17 7M12.5 6.5h5v5',
  'vec.amp': 'a M4 16h14M15 13l3 3-3 3|p M4 8h16M4 6v4M20 6v4',
  'vec.unitize': 'a M5 18L14 9M9.5 8.5H14V13|T 18.5 19.5 9 1',
  'vec.length': 'a M5 19L19 5|p M3.2 17.2l3.6 3.6M17.2 3.2l3.6 3.6',
  'vec.reverse': 'a M4 9h14M15 6l3 3-3 3|p M20 15H6M9 12l-3 3 3 3',
  'vec.cross': 'p M5 19V8M5 19h12|a M5 19l9-8M10 10.5l4 .5-.5 4',
  'vec.dot': 'p M5 19l14-3M5 19l8-12|C 17 8 2',
  'vec.angle': 'p M4 19h16M4 19L16 6|a M12.5 19a8.5 8.5 0 0 0-2.8-6.3',
  'vec.distance': 'C 4 7 2.8|C 20 7 2.8|p M4 17.5h16M4 14.5v6M20 14.5v6',
  'vec.lerp': 'l 5.6 16.8 18.4 7.2|c 3.8 18.2 2.2|c 20.2 5.8 2.2|C 12 12 3.3',
  'plane.xy': 'F M3 17l6-8h12l-6 8z|T 12 15 6 XY',
  'plane.xz': 'F M5 20V8l13-4v12z|T 11.5 14.5 6 XZ',
  'plane.yz': 'F M19 20V8L6 4v12z|T 12.5 14.5 6 YZ',
  'plane.normal': 'p M3 18l6-7h12l-6 7z|a M12 14.5V4M9.5 6.5L12 4l2.5 2.5',
  'plane.3pt': 'p M3 17l6-8h12l-6 8z|C 7.5 15 1.6|C 11 11 1.6|C 17 13.5 1.6',
  'plane.decon': 'p M3 18l6-7h12l-6 7z|a M12 14.5V5M12 14.5l7 2.5M12 14.5l-7 3',
  'plane.eval': 'p M3 17l6-8h12l-6 8z|C 13 13 2.2',
  'grid.square': 'a M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16',
  'grid.hex': 'a M12 3l4 2.3v4.6L12 12.2 8 9.9V5.3zM8 9.9l-4 2.3v4.6l4 2.3 4-2.3M12 12.2v4.6l4 2.3 4-2.3v-4.6l-4-2.3',
  'grid.radial': 'o 12 12 8.5|o 12 12 4|l 12 3.5 12 20.5|l 3.5 12 20.5 12',

  // ---- Curve
  'crv.line': 'a M6 18L18 6|d 5.5 18.5|d 18.5 5.5',
  'crv.linesdl': 'd 5 19|a M5 19L18.5 5.5M12 5.5h6.5V12|p M8 20h7',
  'crv.polyline': 'a M3 17l5-9 5 6 4-9 4 6',
  'crv.arc': 'a M4 17a8 8 0 0 1 16 0|d 12 17',
  'crv.arc3': 'a M4 17a8.3 8.3 0 0 1 16 0|C 4 17 1.8|C 12 8.8 1.8|C 20 17 1.8',
  'crv.circle': 'o 12 12 8.5|d 12 12',
  'crv.rectangle': 'a M4 7h16v10H4z',
  'crv.polygon': 'a M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z',
  'crv.interp': 'a M3 16C6 6 9 6 12 12s6 6 9-5|C 3 16 1.6|C 12 12 1.6|C 21 7 1.6',
  'crv.nurbs': 'p M3 18L8 5h8l5 13|a M3 18C8 7 16 7 21 18|d 8 5|d 16 5',
  'crv.divide': 'p M3 16C8 4 16 4 21 16|C 3 16 1.7|C 7 9.6 1.7|C 12 7 1.7|C 17 9.6 1.7|C 21 16 1.7',
  'crv.dividelength': 'p M3 14C8 4 16 4 21 14|C 3 14 1.7|C 12 6.5 1.7|C 21 14 1.7|a M3 20h9M3 18v4M12 18v4',
  'crv.eval': 'p M3 17C8 3 15 5 21 14|C 10.5 7.6 2.2|a M10.5 7.6l8-.2',
  'crv.ends': 'p M4 17C9 3 15 21 20 7|C 4 17 2.3|C 20 7 2.3',
  'crv.closest': 'p M3 14C9 4 15 4 21 14|C 12 19 2|a M12 16.5V7',
  'crv.offset': 'p M3 14C8 4 16 4 21 14|a M3 20C8 10 16 10 21 20',
  'crv.fillet': 'p M5 3v8M13 19h8|a M5 11a8 8 0 0 0 8 8',
  'crv.join': 'p M3 17l8-9|a M13 8l8 9|C 12 7 2',
  'crv.explode': 'p M2.5 20L7 9M17 9l4.5 11|a M8.8 4h6.4',
  'crv.extend': 'l 2.5 12 11 12|a M11 12h10.5M17.5 8l4 4-4 4',
  'crv.shatter': 'p M3 16C8 4 16 4 21 16|a M6 7l3 4M18 7l-3 4',
  'crv.subcurve': 'p M3 16c1.5-4 3.5-6.6 6-8M15 8c2.5 1.4 4.5 4 6 8|a M9 8c2-1.2 4-1.2 6 0',
  'crv.ccx': 'p M3 18C9 16 15 8 21 6M3 6c6 2 12 10 18 12|C 12 12 2.3',
  'crv.length': 'a M3 14C8 4 16 4 21 14|p M3 19h18M3 17v4M21 17v4',
  'crv.curvature': 'p M3 7c6 13 12 13 18 0|o 12 10.5 5.5',
  'crv.flip': 'a M20 16C15 6 9 6 4 16M4 10.5V16h5.5',
  'crv.topolyline': 'p M3 16C8 2 16 2 21 16|a M3 16l4.5-8h9l4.5 8',
  'crv.cps': 'a M3 17C8 6 16 6 21 17|p M3 17L8 6h8l5 11|C 8 6 1.7|C 16 6 1.7',

  // ---- Surface and solids
  'srf.plane': 'F M3 17l6-9h12l-6 9z',
  'srf.4pt': 'F M4 17L8 6l12 2-3 11z|C 4 17 1.7|C 8 6 1.7|C 20 8 1.7|C 17 19 1.7',
  'srf.loft': 'a M4 7q8-5 16 0M4 12q8-5 16 0M4 17q8-5 16 0|p M4 7v10M20 7v10',
  'srf.sweep': 'p M5 17C9 8 14 16 19 7|o 5 17 2.6|o 19 7 2.6',
  'srf.extrude': 'F M4 20l4-4h12l-4 4z|a M12 15V4M9 7l3-3 3 3',
  'srf.revolve': 'l 12 3 12 21|a M12 6c6 2 6 10 0 12|p M7.5 4.5a6 2.2 0 0 0 9 0',
  'srf.frompoints': 'F M4 16l6-8h10l-6 8z|d 4 16|d 10 8|d 20 8|d 14 16|d 12 12',
  'srf.divide': 'p M3 17l6-9h12l-6 9z|C 8.5 14.5 1.4|C 13 14.5 1.4|C 11 11 1.4|C 15.5 11 1.4',
  'srf.eval': 'p M3 16c4-5 8-6 12-8l6 3c-4 2-8 3-12 8z|C 12 12.5 2|a M12 12.5V4',
  'srf.iso': 'p M3 17l6-9h12l-6 9z|a M8 17l6-9',
  'srf.offset': 'p M3 19l6-7h12l-6 7z|a M3 13l6-7h12l-6 7z',
  'solid.box': 'a M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  'solid.sphere': 'o 12 12 8.5|p M3.5 12c0 3.5 17 3.5 17 0',
  'solid.cylinder': 'a M5 7c0-3.5 14-3.5 14 0v10c0 3.5-14 3.5-14 0zM5 7c0 3.5 14 3.5 14 0',
  'solid.extrude': 'p M5 21v-8l3-2h11v8l-3 2zM5 13h11v8M16 13l3-2|a M11.5 9V2M9 4.5L11.5 2 14 4.5',
  'solid.cap': 'p M5 9v8c0 3.5 14 3.5 14 0V9|F M5 9c0-3.5 14-3.5 14 0s-14 3.5-14 0z',
  'solid.decon': 'p M4 14v4l8 4v-4zM20 14v4l-8 4|a M4 9l8-4 8 4-8 4z',
  'solid.props': 'p M4 8l8-4 8 4v8l-8 4-8-4z|T 12 15.5 8 m³',
  'solid.union': 'F M12 6.8A6 6 0 1 0 12 17.2 6 6 0 1 0 12 6.8z',
  'solid.difference': 'F M12 6.8A6 6 0 1 0 12 17.2 6 6 0 0 1 12 6.8z|c 15 12 6',
  'solid.intersection': 'c 9 12 6|c 15 12 6|f M12 6.8a6 6 0 0 1 0 10.4 6 6 0 0 1 0-10.4z',

  // ---- Mesh
  'mesh.union': 'F M4 4h11v5h5v11H9v-5H4z',
  'mesh.difference': 'F M4 4h11v5H9v6H4z|r 9 9 11 11',
  'mesh.intersection': 'r 4 4 11 11|r 9 9 11 11|f M9 9h6v6H9z',
  'mesh.surface': 'p M3 17l6-9h12l-6 9z|a M6 12.5h12M9 17l6-9',
  'mesh.surfacesize': 'p M3 15l6-9h12l-6 9z|a M6 10.5h12M9 15l6-9|p M3 20h6M3 18v4M9 18v4',
  'mesh.construct': 'F M4 18L12 5l8 13z|C 4 18 1.8|C 12 5 1.8|C 20 18 1.8',
  'mesh.grid': 'a M5 6h14v12H5zM5 12h14M12 6v12|d 5 6|d 12 6|d 19 6|d 5 12|d 12 12|d 19 12|d 5 18|d 12 18|d 19 18',
  'mesh.delaunay': 'a M4 16l5-10 4 7zM9 6l10 2-6 5M13 13l7 5-16-2M19 8l1 10',
  'mesh.triangulate': 'p M4 4h16v16H4z|a M4 20L20 4',
  'mesh.quadremesh': 'a M4 4h16v16H4zM4 12h16M12 4v16',
  'mesh.join': 'p M3 17l5-10 4 8|a M21 17l-5-10-5 10z',
  'mesh.explode': 'p M3 11l4-7 4 7zM8 21l4-7 4 7z|a M13 11l4-7 4 7z',
  'mesh.decon': 'p M4 18L12 5l8 13z|o 4 18 2|o 12 5 2|o 20 18 2',
  'mesh.naked': 'p M12 4l-4 8h8zM8 12l4 8 4-8|a M12 4L4 20h16z',
  'mesh.edges': 'a M4 18L12 5l8 13zM8 11.5h8l-4 6.5z',

  // ---- Transform
  'xform.move': 'r 3 12 8 8 1|a M10 11l8-7M13 4h5v5',
  'xform.rotate': 'r 8 9 8 8 1|a M4 10a9 9 0 0 1 15-4.5M19 2v3.6h-3.6',
  'xform.scale': 'r 4 12 8 8 1|a M9 4h11v11M20 4l-7 7',
  'xform.scalenu': 'r 4 13 7 7 1|a M4 9V5h16v15h-5',
  'xform.mirror': 'p M9 6v12H4z|a M15 6v12h5z|l 12 3 12 21',
  'xform.orient': 'p M4 20v-7M4 20h7|a M13 11V4M13 11h7|p M7.5 16.5l3-3',
  'xform.apply': 'p M7 4H4v16h3M17 4h3v16h-3|T 12 16 10 T',
  'xform.project': 'p M3 21l5-5h13l-5 5z|C 12 5 2|a M12 8v8M9.8 13.5L12 16l2.2-2.5',
  'xform.arraylinear': 'r 2 3.5 5.5 7.5 1|R 9.2 3.5 5.5 7.5 1|R 16.4 3.5 5.5 7.5 1|p M2.5 18h18.5M17.8 14.8L21 18l-3.2 3.2',
  'xform.arraypolar': 'C 12 4.5 1.9|C 19 9.5 1.9|C 16.5 18 1.9|C 7.5 18 1.9|C 5 9.5 1.9|d 12 12',
  'xform.arraycurve': 'p M3 18C8 6 16 6 21 18|R 1.5 15 4 4 1|R 10 6.5 4 4 1|R 18.5 15 4 4 1',
  'xform.morph': 'p M3 19c5-5 13-5 18 0|R 9 6 6 6 1|a M9 12l-1.5 3M15 12l1.5 3',

  // ---- Display
  'disp.plot': 'p M3 3v18h18|a M5 17l4-6 3 3 4-8 4 4|C 16 6 1.4',
  'disp.preview': 'p M2.5 12c3-5 6-7 9.5-7s6.5 2 9.5 7c-3 5-6 7-9.5 7s-6.5-2-9.5-7z|C 12 12 3',
  'disp.tag': 'p M3 12l8-8h9v9l-8 8z|C 16 8 1.7',
  'disp.dim': 'p M4 6v12M20 6v12|a M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3',
  'disp.gradient': 'r 3 8 18 8 2|f M3.8 8.8h5.4v6.4H3.8z|F M9.2 8.8h5.4v6.4H9.2z',
  'disp.rgb': 'c 12 8.5 5|c 8.5 14.5 5|o 15.5 14.5 5',
  'disp.bbox': 'p M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4|o 12 12 4',

  // ---- Structure
  'fe.material': 'r 4 4 16 16 2|a M4 10l6-6M4 16L16 4M8 20L20 8M14 20l6-6',
  'fe.material.custom': 'r 4 4 16 16 2|T 12 16.5 12 E',
  'fe.sec.rect': 'F M7 4h10v16H7z',
  'fe.sec.rhs': 'F M6 4h12v16H6zM9.5 7.5h5v9h-5z',
  'fe.sec.circle': 'F M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
  'fe.sec.tube': 'F M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8z',
  'fe.sec.i': 'F M5 4h14v3h-5.5v10H19v3H5v-3h5.5V7H5z',
  'fe.sec.channel': 'F M6 4h12v3H9.5v10H18v3H6z',
  'fe.sec.angle': 'F M6 4h3.5v12.5H18V20H6z',
  'fe.sec.tee': 'F M3 5h18v4.5h-6.5V20h-5V9.5H3z',
  'fe.sec.doubletee': 'F M2 6h20v3h-2.8l-.6 10h-2.4l-.6-10H8.4l-.6 10H5.4l-.6-10H2z',
  'fe.sec.precast': 'F M4 3h16v2.6l-5.5 2.4v7l4 2.6V21h-13v-3.4l4-2.6V8L4 5.6z',
  'fe.sec.outline': 'F M4 9l8-5.5L20 8l-3 12H7z|r 9.5 9.5 5 5 1',
  'fe.sec.generic': 'F M6 6c4-3 9-2 12 2 1 5-2 9-7 10-4-1-7-6-5-12z',
  'fe.sec.table': 'r 3 4 18 16 2|l 3 9.5 21 9.5|l 3 15 21 15|L 10 4 10 20',
  'fe.sec.props': 'F M5 3.5h14v3.6h-5.2v9.8H19v3.6H5v-3.6h5.2V7.1H5z|p M1.5 12h4.5M18 12h4.5',
  'fe.beam': 'F M3 8.2h18v7.6H3z|d 3 12|d 21 12',
  'fe.truss': 'a M2.5 19h19L12 5zM7.2 12h9.6',
  'fe.cable': 'd 3 6|d 21 6|a M3 6c4 13 14 13 18 0',
  'fe.release': 'F M2 8.2h12.4v7.6H2z|o 18.6 12 3.4',
  'fe.spring': 'd 3 12|d 21 12|a M3 12h3l1.5-4 3 8 3-8 3 8 1.5-4h3',
  'fe.mass': 'p M4 21h16M12 21v-8|C 12 7.8 5',
  'fe.offset': 'F M9 4h13v7.5H9z|p M9 7.8H4.5v8.5|C 4.5 18.5 2.6',
  'fe.hinge': 'p M2.5 8.5L12 16l9.5-7.5|C 12 16 3.8|a M7.6 6.4a6.6 6.6 0 0 1 8.8 0',
  'fe.shell': 'F M3 14c5-7 13-7 18 0v3.5c-5-7-13-7-18 0z',
  'fe.support': 'a M12 5l6 10H6z|p M4 17.5h16M6 21l2.5-3.5M11 21l2.5-3.5M16 21l2.5-3.5',
  'fe.support.disp': 'a M8.5 6l5.5 9.5H3z|p M2 19.5h13|a M19.5 4v15M16.7 16.2l2.8 2.8 2.8-2.8',
  'fe.support.spring': 'd 12 3|a M12 4v2l-4 2 8 3-8 3 8 3-4 1.5|p M5 21h14',
  'fe.load.point': 'a M12 3v14M7.5 12.5L12 17l4.5-4.5|p M4 20.5h16',
  'fe.load.line': 'a M4 5h16M5 5v9M12 5v9M19 5v9M3.5 12L5 14l1.5-2M10.5 12l1.5 2 1.5-2M17.5 12l1.5 2 1.5-2|p M3 18.5h18',
  'fe.diaphragm': 'F M2.5 11L9 6.5h12.5L15 11z|p M4 11v9M15 11v9M21 6.7v8.5|a M8.6 8.8h6.6',
  'fe.masssource': 'a M6 2.5v6M3.8 6.4L6 8.6l2.2-2.2|p M11.5 6h3.5M13.3 4.2L15 6l-1.7 1.8|C 18.5 6 3.2|p M3 13h18M6 13v8M18 13v8',
  'fe.addloads': 'r 3 9 12 12 1.5|a M9 1.8v10M6.5 9.4L9 11.9l2.5-2.5|L 16.5 6 22 6|L 19.3 3.2 19.3 8.8',
  'fe.load.site': 'p M2 9h20M2 14.5c4-1.5 6 1.5 10 0s6-1.5 10 0M2 20c4-1.5 6 1.5 10 0s6-1.5 10 0|a M12 2.5v5M9.8 5.4L12 7.6l2.2-2.2',
  'fe.load.seismic': 'p M12 21V4M20 21V4M12 4h8M12 9.6h8M12 15.3h8M9.5 21h13|a M1.5 4h8M7.3 2l2.2 2-2.2 2M4 9.6h5.5M7.3 7.6l2.2 2-2.2 2M6.4 15.3h3.1M7.3 13.3l2.2 2-2.2 2',
  'fe.load.specscale': 'p M3 3v18h18|a M4.5 15.5l2.5-5h4c2 0 3 5 9.5 6.5|p M4.5 11l2.5-6.5h4c2 0 3 8.5 9.5 10|L 9 9.3 9 5.6',
  'fe.load.wind': 'a M2 7.5h8.5a2.4 2.4 0 1 0-2.3-3M2 12h11.5M2 16.5h8.5a2.4 2.4 0 1 1-2.3 3|p M16.5 21V4h5v17M15 21h8',
  'fe.load.gravity': 'p M7 9h10l2 11H5z|a M10 9a2 2 0 1 1 4 0|T 12 18 8 g',
  'fe.load.temp': 'p M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z|C 12 17 2|L 12 9 12 16',
  'fe.load.area': 'p M3 20l5-5h13l-5 5z|a M8 4v8M13 4v8M18 4v8M6.5 10L8 12l1.5-2M11.5 10l1.5 2 1.5-2M16.5 10l1.5 2 1.5-2',
  'fe.load.mesh': 'p M4 20l8-7 8 7z|a M12 3v7M9.5 7.5L12 10l2.5-2.5',
  'fe.load.combo': 't 4.6 16.6 13 D|T 12.2 16.4 13 +|t 19.4 16.6 13 L',
  'fe.assemble': 'r 3 3 8 8 1.5|r 13 3 8 8 1.5|r 3 13 8 8 1.5|f M13 13h8v8h-8z',
  'fe.static': 'l 3 11 21 11|a M3 11c5 9 13 9 18 0|p M3 11l-1.9 4.6h3.8zM21 11l-1.9 4.6h3.8z|a M12 1.8v5.4M9.6 5L12 7.4 14.4 5',
  'fe.second': 'p M6 21h12|l 12 21 12 6|a M12 21C12 15 15 10 16 6|a M16 1.5v3.5M14.5 3.5L16 5l1.5-1.5',
  'fe.buckling': 'p M8 21h8M12 1.5v2.5|l 12 4 12 21|a M12 4c6 6 6 11 0 17',
  'fe.modal': 'l 3 12 21 12|a M3 12c3-9 6-9 9 0s6 9 9 0',
  'fe.nonlinear': 'p M3.5 3v17.5H21|a M3.5 20.5C5.5 11 10 7 20.5 6.4|C 5.8 13.6 1.9|C 10.6 8.9 1.9|C 17.5 6.7 1.9',
  'fe.sizing': 'p M3 13h5M5.5 13v6M3 19h5|a M11 6h9M15.5 6v13M11 19h9',
  'fe.pushover': 'p M5 21V8h11v13M3 21h15|a M17 8h5M19.5 5.5L22 8l-2.5 2.5|C 5 19 1.6|C 16 19 1.6',
  'fe.spectrum': 'p M3 3v18h18|a M4 15l3-9h4c2 0 3 3 4 5s3 4 6 4',
  'fe.history': 'p M3 12h18M3 4v16|a M3 12c1.5-6 3-6 4.5 0s3 5 4.5 0 2.5-3.5 4 0 2-2 3.5 0',
  'fe.influence': 'l 2.5 17 21.5 17|a M2.5 17L12 6L21.5 17|p M7 3.5v5M5.3 6.8L7 8.7l1.7-1.9|p M2.5 17l-1.2 3h2.4zM21.5 17l-1.2 3h2.4z',
  'fe.story': 'p M4 21V3.5M4 21h17M2.6 15.2h2.8M2.6 9.4h2.8M2.6 3.6h2.8|a M4 21c5.5-1.2 8-3.2 8.6-5.8s3.6-2.4 3.8-5.8-3.4-2.6-3.6-5.8|C 12.6 15.2 1.7|C 16.4 9.4 1.7|C 12.8 3.6 1.7',
  'fe.vehicle': 'F M2.5 7h12v9h-12z|p M14.5 9.5h4l3 3.5v3h-7|C 6 18.2 2|C 11 18.2 2|C 18.3 18.2 2',
  'fe.moving': 'l 2 9 22 9|a M2 9c2 7 6 9.5 9 9.5S16.5 13 18 9c1-3 2.5-4.5 4-5|p M5 5.5h6.5v-3H5zM11.5 5.5h2.5V4l-1-1h-1.5|d 7 7|d 12 7',
  'fe.moving.step': 'l 2 15 22 15|F M4 7h8v5H4z|p M12 8.5h3l2 2v1.5h-5|C 6.5 13.3 1.3|C 14.5 13.3 1.3|a M4 19h15M16.5 16.7L19 19l-2.5 2.3',
  'fe.tendon': 'r 2 6 20 11|a M2 11.5C7 17 9.5 15 12 11.5S17 7 22 11.5|C 2 11.5 1.5|C 22 11.5 1.5',
  'fe.tendon.secondary': 'l 2.5 8 21.5 8|F M2.5 8L12 17.5 21.5 8z|p M2.5 8l-1.2 3h2.4zM12 8l-1.2 3h2.4zM21.5 8l-1.2 3h2.4z',
  'fe.res.fiber': 'r 4 3 6 18|a M14 21L21 3h-7z|l 14 2 14 22',
  'fe.capacity': 'p M3.5 3v17.5H21|a M3.5 20.5c2-9 6.5-12.2 17-13|p M7 4c1.5 7 6 11 13.5 12.5|C 9.7 10.4 2.5',
  'fe.fiber.steel': 'F M4 3.5h16v4h-5.6v9H20v4H4v-4h5.6v-9H4z|p M7.2 3.5v4M12 3.5v17M16.8 3.5v4M7.2 16.5v4M16.8 16.5v4M9.6 12h4.8',
  'fe.fiber.rc': 'r 4 3 16 18 1|R 6.5 5.5 11 13 1|d 8.6 7.7|d 15.4 7.7|d 8.6 12|d 15.4 12|d 8.6 16.3|d 15.4 16.3',
  'fe.fiber.custom': 'a M4 4h16v16H4zM4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16|C 6.7 6.7 1.5|C 12 12 1.5|C 17.3 17.3 1.5',
  'fe.fiber.mk': 'p M3.5 3v17.5H21|a M3.5 20.5L8 8.5c1.5-2.6 5-3 12.5-3|p M9 17a8 8 0 0 0 8-4|C 8 8.5 1.7',
  'fe.link.damper': 'p M2 12h6M13 12h9|a M16 7H8v10h8|a M13 9v6',
  'fe.link.isolator': 'p M3 4h18M3 20h18|F M6 6.5h12v11H6z|a M6 9.3h12M6 12h12M6 14.7h12',
  'fe.link.gap': 'p M2 12h7M15 12h7|a M9 6v12M15 6v12|p M11 9.5l2 2.5-2 2.5',
  'fe.link.general': 'd 3 12|d 21 12|a M3 12h4M17 12h4|R 7 7.5 10 9 1.5|T 12 15 8 f',
  'fe.nlmotion': 'p M3 21h18|a M2.5 12h3l1-3 1.5 7 2-12 2 15 2-10 1.5 5 1-2h5',
  'fe.nlstatic': 'p M3.5 12h17M12 3.5v17|a M5 18.5C6 12 7 7 18.5 5.5 18 12 16 17 5 18.5z',
  'fe.nlhistory': 'p M4 21V9h9v12M2.5 21h12|a M4 9L6 3.5h9L13 9|a M16.5 14c1-4 1.8-4 2.6 0s1.6 3 2.9 0',
  'fe.nlplot': 'r 3 3 18 18 2|a M6 17c1-7 3-9 12-10-1 7-3 9-12 10zM8.4 14.6c.8-3.6 2.3-4.8 7.2-5.2-.8 3.6-2.3 4.8-7.2 5.2z',
  'fe.view': 'r 3 4 18 13 2|p M9 21h6M12 17v4|a M6 13c2-6 4-6 6 0s4 4 6-3',
  'fe.res.disp': 'c 5.5 6 3|C 18.6 18 3.3|a M8.4 8.6l6.4 5.6M15 9.4v5h-5',
  'fe.res.at': 'l 2.5 7.5 21.5 7.5|a M2.5 7.5c4.5 12.5 14.5 12.5 19 0|p M14.5 3v10.5|C 14.5 16.4 3',
  'fe.res.react': 'p M8.5 8l5.5 8.5H3zM1.8 20.5h13.4|a M19.5 20.5V5M16.5 8l3-3 3 3',
  'fe.res.forces': 'F M2.5 7c5 14 14 14 19 0z|l 2.5 7 21.5 7|a M7.4 7v7M12 7v10M16.6 7v7',
  'fe.res.envelope': 'F M2.5 12c5 10.5 14 10.5 19 0c-5-10.5-14-10.5-19 0z|l 2.5 12 21.5 12',
  'fe.res.axial': 'F M1.8 6.5h20.4v11H1.8z|p M10 12H5M7.2 9.8L5 12l2.2 2.2M14 12h5M16.8 9.8L19 12l-2.2 2.2',
  'fe.res.util': 'p M4 19a9.3 9.3 0 1 1 16 0|a M12 14.5l4.6-5.6|C 12 14.5 2.3',
  'fe.res.shell': 'r 2.5 4 19 16 1.5|F M6 12c0-3.6 3-5 6-5s6 1.4 6 5-3 5-6 5-6-1.4-6-5z|C 12 12 2',
  'fe.res.deformed': 'p M4 21V6h11v15|a M4 21C4 14 8 11 8.5 3.5h11.8C20 11 15 14 15 21',
  'fe.res.modes': 'p M4 21.5h16M12 21.5V3|a M12 21.5c0-9 2-13 8-18.5M12 21.5c-9-6.5 4.5-9.5-6.5-18.5',
  'fe.res.table': 'r 3 4 18 16 2|L 3 9.5 21 9.5|l 9 9.5 9 20|l 15 9.5 15 20|l 3 15 21 15',
  // Solids, creep and construction stages
  'fe.solid': 'p M4 8l7-4 9 3-7 4.5zM4 8v8l9 4.5M20 7v8.5l-7 5|F M4 8l9 3.5v9L4 16z|d 13 11.5',
  'fe.solid.box': 'p M4 8l8-4 8 4-8 4z|F M4 8l8 4v9l-8-4z|p M20 8v9l-8 4M8 6l8 4v9M8 10v9M4 12.5l8 4 8-4',
  'fe.solid.extrude': 'F M3 14l5-3 5 3-5 3z|p M3 14V8l5-3 5 3v6|a M18 18V6M15.2 8.8L18 6l2.8 2.8',
  'fe.solid.loft': 'F M4 20h12l4-4H8z|p M8 8h7l2.5-2.5h-7zM4 20l4-12M16 20l-1-12M20 16l-2.5-10.5|l 6 14 15.5 14',
  'fe.solid.face': 'p M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9|f M12 12l8-4v9l-8 4z|d 12 12|d 20 8|d 20 17|d 12 21',
  'fe.solid.load': 'p M4 14l8-3.5 8 3.5-8 3.5zM4 14v3.5l8 3.5 8-3.5V14|a M7 3v7M12 2v7M17 3v7M5.5 8.4L7 10l1.5-1.6M10.5 7.4L12 9l1.5-1.6M15.5 8.4L17 10l1.5-1.6',
  'fe.res.solid': 'p M4 8l8-4 8 4v9l-8 4-8-4z|F M4 8l8 4v9l-8-4z|C 8 14.5 2|a M12 12l8-4M12 15l8-4M12 18l8-4',
  'fe.creep.aci209': 'p M3.5 3v17.5H21|a M3.5 15h2V11c2-4 7-5.5 14.5-6|t 15 18 7 209',
  'fe.creep.ec2': 'p M3.5 3v17.5H21|a M3.5 15h2V11c2-4 7-5.5 14.5-6|t 15 18 7 EC2',
  'fe.creep.rate': 'p M3.5 3v17.5H21|a M3.5 15h2V11c2-4 7-5.5 14.5-6|t 15 18 9 φ',
  'fe.creep.curve': 'r 3 4 18 16 2|a M6 16V12c3-4 7-5 12-5|l 6 16.5 18 16.5|C 11 8.9 1.6',
  'fe.stage': 'p M3 20h18M6 20v-6M12 20v-6M4 14h10|F M4 9h10v5H4z|a M19 16V5M16.5 7.5L19 5l2.5 2.5',
  'fe.staged': 'p M2.5 20.5h19|p M4 20v-5h4v5|p M10 20v-9.5h4V20M10 15h4|F M16 20V6h4v14zM16 10.5h4M16 15h4|a M4 9l5-4.5M6 4h3.2v3.2',
  'fe.benchmark': 'p M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z|a M8 12l3 3 5-6',
  'fe.benchmark.check': 'r 4 3 16 18 2|l 8 8 16 8|l 8 12 13 12|a M12 16.5l2 2 3.5-4',

  // ---- Form-finding, optimization, script
  'ff.fdm': 'a M3 6c6 5 12 5 18 0M3 18c6-5 12-5 18 0|p M8 8.7v6.6M12 9.7v4.6M16 8.7v6.6',
  'ff.dr': 'd 3 5|d 21 5|a M3 5c2 14 16 14 18 0|C 7.4 13.4 1.6|C 12 15.5 1.6|C 16.6 13.4 1.6',
  'opt.compare': 'p M4 3.5V20.5H21|C 8.5 16 1.5|C 12 9 1.5|c 16.5 12.5 1.6|c 18.5 6.5 1.6|C 9 11.5 1.5',
  'opt.evolve': 'c 12 12 8.5|o 12 12 4.8|C 12 12 1.7',
  'script.js': 'p M8 6l-5 6 5 6M16 6l5 6-5 6|a M13.5 4l-3 16',
  'cluster': 'r 3 3 18 18 3|R 6.5 6.5 5 5 1|R 12.5 12.5 5 5 1|a M11.5 9h3.5v3.5',
  'cluster.in': 'r 8 4 13 16 2|a M2 12h10M9 9l3 3-3 3',
  'cluster.out': 'r 3 4 13 16 2|a M12 12h10M19 9l3 3-3 3',
  // ---- lists and trees (part 4)
  'list.split': 'l 5 6 19 6|l 5 10 19 10|L 5 16 19 16|L 5 20 19 20|p M3 13h2M7 13h2M11 13h2M15 13h2M19 13h2',
  'list.cullnth': 'p M3 4.5h11M3 9.5h11M3 20h11|a M5.5 12.8l5.5 4M11 12.8l-5.5 4|T 19 17 12 n',
  'list.dedupe': 't 12 9.5 8 a a b|a M12 11.5v4M9.5 13.5l2.5 2.5 2.5-2.5|T 12 22.5 8 a b',
  'list.repeat': 'd 6 8|C 12 8 1.6|d 18 8|a M4 16h13M14.5 13.5L17 16l-2.5 2.5|t 20.5 19 7 n',
  'list.jitter': 'p M4 7h3c5 0 5 10 10 10h3M4 17h3c2 0 3-2 4-3.5|a M13 8.5c1-1 2-1.5 4-1.5h3M18 4.5L20.5 7 18 9.5M18 14.5l2.5 2.5-2.5 2.5',
  'list.insert': 'l 9 6 20 6|l 9 18 20 18|L 9 12 20 12|a M3 12h4M5 10l2 2-2 2',
  'list.replace': 'l 4 5 20 5|l 4 19 20 19|a M5 10.5h13M15.5 8L18 10.5M19 13.5H6M8.5 16L6 13.5',
  'list.set': 'p M8 4c-3 0-2 4-2 5s0 3-2 3c2 0 2 2 2 3s-1 5 2 5M16 4c3 0 2 4 2 5s0 3 2 3c-2 0-2 2-2 3s1 5-2 5|C 10 12 1.5|d 14 12',
  'tree.entwine': 'd 4 6|d 4 12|d 4 18|a M7 6h9M7 12h9M7 18h9|p M18 3h3v18h-3',
  'tree.clean': 'p M12 20v-6M12 14l-6-6M12 14l6-6|d 6 7|a M15.5 4.5l5 5M20.5 4.5l-5 5',
  'tree.item': 'p M12 20v-6M12 14l-6-6M12 14l6-6|d 6 7|C 18 7 2.3',
  'tree.split': 'p M10 20v-6l-5-6|d 5 7|a M14 20v-6l5-6|C 19 7 1.8',
  'tree.relative': 'd 6 16|C 17 8 1.8|a M8 14.5l6.5-4.7M11.5 9.2l3 .6-.6 3',
  // ---- curves, panels and generators
  'crv.tween': 'p M3 8c6-5 12-5 18 0M3 20c6-2 12-2 18 0|a M3 14c6-3.5 12-3.5 18 0',
  'crv.tweens': 'p M3 6c6-4 12-4 18 0M3 21c6-1 12-1 18 0|a M3 11c6-3 12-3 18 0M3 16c6-2 12-2 18 0',
  'crv.pipe': 'a M5.5 6a3 6 0 1 0 0 12a3 6 0 1 0 0-12|p M5.5 6h13a3 6 0 0 1 0 12h-13',
  'srf.panel.quad': 'p M3 18l5-12h13l-5 12z|a M5.5 12h13M12.3 6l-5 12M16.7 6l-5 12',
  'srf.panel.tri': 'p M3 19L12 5l9 14z|a M7.5 12h9M7.5 12L12 19l4.5-7',
  'srf.panel.diamond': 'p M12 3l8 9-8 9-8-9z|a M8 7.5l8 9M16 7.5l-8 9',
  'srf.panel.stagger': 'r 3 5 18 14 1|a M3 9.7h18M3 14.3h18M12 5v4.7M7.5 9.7v4.6M16.5 9.7v4.6M12 14.3V19',
  'srf.diagrid': 'r 4 4 16 16 1|a M4 12l8-8M4 20L20 4M12 20l8-8M12 4l8 8M4 4l16 16M4 12l8 8',
  'srf.spacetruss': 'l 3 8 21 8|l 7 17 17 17|a M3 8l4 9 5-9 5 9 4-9',
  'fe.gen.truss': 'p M1.8 18h20.4M6.4 7h11.2M1.8 18L6.4 7M22.2 18L17.6 7|a M6.4 7l2.8 11L12 7l2.8 11 2.8-11',
  'fe.gen.frame': 'p M5 20V5h14v15M5 12.5h14|a M12 5v15|l 3 20 21 20',
  // ---- meshes and deformations
  'mesh.subdivide': 'r 4 4 16 16 0|o 12 12 6.5|a M12 5.5v13M5.5 12h13',
  'mesh.smooth': 'p M3 9l3-4 3 5 3-5 3 5 3-5 3 4|a M3 17c4-3 6 3 9 0s5-3 9 0',
  'mesh.weld': 'p M3 17l5-10 4 10z|p M21 17l-5-10-4 10z|C 12 17 2.2',
  'xform.twist': 'p M7 4h10M7 20h10|a M7 4c0 6 10 10 10 16M17 4c0 6-10 10-10 16',
  'xform.taper': 'l 12 2 12 22|a M6 20L10 5h4l4 15z',
  'xform.bend': 'l 3 20 21 20|a M4 16C7 7 17 7 20 16',
  // ---- sun
  'env.sun': 'o 12 12 4|a M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8',
  'env.sunpath': 'l 3 19 21 19|a M4 19C6 5 18 5 20 19|C 9 9.3 2',
  'env.shadow': 'r 5 5 7 11 1|f M12 16l9 3.5H9.5L5 16z',
  // ---- design
  'fe.sec.aisc': 'p M2 4h10M2 20h10M7 4v16|T 17.6 16.5 11.5 W',
  'fe.load.asce7': 't 12 8.8 8.6 ASCE|T 12 21.6 14.5 7',
  'fe.check.aisc': 'p M2.5 4h10M2.5 20h10M7.5 4v16|a M12.8 13.5l3.4 3.8 6-8.6',
  'fe.check.aci': 'r 2.5 3 11 18 1.2|C 6 17.2 1.7|C 10 17.2 1.7|a M14.6 13.5l3 3.5 5-7.4',
  'fe.sec.builtup': 'F M4 3.5h16v4H4zM4 16.5h16v4H4z|p M12 7.5v9|p M9.6 7.5L12 9.9l2.4-2.4M9.6 16.5l2.4-2.4 2.4 2.4',
  'fe.modifiers': 'l 3 18 21 18|l 5 18 5 5|a M5 6c5 1 9 5 11 12|T 17.6 9.6 9 ×k',
  'fe.load.notional': 'p M8 21V7h11v14M5.5 21h5M16.5 21h5|p M10.5 2v3M13.5 2v3M16.5 2v3|a M1.5 7h4.6M4 5l2.1 2L4 9',
  'fe.direct': 'p M4 21V6h12v15M2 21h4M14 21h4|a M4 21C4.4 14 6 9 8 6.4M8 6.4h12M20 6.4C18 9 16.4 14 16 21',
  'fe.design.member': 'l 3 16 21 16|p M3 16l-1.6 3.2h3.2zM21 16l-1.6 3.2h3.2z|a M9 16V9M15 16V9M6.8 9h4.4M12.8 9h4.4|T 12 6.6 6 Lb',
  'fe.design.steel': 'p M3 21V4h13v17M3 12h13|a M12.4 16.4l3.4 3.8 6-8.6',
  'fe.check.steel': 'p M3 4h7M3 4v14h7|p M3 4h2.2v11.8H10V18|a M11.8 13.5l3.4 3.8 6-8.6',
  'fe.rebar.beam': 'r 4 4 16 16 1.2|R 7 7 10 10 1.6|C 8.8 15.4 1.4|C 12 15.4 1.4|C 15.2 15.4 1.4|d 8.8 8.8|d 15.2 8.8',
  'fe.rebar.column': 'c 12 12 9|o 12 12 6.4|C 12 6.8 1.3|C 16.5 9.4 1.3|C 16.5 14.6 1.3|C 12 17.2 1.3|C 7.5 14.6 1.3|C 7.5 9.4 1.3',
  'fe.design.concrete': 'r 3 9 4 12 0.6|r 14 9 4 12 0.6|r 2 4 17 5 0.6|a M12.4 16.4l3.4 3.8 6-8.6',
  'fe.check.column': 'l 4 21 4 3|l 4 15.5 21 15.5|F M4 5h4c7 1.6 10 5 9 7.6-1 2.4-6 3.6-13 7.4z|C 10.5 9.6 1.5',
};

/** Thumbnails (48 x 32) for templates, examples and benchmark types. */
const THUMBS: Record<string, string> = {
  'beam-simple': 'a M6 17h36|p M6 17l-3 5.5h6zM42 17l-3 5.5h6zM2 24.5h8M38 24.5h8|L 8 8 40 8|p M10 8v7M17.5 8v7M25 8v7M32.5 8v7M39 8v7',
  'beam-cantilever': 'p M7 5v22M7 9l-3 3M7 14l-3 3M7 19l-3 3M7 24l-3 3|a M7 16h34|p M41 4v9M39 10.5l2 2.5 2-2.5',
  'beam-continuous': 'a M4 16h40|p M4 16l-2.5 5h5zM17.3 16l-2.5 5h5zM30.6 16l-2.5 5h5zM44 16l-2.5 5h5z|L 6 8 42 8|p M10 8v6M24 8v6M38 8v6',
  'truss-plane': 'a M4 24h40M9 10h30M4 24l5-14 5 14 5-14 5 14 5-14 5 14 5-14 5 14|p M4 24l-2.5 4.5h5zM44 24l-2.5 4.5h5z',
  'frame-portal': 'a M10 27V9h28v18|p M6 27h8M34 27h8|p M2 9h6M6 7l2 2-2 2|L 12 4.5 36 4.5|p M16 4.5v3M24 4.5v3M32 4.5v3',
  'column-buckling': 'p M18 28h12M24 1v4M22.5 3.5L24 5l1.5-1.5|l 24 28 24 6|a M24 28c-8-8-8-14 0-22',
  'plate': 'F M6 24l10-12h26l-10 12z|p M19 4v7M26 4v7M33 4v7M17.5 9l1.5 2 1.5-2M24.5 9l1.5 2 1.5-2M31.5 9l1.5 2 1.5-2',
  'block-section': 'F M7 5h13v3.5h-4.5v15H20V27H7v-3.5h4.5v-15H7z|r 28 8 14 14 2|a M28 14l6-6M28 20l12-12M34 22l8-8',
  'block-loads': 'a M8 7h32M10 7v11M20 7v11M30 7v11M38 7v11M8.5 16l1.5 2 1.5-2M18.5 16l1.5 2 1.5-2M28.5 16l1.5 2 1.5-2M36.5 16l1.5 2 1.5-2|p M6 24h36',
  'block-results': 'l 6 11 42 11|F M6 11c9 16 27 16 36 0z|p M6 11l-2.5 4h5zM42 11l-2.5 4h5z',
  'quick-frame': 'a M12 30V3h24v27M12 12h24M12 21h24M24 3v27|p M7 30h34M3 6h5M6 4.300L8 6l-2 1.700M3 15h5M6 13.300L8 15l-2 1.700',
  'quick-truss': 'a M8 25h32L24 6z|p M8 25l-2.5 4.5h5zM40 25l-2.5 4.5h5zM24 0v5M22.5 3.5L24 5l1.5-1.5',
  'truss-bridge': 'a M3 23h42M8 10h32M3 23l5-13 5.3 13 5.3-13 5.4 13 5.3-13 5.4 13 5.3-13 5 13',
  'portal-building': 'a M5 27V15l8-6 8 6v12M21 15l12-5v12M13 9l12-5 8 6M5 15l12-5|p M25 4v0',
  'space-truss': 'a M3 22h30l12-7M3 22l12-7h30M9 10h24l6 5M9 10L3 22M9 10l6 5M21 10l-6 12M21 10l12 12M33 10l-12 12M33 10l6 5',
  'gridshell': 'a M4 27c6-20 34-20 40 0M13 27c3-12 19-12 22 0M4 27h40|p M24 12v15M10 17.5h28',
  'cable-net': 'a M4 7c12 10 28 10 40 0M4 25c12-10 28-10 40 0|p M12 11.8v8.4M20 14v4M28 14v4M36 11.8v8.4|p M4 7v18M44 7v18',
  'hypar-shell': 'F M4 24L20 5l24 7-16 16z|p M12 14.5l20 12.5M36 9.5L20 26',
  'tower': 'a M17 29l4-26h6l4 26|p M18.2 21h11.6M19.5 13h9M18.2 21l10.3-8M29.8 21L19.5 13M20.5 6.5h7',
  'sizing': 'F M4 9h8v2H9.2v10H12v2H4v-2h2.8V11H4z|F M17 6h10v2.5h-3.5v15H27V26H17v-2.5h3.5v-15H17z|F M32 3h13v3h-4.8v20H45v3H32v-3h4.8V6H32z',
  'compare-frames': 'p M6 4v23h38|c 13 19 1.6|c 13 13 1.6|c 13 8 1.6|c 22 17 1.6|c 22 11 1.6|c 31 15 1.6|c 31 9 1.6|c 40 13 1.6|a M13 23.5L22 20.5L31 20L40 18|C 13 23.5 2|C 22 20.5 2|C 31 20 2|C 40 18 2',
  'evolve-beam': 'p M6 5v22h38|a M8 8c6 13 18 16 34 16|C 30 21.5 2',
  'influence': 'l 3 22 45 22|a M3 22C8 8 12 6 14 6C17 6 20 16 24 22C30 29 38 28 45 22|p M3 22l-2 4h4zM24 22l-2 4h4zM45 22l-2 4h4z|p M33 6v10M30.6 13l2.4 3.4 2.4-3.4',
  'steel-frame': 'p M7 28V6M24 28V6M41 28V6M4 28h6M21 28h6M38 28h6|a M7 6h34|p M7 17h34|a M28 23l4 4 8-9',
  'steel-beam': 'p M6 8h36M6 11h36M6 21h36M6 24h36M6 8v16M42 8v16|a M17 16l5 5 9-11',
  'damper-frame': 'p M4 30V5h15v25M4 17.5h15M1 30h21M27 30V5h15v25M27 17.5h15M24 30h21|a M27 30l15-12.5M27 17.5L42 5|C 34.5 23.7 1.9|C 34.5 11.2 1.9',
  'b:nlBar': 'p M8 4v24h34|a M8 28L16 9c1-2 3-3 8-3.4h14L31 26c-1 1.5-4 2-8 2',
  'b:nlPureBending': 'p M8 4v24h34|a M8 28L17 12c2-3.5 6-4 24-4',
  'b:nlCantilever': 'p M6 6v20M6 12h36v7H6z|F M6 12h12l-12 3zM6 19h12l-12-3z|a M42 3v9M39.5 9l2.5 3 2.5-3',
  'b:nlSlip': 'p M6 22h20v9H6zM16 22V6|a M16 22C16 16 20 11 25 6|p M13 22v6M19 22v6',
  'b:nlCollapse': 'p M10 28V8h26v20M6 28h8M32 28h8|a M10 28L16 9h20l6 19|C 10 28 1.8|C 36 28 1.8|C 16 9 1.8|C 36 9 1.8',
  'b:nlPDelta': 'p M12 29h16M20 29V7|a M20 29C20 20 25 13 32 7M32 1v6M30 5l2 2 2-2',
  'b:nlRCSection': 'r 8 3 16 26 1|d 12 25|d 16 25|d 20 25|a M30 3v26M30 3h10c0 5-4 9-10 9',
  'b:nlPulse': 'p M4 26h40|a M4 26C7 8 13 8 16 26M20 20c3-9 5-9 8-2s5 5 7 0 4-3 8-1',
  'b:nlDashpot': 'p M4 16h40M6 4v24|a M6 5c5 0 5 21 10 21S21 9 25 9s5 12 9 12 4-7 9-6',
  'b:nlImpact': 'p M6 4v24M42 4v24|r 18 11 10 10 1|a M6 16h12M28 16h6M34 11v10M38 11v10',
  'b:nlBiaxial': 'c 24 16 11|a M10 16h20V4|C 30 4 2|d 10 16',
  'b:nlThreeWay': 'l 24 18 24 4|l 24 18 10 27|l 24 18 40 25|a M21 7l3-3 3 3M14 27h-4v-4M40 21v4h-4|C 24 18 3',
  'b:nlLoop': 'l 4 16 44 16|l 24 3 24 29|a M8 27L14 13C16 8 22 7 40 5L34 19C32 24 26 25 8 27z',
  'b:nlPendulum': 'p M8 27h32|a M8 10c8 10 24 10 32 0|C 30 15 3',
  'b:nlDamper': 'p M4 16h12M24 16h20|a M30 10H16v12h14M24 11.5v9',
  'seismic-frame': 'p M8 30V4h14v26M8 21h14M8 12.5h14M8 4h14M5 30h20|a M28 16c2-8 3-8 5 0s3 6 5 0 2-3 4 0|C 8 4 1.4',
  'pushover-frame': 'p M8 29V17h14v12M8 17V5h14v12M5 29h20|a M28 26h14M28 26c2-8 5-11 8-12s4 0 6 0|C 8 27 1.6|C 22 17 1.6',
  // benchmark types (by builder)
  'b:steelMember': 'p M6 6h14M6 26h14M13 6v20|a M25 17l5 6 12-14',
  'b:beamColumn': 'l 7 20 41 20|a M7 20C16 6 32 6 41 20|p M0 20h5M3 17.5L5.5 20 3 22.5M48 20h-5M45 17.5L42.5 20l2.5 2.5M12 3v4M24 1v4M36 3v4',
  'b:directColumn': 'p M10 28h12M16 28V7|a M16 28C17 20 20 12 26 7|p M26 0v5M24.5 3.5L26 5l1.5-1.5M5 7h7M10 5l2 2-2 2|T 38 22 9 0.8E',
  'b:notionalFrame': 'p M12 28V10h26v18M9 28h6M35 28h6M16 3v5M25 3v5M34 3v5|a M2 10h7M6.5 7.5L9 10l-2.5 2.5',
  'b:lightest': 'p M5 5h13M5 27h13M11.5 5v22|p M23 9h9M23 27h9M27.5 9v18|a M38 14h6M38 27h6M41 14v13|a M35 5l4 3 7-6',
  'b:directFrame': 'p M7 28V6h34v22M24 28V6M7 17h34M4 28h6M21 28h6M38 28h6|a M7 28C8 20 10 12 12 6M24 28c1-8 3-16 5-22|p M0 6h4M0 17h4',
  'b:rcColumn': 'r 5 5 21 22 1|C 9 9 1.6|C 22 9 1.6|C 9 23 1.6|C 22 23 1.6|l 32 28 32 4|l 32 21 46 21|a M32 6c9 2 13 7 12 11-1 4-6 6-12 10',
  'b:rcBeam': 'r 3 8 42 13 0.5|a M5 18h38|p M11 10v9M18 10v9M30 10v9M37 10v9|p M6 21l-3 5h6zM42 21l-3 5h6z',
  'b:beam': 'a M6 16h36|p M6 16l-3 5h6zM42 16l-3 5h6z|p M24 5v8M22 10.5l2 2.5 2-2.5',
  'b:triangleTruss': 'a M8 24h32L24 7z|p M8 24l-2.5 4.5h5zM40 24l-2.5 4.5h5z',
  'b:tenBarTruss': 'a M6 8h32M6 24h32M22 8v16M38 8v16M6 8l16 16 16-16M6 24L22 8l16 16|p M6 4v24',
  'b:portal': 'a M10 27V9h28v18|p M6 27h8M34 27h8M2 9h6M6 7l2 2-2 2',
  'b:spaceFrame': 'a M8 27V12l12-6v15M20 6l18 4v15M8 12l18 4 12-6M26 16v12',
  'b:curvedBeam': 'p M6 5v24M6 10l-3 3M6 18l-3 3M6 26l-3 3|a M6 27a21 21 0 0 0 21-21|p M33 6h-5M30 4.5L28 6l2 1.5',
  'b:rigidOffset': 'p M6 5v22|a M6 12h8v8h28|C 14 20 1.8',
  'corbel-solid': 'F M14 3h10v8h12v5L24 23v7H14z|p M14 10h10M14 17h10M14 24h10M19 3v27|p M31 3v6M29 6.8L31 9l2-2.2',
  'double-tee': 'F M3 9h42v4h-7l-1.4 14h-4.2L31 13H17l-1.4 14h-4.2L10 13H3z|a M11.5 24.5h5M31.5 24.5h5',
  'staged-girder': 'p M3 22l-2 4h4zM24 22l-2 4h4zM45 22l-2 4h4z|F M3 16h18v6H3z|p M27 16h18v6H27z|a M21 16h6v6h-6M24 4v8M21.4 9.4L24 12l2.6-2.6',
  'b:solidPatch': 'p M12 9l12-5 12 5v14l-12 6-12-6zM12 9l12 5 12-5M24 14v15|F M18 15l5 2v6l-4-3z|a M18 15l-6-6M23 17l1-3M23 23l1 6M19 20l-7 3',
  'b:solidHanging': 'p M14 4h20M16 4l-2-2.5M22 4l-2-2.5M28 4l-2-2.5M34 4l-2-2.5|F M19 4h10l1.5 21c-3 2.5-10 2.5-13 0z|a M24 9v10M21.5 16.5L24 19l2.5-2.5',
  'b:solidBending': 'F M8 20C16 11 32 11 40 20l-3 6c-7-7-19-7-26 0z|p M18 14.6l1.5 6.8M30 14.6l-1.5 6.8|a M5 15a7 7 0 0 0 0 10M43 15a7 7 0 0 1 0 10',
  'b:solidCantilever': 'p M6 5v22|F M6 13l3-3h32l-3 3v6H6z|p M6 13h32l3-3M38 13v6l3-3v-6M14 13v6M22 13v6M30 13v6|a M40 19v7M37.8 24L40 26.2l2.2-2.2',
  'b:solidLame': 'F M8 28V6A22 22 0 0 1 30 28H22A14 14 0 0 0 8 14z|p M8 10A18 18 0 0 1 26 28M13.4 15.1l3.3-7.3M17.9 18.1l5.7-5.7M20.9 22.6l7.3-3.3|a M9 27l5-5M14 25v-3h-3',
  'b:solidModes': 'p M5 6v20M5 12h36v7H5z|a M5 13c10 0 14-9 22-6s9 12 15 9M5 18c10 0 14-9 22-6s9 12 15 9',
  'b:solidColumn': 'p M17 29h14|F M20 29c-1-9 2-16 8-22h6c-6 6-9 13-8 22z|p M20 29V9M26 29V9M21 21.5l5.6 1M24 14l5.6 2|a M31 0v5M29 3L31 5.2 33 3',
  'b:solidThermal': 'p M12 9l10-5 10 5v13l-10 6-10-6zM12 9l10 5 10-5M22 14v14|a M38 20V8a2 2 0 0 1 4 0v12a4 4 0 1 1-4 0z|C 40 23 2',
  'b:stagedJoin': 'p M3 16h19M26 16h19M3 16l-2 4h4zM22 16l-2 4h4zM26 16l-2 4h4zM45 16l-2 4h4z|C 24 16 2.6|a M3 5h18M27 5h18M6 5v5M12 5v5M18 5v5M30 5v5M36 5v5M42 5v5',
  'b:stagedStories': 'p M10 29h28M14 29V21M34 29V21M14 21h20M14 21v-7M34 21v-7M14 14h20|a M14 14V7M34 14V7M14 7h20M24 1v4M22.3 3.4L24 5l1.7-1.6',
  'b:creepStrut': 'p M6 4v24h38|a M6 20h4V15C16 8 28 7 43 6.4|L 6 15 9 15',
  'b:creepComposite': 'p M12 29h24M12 5h24|F M16 5h8v24h-8z|p M30 5v24M33 5v24|a M9 12v10M6.8 19.6L9 22l2.2-2.4M39 22V12M36.8 14.4L39 12l2.2 2.4',
  'b:creepRelax': 'p M6 4v24h38|a M6 8h4c3 10 12 13 33 14|l 10 8 10 28',
  'b:column': 'p M20 30h8M24 1v4M22.5 3.5L24 5l1.5-1.5M24 27l-3 3M24 27l3 3|l 24 27 24 6|a M24 27c-7-7-7-14 0-21|d 24 6',
  'b:ilSimple': 'l 4 24 44 24|a M4 24L19 8L44 24|p M4 24l-2 4h4zM44 24l-2 4h4z',
  'b:ilTwoSpan': 'l 4 12 44 12|a M4 12C10 26 18 26 24 12C30 26 38 26 44 12|p M4 12l-2 4h4zM24 12l-2 4h4zM44 12l-2 4h4z',
  'b:ilTruss': 'p M4 26h40M12 8h24M4 26l8-18 6 18 6-18 6 18 6-18 8 18|a M4 30L24 27L44 30',
  'b:inclinedRoller': 'l 5 12 38 12|p M5 12l-3 5h6z|c 40 15 2.6|a M34 24L46 12',
  'b:vibration': 'l 4 16 44 16|a M4 16c7-16 13-16 20 0s13 16 20 0',
  'b:cable': 'd 5 7|d 43 7|a M5 7c8 22 30 22 38 0',
  'b:scordelisLo': 'F M6 22c10-16 26-16 36 0l-6 6c-8-12-16-12-24 0z',
  'b:pinchedCylinder': 'a M10 8c0-4 28-4 28 0v16c0 4-28 4-28 0zM10 8c0 4 28 4 28 0|p M24 1v6M24 31v-4',
  'b:hemisphere': 'F M6 24a18 18 0 0 1 36 0c0 4-36 4-36 0z',
  'b:squarePlate': 'F M6 24l10-12h26l-10 12z|p M26 4v10M24 11.5l2 2.5 2-2.5',
  'b:plateStrip': 'p M6 6v20|F M6 12h34l4 4H10z|p M42 3v8',
  'b:rollup': 'p M5 6v22|a M5 17h4a10 10 0 1 0 10-10|p M30 4.5a4 4 0 0 1 3 3.5M33 5.5v2.5h-2.5',
  'b:leeFrame': 'p M8 30h6M38 6v-3M11 30l-3 0|a M11 28V6h27|p M16 1v5M14.5 3.5L16 6l1.5-2.5',
  'b:toggle': 'p M4 22v8M44 22v8|a M4 26l20-6 20 6|p M24 6v12M22 15.5l2 2.5 2-2.5',
  'b:springs': 'p M6 5v22|a M6 16h12l2-4 3 8 3-8 3 8 3-8 2 4h4|p M42 10v12',
  'b:pointMasses': 'p M6 5v22|a M6 16h28|f M38 11a5 5 0 1 1 0 10 5 5 0 0 1 0-10z',
  'b:plasticBeam': 'p M6 6v20M42 6v20|a M6 16h36|C 7.5 16 1.8|C 24 16 1.8|C 40.5 16 1.8|p M10 9v4M16 9v4M22 9v4M28 9v4M34 9v4M40 9v4',
  'b:plasticPortal': 'p M4 29h40|a M10 29V9h28v20|C 10 27 1.6|C 24 9 1.6|C 38 9 1.6|C 38 27 1.6|p M4 9h4M6.5 7.5L8 9l-1.5 1.5',
  'b:twoStorey': 'p M4 30h40|a M12 30V3h24v27M12 16.5h24|C 12 28 1.4|C 24 16.5 1.4|C 24 3 1.4|C 36 3 1.4|C 36 28 1.4',
  'b:hingeLaws': 'p M6 28h14M30 4v6|a M13 28V8M30 12v16|C 13 26 1.8|p M28 6h4|a M36 28c1-6 3-9 6-10',
  'b:spectrumSdof': 'p M6 29h10M11 29V9|C 11 7 3|a M26 26l3-14h5c3 0 5 6 9 9',
  'b:shearBuilding': 'p M4 30h16M12 30V4M8 17h8M8 4h8|C 12 17 2.2|C 12 4 2.2|a M26 28l3-14h4c3 0 5 6 9 9',
  'b:historySdof': 'p M4 29h10M9 29V9|C 9 7 3|a M20 16c2-9 4-9 6 0s4 7 6 0 3-4 5 0 3-2 4 0|p M20 16h24',
  'five-story': 'p M3 30h42|a M10 30V4h12v26M10 9.2h12M10 14.4h12M10 19.6h12M10 24.8h12|p M2 4h6M6 2.4L7.8 4 6 5.6M3.5 9.2h4.3M5 14.4h2.8|a M30 30c5-5 9-8 9-12.5s-5-8-5.5-13.5|p M30 30V4',
  'b:eccentricStory': 'p M8 8h32v16H8z|p M7 7h3v3H7zM7 22h3v3H7z|f M36.5 5.5h5v5h-5zM36.5 21.5h5v5h-5z|C 24 16 2|a M31 11a8 8 0 0 1 0 10M29 20.5l2 1 .8-2.2',
  'b:uniformShear': 'p M4 30h20M8 30V4M20 30V4M8 4h12M8 10.5h12M8 17h12M8 23.5h12|a M30 30c2-7 9-12 9-26|C 31.5 23.5 1.6|C 35 17 1.6|C 37.7 10.5 1.6|C 39 4 1.6',
  'b:accidentalTorsion': 'p M8 7h32v18H8z|a M2 11h12M11 8.5L14 11l-3 2.5|C 24 16 1.8|a M30 11.5a8 8 0 0 1-1 10M31.5 20.5l-2.5 1.5-1-2.6',
  'b:nistElf': 'p M4 30h40M22 30V3h16v27M22 9.700h16M22 16.5h16M22 23.200h16|a M4 3h16M17 1.200L19.8 3 17 4.800M7 9.700h13M17 7.900l2.8 1.8-2.8 1.800M12 16.5h8M17 14.700l2.8 1.8-2.8 1.800M16 23.200h4',
  'b:leaning': 'p M6 29h12M34 29h8|a M12 29V9M12 9h26|p M38 9v20|c 38 9 1.5|c 38 27.5 1.5|a M38 1v5M36.3 4.300L38 6.200l1.7-1.900M4 9h5M7.3 7.300L9.2 9l-1.9 1.7',
  'b:hangingFloor': 'p M6 3h36M13 3l4 18M35 3l-4 18M24 3v14|F M10 21l14-5 14 5-14 6z|a M33 26a14 5 0 0 1-10 3M25 27l-2.5 2 2.5 2',
  'b:pressedFloor': 'F M12 11h24v10H12z|a M2 16h8M7.5 13.5L10 16l-2.5 2.5M46 16h-8M40.5 13.5L38 16l2.5 2.5|C 24 16 2|p M24 6a10 10 0 0 1 8 3',
  'b:openseesBuilding': 'p M8 4h30v13H25v11H8zM8 17h17M25 4v13|C 8 4 1.5|C 25 4 1.5|C 38 4 1.5|C 8 17 1.5|C 25 17 1.5|C 38 17 1.5|C 8 28 1.5|C 25 28 1.5',
  'b:wind': 'a M3 8h13a3 3 0 1 0-3-3.5M3 15h17M3 22h13a3 3 0 1 1-3 3.5|p M28 30V4h12v26M28 10.5h12M28 17h12M28 23.5h12M24 30h20',
  'b:mvSimple': 'l 4 16 44 16|p M4 16l-2 4h4zM44 16l-2 4h4z|a M4 16c10 16 30 16 40 0|f M14 9h14v5H14z|p M28 11h5l3 3h-8',
  'b:mvTable': 'l 4 14 44 14|p M4 14l-2 4h4zM44 14l-2 4h4z|a M8 6v6M14 6v6M20 6v6M26 6v6M32 6v6M38 6v6M8 6h30|p M10 22h28M10 26h28M24 20v8',
  'b:mvUser': 'l 3 12 45 12|p M3 12l-2 4h4zM24 12l-2 4h4zM45 12l-2 4h4z|a M14 3v7M11.5 7.5L14 10l2.5-2.5M34 3v7M31.5 7.5L34 10l2.5-2.5|p M14 24h20M16.5 21.5L14 24l2.5 2.5M31.5 21.5L34 24l-2.5 2.5',
  'b:mvLane': 'l 3 14 45 14|p M3 14l-2 4h4zM24 14l-2 4h4zM45 14l-2 4h4z|F M4 6h19v5H4z|a M3 24c7 6 14 6 21-2 7-3 14-2 21 2',
  'b:mvThree': 'l 2 10 46 10|p M2 10l-1.5 3h3zM15 10l-1.5 3h3zM33 10l-1.5 3h3zM46 10l-1.5 3h3z|F M2 20c5 8 9 8 13 0 6 11 12 11 18 0 4 8 8 8 13 0-5-2-9-3-13-7-5 5-13 5-18 0-4 4-8 5-13 7z',
  'b:ptBalance': 'r 4 9 40 14|a M4 13c12 10 28 10 40 0|a M14 30v-5M24 30v-5M34 30v-5|C 4 13 1.8|C 44 13 1.8',
  'b:ptLosses': 'p M5 3v25h40|a M5 12L20 7l24 8|p M5 7l15 0',
  'b:ptTwoSpan': 'r 3 7 42 12|a M3 13c5 6 13 6 21-3.5C32 19 40 19 45 13|p M3 19l-1.5 4h3zM24 19l-1.5 4h3zM45 19l-1.5 4h3z',
  'b:ptProfile': 'r 3 7 42 12|a M3 12c5 7 11 7 16 1.5 3-4.5 7-4.5 10 0 5 5.5 11 5.5 16-1.5|C 19 13.5 1.5|C 29 13.5 1.5|p M24 19l-1.5 4h3z',
  'b:ptTransfer': 'r 4 9 40 13|a M4 18h40|a M1 18h3M44 18h3|p M4 29c12-4 28-4 40 0',
  'hl93-girder': 'l 2 15 46 15|p M2 15l-1.5 4h3zM15 15l-1.5 4h3zM33 15l-1.5 4h3zM46 15l-1.5 4h3z|f M17 6h11v6H17z|p M28 8h4l3 2.5V12h-7|c 20 13 1.2|c 25 13 1.2|c 32.5 13 1.2|a M2 23c5 6 9 6 13 0 6 7 12 7 18 0 4 6 8 6 13 0',
  'b:patchTest': 'a M8 6h32v20H8zM8 6l14 8 18-8M22 14l-4 12M22 14l18 12M8 26l10 0',
};

function esc(text: string): string { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

/** Turn the icon notation into SVG markup (the content of an <svg> element). */
export function iconMarkup(spec: string): string {
  const out: string[] = [];
  for (const part of spec.split('|')) {
    const s = part.trim(), k = s[0], rest = s.slice(2), n = rest.split(' ');
    switch (k) {
      case 'p': out.push(`<path d="${rest}"/>`); break;
      case 'a': out.push(`<path class="ia" d="${rest}"/>`); break;
      case 'F': out.push(`<path class="ia if" d="${rest}"/>`); break;
      case 'f': out.push(`<path class="is" d="${rest}"/>`); break;
      case 'l': case 'L': out.push(`<path${k === 'L' ? ' class="ia"' : ''} d="M${n[0]} ${n[1]}L${n[2]} ${n[3]}"/>`); break;
      case 'c': case 'o': out.push(`<circle${k === 'o' ? ' class="ia"' : ''} cx="${n[0]}" cy="${n[1]}" r="${n[2]}"/>`); break;
      case 'C': out.push(`<circle class="is" cx="${n[0]}" cy="${n[1]}" r="${n[2]}"/>`); break;
      case 'd': out.push(`<circle class="id" cx="${n[0]}" cy="${n[1]}" r="1.6"/>`); break;
      case 'r': case 'R': out.push(`<rect${k === 'R' ? ' class="ia"' : ''} x="${n[0]}" y="${n[1]}" width="${n[2]}" height="${n[3]}" rx="${n[4] ?? 0}"/>`); break;
      case 't': case 'T': out.push(`<text class="${k === 'T' ? 'it ita' : 'it'}" x="${n[0]}" y="${n[1]}" font-size="${n[2]}">${esc(n.slice(3).join(' '))}</text>`); break;
      default: throw new Error(`Unknown icon shape "${k}" in "${spec}"`);
    }
  }
  return out.join('');
}

const cache = new Map<string, string>();
export const hasIcon = (id: string): boolean => id in I;
export const hasThumb = (id: string): boolean => id in THUMBS;
export const iconIds = (): string[] => Object.keys(I);
export const thumbIds = (): string[] => Object.keys(THUMBS);
/** SVG content for a component icon. A component without a drawing (a saved cluster, say) gets its initials. */
export function iconFor(id: string, fallback = ''): string {
  const key = id + '|' + fallback;
  let m = cache.get(key);
  if (m === undefined) { m = iconMarkup(I[id] ?? I[id.startsWith('cluster') ? 'cluster' : ''] ?? `t 12 16 ${fallback.length > 2 ? 8 : 11} ${fallback.slice(0, 3) || '?'}`); cache.set(key, m); }
  return m;
}
const uris = new Map<string, string>();
/**
 * The icon as a stand-alone image (a data URI) with its colors written in. A canvas with hundreds of
 * components paints much faster with images than with inline SVG, and the image stays sharp at any zoom.
 */
export function iconUri(id: string, fallback: string, accent: string, ink: string): string {
  const key = `${id}|${fallback}|${accent}|${ink}`;
  let u = uris.get(key);
  if (u === undefined) {
    const css = `.ia{stroke:${accent}}.if{fill:${accent};fill-opacity:.22;fill-rule:evenodd}.is{fill:${accent};stroke:none}.id{fill:${ink};stroke:none}.it{fill:${ink};stroke:none;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-weight:650;text-anchor:middle}.ita{fill:${accent}}`;
    u = 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 26 26" fill="none" stroke="${ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><style>${css}</style>${iconFor(id, fallback)}</svg>`);
    uris.set(key, u);
  }
  return u;
}
/** SVG content for a thumbnail; benchmarks pass "b:" + the name of their model builder. */
export function thumbFor(id: string): string {
  let m = cache.get('thumb|' + id);
  if (m === undefined) { m = iconMarkup(THUMBS[id] ?? THUMBS['b:beam']); cache.set('thumb|' + id, m); }
  return m;
}
