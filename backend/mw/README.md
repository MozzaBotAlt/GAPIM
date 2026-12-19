# MW social-posts routes

The social-posts router is integrated into the main GAPIM Express server in `backend/index.js`.

- `GET /api/social-posts` returns up to three cached Instagram posts, or fallback cards if there is no manifest yet.
- `POST /api/admin/sync-social-posts` refreshes the cache. Send `Authorization: Bearer <SOCIAL_SYNC_TOKEN>`.
- `/uploads/social/fallback.svg` serves the fallback image; synced images are hosted by Cloudinary.

Set these backend environment variables:

- `INSTAGRAM_GRAPH_API_VERSION`: a Graph API version enabled for the Instagram account.
- `INSTAGRAM_USER_ID`: the Instagram professional account ID.
- `INSTAGRAM_ACCESS_TOKEN`: a long-lived token with permission to read account media.
- `SOCIAL_SYNC_TOKEN`: a random secret used only by the sync caller.
- Cloudinary credentials: `CLOUDINARY_URL` or `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`.
- `DATABASE_URL`: PostgreSQL stores the cached post metadata.
- `PUBLIC_API_ORIGIN`: public GAPIM origin used in image URLs; defaults to `https://gapim.onrender.com`.

Configure a scheduled POST to `/api/admin/sync-social-posts` to refresh the cache. Run a sync after upgrading to replace the old local cache. Do not expose the Graph API token or sync token to browser code.
