import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createSocialPostsRouter, socialFallbackImage } from "./router.js";

test("social API reads durable posts and serves a filesystem-free fallback", async (t) => {
  let document = null;
  const app = express();
  app.use("/api", createSocialPostsRouter({ readDocument: async () => document, syncToken: "" }));
  app.get("/uploads/social/fallback.svg", socialFallbackImage);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const fallback = await (await fetch(`${base}/api/social-posts`)).json();
  assert.equal(fallback.length, 3);
  assert.match(fallback[0].imageUrl, /\/uploads\/social\/fallback\.svg$/);
  assert.match((await fetch(`${base}/uploads/social/fallback.svg`)).headers.get("content-type"), /image\/svg\+xml/);
  document = { data: [{ id: "1", label: "Post", alt: "Image", permalink: "https://www.instagram.com/p/1/", imageUrl: "https://res.cloudinary.com/test/image.png" }] };
  const posts = await (await fetch(`${base}/api/social-posts`)).json();
  assert.equal(posts[0].imageUrl, document.data[0].imageUrl);
  assert.equal((await fetch(`${base}/api/admin/sync-social-posts`, { method: "POST" })).status, 503);
});

test("social sync uploads images and persists post metadata", async (t) => {
  let document;
  const imageClient = { uploader: { upload_stream: (_options, callback) => ({
    end(buffer) {
      assert.deepEqual(buffer, Buffer.from("image"));
      callback(null, { secure_url: "https://res.cloudinary.com/test/image.png" });
    },
  }) } };
  const fetchImpl = async (url) => {
    if (String(url).startsWith("https://graph.facebook.com/")) {
      return Response.json({ data: [{ id: "1", media_type: "IMAGE", media_url: "https://media.cdninstagram.com/image", permalink: "https://www.instagram.com/p/1/" }] });
    }
    return new Response("image", { headers: { "content-type": "image/png" } });
  };
  const app = express();
  app.use("/api", createSocialPostsRouter({
    syncToken: "test-token",
    readDocument: async () => document,
    saveDocument: async (key, data) => { document = { key, data }; },
    syncOptions: { graphVersion: "v20.0", instagramUserId: "123", instagramAccessToken: "test", fetchImpl, imageClient },
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const response = await fetch(`${base}/admin/sync-social-posts`, { method: "POST", headers: { Authorization: "Bearer test-token" } });
  assert.equal(response.status, 200);
  assert.equal(document.key, "social_posts");
  assert.equal(document.data[0].imageUrl, "https://res.cloudinary.com/test/image.png");
  assert.equal((await (await fetch(`${base}/social-posts`)).json())[0].id, "1");
});
