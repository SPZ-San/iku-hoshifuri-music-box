/* Iku Music Box — persistent player navigation
   Keeps the Archive document's YouTube player alive while page content changes. */
(() => {
  if (window.__ikuMusicBoxNavigation) return;
  window.__ikuMusicBoxNavigation = true;

  const allowedPages = new Set(["index.html", "archive.html", "schedule.html", "about.html"]);
  const resolvePagePath = pathname => {
    const clean = pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
    const name = clean.split("/").pop();
    return allowedPages.has(name) ? name : (pathname.endsWith("/") ? "index.html" : null);
  };
  const normalizePath = pathname => resolvePagePath(pathname) || "index.html";
  const currentPath = () => normalizePath(window.location.pathname);
  const getStyle = doc => doc.head.querySelector("style");
  const getFooter = doc => doc.body.querySelector("footer");

  let archiveStyle = currentPath() === "archive.html" ? getStyle(document) : null;
  let current = {
    path: currentPath(),
    main: document.body.querySelector("main"),
    footer: getFooter(document),
    style: getStyle(document),
    title: document.title,
    scrollY: window.scrollY,
    initialized: true
  };
  const pages = new Map([[current.path, current]]);

  function setActiveNavigation(path) {
    document.querySelectorAll("header nav a").forEach(link => {
      const label = link.textContent.trim().toLowerCase();
      if (link.getAttribute("href") === "#" && label === "home") {
        link.setAttribute("href", "index.html");
      }
      let destination;
      try { destination = normalizePath(new URL(link.href, window.location.href).pathname); }
      catch { destination = ""; }
      link.classList.toggle("active", destination === path);
    });
  }

  function activateStyle(page) {
    // Archive CSS must only be active on the Archive page. Its broad selectors
    // (for example .section-heading) can otherwise override other page layouts.
    if (archiveStyle) archiveStyle.disabled = page.path !== "archive.html";

    if (page.style) {
      page.style.disabled = false;
      document.head.appendChild(page.style);
    }
  }

  function storeCurrentPage() {
    current.scrollY = window.scrollY;
    if (current.main && current.main.isConnected) current.main.remove();
    if (current.footer && current.footer.isConnected) current.footer.remove();
    if (current.style && current.style !== archiveStyle) current.style.disabled = true;
  }

  function insertPage(page) {
    const header = document.body.querySelector("header");
    if (page.main) {
      if (header) header.after(page.main);
      else document.body.prepend(page.main);
    }
    const player = document.querySelector(".music-player");
    if (page.footer) {
      if (player) document.body.insertBefore(page.footer, player);
      else document.body.appendChild(page.footer);
    }
    document.title = page.title || "Iku Hoshifuri Music Box";
    activateStyle(page);
    setActiveNavigation(page.path);
    current = page;
    requestAnimationFrame(() => window.scrollTo(0, page.scrollY || 0));
  }

  function importPersistentPlayer(parsedBody) {
    if (document.querySelector(".music-player")) return;
    const player = parsedBody.querySelector(".music-player");
    const miniPlayer = parsedBody.querySelector("#miniPlayerShell");
    const restoreButton = parsedBody.querySelector("#restorePlayerBar");
    if (player) document.body.appendChild(document.importNode(player, true));
    if (miniPlayer) document.body.appendChild(document.importNode(miniPlayer, true));
    if (restoreButton) document.body.appendChild(document.importNode(restoreButton, true));
  }

  function runPageScripts(parsedBody) {
    const scripts = Array.from(parsedBody.querySelectorAll("script"));
    scripts.forEach(source => {
      const src = source.getAttribute("src") || "";
      if (src.endsWith("navigation.js")) return;
      const code = source.textContent || "";
      // The constellation animation is already running in the persistent page shell.
      if (!src && code.includes("constellation-layer") && code.includes("const designs=")) return;

      const script = document.createElement("script");
      Array.from(source.attributes).forEach(attribute => {
        script.setAttribute(attribute.name, attribute.value);
      });
      if (!src && code.trim()) {
        // Page scripts use local state; isolate their declarations so pages can coexist.
        script.textContent = "(function(){\n" + code + "\n})();";
      }
      document.body.appendChild(script);
    });
  }

  async function navigate(path, options = {}) {
    const url = new URL(path, window.location.href);
    const targetPath = resolvePagePath(url.pathname);
    if (!targetPath) return false;
    if (targetPath === current.path) {
      if (url.hash) document.querySelector(url.hash)?.scrollIntoView({ behavior: "smooth" });
      return true;
    }

    if (options.history !== false) {
      window.history.pushState({}, "", url.pathname + url.search + url.hash);
    }

    storeCurrentPage();
    let target = pages.get(targetPath);
    if (!target) {
      try {
        const response = await fetch(url.pathname, { credentials: "same-origin" });
        if (!response.ok) throw new Error("Page request failed");
        const html = await response.text();
        const parsed = new DOMParser().parseFromString(html, "text/html");
        const main = parsed.body.querySelector("main");
        if (!main) throw new Error("Page content is missing");

        const styleSource = getStyle(parsed);
        const style = styleSource ? document.createElement("style") : null;
        if (style) style.textContent = styleSource.textContent;

        target = {
          path: targetPath,
          main: document.importNode(main, true),
          footer: getFooter(parsed) ? document.importNode(getFooter(parsed), true) : null,
          style,
          title: parsed.title,
          scrollY: 0,
          initialized: false,
          parsedBody: parsed.body
        };
        if (targetPath === "archive.html" && style) archiveStyle = style;
        pages.set(targetPath, target);
      } catch (error) {
        window.location.href = url.href;
        return false;
      }
    }

    if (targetPath === "archive.html" && target.parsedBody) {
      importPersistentPlayer(target.parsedBody);
    }

    insertPage(target);
    if (!target.initialized && target.parsedBody) {
      runPageScripts(target.parsedBody);
      target.initialized = true;
      delete target.parsedBody;
    }
    if (url.hash) requestAnimationFrame(() => document.querySelector(url.hash)?.scrollIntoView());
    return true;
  }

  document.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[href]");
    if (!link || link.target === "_blank" || link.hasAttribute("download") || link.dataset.noSpa !== undefined) return;
    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin || !resolvePagePath(url.pathname)) return;
    event.preventDefault();
    navigate(url.href);
  });

  window.addEventListener("popstate", () => navigate(window.location.href, { history: false }));
  setActiveNavigation(current.path);
})();