// POST { deviceId } — does the calling account have an active licence on this device?
//
// Returns { active:false } when there is no activation here, or the licence is revoked or expired;
// otherwise the entitlement, and refreshes this device's last_seen. The app calls this at start and
// every few hours, so a revoked key or a freed seat stops working within that window.
import { devicesOf, entPayload, expired, json, type LicenseRow, preflight, service, userOf } from '../_shared/lib.ts';

Deno.serve(async (req) => {
  const pre = preflight(req); if (pre) return pre;
  const user = await userOf(req);
  if (!user) return json({ error: 'Sign in first.' }, 401);

  let body: { deviceId?: string };
  try { body = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const deviceId = String(body.deviceId ?? '').trim();
  if (!deviceId) return json({ error: 'Missing device.' }, 400);

  const svc = service();
  const { data: act } = await svc.from('activations').select('license_id').eq('user_id', user.id).eq('device_id', deviceId).maybeSingle();
  if (!act) return json({ active: false });

  const { data: lic } = await svc.from('licenses').select('*').eq('id', act.license_id).maybeSingle();
  const license = lic as LicenseRow | null;
  if (!license || license.status !== 'active' || expired(license)) return json({ active: false });

  await svc.from('activations').update({ last_seen: new Date().toISOString() }).eq('license_id', license.id).eq('device_id', deviceId);
  return json({ active: true, ...entPayload(license, await devicesOf(svc, license.id)) });
});
