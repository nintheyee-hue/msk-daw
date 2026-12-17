// POST { deviceId } — free a device seat on the calling account's licence.
//
// Removes the activation for this account and the given device (this computer or another one listed on
// the activation screen), so the key can be activated elsewhere. Returns the licence's remaining
// devices for the UI.
import { devicesOf, entPayload, json, type LicenseRow, preflight, service, userOf } from '../_shared/lib.ts';

Deno.serve(async (req) => {
  const pre = preflight(req); if (pre) return pre;
  const user = await userOf(req);
  if (!user) return json({ error: 'Sign in first.' }, 401);

  let body: { deviceId?: string };
  try { body = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const deviceId = String(body.deviceId ?? '').trim();
  if (!deviceId) return json({ error: 'Missing device.' }, 400);

  const svc = service();
  // the licence this account claimed (a device can only be freed off the account's own licence)
  const { data: act } = await svc.from('activations').select('license_id').eq('user_id', user.id).eq('device_id', deviceId).maybeSingle();
  await svc.from('activations').delete().eq('user_id', user.id).eq('device_id', deviceId);

  if (!act) return json({ ok: true, devices: [] });
  const { data: lic } = await svc.from('licenses').select('*').eq('id', act.license_id).maybeSingle();
  const license = lic as LicenseRow | null;
  if (!license) return json({ ok: true, devices: [] });
  return json({ ok: true, ...entPayload(license, await devicesOf(svc, license.id)) });
});
