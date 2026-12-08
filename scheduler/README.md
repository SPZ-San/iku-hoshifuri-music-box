# Faster Schedule Updates (Cloudflare Worker)

This external scheduler triggers the existing GitHub Actions schedule workflow every minute. It does not replace the YouTube scanner or change the website's other pages.

## Why this is needed

GitHub Actions scheduled workflows have a minimum five-minute cron interval and can be delayed. The Cloudflare Worker uses a one-minute Cron Trigger to request a workflow dispatch. The Worker checks whether the schedule workflow is already queued or running so it does not intentionally stack duplicate scans. A queued run older than five minutes is normally cancelled; an in-progress run older than twenty minutes is also cancelled as a safeguard. GitHub may leave orphaned queued records that have zero jobs and an unchanged `updated_at` timestamp; these cannot be cancelled through the API (HTTP 409), so the Worker identifies and ignores them rather than allowing them to block new scans.

The Schedule page itself refreshes `data/schedule.json` every 15 seconds. Polling is single-flight (no overlapping requests) and unchanged data is not re-rendered. Once the workflow commits new data, an open Schedule page should pick it up on its next refresh.

## Setup

1. Create or sign in to a Cloudflare account and open **Workers & Pages**.
2. Create a Worker named `iku-music-box-schedule-trigger`.
3. Replace its starter code with the contents of [cloudflare-worker.js](./cloudflare-worker.js), then deploy it.
4. Open the Worker **Settings → Variables and Secrets** and add a secret named `GITHUB_TOKEN`.
5. Create a GitHub fine-grained personal access token for only `SPZ-San/iku-hoshifuri-music-box` with **Actions: Read and write** permission. Add that token as the `GITHUB_TOKEN` secret. Do not put the token in this file or commit it to GitHub.
6. In the Worker **Settings → Triggers → Cron Triggers**, add the expression:
   ```
   * * * * *
   ```
7. Save and wait for Cloudflare to propagate the Cron Trigger. Cloudflare notes that trigger changes can take several minutes (up to 15 minutes) to propagate.

The workflow job has a 15-minute timeout so an unusually slow or stuck scan cannot block future Worker dispatches indefinitely. The repository also includes `wrangler.toml` with the same one-minute cron configuration if you prefer deploying with Wrangler.

## Verify and diagnose

- Open the Worker root URL. It should return: `Iku Music Box schedule trigger is active. Check /status for GitHub connectivity.`
- Open the Worker URL followed by `/status`. A healthy response should contain `"ok": true`, workflow state `"active"`, and the latest GitHub Actions runs. A `502` response includes the GitHub API error; check the `GITHUB_TOKEN` scope/expiry if it mentions 401 or 403.
- In **Workers & Pages → iku-music-box-schedule-trigger → Logs**, look for `Cloudflare Cron tick received` once per minute and `Schedule workflow dispatched successfully` when no scan is active. If there are no Cron tick messages, check that the Cron Trigger `* * * * *` is actually saved on the deployed Worker.
- Check GitHub Actions → **Update PRISM Talent Schedules**. Runs triggered by this Worker should show the `workflow_dispatch` event.
- Confirm that `data/schedule.json` changes and the Schedule page reflects it.

The `/status` endpoint checks GitHub connectivity and workflow state. It also reports the age of active runs and the stale-run policy. A queued run older than five minutes is normally cancelled, then the next Cron tick retries dispatch; an in-progress run older than twenty minutes is cancelled. Orphaned queued records older than five minutes are listed separately as `orphanedRuns` and ignored only when GitHub confirms they have zero jobs and `updated_at` has not advanced beyond `created_at`. The Worker logs are the source of truth for Cron ticks.

## Expected timing and limitations

The trigger requests a scan every minute when no scan is queued or running. Actual update time also depends on GitHub Actions startup, the duration of scanning all configured YouTube channels, YouTube availability/API responses, and Pages data refresh. This is not a hard real-time guarantee.

If a scan takes longer than a minute, the Worker skips intervening ticks and triggers the next scan after the current one finishes. GitHub Actions also enforces a 15-minute job timeout as a final safeguard. The existing five-minute GitHub cron remains as a fallback.

A stream is marked LIVE only when YouTube provides a current LIVE signal or an `actualStartTime`; passing its scheduled start time alone does not prove that the broadcast has started.

## Security

- Keep `GITHUB_TOKEN` as a Cloudflare secret.
- Use a fine-grained token scoped only to this repository and the Actions permission described above.
- If the token is exposed, revoke it immediately and replace the Worker secret.
