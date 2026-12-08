(() => {
  const form = document.getElementById("feedbackForm");
  if (!form) return;

  const config = window.IKU_FEEDBACK_CONFIG || {};
  const button = document.getElementById("submitFeedback");
  const status = document.getElementById("formStatus");
  const turnstileContainer = document.getElementById("turnstileContainer");
  const apiUrl = typeof config.apiUrl === "string" ? config.apiUrl.trim() : "";
  const siteKey = typeof config.turnstileSiteKey === "string" ? config.turnstileSiteKey.trim() : "";
  const configured = /^https:\/\//.test(apiUrl) && !apiUrl.includes("YOUR-WORKER") && /^[0-9A-Za-z_-]{10,}$/.test(siteKey);

  let turnstileToken = "";
  let widgetId = null;

  function setStatus(message, type = "") {
    status.textContent = message;
    status.className = "form-status" + (type ? " is-" + type : "");
  }

  if (!configured) {
    setStatus("The submission service is being prepared. Please check back later.");
    return;
  }

  button.disabled = true;
  button.textContent = "Loading spam protection…";

  function enableWhenVerified() {
    button.disabled = false;
    button.textContent = "Send Feedback";
  }

  function renderTurnstile() {
    if (!window.turnstile || widgetId !== null) return;
    widgetId = window.turnstile.render(turnstileContainer, {
      sitekey: siteKey,
      callback(token) {
        turnstileToken = token;
        enableWhenVerified();
        setStatus("Spam protection verified. Your message is ready to send.");
      },
      "expired-callback"() {
        turnstileToken = "";
        button.disabled = true;
        button.textContent = "Complete spam protection";
        setStatus("Please complete the spam protection check again.");
      },
      "error-callback"() {
        turnstileToken = "";
        button.disabled = true;
        setStatus("Spam protection could not load. Please refresh and try again.", "error");
      }
    });
  }

  window.onTurnstileLoad = renderTurnstile;
  const turnstileScript = document.createElement("script");
  turnstileScript.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit";
  turnstileScript.async = true;
  turnstileScript.defer = true;
  turnstileScript.onerror = () => setStatus("Spam protection could not be loaded. Please try again later.", "error");
  document.head.appendChild(turnstileScript);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!turnstileToken || button.disabled) {
      setStatus("Please complete the spam protection check first.", "error");
      return;
    }

    const payload = {
      category: form.elements.category.value,
      subject: form.elements.subject.value.trim(),
      message: form.elements.message.value.trim(),
      contact: form.elements.contact.value.trim(),
      turnstileToken
    };

    if (payload.subject.length < 5 || payload.message.length < 20) {
      setStatus("Please check the subject and message length.", "error");
      return;
    }

    button.disabled = true;
    button.textContent = "Sending…";
    setStatus("Sending your feedback…");

    try {
      const response = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Your message could not be submitted.");
      form.reset();
      turnstileToken = "";
      if (window.turnstile && widgetId !== null) window.turnstile.reset(widgetId);
      button.disabled = true;
      button.textContent = "Complete spam protection";
      setStatus("Thank you! Your feedback has been received.", "success");
    } catch (error) {
      button.disabled = true;
      button.textContent = "Complete spam protection";
      setStatus(error.message || "Something went wrong. Please try again.", "error");
      turnstileToken = "";
      if (window.turnstile && widgetId !== null) window.turnstile.reset(widgetId);
    }
  });
})();