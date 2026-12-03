import assert from "node:assert/strict";
import { test } from "node:test";
import { createCorsOptions } from "./cors.js";

function isOriginAllowed(options, origin) {
  return new Promise((resolve, reject) => {
    options.origin(origin, (error, allowed) => {
      if (error) reject(error);
      else resolve(allowed);
    });
  });
}

test("CORS allows configured frontend origins and denies others", async () => {
  const options = createCorsOptions({
    allowedOrigins: ["https://frontend.example"],
    isProduction: true,
  });

  assert.equal(await isOriginAllowed(options, "https://frontend.example"), true);
  assert.equal(await isOriginAllowed(options, "https://other.example"), false);
});

test("CORS allows development origins and server-side requests without an origin", async () => {
  const developmentOptions = createCorsOptions({
    allowedOrigins: [],
    isProduction: false,
  });
  const productionOptions = createCorsOptions({
    allowedOrigins: [],
    isProduction: true,
  });

  assert.equal(await isOriginAllowed(developmentOptions, "http://localhost:3000"), true);
  assert.equal(await isOriginAllowed(productionOptions, "https://frontend.example"), false);
  assert.equal(await isOriginAllowed(productionOptions, undefined), true);
});
