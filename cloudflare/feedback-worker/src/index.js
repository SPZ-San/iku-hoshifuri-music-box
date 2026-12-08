const ALLOWED_CATEGORIES = new Set(["suggestion", "bug", "correction", "other"]);
const MAX_BODY_BYTES = 16_384;

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin"
    }
  });
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export default {
  async fetch(request, env) {
    const allowedOrigin = env.ALLOWED_ORIGIN;
    const origin = request.headers.get("Origin") || "";
    if (!allowedOrigin || origin !== allowedOrigin) {
      return new Response("Forbidden", { status: 403 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": allowedOrigin,
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "86400",
          "Vary": "Origin"
        }
      });
    }

    const url = new URL(request.url);
    if (url.pathname !== "/api/feedback" || request.method !== "POST") {
      return json({ error: "Not found." }, 404, allowedOrigin);
    }
    if (!env.DB || !env.TURNSTILE_SECRET_KEY || !env.IP_HASH_SECRET) {
      return json({ error: "The feedback service is not configured." }, 503, allowedOrigin);
    }

    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    if (declaredLength > MAX_BODY_BYTES) return json({ error: "Request is too large." }, 413, allowedOrigin);

    let body;
    try {
      const rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
        return json({ error: "Request is too large." }, 413, allowedOrigin);
      }
      body = JSON.parse(rawBody);
    } catch {
      return json({ error: "Invalid request." }, 400, allowedOrigin);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "Invalid request." }, 400, allowedOrigin);
    }

    const category = cleanText(body.category, 20);
    const subject = cleanText(body.subject, 100);
    const message = cleanText(body.message, 2000);
    const contact = cleanText(body.contact, 120);
    const turnstileToken = cleanText(body.turnstileToken, 2048);

    if (!ALLOWED_CATEGORIES.has(category) || subject.length < 5 || message.length < 20 || !turnstileToken) {
      return json({ error: "Please complete all required fields correctly." }, 400, allowedOrigin);
    }

    const formData = new FormData();
    formData.append("secret", env.TURNSTILE_SECRET_KEY);
    formData.append("response", turnstileToken);
    const verification = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: formData
    });
    if (!verification.ok) {
      console.error("Turnstile Siteverify returned a non-2xx response.", {
        status: verification.status,
        statusText: verification.statusText
      });
      return json({ error: "Spam protection could not be verified." }, 502, allowedOrigin);
    }
    const verificationResult = await verification.json();
    if (!verificationResult.success || verificationResult.hostname !== new URL(allowedOrigin).hostname) {
      return json({ error: "Spam protection verification failed. Please try again." }, 403, allowedOrigin);
    }

    const ipAddress = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipHash = await sha256(env.IP_HASH_SECRET + ":" + ipAddress);
    const recent = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM feedback_submissions WHERE ip_hash = ? AND created_at >= datetime('now', '-10 minutes')"
    ).bind(ipHash).first();

    if ((recent?.total || 0) >= 3) {
      return json({ error: "Too many submissions. Please wait a few minutes before trying again." }, 429, allowedOrigin);
    }

    const id = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO feedback_submissions (id, category, subject, message, contact, status, ip_hash) VALUES (?, ?, ?, ?, ?, 'new', ?)"
    ).bind(id, category, subject, message, contact || null, ipHash).run();

    return json({ ok: true, id }, 201, allowedOrigin);
  }
};