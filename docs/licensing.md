# Licensing & activation (owner guide)

The studio is **free**: Infinite Audios opens with no account and no licence. What a licence key
unlocks is **cloud stem separation** — the one feature that costs you money to run (GPU time on the
server). Separation on the user's own computer, and everything else, stays free. A key is sold once;
the first account to redeem it owns it, and it works on up to **2 devices**. The server verifies the
key on every cloud job, so the value lives where it can't be pirated: on your server, not in the
open-source (AGPL-3.0) client.

Everything the app talks to lives on your existing Supabase project (the same one that holds accounts,
in `ui/src/auth.config.ts`). **No secrets go in the app or this repo** — the Edge Functions use the
service-role key, which Supabase injects into them.

## What's in the repo

- `supabase/migrations/0001_licensing.sql` — the `licenses` and `activations` tables, with row-level
  security so an account can only *read* its own licence, never grant itself one.
- `supabase/functions/activate` — redeem a key + bind this device + enforce the 2-device limit.
- `supabase/functions/entitlement` — "does this account have cloud access on this device?" (the app
  checks this after sign-in and every 6 hours, to show cloud separation as unlocked).
- `supabase/functions/deactivate` — free a device seat.
- `scripts/make-license-keys.mjs` — generate keys (run locally with your service key).

## One-time setup

You need the Supabase CLI (`npm i -g supabase`) and your project ref (the `aswwq…` part of the URL).

1. **Create the tables.** Either paste `supabase/migrations/0001_licensing.sql` into the Supabase
   dashboard → SQL editor and run it, or:
   ```sh
   supabase link --project-ref aswwqjqtnspthkgeextf
   supabase db push
   ```
2. **Deploy the functions:**
   ```sh
   supabase functions deploy activate
   supabase functions deploy entitlement
   supabase functions deploy deactivate
   ```
   They need no secrets of their own — `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
   `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase automatically. `verify_jwt` stays on (default),
   so only signed-in accounts can call them.

That's it. The app already points at `…/functions/v1/<name>` (see `ui/src/license.config.ts`).

## Making keys to sell

Set your service key in the environment (keep it secret — never commit it, never paste it in chat):

```powershell
$env:SUPABASE_URL = 'https://aswwqjqtnspthkgeextf.supabase.co'
$env:SUPABASE_SERVICE_ROLE_KEY = '...'   # Supabase → Project Settings → API → service_role
```

Then:

```powershell
node scripts/make-license-keys.mjs 10                      # 10 perpetual Pro keys, 2 devices each
node scripts/make-license-keys.mjs 5 --note "bandcamp"     # tag a batch for your records
node scripts/make-license-keys.mjs 1 --max-devices 3 --expires 2027-01-01
```

It prints the keys. Hand one to each buyer.

## Day-to-day

- **Revoke a key** (chargeback, leak): in the dashboard set its row's `status` to `revoked`. The device
  it's on stops working within 6 hours (or at next launch).
- **See who's on a key:** the `activations` table lists each licence's devices and when they last
  checked in.
- **A buyer got a new computer:** they free a seat themselves on the activation screen (Remove), or you
  delete the old `activations` row.
- **Your own testing:** the studio is free, so it opens with no account. To try cloud separation
  without buying, make a key with `make-license-keys.mjs` and redeem it on the Account screen
  (Settings → Account, or Extract stems → Cloud → Unlock cloud separation).

## Selling hands-off with Stripe

`supabase/functions/stripe-webhook` mints a key and emails it on each paid Checkout, so you never touch
an order. The flow: buyer pays on a Stripe Checkout / Payment Link → Stripe calls the webhook → it
verifies the call, inserts a `licenses` row, and emails the key → buyer pastes it into the app.

Set up once:

1. **Schema:** run `supabase/migrations/0002_stripe.sql` (adds `stripe_session` for idempotency, so a
   retried webhook reuses the same key instead of minting a second).
2. **A product:** in Stripe, create a product + price and a **Payment Link** (or a Checkout session). To
   vary the licence, set metadata on the *price*: `max_devices`, `plan`, `expires_days` (defaults: 2,
   `pro`, perpetual).
3. **Deploy the webhook with JWT off** (Stripe isn't a signed-in user; the Stripe signature is the auth):
   ```sh
   supabase functions deploy stripe-webhook --no-verify-jwt
   ```
4. **Add the Stripe endpoint:** Stripe → Developers → Webhooks → add
   `https://aswwqjqtnspthkgeextf.supabase.co/functions/v1/stripe-webhook`, event
   `checkout.session.completed`. Stripe shows a signing secret (`whsec_…`).
5. **Set the secrets** (never in the app or this repo):
   ```sh
   supabase secrets set STRIPE_SECRET_KEY=sk_live_... STRIPE_WEBHOOK_SECRET=whsec_...
   supabase secrets set RESEND_API_KEY=re_... LICENSE_FROM="Infinite Audios <keys@yourdomain>"
   ```
   `RESEND_API_KEY` / `LICENSE_FROM` are optional — without them the key is still stored (look it up by
   buyer email in the `licenses` table), it just isn't auto-emailed. [Resend](https://resend.com) is one
   simple email provider; swap `emailKey()` for any other.

Test it with Stripe test mode (`sk_test_…`, a test Payment Link, card `4242 4242 4242 4242`) before
going live. The manual `make-license-keys.mjs` still works alongside this for comps and support.

## Where to take it next

- **Server-side value.** The one genuinely un-pirateable part is a feature that runs on your server and
  never ships to the client. The account + entitlement system here is the foundation for that.
