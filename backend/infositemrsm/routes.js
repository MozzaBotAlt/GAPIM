import bcrypt from "bcryptjs";
import express from "express";
import getPool from "../database.js";
import {
  createTenantToken,
  verifyTenantToken,
} from "./backend-template/lib/tenant-auth.js";

const emptyFeed = { slides: [], events: [], settings: {} };

function applyCors(request, response, next) {
  response.setHeader("Cache-Control", "no-store");
  const origin = request.get("origin");
  const allowedOrigins = (process.env.FRONTEND_ORIGINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  if (origin && !allowedOrigins.includes(origin)) {
    response.removeHeader("Access-Control-Allow-Origin");
    response.status(403).json({ error: "Origin is not allowed." });
    return false;
  }

  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept");
  response.setHeader("Access-Control-Max-Age", "600");

  if (request.method === "OPTIONS") {
    response.status(204).end();
    return;
  }
  next();
}

function allowMethods(request, response, methods) {
  response.setHeader("Allow", methods.join(", "));
  if (!methods.includes(request.method)) {
    response.status(405).json({ error: "Method not allowed." });
    return false;
  }
  return true;
}

function readBearerToken(request) {
  const match = /^Bearer ([^\s]+)$/i.exec(request.get("authorization") || "");
  return match ? match[1] : null;
}

export function createInfositemrsmRouter({ pool = getPool() } = {}) {
  const router = express.Router();
  router.use(applyCors);

  router.all("/auth-code", async (request, response) => {
    if (!allowMethods(request, response, ["POST"])) return;

    try {
      const code = typeof request.body?.code === "string" ? request.body.code.trim() : "";
      if (!code || code.length > 128) {
        response.status(401).json({ error: "Invalid access code." });
        return;
      }

      const { rows } = await pool.query(
        "SELECT client_key, folder_path, access_code FROM client_apps",
      );
      let matchedClient = null;
      for (const client of rows) {
        if (await bcrypt.compare(code, client.access_code)) {
          matchedClient = client;
        }
      }

      if (!matchedClient) {
        response.status(401).json({ error: "Invalid access code." });
        return;
      }

      if (matchedClient.client_key === "mrsm") {
        await pool.query(
          `INSERT INTO client_content (client_key, payload)
           SELECT $1, data FROM json_documents WHERE document_key = $2
           ON CONFLICT (client_key) DO NOTHING`,
          [matchedClient.client_key, "infositemrsm"],
        );
      }

      const token = await createTenantToken(
        matchedClient.client_key,
        matchedClient.folder_path,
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

  router.all("/session", async (request, response) => {
    if (!allowMethods(request, response, ["GET"])) return;

    let tenant;
    try {
      tenant = await verifyTenantToken(readBearerToken(request));
    } catch {
      response.status(401).json({ error: "Invalid or expired token." });
      return;
    }

    try {
      const { rowCount } = await pool.query(
        "SELECT 1 FROM client_apps WHERE client_key = $1 AND folder_path = $2",
        [tenant.clientKey, tenant.folderPath],
      );
      if (!rowCount) {
        response.status(401).json({ error: "Tenant is no longer active." });
        return;
      }
      response.json(tenant);
    } catch (error) {
      console.error("Session validation failed.", error);
      response.status(500).json({ error: "Session validation is temporarily unavailable." });
    }
  });

  router.all("/data", async (request, response) => {
    if (!allowMethods(request, response, ["GET", "PUT", "POST"])) return;

    let tenant;
    try {
      tenant = await verifyTenantToken(readBearerToken(request));
    } catch {
      response.status(401).json({ error: "Valid signage token required." });
      return;
    }

    try {
      if (request.method === "GET") {
        const { rows } = await pool.query(
          "SELECT payload FROM client_content WHERE client_key = $1",
          [tenant.clientKey],
        );
        response.json(rows[0]?.payload || emptyFeed);
        return;
      }

      const payload = request.body;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        response.status(400).json({ error: "Feed must be a JSON object." });
        return;
      }

      await pool.query(
        `INSERT INTO client_content (client_key, payload, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (client_key)
         DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
         WHERE client_content.client_key = $1`,
        [tenant.clientKey, JSON.stringify(payload)],
      );
      response.json({ ok: true });
    } catch (error) {
      console.error("Tenant feed request failed.", error);
      response.status(500).json({ error: "Feed storage is temporarily unavailable." });
    }
  });

  return router;
}
