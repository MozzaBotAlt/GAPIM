import assert from "node:assert/strict";
import { test } from "node:test";
import { triggerRenderDeploy } from "./cron.js";

test("Render cron requests a cache-clear deploy and surfaces failures", async () => {
  let call;
  await triggerRenderDeploy({ serviceId: "srv-abc123", apiKey: "test-token", fetchImpl: async (url, options) => {
    call = { url, options };
    return { ok: true };
  } });
  assert.equal(call.url, "https://api.render.com/v1/services/srv-abc123/deploys");
  assert.equal(call.options.headers.Authorization, "Bearer test-token");
  assert.deepEqual(JSON.parse(call.options.body), { clearCache: "clear" });
  await assert.rejects(triggerRenderDeploy({ serviceId: "bad/id", apiKey: "test", fetchImpl: async () => ({ ok: true }) }));
  await assert.rejects(triggerRenderDeploy({ serviceId: "srv-abc123", apiKey: "test", fetchImpl: async () => ({ ok: false, status: 403 }) }), /403/);
});
