const ALLOWED_CATEGORIES = new Set(["suggestion", "bug", "correction", "other"]);
const FEEDBACK_STATUSES = new Set(["new", "reviewed", "in_progress", "resolved", "dismissed"]);
const MAX_BODY_BYTES = 16_384;
const ADMIN_SESSION_SECONDS = 8 * 60 * 60;
const ADMIN_LOGIN_MAX_ATTEMPTS = 5;
const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const AUDIO_COLLECTIONS = new Set(["Songs", "Performances", "Miscellaneous", "Twitter Audio Post", "Other"]);
const AUDIO_EXTENSIONS = new Set(["mp3", "m4a", "aac", "wav", "ogg", "flac"]);
const AUDIO_CONTENT_TYPES = new Map([
  ["mp3", "audio/mpeg"],
  ["m4a", "audio/mp4"],
  ["aac", "audio/aac"],
  ["wav", "audio/wav"],
  ["ogg", "audio/ogg"],
  ["flac", "audio/flac"]
]);

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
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

function base64UrlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlDecode(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function hmac(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}

function safeEqual(left, right) {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

async function createAdminToken(secret) {
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_SECONDS
  })));
  const signature = base64UrlEncode(await hmac(payload, secret));
  return payload + "." + signature;
}

async function verifyAdminToken(token, secret) {
  if (typeof token !== "string" || token.length > 1024) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const expected = base64UrlEncode(await hmac(parts[0], secret));
  if (!safeEqual(parts[1], expected)) return false;
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
    const now = Math.floor(Date.now() / 1000);
    return Number.isInteger(payload.exp) && payload.exp > now && Number.isInteger(payload.iat) && payload.iat <= now + 60;
  } catch {
    return false;
  }
}

function adminConfigured(env) {
  return Boolean(env.ADMIN_PASSWORD && env.ADMIN_SESSION_SECRET && env.IP_HASH_SECRET && env.DB);
}

async function readJson(request, maxBytes = MAX_BODY_BYTES) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const body = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(body);
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    try { await reader.cancel(); } catch {}
    return null;
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}

async function authenticateAdmin(request, env) {
  if (!adminConfigured(env)) return { error: "The admin service is not configured.", status: 503 };
  const authorization = request.headers.get("Authorization") || "";
  const authParts = authorization.trim().split(" ");
  if (authParts.length !== 2 || authParts[0].toLowerCase() !== "bearer" || !(await verifyAdminToken(authParts[1], env.ADMIN_SESSION_SECRET))) {
    return { error: "Your admin session has expired. Please sign in again.", status: 401 };
  }
  return { ok: true };
}


