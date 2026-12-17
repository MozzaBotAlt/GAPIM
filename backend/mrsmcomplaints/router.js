import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import express from "express";
import rateLimit from "express-rate-limit";
import getPool from "../database.js";
import { recordComplaintAudit } from "./audit.js";
import * as defaultAuth from "./auth.js";
import {
  imageUpload,
  removeComplaintImage,
  uploadComplaintImage,
  uploadErrorMessage,
} from "./media.js";
import {
  cleanText,
  publicComplaint,
  validateComplaintInput,
  validateIdempotencyKey,
  validateInstitutionInput,
  validateStatusInput,
  ValidationError,
} from "./validation.js";

const PUBLIC_ORIGINS = [
  "https://sk-mrsm.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
];
const codeCost = 12;
const publicComplaintSelect = `
  SELECT c.reference, c.institution_slug, c.status, c.payload,
         c.created_at, c.updated_at, i.name AS institution_name,
         i.short_name AS institution_short_name,
         COALESCE((
           SELECT jsonb_agg(
             jsonb_build_object(
               'id', event.id,
               'type', event.event_type,
               'actorRole', event.actor_role,
               'details', event.details,
               'createdAt', event.created_at
             ) ORDER BY event.id
           )
           FROM mrsm_complaint_events event
           WHERE event.complaint_id = c.id
         ), '[]'::jsonb) AS events
  FROM mrsm_complaints c
  JOIN mrsm_institutions i ON i.slug = c.institution_slug`;

function normalizeOrigin(origin) {
  return origin?.trim().replace(/\/+$/, "");
}

function applyCors(request, response, next, origins) {
  const origin = normalizeOrigin(request.get("origin"));
  const allowed = new Set([
    ...PUBLIC_ORIGINS,
    ...(origins || process.env.MRSM_COMPLAINT_FRONTEND_ORIGINS || "")
      .split(",")
      .map(normalizeOrigin)
      .filter(Boolean),
  ]);
  if (origin && !allowed.has(origin)) {
    response.status(403).json({ error: "Origin is not allowed." });
    return;
  }
  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  response.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, Accept, Idempotency-Key, X-Idempotency-Key",
  );
  response.setHeader("Access-Control-Max-Age", "600");
  response.setHeader("Cache-Control", "no-store");
  if (request.method === "OPTIONS") {
    response.status(204).end();
    return;
  }
  next();
}

function readBearerToken(request) {
  const match = /^Bearer ([^\s]+)$/i.exec(request.get("authorization") || "");
  return match ? match[1] : null;
}

function createAccessCode() {
  return randomBytes(12).toString("hex").toUpperCase();
}

