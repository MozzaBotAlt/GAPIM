import assert from "node:assert/strict";
import { test } from "node:test";
import { createCorsOptions } from "./cors2.js";

test("legacy CORS export uses the centralized policy", () => {
  assert.equal(createCorsOptions().origin, "*");
});
