const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");

async function loadWorker() {
  const source = await readFile("cloudflare/feedback-worker/src/index.js", "utf8");
  const encoded = Buffer.from(source).toString("base64");
  const module = await import("data:text/javascript;base64," + encoded);
  return module.default;
}

function makeDb(changes = 1) {
  const statements = [];
  return {
    statements,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            first: async () => ({ total: 0 }),
            all: async () => ({ results: [] }),
            run: async () => {
              statements.push({ sql, values });
              return { meta: { changes } };
            }
          };
        }
      };
    }
  };
}

function makeEnv(db) {
  return {
    ALLOWED_ORIGIN: "https://spz-san.github.io",
    TURNSTILE_SECRET_KEY: "test-turnstile-secret",
    IP_HASH_SECRET: "test-ip-hash-secret",
    DB: db
  };
}

async function main() {
  const worker = await loadWorker();
  const originalFetch = global.fetch;
  global.fetch = async url => {
    assert.equal(String(url), "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    return new Response(JSON.stringify({
      success: true,
      hostname: "spz-san.github.io"
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  try {
    {
      const response = await worker.fetch(new Request("https://worker.example/api/feedback", {
        method: "POST",
        headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
        body: "{}"
      }), makeEnv(makeDb()));
      assert.equal(response.status, 403, "requests from unapproved origins must be rejected");
    }

    {
      const oversizedStream = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(16_385));
          controller.close();
        }
      });
      const response = await worker.fetch(new Request("https://worker.example/api/feedback", {
        method: "POST",
        headers: { Origin: "https://spz-san.github.io", "Content-Type": "application/json" },
        body: oversizedStream,
        duplex: "half"
      }), makeEnv(makeDb()));
      assert.equal(response.status, 400, "oversized streamed request bodies must be rejected");
    }

    {
      const db = makeDb(1);
      const payload = {
        category: "suggestion",
        subject: "A useful feature",
        message: "Please consider adding another archive filter.",
        contact: "",
        turnstileToken: "valid-test-token"
      };
      const response = await worker.fetch(new Request("https://worker.example/api/feedback", {
        method: "POST",
        headers: {
          Origin: "https://spz-san.github.io",
          "Content-Type": "application/json",
          "CF-Connecting-IP": "203.0.113.10"
        },
        body: JSON.stringify(payload)
      }), makeEnv(db));
      assert.equal(response.status, 201, "valid Turnstile-verified feedback should be accepted");
      assert.equal(db.statements.length, 1, "feedback should be inserted with one D1 write");
      assert.match(db.statements[0].sql, /INSERT INTO feedback_submissions[\s\S]*SELECT[\s\S]*COUNT\(\*\)/,
        "the rate-limit check must be part of the conditional insert");
    }

    {
      const db = makeDb(0);
      const payload = {
        category: "suggestion",
        subject: "A useful feature",
        message: "Please consider adding another archive filter.",
        contact: "",
        turnstileToken: "valid-test-token"
      };
      const response = await worker.fetch(new Request("https://worker.example/api/feedback", {
        method: "POST",
        headers: {
          Origin: "https://spz-san.github.io",
          "Content-Type": "application/json",
          "CF-Connecting-IP": "203.0.113.11"
        },
        body: JSON.stringify(payload)
      }), makeEnv(db));
      assert.equal(response.status, 429, "D1 must be able to reject submissions at the rate limit");
    }

    console.log("Feedback Worker tests passed: origin enforcement, streamed body limit, conditional rate-limit insert, accepted feedback, and rate-limit rejection.");
  } finally {
    global.fetch = originalFetch;
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
