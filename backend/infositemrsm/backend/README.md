# Backend starter

This folder contains the API contract, schema, and bootstrap scripts for the
static signage frontend. It uses PostgreSQL, Node.js, `pg`, bcrypt, and HS256
JWTs. The GAPIM deployment runs on Render using the existing Express routes;
the standalone Vercel handlers are only a local-development contract.

For the GAPIM deployment on Render, the existing Express server mounts the
tenant and owner routes from `../routes.js` under `/infositemrsm/api/`. The
parent backend applies both migrations on startup. Configure `DATABASE_URL`,
`JWT_SECRET` (at least 32 characters), and `FRONTEND_ORIGINS` on the Render
service.

## Configure and provision

Configure these variables on the existing GAPIM Render service:

- `DATABASE_URL` — the PostgreSQL connection string used by the GAPIM service.
- `JWT_SECRET` — at least 32 random characters; keep it private.
- `FRONTEND_ORIGINS` — comma-separated exact frontend origins, including
  `https://infositemrsm.vercel.app` and any local development origin.

The server creates the tenant and control-plane schemas during startup. The frontend's public
`api-config.js` should contain:

```js
window.SIGNAGE_API_BASE = 'https://gapim.onrender.com/infositemrsm/';
```

After the control-plane migration is deployed, run
`node scripts/provision-owner.mjs` once from this folder. Execute the printed
`INSERT` statement against the Render PostgreSQL database, then securely save
the one-time owner master code. Use `/control/` for subsequent master-code
rotations.

To provision a client outside the owner console, run
`node scripts/provision-client.mjs lgk /clients/lgk/` and execute its printed
`INSERT`. The database receives bcrypt hashes; never put plaintext codes or
database credentials in frontend files.

The integrated production API provides:

- `POST /infositemrsm/api/auth-code` — `{ "code": "..." }` returns
  a display-only `{ clientKey, folderPath, token }`.
- `POST /infositemrsm/api/manager/auth-code` — returns a tenant-scoped
  content-manager token using that tenant's client code.
- `POST /infositemrsm/api/admin/auth-code` — returns an owner token using the
  separate owner master code.
- `GET /infositemrsm/api/session` — validates tenant status and token version.
- `GET /infositemrsm/api/data` — returns the authenticated tenant's feed.
- `PUT` or `POST /infositemrsm/api/data` — replaces the authenticated
  manager's tenant feed; display tokens are read-only.
- `POST /infositemrsm/api/heartbeat` — records an anonymous display heartbeat.
- `/infositemrsm/api/admin/*` — owner-only registration, client listing,
  code rotation, suspension/restoration/termination, confirmed deletion,
  master-code rotation, and audit history.

Protected browser requests use `Authorization: Bearer <token>`. Sign-in
requests send the entered code over HTTPS and do not persist it. CORS allows
only origins listed in `FRONTEND_ORIGINS`; no cookie or database credential is
sent to the frontend. The feed table stores one JSON document per tenant,
matching the current MRSM editor's existing read/write contract. Every query
is scoped using the client key verified from the signed token.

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
the `lgk` client, authenticate through the frontend gateway, then submit it to
`PUT /infositemrsm/api/data` with the returned bearer token.

## Control plane and telemetry

Migration `002_control_plane.sql` is repeatable and adds token-version
revocation, lifecycle status, owner credentials, anonymous device heartbeats,
and append-only audit history. Display codes also sign in tenant managers, who
can edit only that client's feed. Owner tokens alone can manage client
lifecycle. Status changes and credential rotations invalidate existing tokens
immediately.

The owner console reports only the number of random browser-install IDs seen
within five minutes. It does not store device names, user agents, or IP
addresses. Audit records omit credentials and feed payloads, survive permanent
client deletion, and are retained indefinitely. The one-time client and owner
codes are never stored in plaintext.

## Tenant and page security

`client_apps.access_code` contains a bcrypt hash. Authentication compares
against the stored hashes; plaintext codes are never stored. Tenant feed
records reference `client_apps(client_key)` with `ON DELETE CASCADE`.

The static frontend guard is only a usability check and cannot make static
folders private. The API does enforce tenant isolation. If client HTML/CSS/JS
must also be inaccessible by direct URL, deliver those files through an
authenticated server-side host or middleware in the frontend deployment.
Device heartbeats store only a random browser-install ID and timestamp. The
owner console displays counts for the last five minutes; device names, user
agents, and IP addresses are not included in telemetry or audit records.
