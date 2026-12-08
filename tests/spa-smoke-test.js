// Automated browser regression coverage for the refactor branch.
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("http://127.0.0.1:4173/", { waitUntil: "domcontentloaded" });

    const nav = label => page.locator("header nav a").filter({ hasText: new RegExp("^" + label + "$", "i") }).first();
    const checkPage = async (label, titlePart) => {
      await nav(label).click();
      await page.waitForFunction(part => document.title.includes(part), titlePart);
      await page.locator("body main").waitFor();
      const state = await page.evaluate(() => ({
        title: document.title,
        navigationInstalled: Boolean(window.__ikuMusicBoxNavigation),
        activeStyles: Array.from(document.head.querySelectorAll("style")).filter(style => !style.disabled).length,
        disabledStyles: Array.from(document.head.querySelectorAll("style")).filter(style => style.disabled).length,
        bgmControls: document.querySelectorAll(".iku-bgm-controls").length,
        animationScripts: Array.from(document.scripts).filter(script => (script.src || "").split("?")[0].endsWith("/assets/js/animations.js")).length
      }));
      if (!state.navigationInstalled) throw new Error("SPA navigation controller missing on " + label);
      if (state.activeStyles < 1) throw new Error("No active page styles on " + label);
      if (state.bgmControls !== 1) throw new Error("BGM controls duplicated or missing on " + label);
      if (state.animationScripts !== 1) throw new Error("Shared animation script duplicated or missing on " + label);
      return state;
    };

    await checkPage("About", "About");
    await checkPage("Schedule", "Schedule");
    await checkPage("Archive", "Music Archive");
    const playerExists = await page.locator(".music-player").count();
    if (playerExists !== 1) throw new Error("Archive persistent music player was not imported exactly once");

    await checkPage("Home", "Iku Hoshifuri Music Box");
    await page.goBack();
    await page.waitForFunction(() => document.title.includes("Music Archive"));
    await page.goForward();
    await page.waitForFunction(() => document.title.includes("Iku Hoshifuri Music Box"));

    await page.setViewportSize({ width: 390, height: 844 });
    await checkPage("About", "About");
    await checkPage("Archive", "Music Archive");
    if (errors.length) throw new Error("Browser errors: " + errors.join(" | "));
    console.log("SPA smoke test passed: desktop navigation, cached pages, history, Archive player, BGM control persistence, shared animation script, and mobile navigation.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
