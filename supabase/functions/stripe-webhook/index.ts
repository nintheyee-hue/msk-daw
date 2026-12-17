// Stripe -> licence key, hands-off.
//
// Stripe calls this after each paid Checkout. It verifies the call is really from Stripe (the webhook
// signature), mints a licence key, stores it against the buyer's email, and emails it to them. The
// buyer then pastes the key into the app's activation screen like any other key.
//
// Security: this function has NO user JWT (Stripe is not signed in), so deploy it with
// `--no-verify-jwt`. The Stripe signature check below is what authenticates the caller. The keys it
// needs live in Supabase function secrets, never in the app or this repo:
//   STRIPE_SECRET_KEY       sk_live_... (or sk_test_...)        -- Stripe -> Developers -> API keys
//   STRIPE_WEBHOOK_SECRET   whsec_...                           -- shown when you add the webhook
//   RESEND_API_KEY          re_...        (optional: to email the key; else look it up in Supabase)
//   LICENSE_FROM            "Infinite Audios <keys@yourdomain>" (optional: the From address)
//
// Vary the plan per product by setting metadata on the Stripe Price: max_devices, plan, expires_days.
import Stripe from 'npm:stripe@^16';
import { service } from '../_shared/lib.ts';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, { apiVersion: '2024-06-20' });
const WEBHOOK_SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET')!;

// No 0/O/1/I, so keys are easy to read and type. Same shape as scripts/make-license-keys.mjs.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeKey(): string {
  const n = 16;
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]);
  return 'INF-' + [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-');
}

async function emailKey(to: string, key: string): Promise<void> {
  const RESEND = Deno.env.get('RESEND_API_KEY');
  if (!RESEND || !to) return; // not configured: the key is still stored; look it up in Supabase
  const from = Deno.env.get('LICENSE_FROM') ?? 'Infinite Audios <keys@infiniteaudios.app>';
  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to, subject: 'Your Infinite Audios licence key',
      html: `<p>Thanks for buying Infinite Audios.</p>
<p>Your licence key:</p>
<p style="font:600 20px ui-monospace,Menlo,monospace;letter-spacing:2px">${key}</p>
<p>Open Infinite Audios, sign in (or create a free account), and paste this key on the activation
screen. It works on up to 2 devices.</p>`,
    }),
  });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const sig = req.headers.get('stripe-signature');
  const body = await req.text(); // raw body required for signature verification
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, sig!, WEBHOOK_SECRET);
  } catch (e) {
    return new Response('Bad signature: ' + (e as Error).message, { status: 400 });
  }

  if (event.type !== 'checkout.session.completed') {
    return new Response(JSON.stringify({ ignored: event.type }), { status: 200 });
  }

  const session = event.data.object as Stripe.Checkout.Session;
  const email = session.customer_details?.email ?? session.customer_email ?? null;
  const svc = service();

  // Idempotent: a retried webhook for the same Checkout session reuses the key already minted.
  const { data: already } = await svc.from('licenses').select('key').eq('stripe_session', session.id).maybeSingle();
  if (already) { await emailKey(email ?? '', already.key); return new Response(JSON.stringify({ ok: true, reused: true }), { status: 200 }); }

  // Plan details from the purchased Price's metadata (optional), else sensible defaults.
  let maxDevices = 2, plan = 'pro', expiresDays: number | null = null;
  try {
    const items = await stripe.checkout.sessions.listLineItems(session.id, { limit: 1 });
    const md = (items.data[0]?.price?.metadata ?? {}) as Record<string, string>;
    if (md.max_devices) maxDevices = Number(md.max_devices);
    if (md.plan) plan = md.plan;
    if (md.expires_days) expiresDays = Number(md.expires_days);
  } catch { /* keep the defaults */ }

  const key = makeKey();
  const expires_at = expiresDays ? new Date(Date.now() + expiresDays * 86_400_000).toISOString() : null;
  const { data, error } = await svc.from('licenses')
    .insert({ key, plan, max_devices: maxDevices, expires_at, note: email, stripe_session: session.id })
    .select('key').single();
  if (error) {
    // a race lost the unique(stripe_session): the other call made the key, so fetch and email it
    const { data: row } = await svc.from('licenses').select('key').eq('stripe_session', session.id).maybeSingle();
    if (row) { await emailKey(email ?? '', row.key); return new Response(JSON.stringify({ ok: true }), { status: 200 }); }
    return new Response('insert failed: ' + error.message, { status: 500 }); // Stripe will retry
  }

  await emailKey(email ?? '', data.key);
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
});
