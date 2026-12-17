import bcrypt from 'bcryptjs';
import { pool } from '../lib/db.js';
import { allowMethods, applyCors, sendJson } from '../lib/http.js';
import { createTenantToken } from '../lib/tenant-auth.js';

export default async function handler(request, response) {
  if (!applyCors(request, response)) return;
  if (!allowMethods(request, response, ['POST'])) return;

  try {
    const body = request.body;
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!code || code.length > 128) {
      sendJson(response, 401, { error: 'Invalid access code.' });
      return;
    }

    const { rows } = await pool.query(
      `SELECT client_key, folder_path, access_code, token_version
       FROM client_apps
       WHERE status = 'active'`
    );
    let matchedClient = null;
    for (const client of rows) {
      if (await bcrypt.compare(code, client.access_code)) {
        matchedClient = client;
        break;
      }
    }

    if (!matchedClient) {
      sendJson(response, 401, { error: 'Invalid access code.' });
      return;
    }

    const token = await createTenantToken(
      matchedClient.client_key,
      matchedClient.folder_path,
      matchedClient.token_version
    );
    sendJson(response, 200, {
      clientKey: matchedClient.client_key,
      folderPath: matchedClient.folder_path,
      token
    });
  } catch (error) {
    console.error('Access-code authentication failed.', error);
    sendJson(response, 500, { error: 'Authentication is temporarily unavailable.' });
  }
}
