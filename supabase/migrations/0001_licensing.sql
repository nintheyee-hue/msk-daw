-- Infinite Audios licensing.
--
-- A licence is a key the owner sells. The first account to redeem a key claims it (claimed_by), so a
-- key belongs to one account. Each redeemed device is an activation; a licence allows up to
-- max_devices of them (2 by default). All writes go through the Edge Functions (activate /
-- entitlement / deactivate) using the service role; the policies here only let an account READ its own
-- licence and devices, never grant itself one.

create extension if not exists pgcrypto;

create table if not exists public.licenses (
  id          uuid primary key default gen_random_uuid(),
  key         text unique not null,
  status      text not null default 'active',          -- 'active' | 'revoked'
  plan        text not null default 'pro',
  max_devices int  not null default 2,
  expires_at  timestamptz,                             -- null = perpetual (yours for good)
  note        text,                                    -- buyer email / order id, for your records
  claimed_by  uuid references auth.users(id),          -- the account that redeemed it (null until then)
  created_at  timestamptz not null default now()
);

create table if not exists public.activations (
  id          uuid primary key default gen_random_uuid(),
  license_id  uuid not null references public.licenses(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  device_id   text not null,
  device_name text,
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  unique (license_id, device_id)
);

create index if not exists activations_license_idx on public.activations(license_id);
create index if not exists activations_user_idx    on public.activations(user_id);

alter table public.licenses    enable row level security;
alter table public.activations enable row level security;

-- An account may read the licence it has claimed and its own activations. No one may write from the
-- client: the Edge Functions (service role) do all writes, so the device limit cannot be bypassed.
drop policy if exists licenses_read_own on public.licenses;
create policy licenses_read_own on public.licenses
  for select to authenticated using (claimed_by = auth.uid());

drop policy if exists activations_read_own on public.activations;
create policy activations_read_own on public.activations
  for select to authenticated using (user_id = auth.uid());
