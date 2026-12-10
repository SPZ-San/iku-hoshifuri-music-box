const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const base = process.env.CANDIDATE_URL || "http://127.0.0.1:4173";
  const api = "https://iku-music-box-feedback.arilvergil777.workers.dev";

  try {
    await page.route(api + "/api/admin/login", route => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ ok: true, token: "smoke-test-session", expiresIn: 28800 })
    }));
    await page.route(api + "/api/admin/audio", route => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ items: [], total: 0 })
    }));

    const response = await page.goto(base + "/admin.html", { waitUntil: "domcontentloaded" });
    if (!response || !response.ok()) throw new Error("Admin page did not load");
    if (await page.title() !== "Admin Dashboard | Iku Hoshifuri Music Box") throw new Error("Unexpected admin page title");
    if (await page.locator('meta[name="robots"][content="noindex, nofollow"]').count() !== 1) {
      throw new Error("Admin page must be excluded from search indexing");
    }
    for (const selector of ["#loginForm", "#adminPassword", "#dashboard", ".admin-nav", "#audioView",
      "#audioUploadForm", "#audioFile", "#audioTitle", "#audioArtist", "#audioCollection", "#audioList"]) {
      if (await page.locator(selector).count() !== 1) throw new Error("Missing admin control: " + selector);
    }

    await page.locator("#adminPassword").fill("smoke-test-password");
    await page.locator("#loginButton").click();
    await page.locator("#dashboard").waitFor({ state: "visible" });
    await page.locator('.admin-nav-item[data-view="audio"]').click();
    await page.locator("#audioView").waitFor({ state: "visible" });
    if (await page.locator("#audioCount").innerText() !== "0 files stored") {
      throw new Error("Audio archive empty state did not render");
    }
    if (!(await page.locator("#audioFile").evaluate(element => element.hasAttribute("required")))) {
      throw new Error("Audio file selection must be required");
    }
    console.log("Admin dashboard smoke test passed: private page, login flow, Audio Archive navigation, upload controls, and empty state.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
