// Packages reachable from the cockpit API entry. The cockpit server installs only
// these (plus the web runtime), so a new import must be listed or the API cannot start.
import { existsSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const builtins = new Set(builtinModules);
const specifiers = /(?:^|[^.\w$])(?:import\s+(?!type\b)(?:[\w$*{}\s,]+\s+from\s+)?|export\s+(?!type\b)[\w$*{}\s,]+\s+from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;

function source(file) {
  for (const candidate of [file + '.ts', file + '.tsx', resolve(file, 'index.ts'), file])
    if (existsSync(candidate) && !candidate.endsWith('/')) return candidate;
}

export function cockpitRuntimeDeps(root, entry = 'apps/api/src/cockpit-main.ts') {
  const seen = new Set(), packages = new Set(), queue = [resolve(root, entry)];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');
    for (const [, spec] of text.matchAll(specifiers)) {
      if (spec.startsWith('.')) {
        const next = source(resolve(dirname(file), spec.replace(/\.js$/, '')));
        if (!next) throw Error('无法解析驾驶舱源码引用：' + spec + '（' + file + '）');
        queue.push(next);
        continue;
      }
      if (spec.startsWith('node:') || builtins.has(spec.split('/')[0])) continue;
      packages.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
    }
  }
  return [...packages].sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) console.log(cockpitRuntimeDeps(resolve(import.meta.dirname, '../..')).join('\n'));
