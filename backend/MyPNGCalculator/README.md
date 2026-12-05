# MRSM PNG calculator API

The calculator API is integrated into the parent `backend/index.js` server. It uses the parent backend's PostgreSQL connection and startup migration; do not launch `src/server.js` as a second service for this deployment.

## Routes

- `GET /health` — liveness check.
- `GET /api/grade-thresholds` — public read, returns `{ "grades": [...] }`.
- `PUT /api/grade-thresholds` — admin write. Requires `Authorization: Bearer <ADMIN_API_KEY>` and body `{ "grades": [...] }`.

Each grade entry is `{ "grade": "A+", "minMark": 90, "point": 0 }`. Grade order is fixed as `A+`, `A`, `A-`, `B+`, `B`, `C+`, `C`, `D`, `E`, `G`; thresholds must be descending from 100 to 0. The `point` is the grade point used by the PNG calculation; a lower value represents a stronger grade in this template. PNG is calculated as `SUM(point × creditHours) / SUM(creditHours)`. The web calculator lets students enter each subject's credit hours (initially 1 as a neutral demo value); confirm actual subject credit hours and official grade bands with MRSM staff before operational use. The student web app currently uses this same contract and sends `PUT /api/grade-thresholds` with a bearer admin key.

## Configuration

- `DATABASE_URL` — PostgreSQL connection string (use the pooled URL on serverless/hosted deployments).
- `ADMIN_API_KEY` — long random secret, stored only in the backend host. Do not use a `NEXT_PUBLIC_` variable for it.
- `ALLOWED_ORIGINS` — comma-separated exact frontend origins, e.g. `https://your-site.vercel.app,http://localhost:3000`.
- `PORT` — provided by Render; defaults to `4100` locally.

The student UI admin tab accepts the API origin and admin key at runtime. It does not retain the key after the page reloads. Point it at the parent backend's API origin. The parent server accepts `ALLOWED_ORIGINS` and `PUBLIC_SITE_URL` for the frontend CORS allowlist. Do not expose the admin secret to students or commit it.

## Setup

1. Configure the parent backend's PostgreSQL connection and the environment variables above.
2. Start the parent backend; it applies `migrations/001_create_grade_thresholds.sql` and mounts `/api/grade-thresholds`.
3. Point the admin tab at the parent backend API origin, load the saved thresholds, and save changes.

The threshold values in the migration are provisional examples. Confirm the mark bands and PNG points with the relevant MRSM academic staff before using them as official cutoffs.
