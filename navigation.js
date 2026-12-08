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
      if (src.split("?")[0].endsWith("navigation.js")) return;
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


  // Global background music starts on the landing page and persists across SPA navigation.
  (() => {
    const tracks = [
      "assets/audio/starry-night-couple-n.mp3.mp3",
      "assets/audio/kodomoi-inhale.mp3.mp3"
    ];
    let audio = document.getElementById("backgroundMusic");
    if (!audio) {
      audio = document.createElement("audio");
      audio.id = "backgroundMusic";
      audio.preload = "auto";
      audio.setAttribute("playsinline", "");
      audio.style.display = "none";
      document.body.appendChild(audio);
    }

    let muted = false;
    let enabled = true;
    let lastIndex = -1;
    try {
      muted = localStorage.getItem("ikuMusicBox.bgmMuted") === "true";
      const savedVolume = localStorage.getItem("ikuMusicBox.bgmVolume");
      audio.volume = savedVolume === null ? 0.15 : Math.max(0, Math.min(30, Number(savedVolume))) / 100;
    } catch (error) { audio.volume = 0.15; }
    enabled = !muted;
    audio.muted = muted;

    function chooseTrack() {
      let index = Math.floor(Math.random() * tracks.length);
      if (tracks.length > 1 && index === lastIndex) index = (index + 1) % tracks.length;
      lastIndex = index;
      audio.src = tracks[index];
      audio.load();
    }

    let waitingForGesture = false;
    let gesturePrompt = null;
    function hideGesturePrompt() {
      waitingForGesture = false;
      if (gesturePrompt) {
        gesturePrompt.remove();
        gesturePrompt = null;
      }
      ["pointerdown", "keydown", "touchstart", "click"].forEach(type => {
        document.removeEventListener(type, onFirstInteraction);
      });
    }
    function showGesturePrompt() {
      if (gesturePrompt || !document.body) return;
      gesturePrompt = document.createElement("button");
      gesturePrompt.type = "button";
      gesturePrompt.textContent = "♪ Tap to play BGM";
      gesturePrompt.setAttribute("aria-label", "Tap to start background music");
      Object.assign(gesturePrompt.style, {
        position: "fixed",
        right: "16px",
        bottom: "calc(220px + env(safe-area-inset-bottom, 0px))",
        zIndex: "9999",
        padding: "11px 16px",
        border: "1px solid rgba(255,255,255,.28)",
        borderRadius: "999px",
        background: "linear-gradient(135deg, #8b5cf6, #d946ef)",
        color: "#fff",
        fontFamily: "inherit",
        fontSize: "13px",
        fontWeight: "600",
        lineHeight: "1.2",
        boxShadow: "0 6px 22px rgba(80, 35, 130, .35)",
        cursor: "pointer"
      });
      gesturePrompt.addEventListener("click", event => { event.stopPropagation(); setEnabled(true); });
      document.body.appendChild(gesturePrompt);
    }
    async function attemptAutoplay() {
      if (!enabled || muted) return;
      if (!audio.src) chooseTrack();
      try {
        await audio.play();
        hideGesturePrompt();
      } catch (error) {
        waitingForGesture = true;
        showGesturePrompt();
      }
    }
    async function setEnabled(value, deferPlayback = false) {
      enabled = Boolean(value);
      if (!enabled) {
        audio.pause();
        hideGesturePrompt();
        return false;
      }
      if (!deferPlayback) await attemptAutoplay();
      return !audio.paused;
    }
    async function setMuted(value) {
      muted = Boolean(value);
      audio.muted = muted;
      try { localStorage.setItem("ikuMusicBox.bgmMuted", String(muted)); } catch (error) {}
      if (muted) {
        audio.pause();
        hideGesturePrompt();
      } else if (enabled) {
        await attemptAutoplay();
      }
      return muted;
    }
    window.__ikuMusicBoxBgm = {
      audio,
      get enabled() { return enabled; },
      get muted() { return muted; },
      setEnabled,
      setMuted
    };
    function onFirstInteraction() {
      if (!waitingForGesture || !enabled || muted) return;
      attemptAutoplay();
    }
    ["pointerdown", "keydown", "touchstart", "click"].forEach(type => {
      document.addEventListener(type, onFirstInteraction, { passive: true });
    });
    audio.addEventListener("playing", hideGesturePrompt);
    audio.addEventListener("ended", () => {
      if (window.__ikuMusicBoxBgmArchiveControls) return;
      chooseTrack();
      if (enabled && !muted) attemptAutoplay();
    });
    window.addEventListener("storage", event => {
      if (event.key === "ikuMusicBox.bgmMuted") {
        muted = event.newValue === "true";
        audio.muted = muted;
        if (muted) audio.pause();
        else if (enabled) attemptAutoplay();
      }
      if (event.key === "ikuMusicBox.bgmVolume" && event.newValue !== null) {
        audio.volume = Math.max(0, Math.min(30, Number(event.newValue))) / 100;
      }
    });
    attemptAutoplay();
  })();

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