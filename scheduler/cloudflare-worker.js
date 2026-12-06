const OWNER = "SPZ-San";
const REPO = "iku-hoshifuri-music-box";
const WORKFLOW = "update-schedule.yml";
const BRANCH = "main";
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
const HEADERS = (token) => ({
  "Accept": "application/vnd.github+json",
  "Authorization": `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "iku-music-box-schedule-trigger"
});

async function triggerSchedule(env) {
  if (!env.GITHUB_TOKEN) throw new Error("Missing GITHUB_TOKEN secret.");

  // Do not pile up duplicate dispatches while a scan is active.
  const runsResponse = await fetch(
    `${API}/actions/workflows/${WORKFLOW}/runs?per_page=100`,
    { headers: HEADERS(env.GITHUB_TOKEN) }
  );
  if (!runsResponse.ok) {
    throw new Error(`Could not inspect GitHub Actions: ${runsResponse.status} ${await runsResponse.text()}`);
  }
  const runs = await runsResponse.json();
  if ((runs.workflow_runs || []).some((run) => ["queued", "in_progress", "waiting", "requested", "pending"].includes(run.status))) {
    console.log("Schedule workflow is already queued or running; skipping this tick.");
    return;
  }

  const response = await fetch(
    `${API}/actions/workflows/${WORKFLOW}/dispatches`,
    {
      method: "POST",
      headers: { ...HEADERS(env.GITHUB_TOKEN), "Content-Type": "application/json" },
      body: JSON.stringify({ ref: BRANCH })
    }
  );
  if (response.status !== 204) {
    throw new Error(`Workflow dispatch failed: ${response.status} ${await response.text()}`);
  }
  console.log("Schedule workflow dispatched successfully.");
}

export default {
  async scheduled(_controller, env) {
    await triggerSchedule(env);
  },

  async fetch() {
    return new Response("Iku Music Box schedule trigger is active.", {
      headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
  }
};
