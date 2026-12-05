import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { test } from "node:test";
import { createGradeThresholdRouter } from "./router.js";

async function withGradeServer(pool, adminApiKey, run) {
  const app = express();
  app.use(express.json());
  app.use("/api/grade-thresholds", createGradeThresholdRouter({ pool, adminApiKey }));
  const server = app.listen(0);
  await once(server, "listening");

  try {
    await run(`http://127.0.0.1:${server.address().port}/api/grade-thresholds`);
  } finally {
    const closed = once(server, "close");
    server.close();
    await closed;
  }
}

const grades = [
  ["A+", 90, 0],
  ["A", 80, 1],
  ["A-", 75, 2],
  ["B+", 70, 3],
  ["B", 65, 4],
  ["C+", 60, 5],
  ["C", 50, 6],
  ["D", 45, 7],
  ["E", 40, 8],
  ["G", 0, 9],
].map(([grade, minMark, point]) => ({ grade, minMark, point }));

test("grade thresholds are publicly readable and report missing configuration", async () => {
  await withGradeServer({
    async query() {
      return { rows: [{ grades, updatedAt: "2026-01-01T00:00:00Z" }], rowCount: 1 };
    },
  }, undefined, async (url) => {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).grades, grades);
  });

  await withGradeServer({
    async query() {
      return { rows: [], rowCount: 0 };
    },
  }, undefined, async (url) => {
    const response = await fetch(url);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, "grade_thresholds_not_configured");
  });
});

test("grade threshold updates require a bearer key and valid ordered grades", async () => {
  let savedValues;
  const pool = {
    async query(_query, values) {
      savedValues = values;
      return { rows: [{ grades: JSON.parse(values[1]), updatedAt: "2026-01-01T00:00:00Z" }], rowCount: 1 };
    },
  };

  await withGradeServer(pool, "test-admin-key", async (url) => {
    const unauthorized = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grades }),
    });
    assert.equal(unauthorized.status, 401);

    const invalidGrades = grades.map((entry) => ({ ...entry }));
    invalidGrades[0].minMark = 10;
    const invalid = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: "Bearer test-admin-key",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ grades: invalidGrades }),
    });
    assert.equal(invalid.status, 400);

    const malformedGrades = [...grades];
    malformedGrades[0] = null;
    const malformed = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: "Bearer test-admin-key",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ grades: malformedGrades }),
    });
    assert.equal(malformed.status, 400);

    const updated = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: "Bearer test-admin-key",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ grades }),
    });
    assert.equal(updated.status, 200);
    assert.deepEqual((await updated.json()).grades, grades);
  });

  assert.equal(savedValues[0], "default");
  assert.deepEqual(JSON.parse(savedValues[1]), grades);
});
