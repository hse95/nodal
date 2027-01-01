/**
 * Writes the worked problems (src/learn/problems.ts) as pages of the site: public/learn/. Every model is solved here and compared
 * with the hand solution; a difference stops the script. Run with "npm run learn" after changing a problem.
 */
import fs from 'node:fs';
import path from 'node:path';
import katex from 'katex';
import '../src/components';
import { Engine } from '../src/core/graph';
import { PROBLEMS, Problem } from '../src/learn/problems';
import { modelValue } from '../src/learn/check';

const OUT = path.resolve('public/learn'), SITE = 'https://hse95.github.io/nodal/';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), tex = (t: string) => katex.renderToString(t, { output: 'mathml', displayMode: true, throwOnError: true });
const num = (x: number) => { const t = Math.abs(x) >= 1000 ? x.toFixed(0) : String(parseFloat(x.toPrecision(4))); return t.replace('-', '−'); };
const CSS = `:root{color-scheme:light dark;--bg:#fbfaf8;--ink:#14181f;--muted:#5b6472;--line:#dfe3e8;--accent:#2456e6;--soft:#f1f2f4}@media(prefers-color-scheme:dark){:root{--bg:#14181f;--ink:#e8ebf0;--muted:#a3adba;--line:#333b47;--accent:#8aa7ff;--soft:#1c2129}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16.5px/1.6 Inter,system-ui,sans-serif}main,header,footer{width:min(820px,calc(100vw - 36px));margin:0 auto}header{display:flex;align-items:center;gap:12px;padding:24px 0 4px}header img{border-radius:9px}header a{color:inherit;font-weight:700;text-decoration:none}header .all{margin-left:auto;font-weight:500;color:var(--accent)}h1{font-size:30px;line-height:1.2;letter-spacing:-.015em;margin:22px 0 8px}h2{font-size:20px;margin:36px 0 8px}p{margin:0 0 12px;max-width:68ch}a{color:var(--accent)}a:focus-visible,summary:focus-visible{outline:3px solid var(--accent);outline-offset:2px}.muted{color:var(--muted)}.q{padding:16px 18px;background:var(--soft);border-radius:10px;margin:16px 0}.q p{margin:0}ol.steps{padding-left:22px;margin:0}ol.steps li{margin:0 0 14px;padding-left:4px}math{font-size:1.06em}math[display=block]{margin:8px 0 2px;text-align:left;width:fit-content}.eq{overflow-x:auto;max-width:100%}iframe{display:block;width:100%;height:470px;border:1px solid var(--line);border-radius:10px;background:#f4f5f7}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:right;padding:8px 0 8px 12px;border-bottom:1px solid var(--line)}th:first-child,td:first-child{text-align:left;padding-left:0}th{font-weight:600}.go{display:inline-block;margin:12px 0 0;padding:9px 16px;border-radius:9px;background:#2456e6;color:#fff;text-decoration:none;font-weight:600}details{border:1px solid var(--line);border-radius:10px;padding:12px 16px}details p:last-child{margin:8px 0 0}summary{cursor:pointer;font-weight:600}ul.list{list-style:none;margin:0;padding:0}ul.list li{border-top:1px solid var(--line);padding:13px 0}ul.list a{font-weight:600;text-decoration:none}ul.list a:hover{text-decoration:underline}ul.list span{display:block;color:var(--muted)}footer{margin-top:44px;padding:16px 0 40px;border-top:1px solid var(--line);color:var(--muted);font-size:14.5px}footer a{margin-right:16px}footer p a{margin:0}@media(max-width:560px){iframe{height:590px}main,header,footer{width:calc(100vw - 32px)}math{font-size:1em}}`;
const page = (o: { title: string; desc: string; up: string; url: string; body: string; nav?: string }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.desc)}">
<link rel="canonical" href="${o.url}">
<meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.desc)}"><meta property="og:type" content="article"><meta property="og:url" content="${o.url}"><meta property="og:image" content="${SITE}icon-512.png">
<link rel="icon" href="${o.up}icon-192.png">
<style>${CSS}</style>
</head>
<body>
<header><img src="${o.up}icon-192.png" width="34" height="34" alt=""><a href="${o.up}">Nodal</a>${o.nav ?? ''}</header>
<main>
${o.body}
</main>
<footer><p>For teaching and study. Check every result independently before real use. Built by Dr. Sam Smith (<a href="https://drsamsmith.com">drsamsmith.com</a>).</p><a href="${o.up}">Open Nodal</a><a href="https://github.com/hse95/nodal">Source code</a><a href="https://github.com/hse95/nodal/issues/new?title=${encodeURIComponent('Worked problem: ' + o.title)}">Report a mistake</a></footer>
</body>
</html>
`;
const single = (p: Problem, rows: string, q: ReturnType<Problem['build']>) => page({ title: `${p.title}: worked problem`, desc: `${p.summary} With the solution by hand and a model to change.`, up: '../../', url: `${SITE}learn/${p.id}/`, nav: '<a class="all" href="../">All problems</a>', body: `<p class="muted" style="margin-top:18px">${p.course}</p>
<h1 style="margin-top:0">${esc(p.title)}</h1>
<div class="q"><p>${esc(p.question)}</p></div>
<h2>Solution by hand</h2>
<ol class="steps">
${p.steps.map(([t, f]) => `<li>${esc(t)}${f ? `<div class="eq">${tex(f)}</div>` : ''}</li>`).join('\n')}
</ol>
<h2>The same with a model</h2>
<p>${p.id === 'reinforced-concrete-t-beam' ? 'The components on the canvas calculate the section step by step.' : q.graph.nodes.some(n => n.type === 'param.slider') ? 'Move a slider, turn the view, or choose another diagram.' : 'Turn the view or choose another diagram. Open it in Nodal to change the numbers.'} Everything is calculated in your browser.</p>
<iframe src="../../?embed=1&amp;layout=${p.id === 'reinforced-concrete-t-beam' ? 'canvas' : 'view'}&amp;problem=${p.id}" title="${esc(p.title)}: interactive model" loading="lazy"></iframe>
<a class="go" href="../../?problem=${p.id}">Open the model in Nodal</a>
<h2>Comparison</h2>
<table><thead><tr><th>Quantity</th><th>By hand</th><th>Model</th></tr></thead><tbody>
${rows}
</tbody></table>
${p.note ? `<p class="muted" style="margin-top:12px">${esc(p.note)}</p>` : ''}
<h2>Think first, then check</h2>
<p>${esc(p.ask[0])}</p>
<details><summary>Answer</summary><p>${esc(p.ask[1])}</p></details>` });

fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
for (const p of PROBLEMS) {
  const q = p.build(), e = new Engine(); await e.run(q); const rows: string[] = [];
  for (const h of p.results) { const got = modelValue(q, id => e.outputs(id), h); if (Math.abs(got / h.value - 1) > (h.tol ?? 1e-4)) throw new Error(`${p.id}, ${h.name}: by hand ${h.value}, model ${got}`); rows.push(`<tr><td>${esc(h.name)}</td><td>${num(h.value)} ${h.unit}</td><td>${num(h.from === 'maxV' ? Math.abs(got) : got)} ${h.unit}</td></tr>`); }
  fs.mkdirSync(path.join(OUT, p.id)); fs.writeFileSync(path.join(OUT, p.id, 'index.html'), single(p, rows.join('\n'), q));
}
const courses = [...new Set(PROBLEMS.map(p => p.course))];
fs.writeFileSync(path.join(OUT, 'index.html'), page({ title: 'Worked problems in structural analysis, with models to change', desc: 'Beams, frames, trusses, buckling and concrete: the question, the solution by hand, and an interactive model in the browser. Free for classes.', up: '../', url: `${SITE}learn/`, body: `<h1>Worked problems</h1>
<p>Each has a question, the solution by hand, and the same structure as a model that you can change. Free to use in a class, with no account.</p>
${courses.map(c => `<h2>${c}</h2>\n<ul class="list">${PROBLEMS.filter(p => p.course === c).map(p => `<li><a href="./${p.id}/">${esc(p.title)}</a><span>${esc(p.summary)}</span></li>`).join('\n')}</ul>`).join('\n')}
<h2>Use them in a course</h2>
<p>Link to a page, or put only the model into your learning system: open it in Nodal, then File → Share or embed. To make your own problem, build any model and share it the same way. The model travels in the link, and nothing is uploaded.</p>` }));
fs.writeFileSync(path.resolve('public/sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[SITE, `${SITE}learn/`, ...PROBLEMS.map(p => `${SITE}learn/${p.id}/`)].map(u => `<url><loc>${u}</loc></url>`).join('\n')}\n</urlset>\n`);
console.log(`${PROBLEMS.length} worked problems written to public/learn`);