function createReference() {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return `MRSM-${date}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

async function withTransaction(pool, callback) {
  const client = typeof pool.connect === "function" ? await pool.connect() : pool;
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("MRSM complaint transaction rollback failed.", rollbackError);
    }
    throw error;
  } finally {
    if (client !== pool) client.release();
  }
}

async function getPublicComplaint(pool, reference) {
  const result = await pool.query(
    `${publicComplaintSelect} WHERE c.reference = $1`,
    [reference],
  );
  return result.rows[0] ? publicComplaint(result.rows[0]) : null;
}

async function requireSession(request, response, pool, auth, roles) {
  let session;
  try {
    session = await auth.verifyComplaintSessionToken(readBearerToken(request));
  } catch {
    response.status(401).json({ error: "Invalid or expired session." });
    return null;
  }
  if (!roles.includes(session.role)) {
    response.status(403).json({ error: "This role cannot perform this action." });
    return null;
  }
  try {
    const { rows } = await pool.query(
      `SELECT token_version
       FROM mrsm_complaint_credentials
       WHERE role = $1`,
      [session.role],
    );
    if (!rows[0] || rows[0].token_version !== session.tokenVersion) {
      response.status(401).json({ error: "This session has been revoked." });
      return null;
    }
    return session;
  } catch (error) {
    console.error("MRSM complaint session validation failed.", error);
    response.status(500).json({
      error: "Session validation is temporarily unavailable.",
    });
    return null;
  }
}

function parsePage(value, max = 100) {
  const parsed = Number.parseInt(value || "1", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= max
    ? parsed
    : 1;
}

function sendRouteError(response, error, fallback) {
  if (error instanceof ValidationError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  if (error?.name === "MulterError") {
    response.status(400).json({ error: uploadErrorMessage(error) });
    return;
  }
  console.error(fallback, error);
  response.status(500).json({ error: "The request could not be completed." });
}

export function createMrsmComplaintRouter({
  pool = getPool(),
  cloudinary = null,
  auth = defaultAuth,
  origins = "",
} = {}) {
  if (!pool) {
    throw new Error("MRSM complaint router requires a Postgres pool.");
  }
  const router = express.Router();
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many sign-in attempts. Try again later." },
  });
  const reportLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 8,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many reports were submitted from this connection." },
  });

  router.use((request, response, next) => applyCors(request, response, next, origins));
  router.use((request, response, next) => {
    if (request.method === "DELETE") {
      response.status(405).json({ error: "Complaint deletion is not supported." });
      return;
    }
    next();
  });

  router.get("/institutions", async (request, response) => {
    try {
      const page = parsePage(request.query.page);
      const limit = 100;
      const { rows } = await pool.query(
        `SELECT slug, name, short_name, region, status
         FROM mrsm_institutions
         ORDER BY name ASC
         LIMIT $1 OFFSET $2`,
        [limit, (page - 1) * limit],
      );
      response.json({
        institutions: rows.map((row) => ({
          slug: row.slug,
          name: row.name,
          shortName: row.short_name,
          region: row.region,
          status: row.status,
        })),
      });
    } catch (error) {
      sendRouteError(response, error, "Could not load MRSM institutions.");
    }
  });

  router.get("/institutions/:slug", async (request, response) => {
    try {
      const { rows } = await pool.query(
        `SELECT slug, name, short_name, region, status
         FROM mrsm_institutions
         WHERE slug = $1 AND status = 'active'`,
        [cleanText(request.params.slug, "Institution slug", { min: 2, max: 64 })],
      );
      if (!rows[0]) {
        response.status(404).json({ error: "MRSM institution was not found." });
        return;
      }
      response.json({
        institution: {
          slug: rows[0].slug,
          name: rows[0].name,
          shortName: rows[0].short_name,
          region: rows[0].region,
          status: rows[0].status,
        },
      });
    } catch (error) {
      sendRouteError(response, error, "Could not load MRSM institution.");
    }
  });

  router.get("/complaints", async (request, response) => {
    try {
      const institution = cleanText(
        request.query.institution,
        "Institution",
        { min: 2, max: 64 },
      );
      const page = parsePage(request.query.page);
      const requestedLimit = Number.parseInt(request.query.limit || "20", 10);
      const limit = Number.isSafeInteger(requestedLimit)
        ? Math.min(Math.max(requestedLimit, 1), 50)
        : 20;
      const values = [institution];
      const conditions = ["c.institution_slug = $1", "i.status = 'active'"];

      if (request.query.status) {
        const status = cleanText(request.query.status, "Status", {
          min: 3,
          max: 16,
        });
        if (!["new", "in_progress", "resolved"].includes(status)) {
          throw new ValidationError("Status filter is invalid.");
        }
        values.push(status);
        conditions.push(`c.status = $${values.length}`);
      }
      if (request.query.category) {
        values.push(cleanText(request.query.category, "Category", {
          min: 2,
          max: 32,
        }));
        conditions.push(`c.payload->>'category' = $${values.length}`);
      }
      if (request.query.location) {
        values.push(`%${cleanText(request.query.location, "Location", {
          min: 1,
          max: 160,
        })}%`);
        conditions.push(`c.payload->>'location' ILIKE $${values.length}`);
      }
      if (request.query.q) {
        const query = cleanText(request.query.q, "Search", { min: 1, max: 160 });
        values.push(`%${query}%`, `%${query}%`, `%${query}%`);
        conditions.push(
          `(c.payload->>'title' ILIKE $${values.length - 2}
            OR c.payload->>'description' ILIKE $${values.length - 1}
            OR c.payload->>'location' ILIKE $${values.length})`,
        );
      }

      const countQuery = await pool.query(
        `SELECT COUNT(*)::int AS total
         FROM mrsm_complaints c
         JOIN mrsm_institutions i ON i.slug = c.institution_slug
         WHERE ${conditions.join(" AND ")}`,
        values,
      );
      values.push(limit, (page - 1) * limit);
      const listQuery = await pool.query(
        `${publicComplaintSelect}
         WHERE ${conditions.join(" AND ")}
         ORDER BY c.created_at DESC
         LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values,
      );
      response.json({
        complaints: listQuery.rows.map(publicComplaint),
        page,
        limit,
        total: countQuery.rows[0]?.total || 0,
      });
    } catch (error) {
      sendRouteError(response, error, "Could not load public complaints.");
    }
  });

  router.get("/complaints/:reference", async (request, response) => {
    try {
      const reference = cleanText(request.params.reference, "Report reference", {
        min: 8,
        max: 40,
      });
      const complaint = await getPublicComplaint(pool, reference);
      if (!complaint) {
        response.status(404).json({ error: "Complaint was not found." });
        return;
      }
      response.json({ complaint });
    } catch (error) {
      sendRouteError(response, error, "Could not load complaint.");
    }
  });

  router.post(
    "/complaints",
    reportLimiter,
    imageUpload.single("issueImage"),
    async (request, response) => {
      let hostedImage = null;
      try {
        const complaint = validateComplaintInput(request.body);
        const idempotencyKey = validateIdempotencyKey(
          request.get("idempotency-key") || request.get("x-idempotency-key"),
        );
        const institution = await pool.query(
          `SELECT slug, name, short_name
           FROM mrsm_institutions
           WHERE slug = $1 AND status = 'active'`,
          [complaint.institutionSlug],
        );
        if (!institution.rows[0]) {
          throw new ValidationError(
            "The selected MRSM institution is unavailable.",
            409,
          );
        }

        const duplicate = await pool.query(
          `SELECT reference FROM mrsm_complaints WHERE idempotency_key = $1`,
          [idempotencyKey],
        );
        if (duplicate.rows[0]) {
          const saved = await getPublicComplaint(pool, duplicate.rows[0].reference);
          response.json({ complaint: saved, duplicate: true });
          return;
        }

        if (request.file) {
          hostedImage = await uploadComplaintImage(
            cloudinary,
            request.file,
            complaint.institutionSlug,
            "issue",
          );
        }
        const reference = createReference();
        const complaintId = randomUUID();
        const publicPayload = {
          reporterName: complaint.reporterName,
          reporterRole: complaint.reporterRole,
          category: complaint.category,
          location: complaint.location,
          title: complaint.title,
          description: complaint.description,
          ...(hostedImage ? { issueImage: hostedImage } : {}),
        };
        const privatePayload = {
          credential: complaint.reporterCredential,
        };

        const saved = await withTransaction(pool, async (queryable) => {
          await queryable.query(
            `INSERT INTO mrsm_complaints
               (id, reference, institution_slug, idempotency_key, status, payload)
             VALUES ($1, $2, $3, $4, 'new', $5::jsonb)`,
            [
              complaintId,
              reference,
              complaint.institutionSlug,
              idempotencyKey,
              JSON.stringify(publicPayload),
            ],
          );
          await queryable.query(
            `INSERT INTO mrsm_complaint_private (complaint_id, reporter)
             VALUES ($1, $2::jsonb)`,
            [complaintId, JSON.stringify(privatePayload)],
          );
          await queryable.query(
            `INSERT INTO mrsm_complaint_events
               (complaint_id, event_type, actor_role, details)
             VALUES ($1, 'submitted', 'public', $2::jsonb)`,
            [
              complaintId,
              JSON.stringify({
                status: "new",
                category: complaint.category,
              }),
            ],
          );
          return getPublicComplaint(queryable, reference);
        });
        response.status(201).json({ complaint: saved });
      } catch (error) {
        if (hostedImage?.publicId) {
          await removeComplaintImage(cloudinary, hostedImage.publicId);
        }
        sendRouteError(response, error, "Could not submit MRSM complaint.");
      }
    },
  );

  router.post("/auth/:role", loginLimiter, async (request, response) => {
    const role = request.params.role;
    if (!["staff", "admin"].includes(role)) {
      response.status(404).json({ error: "Sign-in endpoint was not found." });
      return;
    }
    try {
      const code = cleanText(request.body?.code, "Access code", {
        min: 1,
        max: 128,
      });
      const { rows } = await pool.query(
        `SELECT access_code_hash, token_version
         FROM mrsm_complaint_credentials
         WHERE role = $1`,
        [role],
      );
      if (!rows[0] || !(await bcrypt.compare(code, rows[0].access_code_hash))) {
        response.status(401).json({ error: "Access code is invalid." });
        return;
      }
      const token = await auth.createComplaintSessionToken(
        role,
        rows[0].token_version,
      );
      response.json({ token, role });
    } catch (error) {
      sendRouteError(response, error, "MRSM complaint sign-in failed.");
    }
  });

  router.get("/session", async (request, response) => {
    const session = await requireSession(
      request,
      response,
      pool,
      auth,
      ["staff", "admin"],
    );
    if (session) response.json(session);
  });

  router.patch(
    "/staff/complaints/:reference/status",
    imageUpload.single("evidenceImage"),
    async (request, response) => {
      const session = await requireSession(
        request,
        response,
        pool,
        auth,
        ["staff", "admin"],
      );
      if (!session) return;
      let hostedImage = null;
      try {
        const { status, note } = validateStatusInput(request.body);
        const reference = cleanText(
          request.params.reference,
          "Report reference",
          { min: 8, max: 40 },
        );
        const existing = await pool.query(
          `SELECT id, institution_slug, status
           FROM mrsm_complaints
           WHERE reference = $1`,
          [reference],
        );
        if (!existing.rows[0]) {
          throw new ValidationError("Complaint was not found.", 404);
        }
        if (existing.rows[0].status === "resolved") {
          throw new ValidationError("A resolved complaint cannot be changed.", 409);
        }
        if (status === "resolved" && !request.file) {
          throw new ValidationError("A resolution evidence image is required.");
        }
        if (
          (status === "in_progress" && existing.rows[0].status !== "new") ||
          (status === "resolved" &&
            !["new", "in_progress"].includes(existing.rows[0].status))
        ) {
          throw new ValidationError("This status transition is not allowed.", 409);
        }
        if (request.file) {
          hostedImage = await uploadComplaintImage(
            cloudinary,
            request.file,
            existing.rows[0].institution_slug,
            "resolution",
          );
        }
        const eventDetails = {
          status,
          note,
          ...(hostedImage ? { image: hostedImage } : {}),
        };
        await withTransaction(pool, async (queryable) => {
          const update = await queryable.query(
            `UPDATE mrsm_complaints
             SET status = $2,
                 payload = CASE
                   WHEN $2 = 'resolved' THEN
                     jsonb_set(payload, '{resolution}', $3::jsonb, TRUE)
                   ELSE payload
                 END,
                 updated_at = NOW()
             WHERE id = $1 AND status <> 'resolved'
             RETURNING id`,
            [
              existing.rows[0].id,
              status,
              JSON.stringify(hostedImage ? {
                note,
                image: hostedImage,
                resolvedAt: new Date().toISOString(),
              } : null),
            ],
          );
          if (update.rowCount !== 1) {
            throw new ValidationError("The complaint changed during resolution.", 409);
          }
          await queryable.query(
            `INSERT INTO mrsm_complaint_events
               (complaint_id, event_type, actor_role, details)
             VALUES ($1, $2, $3, $4::jsonb)`,
            [
              existing.rows[0].id,
              status === "resolved" ? "resolved" : "in_progress",
              session.role,
              JSON.stringify(eventDetails),
            ],
          );
          await recordComplaintAudit(queryable, {
            actorRole: session.role,
            complaintId: existing.rows[0].id,
            action: `complaint_${status}`,
            details: { reference },
          });
        });
        const complaint = await getPublicComplaint(pool, reference);
        response.json({ complaint });
      } catch (error) {
        if (hostedImage?.publicId) {
          await removeComplaintImage(cloudinary, hostedImage.publicId);
        }
        sendRouteError(response, error, "Could not update complaint status.");
      }
    },
  );

  router.get("/admin/overview", async (request, response) => {
    const session = await requireSession(request, response, pool, auth, ["admin"]);
    if (!session) return;
    try {
      const { rows } = await pool.query(
        `SELECT i.slug, i.name, i.short_name, i.status,
                COUNT(c.id)::int AS total,
                COUNT(c.id) FILTER (WHERE c.status = 'new')::int AS new_count,
                COUNT(c.id) FILTER (WHERE c.status = 'in_progress')::int AS progress_count,
                COUNT(c.id) FILTER (WHERE c.status = 'resolved')::int AS resolved_count
         FROM mrsm_institutions i
         LEFT JOIN mrsm_complaints c ON c.institution_slug = i.slug
         GROUP BY i.slug, i.name, i.short_name, i.status
         ORDER BY i.name`,
      );
      response.json({ institutions: rows });
    } catch (error) {
      sendRouteError(response, error, "Could not load MRSM complaint overview.");
    }
  });

  router.get("/admin/complaints/:reference", async (request, response) => {
    const session = await requireSession(request, response, pool, auth, ["admin"]);
    if (!session) return;
    try {
      const complaint = await getPublicComplaint(
        pool,
        cleanText(request.params.reference, "Report reference", {
          min: 8,
          max: 40,
        }),
      );
      if (!complaint) {
        response.status(404).json({ error: "Complaint was not found." });
        return;
      }
      const { rows } = await pool.query(
        `SELECT private.reporter
         FROM mrsm_complaint_private private
         JOIN mrsm_complaints c ON c.id = private.complaint_id
         WHERE c.reference = $1`,
        [complaint.reference],
      );
      response.json({
        complaint,
        privateReporter: rows[0]?.reporter || null,
      });
    } catch (error) {
      sendRouteError(response, error, "Could not load private complaint data.");
    }
  });

  router.get("/admin/audit", async (request, response) => {
    const session = await requireSession(request, response, pool, auth, ["admin"]);
    if (!session) return;
    try {
      const limit = Math.min(
        Math.max(Number.parseInt(request.query.limit || "50", 10) || 50, 1),
        100,
      );
      const { rows } = await pool.query(
        `SELECT a.id, a.actor_role, a.complaint_id, a.action, a.details,
                a.created_at, c.reference
         FROM mrsm_complaint_audit a
         LEFT JOIN mrsm_complaints c ON c.id = a.complaint_id
         ORDER BY a.id DESC
         LIMIT $1`,
        [limit],
      );
      response.json({ entries: rows });
    } catch (error) {
      sendRouteError(response, error, "Could not load MRSM complaint audit.");
    }
  });

  router.post("/admin/institutions", async (request, response) => {
    const session = await requireSession(request, response, pool, auth, ["admin"]);
    if (!session) return;
    try {
      const institution = validateInstitutionInput(request.body);
      const { rows } = await pool.query(
        `INSERT INTO mrsm_institutions
           (slug, name, short_name, region, status)
         VALUES ($1, $2, $3, $4, 'active')
         RETURNING slug, name, short_name, region, status`,
        [
          institution.slug,
          institution.name,
          institution.shortName,
          institution.region || null,
        ],
      );
      await recordComplaintAudit(pool, {
        actorRole: session.role,
        action: "institution_created",
        details: { institutionSlug: rows[0].slug },
      });
      response.status(201).json({ institution: rows[0] });
    } catch (error) {
      if (error?.code === "23505") {
        response.status(409).json({ error: "That institution slug already exists." });
        return;
      }
      sendRouteError(response, error, "Could not create MRSM institution.");
    }
  });

  router.patch("/admin/institutions/:slug", async (request, response) => {
    const session = await requireSession(request, response, pool, auth, ["admin"]);
    if (!session) return;
    try {
      const slug = cleanText(request.params.slug, "Institution slug", {
        min: 2,
        max: 64,
      });
      const update = validateInstitutionInput(request.body, { partial: true });
      const assignments = [];
      const values = [slug];
      for (const [key, column] of [
        ["name", "name"],
        ["shortName", "short_name"],
        ["region", "region"],
        ["status", "status"],
      ]) {
        if (Object.hasOwn(update, key)) {
          values.push(update[key] || null);
          assignments.push(`${column} = $${values.length}`);
        }
      }
      if (!assignments.length) {
        throw new ValidationError("Provide at least one institution field to update.");
      }
      assignments.push("updated_at = NOW()");
      const { rows } = await pool.query(
        `UPDATE mrsm_institutions
         SET ${assignments.join(", ")}
         WHERE slug = $1
         RETURNING slug, name, short_name, region, status`,
        values,
      );
      if (!rows[0]) {
        response.status(404).json({ error: "Institution was not found." });
        return;
      }
      await recordComplaintAudit(pool, {
        actorRole: session.role,
        action: "institution_updated",
        details: { institutionSlug: slug, fields: Object.keys(update) },
      });
      response.json({ institution: rows[0] });
    } catch (error) {
      sendRouteError(response, error, "Could not update MRSM institution.");
    }
  });

  router.put("/admin/:credentialCode", async (request, response) => {
    const session = await requireSession(request, response, pool, auth, ["admin"]);
    if (!session) return;
    const role = request.params.credentialCode.replace(/-code$/, "");
    if (!["staff", "admin"].includes(role)) {
      response.status(404).json({ error: "Credential endpoint was not found." });
      return;
    }
    try {
      const accessCode = createAccessCode();
      const hash = await bcrypt.hash(accessCode, codeCost);
      await withTransaction(pool, async (queryable) => {
        await queryable.query(
          `INSERT INTO mrsm_complaint_credentials
             (role, access_code_hash, token_version, rotated_at)
           VALUES ($1, $2, 1, NOW())
           ON CONFLICT (role) DO UPDATE SET
             access_code_hash = EXCLUDED.access_code_hash,
             token_version = mrsm_complaint_credentials.token_version + 1,
             rotated_at = NOW()`,
          [role, hash],
        );
        await recordComplaintAudit(queryable, {
          actorRole: "admin",
          action: `${role}_code_rotated`,
        });
      });
      response.json({
        role,
        accessCode,
        warning: "This one-time code is not stored in plaintext and will not be shown again.",
      });
    } catch (error) {
      sendRouteError(response, error, "Could not rotate MRSM complaint code.");
    }
  });

  router.use((_request, response) => {
    response.status(404).json({ error: "MRSM complaint endpoint was not found." });
  });

  router.use((error, _request, response, _next) => {
    sendRouteError(response, error, "MRSM complaint request failed.");
  });

  return router;
}
