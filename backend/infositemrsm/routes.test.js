import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import express from "express";
import cors from "cors";
import { createCorsOptions } from "../cors.js";
import test from "node:test";
import { createInfositemrsmRouter } from "./routes.js";

class MemoryPool {
  constructor(clients = [], ownerCodeHash = null) {
    this.clients = clients;
    this.ownerCredentials = ownerCodeHash
      ? { access_code_hash: ownerCodeHash, token_version: 1 }
      : null;
    this.feeds = new Map();
    this.devices = new Map();
    this.audit = [];
  }

  connect() {
    return this;
  }

  release() {}

  async query(sql, values = []) {
    const statement = sql.replace(/\s+/g, " ").trim();
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(statement)) {
      return { rows: [], rowCount: 0 };
    }

    if (statement.includes("SELECT client_key, folder_path, access_code, token_version FROM client_apps")) {
      return { rows: this.clients.filter((client) => client.status === "active") };
    }
    if (statement.startsWith("SELECT status, token_version FROM client_apps")) {
      const client = this.clients.find(
        (item) => item.client_key === values[0] && item.folder_path === values[1],
      );
      return { rows: client ? [{ status: client.status, token_version: client.token_version }] : [] };
    }
    if (statement.startsWith("SELECT access_code_hash, token_version FROM infositemrsm_owner_credentials")) {
      return { rows: this.ownerCredentials ? [this.ownerCredentials] : [] };
    }
    if (statement.startsWith("SELECT token_version FROM infositemrsm_owner_credentials")) {
      return { rows: this.ownerCredentials ? [{ token_version: this.ownerCredentials.token_version }] : [] };
    }
    if (statement.startsWith("SELECT payload FROM client_content")) {
      const payload = this.feeds.get(values[0]);
      return { rows: payload === undefined ? [] : [{ payload }] };
    }
    if (statement.startsWith("INSERT INTO client_content")) {
      this.feeds.set(values[0], JSON.parse(values[1]));
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("INSERT INTO infositemrsm_control_audit")) {
      this.audit.push({
        id: this.audit.length + 1,
        actor_type: values[0],
        actor_client_key: values[1],
        action: values[2],
        subject_client_key: values[3],
        details: JSON.parse(values[4]),
        created_at: new Date().toISOString(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("INSERT INTO client_apps")) {
      const [clientKey, folderPath, accessCode] = values;
      if (this.clients.some((client) => client.client_key === clientKey)) {
        const error = new Error("duplicate client key");
        error.code = "23505";
        throw error;
      }
      this.clients.push({
        client_key: clientKey,
        folder_path: folderPath,
        access_code: accessCode,
        status: "active",
        token_version: 1,
        created_at: new Date().toISOString(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("UPDATE client_apps SET access_code")) {
      const client = this.clients.find((item) => item.client_key === values[0]);
      if (!client) return { rows: [], rowCount: 0 };
      client.access_code = values[1];
      client.token_version += 1;
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("UPDATE client_apps SET status")) {
      const client = this.clients.find((item) => item.client_key === values[0]);
      if (!client) return { rows: [], rowCount: 0 };
      client.status = values[1];
      client.token_version += 1;
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("SELECT client_key FROM client_apps WHERE client_key = $1 FOR UPDATE")) {
      const client = this.clients.find((item) => item.client_key === values[0]);
      return { rows: client ? [{ client_key: client.client_key }] : [], rowCount: client ? 1 : 0 };
    }
    if (statement.startsWith("DELETE FROM client_apps")) {
      const index = this.clients.findIndex((item) => item.client_key === values[0]);
      if (index === -1) return { rows: [], rowCount: 0 };
      this.clients.splice(index, 1);
      this.feeds.delete(values[0]);
      for (const key of this.devices.keys()) {
        if (key.startsWith(`${values[0]}:`)) this.devices.delete(key);
      }
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("INSERT INTO infositemrsm_owner_credentials")) {
      this.ownerCredentials = { access_code_hash: values[0], token_version: 1 };
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("UPDATE infositemrsm_owner_credentials")) {
      if (!this.ownerCredentials) return { rows: [], rowCount: 0 };
      this.ownerCredentials.access_code_hash = values[0];
      this.ownerCredentials.token_version += 1;
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("DELETE FROM client_devices")) {
      const cutoff = Date.now() - 5 * 60 * 1000;
      for (const [key, seenAt] of this.devices.entries()) {
        if (seenAt < cutoff) this.devices.delete(key);
      }
      return { rows: [], rowCount: 0 };
    }
    if (statement.startsWith("INSERT INTO client_devices")) {
      this.devices.set(`${values[0]}:${values[1]}`, Date.now());
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("SELECT client_apps.client_key")) {
      const rows = this.clients.map((client) => ({
        client_key: client.client_key,
        folder_path: client.folder_path,
        status: client.status,
        created_at: client.created_at,
        live_devices: [...this.devices.keys()].filter((key) => key.startsWith(`${client.client_key}:`)).length,
      }));
      return { rows, rowCount: rows.length };
    }
    if (statement.startsWith("SELECT id, actor_type, actor_client_key, action")) {
      if (statement.includes("WHERE id < $1")) {
        const rows = this.audit
          .filter((entry) => entry.id < Number(values[0]))
          .sort((left, right) => right.id - left.id)
          .slice(0, values[1]);
        return { rows, rowCount: rows.length };
      }
      return {
        rows: this.audit.slice(-values[0]).reverse(),
        rowCount: Math.min(this.audit.length, values[0]),
      };
    }

    throw new Error(`Unexpected SQL in test: ${statement}`);
  }
}

async function startTestServer(pool) {
  const app = express();
  app.use(cors(createCorsOptions("https://infositemrsm.vercel.app")));
  app.use(express.json());
  app.use("/infositemrsm/api", createInfositemrsmRouter({ pool }));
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

function endpoint(server, path) {
  return `${server.baseUrl}/infositemrsm/api/${path}`;
}

async function signIn(server, path, code) {
  return fetch(endpoint(server, path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
}

test("display and manager tokens have separate feed permissions and anonymous heartbeats", async (t) => {
  process.env.JWT_SECRET = "test-secret-with-at-least-thirty-two-characters";
  process.env.FRONTEND_ORIGINS = "https://infositemrsm.vercel.app/";
  const pool = new MemoryPool([{
    client_key: "lgk",
    folder_path: "/clients/lgk/",
    access_code: await bcrypt.hash("valid-code", 4),
    status: "active",
    token_version: 1,
  }, {
    client_key: "other",
    folder_path: "/clients/other/",
    access_code: await bcrypt.hash("other-code", 4),
    status: "active",
    token_version: 1,
  }], await bcrypt.hash("owner-dashboard-code", 4));
  const server = await startTestServer(pool);
  t.after(server.close);

  const displayResponse = await signIn(server, "auth-code", "valid-code");
  assert.equal(displayResponse.status, 200);
  const displaySession = await displayResponse.json();
  const displayHeaders = { Authorization: `Bearer ${displaySession.token}` };

  const sessionResponse = await fetch(endpoint(server, "session"), { headers: displayHeaders });
  assert.deepEqual(await sessionResponse.json(), {
    clientKey: "lgk",
    folderPath: "/clients/lgk/",
    role: "display",
  });
  const deniedWrite = await fetch(endpoint(server, "data"), {
    method: "PUT",
    headers: { ...displayHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ slides: [{ title: "not permitted" }] }),
  });
  assert.equal(deniedWrite.status, 403);

  const managerResponse = await signIn(server, "manager/auth-code", "valid-code");
  assert.equal(managerResponse.status, 200);
  const managerSession = await managerResponse.json();
  const managerHeaders = { Authorization: `Bearer ${managerSession.token}` };
  const ownerRouteDenied = await fetch(endpoint(server, "admin/clients"), {
    headers: managerHeaders,
  });
  assert.equal(ownerRouteDenied.status, 401);
  const feed = { slides: [{ title: "Welcome" }], events: [], settings: {} };
  const writeResponse = await fetch(endpoint(server, "data"), {
    method: "POST",
    headers: { ...managerHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(feed),
  });
  assert.deepEqual(await writeResponse.json(), { ok: true });

  const savedFeed = await fetch(endpoint(server, "data"), { headers: displayHeaders });
  assert.deepEqual(await savedFeed.json(), feed);

  const otherDisplay = await signIn(server, "auth-code", "other-code");
  const otherToken = (await otherDisplay.json()).token;
  const otherFeed = await fetch(endpoint(server, "data"), {
    headers: { Authorization: `Bearer ${otherToken}` },
  });
  assert.deepEqual(await otherFeed.json(), {
    slides: [],
    events: [],
    settings: {},
  });
  const otherManagerLogin = await signIn(server, "manager/auth-code", "other-code");
  const otherManagerToken = (await otherManagerLogin.json()).token;
  const otherFeedUpdate = await fetch(endpoint(server, "data"), {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${otherManagerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ slides: [{ title: "Other tenant" }] }),
  });
  assert.equal(otherFeedUpdate.status, 200);
  const firstTenantFeed = await fetch(endpoint(server, "data"), { headers: displayHeaders });
  assert.deepEqual(await firstTenantFeed.json(), feed);

  const deviceId = "123e4567-e89b-42d3-a456-426614174000";
  pool.devices.set("lgk:stale-device", Date.now() - 6 * 60 * 1000);
  const heartbeat = await fetch(endpoint(server, "heartbeat"), {
    method: "POST",
    headers: { ...displayHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId }),
  });
  assert.equal(heartbeat.status, 200);
  assert.equal(pool.devices.size, 1);
  assert.equal(pool.devices.has("lgk:stale-device"), false);
  assert.equal(JSON.stringify(pool.audit).includes("Welcome"), false);
  assert.equal(JSON.stringify(pool.audit).includes(deviceId), false);
  const managerHeartbeat = await fetch(endpoint(server, "heartbeat"), {
    method: "POST",
    headers: { ...managerHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId }),
  });
  assert.equal(managerHeartbeat.status, 403);

  const ownerLogin = await signIn(server, "admin/auth-code", "owner-dashboard-code");
  const ownerToken = (await ownerLogin.json()).token;
  const registry = await fetch(endpoint(server, "admin/clients"), {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  const clients = (await registry.json()).clients;
  assert.equal(clients.find((client) => client.client_key === "lgk").live_devices, 1);
  assert.equal(clients.find((client) => client.client_key === "other").live_devices, 0);
});

test("tenant API rejects invalid codes, unauthenticated access, and unsupported methods", async (t) => {
  process.env.JWT_SECRET = "test-secret-with-at-least-thirty-two-characters";
  process.env.FRONTEND_ORIGINS = "https://infositemrsm.vercel.app/";
  const pool = new MemoryPool([{
    client_key: "lgk",
    folder_path: "/clients/lgk/",
    access_code: await bcrypt.hash("valid-code", 4),
    status: "active",
    token_version: 1,
  }]);
  const server = await startTestServer(pool);
  t.after(server.close);

  const invalidCodeResponse = await signIn(server, "auth-code", "wrong-code");
  assert.equal(invalidCodeResponse.status, 401);

  const unauthenticatedResponse = await fetch(endpoint(server, "data"));
  assert.equal(unauthenticatedResponse.status, 401);

  const unsupportedAuthMethod = await fetch(endpoint(server, "auth-code"), { method: "GET" });
  assert.equal(unsupportedAuthMethod.status, 405);

  const blockedOriginResponse = await fetch(endpoint(server, "data"), {
    headers: { Origin: "https://untrusted.example" },
  });
  assert.equal(blockedOriginResponse.status, 401);
  assert.equal(blockedOriginResponse.headers.get("access-control-allow-origin"), null);

  const optionsResponse = await fetch(endpoint(server, "admin/clients"), {
    method: "OPTIONS",
    headers: { Origin: "https://infositemrsm.vercel.app" },
  });
  assert.equal(optionsResponse.status, 204);
  assert.equal(
    optionsResponse.headers.get("access-control-allow-origin"),
    "https://infositemrsm.vercel.app",
  );
  assert.match(optionsResponse.headers.get("access-control-allow-methods"), /DELETE/);

  const unsupportedMethodResponse = await fetch(endpoint(server, "data"), { method: "DELETE" });
  assert.equal(unsupportedMethodResponse.status, 405);
});

test("owner lifecycle operations rotate credentials and revoke stale sessions", async (t) => {
  process.env.JWT_SECRET = "test-secret-with-at-least-thirty-two-characters";
  process.env.FRONTEND_ORIGINS = "";
  const initialOwnerCode = "owner-master-code-123456";
  const pool = new MemoryPool([], await bcrypt.hash(initialOwnerCode, 4));
  const server = await startTestServer(pool);
  t.after(server.close);

  const ownerLogin = await signIn(server, "admin/auth-code", initialOwnerCode);
  assert.equal(ownerLogin.status, 200);
  const ownerToken = (await ownerLogin.json()).token;
  const ownerHeaders = { Authorization: `Bearer ${ownerToken}` };

  const registration = await fetch(endpoint(server, "admin/clients"), {
    method: "POST",
    headers: { ...ownerHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ clientKey: "new-site" }),
  });
  assert.equal(registration.status, 201);
  const registeredClient = await registration.json();
  assert.equal(registeredClient.folderPath, "/clients/new-site/");
  assert.equal(typeof registeredClient.accessCode, "string");
  assert.equal(
    await bcrypt.compare(registeredClient.accessCode, pool.clients[0].access_code),
    true,
  );

  const managerLogin = await signIn(server, "manager/auth-code", registeredClient.accessCode);
  assert.equal(managerLogin.status, 200);
  const managerToken = (await managerLogin.json()).token;
  const rotatedCodeResponse = await fetch(endpoint(server, "admin/clients/new-site/access-code"), {
    method: "PUT",
    headers: ownerHeaders,
  });
  assert.equal(rotatedCodeResponse.status, 200);
  const rotatedCode = (await rotatedCodeResponse.json()).accessCode;

  const revokedManagerSession = await fetch(endpoint(server, "session"), {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(revokedManagerSession.status, 401);
  assert.equal((await signIn(server, "manager/auth-code", registeredClient.accessCode)).status, 401);
  assert.equal((await signIn(server, "manager/auth-code", rotatedCode)).status, 200);

  const suspension = await fetch(endpoint(server, "admin/clients/new-site/status"), {
    method: "PUT",
    headers: { ...ownerHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "suspended" }),
  });
  assert.equal(suspension.status, 200);
  assert.equal((await signIn(server, "manager/auth-code", rotatedCode)).status, 401);

  const restore = await fetch(endpoint(server, "admin/clients/new-site/status"), {
    method: "PUT",
    headers: { ...ownerHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "active" }),
  });
  assert.equal(restore.status, 200);
  const termination = await fetch(endpoint(server, "admin/clients/new-site/status"), {
    method: "PUT",
    headers: { ...ownerHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "terminated" }),
  });
  assert.equal(termination.status, 200);
  assert.equal((await signIn(server, "manager/auth-code", rotatedCode)).status, 401);
  const restoreTerminated = await fetch(endpoint(server, "admin/clients/new-site/status"), {
    method: "PUT",
    headers: { ...ownerHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "active" }),
  });
  assert.equal(restoreTerminated.status, 200);

  const refusedDelete = await fetch(endpoint(server, "admin/clients/new-site"), {
    method: "DELETE",
    headers: { ...ownerHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ confirmClientKey: "wrong" }),
  });
  assert.equal(refusedDelete.status, 400);
  const deleteResponse = await fetch(endpoint(server, "admin/clients/new-site"), {
    method: "DELETE",
    headers: { ...ownerHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ confirmClientKey: "new-site" }),
  });
  assert.equal(deleteResponse.status, 200);
  assert.equal(pool.clients.length, 0);

  const rotateOwnerCode = await fetch(endpoint(server, "admin/master-code"), {
    method: "PUT",
    headers: ownerHeaders,
  });
  assert.equal(rotateOwnerCode.status, 200);
  const newOwnerCode = (await rotateOwnerCode.json()).accessCode;
  const revokedOwnerSession = await fetch(endpoint(server, "admin/clients"), {
    headers: ownerHeaders,
  });
  assert.equal(revokedOwnerSession.status, 401);
  assert.equal((await signIn(server, "admin/auth-code", initialOwnerCode)).status, 401);
  const newOwnerLogin = await signIn(server, "admin/auth-code", newOwnerCode);
  assert.equal(newOwnerLogin.status, 200);
  const newOwnerToken = (await newOwnerLogin.json()).token;

  const audit = await fetch(endpoint(server, "admin/audit?limit=2"), {
    headers: { Authorization: `Bearer ${newOwnerToken}` },
  });
  const firstAuditPage = await audit.json();
  assert.equal(audit.status, 200);
  assert.equal(firstAuditPage.entries.length, 2);
  assert.ok(firstAuditPage.nextBefore);
  const olderAudit = await fetch(endpoint(server, `admin/audit?limit=2&before=${firstAuditPage.nextBefore}`), {
    headers: { Authorization: `Bearer ${newOwnerToken}` },
  });
  const olderAuditPage = await olderAudit.json();
  assert.equal(olderAudit.status, 200);
  assert.ok(olderAuditPage.entries.every((entry) => entry.id < firstAuditPage.entries.at(-1).id));

  const allAudit = await fetch(endpoint(server, "admin/audit?limit=100"), {
    headers: { Authorization: `Bearer ${newOwnerToken}` },
  });
  const auditEvents = await allAudit.json();
  assert.equal(allAudit.status, 200);
  assert.ok(auditEvents.entries.some((entry) => entry.action === "client_permanently_deleted"));
  assert.equal(JSON.stringify(auditEvents).includes(registeredClient.accessCode), false);
  assert.equal(JSON.stringify(auditEvents).includes(rotatedCode), false);
});

test("sign-in endpoints rate-limit repeated code attempts", async (t) => {
  process.env.JWT_SECRET = "test-secret-with-at-least-thirty-two-characters";
  const pool = new MemoryPool([], await bcrypt.hash("owner-code-for-rate-limit-test", 4));
  const server = await startTestServer(pool);
  t.after(server.close);

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await signIn(server, "admin/auth-code", "wrong-code");
    assert.equal(response.status, 401);
  }
  const limitedResponse = await signIn(server, "admin/auth-code", "wrong-code");
  assert.equal(limitedResponse.status, 429);
});
