// POST { key, deviceId, deviceName } — redeem a licence key on this device.
//
// Binds the key to the calling account (if unclaimed), activates this device, and enforces the device
// limit. On the limit it returns 403 with the devices already on the key, so the app can offer to free
// one. The whole decision is here on the server, with the service role: the app cannot fake it.
import { devicesOf, entPayload, expired, json, type LicenseRow, preflight, service, userOf } from '../_shared/lib.ts';

Deno.serve(async (req) => {
  const pre = preflight(req); if (pre) return pre;
  const user = await userOf(req);
  if (!user) return json({ error: 'Sign in first.' }, 401);

  let body: { key?: string; deviceId?: string; deviceName?: string };
  try { body = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const key = String(body.key ?? '').trim().toUpperCase();
  const deviceId = String(body.deviceId ?? '').trim();
  const deviceName = String(body.deviceName ?? 'Device').slice(0, 80);
  if (!key || !deviceId) return json({ error: 'Missing key or device.' }, 400);

  const svc = service();
  const { data: lic } = await svc.from('licenses').select('*').eq('key', key).maybeSingle();
  const license = lic as LicenseRow | null;
  if (!license) return json({ error: 'key not found' }, 404);
  if (license.status !== 'active') return json({ error: 'revoked' }, 403);
  if (expired(license)) return json({ error: 'expired' }, 403);
  if (license.claimed_by && license.claimed_by !== user.id) return json({ error: 'another account' }, 403);

  if (!license.claimed_by) {
    await svc.from('licenses').update({ claimed_by: user.id }).eq('id', license.id);
  }

  // Is this device already on the key? Re-activating the same device never counts against the limit.
  const { data: existing } = await svc.from('activations').select('id').eq('license_id', license.id).eq('device_id', deviceId).maybeSingle();
  if (!existing) {
    const { count } = await svc.from('activations').select('id', { count: 'exact', head: true }).eq('license_id', license.id);
    if ((count ?? 0) >= license.max_devices) {
      return json({ error: 'device limit', maxDevices: license.max_devices, devices: await devicesOf(svc, license.id) }, 403);
    }
  }

  await svc.from('activations').upsert(
    { license_id: license.id, user_id: user.id, device_id: deviceId, device_name: deviceName, last_seen: new Date().toISOString() },
    { onConflict: 'license_id,device_id' },
  );

  return json(entPayload(license, await devicesOf(svc, license.id)));
});
