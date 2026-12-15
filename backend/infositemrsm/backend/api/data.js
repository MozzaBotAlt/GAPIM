import { pool } from '../lib/db.js';
import { allowMethods, applyCors, readBearerToken, sendJson } from '../lib/http.js';
import { verifyTenantToken } from '../lib/tenant-auth.js';

const EMPTY_FEED = { slides: [], events: [], settings: {} };

export default async function handler(request, response) {
  if (!applyCors(request, response)) return;
  if (!allowMethods(request, response, ['GET', 'PUT', 'POST'])) return;

  let tenant;
  try {
    tenant = await verifyTenantToken(readBearerToken(request));
  } catch {
    sendJson(response, 401, { error: 'Valid signage token required.' });
    return;
  }

  try {
    if (request.method === 'GET') {
      const { rows } = await pool.query(
        'SELECT payload FROM client_content WHERE client_key = $1',
        [tenant.clientKey]
      );
      sendJson(response, 200, rows[0]?.payload || EMPTY_FEED);
      return;
    }

    const payload = request.body;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      sendJson(response, 400, { error: 'Feed must be a JSON object.' });
      return;
    }

    await pool.query(
      `INSERT INTO client_content (client_key, payload, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (client_key)
       DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
       WHERE client_content.client_key = $1`,
      [tenant.clientKey, JSON.stringify(payload)]
    );
    sendJson(response, 200, { ok: true });
  } catch (error) {
    console.error('Tenant feed request failed.', error);
    sendJson(response, 500, { error: 'Feed storage is temporarily unavailable.' });
  }
}
