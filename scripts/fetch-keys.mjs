// Prepares the Synkopa Instruments piano for the installer, in app/resources/keys.
// 1. Downloads the original recordings (24-bit, 185 MB: 4 dynamics and the key-release noises) into target/keys-src, each checked
//    against the SHA-256 pinned in assets-manifest.json; files already there are reused.
// 2. Runs `wave-keys-prep`, which cuts them to the 9 s the engine plays and stores 16-bit
//    FLAC (about 33 MB). See docs/keys.md.
//   node scripts/fetch-keys.mjs
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(join(root, 'assets-manifest.json'), 'utf8'));
const kit = manifest.instruments.find(k => k.id === 'salamander-piano');
if (!kit) throw new Error('assets-manifest.json has no salamander-piano kit');
const src = join(root, 'target', 'keys-src');
const out = join(root, 'app', 'resources', 'keys');
await mkdir(src, { recursive: true });
await mkdir(out, { recursive: true });

/** Tries per file: about 3 minutes of waiting in all. */
const TRIES = 8;
// on GitHub the reason shows on the run's page, not only in its log
process.on('uncaughtException', e => { if (process.env.GITHUB_ACTIONS) console.log(`::error::fetch-keys: ${e.message}`); console.error(e); process.exit(1); });

const sha = b => createHash('sha256').update(b).digest('hex');
async function fetchOne(s) {
  const dst = join(src, s.file);
  try {
    if ((await stat(dst)).size === s.bytes && sha(await readFile(dst)) === s.sha256.toLowerCase()) return false;
  } catch { /* not there yet */ }
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(s.url);
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { wait: Number(res.headers.get('retry-after')) * 1000 });
      const buf = Buffer.from(await res.arrayBuffer());
      if (sha(buf) !== s.sha256.toLowerCase()) throw new Error('checksum mismatch');
      await writeFile(dst + '.part', buf);
      await rename(dst + '.part', dst);
      return true;
    } catch (e) {
      const why = e.cause?.code ?? e.cause?.message ?? '';
      if (attempt === TRIES) throw new Error(`${s.file}: ${e.message} ${why}`.trim());
      // the server turns away a build machine that asks for much at once: it says how long, or we wait longer each time
      await new Promise(r => setTimeout(r, Math.min(60_000, Math.max(e.wait || 0, 2000 * 2 ** (attempt - 1))) + Math.random() * 1000));
    }
  }
}

let got = 0;
const queue = [...kit.samples];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let s; (s = queue.shift()); ) if (await fetchOne(s)) got++;
}));
console.log(`Synkopa Instruments: ${kit.samples.length} originals in ${src} (${got} downloaded)`);

// only what the manifest names goes into the installer
const wanted = new Set(kit.samples.map(s => s.file));
for (const f of await readdir(src)) if (!wanted.has(f)) await rm(join(src, f), { force: true });

const prep = spawnSync('cargo', ['run', '--quiet', '-p', 'wave-keys-prep', '--', src, out], { cwd: root, stdio: 'inherit' });
if (prep.error) throw new Error(`could not run cargo: ${prep.error.message}`);
if (prep.status !== 0) throw new Error(`wave-keys-prep failed (exit ${prep.status})`);

// CC-BY asks that changes be indicated
await writeFile(join(out, 'ATTRIBUTION.txt'), `${kit.attribution}
Changes: each recording is cut to 9 seconds with a fade-out and stored as 16-bit FLAC.
`);
console.log(`Synkopa Instruments: ready in ${out}`);
