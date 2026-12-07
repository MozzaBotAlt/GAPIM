import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { test } from "node:test";
import siteConfig from "./site-config.json" with { type: "json" };
import { createMosqueSiteConfigRouter } from "./router.js";

async function withMosqueServer(options, run) {
  const app = express();
  app.use(express.json());
  app.use("/api/site-config", createMosqueSiteConfigRouter(options));
  const server = app.listen(0);
  await once(server, "listening");

  try {
    await run(`http://127.0.0.1:${server.address().port}/api/site-config`);
  } finally {
    const closed = once(server, "close");
    server.close();
    await closed;
  }
}

test("mosque site settings require a token and allow authorized reads", async () => {
  const configPath = join(dirname(fileURLToPath(import.meta.url)), "site-config.json");
  await withMosqueServer({ token: "mosque-test-token", configPath }, async (url) => {
    const denied = await fetch(url);
    assert.equal(denied.status, 401);

    const allowed = await fetch(url, {
      headers: { Authorization: "Bearer mosque-test-token" },
    });
    assert.equal(allowed.status, 200);
    assert.deepEqual(await allowed.json(), siteConfig);
    assert.equal(allowed.headers.get("cache-control"), "no-store");
  });
});

test("mosque site settings validate and persist authorized updates", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mosque-config-test-"));
  const configPath = join(directory, "site-config.json");

  try {
    await withMosqueServer({ token: "mosque-test-token", configPath }, async (url) => {
      const invalid = await fetch(url, {
        method: "PUT",
        headers: {
          Authorization: "Bearer mosque-test-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ...siteConfig, prayers: "invalid" }),
      });
      assert.equal(invalid.status, 400);

      const updatedConfig = { ...siteConfig, mosqueName: "Updated Mosque" };
      const saved = await fetch(url, {
        method: "PUT",
        headers: {
          Authorization: "Bearer mosque-test-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(updatedConfig),
      });
      assert.equal(saved.status, 200);
      assert.deepEqual(await saved.json(), { saved: true });
      assert.deepEqual(JSON.parse(await readFile(configPath, "utf8")), updatedConfig);
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
