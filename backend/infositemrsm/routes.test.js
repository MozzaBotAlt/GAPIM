import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import express from "express";
import test from "node:test";
import { createInfositemrsmRouter } from "./routes.js";

class MemoryPool {
  constructor(accessCodeHash, legacyFeed = null) {
    this.clients = [{
      client_key: "mrsm",
      folder_path: "/clients/mrsm/",
      access_code: accessCodeHash,
    }];
    this.feeds = new Map();
    this.legacyFeed = legacyFeed;
  }

  async query(sql, values = []) {
    if (sql.includes("SELECT client_key, folder_path, access_code FROM client_apps")) {
      return { rows: this.clients };
    }

    if (sql.includes("SELECT 1 FROM client_apps")) {
      const active = this.clients.some(
        (client) => client.client_key === values[0] && client.folder_path === values[1],
      );
      return { rowCount: active ? 1 : 0 };
    }

    if (sql.includes("SELECT payload FROM client_content")) {
      const payload = this.feeds.get(values[0]);
      return { rows: payload === undefined ? [] : [{ payload }] };
    }

    if (sql.includes("SELECT $1, data FROM json_documents")) {
      if (this.legacyFeed && !this.feeds.has(values[0])) {
        this.feeds.set(values[0], this.legacyFeed);
      }
      return { rows: [] };
    }

    if (sql.includes("INSERT INTO client_content")) {
      this.feeds.set(values[0], JSON.parse(values[1]));
      return { rows: [] };
    }

    throw new Error(`Unexpected SQL in test: ${sql}`);
  }
}

async function startTestServer(pool) {
  const app = express();
  app.use(express.json());
  app.use("/api", createInfositemrsmRouter({ pool }));
  app.use((_request, response) => response.status(404).json({ error: "not_found" }));

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}

test("tenant API authenticates a client and reads and updates its feed", async (t) => {
  process.env.JWT_SECRET = "test-secret-with-at-least-thirty-two-characters";
  process.env.FRONTEND_ORIGINS = "https://infositemrsm.vercel.app";
  const legacyFeed = { slides: [{ title: "Existing slide" }], events: [], settings: {} };
  const pool = new MemoryPool(await bcrypt.hash("valid-code", 4), legacyFeed);
  const server = await startTestServer(pool);
  t.after(server.close);

  const authResponse = await fetch(`${server.baseUrl}/api/auth-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: "valid-code" }),
  });
  assert.equal(authResponse.status, 200);
  const session = await authResponse.json();
  assert.equal(session.clientKey, "mrsm");
  assert.equal(session.folderPath, "/clients/mrsm/");
  assert.equal(typeof session.token, "string");

  const headers = { Authorization: `Bearer ${session.token}` };
  const sessionResponse = await fetch(`${server.baseUrl}/api/session`, { headers });
  assert.deepEqual(await sessionResponse.json(), {
    clientKey: "mrsm",
    folderPath: "/clients/mrsm/",
  });

  const emptyFeedResponse = await fetch(`${server.baseUrl}/api/data`, { headers });
  assert.deepEqual(await emptyFeedResponse.json(), legacyFeed);

  const feed = { slides: [{ title: "Welcome" }], events: [], settings: { theme: "blue" } };
  const updateResponse = await fetch(`${server.baseUrl}/api/data`, {
    method: "PUT",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(feed),
  });
  assert.deepEqual(await updateResponse.json(), { ok: true });

  const savedFeedResponse = await fetch(`${server.baseUrl}/api/data`, { headers });
  assert.deepEqual(await savedFeedResponse.json(), feed);

  const legacyResponse = await fetch(`${server.baseUrl}/api/infositemrsm/lgk`);
  assert.equal(legacyResponse.status, 404);
  const oldLegacyResponse = await fetch(`${server.baseUrl}/infositemrsm/lgk`);
  assert.equal(oldLegacyResponse.status, 404);
});

test("tenant API rejects invalid access codes, unauthenticated feed access, and unsupported methods", async (t) => {
  process.env.JWT_SECRET = "test-secret-with-at-least-thirty-two-characters";
  process.env.FRONTEND_ORIGINS = "https://infositemrsm.vercel.app";
  const pool = new MemoryPool(await bcrypt.hash("valid-code", 4));
  const server = await startTestServer(pool);
  t.after(server.close);

  const invalidCodeResponse = await fetch(`${server.baseUrl}/api/auth-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: "wrong-code" }),
  });
  assert.equal(invalidCodeResponse.status, 401);

  const unauthenticatedResponse = await fetch(`${server.baseUrl}/api/data`);
  assert.equal(unauthenticatedResponse.status, 401);

  const blockedOriginResponse = await fetch(`${server.baseUrl}/api/data`, {
    headers: { Origin: "https://untrusted.example" },
  });
  assert.equal(blockedOriginResponse.status, 403);
  assert.equal(blockedOriginResponse.headers.get("access-control-allow-origin"), null);

  const optionsResponse = await fetch(`${server.baseUrl}/api/data`, {
    method: "OPTIONS",
    headers: { Origin: "https://signage.example" },
  });
  assert.equal(optionsResponse.status, 204);

  const unsupportedMethodResponse = await fetch(`${server.baseUrl}/api/data`, {
    method: "DELETE",
  });
  assert.equal(unsupportedMethodResponse.status, 405);
});