async function handleAudioAdmin(request, env, url, origin) {
  if (!env.AUDIO_BUCKET) return json({ error: "Audio storage is not configured. Add the AUDIO_BUCKET R2 binding." }, 503, origin);
  const prefix = "/api/admin/audio";
  if (url.pathname === prefix && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT id, filename, title, artist, collection, content_type, size_bytes, is_ready, is_published, created_at, updated_at FROM audio_archive ORDER BY created_at DESC").all();
    return json({ items: (rows.results || []).map(item => ({ ...item, is_ready: item.is_ready === 1, is_published: item.is_published === 1 })), total: rows.results?.length || 0 }, 200, origin);
  }
  if (url.pathname === prefix && request.method === "POST") {
    const title = cleanText(url.searchParams.get("title"), 120);
    const artist = cleanText(url.searchParams.get("artist"), 100);
    const collection = cleanText(url.searchParams.get("collection"), 30);
    const filename = cleanText(url.searchParams.get("filename"), 180);
    const extension = filename.includes(".") ? filename.split(".").pop().toLowerCase() : "";
    const contentType = AUDIO_CONTENT_TYPES.get(extension) || "application/octet-stream";
    const size = Number(request.headers.get("Content-Length") || 0);
    if (!title || !filename || !AUDIO_COLLECTIONS.has(collection) || !AUDIO_EXTENSIONS.has(extension)) return json({ error: "Please provide a title, supported audio filename, and valid collection." }, 400, origin);
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_AUDIO_BYTES) return json({ error: "Audio file must be between 1 byte and 100 MB." }, 413, origin);
    if (!request.body) return json({ error: "Audio file is empty." }, 400, origin);
    const id = crypto.randomUUID();
    const objectKey = "audio/" + id + "." + extension;
    try {
      await env.AUDIO_BUCKET.put(objectKey, request.body, {
        httpMetadata: { contentType, contentDisposition: "inline; filename*=UTF-8''" + encodeURIComponent(filename) },
        customMetadata: { title, artist, collection, originalFilename: filename }
      });
      await env.DB.prepare("INSERT INTO audio_archive (id, object_key, filename, title, artist, collection, content_type, size_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, objectKey, filename, title, artist || null, collection, contentType, size).run();
      return json({ ok: true, id }, 201, origin);
    } catch (error) {
      await env.AUDIO_BUCKET.delete(objectKey).catch(() => {});
      console.error("Audio archive upload failed.", { message: error instanceof Error ? error.message : "Unknown error." });
      return json({ error: "The audio file could not be stored. Please try again." }, 500, origin);
    }
  }
  const match = url.pathname.match(/^\/api\/admin\/audio\/([0-9a-f-]{36})(?:\/(file))?$/i);
  if (!match) return json({ error: "Not found." }, 404, origin);
  const id = match[1];
  const item = await env.DB.prepare("SELECT * FROM audio_archive WHERE id = ?").bind(id).first();
  if (!item) return json({ error: "Audio file not found." }, 404, origin);
  if (match[2] === "file" && request.method === "GET") {
    const object = await env.AUDIO_BUCKET.get(item.object_key);
    if (!object) return json({ error: "Stored audio file is missing." }, 404, origin);
    return new Response(object.body, { status: 200, headers: {
      "Content-Type": item.content_type, "Content-Length": String(object.size), "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline; filename*=UTF-8''" + encodeURIComponent(item.filename),
      "Cache-Control": "private, no-store", "Access-Control-Allow-Origin": origin, "Vary": "Origin"
    }});
  }
  if (request.method === "PATCH") {
    const body = await readJson(request, 4096);
    if (!body) return json({ error: "Invalid update request." }, 400, origin);
    const title = body.title === undefined ? item.title : cleanText(body.title, 120);
    const artist = body.artist === undefined ? (item.artist || "") : cleanText(body.artist, 100);
    const collection = body.collection === undefined ? item.collection : cleanText(body.collection, 30);
    const isReady = body.is_ready === undefined ? item.is_ready : (body.is_ready === true ? 1 : body.is_ready === false ? 0 : -1);
    const isPublished = body.is_published === undefined ? item.is_published : (body.is_published === true ? 1 : body.is_published === false ? 0 : -1);
    if (!title || !AUDIO_COLLECTIONS.has(collection) || ![0, 1].includes(isReady) || ![0, 1].includes(isPublished) || (isPublished && !isReady)) return json({ error: "Audio must be marked ready before it can be published." }, 400, origin);
    await env.DB.prepare("UPDATE audio_archive SET title = ?, artist = ?, collection = ?, is_ready = ?, is_published = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(title, artist || null, collection, isReady, isPublished, id).run();
    return json({ ok: true }, 200, origin);
  }
  if (request.method === "DELETE") {
    await env.AUDIO_BUCKET.delete(item.object_key);
    await env.DB.prepare("DELETE FROM audio_archive WHERE id = ?").bind(id).run();
    return json({ ok: true }, 200, origin);
  }
  return json({ error: "Method not allowed." }, 405, origin);
}


async function handlePublicAudio(request, env, url, origin) {
  if (!env.DB || !env.AUDIO_BUCKET) return json({ error: "Public audio is not configured." }, 503, origin);
  if (url.pathname === "/api/public/audio" && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT id, title, artist, collection, content_type, size_bytes FROM audio_archive WHERE is_published = 1 ORDER BY created_at DESC").all();
    return json({ items: (rows.results || []).map(item => ({ ...item, file_url: "/api/public/audio/" + item.id + "/file" })), total: rows.results?.length || 0 }, 200, origin);
  }
  const match = url.pathname.match(/^\/api\/public\/audio\/([0-9a-f-]{36})\/file$/i);
  if (!match || request.method !== "GET") return json({ error: "Not found." }, 404, origin);
  const item = await env.DB.prepare("SELECT object_key, filename, content_type, size_bytes FROM audio_archive WHERE id = ? AND is_published = 1").bind(match[1]).first();
  if (!item) return json({ error: "Published audio not found." }, 404, origin);
  const rangeHeader = request.headers.get("Range");
  const headers = {
    "Content-Type": item.content_type || "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    "Content-Disposition": "inline; filename*=UTF-8''" + encodeURIComponent(item.filename),
    "Cache-Control": "public, max-age=300",
    "Access-Control-Allow-Origin": origin,
    "Vary": "Origin"
  };
  let object;
  let status = 200;
  if (rangeHeader) {
    const range = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
    if (!range) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": "bytes */" + item.size_bytes } });
    const start = range[1] ? Number(range[1]) : Math.max(0, item.size_bytes - Number(range[2] || 0));
    const end = range[2] && range[1] ? Math.min(item.size_bytes - 1, Number(range[2])) : item.size_bytes - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= item.size_bytes) {
      return new Response(null, { status: 416, headers: { ...headers, "Content-Range": "bytes */" + item.size_bytes } });
    }
    object = await env.AUDIO_BUCKET.get(item.object_key, { range: { offset: start, length: end - start + 1 } });
    if (!object) return json({ error: "Stored audio file is missing." }, 404, origin);
    status = 206;
    headers["Content-Range"] = "bytes " + start + "-" + end + "/" + item.size_bytes;
    headers["Content-Length"] = String(end - start + 1);
  } else {
    object = await env.AUDIO_BUCKET.get(item.object_key);
    if (!object) return json({ error: "Stored audio file is missing." }, 404, origin);
    headers["Content-Length"] = String(object.size);
  }
  return new Response(object.body, { status, headers });
}

