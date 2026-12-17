import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import express from "express";
import rateLimit from "express-rate-limit";
import getPool from "../database.js";
import * as defaultAuth from "./backend/lib/tenant-auth.js";

const emptyFeed = { slides: [], events: [], settings: {} };
const codeCost = 12;

function applyCors(request, response, next, origins) {
  response.setHeader("Cache-Control", "no-store");
  const origin = request.get("origin");
  const allowedOrigins = new Set([
    ...origins.defaults,
    ...(process.env[origins.environment] || "")
      .split(",")
      .map((item) => item.trim().replace(/\/+$/, ""))
      .filter(Boolean),
  ]);

  if (origin && !allowedOrigins.has(origin.replace(/\/+$/, ""))) {
    response.removeHeader("Access-Control-Allow-Origin");
    response.status(403).json({ error: "Origin is not allowed." });
    return false;
  }

  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept");
  response.setHeader("Access-Control-Max-Age", "600");

  if (request.method === "OPTIONS") {
    response.status(204).end();
    return;
  }
  next();
}

function readBearerToken(request) {
  const match = /^Bearer ([^\s]+)$/i.exec(request.get("authorization") || "");
  return match ? match[1] : null;
}

function methodNotAllowed(methods) {
  return (_request, response) => {
    response.setHeader("Allow", methods.join(", "));
    response.status(405).json({ error: "Method not allowed." });
  };
}

function createAccessCode() {
  return randomBytes(10).toString("hex").toUpperCase();
}

async function withTransaction(pool, callback) {
  let client;
  try {
    client = typeof pool.connect === "function" ? await pool.connect() : pool;
  } catch (error) {
    throw new Error(`Failed to acquire database connection: ${error.message}`);
  }
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("InfoSiteMRSM transaction rollback failed.", rollbackError);
    }
    throw error;
  } finally {
    if (client !== pool) {
      client.release();
    }
  }
}

