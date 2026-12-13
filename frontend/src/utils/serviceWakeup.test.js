import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeHealthUrl,
  getConfiguredServices,
  createWakeupManager,
} from "./serviceWakeup.js";

function createJsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => (name.toLowerCase() === "content-type" ? "application/json; charset=utf-8" : null),
    },
    text: async () => JSON.stringify(body),
  };
}

function createHtmlSplashResponse(status = 502) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => (name.toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null),
    },
    text: async () => "<html><body>Service waking up...</body></html>",
  };
}

test("normalizeHealthUrl handles empty, trailing slashes, and /api suffixes", () => {
  assert.equal(normalizeHealthUrl(""), "/api/health");
  assert.equal(normalizeHealthUrl("   "), "/api/health");
  assert.equal(normalizeHealthUrl(undefined), "/api/health");
  assert.equal(
    normalizeHealthUrl("https://ai-interviewer-sy.onrender.com"),
    "https://ai-interviewer-sy.onrender.com/api/health"
  );
  assert.equal(
    normalizeHealthUrl("https://ai-interviewer-sy.onrender.com///"),
    "https://ai-interviewer-sy.onrender.com/api/health"
  );
  assert.equal(
    normalizeHealthUrl("https://ai-interviewer-sy.onrender.com/api/"),
    "https://ai-interviewer-sy.onrender.com/api/health"
  );
  assert.equal(
    normalizeHealthUrl("https://ai-interviewer-sy.onrender.com/api/health"),
    "https://ai-interviewer-sy.onrender.com/api/health"
  );
  assert.equal(
    normalizeHealthUrl("https://ai-service.example.com/", "health"),
    "https://ai-service.example.com/health"
  );
});

test("getConfiguredServices builds service list from environment variables", () => {
  const defaultServices = getConfiguredServices({});
  assert.deepEqual(defaultServices, [{ key: "api", url: "/api/health" }]);

  const multiServices = getConfiguredServices({
    VITE_SERVER_URL: "https://ai-interviewer-sy.onrender.com/",
    VITE_AI_SERVICE_URL: "https://ai-worker.onrender.com/",
  });
  assert.deepEqual(multiServices, [
    { key: "api", url: "https://ai-interviewer-sy.onrender.com/api/health" },
    { key: "ai", url: "https://ai-worker.onrender.com/health" },
  ]);
});

test("immediate healthy response marks service ready in 1 attempt and stops polling", async () => {
  let fetchCalls = 0;
  const manager = createWakeupManager({
    services: [{ key: "api", url: "https://backend.test/api/health" }],
    retryIntervalMs: 10,
    maxWaitMs: 200,
    fetchImpl: async () => {
      fetchCalls += 1;
      return createJsonResponse({ ok: true });
    },
  });

  const snapshot = await manager.wakeUpAll();
  assert.equal(fetchCalls, 1);
  assert.equal(snapshot.api.status, "ready");
  assert.equal(snapshot.api.attempts, 1);
  assert.equal(snapshot.api.lastError, null);

  // Subsequent call should not re-fetch once ready
  await manager.wakeUpService("api");
  assert.equal(fetchCalls, 1);
  manager.destroy();
});

test("cold-start retries on non-JSON boot splash responses until healthy JSON arrives", async () => {
  let fetchCalls = 0;
  const manager = createWakeupManager({
    services: [{ key: "api", url: "https://backend.test/api/health" }],
    retryIntervalMs: 5,
    maxWaitMs: 500,
    fetchImpl: async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        // Render/Railway HTML splash page with 200 or 502
        return createHtmlSplashResponse(200);
      }
      if (fetchCalls === 2) {
        throw new Error("ECONNRESET");
      }
      return createJsonResponse({ ok: true });
    },
  });

  const snapshot = await manager.wakeUpAll();
  assert.equal(fetchCalls, 3);
  assert.equal(snapshot.api.status, "ready");
  assert.equal(snapshot.api.attempts, 3);
  assert.equal(snapshot.api.lastError, null);
  manager.destroy();
});

test("deduplicates concurrent in-flight wake-up calls and StrictMode double-mounts", async () => {
  let fetchCalls = 0;
  let resolveFetch;
  const manager = createWakeupManager({
    services: [{ key: "api", url: "https://backend.test/api/health" }],
    retryIntervalMs: 10,
    maxWaitMs: 200,
    fetchImpl: () => {
      fetchCalls += 1;
      return new Promise((resolve) => {
        resolveFetch = () => resolve(createJsonResponse({ ok: true }));
      });
    },
  });

  // Simulate React StrictMode mount -> unmount -> remount + extra concurrent call
  const unmount1 = manager.mount();
  unmount1();
  const unmount2 = manager.mount();
  const extraCall = manager.wakeUpService("api");

  assert.equal(fetchCalls, 1);
  resolveFetch();

  const state = await extraCall;
  assert.equal(state.status, "ready");
  assert.equal(fetchCalls, 1);

  unmount2();
  await new Promise((r) => setTimeout(r, 15));
  manager.destroy();
});

test("tracks readiness independently per service when one service fails", async () => {
  let now = 0;
  const manager = createWakeupManager({
    services: [
      { key: "api", url: "https://api.test/api/health" },
      { key: "ai", url: "https://ai.test/health" },
    ],
    retryIntervalMs: 5,
    maxWaitMs: 25,
    nowFn: () => {
      now += 10;
      return now;
    },
    fetchImpl: async (url) => {
      if (url.includes("api.test")) {
        return createJsonResponse({ ok: true });
      }
      return createHtmlSplashResponse(503);
    },
  });

  const snapshot = await manager.wakeUpAll();
  assert.equal(snapshot.api.status, "ready");
  assert.equal(snapshot.ai.status, "error");
  assert.ok(snapshot.ai.lastError);
  manager.destroy();
});
