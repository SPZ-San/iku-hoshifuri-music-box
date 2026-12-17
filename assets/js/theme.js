/* Iku Music Box theme switch — shared across public pages */
(() => {
  const key = "iku-music-box-theme";
  const root = document.documentElement;
  const body = document.body;
  let saved = "dark";
  try { saved = localStorage.getItem(key) || "dark"; } catch (_) {}
  const apply = theme => {
    const next = theme === "light" ? "light" : "dark";
    root.dataset.theme = next;
    body.dataset.theme = next;
    const button = document.querySelector(".theme-toggle");
    if (button) {
      const light = next === "light";
      button.innerHTML = light ? "☾ <span>Dark mode</span>" : "☀ <span>Light mode</span>";
      button.setAttribute("aria-label", light ? "Switch to dark mode" : "Switch to light mode");
      button.setAttribute("aria-pressed", String(light));
      button.title = light ? "Switch to dark mode" : "Switch to light mode";
    }
  };
  apply(saved);
  const button = document.querySelector(".theme-toggle");
  if (button) button.addEventListener("click", () => {
    const next = body.dataset.theme === "light" ? "dark" : "light";
    try { localStorage.setItem(key, next); } catch (_) {}
    apply(next);
  });
})();
