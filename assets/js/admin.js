(() => {
  const API = "https://iku-music-box-feedback.arilvergil777.workers.dev";
  const TOKEN_KEY = "ikuMusicBox.adminToken";
  const $ = id => document.getElementById(id);
  const loginPanel = $("loginPanel");
  const dashboard = $("dashboard");
  let token = sessionStorage.getItem(TOKEN_KEY) || "";
  let page = 1;
  let total = 0;
  let selectedId = "";
  const viewDetails = {
    audio: ["Audio Archive", "Upload, organize, preview, publish, and remove audio files. This module will be connected to Cloudflare R2 in a later phase."],
    video: ["Video Archive", "Manage video archive entries and their source links. This module will be added in a later phase."],
    library: ["Content Library", "Manage Songs, Performances, and Miscellaneous collections from one workspace. This module will be added in a later phase."],
    schedule: ["Schedule", "Review and manage schedule entries. Automated schedule refresh will remain separate from manual content management."]
  };

  function showView(view) {
    $("overviewView").hidden = view !== "overview";
    $("feedbackView").hidden = view !== "feedback";
    $("comingSoonView").hidden = !viewDetails[view];
    if (viewDetails[view]) {
      $("comingSoonTitle").textContent = viewDetails[view][0];
      $("comingSoonDescription").textContent = viewDetails[view][1];
    }
    document.querySelectorAll("[data-view]").forEach(button => {
      const active = button.dataset.view === view && button.classList.contains("admin-nav-item");
      button.classList.toggle("is-active", active);
      if (button.classList.contains("admin-nav-item")) {
        if (active) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      }
    });
    if (view === "feedback") loadFeedback();
    if (view === "feedback") $("detailPanel").hidden = true;
  }

  function setMessage(element, message, type = "") {
    element.textContent = message;
    element.className = "status" + (type ? " " + type : "");
  }

  async function api(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (token) headers.Authorization = "Bearer " + token;
    const response = await fetch(API + path, { ...options, headers, cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      signOut();
      throw new Error(data.error || "Your session has expired. Please sign in again.");
    }
    if (!response.ok) throw new Error(data.error || "The request could not be completed.");
    return data;
  }

  function signOut() {
    token = "";
    sessionStorage.removeItem(TOKEN_KEY);
    dashboard.hidden = true;
    loginPanel.hidden = false;
    $("adminPassword").value = "";
    $("detailPanel").hidden = true;
  }

  function formatDate(value) {
    const date = new Date(String(value).replace(" ", "T") + "Z");
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  function labelFor(value) {
    return String(value || "").split("_").map(part => part ? part[0].toUpperCase() + part.slice(1) : "").join(" ");
  }

  function renderRows(items) {
    const list = $("feedbackList");
    list.replaceChildren();
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No feedback found for these filters.";
      list.append(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "feedback-row";
      const main = document.createElement("span");
      const title = document.createElement("h3");
      title.textContent = item.subject;
      const meta = document.createElement("p");
      meta.textContent = labelFor(item.category) + " · " + item.id.slice(0, 8);
      main.append(title, meta);
      const side = document.createElement("span");
      side.className = "row-side";
      const badge = document.createElement("span");
      badge.className = "status-pill";
      badge.textContent = labelFor(item.status);
      const time = document.createElement("time");
      time.textContent = formatDate(item.created_at);
      side.append(badge, time);
      row.append(main, side);
      row.addEventListener("click", () => openDetail(item.id));
      list.append(row);
    }
  }

  async function loadFeedback() {
    setMessage($("dashboardStatus"), "Loading feedback…");
    const params = new URLSearchParams({
      status: $("statusFilter").value,
      category: $("categoryFilter").value,
      q: $("searchInput").value.trim(),
      page: String(page)
    });
    try {
      const data = await api("/api/admin/feedback?" + params.toString(), { method: "GET" });
      total = data.total || 0;
      renderRows(data.items || []);
      const counts = data.counts || {};
      $("totalCount").textContent = Object.values(counts).reduce((sum, value) => sum + Number(value || 0), 0);
      $("newCount").textContent = counts.new || 0;
      $("progressCount").textContent = counts.in_progress || 0;
      $("resolvedCount").textContent = counts.resolved || 0;
      $("resultCount").textContent = total + " message" + (total === 1 ? "" : "s");
      $("pageLabel").textContent = "Page " + page;
      $("previousPage").disabled = page <= 1;
      $("nextPage").disabled = page * 25 >= total;
      setMessage($("dashboardStatus"), "");
    } catch (error) {
      setMessage($("dashboardStatus"), error.message, "error");
    }
  }

  async function openDetail(id) {
    try {
      const data = await api("/api/admin/feedback/" + encodeURIComponent(id), { method: "GET" });
      const item = data.item;
      selectedId = item.id;
      $("detailTitle").textContent = item.subject;
      $("detailMeta").textContent = labelFor(item.category) + " · " + formatDate(item.created_at) + " · ID " + item.id;
      $("detailMessage").textContent = item.message;
      $("detailContact").textContent = item.contact ? "Contact: " + item.contact : "No contact details provided.";
      $("detailStatus").value = item.status;
      setMessage($("detailStatusMessage"), "");
      $("detailPanel").hidden = false;
      $("detailPanel").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      setMessage($("dashboardStatus"), error.message, "error");
    }
  }

  $("loginForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("loginButton");
    button.disabled = true;
    setMessage($("loginStatus"), "Signing in…");
    try {
      const response = await fetch(API + "/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: $("adminPassword").value }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Sign-in failed.");
      token = data.token;
      sessionStorage.setItem(TOKEN_KEY, token);
      $("adminPassword").value = "";
      loginPanel.hidden = true;
      dashboard.hidden = false;
      page = 1;
      showView("overview");
    } catch (error) {
      setMessage($("loginStatus"), error.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.querySelectorAll("[data-view]").forEach(button => {
    button.addEventListener("click", () => showView(button.dataset.view));
  });

  $("logoutButton").addEventListener("click", signOut);
  $("refreshButton").addEventListener("click", loadFeedback);
  $("statusFilter").addEventListener("change", () => { page = 1; loadFeedback(); });
  $("categoryFilter").addEventListener("change", () => { page = 1; loadFeedback(); });
  let searchTimer;
  $("searchInput").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { page = 1; loadFeedback(); }, 300);
  });
  $("previousPage").addEventListener("click", () => { if (page > 1) { page -= 1; loadFeedback(); } });
  $("nextPage").addEventListener("click", () => { if (page * 25 < total) { page += 1; loadFeedback(); } });
  $("closeDetail").addEventListener("click", () => { $("detailPanel").hidden = true; selectedId = ""; });
  $("saveStatus").addEventListener("click", async () => {
    if (!selectedId) return;
    const button = $("saveStatus");
    button.disabled = true;
    try {
      await api("/api/admin/feedback/" + encodeURIComponent(selectedId), {
        method: "PATCH",
        body: JSON.stringify({ status: $("detailStatus").value })
      });
      setMessage($("detailStatusMessage"), "Status updated.", "success");
      await loadFeedback();
      await openDetail(selectedId);
    } catch (error) {
      setMessage($("detailStatusMessage"), error.message, "error");
    } finally {
      button.disabled = false;
    }
  });
  $("deleteFeedback").addEventListener("click", async () => {
    if (!selectedId || !window.confirm("Delete this feedback permanently? This cannot be undone.")) return;
    const id = selectedId;
    const button = $("deleteFeedback");
    button.disabled = true;
    try {
      await api("/api/admin/feedback/" + encodeURIComponent(id), { method: "DELETE" });
      $("detailPanel").hidden = true;
      selectedId = "";
      await loadFeedback();
      setMessage($("dashboardStatus"), "Feedback deleted.", "success");
    } catch (error) {
      setMessage($("detailStatusMessage"), error.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  if (token) {
    api("/api/admin/session", { method: "GET" }).then(() => {
      loginPanel.hidden = true;
      dashboard.hidden = false;
      showView("overview");
    }).catch(() => {});
  }
})();