async function handleAdmin(request, env, url, origin) {
  if (!adminConfigured(env)) return json({ error: "The admin service is not configured." }, 503, origin);

  if (url.pathname === "/api/admin/login" && request.method === "POST") {
    const ipAddress = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipHash = await sha256(env.IP_HASH_SECRET + ":" + ipAddress);
    const attempts = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM admin_login_attempts WHERE ip_hash = ? AND attempted_at >= datetime('now', '-15 minutes')"
    ).bind(ipHash).first();

    if ((attempts?.total || 0) >= ADMIN_LOGIN_MAX_ATTEMPTS) {
      return json({ error: "Too many sign-in attempts. Please wait 15 minutes before trying again." }, 429, origin);
    }

    const body = await readJson(request, 2048);
    const password = cleanText(body?.password, 256);
    if (!password || !safeEqual(password, env.ADMIN_PASSWORD)) {
      await env.DB.prepare("INSERT INTO admin_login_attempts (ip_hash) VALUES (?)").bind(ipHash).run();
      await env.DB.prepare("DELETE FROM admin_login_attempts WHERE attempted_at < datetime('now', '-1 day')").run();
      return json({ error: "The password is incorrect." }, 401, origin);
    }

    await env.DB.prepare("DELETE FROM admin_login_attempts WHERE ip_hash = ?").bind(ipHash).run();
    const token = await createAdminToken(env.ADMIN_SESSION_SECRET);
    return json({ ok: true, token, expiresIn: ADMIN_SESSION_SECONDS }, 200, origin);
  }

  const auth = await authenticateAdmin(request, env);
  if (!auth.ok) return json({ error: auth.error }, auth.status, origin);

  if (url.pathname.startsWith("/api/admin/audio")) return handleAudioAdmin(request, env, url, origin);

  if (url.pathname === "/api/admin/session" && request.method === "GET") {
    return json({ ok: true }, 200, origin);
  }

  if (url.pathname === "/api/admin/feedback" && request.method === "GET") {
    const status = cleanText(url.searchParams.get("status"), 20);
    const category = cleanText(url.searchParams.get("category"), 20);
    const search = cleanText(url.searchParams.get("q"), 100);
    const page = Math.max(1, Math.min(10000, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1));
    const limit = 25;
    const conditions = [];
    const values = [];

    if (status && status !== "all" && FEEDBACK_STATUSES.has(status)) {
      conditions.push("status = ?");
      values.push(status);
    }
    if (category && category !== "all" && ALLOWED_CATEGORIES.has(category)) {
      conditions.push("category = ?");
      values.push(category);
    }
    if (search) {
      conditions.push("(subject LIKE ? OR message LIKE ? OR contact LIKE ?)");
      const term = "%" + search + "%";
      values.push(term, term, term);
    }

    const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
    const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM feedback_submissions" + where)
      .bind(...values).first();
    const rows = await env.DB.prepare(
      "SELECT id, category, subject, status, created_at FROM feedback_submissions" +
      where + " ORDER BY created_at DESC LIMIT ? OFFSET ?"
    ).bind(...values, limit, (page - 1) * limit).all();
    const counts = await env.DB.prepare(
      "SELECT status, COUNT(*) AS total FROM feedback_submissions GROUP BY status"
    ).all();

    return json({
      items: rows.results || [],
      total: count?.total || 0,
      page,
      pageSize: limit,
      counts: Object.fromEntries((counts.results || []).map(row => [row.status, row.total]))
    }, 200, origin);
  }

  const detailPrefix = "/api/admin/feedback/";
  const detailId = url.pathname.startsWith(detailPrefix) ? url.pathname.slice(detailPrefix.length) : "";
  const idParts = detailId.split("-");
  const validId = idParts.length === 5 &&
    [8, 4, 4, 4, 12].every((length, index) => idParts[index].length === length) &&
    Array.from(detailId).every(character => "0123456789abcdef-".includes(character.toLowerCase()));
  if (validId) {
    const id = detailId;
    if (request.method === "GET") {
      const item = await env.DB.prepare(
        "SELECT id, category, subject, message, contact, status, created_at FROM feedback_submissions WHERE id = ?"
      ).bind(id).first();
      return item ? json({ item }, 200, origin) : json({ error: "Feedback not found." }, 404, origin);
    }

    if (request.method === "PATCH") {
      const body = await readJson(request, 2048);
      const status = cleanText(body?.status, 20);
      if (!FEEDBACK_STATUSES.has(status)) return json({ error: "Invalid feedback status." }, 400, origin);
      const result = await env.DB.prepare("UPDATE feedback_submissions SET status = ? WHERE id = ?")
        .bind(status, id).run();
      if (!result.meta?.changes) return json({ error: "Feedback not found." }, 404, origin);
      return json({ ok: true, status }, 200, origin);
    }

    if (request.method === "DELETE") {
      const result = await env.DB.prepare("DELETE FROM feedback_submissions WHERE id = ?").bind(id).run();
      if (!result.meta?.changes) return json({ error: "Feedback not found." }, 404, origin);
      return json({ ok: true }, 200, origin);
    }
  }

  return json({ error: "Not found." }, 404, origin);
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
          "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Max-Age": "86400",
          "Vary": "Origin"
        }
      });
    }

    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/public/audio")) return handlePublicAudio(request, env, url, allowedOrigin);
    if (url.pathname.startsWith("/api/admin/")) {
      return handleAdmin(request, env, url, allowedOrigin);
    }

    if (url.pathname !== "/api/feedback" || request.method !== "POST") {
      return json({ error: "Not found." }, 404, allowedOrigin);
    }
    if (!env.DB || !env.TURNSTILE_SECRET_KEY || !env.IP_HASH_SECRET) {
      return json({ error: "The feedback service is not configured." }, 503, allowedOrigin);
    }

    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    if (declaredLength > MAX_BODY_BYTES) return json({ error: "Request is too large." }, 413, allowedOrigin);

    const body = await readJson(request);
    if (!body) return json({ error: "Invalid request." }, 400, allowedOrigin);

    const category = cleanText(body.category, 20);
    const subject = cleanText(body.subject, 100);
    const message = cleanText(body.message, 2000);
    const contact = cleanText(body.contact, 120);
    const turnstileToken = cleanText(body.turnstileToken, 2048);

    if (!ALLOWED_CATEGORIES.has(category) || subject.length < 5 || message.length < 20 || !turnstileToken) {
      return json({ error: "Please complete all required fields correctly." }, 400, allowedOrigin);
    }

    let verification;
    let verificationResult = {};
    try {
      verification = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: turnstileToken })
      });
    } catch (error) {
      console.error("Turnstile Siteverify request failed.", {
        message: error instanceof Error ? error.message : "Unknown fetch error."
      });
      return json({ error: "Spam protection could not be verified." }, 502, allowedOrigin);
    }

    const verificationBody = await verification.text();
    try { verificationResult = JSON.parse(verificationBody); } catch { verificationResult = {}; }

    if (!verification.ok) {
      const errorCodes = Array.isArray(verificationResult?.["error-codes"])
        ? verificationResult["error-codes"].filter(code => typeof code === "string").slice(0, 10) : [];
      console.error("Turnstile Siteverify returned a non-2xx response.", {
        status: verification.status, statusText: verification.statusText, errorCodes
      });
      return json({ error: "Spam protection could not be verified." }, 502, allowedOrigin);
    }

    if (!verificationResult.success || verificationResult.hostname !== new URL(allowedOrigin).hostname) {
      const errorCodes = Array.isArray(verificationResult["error-codes"])
        ? verificationResult["error-codes"].filter(code => typeof code === "string").slice(0, 10) : [];
      console.warn("Turnstile verification was rejected.", {
        success: verificationResult.success === true,
        hostnameMatched: verificationResult.hostname === new URL(allowedOrigin).hostname,
        errorCodes
      });
      return json({ error: "Spam protection verification failed. Please try again." }, 403, allowedOrigin);
    }

    const ipAddress = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipHash = await sha256(env.IP_HASH_SECRET + ":" + ipAddress);
    const id = crypto.randomUUID();
    const insert = await env.DB.prepare(
      "INSERT INTO feedback_submissions (id, category, subject, message, contact, status, ip_hash) " +
      "SELECT ?, ?, ?, ?, ?, 'new', ? " +
      "WHERE (SELECT COUNT(*) FROM feedback_submissions WHERE ip_hash = ? AND created_at >= datetime('now', '-10 minutes')) < 3"
    ).bind(id, category, subject, message, contact || null, ipHash, ipHash).run();

    if (!insert.meta?.changes) {
      return json({ error: "Too many submissions. Please wait a few minutes before trying again." }, 429, allowedOrigin);
    }

    return json({ ok: true, id }, 201, allowedOrigin);
  }
};
