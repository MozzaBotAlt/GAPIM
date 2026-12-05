import "dotenv/config"
import cors from "cors"
import express from "express"
import { rateLimit } from "express-rate-limit"
import helmet from "helmet"
import { timingSafeEqual } from "node:crypto"
import { eq } from "drizzle-orm"
import { db, pool } from "./db.js"
import { gradeThresholds } from "./schema.js"

const app = express()
const port = Number(process.env.PORT) || 4100
const gradeOrder = ["A+", "A", "A-", "B+", "B", "C+", "C", "D", "E", "G"]
const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGINS || "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
)

app.disable("x-powered-by")
app.use(helmet())
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true)
    return callback(new Error("Origin is not allowed"))
  },
  methods: ["GET", "PUT", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 600,
}))
app.use(express.json({ limit: "16kb", strict: true }))
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false }))

function isAdmin(req) {
  const expected = process.env.ADMIN_API_KEY
  const authorization = req.get("authorization") || ""
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : ""
  if (!expected || !supplied) return false
  const expectedBytes = Buffer.from(expected)
  const suppliedBytes = Buffer.from(supplied)
  return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes)
}

function validGrades(value) {
  if (!Array.isArray(value) || value.length !== gradeOrder.length) return false
  if (value.some((entry, index) => !entry || entry.grade !== gradeOrder[index])) return false
  if (value.some((entry) => !Number.isInteger(entry.minMark) || entry.minMark < 0 || entry.minMark > 100 || !Number.isFinite(entry.point) || entry.point < 0 || entry.point > 20)) return false
  if (value[value.length - 1].minMark !== 0) return false
  return value.every((entry, index) => index === value.length - 1 || entry.minMark > value[index + 1].minMark)
}

app.get("/health", (_req, res) => res.json({ status: "ok" }))

app.get("/api/grade-thresholds", async (_req, res, next) => {
  try {
    const [record] = await db.select({ grades: gradeThresholds.grades, updatedAt: gradeThresholds.updatedAt })
      .from(gradeThresholds)
      .where(eq(gradeThresholds.id, "default"))
      .limit(1)
    if (!record) return res.status(503).json({ error: "grade_thresholds_not_configured" })
    return res.json(record)
  } catch (error) {
    return next(error)
  }
})

app.put("/api/grade-thresholds", async (req, res, next) => {
  if (!process.env.ADMIN_API_KEY) return res.status(503).json({ error: "admin_auth_not_configured" })
  if (!isAdmin(req)) return res.status(401).json({ error: "unauthorized" })
  if (!validGrades(req.body?.grades)) return res.status(400).json({ error: "invalid_grade_thresholds" })

  try {
    const [record] = await db.insert(gradeThresholds)
      .values({ id: "default", grades: req.body.grades, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: gradeThresholds.id,
        set: { grades: req.body.grades, updatedAt: new Date() },
      })
      .returning({ grades: gradeThresholds.grades, updatedAt: gradeThresholds.updatedAt })
    return res.json(record)
  } catch (error) {
    return next(error)
  }
})

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError && "body" in error) return res.status(400).json({ error: "invalid_json" })
  if (error.message === "Origin is not allowed") return res.status(403).json({ error: "origin_not_allowed" })
  console.error("[png-api] Request failed", error)
  return res.status(500).json({ error: "internal_error" })
})

const server = app.listen(port, () => console.log(`MRSM PNG API listening on ${port}`))

async function shutdown() {
  server.close(async () => {
    await pool.end()
    process.exit(0)
  })
}

process.on("SIGTERM", shutdown)
process.on("SIGINT", shutdown)
