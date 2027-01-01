// Copies the built-in sounds the mobile app uses into site/mobile/sounds and writes their
// roots and lengths to site/mobile/sounds.js, so a phone song and the desktop app play the
// same recordings (the project file names them by their `lib:Standard/` path).
//   node scripts/build-mobile-sounds.mjs
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const CHOICES = {
  kick: ['own-kick-heavy', 'own-kick-knock', 'own-kick-tight', 'own-kick-round', 'own-kick-dusty', 'own-kick-floor', 'kick-trap-hard', 'kick-808-punch'],
  snare: ['own-snare-snap', 'own-snare-crack', 'own-snare-tight', 'own-snare-dusty', 'own-snare-wood', 'snare-808-snappy', 'own-rim-side'],
  clap: ['own-clap-tight', 'own-clap-soft', 'own-clap-crowd', 'clap-808', 'own-snap'],
  hat: ['own-hat-tick', 'own-hat-steel', 'own-hat-air', 'own-hat-dusty', 'hat-808-closed', 'own-shaker'],
  open: ['own-open-short', 'own-open-air', 'own-open-dusty', 'own-open-steel', 'hat-808-open'],
  bass: ['own-808-clean', 'own-808-long', 'own-808-drive', 'own-808-rage', 'own-808-sad', 'own-808-short', 'bass-808-sub'],
  keys: ['fm-piano', 'upright-piano', 'harp', 'vibraphone', 'strings-stab', 'pizzicato'],
  lead: ['kalimba', 'glockenspiel', 'marimba', 'steel-drum', 'flute-staccato', 'choir-shot', 'pizzicato'],
};

const table = readFileSync(new URL('crates/engine/src/factory_files.rs', root), 'utf8');
const field = (block, name) => block.match(new RegExp(`${name}: ("([^"]*)"|[\\w.]+)`));
const out = new URL('site/mobile/sounds/', root);
mkdirSync(out, { recursive: true });
const wanted = new Set(Object.values(CHOICES).flat().map((n) => `${n}.flac`));
for (const f of readdirSync(out)) if (f.endsWith('.flac') && !wanted.has(f)) rmSync(new URL(f, out));

const sounds = {};
for (const file of wanted) {
  const at = table.indexOf(`file: "${file}"`);
  if (at < 0) throw new Error(`${file} is not in the built-in library`);
  const block = table.slice(at, table.indexOf('include_bytes!', at));
  sounds[file.slice(0, -5)] = {
    name: field(block, 'name')[2],
    root: Number(field(block, 'root')[1]),
    dur: Number(field(block, 'dur')[1]),
    ch: Number(field(block, 'ch')[1]),
  };
  copyFileSync(new URL(`crates/engine/library/${file}`, root), new URL(file, out));
}
writeFileSync(
  new URL('site/mobile/sounds.js', root),
  `// Written by scripts/build-mobile-sounds.mjs. Do not edit.\nexport const CHOICES = ${JSON.stringify(CHOICES, null, 2)};\n\nexport const SOUNDS = ${JSON.stringify(sounds, null, 2)};\n`,
);
console.log(`${wanted.size} sounds`);
