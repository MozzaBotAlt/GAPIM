import assert from "node:assert/strict";
import { test } from "node:test";
import { createCorsOptions } from "./cors2.js";

test("CORS accepts allowed origins without requiring trailing slash", async () => {
  const options = createCorsOptions();
  const allowed = await new Promise((resolve, reject) => {
    options.origin("https://infositemrsm.vercel.app", (error, result) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(result);
    });
  });

  assert.equal(allowed, true);
});
