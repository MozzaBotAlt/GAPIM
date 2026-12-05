# QRAG artwork backend template

This is a current Express 5 + TypeScript backend starter for the QRAG frontend. It provides the exact routes used by the app, stores artwork metadata in PostgreSQL, and sends image uploads to Cloudinary. It is intentionally a separate project from the Next.js frontend.

For this GAPIM deployment, the template's artwork route contract and schema have been integrated into the parent `backend/index.js` server at `/api/artworks`. The template source remains a standalone reference; do not deploy it as a second backend unless you intentionally choose a separate-service deployment.

The package versions are pinned to the npm `latest` tags checked on 2026-12-05. Node.js 22 or newer is required. Render is a long-running Node server, so this template uses a reusable `pg` connection pool for PostgreSQL, including Neon.

## 1. Create your backend project

Copy the `backend-template` directory into a separate GitHub repository, for example `qrag-backend`. Do not deploy the template from the frontend repository as a separate Render service unless the repository root/build settings point to `backend-template`.

Locally:

```powershell
cd backend-template
npm install
Copy-Item .env.example .env
```

Create a Neon Postgres project (or use another Postgres provider). Copy its pooled connection string into `DATABASE_URL`; keep `sslmode=require` in the URL. Run the schema once against the chosen database:

```powershell
psql "$env:DATABASE_URL" -f sql/schema.sql
```

If `psql` is not installed, paste `sql/schema.sql` into the database provider's SQL editor. Create a Cloudinary account and fill in the cloud name, API key, and API secret from its dashboard. Generate a long random admin token, for example:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Put that token in the backend `.env` as `ADMIN_API_TOKEN`. Do not commit `.env` or send Cloudinary/database secrets to the frontend.

## 2. Run and check locally

```powershell
npm run dev
```

The server listens on port 3001 by default. `GET http://localhost:3001/health` checks both the server and database. Run `npm run typecheck` or `npm run build` to validate the backend.

## 3. Deploy on Render

Create a Render Web Service from the backend repository:

- Runtime: Node
- Build command: `npm ci && npm run build`
- Start command: `npm start`
- Add the environment variables from `.env.example` in the Render dashboard.
- Set `DATABASE_URL` to your database connection string and the three Cloudinary values to the account credentials.
- Use a long random `ADMIN_API_TOKEN`. Set the exact same value in the frontend's Vercel environment as `ART_BACKEND_ADMIN_TOKEN`.

Set `ART_BACKEND_URL` in the frontend to the deployed service base URL, such as `https://your-service.onrender.com`; the frontend adds `/api/artworks`. Redeploy the frontend after changing its environment variables. The browser only talks to the same-origin frontend proxy; no permissive CORS configuration is needed.

## API contract

| Method | Path | Authorization | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | none | Check server and Postgres connectivity |
| `GET` | `/api/artworks` | none | List up to 200 newest artwork records |
| `GET` | `/api/artworks?id=<uuid>` | none | Fetch one record (`barcode_id` query also accepted) |
| `POST` | `/api/artworks` | none | Create an artwork from multipart fields `title`, `description`, and `image` |
| `PUT` | `/api/artworks?id=<uuid>` | `x-admin-token` | Update `title` and/or `description`; optionally replace the `image` |

Artwork records include `barcode_id`, legacy `qr_id`, `title`, `description`, `artist`, `year`, `medium`, `image_url`, `image_public_id`, `accent`, `created_at`, and `updated_at`. There is no delete route because the frontend does not use one.

## Current dependencies

The backend template uses these pinned npm latest versions checked 2026-12-05:

- Express `5.3.0`
- PostgreSQL client `pg` `8.23.1`
- Cloudinary `2.11.0`
- Multer `2.5.0`
- Helmet `8.3.0`
- express-rate-limit `8.7.5`
- TypeScript `7.0.2`

Refresh exact version pins and regenerate `package-lock.json` with `npm install` when deliberately updating this template.
