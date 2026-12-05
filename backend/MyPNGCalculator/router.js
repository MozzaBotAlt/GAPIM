import { timingSafeEqual } from "node:crypto";
import express from "express";

const gradeOrder = ["A+", "A", "A-", "B+", "B", "C+", "C", "D", "E", "G"];
const gradeFields = "grades, updated_at AS \"updatedAt\"";

function isAdmin(request, expected) {
  const authorization = request.get("authorization") || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!expected || !supplied) return false;

  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  return expectedBytes.length === suppliedBytes.length
    && timingSafeEqual(expectedBytes, suppliedBytes);
}

function validGrades(value) {
  if (!Array.isArray(value) || value.length !== gradeOrder.length) return false;
  if (value.some((entry, index) => !entry || entry.grade !== gradeOrder[index])) return false;
  if (value.some((entry) => (
    !entry
    || typeof entry !== "object"
    || !Number.isInteger(entry.minMark)
    || entry.minMark < 0
    || entry.minMark > 100
    || !Number.isFinite(entry.point)
    || entry.point < 0
    || entry.point > 20
  ))) return false;
  if (value[value.length - 1].minMark !== 0) return false;
  return value.every((entry, index) => (
    index === value.length - 1 || entry.minMark > value[index + 1].minMark
  ));
}

export function createGradeThresholdRouter({
  pool,
  adminApiKey = process.env.ADMIN_API_KEY,
} = {}) {
  if (!pool) throw new Error("Grade threshold router requires a Postgres pool.");
  const router = express.Router();

  router.get("/", async (_request, response) => {
    try {
      const result = await pool.query(
        `SELECT ${gradeFields} FROM grade_thresholds WHERE id = $1 LIMIT 1`,
        ["default"],
      );
      if (result.rowCount === 0) {
        return response.status(503).json({ error: "grade_thresholds_not_configured" });
      }
      return response.json(result.rows[0]);
    } catch (error) {
      console.error("Could not load grade thresholds", error);
      return response.status(500).json({ error: "internal_error" });
    }
  });

  router.put("/", async (request, response) => {
    if (!adminApiKey) {
      return response.status(503).json({ error: "admin_auth_not_configured" });
    }
    if (!isAdmin(request, adminApiKey)) {
      return response.status(401).json({ error: "unauthorized" });
    }
    if (!validGrades(request.body?.grades)) {
      return response.status(400).json({ error: "invalid_grade_thresholds" });
    }

    try {
      const result = await pool.query(
        `INSERT INTO grade_thresholds (id, grades, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (id)
         DO UPDATE SET grades = EXCLUDED.grades, updated_at = NOW()
         RETURNING ${gradeFields}`,
        ["default", JSON.stringify(request.body.grades)],
      );
      return response.json(result.rows[0]);
    } catch (error) {
      console.error("Could not save grade thresholds", error);
      return response.status(500).json({ error: "internal_error" });
    }
  });

  return router;
}
