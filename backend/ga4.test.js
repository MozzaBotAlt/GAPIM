import assert from "node:assert/strict";
import test from "node:test";

const originalMeasurementId = process.env.GA4_MEASUREMENT_ID;
const originalApiSecret = process.env.GA4_API_SECRET;
process.env.GA4_MEASUREMENT_ID = "G-TEST123";
process.env.GA4_API_SECRET = "test-api-secret";

const { trackGa4Event } = await import("./ga4.js");

test("GA4 Measurement Protocol sends events with the configured server secret", async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl;
  let requestBody;
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestBody = JSON.parse(options.body);
    return { ok: true, text: async () => "" };
  };

  try {
    await trackGa4Event(
      "test_event",
      { source: "unit_test" },
      { clientId: "123.456", sessionId: "session-1" },
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalMeasurementId === undefined) {
      delete process.env.GA4_MEASUREMENT_ID;
    } else {
      process.env.GA4_MEASUREMENT_ID = originalMeasurementId;
    }
    if (originalApiSecret === undefined) {
      delete process.env.GA4_API_SECRET;
    } else {
      process.env.GA4_API_SECRET = originalApiSecret;
    }
  }

  assert.match(requestUrl, /measurement_id=G-TEST123/);
  assert.match(requestUrl, /api_secret=test-api-secret/);
  assert.equal(requestBody.client_id, "123.456");
  assert.equal(requestBody.events[0].name, "test_event");
  assert.equal(requestBody.events[0].params.session_id, "session-1");
});
