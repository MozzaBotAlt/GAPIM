import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";

const originalStorageDir = process.env.SOCIAL_STORAGE_DIR;
const storageDir = await mkdtemp(path.join(os.tmpdir(), "gapim-mw-test-"));
process.env.SOCIAL_STORAGE_DIR = storageDir;

const { socialCors, socialImageDirectory, socialPostsRouter } = await import("./router.js");
const app = express();
app.use("/api", socialCors, socialPostsRouter);
app.use("/uploads/social", socialCors, express.static(socialImageDirectory));

test("social API serves fallback posts, images, and protects sync configuration", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await rm(storageDir, { recursive: true, force: true });
    if (originalStorageDir === undefined) {
      delete process.env.SOCIAL_STORAGE_DIR;
    } else {
      process.env.SOCIAL_STORAGE_DIR = originalStorageDir;
    }
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const postsResponse = await fetch(`${baseUrl}/api/social-posts`, {
    headers: { Origin: "https://mozzabot.vercel.app" },
  });
  assert.equal(postsResponse.status, 200);
  assert.equal(postsResponse.headers.get("access-control-allow-origin"), "https://mozzabot.vercel.app");
  const posts = await postsResponse.json();
  assert.equal(posts.length, 3);
  assert.match(posts[0].imageUrl, /\/uploads\/social\/fallback\.svg$/);

  const imageResponse = await fetch(`${baseUrl}/uploads/social/fallback.svg`);
  assert.equal(imageResponse.status, 200);
  assert.match(imageResponse.headers.get("content-type"), /image\/svg\+xml/);

  const syncResponse = await fetch(`${baseUrl}/api/admin/sync-social-posts`, { method: "POST" });
  assert.equal(syncResponse.status, 503);
});
