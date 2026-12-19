<h1 align="center">General API of MozzaBot Websites</h1>
<h3 align="center">GAPIM</h3>


<div align="center">
  <strong>Backend API of All MozzaBot Sites</strong>
</div>


# Introduction
Use of this is for educational purposes only

## URL to API
URL to API is as listed below:
- [Render](https://gapim.onrender.com)

## API Endpoints

### General Endpoints
- `GET /` - Server status check
- `GET /ip` - Returns client's IP address
- `GET /date` - Redirects to `/api/date`
- `GET /dev` - Redirects to `/api/dev`

### API Routes (`/api`)
- `GET /api/date` - Returns current date
- `GET /api/dev` - Returns all employees
- `GET /api/dev/:id` - Returns specific employee by ID
- `POST /api/addemployee` - Add new employee (requires `first_name` and `last_name` in body)

### Hmm
Send JSON with a non-empty `message` string (maximum 10,000 characters); `userId` and `metadata` are optional. Configure `DATABASE_URL`, or `PGHOST`, `PGDATABASE`, `PGUSER`, and `PGPASSWORD`. Locally, the backend reads `backend/.env` or `backend/process.env`, then fills unset values from the ignored `backend/secret.env`; on hosts, set `SECRETS_FILE` or provide environment variables directly. Never commit populated secret files.

Set `ALLOWED_ORIGINS` to a comma-separated array of exact browser origins, for example `https://your-mosque-site.example,https://your-other-site.example` (no paths, wildcards, or trailing slashes). Add every deployed frontend and any intended localhost origins; an empty list blocks browser requests carrying an Origin header. Requests without Origin are allowed, so CORS is not authentication. Render is assumed to be exactly one trusted proxy; verify the proxy chain and prevent direct access before using this setting elsewhere.

The server limits requests to 100 per IP per minute and authentication attempts to 10 per IP per 15 minutes. Its default rate-limit stores are in memory and reset on restarts; to persist them, pass a `createStore(name)` factory to `configureSecurity` in `backend/index.js` that creates a separate Redis store with a distinct key prefix for each name. Router-specific limiters also remain in memory. Configure an external WAF and persistent rate-limit stores for high-traffic or targeted attacks; these limits and request timeouts do not guarantee protection from memory exhaustion. JSON is limited to 20 KB generally and 64 KB for mosque settings; URL-encoded bodies are limited to 20 KB. Multipart image uploads have separate limits and at most two can be active per process.

For example, after installing `redis` and `rate-limit-redis`, replace the `configureSecurity(app)` call in `backend/index.js` with:

```js
const redis = createClient({ url: process.env.REDIS_URL });
redis.on("error", (error) => console.error("Redis error:", error.message));
await redis.connect();
configureSecurity(app, {
  createStore: (name) => new RedisStore({
    prefix: `gapim:${name}:`,
    sendCommand: (...args) => redis.sendCommand(args),
  }),
});
```

Add `import { createClient } from "redis"` and `import { RedisStore } from "rate-limit-redis"` to that file. Redis must be reachable before startup; the default in-memory stores are not persistent.

Optional in-process scheduled Render deploys are enabled only with `RENDER_AUTO_DEPLOY=true`, `RENDER_SERVICE_ID`, and a scoped `RENDER_API_KEY`. At 22:00, 23:00, 00:00, 01:00 and 02:00 Asia/Kuala_Lumpur the app requests a new deployment with the Render build cache cleared. This rebuilds rather than restarting the existing deployment and can cause disruption or consume build minutes. A sleeping or stopped service misses scheduled runs; use an external scheduler if reliable execution is required. Store the API key only in host secrets.

The server initializes its database schemas once before listening. If Render returns a 503 with `x-render-routing: hibernate-wake-error`, the request did not reach Express, so the response cannot include its CORS headers. Check the Render service status and startup logs, including database connectivity and migration errors, then redeploy or restart the service.

### QRAG artwork API
The QRAG artwork API is mounted at `/api/artworks`:

- `GET /api/artworks` - List up to 200 artworks, ordered by `tour_order` ascending, with unnumbered artworks last (newest first).
- `GET /api/artworks?id=<id>` or `GET /api/artworks?barcode_id=<id>` - Fetch an artwork by its barcode UUID or legacy `qr_id`. The `ARTWORK:` barcode prefix is optional. Returns `404` when no artwork matches.
- `POST /api/artworks` - Create an artwork using `multipart/form-data` fields `title` (required), `description`, `artist`, `student_class`, `student_batch` (optional), and `image` (required file). Student fields are public and each accepts up to 160 characters. Returns `201` and the saved artwork.
- `PUT /api/artworks?id=<id>` - Update artwork details including `artist`, `student_class`, `student_batch`, `title`, `description`, `tour_order`, or `image` using JSON or `multipart/form-data`. Empty student fields clear their values. `tour_order` is a positive integer, or an empty string or null to clear it. Requires the `x-admin-token` header.

Artwork responses contain `qr_id`, `barcode_id`, `title`, `description`, `artist`, `student_class`, `student_batch`, `year`, `medium`, `image_url`, `image_public_id`, `accent`, `tour_order`, `created_at`, and `updated_at`. Titles are limited to 160 characters, descriptions to 5,000 characters, and images to 10 MB by default (JPEG, PNG, or WebP); `MAX_UPLOAD_BYTES` can change the upload limit. PostgreSQL is required. Image creation and replacement also require Cloudinary credentials via `CLOUDINARY_URL` or `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`; `CLOUDINARY_FOLDER` optionally selects the upload folder. Configure a random `ADMIN_API_TOKEN` of at least 32 bytes for update access. The database schema is initialized during backend startup and upgrades existing artwork tables without removing legacy IDs.

QRAG admin authentication uses `POST /api/qrag/admin/session` to exchange the dedicated password for an eight-hour bearer session, `GET` and `DELETE` on that path to validate or revoke it, and authenticated `PUT /api/qrag/admin/password` to change the password and revoke all sessions. Credentials are bcrypt-hashed, session tokens are stored as hashes, and login/password-change attempts are rate-limited. QRAG's frontend keeps the bearer token in an HTTP-only cookie and proxies these requests. Password endpoints are excluded from request-body persistence and analytics.

After startup has created the QRAG tables in the configured Neon database, initialize the password from a secure shell in `backend`:

```bash
read -rs QRAG_ADMIN_PASSWORD
export QRAG_ADMIN_PASSWORD
node qrag/provision-admin.js
unset QRAG_ADMIN_PASSWORD
```

The password must contain at least 12 characters and at most 72 UTF-8 bytes. `read` does not echo it. The command refuses to overwrite existing credentials; use `node qrag/provision-admin.js --reset` only for recovery, which also revokes existing sessions. Never commit or expose the password or database URL.

### MyPNG calculator API
- `GET /api/grade-thresholds` - Return saved grade thresholds and their `updatedAt` time.
- `PUT /api/grade-thresholds` - Save `{ "grades": [...] }`; requires `Authorization: Bearer <ADMIN_API_KEY>`.

The grade list must contain, in order, `A+`, `A`, `A-`, `B+`, `B`, `C+`, `C`, `D`, `E`, and `G`; mark thresholds must descend to 0, and points must be between 0 and 20. The server creates and seeds the `grade_thresholds` table during startup using the provisional values from `backend/MyPNGCalculator/migrations/001_create_grade_thresholds.sql`. Confirm official mark bands and points before operational use. The student calculator uses the stored points to calculate PNG as `SUM(point × creditHours) / SUM(creditHours)`.

Set `ADMIN_API_KEY` for calculator updates. For QRAG updates, set a separate `ADMIN_API_TOKEN` (at least 32 bytes); do not expose either credential to browser code.

The integrated server exposes `GET /health`, which checks PostgreSQL connectivity. CORS is not authentication, so protect sensitive endpoints with their normal credentials.

### Firebase and GA4
- `POST /api/activity` — verify a Firebase ID token, record activity in Firestore, optionally send an FCM notification, and track the action in GA4.
- `GET /api/activity` — return the latest 15 activity records; requires a Firebase ID token.

The backend loads `backend/secret.env` in addition to its normal environment file. Add the variables shown in `backend/secret.env.example` to the existing ignored file without overwriting its other settings; the existing Firebase web configuration and GA4 Measurement Protocol values are stored there rather than in source. Set `FIREBASE_SERVICE_ACCOUNT_PATH` to a Firebase Admin service-account JSON file (ignored by Git), or configure `GOOGLE_APPLICATION_CREDENTIALS` with the host's protected credential path. Firebase Admin functionality returns `503` until valid server credentials are available. Never commit or share the service-account private key.

`GA4_MEASUREMENT_ID` and `GA4_API_SECRET` configure server-side Measurement Protocol tracking. Set `GA4_DEBUG=true` only while validating events; it sends requests to Google's debug endpoint instead of recording them.

The former inline configuration may still exist in Git history; restrict the Firebase API key and rotate the GA4 API secret if this repository was public.

### Mosque information site settings
The multi-tenant mosque API is mounted at `/mosqueinfosite/api`. It uses the
same access-code, manager, owner lifecycle, heartbeat, and audit contracts as
InfoSiteMRSM, but stores data in a separate `mosqueinfosite` PostgreSQL schema
and signs tokens with a separate issuer. Configure `DATABASE_URL`,
and `JWT_SECRET` (at least 32 characters). Startup creates the schema. Run
`node mosqueinfosite/provision-owner.mjs` from `backend`, execute its printed
SQL once, and securely save the one-time owner code. Use the mosque frontend's
`/control` to provision clients and rotate credentials thereafter.

The original single-mosque endpoint remains available for migration:
- `GET /api/site-config` — read mosque site settings; requires `Authorization: Bearer <MOSQUE_BACKEND_TOKEN>`.
- `PUT /api/site-config` — replace mosque site settings; requires the same bearer token and a valid site-config JSON body.

The integrated backend saves settings in PostgreSQL under `mosque_site_config`. Before the first save, it reads `backend/mosqueinfosite/site-config.json` (or `MOSQUE_CONFIG_FILE`) as a read-only initial value. To retain an existing customized file on an ephemeral deployment, export it before redeploying and PUT it to the new endpoint after deployment; do not overwrite existing database settings inadvertently. Set `MOSQUE_BACKEND_TOKEN` in the backend host environment. Do not expose the token in public browser code.

### MW social posts
- `GET /api/social-posts` — return the latest cached Instagram posts (or fallback cards).
- `POST /api/admin/sync-social-posts` — refresh the cached posts; requires `Authorization: Bearer <SOCIAL_SYNC_TOKEN>`.
- `/uploads/social/*` — serve cached post images.

Configure `INSTAGRAM_GRAPH_API_VERSION`, `INSTAGRAM_USER_ID`, `INSTAGRAM_ACCESS_TOKEN`, `SOCIAL_SYNC_TOKEN`, and Cloudinary credentials in the backend environment. Posts are stored in PostgreSQL and images in Cloudinary; run a sync after migration to replace the old local cache. Set `PUBLIC_API_ORIGIN` to this API's public origin for the fallback image. Keep all tokens server-side.

### LVM frontend
- `GET` or `HEAD /lvm` (and paths below `/lvm`) — redirect to the deployed LVM frontend.

The redirect target defaults to `https://lvm-psi.vercel.app/`. Set `LVM_FRONTEND_URL` to change it; it must be an HTTPS URL without credentials, query, or fragment. The existing API root (`/`) remains the server status endpoint.

### InfoSiteMRSM tenant API

The InfoSiteMRSM frontend uses the deployed API base
`https://gapim.onrender.com/infositemrsm/`. The public value is configured in
the frontend's `api-config.js`; never put database credentials or JWT secrets
there. Add the deployed frontend's origin to `ALLOWED_ORIGINS`.

- `POST /infositemrsm/api/auth-code` - Exchange a client access code for a
  signed bearer token.
- `GET /infositemrsm/api/session` - Validate the bearer token and tenant.
- `GET /infositemrsm/api/data` - Read the authenticated tenant's feed.
- `PUT /infositemrsm/api/data` (or `POST`) - Replace the authenticated
  tenant's feed.

A new tenant database starts with an empty feed. Export the existing feed from
the legacy service and import it into the `mrsm` tenant using the authenticated
`PUT /infositemrsm/api/data` route; a database change does not copy it
automatically. The old `/infositemrsm/lgk` and `/api/infositemrsm/lgk` routes
are no longer mounted.

### Legacy JSON settings storage

The `json_documents` table remains for legacy settings data, but its former
`/infositemrsm` and `/api/infositemrsm/lgk` routes are no longer mounted. A new
tenant feed starts empty. Export the old JSON from the legacy service and
manually import it through the authenticated InfoSiteMRSM tenant API above.

### Webhooks
- `POST /github/webhooks/` - GitHub webhook handler for issues and ping events

## Bugs?
Bugs? Any ideas for improvements? Feedback?
Tell us on:
1. 231046@langkawi.mrsm.edu.my
2. [Contact Page](https://contact-mozzabot.vercel.app)

## Credits
Credits:
1. Ali Mozzabot I... Team Principal...          Developer...      [Github](https://github.com/RaspberryPiNArduinoUser)
2. Eiko...             Right Hand Man(RHM)...     Graphic Designer...       [Github](https://github.com/zhafryanir)

## Notes

To do list:
1. Security: [resource](https://www.youtube.com/watch?v=FsB_nRGdeLs)