async function recordAudit(client, {
  actorType,
  actorClientKey = null,
  action,
  subjectClientKey = null,
  details = {},
}) {
  await client.query(
    `INSERT INTO infositemrsm_control_audit
       (actor_type, actor_client_key, action, subject_client_key, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [actorType, actorClientKey, action, subjectClientKey, JSON.stringify(details)],
  );
}

async function loadTenant(request, response, pool, allowedRoles, auth) {
  let tenant;
  try {
    tenant = await auth.verifyTenantToken(readBearerToken(request));
  } catch {
    response.status(401).json({ error: "Invalid or expired token." });
    return null;
  }

  if (!allowedRoles.includes(tenant.role)) {
    response.status(403).json({ error: "This action is not allowed for this role." });
    return null;
  }

  try {
    const { rows } = await pool.query(
      `SELECT status, token_version
       FROM client_apps
       WHERE client_key = $1 AND folder_path = $2`,
      [tenant.clientKey, tenant.folderPath],
    );
    const current = rows[0];
    if (
      !current ||
      current.status !== "active" ||
      current.token_version !== tenant.tokenVersion
    ) {
      response.status(401).json({ error: "Tenant session is no longer active." });
      return null;
    }
    return tenant;
  } catch (error) {
    console.error("Tenant session validation failed.", error);
    response.status(500).json({ error: "Session validation is temporarily unavailable." });
    return null;
  }
}

async function loadOwner(request, response, pool, auth) {
  let owner;
  try {
    owner = await auth.verifyOwnerToken(readBearerToken(request));
  } catch {
    response.status(401).json({ error: "Invalid or expired owner session." });
    return null;
  }

  try {
    const { rows } = await pool.query(
      `SELECT token_version
       FROM infositemrsm_owner_credentials
       WHERE singleton = TRUE`,
    );
    if (!rows[0] || rows[0].token_version !== owner.tokenVersion) {
      response.status(401).json({ error: "Owner session is no longer active." });
      return null;
    }
    return owner;
  } catch (error) {
    console.error("Owner session validation failed.", error);
    response.status(500).json({ error: "Owner session validation is temporarily unavailable." });
    return null;
  }
}

export function createInfositemrsmRouter({
  pool = getPool(), auth = defaultAuth, defaultFeed = emptyFeed,
  validateFeed = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value)),
  origins = { defaults: ["https://infositemrsm.vercel.app"], environment: "FRONTEND_ORIGINS" },
} = {}) {
  const router = express.Router();
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many sign-in attempts. Try again later." },
  });
  router.use((request, response, next) => applyCors(request, response, next, origins));

  router.post("/auth-code", loginLimiter, async (request, response) => {
    try {
      const code = typeof request.body?.code === "string" ? request.body.code.trim() : "";
      if (!code || code.length > 128) {
        response.status(401).json({ error: "Invalid access code." });
        return;
      }

      const { rows } = await pool.query(
        `SELECT client_key, folder_path, access_code, token_version
         FROM client_apps
         WHERE status = 'active'`,
      );
      let matchedClient = null;
      for (const client of rows) {
        if (await bcrypt.compare(code, client.access_code)) {
          matchedClient = client;
          break;
        }
      }

      if (!matchedClient) {
        response.status(401).json({ error: "Invalid access code." });
        return;
      }

      const token = await auth.createTenantToken(
        matchedClient.client_key,
        matchedClient.folder_path,
        matchedClient.token_version,
      );
      response.json({
        clientKey: matchedClient.client_key,
        folderPath: matchedClient.folder_path,
        token,
      });
    } catch (error) {
      console.error("Access-code authentication failed.", error);
      response.status(500).json({ error: "Authentication is temporarily unavailable." });
    }
  });

  router.post("/manager/auth-code", loginLimiter, async (request, response) => {
    try {
      const code = typeof request.body?.code === "string" ? request.body.code.trim() : "";
      if (!code || code.length > 128) {
        response.status(401).json({ error: "Invalid access code." });
        return;
      }

      const { rows } = await pool.query(
        `SELECT client_key, folder_path, access_code, token_version
         FROM client_apps
         WHERE status = 'active'`,
      );
      let matchedClient = null;
      for (const client of rows) {
        if (await bcrypt.compare(code, client.access_code)) {
          matchedClient = client;
          break;
        }
      }

      if (!matchedClient) {
        response.status(401).json({ error: "Invalid access code." });
        return;
      }

      const token = await auth.createManagerToken(
        matchedClient.client_key,
        matchedClient.folder_path,
        matchedClient.token_version,
      );
      await withTransaction(pool, (client) => recordAudit(client, {
        actorType: "tenant_manager",
        actorClientKey: matchedClient.client_key,
        action: "manager_signed_in",
        subjectClientKey: matchedClient.client_key,
      }));
      response.json({
        clientKey: matchedClient.client_key,
        folderPath: matchedClient.folder_path,
        token,
      });
    } catch (error) {
      console.error("Tenant-manager authentication failed.", error);
      response.status(500).json({ error: "Authentication is temporarily unavailable." });
    }
  });

  router.post("/admin/auth-code", loginLimiter, async (request, response) => {
    try {
      const code = typeof request.body?.code === "string" ? request.body.code.trim() : "";
      if (!code || code.length > 128) {
        response.status(401).json({ error: "Invalid owner access code." });
        return;
      }

      const { rows } = await pool.query(
        `SELECT access_code_hash, token_version
         FROM infositemrsm_owner_credentials
         WHERE singleton = TRUE`,
      );
      const ownerCredentials = rows[0];
      if (!ownerCredentials) {
        response.status(503).json({ error: "Owner access has not been initialized." });
        return;
      }
      if (!(await bcrypt.compare(code, ownerCredentials.access_code_hash))) {
        response.status(401).json({ error: "Invalid owner access code." });
        return;
      }

      const token = await auth.createOwnerToken(ownerCredentials.token_version);
      await withTransaction(pool, (client) => recordAudit(client, {
        actorType: "owner",
        action: "owner_signed_in",
      }));
      response.json({ token });
    } catch (error) {
      console.error("Owner authentication failed.", error);
      response.status(500).json({ error: "Authentication is temporarily unavailable." });
    }
  });

  router.get("/session", async (request, response) => {
    const tenant = await loadTenant(request, response, pool, ["display", "manager"], auth);
    if (tenant) {
      response.json({
        clientKey: tenant.clientKey,
        folderPath: tenant.folderPath,
        role: tenant.role,
      });
    }
  });

  router.all("/data", async (request, response) => {
    if (!["GET", "PUT", "POST"].includes(request.method)) {
      response.setHeader("Allow", "GET, PUT, POST");
      response.status(405).json({ error: "Method not allowed." });
      return;
    }

    const allowedRoles = request.method === "GET" ? ["display", "manager"] : ["manager"];
    const tenant = await loadTenant(request, response, pool, allowedRoles, auth);
    if (!tenant) return;

    if (request.method === "GET") {
      try {
        const { rows } = await pool.query(
          "SELECT payload FROM client_content WHERE client_key = $1",
          [tenant.clientKey],
        );
        response.json(rows[0]?.payload || defaultFeed);
      } catch (error) {
        console.error("Tenant feed request failed.", error);
        response.status(500).json({ error: "Feed storage is temporarily unavailable." });
      }
      return;
    }

    const payload = request.body;
    if (!validateFeed(payload)) {
      response.status(400).json({ error: "Invalid feed." });
      return;
    }

    try {
      await withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO client_content (client_key, payload, updated_at)
           VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT (client_key)
           DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
           WHERE client_content.client_key = $1`,
          [tenant.clientKey, JSON.stringify(payload)],
        );
        await recordAudit(client, {
          actorType: "tenant_manager",
          actorClientKey: tenant.clientKey,
          action: "feed_updated",
          subjectClientKey: tenant.clientKey,
        });
      });
      response.json({ ok: true });
    } catch (error) {
      console.error("Tenant feed update failed.", error);
      response.status(500).json({ error: "Feed storage is temporarily unavailable." });
    }
  });

  router.post("/heartbeat", async (request, response) => {
    const tenant = await loadTenant(request, response, pool, ["display"], auth);
    if (!tenant) return;

    const deviceId = typeof request.body?.deviceId === "string"
      ? request.body.deviceId.trim()
      : null;
    if (!deviceId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deviceId)) {
      response.status(400).json({ error: "A valid anonymous device ID is required." });
      return;
    }

    try {
      await pool.query(
        `DELETE FROM client_devices
         WHERE last_seen_at < NOW() - INTERVAL '5 minutes'`,
      );
      await pool.query(
        `INSERT INTO client_devices (client_key, device_id, last_seen_at)
         VALUES ($1, $2::uuid, NOW())
         ON CONFLICT (client_key, device_id)
         DO UPDATE SET last_seen_at = NOW()`,
        [tenant.clientKey, deviceId],
      );
      response.json({ ok: true });
    } catch (error) {
      console.error("Device heartbeat failed.", error);
      response.status(500).json({ error: "Device status is temporarily unavailable." });
    }
  });

  router.get("/admin/clients", async (request, response) => {
    if (!(await loadOwner(request, response, pool, auth))) return;
    try {
      const { rows } = await pool.query(
        `SELECT client_apps.client_key, client_apps.folder_path, client_apps.status,
                client_apps.created_at,
                COUNT(client_devices.device_id)
                  FILTER (WHERE client_devices.last_seen_at >= NOW() - INTERVAL '5 minutes')
                  AS live_devices
         FROM client_apps
         LEFT JOIN client_devices ON client_devices.client_key = client_apps.client_key
         GROUP BY client_apps.client_key
         ORDER BY client_apps.client_key`,
      );
      response.json({ clients: rows });
    } catch (error) {
      console.error("Client registry request failed.", error);
      response.status(500).json({ error: "Client registry is temporarily unavailable." });
    }
  });

  router.post("/admin/clients", async (request, response) => {
    if (!(await loadOwner(request, response, pool, auth))) return;
    const clientKey = typeof request.body?.clientKey === "string"
      ? request.body.clientKey.trim().toLowerCase()
      : "";
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(clientKey)) {
      response.status(400).json({ error: "Client key must use lowercase letters, numbers, and hyphens." });
      return;
    }

    const accessCode = createAccessCode();
    try {
      const accessHash = await bcrypt.hash(accessCode, codeCost);
      await withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO client_apps
             (client_key, folder_path, access_code, status, token_version)
           VALUES ($1, $2, $3, 'active', 1)`,
          [clientKey, `/clients/${clientKey}/`, accessHash],
        );
        await client.query(
          "INSERT INTO client_content (client_key, payload) VALUES ($1, $2::jsonb)",
          [clientKey, JSON.stringify(defaultFeed)],
        );
        await recordAudit(client, {
          actorType: "owner",
          action: "client_registered",
          subjectClientKey: clientKey,
        });
      });
      response.status(201).json({
        clientKey,
        folderPath: `/clients/${clientKey}/`,
        accessCode,
      });
    } catch (error) {
      if (error.code === "23505") {
        response.status(409).json({ error: "That client key is already registered." });
        return;
      }
      console.error("Client registration failed.", error);
      response.status(500).json({ error: "Client registration is temporarily unavailable." });
    }
  });

  router.put("/admin/clients/:clientKey/access-code", async (request, response) => {
    if (!(await loadOwner(request, response, pool, auth))) return;
    const clientKey = request.params.clientKey;
    const accessCode = createAccessCode();
    try {
      const accessHash = await bcrypt.hash(accessCode, codeCost);
      const result = await withTransaction(pool, async (client) => {
        const { rowCount } = await client.query(
          `UPDATE client_apps
           SET access_code = $2, token_version = token_version + 1
           WHERE client_key = $1`,
          [clientKey, accessHash],
        );
        if (!rowCount) return false;
        await recordAudit(client, {
          actorType: "owner",
          action: "client_code_rotated",
          subjectClientKey: clientKey,
        });
        return true;
      });
      if (!result) {
        response.status(404).json({ error: "Client was not found." });
        return;
      }
      response.json({ clientKey, accessCode });
    } catch (error) {
      console.error("Client access-code rotation failed.", error);
      response.status(500).json({ error: "Client access-code rotation is temporarily unavailable." });
    }
  });

  router.put("/admin/clients/:clientKey/status", async (request, response) => {
    if (!(await loadOwner(request, response, pool, auth))) return;
    const clientKey = request.params.clientKey;
    const status = request.body?.status;
    if (!["active", "suspended", "terminated"].includes(status)) {
      response.status(400).json({ error: "Status must be active, suspended, or terminated." });
      return;
    }

    try {
      const result = await withTransaction(pool, async (client) => {
        const { rowCount } = await client.query(
          `UPDATE client_apps
           SET status = $2, token_version = token_version + 1
           WHERE client_key = $1`,
          [clientKey, status],
        );
        if (!rowCount) return false;
        await recordAudit(client, {
          actorType: "owner",
          action: "client_status_changed",
          subjectClientKey: clientKey,
          details: { status },
        });
        return true;
      });
      if (!result) {
        response.status(404).json({ error: "Client was not found." });
        return;
      }
      response.json({ clientKey, status });
    } catch (error) {
      console.error("Client status update failed.", error);
      response.status(500).json({ error: "Client status is temporarily unavailable." });
    }
  });

  router.delete("/admin/clients/:clientKey", async (request, response) => {
    if (!(await loadOwner(request, response, pool, auth))) return;
    const clientKey = request.params.clientKey;
    if (request.body?.confirmClientKey !== clientKey) {
      response.status(400).json({ error: "Confirm permanent deletion by entering the exact client key." });
      return;
    }

    try {
      const result = await withTransaction(pool, async (client) => {
        const { rowCount } = await client.query(
          "SELECT client_key FROM client_apps WHERE client_key = $1 FOR UPDATE",
          [clientKey],
        );
        if (!rowCount) return false;
        await recordAudit(client, {
          actorType: "owner",
          action: "client_permanently_deleted",
          subjectClientKey: clientKey,
        });
        await client.query("DELETE FROM client_apps WHERE client_key = $1", [clientKey]);
        return true;
      });
      if (!result) {
        response.status(404).json({ error: "Client was not found." });
        return;
      }
      response.json({ ok: true, clientKey });
    } catch (error) {
      console.error("Permanent client deletion failed.", error);
      response.status(500).json({ error: "Client deletion is temporarily unavailable." });
    }
  });

  router.put("/admin/master-code", async (request, response) => {
    const owner = await loadOwner(request, response, pool, auth);
    if (!owner) return;
    const accessCode = createAccessCode();
    try {
      const accessHash = await bcrypt.hash(accessCode, codeCost);
      await withTransaction(pool, async (client) => {
        await client.query(
          `UPDATE infositemrsm_owner_credentials
           SET access_code_hash = $1, token_version = token_version + 1, updated_at = NOW()
           WHERE singleton = TRUE`,
          [accessHash],
        );
        await recordAudit(client, {
          actorType: "owner",
          action: "owner_code_rotated",
        });
      });
      response.json({ accessCode });
    } catch (error) {
      console.error("Owner access-code rotation failed.", error);
      response.status(500).json({ error: "Owner access-code rotation is temporarily unavailable." });
    }
  });

  router.get("/admin/audit", async (request, response) => {
    if (!(await loadOwner(request, response, pool, auth))) return;
    const rawLimit = request.query.limit;
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    const rawBefore = request.query.before;
    const before = rawBefore === undefined ? null : String(rawBefore);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      response.status(400).json({ error: "Audit limit must be a number from 1 to 100." });
      return;
    }
    if (before !== null && !/^[1-9]\d*$/.test(before)) {
      response.status(400).json({ error: "Audit cursor must be a positive record ID." });
      return;
    }

    try {
      const { rows: fetchedRows } = before === null
        ? await pool.query(
          `SELECT id, actor_type, actor_client_key, action, subject_client_key, details, created_at
           FROM infositemrsm_control_audit
           ORDER BY id DESC
           LIMIT $1`,
          [limit + 1],
        )
        : await pool.query(
          `SELECT id, actor_type, actor_client_key, action, subject_client_key, details, created_at
           FROM infositemrsm_control_audit
           WHERE id < $1
           ORDER BY id DESC
           LIMIT $2`,
          [before, limit + 1],
        );
      const hasMore = fetchedRows.length > limit;
      const rows = fetchedRows.slice(0, limit);
      response.json({
        entries: rows,
        nextBefore: hasMore ? String(rows[rows.length - 1].id) : null,
      });
    } catch (error) {
      console.error("Control audit request failed.", error);
      response.status(500).json({ error: "Audit history is temporarily unavailable." });
    }
  });

  router.all("/auth-code", methodNotAllowed(["POST"]));
  router.all("/manager/auth-code", methodNotAllowed(["POST"]));
  router.all("/admin/auth-code", methodNotAllowed(["POST"]));
  router.all("/session", methodNotAllowed(["GET"]));
  router.all("/heartbeat", methodNotAllowed(["POST"]));
  router.all("/admin/clients", methodNotAllowed(["GET", "POST"]));
  router.all("/admin/clients/:clientKey/access-code", methodNotAllowed(["PUT"]));
  router.all("/admin/clients/:clientKey/status", methodNotAllowed(["PUT"]));
  router.all("/admin/clients/:clientKey", methodNotAllowed(["DELETE"]));
  router.all("/admin/master-code", methodNotAllowed(["PUT"]));
  router.all("/admin/audit", methodNotAllowed(["GET"]));

  return router;
}
