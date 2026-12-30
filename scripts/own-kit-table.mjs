// Puts the library's own sounds (made by `cargo run --release -p wave-engine --example own_kit -- <folder>`)
// in the library: copies the FLACs to crates/engine/library and writes their rows in
// crates/engine/src/factory_files.rs, behind the starter kit's. Run it again after changing a sound.
//   node scripts/own-kit-table.mjs <folder>
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), from = process.argv[2];
if (!from) throw new Error('the folder own_kit wrote to?');
const lib = join(root, 'crates/engine/library'), table = join(root, 'crates/engine/src/factory_files.rs');
const rows = JSON.parse(readFileSync(join(from, 'table.json'), 'utf8'));
for (const f of readdirSync(lib)) if (f.startsWith('own-') && !rows.some(r => r.file === f)) rmSync(join(lib, f));
for (const r of rows) copyFileSync(join(from, r.file), join(lib, r.file));

const src = readFileSync(table, 'utf8'), nl = src.includes('\r\n') ? '\r\n' : '\n';
const entry = r => ['    FactoryFile {', `        file: ${JSON.stringify(r.file)},`, `        name: ${JSON.stringify(r.name)},`, `        group: ${JSON.stringify(r.group)},`,
  `        root: ${r.root},`, `        pitched: ${r.pitched},`, `        dur: ${r.dur.toFixed(4)},`, `        ch: ${r.ch},`, `        bytes: include_bytes!("../library/${r.file}"),`, '    },'].join('\n') + '\n';
const clean = src.replaceAll('\r\n', '\n').replace(/    FactoryFile \{\n        file: "own-[^]*?\n    \},\n/g, '');
// after the starter kit: within a group, the library lists the sounds in the table's order
const at = clean.indexOf('];\n');
if (at < 0 || !clean.slice(0, at).includes('file: "msk-')) throw new Error('the starter kit is not in the table');
writeFileSync(table, (clean.slice(0, at) + rows.map(entry).join('') + clean.slice(at)).replaceAll('\n', nl));
console.log(`${rows.length} sounds in the library`);
