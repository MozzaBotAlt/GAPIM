import { pool } from '../lib/db.js';
import { allowMethods, applyCors, readBearerToken, sendJson } from '../lib/http.js';
import { verifyTenantToken } from '../lib/tenant-auth.js';

export default async function handler(request, response) {
  if (!applyCors(request, response)) return;
  if (!allowMethods(request, response, ['GET'])) return;

  let tenant;
  try {
    tenant = await verifyTenantToken(readBearerToken(request));
  } catch {
    sendJson(response, 401, { error: 'Invalid or expired token.' });
    return;
  }

  try {
    const { rowCount } = await pool.query(
      'SELECT 1 FROM client_apps WHERE client_key = $1 AND folder_path = $2',
      [tenant.clientKey, tenant.folderPath]
    );
    if (!rowCount) {
      sendJson(response, 401, { error: 'Tenant is no longer active.' });
      return;
    }
    sendJson(response, 200, tenant);
  } catch (error) {
    console.error('Session validation failed.', error);
    sendJson(response, 500, { error: 'Session validation is temporarily unavailable.' });
  }
}
