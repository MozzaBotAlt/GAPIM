import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import cors from "cors";
import { createCorsOptions } from "./cors.js";

test("CORS permits authorization preflight and error responses from any origin", async (t) => {
  const app = express();
  app.use(cors(createCorsOptions()));
  app.post("/mrsmcomplaints/api/auth", (_request, response) => response.status(401).json({ error: "Unauthorized" }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}/mrsmcomplaints/api/auth`;

  for (const origin of ["https://sa-mrsm.vercel.app", "https://other.example"]) {
    const preflight = await fetch(url, {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type,idempotency-key" },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/i);
    assert.match(preflight.headers.get("access-control-allow-headers"), /idempotency-key/i);
    const response = await fetch(url, { method: "POST", headers: { Origin: origin, Authorization: "Bearer invalid" } });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
  }
});

