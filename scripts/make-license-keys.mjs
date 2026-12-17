#!/usr/bin/env node
// Generate Infinite Audios licence keys and insert them into the Supabase `licenses` table.
//
// This talks to Supabase with the SERVICE ROLE key, so run it only on your own machine and never
// commit the key. Set it in the environment first (PowerShell):
//   $env:SUPABASE_URL = 'https://aswwqjqtnspthkgeextf.supabase.co'
//   $env:SUPABASE_SERVICE_ROLE_KEY = '...'   # from Supabase -> Project Settings -> API (keep secret)
//
// Then, e.g. 10 perpetual Pro keys, 2 devices each:
//   node scripts/make-license-keys.mjs 10
//   node scripts/make-license-keys.mjs 5 --note "bandcamp batch" --max-devices 2 --expires 2027-01-01
//
// It prints the keys it made. Give one key to each buyer; the first account to redeem it owns it.
import crypto from 'node:crypto';

const URL = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !SERVICE) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment first (see the header).');
  process.exit(1);
}

const args = process.argv.slice(2);
const count = Math.max(1, Math.min(1000, parseInt(args[0], 10) || 1));
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : def; };
const note = opt('note', null);
const maxDevices = parseInt(opt('max-devices', '2'), 10);
const plan = opt('plan', 'pro');
const expires = opt('expires', null); // ISO date, or omit for perpetual

// No 0/O/1/I so keys are easy to read and type.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const group = () => Array.from({ length: 4 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const makeKey = () => 'INF-' + [group(), group(), group(), group()].join('-');

const rows = Array.from({ length: count }, () => ({
  key: makeKey(), plan, max_devices: maxDevices, note,
  expires_at: expires ? new Date(expires).toISOString() : null,
}));

const r = await fetch(URL.replace(/\/$/, '') + '/rest/v1/licenses', {
  method: 'POST',
  headers: { apikey: SERVICE, Authorization: 'Bearer ' + SERVICE, 'Content-Type': 'application/json', Prefer: 'return=representation' },
  body: JSON.stringify(rows),
});
if (!r.ok) { console.error('Failed:', r.status, await r.text()); process.exit(1); }

const made = await r.json();
console.log(`Made ${made.length} key(s)${note ? ` (${note})` : ''}, ${maxDevices} device(s) each${expires ? `, expiring ${expires}` : ', perpetual'}:\n`);
for (const row of made) console.log('  ' + row.key);
