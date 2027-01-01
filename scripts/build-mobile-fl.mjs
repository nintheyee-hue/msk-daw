// The phone app has no build step, but it reads FL Studio's effect settings the same way as the
// desktop: this writes ui/src/lib/flSettings.ts as plain JavaScript to site/mobile/fl-settings.js.
//   node scripts/build-mobile-fl.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const root = new URL('../', import.meta.url);
const ts = createRequire(new URL('ui/package.json', root))('typescript');
const source = readFileSync(new URL('ui/src/lib/flSettings.ts', root), 'utf8').replaceAll('\r\n', '\n');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true, newLine: ts.NewLineKind.LineFeed } });
writeFileSync(new URL('site/mobile/fl-settings.js', root), `// Written by scripts/build-mobile-fl.mjs from ui/src/lib/flSettings.ts. Do not edit.\n${outputText}`);
