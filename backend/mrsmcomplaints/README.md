# MRSM Online complaint API

This module is mounted by GAPIM at `/mrsmcomplaints/api`. It stores validated
complaint JSON in the existing Neon Postgres database and uses the existing
Cloudinary dependencies for report/resolution evidence.

## Environment

- `DATABASE_URL` (or the existing GAPIM Postgres variables)
- `JWT_SECRET` or `MRSM_COMPLAINT_JWT_SECRET`, at least 32 characters
- `CLOUDINARY_URL`, or all of `CLOUDINARY_CLOUD_NAME`,
  `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`
- `MRSM_COMPLAINT_MAX_UPLOAD_BYTES`, optional; default 8 MiB
- `MRSM_COMPLAINT_CLOUDINARY_FOLDER`, optional

The integrated API allows browser requests from any origin, including `https://sa-mrsm.vercel.app`. Authentication is still required for protected endpoints.

GAPIM startup runs both files in `database/migrations`. To bootstrap admin
access, run:

```sh
node mrsmcomplaints/scripts/provision-admin.mjs
```

Execute the printed `INSERT` against the GAPIM database and save the one-time
code securely. The API never returns or stores that bootstrap code in plaintext.

## Public and protected data

Public responses deliberately select a whitelisted JSON shape. Reporter
credential values live in `mrsm_complaint_private` and are available only from
the authenticated admin route. Staff and admin access codes are bcrypt hashes;
sessions are signed JWTs with independently versioned role records.

No delete endpoint exists for complaints. Complaint events and operational audit
rows have database triggers blocking update, delete, and truncate.
