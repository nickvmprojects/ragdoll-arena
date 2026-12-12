// v0.6 bundler: every module gets its own block scope (v0.6 reuses names the v0.5 modules also use), imports become
// reads from a shared table, exports are written to it. One self-contained index.html, no libraries.
import { readFileSync, writeFileSync } from 'node:fs';
const ORDER = ['math', 'v6/terrain', 'physics', 'body', 'stances', 'balance', 'getup', 'controller', 'combat', 'anatomy', 'damage', 'stability', 'injury', 'sim',
  'render', 'integrity', 'v6/rig', 'v6/races', 'v6/creatures', 'v6/special', 'v6/obstacles', 'v6/moves', 'v6/shields', 'v6/ranged', 'v6/brain6', 'v6/puppet', 'v6/sim6', 'v6/player', 'v6/hudbody', 'v6/play6', 'v6/mirror', 'v6/simworker', 'v6/main6'];
let code = 'const __M = {};\n';
for (const name of ORDER) {
  let src = readFileSync(new URL(`../src/${name}.js`, import.meta.url), 'utf8');
  src = src.replace(/^import\s*\{([\s\S]*?)\}\s*from\s+['"][^'"]+['"];?[ \t]*$/gm, (_, names) => `const { ${names.split(',').map((n) => n.trim()).filter(Boolean).map((n) => n.replace(/\s+as\s+/, ': ')).join(', ')} } = __M;`);
  const exp = [];
  src = src.replace(/^export\s+(const|function|class|let)\s+([A-Za-z_$][\w$]*)/gm, (_, kw, n) => { exp.push(n); return `${kw} ${n}`; });
  // v0.17 the same bundle runs in the page and (from a blob: URL) in the sim worker, where the page's code is skipped
  const open = name === 'v6/main6' ? "if (typeof document !== 'undefined') {" : '{';
  code += `\n// ===== ${name}.js =====\n${open}\n${src}\n${exp.map((n) => `__M.${n} = ${n};`).join(' ')}\n}\n`;
  if (name === 'v6/simworker') code += `if (typeof document === 'undefined') __M.workerMain();\n`;
}
const VERSION = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const html = readFileSync(new URL('../src/index.template.html', import.meta.url), 'utf8')
  .replaceAll('__VERSION__', VERSION)
  .replace('<option value="four">four</option><option value="shove">shove test</option><option value="footwork">footwork test</option>', '<option value="pavise">a carried mantlet advances on 4 crossbows</option><option value="pavises">10 vs 10, both sides carry mantlets</option><option value="dinos">dinosaurs: a triceratops and 4 raptors vs 10 men</option><option value="raptors">5 raptors vs 6 men</option><option value="triceratops">a triceratops vs 8 men</option><option value="lancers">3 centaur lancers charge 6 men</option><option value="bestiary">6 creatures vs 10 men</option><option value="centaurs">4 centaurs vs 6 men</option><option value="scorpions">3 scorpion-men vs 6 men</option><option value="spiders">3 spider-men vs 6 men</option><option value="rhino">a rhino vs 5 men</option><option value="rhinos">2 rhinos vs 8 men</option><option value="giant">a giant vs 5 men</option><option value="races">5 vs 5 mixed races</option><option value="heroes">8 vs 8, glowing champions</option><option value="ruins">8 vs 8 in ruins</option><option value="walls">8 vs 8 across walls</option><option value="8v8b">8 vs 8 with archers</option><option value="archery">3 archers vs 4 swords</option><option value="4way">12 x 4 sides, mixed races</option><option value="2v1">2 vs 1</option><option value="2v2">2 vs 2</option><option value="3v3">3 vs 3</option><option value="8v8x">8 vs 8 with crossbows</option><option value="range">2 crossbows vs 3 swords</option><option value="6v6m">6 vs 6 all weapons</option><option value="5v5s">5 vs 5 with shields</option><option value="5v5">5 vs 5</option><option value="3way">3 vs 3 vs 3</option><option value="10v10v10">10 vs 10 vs 10</option><option value="30v30x">30 vs 30 in ranks, crossbows</option><option value="50v50">50 vs 50 in ranks</option><option value="50v50line">50 vs 50 one line (slow motion)</option><option value="stand">stand</option><option value="walk">walk</option>')
  .replace('/*BUNDLE*/', () => `(() => {\n'use strict';\n${code}\n})();`);
writeFileSync(new URL('../index.html', import.meta.url), html);
console.log(`index.html ${VERSION} written (${(html.length / 1024).toFixed(0)} KB)`);
