import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import bcrypt from "bcryptjs";
import express from "express";
import test from "node:test";
import { createTokenService } from "../infositemrsm/backend/lib/tenant-auth.js";
import { configureSecurity, handleRequestError } from "../security.js";
import { createMosqueTenantRouter, createScopedPool, initializeMosqueTenants } from "./tenants.js";

class TestPool {
  constructor(clients = []) {
    this.clients = clients;
    this.feeds = new Map();
    this.statements = [];
  }

  async connect() {
    let scoped = false;
    return {
      release() {},
      query: async (sql, values = []) => {
        const query = sql.replace(/\s+/g, " ").trim();
        this.statements.push(query);
        if (query === "BEGIN") { scoped = false; return { rows: [] }; }
        if (query === "SET LOCAL search_path TO mosqueinfosite") { scoped = true; return { rows: [] }; }
        if (["COMMIT", "ROLLBACK"].includes(query) || query.startsWith("CREATE SCHEMA")) return { rows: [] };
        assert.ok(scoped, "tenant query must be scoped inside its transaction");
        if (query.startsWith("CREATE ") || query.startsWith("ALTER ")) return { rows: [] };
        if (query.startsWith("SELECT client_key, folder_path, access_code, token_version FROM client_apps")) {
          return { rows: this.clients.filter((item) => item.status === "active") };
        }
        if (query.startsWith("SELECT status, token_version FROM client_apps")) {
          return { rows: this.clients.filter((item) => item.client_key === values[0] && item.folder_path === values[1]) };
        }
        if (query.startsWith("SELECT payload FROM client_content")) {
          return { rows: this.feeds.has(values[0]) ? [{ payload: this.feeds.get(values[0]) }] : [] };
        }
        if (query.startsWith("INSERT INTO client_content")) {
          this.feeds.set(values[0], JSON.parse(values[1]));
          return { rows: [], rowCount: 1 };
        }
        if (query.startsWith("INSERT INTO infositemrsm_control_audit")) return { rows: [], rowCount: 1 };
        throw new Error(`Unexpected SQL: ${query}`);
      },
    };
  }
}

test("mosque schema migrations and queries use transaction-local isolation", async () => {
  const pool = new TestPool();
  await initializeMosqueTenants(pool);
  assert.ok(pool.statements.includes("CREATE SCHEMA IF NOT EXISTS mosqueinfosite"));
  const scoped = createScopedPool(pool);
  await assert.rejects(() => scoped.query("SELECT unknown"), /Unexpected SQL/);
  assert.equal(pool.statements.at(-1), "ROLLBACK");
});

test("mosque tenants isolate feeds, roles, product tokens, and revoked sessions", async (t) => {
  process.env.JWT_SECRET = "test-only-secret-with-at-least-thirty-two-characters";
  const hashA = await bcrypt.hash("code-a", 4);
  const hashB = await bcrypt.hash("code-b", 4);
  const pool = new TestPool([
    { client_key: "a", folder_path: "/clients/a/", access_code: hashA, status: "active", token_version: 1 },
    { client_key: "b", folder_path: "/clients/b/", access_code: hashB, status: "active", token_version: 1 },
  ]);
  const app = express();
  process.env.ALLOWED_ORIGINS = "https://mosque.example";
  configureSecurity(app);
  app.use("/mosqueinfosite/api", createMosqueTenantRouter({ pool }));
  app.use(handleRequestError);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/mosqueinfosite/api`;
  const preflight = await fetch(`${base}/manager/auth-code`, { method: "OPTIONS", headers: {
    Origin: "https://mosque.example", "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "authorization,content-type",
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://mosque.example");
  async function request(path, { method = "GET", token, body } = {}) {
    const response = await fetch(`${base}/${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  }
  const login = async (path, code) => (await request(path, { method: "POST", body: { code } })).body.token;
  const displayA = await login("auth-code", "code-a");
  const managerA = await login("manager/auth-code", "code-a");
  const displayB = await login("auth-code", "code-b");
  assert.ok(displayA && managerA && displayB);
  const config = JSON.parse(readFileSync(new URL("./site-config.json", import.meta.url), "utf8"));
  config.mosqueName = "Tenant A";
  config.announcements = ["x".repeat(30_000)];
  assert.equal((await request("data", { method: "PUT", token: displayA, body: config })).status, 403);
  assert.equal((await request("data", { method: "PUT", token: managerA, body: { ...config, timeZone: "invalid" } })).status, 400);
  assert.equal((await request("data", { method: "PUT", token: managerA, body: config })).status, 200);
  assert.equal((await request("data", { token: displayA })).body.mosqueName, "Tenant A");
  assert.notEqual((await request("data", { token: displayB })).body.mosqueName, "Tenant A");
  const foreign = await createTokenService("infositemrsm").createTenantToken("a", "/clients/a/", 1);
  assert.equal((await request("data", { token: foreign })).status, 401);
  pool.clients[0].token_version++;
  assert.equal((await request("data", { token: displayA })).status, 401);
});
