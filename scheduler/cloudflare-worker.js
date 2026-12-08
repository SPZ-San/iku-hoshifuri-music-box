const OWNER = "SPZ-San";
const REPO = "iku-hoshifuri-music-box";
const WORKFLOW = "update-schedule.yml";
const BRANCH = "main";
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
const ACTIVE_STATUSES = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
const STALE_QUEUED_MS = 5 * 60 * 1000;
const STALE_RUNNING_MS = 20 * 60 * 1000;

const HEADERS = (token) => ({
  "Accept": "application/vnd.github+json",
  "Authorization": `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "iku-music-box-schedule-trigger"
});

async function githubRequest(url, token, init = {}) {
  const headers = { ...HEADERS(token), ...(init.headers || {}) };
  const response = await fetch(url, { ...init, headers });
  if (!response.ok) {
    const detail = await response.text();
    const hint = response.status === 401
      ? " GITHUB_TOKEN is invalid or expired."
      : response.status === 403
        ? " Check that GITHUB_TOKEN has Actions: Read and write permission and that the repository is within its scope."
        : "";
    throw new Error(`GitHub API ${response.status}: ${detail.slice(0, 700)}${hint}`);
  }
  return response;
}

async function inspectScheduleWorkflow(env) {
  if (!env.GITHUB_TOKEN) throw new Error("Missing GITHUB_TOKEN secret.");

  const [workflowResponse, runsResponse] = await Promise.all([
    githubRequest(`${API}/actions/workflows/${WORKFLOW}`, env.GITHUB_TOKEN),
    githubRequest(`${API}/actions/workflows/${WORKFLOW}/runs?branch=${BRANCH}&per_page=20`, env.GITHUB_TOKEN)
  ]);

  const workflow = await workflowResponse.json();
  const payload = await runsResponse.json();
  const runs = payload.workflow_runs || [];
  const activeRuns = runs.filter((run) => ACTIVE_STATUSES.has(run.status));

  return {
    workflow: { id: workflow.id, name: workflow.name, state: workflow.state },
    activeRuns: activeRuns.map((run) => ({
      id: run.id,
      event: run.event,
      status: run.status,
      createdAt: run.created_at,
      ageMs: Math.max(0, Date.now() - Date.parse(run.created_at)),
      url: run.html_url
    })),
    latestRuns: runs.slice(0, 5).map((run) => ({
      id: run.id,
      event: run.event,
      status: run.status,
      conclusion: run.conclusion,
      createdAt: run.created_at,
      updatedAt: run.updated_at,
      url: run.html_url
    }))
  };
}

async function triggerSchedule(env) {
  const status = await inspectScheduleWorkflow(env);

  if (status.workflow.state !== "active") {
    throw new Error(`Schedule workflow is not active (state: ${status.workflow.state}).`);
  }

  // Cancel runs that are clearly stuck. A queued run gets five minutes to start;
  // a running scan gets twenty minutes (the workflow job timeout is fifteen).
  const staleRuns = status.activeRuns.filter((run) =>
    (run.status === "queued" && run.ageMs > STALE_QUEUED_MS) ||
    (run.status === "in_progress" && run.ageMs > STALE_RUNNING_MS)
  );

  if (staleRuns.length) {
    for (const run of staleRuns) {
      console.warn("Cancelling stale schedule workflow run:", JSON.stringify(run));
      await githubRequest(
        API + "/actions/runs/" + run.id + "/cancel",
        env.GITHUB_TOKEN,
        { method: "POST" }
      );
    }
    // Let GitHub finish cancellation; the next one-minute Cron tick can dispatch.
    console.log("Stale run cancellation requested. Dispatch will be retried on the next Cron tick.");
    return;
  }

  if (status.activeRuns.length) {
    console.log("Schedule tick skipped; an existing workflow run is still within its allowed runtime:", JSON.stringify(status.activeRuns));
    return;
  }

  const response = await githubRequest(
    `${API}/actions/workflows/${WORKFLOW}/dispatches`,
    env.GITHUB_TOKEN,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ref: BRANCH })
    }
  );

  // GitHub workflow_dispatch returns HTTP 204 when accepted.
  if (response.status !== 204) {
    throw new Error(`Workflow dispatch returned unexpected status ${response.status}.`);
  }
  console.log("Schedule workflow dispatched successfully at", new Date().toISOString());
}

export default {
  async scheduled(controller, env) {
    const tickAt = new Date().toISOString();
    console.log("Cloudflare Cron tick received at", tickAt, "scheduled time:", controller?.scheduledTime ?? "unknown");
    try {
      await triggerSchedule(env);
    } catch (error) {
      console.error("Schedule trigger failed at", tickAt, error?.stack || error);
      throw error;
    }
  },

  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/status") {
      try {
        const status = await inspectScheduleWorkflow(env);
        return Response.json({
          ok: true,
          checkedAt: new Date().toISOString(),
          cron: "Expected every minute (* * * * *)",
          staleRunPolicy: { queuedCancellationAfterMinutes: 5, runningCancellationAfterMinutes: 20 },
          ...status
        }, {
          headers: { "Cache-Control": "no-store" }
        });
      } catch (error) {
        return Response.json({
          ok: false,
          checkedAt: new Date().toISOString(),
          error: error?.message || String(error)
        }, {
          status: 502,
          headers: { "Cache-Control": "no-store" }
        });
      }
    }

    return new Response("Iku Music Box schedule trigger is active. Check /status for GitHub connectivity.", {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
    });
  }
};
