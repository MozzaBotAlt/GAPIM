import assert from "node:assert/strict";
import { test } from "node:test";
import { createCorsOptions } from "./cors2.js";

test("legacy CORS export uses the centralized policy", () => {
  assert.deepEqual(createCorsOptions("https://example.com").origin, ["https://example.com"]);
});
