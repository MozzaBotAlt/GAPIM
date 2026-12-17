import { pool } from '../lib/db.js';
import { allowMethods, applyCors, readBearerToken, sendJson } from '../lib/http.js';
import { verifyTenantToken } from '../lib/tenant-auth.js';

export default async function handler(request, response) {
  if (!applyCors(request, response)) return;
  if (!allowMethods(request, response, ['POST'])) return;

  let tenant;
  try {
    tenant = await verifyTenantToken(readBearerToken(request));
  } catch {
    sendJson(response, 401, { error: 'Valid signage token required.' });
    return;
  }
  if (tenant.role !== 'display') {
    sendJson(response, 403, { error: 'Only signage displays may send heartbeats.' });
    return;
  }

  const deviceId = typeof request.body?.deviceId === 'string' ? request.body.deviceId.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deviceId)) {
    sendJson(response, 400, { error: 'A valid anonymous device ID is required.' });
    return;
  }

  try {
    const { rows } = await pool.query(
      `SELECT status, token_version
       FROM client_apps
       WHERE client_key = $1 AND folder_path = $2`,
      [tenant.clientKey, tenant.folderPath]
    );
    const current = rows[0];
    if (!current || current.status !== 'active' || current.token_version !== tenant.tokenVersion) {
      sendJson(response, 401, { error: 'Tenant session is no longer active.' });
      return;
    }
    await pool.query(
      `DELETE FROM client_devices
       WHERE last_seen_at < NOW() - INTERVAL '5 minutes'`
    );
    await pool.query(
      `INSERT INTO client_devices (client_key, device_id, last_seen_at)
       VALUES ($1, $2::uuid, NOW())
       ON CONFLICT (client_key, device_id)
       DO UPDATE SET last_seen_at = NOW()`,
      [tenant.clientKey, deviceId]
    );
    sendJson(response, 200, { ok: true });
  } catch (error) {
    console.error('Device heartbeat failed.', error);
    sendJson(response, 500, { error: 'Device status is temporarily unavailable.' });
  }
}
