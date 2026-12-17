// Shared helpers for the Infinite Audios licensing Edge Functions.
//
// Each function runs on the account's behalf: the caller sends their Supabase access token, which the
// platform has already verified (verify_jwt). We read the user from it, then use the SERVICE ROLE
// client for the privileged reads and writes, so the device limit is enforced on the server and the
// app can never grant itself a licence. The service key is injected by Supabase — it is never in the
// app or this repo.
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function preflight(req: Request): Response | null {
  return req.method === 'OPTIONS' ? new Response('ok', { headers: CORS }) : null;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

/** The service-role client (bypasses RLS): for the licence reads/writes the functions own. */
export function service(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** The signed-in account from the request's token, or null. */
export async function userOf(req: Request): Promise<{ id: string; email: string } | null> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const c = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: 'Bearer ' + token } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await c.auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? '' };
}

export interface LicenseRow {
  id: string; key: string; status: string; plan: string; max_devices: number; expires_at: string | null; claimed_by: string | null;
}
export interface ActivationRow { device_id: string; device_name: string | null; last_seen: string; created_at: string; }

export const expired = (l: LicenseRow) => !!l.expires_at && Date.parse(l.expires_at) < Date.now();

/** The devices a licence is active on, newest check-in first, in the shape the app expects. */
export async function devicesOf(svc: SupabaseClient, licenseId: string) {
  const { data } = await svc.from('activations').select('device_id, device_name, last_seen').eq('license_id', licenseId).order('last_seen', { ascending: false });
  return (data ?? []).map((d: ActivationRow) => ({ deviceId: d.device_id, deviceName: d.device_name ?? 'Device', lastSeen: Date.parse(d.last_seen) }));
}

/** The licence payload the app turns into an Entitlement. */
export const entPayload = (l: LicenseRow, devices: unknown[]) => ({
  plan: l.plan, expires: l.expires_at ? Date.parse(l.expires_at) : null, maxDevices: l.max_devices, devices,
});
