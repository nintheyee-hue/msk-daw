-- Stripe auto-issue: remember which Stripe Checkout session minted a licence, so a retried webhook
-- (Stripe re-sends until it gets a 200) reuses the same key instead of making a second one.
alter table public.licenses add column if not exists stripe_session text unique;
