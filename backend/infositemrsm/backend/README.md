# Backend starter

This folder contains the tenant API contract and standalone Vercel handlers for
the static signage frontend. It uses Neon Postgres, Node.js, `pg`, bcrypt, and
HS256 JWTs. The GAPIM deployment runs on Render using the existing Express
server, not these Vercel handlers.

For the GAPIM deployment on Render, the existing Express server mounts the
tenant-authenticated routes from `../routes.js` under
`/infositemrsm/api/auth-code`, `/infositemrsm/api/session`, and
`/infositemrsm/api/data`. The legacy `/infositemrsm/lgk` routes remain in
`../lgk/script.js` but are not registered. The parent backend initializes the
tenant schema on startup. Configure `DATABASE_URL`, `JWT_SECRET` (at least 32
characters), and `FRONTEND_ORIGINS` on the Render service.

## Configure and provision

Configure these variables on the existing GAPIM Render service:

- `DATABASE_URL` — the PostgreSQL connection string used by the GAPIM service.
- `JWT_SECRET` — at least 32 random characters; keep it private.
- `FRONTEND_ORIGINS` — comma-separated exact frontend origins, including
  `https://infositemrsm.vercel.app` and any local development origin.

The server creates the tenant schema during startup. The frontend's public
`api-config.js` should contain:

```js
window.SIGNAGE_API_BASE = 'https://gapim.onrender.com/infositemrsm/';
```

To provision a client, run
`node scripts/provision-client.mjs mrsm /clients/mrsm/` from this folder. Run
the printed `INSERT` statement against the PostgreSQL database configured in
Render, then securely share the one-time access code with the display operator.
The database receives bcrypt hashes; do not put the code or database
credentials in frontend files.

The frontend API uses the following routes:

- `POST /infositemrsm/api/auth-code` — `{ "code": "..." }` returns
  `{ clientKey, folderPath, token }`; returns 401 for a wrong code.
- `GET /infositemrsm/api/session` — validates a bearer token and confirms the
  tenant remains present in `client_apps`.
- `GET /infositemrsm/api/data` — returns the authenticated tenant's feed.
- `PUT /infositemrsm/api/data` (or `POST`) — replaces the authenticated
  tenant's JSON feed.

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
base ending in `/infositemrsm/` (for example,
`http://localhost:8080/infositemrsm/`). Never commit `.env` or paste
`DATABASE_URL` / `JWT_SECRET` into frontend files.

## Existing feed migration

A new tenant database starts with an empty feed; data is not transferred
automatically from the legacy service. Export the existing JSON feed, provision
the `mrsm` client, authenticate through the frontend gateway, then submit it to
`PUT /infositemrsm/api/data` with the returned bearer token.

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
