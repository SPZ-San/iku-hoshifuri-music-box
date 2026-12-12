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
  const getStylesheets = doc => Array.from(doc.head.querySelectorAll('style, link[rel~="stylesheet"]'));
  const getFooter = doc => doc.body.querySelector("footer");

  let current = {
    path: currentPath(),
    main: document.body.querySelector("main"),
    footer: getFooter(document),
    stylesheets: getStylesheets(document),
    title: document.title,
    scrollY: window.scrollY,
    initialized: true
  };
  const pages = new Map([[current.path, current]]);

  // Lightweight top-edge progress indicator for SPA page transitions.
  const navigationProgress = document.createElement("div");
  navigationProgress.className = "iku-navigation-progress";
  navigationProgress.setAttribute("role", "progressbar");
  navigationProgress.setAttribute("aria-label", "Loading page");
  navigationProgress.setAttribute("aria-valuemin", "0");
  navigationProgress.setAttribute("aria-valuemax", "100");
  navigationProgress.setAttribute("aria-valuetext", "Loading");
  document.body.appendChild(navigationProgress);

  // Keep the YouTube mini-player styled even when SPA navigation disables
  // the Archive page stylesheet. The player itself persists across pages.
  const persistentMiniPlayerStyle = document.createElement("style");
  persistentMiniPlayerStyle.id = "iku-persistent-mini-player-style";
  persistentMiniPlayerStyle.textContent = `
    .player-video-shell{
      display:block;visibility:hidden;opacity:0;pointer-events:none;
      transform:translateY(24px) scale(.97);
      transition:opacity .28s ease,transform .36s cubic-bezier(.2,.75,.25,1),visibility 0s linear .36s;
      position:fixed;z-index:60;left:auto;top:auto;
      right:max(4%,calc((100% - 1120px)/2));bottom:104px;
      width:320px;border:1px solid rgba(241,139,200,.6);border-radius:16px;
      overflow:hidden;background:#090512;
      box-shadow:0 18px 55px rgba(5,3,14,.6),0 0 25px rgba(241,139,200,.12);
      touch-action:none
    }
    .player-video-shell.active{
      visibility:visible;opacity:1;pointer-events:auto;transform:translateY(0) scale(1);
      transition:opacity .28s ease,transform .36s cubic-bezier(.2,.75,.25,1),visibility 0s
    }
    .player-video-shell.hidden{
      visibility:hidden;opacity:0;pointer-events:none;transform:translateY(24px) scale(.97);
      transition:opacity .28s ease,transform .36s cubic-bezier(.2,.75,.25,1),visibility 0s linear .36s
    }
    .player-video-shell.dragging{transition:none!important;transform:none!important}
    /* The floating YouTube mini-player is only shown on the Archive page. */
    body.iku-non-archive-page #miniPlayerShell{
      display:none!important;
      visibility:hidden!important;
      opacity:0!important;
      pointer-events:none!important
    }
    .player-video-toolbar{
      height:34px;display:flex;align-items:center;justify-content:space-between;
      padding:0 9px;background:linear-gradient(90deg,#211735,#50306e 60%,#713b70);
      color:#f6eafa;font-size:11px;letter-spacing:.08em;cursor:grab;
      user-select:none;-webkit-user-select:none;touch-action:none
    }
    .player-video-toolbar:active{cursor:grabbing}
    .player-video-toolbar button{
      border:0;background:transparent;color:#fff;font-size:16px;
      cursor:pointer;padding:2px 6px
    }
    .player-video{width:320px;height:200px;background:#090512}
    .player-video iframe{display:block;width:100%;height:100%;border:0}
    @media(max-width:700px){
      .player-video-shell{right:4%;left:auto;bottom:150px;width:min(300px,92vw)}
      .player-video{width:100%;height:auto;aspect-ratio:16/9}
    }
    @media(prefers-reduced-motion:reduce){
      .player-video-shell{transition:none}
    }
  `;
  document.head.appendChild(persistentMiniPlayerStyle);

  function showNavigationProgress() {
    navigationProgress.classList.add("is-active");
  }

  function hideNavigationProgress() {
    navigationProgress.classList.remove("is-active");
  }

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

  async function prepareStyles(page) {
    // Load the target page's styles while the current page is still visible.
    // Prepared styles remain disabled until the page swap is ready.
    const pendingLoads = [];
    (page.stylesheets || []).forEach(stylesheet => {
      if (stylesheet.tagName === "LINK") {
        // Load external CSS without applying it to the currently visible page.
        // "not all" keeps it inactive while still allowing the browser to fetch it.
        if (!Object.prototype.hasOwnProperty.call(stylesheet, "__ikuOriginalMedia")) {
          stylesheet.__ikuOriginalMedia = stylesheet.getAttribute("media") || "";
        }
        stylesheet.media = "not all";
        stylesheet.disabled = false;

        if (!stylesheet.sheet) {
          const loaded = new Promise((resolve, reject) => {
            stylesheet.addEventListener("load", resolve, { once: true });
            stylesheet.addEventListener("error", () => {
              reject(new Error("Stylesheet failed to load: " + stylesheet.href));
            }, { once: true });
          });
          pendingLoads.push(loaded);
        }
      } else {
        stylesheet.disabled = true;
      }

      if (!stylesheet.isConnected) document.head.appendChild(stylesheet);
    });

    await Promise.all(pendingLoads);
  }

  function activateStyles(page) {
    // Switch styles only after the target page's styles are ready.
    pages.forEach(cachedPage => {
      if (cachedPage === page) return;
      (cachedPage.stylesheets || []).forEach(stylesheet => {
        stylesheet.disabled = true;
      });
    });

    (page.stylesheets || []).forEach(stylesheet => {
      if (stylesheet.tagName === "LINK" && Object.prototype.hasOwnProperty.call(stylesheet, "__ikuOriginalMedia")) {
        stylesheet.media = stylesheet.__ikuOriginalMedia;
      }
      stylesheet.disabled = false;
      if (!stylesheet.isConnected) document.head.appendChild(stylesheet);
    });
  }

  function storeCurrentPage() {
    current.scrollY = window.scrollY;
    if (current.main && current.main.isConnected) current.main.remove();
    if (current.footer && current.footer.isConnected) current.footer.remove();
    (current.stylesheets || []).forEach(stylesheet => { stylesheet.disabled = true; });
  }

  async function insertPage(page) {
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
    document.body.classList.toggle("iku-non-archive-page", page.path !== "archive.html");
    activateStyles(page);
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
      const scriptPath = src.split("?")[0];
      if (scriptPath.endsWith("navigation.js") || scriptPath.endsWith("assets/js/animations.js")) return;
      const code = source.textContent || "";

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

    showNavigationProgress();
    try {
    let target = pages.get(targetPath);
    if (!target) {
      try {
        const response = await fetch(url.pathname, { credentials: "same-origin" });
        if (!response.ok) throw new Error("Page request failed");
        const html = await response.text();
        const parsed = new DOMParser().parseFromString(html, "text/html");
        const main = parsed.body.querySelector("main");
        if (!main) throw new Error("Page content is missing");

        const stylesheets = getStylesheets(parsed).map(source => {
          const stylesheet = source.cloneNode(true);
          if (stylesheet.tagName === "LINK") {
            const href = source.getAttribute("href");
            if (href) stylesheet.href = new URL(href, url.href).href;
          }
          return stylesheet;
        });

        target = {
          path: targetPath,
          main: document.importNode(main, true),
          footer: getFooter(parsed) ? document.importNode(getFooter(parsed), true) : null,
          stylesheets,
          title: parsed.title,
          scrollY: 0,
          initialized: false,
          parsedBody: parsed.body
        };
        pages.set(targetPath, target);
      } catch (error) {
        // Keep the current page intact until the browser performs a full navigation.
        window.location.href = url.href;
        return false;
      }
    }

    try {
      // Do not remove the current page or change the URL until the destination
      // content and all of its external stylesheets are ready.
      await prepareStyles(target);
    } catch (error) {
      window.location.href = url.href;
      return false;
    }

    if (options.history !== false) {
      window.history.pushState({}, "", url.pathname + url.search + url.hash);
    }

    if (targetPath === "archive.html" && target.parsedBody) {
      importPersistentPlayer(target.parsedBody);
    }

    // The target is now ready: swap content and styles in one short commit phase.
    storeCurrentPage();
    try {
      await insertPage(target);
    } catch (error) {
      window.location.href = url.href;
      return false;
    }

    if (!target.initialized && target.parsedBody) {
      runPageScripts(target.parsedBody);
      target.initialized = true;
      delete target.parsedBody;
    }
    if (url.hash) requestAnimationFrame(() => document.querySelector(url.hash)?.scrollIntoView());
    return true;
    } finally {
      hideNavigationProgress();
    }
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
    function isMobileLayout() {
      return window.matchMedia && window.matchMedia("(max-width: 700px)").matches;
    }
    let headerToggle = null;
    let volumePanel = null;
    function updateHeaderBgmControl() {
      if (!headerToggle) return;
      const playing = !audio.paused && !muted;
      headerToggle.textContent = playing ? "♫ BGM On" : "♫ BGM Off";
      headerToggle.setAttribute("aria-pressed", String(playing));
      headerToggle.classList.toggle("is-playing", playing);
      headerToggle.title = playing ? "Turn background music off" : "Turn background music on";
    }
    function createHeaderBgmControl() {
      const nav = document.querySelector("header nav");
      if (!nav || nav.querySelector(".iku-bgm-controls")) return;
      const style = document.createElement("style");
      style.textContent = `
        header{position:relative;z-index:10002}
        header nav{position:relative;z-index:10002;overflow:visible}
        .iku-bgm-controls{position:relative;z-index:10002;display:inline-flex;align-items:center;gap:4px;margin-left:2px;flex-shrink:0;pointer-events:auto}
        .iku-bgm-controls button{font:inherit;color:#eadcf5;cursor:pointer}
        .iku-bgm-toggle,.iku-bgm-volume-trigger{min-height:20px;border:1px solid rgba(255,193,228,.32);border-radius:999px;background:rgba(255,255,255,.055);padding:2px 5px;font-size:10px;line-height:1.1;white-space:nowrap;transition:background .2s,border-color .2s,color .2s}
        .iku-bgm-toggle:hover,.iku-bgm-volume-trigger:hover,.iku-bgm-toggle.is-playing{color:#ffc1e4;border-color:rgba(255,193,228,.7);background:rgba(237,139,201,.12)}
        .iku-bgm-volume-panel{position:absolute;z-index:10004;right:0;top:calc(100% + 5px);width:120px;padding:7px 8px;border:1px solid rgba(255,193,228,.3);border-radius:9px;background:linear-gradient(145deg,rgba(42,25,66,.98),rgba(25,17,42,.98));box-shadow:0 8px 20px rgba(0,0,0,.35);display:none;pointer-events:none}
        .iku-bgm-volume-panel.is-open{display:block}
        .iku-bgm-volume-panel label{display:flex;justify-content:space-between;gap:6px;margin-bottom:5px;color:#eadcf5;font-size:9px}
        .iku-bgm-volume-panel.is-open{pointer-events:auto}
        .iku-bgm-volume-panel input{display:block;position:relative;z-index:2;width:100%;min-width:0;height:20px;margin:0;padding:0;appearance:auto;-webkit-appearance:slider-horizontal;accent-color:#ed8bc9;cursor:ew-resize;pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none}
        @media(max-width:700px){
          header nav{flex-wrap:wrap;justify-content:center;row-gap:7px}
          .iku-bgm-controls{gap:3px;margin-left:0}
          .iku-bgm-toggle,.iku-bgm-volume-trigger{min-height:18px;padding:2px 4px;font-size:9px}
          .iku-bgm-volume-panel{right:0}
        }
      `;
      document.head.appendChild(style);
      const wrap = document.createElement("div");
      wrap.className = "iku-bgm-controls";
      wrap.innerHTML = '<button type="button" class="iku-bgm-toggle" aria-pressed="false">♫ BGM Off</button><button type="button" class="iku-bgm-volume-trigger" aria-expanded="false" aria-label="BGM volume">◖))</button><div class="iku-bgm-volume-panel"><label><span>Volume</span><output>15%</output></label><input type="range" min="0" max="30" step="1" value="15" aria-label="Background music volume"></div>';
      nav.appendChild(wrap);
      headerToggle = wrap.querySelector(".iku-bgm-toggle");
      const volumeTrigger = wrap.querySelector(".iku-bgm-volume-trigger");
      volumePanel = wrap.querySelector(".iku-bgm-volume-panel");
      const volumeInput = volumePanel.querySelector("input");
      const volumeOutput = volumePanel.querySelector("output");
      let savedVolume = 15;
      try { savedVolume = Math.max(0, Math.min(30, Number(localStorage.getItem("ikuMusicBox.bgmVolume") ?? 15))); } catch (error) {}
      volumeInput.value = String(savedVolume);
      volumeOutput.value = savedVolume + "%";
      volumeInput.addEventListener("input", () => {
        const value = Math.max(0, Math.min(30, Number(volumeInput.value)));
        audio.volume = value / 100;
        volumeOutput.value = value + "%";
        try { localStorage.setItem("ikuMusicBox.bgmVolume", String(value)); } catch (error) {}
      });
      headerToggle.addEventListener("click", () => {
        const playing = !audio.paused && !muted;
        if (playing) setEnabled(false);
        else { if (muted) setMuted(false); setEnabled(true); }
        updateHeaderBgmControl();
      });
      volumeTrigger.addEventListener("click", event => {
        event.stopPropagation();
        const open = !volumePanel.classList.contains("is-open");
        volumePanel.classList.toggle("is-open", open);
        volumeTrigger.setAttribute("aria-expanded", String(open));
      });
      document.addEventListener("click", event => {
        if (!wrap.contains(event.target)) {
          volumePanel.classList.remove("is-open");
          volumeTrigger.setAttribute("aria-expanded", "false");
        }
      });
      updateHeaderBgmControl();
    }
    function showGesturePrompt() {
      if (gesturePrompt || !document.body || !isMobileLayout()) return;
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
        updateHeaderBgmControl();
      } catch (error) {
        waitingForGesture = true;
        showGesturePrompt();
        updateHeaderBgmControl();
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
    audio.addEventListener("playing", () => {
      hideGesturePrompt();
      updateHeaderBgmControl();
    });
    audio.addEventListener("pause", updateHeaderBgmControl);
    window.addEventListener("resize", () => {
      if (!isMobileLayout() && gesturePrompt) hideGesturePrompt();
      else if (isMobileLayout() && waitingForGesture) showGesturePrompt();
    });
    createHeaderBgmControl();
    audio.addEventListener("ended", () => {
      if (window.__ikuMusicBoxBgmArchiveControls) return;
      chooseTrack();
      if (enabled && !muted) attemptAutoplay();
      updateHeaderBgmControl();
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