// Bundles src/*.js (ES modules) into one self-contained index.html: no server-side build, no libraries.
import { readFileSync, writeFileSync } from 'node:fs';
const ORDER = ['math', 'physics', 'body', 'stances', 'balance', 'getup', 'controller', 'combat', 'anatomy', 'damage', 'stability', 'injury', 'sim', 'scenarios', 'render', 'integrity', 'main'];
let code = '';
for (const name of ORDER) {
  let src = readFileSync(new URL(`../src/${name}.js`, import.meta.url), 'utf8');
  src = src.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?[ \t]*$/gm, '');
  src = src.replace(/^export\s+(const|function|class|let)/gm, '$1');
  code += `\n// ===== ${name}.js =====\n` + src;
}
// the version shown in the page (title and the bar): bump VERSION with every published build
const VERSION = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const html = readFileSync(new URL('../src/index.template.html', import.meta.url), 'utf8')
  .replaceAll('__VERSION__', VERSION)
  .replace('/*BUNDLE*/', () => `(() => {\n'use strict';\n${code}\n})();`);
writeFileSync(new URL('../index.html', import.meta.url), html);
console.log(`index.html ${VERSION} written (${(html.length / 1024).toFixed(0)} KB)`);
