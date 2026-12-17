# Licensing & activation (owner guide)

Infinite Audios gates the studio on **account sign-in + an active licence on this device**. A licence
is a key you sell; the first account to redeem a key owns it, and it activates on up to **2 devices**.
This stops the piracy that actually happens — shared cracked copies and one login shared with the
world. (It is not literally uncrackable: the app is open source under AGPL-3.0, so someone building
from source can strip the check. The durable protection is value that lives on your server.)

Everything the app talks to lives on your existing Supabase project (the same one that holds accounts,
in `ui/src/auth.config.ts`). **No secrets go in the app or this repo** — the Edge Functions use the
service-role key, which Supabase injects into them.

## What's in the repo

- `supabase/migrations/0001_licensing.sql` — the `licenses` and `activations` tables, with row-level
  security so an account can only *read* its own licence, never grant itself one.
- `supabase/functions/activate` — redeem a key + bind this device + enforce the 2-device limit.
- `supabase/functions/entitlement` — "is this account licensed on this device?" (the app checks this
  at start and every 6 hours).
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
- **Your own testing:** the owner bypass is still there — press `Ctrl+Shift+Alt+M` on the sign-in or
  activation screen to open the studio without a licence, for this run only.

## Where to take it next

- **Stripe → auto-issue keys.** A Stripe webhook (another Edge Function) can insert a `licenses` row on
  each paid order and email the key, so sales are hands-off. The `make-license-keys` logic is the body
  of that function.
- **Server-side value.** The one genuinely un-pirateable part is a feature that runs on your server and
  never ships to the client. The account + entitlement system here is the foundation for that.
