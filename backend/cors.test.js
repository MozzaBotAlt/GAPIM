import assert from "node:assert/strict";
import { test } from "node:test";
import { createCorsOptions, isOriginAllowed, readAllowedOrigins } from "./cors.js";

function invokeCorsOrigin(options, origin) {
  return new Promise((resolve, reject) => {
    options.origin(origin, (error, allowed) => {
      if (error) reject(error);
      else resolve(allowed);
    });
  });
}

test("CORS allows only origins in the allowlist", async () => {
  const allowedOrigins = ["https://frontend.example"];
  const options = createCorsOptions(allowedOrigins);

  assert.equal(await invokeCorsOrigin(options, "https://frontend.example"), true);
  assert.equal(await invokeCorsOrigin(options, "https://other.example"), false);
  assert.ok(options.allowedHeaders.includes("X-Admin-Token"));
});

test("CORS does not treat a wildcard as an allow-all entry", async () => {
  const options = createCorsOptions(["*"]);

  assert.equal(await invokeCorsOrigin(options, "https://frontend.example"), false);
});

test("the checked-in allowlist contains the configured frontend", () => {
  assert.deepEqual(readAllowedOrigins(), ["https://lvm-psi.vercel.app"]);
});

test("requests without an Origin header remain allowed", () => {
  assert.equal(isOriginAllowed(undefined, ["https://frontend.example"]), true);
});
