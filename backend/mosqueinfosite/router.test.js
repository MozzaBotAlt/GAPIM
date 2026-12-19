import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { test } from "node:test";
import siteConfig from "./site-config.json" with { type: "json" };
import { createMosqueSiteConfigRouter } from "./router.js";

test("mosque settings use PostgreSQL-backed documents and require authorization", async (t) => {
  let document = null;
  const app = express();
  app.use(express.json());
  app.use("/api/site-config", createMosqueSiteConfigRouter({
    token: "mosque-test-token",
    readDocument: async () => document,
    saveDocument: async (key, data) => { document = { key, data }; },
  }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/site-config`;
  assert.equal((await fetch(url)).status, 401);
  const headers = { Authorization: "Bearer mosque-test-token", "Content-Type": "application/json" };
  assert.deepEqual(await (await fetch(url, { headers })).json(), siteConfig);
  const invalid = await fetch(url, { method: "PUT", headers, body: JSON.stringify({ ...siteConfig, prayers: "invalid" }) });
  assert.equal(invalid.status, 400);
  const updated = { ...siteConfig, mosqueName: "Updated Mosque" };
  const saved = await fetch(url, { method: "PUT", headers, body: JSON.stringify(updated) });
  assert.equal(saved.status, 200);
  assert.equal(document.key, "mosque_site_config");
  assert.deepEqual(await (await fetch(url, { headers })).json(), updated);
});
