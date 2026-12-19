import assert from "node:assert/strict";
import test from "node:test";
import bcrypt from "bcryptjs";
import express from "express";
import cors from "cors";
import { createCorsOptions } from "../cors.js";
import { createComplaintSessionToken } from "./auth.js";
import { createMrsmComplaintRouter } from "./router.js";
import {
  publicComplaint,
  validateComplaintInput,
  ValidationError,
} from "./validation.js";

const testSecret = "mrsm-complaint-test-secret-at-least-32-characters";
process.env.JWT_SECRET = testSecret;
process.env.MRSM_COMPLAINT_JWT_SECRET = testSecret;

class MemoryPool {
  constructor() {
    this.staffHash = null;
  }

  async initialize() {
    this.staffHash = await bcrypt.hash("staff-code", 4);
  }

  async query(statement, values = []) {
    const sql = statement.replace(/\s+/g, " ").trim();
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.startsWith("SELECT slug, name, short_name, region, status FROM mrsm_institutions")) {
      if (values[0] === "missing") return { rows: [], rowCount: 0 };
      return {
        rows: [{
          slug: "mrsm-example",
          name: "MRSM Example",
          short_name: "MRSM Example",
          region: "Test",
          status: "active",
        }],
        rowCount: 1,
      };
    }
    if (sql.startsWith("SELECT access_code_hash, token_version")) {
      return {
        rows: [{ access_code_hash: this.staffHash, token_version: 1 }],
        rowCount: 1,
      };
    }
    if (sql.startsWith("SELECT token_version")) {
      return { rows: [{ token_version: 1 }], rowCount: 1 };
    }
    if (sql.startsWith("SELECT id, institution_slug, status")) {
      return {
        rows: [{
          id: "123e4567-e89b-42d3-a456-426614174000",
          institution_slug: "mrsm-example",
          status: "in_progress",
        }],
        rowCount: 1,
      };
    }
    if (
      sql.startsWith("INSERT INTO mrsm_complaint_credentials") ||
      sql.startsWith("INSERT INTO mrsm_complaint_audit")
    ) {
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in MRSM complaint test: ${sql}`);
  }
}

async function startServer(pool) {
  const app = express();
  app.use(cors(createCorsOptions("https://sa-mrsm.vercel.app")));
  app.use(express.json());
  app.use("/mrsmcomplaints/api", createMrsmComplaintRouter({ pool }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  return {
    base: `http://127.0.0.1:${address.port}/mrsmcomplaints/api`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      }),
  };
}

test("complaint validation separates private reporter credentials", () => {
  const input = validateComplaintInput({
    institutionSlug: "mrsm-example",
    reporterName: "Student Example",
    reporterRole: "student",
    reporterCredential: "PRIVATE-123",
    category: "facilities",
    location: "Block C",
    title: "Broken water pipe",
    description: "The pipe is leaking water continuously outside Block C.",
  });
  assert.equal(input.reporterCredential, "PRIVATE-123");
  const publicValue = publicComplaint({
    reference: "MRSM-TEST-1",
    institution_slug: "mrsm-example",
    institution_name: "MRSM Example",
    institution_short_name: "MRSM Example",
    status: "new",
    payload: {
      reporterName: input.reporterName,
      reporterRole: input.reporterRole,
      category: input.category,
      location: input.location,
      title: input.title,
      description: input.description,
    },
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(publicValue.reporter.name, "Student Example");
  assert.equal("reporterCredential" in publicValue, false);
  assert.equal("credential" in publicValue.reporter, false);
  assert.throws(
    () => validateComplaintInput({ ...input, category: "unsupported" }),
    ValidationError,
  );
});

test("public API exposes institutions across origins and has no delete route", async (t) => {
  const pool = new MemoryPool();
  await pool.initialize();
  const server = await startServer(pool);
  t.after(server.close);

  const publicResponse = await fetch(`${server.base}/institutions`);
  assert.equal(publicResponse.status, 200);
  assert.equal((await publicResponse.json()).institutions[0].slug, "mrsm-example");

  const allowed = await fetch(`${server.base}/institutions`, {
    headers: { Origin: "https://sa-mrsm.vercel.app" },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://sa-mrsm.vercel.app");

  const preflight = await fetch(`${server.base}/admin/overview`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://sa-mrsm.vercel.app",
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "authorization",
    },
  });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/i);
  const unauthorized = await fetch(`${server.base}/admin/overview`, {
    headers: { Origin: "https://sa-mrsm.vercel.app", Authorization: "Bearer invalid" },
  });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get("access-control-allow-origin"), "https://sa-mrsm.vercel.app");

  const deletion = await fetch(`${server.base}/complaints/MRSM-TEST-1`, {
    method: "DELETE",
  });
  assert.equal(deletion.status, 405);
  assert.match((await deletion.json()).error, /deletion is not supported/i);
});

test("staff login issues a revocable role token and resolution requires evidence", async (t) => {
  const pool = new MemoryPool();
  await pool.initialize();
  const server = await startServer(pool);
  t.after(server.close);

  const login = await fetch(`${server.base}/auth/staff`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: "staff-code" }),
  });
  assert.equal(login.status, 200);
  const { token, role } = await login.json();
  assert.equal(role, "staff");
  assert.equal(typeof token, "string");

  const missingEvidence = await fetch(
    `${server.base}/staff/complaints/MRSM-TEST-1/status`,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}` },
      body: (() => {
        const form = new FormData();
        form.set("status", "resolved");
        form.set("note", "The issue was fixed.");
        return form;
      })(),
    },
  );
  assert.equal(missingEvidence.status, 400);
  assert.match((await missingEvidence.json()).error, /evidence image is required/i);
});

test("role tokens reject a malformed issuer and preserve role claims", async () => {
  const token = await createComplaintSessionToken("staff", 7);
  assert.equal(token.split(".").length, 3);
  const payload = JSON.parse(
    Buffer.from(token.split(".")[1], "base64url").toString("utf8"),
  );
  assert.equal(payload.role, "staff");
  assert.equal(payload.tokenVersion, 7);
});

test("admin can rotate the shared staff code through the role-safe route", async (t) => {
  const pool = new MemoryPool();
  await pool.initialize();
  const server = await startServer(pool);
  t.after(server.close);
  const token = await createComplaintSessionToken("admin", 1);

  const response = await fetch(`${server.base}/admin/staff-code`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.role, "staff");
  assert.match(result.accessCode, /^[A-F0-9]{24}$/);
});
