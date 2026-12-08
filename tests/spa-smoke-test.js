// Automated browser regression coverage for the refactor branch.
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    page.on("pageerror", error => errors.push(error.message));
    // Inject a test-only external stylesheet into About to exercise the
    // external-link lifecycle without changing production page markup.
    await page.route("**/spa-style-probe.css", async route => {
      const response = await route.fetch();
      // Keep the destination stylesheet pending to test the second loading phase.
      await new Promise(resolve => setTimeout(resolve, 600));
      await route.fulfill({ response });
    });
    await page.route("**/about.html", async route => {
      const response = await route.fetch();
      // Hold the response briefly so the test can verify the current page
      // remains visible while the destination is being prepared.
      await new Promise(resolve => setTimeout(resolve, 600));
      const html = (await response.text()).replace(
        "</head>",
        '<link rel="stylesheet" href="/tests/fixtures/spa-style-probe.css">\n</head>'
      );
      await route.fulfill({ response, body: html });
    });
    await page.goto("http://127.0.0.1:4173/", { waitUntil: "domcontentloaded" });

    const nav = label => page.locator("header nav a").filter({ hasText: new RegExp("^" + label + "$", "i") }).first();
    const checkPage = async (label, titlePart) => {
      await nav(label).click();
      await page.waitForFunction(part => document.title.includes(part), titlePart);
      await page.locator("body main").waitFor();
      await page.waitForFunction(() => {
        const links = Array.from(document.querySelectorAll('link[rel~="stylesheet"][href*="assets/css/global.css"]'));
        return links.length === 1 && !links[0].disabled && Boolean(links[0].sheet);
      }, null, { timeout: 10000 });
      const state = await page.evaluate(() => ({
        title: document.title,
        navigationInstalled: Boolean(window.__ikuMusicBoxNavigation),
        activeStyles: Array.from(document.head.querySelectorAll('style, link[rel~="stylesheet"]')).filter(style => !style.disabled).length,
        disabledStyles: Array.from(document.head.querySelectorAll('style, link[rel~="stylesheet"]')).filter(style => style.disabled).length,
        bgmControls: document.querySelectorAll(".iku-bgm-controls").length,
        animationScripts: Array.from(document.scripts).filter(script => (script.src || "").split("?")[0].endsWith("/assets/js/animations.js")).length,
        globalCssLinks: Array.from(document.querySelectorAll('link[rel~="stylesheet"][href*="assets/css/global.css"]')).filter(link => !link.disabled && Boolean(link.sheet)).length,
        globalCssPosition: (() => {
          const link = document.querySelector('link[rel~="stylesheet"][href*="assets/css/global.css"]');
          return Boolean(
            link &&
            link.previousElementSibling?.matches('link[rel~="stylesheet"]') &&
            link.nextElementSibling?.matches('link[rel~="stylesheet"]')
          );
        })()
      }));
      if (state.globalCssLinks !== 1) throw new Error(label + " shared global stylesheet is missing, duplicated, disabled, or not loaded");
      if (!state.globalCssPosition) throw new Error(label + " shared stylesheet is no longer between the original page CSS blocks");
      if (!state.navigationInstalled) throw new Error("SPA navigation controller missing on " + label);
      if (state.activeStyles < 1) throw new Error("No active page styles on " + label);
      if (state.bgmControls !== 1) throw new Error("BGM controls duplicated or missing on " + label);
      if (state.animationScripts !== 1) throw new Error("Shared animation script duplicated or missing on " + label);
      return state;
    };

    await nav("About").click();
    await page.waitForTimeout(120);
    const previousPageStayedVisible = await page.evaluate(() => {
      const main = document.querySelector("body main");
      return Boolean(
        main &&
        main.isConnected &&
        getComputedStyle(main).display !== "none" &&
        document.title.includes("Iku Hoshifuri Music Box")
      );
    });
    const loadingIndicatorVisibleDuringHtml = await page.locator(".iku-navigation-progress.is-active").count();
    if (loadingIndicatorVisibleDuringHtml !== 1) throw new Error("Navigation loading indicator was not visible during delayed HTML loading");
    if (!previousPageStayedVisible) {
      throw new Error("Current page disappeared before the destination page was ready");
    }
    await page.waitForRequest(request => request.url().includes("spa-style-probe.css"));
    const pageStayedVisibleWhileCssLoaded = await page.evaluate(() => {
      const main = document.querySelector("body main");
      return Boolean(
        main &&
        main.isConnected &&
        getComputedStyle(main).display !== "none" &&
        document.title.includes("Iku Hoshifuri Music Box")
      );
    });
    const loadingIndicatorVisibleDuringCss = await page.locator(".iku-navigation-progress.is-active").count();
    if (loadingIndicatorVisibleDuringCss !== 1) throw new Error("Navigation loading indicator was not visible during delayed CSS loading");
    if (!pageStayedVisibleWhileCssLoaded) {
      throw new Error("Current page disappeared while destination CSS was loading");
    }
    await page.waitForFunction(() => document.title.includes("About"));
    await page.waitForFunction(() => !document.querySelector(".iku-navigation-progress.is-active"));

    await checkPage("About", "About");
    const aboutProbe = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--iku-spa-style-probe").trim());
    if (aboutProbe !== "loaded") throw new Error("External page stylesheet did not load on About");
    await checkPage("Schedule", "Schedule");
    const scheduleProbe = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--iku-spa-style-probe").trim());
    if (scheduleProbe) throw new Error("About external stylesheet leaked into Schedule");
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
    const cachedAboutProbe = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--iku-spa-style-probe").trim());
    if (cachedAboutProbe !== "loaded") throw new Error("Cached About external stylesheet was not reactivated");
    await checkPage("Archive", "Music Archive");
    if (errors.length) throw new Error("Browser errors: " + errors.join(" | "));
    console.log("SPA smoke test passed: current page stays visible during delayed HTML and CSS loading, desktop/mobile navigation, history, cached pages, external stylesheet load/isolation/reactivation, Archive player, BGM controls, and shared animation script.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
