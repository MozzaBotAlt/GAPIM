import assert from "node:assert/strict";
import { test } from "node:test";
import { createCorsOptions } from "./cors.js";

test("CORS sends wildcard origin headers", () => {
  const options = createCorsOptions();

  assert.equal(options.origin, "*");
  assert.ok(options.allowedHeaders.includes("X-Admin-Token"));
});

