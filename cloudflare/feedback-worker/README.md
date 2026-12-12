# Iku Music Box Feedback Worker

This Cloudflare Worker handles public feedback, the private admin dashboard API, and the Audio Archive API. It is separate from the schedule-refresh Worker.

## Cloudflare resources

- D1 database: `iku-music-box-feedback` (binding: `DB`).
- Private R2 bucket: `iku-music-box-audio` (binding: `AUDIO_BUCKET`). Do not enable public bucket access.
- Turnstile widget configured for the website hostname `spz-san.github.io`.
- Worker name: `iku-music-box-feedback`.

The expected non-secret configuration is shown in `wrangler.toml.example`. Replace the D1 database ID in a local Wrangler configuration; never commit local credentials or secrets.

## Database setup and migrations

For a **new D1 database**, apply the complete schema:

```sh
npx wrangler d1 execute iku-music-box-feedback --remote --file=./schema.sql
```

For an **existing database created before the two-state audio publishing workflow**, first take a backup/export and review `audio-publishing-migration.sql`. Run that migration exactly once in the existing D1 database before deploying the Worker version that expects `is_ready` and `is_published`. Do not run the legacy migration on a fresh database or a database that already has the new schema. The migration preserves existing audio metadata, maps the old readiness flag to `is_ready`, and initializes `is_published` to false.

The migration changes the audio metadata table only; it does not move or delete audio objects in R2.

## Worker secrets

Set these as Worker secrets, not regular public variables:

- `TURNSTILE_SECRET_KEY`: Turnstile server-side secret.
- `IP_HASH_SECRET`: long, random secret used to key network-identifier hashes.
- `ADMIN_PASSWORD`: unique admin password.
- `ADMIN_SESSION_SECRET`: separate random signing secret of at least 32 bytes.

The frontend may contain the Turnstile **site key**, but must never contain any of the secrets above, Cloudflare API tokens, or database credentials.

## API behavior

### Public feedback

- `POST /api/feedback` accepts suggestion, bug, correction, or other submissions.
- Turnstile is verified server-side and the returned hostname must match `ALLOWED_ORIGIN`.
- Submissions are limited to three per keyed IP hash in a rolling ten-minute window. The count check and insert are performed in one conditional D1 statement.
- The raw client IP is not stored; only a keyed SHA-256 hash is stored for rate limiting.
- The request body is bounded while it is read (16 KiB maximum).

### Admin dashboard

Open `https://spz-san.github.io/iku-hoshifuri-music-box/admin.html` after the GitHub Pages site has published the page. Admin login uses `ADMIN_PASSWORD`; the Worker issues signed bearer sessions that expire after eight hours. Failed logins are limited to five attempts per IP hash in 15 minutes.

Authenticated endpoints manage feedback and audio metadata. The browser stores the admin token in tab-scoped session storage. Sign out when finished; deleting feedback is permanent.

### Audio Archive

- Accepted upload extensions: MP3, M4A, AAC, WAV, OGG, and FLAC; maximum 100 MB.
- Files remain in the private R2 bucket. The Worker serves admin previews only after authentication.
- `is_ready` and `is_published` are separate states. Only ready items can be published.
- Public endpoints list and stream only rows explicitly marked published. Audio is streamed through the Worker, including byte-range responses; the R2 bucket itself stays private.
- Unpublishing hides an item from the public archive without deleting its R2 object. Deleting an item removes its R2 object and D1 metadata.

## Deployment verification

A deployment marked **Ready** confirms that Cloudflare accepted a deployment; it does not by itself prove that D1, R2, Turnstile, secrets, or schema migrations are correctly configured. Verify the Worker bindings, secret names, D1 schema, Turnstile hostname, and runtime logs in the Cloudflare dashboard after deployment.

Do not record secret values, user feedback, or raw network identifiers in documentation or logs.
