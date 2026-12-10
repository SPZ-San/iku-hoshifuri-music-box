# Iku Music Box Feedback Worker

This Worker receives public feedback and stores it in Cloudflare D1. It is intentionally separate from the existing schedule-refresh Worker.

## Required Cloudflare resources

1. A D1 database named `iku-music-box-feedback`.
2. An R2 bucket named `iku-music-box-audio` for admin-managed audio files.
3. A Turnstile widget allowing the hostname `spz-san.github.io`.
4. A Worker deployment using the configuration in `wrangler.toml.example`.

## Setup

Run these commands from this directory after installing and authenticating Wrangler:

```sh
npx wrangler d1 create iku-music-box-feedback
```

Copy the returned database ID into a local `wrangler.toml` copied from `wrangler.toml.example`. Do not commit credentials or local secrets.

Create the R2 bucket in Cloudflare Dashboard → R2 → Create bucket, using the name `iku-music-box-audio`. The example Wrangler config includes the `AUDIO_BUCKET` binding.

Initialize the database (the schema adds the audio metadata table without deleting existing rows):

```sh
npx wrangler d1 execute iku-music-box-feedback --remote --file=./schema.sql
```

Set the Turnstile secret and a long random IP-hash secret:

```sh
npx wrangler secret put TURNSTILE_SECRET_KEY
npx wrangler secret put IP_HASH_SECRET
```

Deploy:

```sh
npx wrangler deploy
```

The Worker endpoint will be:

`https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/api/feedback`

## Frontend configuration

Update `assets/js/feedback-config.js` in the website repository:

- `apiUrl`: the Worker endpoint above.
- `turnstileSiteKey`: the public Turnstile site key (not the secret key).

The public page remains disabled until both values are configured. Never place `TURNSTILE_SECRET_KEY`, Cloudflare API tokens, or database credentials in frontend files.

## Audio archive

- Audio files are stored in the private R2 bucket; do not enable public access.
- Accepted formats: MP3, M4A, AAC, WAV, OGG, and FLAC, up to 100 MB per file.
- Upload, listing, preview, updates, and deletion require the same signed admin session as Feedback.
- The publication flag is only an internal preparation status. This phase does not expose audio files on the public website.

## Security and privacy notes

- The Worker accepts requests only from the configured website origin.
- Turnstile tokens are verified server-side with Cloudflare Siteverify.
- Submissions are limited to three per hashed network identifier in a ten-minute window.
- The raw client IP is not stored; only a keyed SHA-256 hash is stored for rate limiting.
- Contact information is optional.
- Submission content is not written to Worker logs.
- The public endpoint does not expose a read/list API. Admin access and authenticated report management will be implemented separately, preferably behind Cloudflare Access.

## Current status

This is the first implementation phase. The Worker is not deployed and the D1 database and Turnstile widget have not been provisioned yet. Do not configure the frontend with placeholder values.