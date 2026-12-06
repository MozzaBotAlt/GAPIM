import assert from "node:assert/strict";
import { test } from "node:test";
import { createCorsOptions } from "./cors.js";

function invokeCorsOrigin(options, origin) {
  return new Promise((resolve, reject) => {
    options.origin(origin, (error, allowed) => {
      if (error) reject(error);
      else resolve(allowed);
    });
  });
}

test("CORS allows requests from any origin", async () => {
  const options = createCorsOptions();

  assert.equal(await invokeCorsOrigin(options, "https://frontend.example"), true);
  assert.equal(await invokeCorsOrigin(options, "https://other.example"), true);
  assert.equal(await invokeCorsOrigin(options, "https://unlisted.example"), true);
  assert.equal(await invokeCorsOrigin(options, undefined), true);
  assert.ok(options.allowedHeaders.includes("X-Admin-Token"));
});

