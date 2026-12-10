import assert from "node:assert/strict";
import test from "node:test";

const originalCredentialPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
const originalApplicationCredentials = process.env.GOOGLE_APPLICATION_CREDENTIALS;
const originalDefaultCredentials = process.env.FIREBASE_USE_APPLICATION_DEFAULT_CREDENTIALS;
delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
delete process.env.FIREBASE_USE_APPLICATION_DEFAULT_CREDENTIALS;

const { verifyFirebaseToken } = await import("./firebase.js");

function createResponse() {
  return {
    statusCode: undefined,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("Firebase auth rejects missing tokens and reports unavailable admin credentials", async () => {
  const missingTokenResponse = createResponse();
  await verifyFirebaseToken({ get: () => undefined }, missingTokenResponse, () => {
    assert.fail("next should not be called without a token");
  });
  assert.equal(missingTokenResponse.statusCode, 401);

  const unavailableResponse = createResponse();
  await verifyFirebaseToken({ get: () => "Bearer test-token" }, unavailableResponse, () => {
    assert.fail("next should not be called without Firebase Admin credentials");
  });
  assert.equal(unavailableResponse.statusCode, 503);
  assert.equal(unavailableResponse.body.error, "firebase_not_configured");

  if (originalCredentialPath === undefined) {
    delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  } else {
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH = originalCredentialPath;
  }
  if (originalApplicationCredentials === undefined) {
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  } else {
    process.env.GOOGLE_APPLICATION_CREDENTIALS = originalApplicationCredentials;
  }
  if (originalDefaultCredentials === undefined) {
    delete process.env.FIREBASE_USE_APPLICATION_DEFAULT_CREDENTIALS;
  } else {
    process.env.FIREBASE_USE_APPLICATION_DEFAULT_CREDENTIALS = originalDefaultCredentials;
  }
});
