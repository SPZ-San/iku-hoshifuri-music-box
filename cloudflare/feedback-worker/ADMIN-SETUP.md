# Admin Feedback setup

The admin dashboard is a private, password-protected page served by GitHub Pages. Feedback data remains in D1 and is accessed only through the authenticated Feedback Worker API.

## Before enabling the dashboard

1. In the D1 database `iku-music-box-feedback`, run the updated `schema.sql`. Its `CREATE TABLE IF NOT EXISTS` statements preserve existing rows and add the audio metadata table and indexes.
2. Create a private R2 bucket named `iku-music-box-audio` in Cloudflare Dashboard → R2. Do not enable public access.
3. Keep the existing `DB`, `ALLOWED_ORIGIN`, `IP_HASH_SECRET`, and `TURNSTILE_SECRET_KEY` settings unchanged.
4. Add two Worker secrets in **Settings → Variables and Secrets**:
   - `ADMIN_PASSWORD`: create a long, unique password and store it in a password manager.
   - `ADMIN_SESSION_SECRET`: create a separate, randomly generated secret of at least 32 bytes. Do not reuse the admin password or any other secret.
5. Update the Worker configuration with the `AUDIO_BUCKET` R2 binding shown in `wrangler.toml.example`, then replace the Worker source with `cloudflare/feedback-worker/src/index.js` and deploy the Worker.

## Enable audio publishing

Before deploying the updated Worker, run `audio-publishing-migration.sql` once in the `iku-music-box-feedback` D1 Console. It preserves existing audio rows, transfers the former preparation flag into `is_ready`, resets `is_published` to false, and expands the collection constraint to include `Twitter Audio Post`. Then replace the Worker source with the latest `cloudflare/feedback-worker/src/index.js` from the repository and deploy it in Cloudflare Dashboard. The R2 bucket remains private; the Worker streams only rows explicitly marked Published. The public Music Archive displays these tracks in its Published Audio section.

## Open the dashboard

After the GitHub Pages update is published, open:

`https://spz-san.github.io/iku-hoshifuri-music-box/admin.html`

Sign in with the `ADMIN_PASSWORD` value. Sessions expire after 8 hours and are held in the current browser tab's session storage. Sign out when finished.

## Security notes

- Never add either admin secret to the GitHub repository or frontend files.
- The Worker requires the exact configured `ALLOWED_ORIGIN` and validates a signed, expiring bearer token for every admin data operation.
- Failed sign-in attempts are rate-limited to five attempts per IP hash in 15 minutes. Only a one-way IP hash is stored.
- Admin endpoints return no feedback data without a valid session.
- Deleting a feedback item is permanent.
- Audio uploads are limited to 100 MB. Previews are served only after validating the admin session.
- “Mark Ready” and “Published” are separate states. Only Ready items can be published. Unpublishing hides a track from the public archive without deleting its R2 object. Deleting an audio item permanently deletes its R2 object.
