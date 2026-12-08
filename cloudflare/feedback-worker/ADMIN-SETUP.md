# Admin Feedback setup

The admin dashboard is a private, password-protected page served by GitHub Pages. Feedback data remains in D1 and is accessed only through the authenticated Feedback Worker API.

## Before enabling the dashboard

1. Deploy the updated Worker source from `cloudflare/feedback-worker/src/index.js` to the existing Worker `iku-music-box-feedback`.
2. Keep the existing `DB`, `ALLOWED_ORIGIN`, `IP_HASH_SECRET`, and `TURNSTILE_SECRET_KEY` settings unchanged.
3. Add two Worker secrets in **Settings → Variables and Secrets**:
   - `ADMIN_PASSWORD`: create a long, unique password and store it in a password manager.
   - `ADMIN_SESSION_SECRET`: create a separate, randomly generated secret of at least 32 bytes. Do not reuse the admin password or any other secret.
4. In the D1 database `iku-music-box-feedback`, run the updated `schema.sql`. Its `CREATE TABLE IF NOT EXISTS` statements preserve the existing feedback table and rows while adding the `admin_login_attempts` table and index.
5. Deploy the Worker after adding the secrets.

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
