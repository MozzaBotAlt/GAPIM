import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import lvmRouter from "./router.js";

test("LVM routes redirect to the deployed frontend and reject other methods", async (t) => {
  const app = express();
  app.use("/lvm", lvmRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const rootResponse = await fetch(`${baseUrl}/lvm`, { redirect: "manual" });
  assert.equal(rootResponse.status, 302);
  assert.equal(rootResponse.headers.get("location"), "https://lvm-psi.vercel.app/");

  const nestedResponse = await fetch(`${baseUrl}/lvm/simulator?mode=demo`, { redirect: "manual" });
  assert.equal(nestedResponse.headers.get("location"), "https://lvm-psi.vercel.app/simulator?mode=demo");

  const postResponse = await fetch(`${baseUrl}/lvm`, { method: "POST" });
  assert.equal(postResponse.status, 405);
  assert.equal(postResponse.headers.get("allow"), "GET, HEAD");
});
