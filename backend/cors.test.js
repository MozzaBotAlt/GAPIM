import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { configureSecurity, handleRequestError } from "./security.js";
import { createCorsOptions } from "./cors.js";

test("security allows only exact configured origins, including preflight and errors", async (t) => {
  process.env.ALLOWED_ORIGINS = "https://sa-mrsm.vercel.app";
  const app = express();
  configureSecurity(app);
  app.post("/api/test", (_req, res) => res.status(401).json({ error: "unauthorized" }));
  app.use(handleRequestError);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/test`;
  const preflight = await fetch(url, { method: "OPTIONS", headers: {
    Origin: "https://sa-mrsm.vercel.app",
    "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "authorization,content-type,idempotency-key",
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://sa-mrsm.vercel.app");
  assert.match(preflight.headers.get("access-control-allow-headers"), /idempotency-key/i);
  const allowed = await fetch(url, { method: "POST", headers: { Origin: "https://sa-mrsm.vercel.app" } });
  assert.equal(allowed.status, 401);
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://sa-mrsm.vercel.app");
  const denied = await fetch(url, { method: "POST", headers: { Origin: "https://other.example" } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  const noOrigin = await fetch(url, { method: "POST" });
  assert.equal(noOrigin.status, 401);
  const oversized = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: "x".repeat(21_000) }) });
  assert.equal(oversized.status, 413);
  const invalid = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
  assert.equal(invalid.status, 400);
});

test("origin configuration fails closed for empty and invalid entries", () => {
  assert.deepEqual(createCorsOptions("").origin, []);
  assert.throws(() => createCorsOptions("*"));
  assert.throws(() => createCorsOptions("https://example.com/path"));
});

test("auth throttling keys clients by the last forwarded address", async (t) => {
  const app = express();
  configureSecurity(app);
  app.post("/mosqueinfosite/api/auth-code", (_req, res) => res.sendStatus(401));
  app.post("/mosqueinfosite/api/data", (_req, res) => res.sendStatus(200));
  app.use(handleRequestError);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/mosqueinfosite/api`;
  for (let i = 0; i < 10; i += 1) {
    const response = await fetch(`${base}/auth-code`, { method: "POST", headers: { "X-Forwarded-For": "203.0.113.10" } });
    assert.equal(response.status, 401);
  }
  assert.equal((await fetch(`${base}/auth-code`, { method: "POST", headers: { "X-Forwarded-For": "192.0.2.1, 203.0.113.10" } })).status, 429);
  assert.equal((await fetch(`${base}/auth-code`, { method: "POST", headers: { "X-Forwarded-For": "203.0.113.11" } })).status, 401);
  const largeFeed = JSON.stringify({ value: "x".repeat(30_000) });
  assert.equal((await fetch(`${base}/data`, { method: "POST", headers: { "Content-Type": "application/json" }, body: largeFeed })).status, 200);
});
