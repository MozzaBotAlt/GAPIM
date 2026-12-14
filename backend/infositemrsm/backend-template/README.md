# Backend starter

This folder contains the tenant API contract and standalone Vercel handlers for
the static signage frontend. It uses Neon Postgres, Node.js, `pg`, bcrypt, and
HS256 JWTs. The GAPIM deployment runs on Render using the existing Express
server, not these Vercel handlers.

For the GAPIM deployment on Render, the existing Express server mounts the
tenant-authenticated routes from `../routes.js` at `/api/auth-code`,
`/api/session`, and `/api/data`. The legacy `/infositemrsm/lgk` routes remain
in `../lgk/script.js` but are not registered. The parent backend initializes
the tenant schema on startup. Configure `DATABASE_URL`, `JWT_SECRET` (at
least 32 characters), and `FRONTEND_ORIGINS` on the Render service.

## Configure and deploy

1. Create a Neon Postgres database and apply
   [`db/migrations/001_tenant_schema.sql`](db/migrations/001_tenant_schema.sql).
2. Set these environment variables on the backend deployment:
   - `DATABASE_URL` — Neon Postgres connection string (use the pooled connection
     string for Vercel Fluid compute).
   - `JWT_SECRET` — at least 32 random characters; keep it private.
   - `FRONTEND_ORIGINS` — comma-separated exact origins allowed to call the API,
     such as `https://your-site.vercel.app` and `http://localhost:3000`.
3. From this folder, install dependencies and deploy as a Vercel project:

   ```sh
   npm install
   npx vercel
   ```

4. Set the public backend origin in the frontend's root `api-config.js`:

   ```js
   window.SIGNAGE_API_BASE = 'https://your-backend.vercel.app';
   ```

   Redeploy the static frontend after changing this public API base.
5. Provision a client from this folder:

   ```sh
   node scripts/provision-client.mjs mrsm /clients/mrsm/
   ```

   Run the printed `INSERT` statement against Neon and securely share the
   one-time access code with the display operator. The code and initial admin
   password are printed once; the database receives only bcrypt hashes.

The frontend API uses the following routes:

- `POST /api/auth-code` — `{ "code": "..." }` returns `{ clientKey, folderPath,
  token }`; returns 401 for a wrong code.
- `GET /api/session` — validates a bearer token and confirms the tenant remains
  present in `client_apps`.
- `GET /api/data` — returns the authenticated tenant's feed.
- `PUT /api/data` (or `POST`) — replaces the authenticated tenant's JSON feed.

All browser requests use `Authorization: Bearer <token>`. CORS allows only
origins listed in `FRONTEND_ORIGINS`; no cookie or database credential is sent
to the frontend. The feed table stores one JSON document per tenant, matching
the current MRSM editor's existing read/write contract. Every query is scoped
using the client key verified from the signed token.

## Local testing

Copy `.env.example` to `.env`, set the three variables above, and run:

```sh
npm install
npx vercel dev
```

The frontend can be served separately from the repository root. Add its exact
local origin to `FRONTEND_ORIGINS` and set `api-config.js` to the local backend
origin. Never commit `.env` or paste `DATABASE_URL` / `JWT_SECRET` into
frontend files.

## Existing feed migration

For the GAPIM Render backend, the legacy `infositemrsm` JSON document is copied
to the `mrsm` tenant once when its first access code is used. If the previous
feed is hosted elsewhere, export its JSON, authenticate using the provisioned
`mrsm` access code, then submit it to `PUT /api/data` with the returned bearer
token.

## Tenant and page security

`client_apps.access_code` contains a bcrypt hash. Authentication compares
against the stored hashes; plaintext codes are never stored. Tenant feed
records reference `client_apps(client_key)` with `ON DELETE CASCADE`.

The static frontend guard is only a usability check and cannot make static
folders private. The API does enforce tenant isolation. If client HTML/CSS/JS
must also be inaccessible by direct URL, deliver those files through an
authenticated server-side host or middleware in the frontend deployment.
`admin_password_hash` is provisioned, but the starter does not yet expose a
separate admin-password login: existing admin edits require a valid client
signage token.
