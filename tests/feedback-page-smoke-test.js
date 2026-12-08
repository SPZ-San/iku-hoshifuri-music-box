const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const base = process.env.CANDIDATE_URL || "http://127.0.0.1:4173";
  const pages = ["index.html", "archive.html", "schedule.html", "about.html"];

  try {
    for (const path of pages) {
      const response = await page.goto(base + "/" + path, { waitUntil: "domcontentloaded" });
      if (!response || !response.ok()) throw new Error("Could not load " + path);
      const feedbackLink = page.locator('header nav a[href="feedback.html"]');
      if (await feedbackLink.count() !== 1) throw new Error("Feedback navigation link missing on " + path);
    }

    const response = await page.goto(base + "/feedback.html", { waitUntil: "domcontentloaded" });
    if (!response || !response.ok()) throw new Error("Feedback page did not load");
    if (await page.title() !== "Feedback & Report | Iku Hoshifuri Music Box") {
      throw new Error("Unexpected feedback page title");
    }

    for (const selector of [
      "#feedbackCategory", "#feedbackSubject", "#feedbackMessage",
      "#feedbackContact", "#submitFeedback", "#formStatus"
    ]) {
      if (await page.locator(selector).count() !== 1) throw new Error("Missing feedback control: " + selector);
    }

    const submit = page.locator("#submitFeedback");
    if (!(await submit.isDisabled())) throw new Error("Form must remain disabled until backend configuration is complete");

    const labels = await page.locator("label").allTextContents();
    if (!labels.some(text => text.includes("Contact (optional)"))) {
      throw new Error("Optional contact field label is missing");
    }

    const pageText = await page.locator("body").innerText();
    if (!pageText.includes("submit feedback anonymously") && !pageText.includes("leaving this blank")) {
      throw new Error("Anonymous submission explanation is missing");
    }

    console.log("Feedback page smoke test passed: navigation links, form fields, anonymous option, and safe unconfigured state.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});