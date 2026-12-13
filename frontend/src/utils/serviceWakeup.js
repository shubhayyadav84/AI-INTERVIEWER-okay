const DEFAULT_RETRY_INTERVAL_MS = 3500;
const DEFAULT_MAX_WAIT_MS = 75000;
const DEFAULT_REQUEST_TIMEOUT_MS = 8000;

/**
 * Normalizes a backend base URL and health endpoint path into a clean request URL.
 * Supports empty/same-origin base URLs, trailing slashes, and `/api` suffixes.
 *
 * @param {string} [baseUrl=""]
 * @param {string} [healthPath="/api/health"]
 * @returns {string}
 */
export function normalizeHealthUrl(baseUrl = "", healthPath = "/api/health") {
  const cleanPath = healthPath.startsWith("/") ? healthPath : `/${healthPath}`;
  const trimmedBase = typeof baseUrl === "string" ? baseUrl.trim().replace(/\/+$/, "") : "";

  if (!trimmedBase) {
    return cleanPath;
  }

  if (trimmedBase.endsWith(cleanPath)) {
    return trimmedBase;
  }

  if (trimmedBase.endsWith("/api") && cleanPath.startsWith("/api/")) {
    return `${trimmedBase}${cleanPath.slice(4)}`;
  }

  return `${trimmedBase}${cleanPath}`;
}

/**
 * Builds the list of configured backend services from environment variables.
 * Never hardcodes service URLs.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {Array<{ key: string, url: string }>}
 */
export function getConfiguredServices(env) {
  const resolvedEnv =
    env ?? (typeof import.meta !== "undefined" && import.meta.env ? import.meta.env : {});

  const services = [
    {
      key: "api",
      url: normalizeHealthUrl(resolvedEnv.VITE_SERVER_URL ?? "", "/api/health"),
    },
  ];

  if (resolvedEnv.VITE_AI_SERVICE_URL && resolvedEnv.VITE_AI_SERVICE_URL.trim()) {
    services.push({
      key: "ai",
      url: normalizeHealthUrl(resolvedEnv.VITE_AI_SERVICE_URL, "/health"),
    });
  }

  return services;
}

/**
 * Parses a health-check Response and verifies it is a healthy 2xx JSON payload
 * (rejecting HTML cold-start splash pages or non-JSON boot responses).
 *
 * @param {Response} response
 * @returns {Promise<{ ok: boolean, reason?: string }>}
 */
async function evaluateHealthResponse(response) {
  if (!response || !response.ok) {
    return {
      ok: false,
      reason: `HTTP ${response?.status ?? "unknown"}`,
    };
  }

  const contentType = response.headers?.get?.("content-type") ?? "";
  if (contentType && !contentType.toLowerCase().includes("application/json")) {
    return {
      ok: false,
      reason: `Non-JSON content-type: ${contentType}`,
    };
  }

  try {
    const text = await response.text();
    const data = JSON.parse(text);
    if (data && data.ok === false) {
      return { ok: false, reason: "Service reported ok=false" };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "Invalid JSON health response" };
  }
}

/**
 * Creates an isolated backend wake-up & readiness manager.
 *
 * @param {object} [options]
 * @param {Array<{ key: string, url: string }>} [options.services]
 * @param {number} [options.retryIntervalMs]
 * @param {number} [options.maxWaitMs]
 * @param {number} [options.requestTimeoutMs]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {typeof setTimeout} [options.setTimeoutFn]
 * @param {typeof clearTimeout} [options.clearTimeoutFn]
 * @param {() => number} [options.nowFn]
 */
export function createWakeupManager(options = {}) {
  const services = options.services ?? getConfiguredServices();
  const retryIntervalMs = options.retryIntervalMs ?? DEFAULT_RETRY_INTERVAL_MS;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch?.bind(globalThis);
  const setTimeoutFn = options.setTimeoutFn ?? globalThis.setTimeout.bind(globalThis);
  const clearTimeoutFn = options.clearTimeoutFn ?? globalThis.clearTimeout.bind(globalThis);
  const nowFn = options.nowFn ?? Date.now;

  const serviceMap = new Map(services.map((s) => [s.key, s]));
  const stateMap = new Map();
  const inFlightMap = new Map();
  const activeTimers = new Set();
  const activeControllers = new Set();
  const listeners = new Set();
  let destroyed = false;
  let mountCount = 0;
  let pendingCleanupTimer = null;

  for (const service of services) {
    stateMap.set(service.key, {
      status: "idle",
      attempts: 0,
      lastError: null,
      checkedAt: null,
    });
  }

  function notify() {
    for (const listener of listeners) {
      try {
        listener(getSnapshot());
      } catch {
        // Ignore listener errors so one subscriber never breaks others
      }
    }
  }

  function updateState(key, patch) {
    const prev = stateMap.get(key) ?? {
      status: "idle",
      attempts: 0,
      lastError: null,
      checkedAt: null,
    };
    stateMap.set(key, { ...prev, ...patch });
    notify();
  }

  function getServiceState(key) {
    return stateMap.get(key) ?? {
      status: "idle",
      attempts: 0,
      lastError: null,
      checkedAt: null,
    };
  }

  function getSnapshot() {
    const result = {};
    for (const [key, value] of stateMap.entries()) {
      result[key] = { ...value };
    }
    return result;
  }

  function wait(ms) {
    return new Promise((resolve) => {
      if (destroyed) {
        resolve(false);
        return;
      }
      const timerId = setTimeoutFn(() => {
        activeTimers.delete(timerId);
        resolve(!destroyed);
      }, ms);
      activeTimers.add(timerId);
    });
  }

  async function probeOnce(url) {
    if (!fetchImpl) {
      return { ok: false, reason: "fetch is not available" };
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    if (controller) {
      activeControllers.add(controller);
    }

    let timeoutId = null;
    if (controller && requestTimeoutMs > 0) {
      timeoutId = setTimeoutFn(() => {
        activeTimers.delete(timeoutId);
        controller.abort();
      }, requestTimeoutMs);
      activeTimers.add(timeoutId);
    }

    try {
      const response = await fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller?.signal,
      });
      return await evaluateHealthResponse(response);
    } catch (error) {
      return {
        ok: false,
        reason: error?.name === "AbortError" ? "Request timed out" : error?.message || "Network error",
      };
    } finally {
      if (timeoutId !== null) {
        clearTimeoutFn(timeoutId);
        activeTimers.delete(timeoutId);
      }
      if (controller) {
        activeControllers.delete(controller);
      }
    }
  }

  /**
   * Wakes a single configured service by key, deduplicating concurrent calls
   * and polling until healthy or bounded timeout is reached.
   *
   * @param {string} key
   * @returns {Promise<{ status: string, attempts: number, lastError: string | null, checkedAt: number | null }>}
   */
  function wakeUpService(key) {
    const current = getServiceState(key);
    if (current.status === "ready") {
      return Promise.resolve(current);
    }

    if (inFlightMap.has(key)) {
      return inFlightMap.get(key);
    }

    const service = serviceMap.get(key);
    if (!service) {
      const missing = {
        status: "error",
        attempts: 0,
        lastError: `Unknown service: ${key}`,
        checkedAt: nowFn(),
      };
      stateMap.set(key, missing);
      return Promise.resolve(missing);
    }

    const promise = (async () => {
      const startedAt = nowFn();
      let attempts = current.attempts;

      updateState(key, { status: "waking", lastError: null });

      while (!destroyed) {
        attempts += 1;
        const result = await probeOnce(service.url);
        const checkedAt = nowFn();

        if (destroyed) {
          break;
        }

        if (result.ok) {
          updateState(key, {
            status: "ready",
            attempts,
            lastError: null,
            checkedAt,
          });
          return getServiceState(key);
        }

        const elapsed = checkedAt - startedAt;
        if (elapsed >= maxWaitMs) {
          updateState(key, {
            status: "error",
            attempts,
            lastError: result.reason || "Service wake-up timed out",
            checkedAt,
          });
          return getServiceState(key);
        }

        updateState(key, {
          status: "waking",
          attempts,
          lastError: result.reason || "Service warming up",
          checkedAt,
        });

        const remaining = maxWaitMs - elapsed;
        const shouldContinue = await wait(Math.min(retryIntervalMs, remaining));
        if (!shouldContinue) {
          break;
        }
      }

      return getServiceState(key);
    })().finally(() => {
      inFlightMap.delete(key);
    });

    inFlightMap.set(key, promise);
    return promise;
  }

  /**
   * Concurrently wakes all configured services.
   * Each service tracks readiness independently.
   */
  async function wakeUpAll() {
    await Promise.allSettled(services.map((s) => wakeUpService(s.key)));
    return getSnapshot();
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  /**
   * Cancels all pending timers and in-flight requests to prevent memory leaks.
   */
  function abortAll() {
    destroyed = true;
    if (pendingCleanupTimer !== null) {
      clearTimeoutFn(pendingCleanupTimer);
      pendingCleanupTimer = null;
    }
    for (const timerId of activeTimers) {
      clearTimeoutFn(timerId);
    }
    activeTimers.clear();
    for (const controller of activeControllers) {
      controller.abort();
    }
    activeControllers.clear();
    inFlightMap.clear();
  }

  function destroy() {
    abortAll();
    listeners.clear();
  }

  /**
   * Lifecycle helper for React root components.
   * Handles StrictMode double-mounts without duplicate requests or premature abort,
   * while cleaning up timers/controllers when truly unmounted.
   */
  function mount() {
    mountCount += 1;
    if (pendingCleanupTimer !== null) {
      clearTimeoutFn(pendingCleanupTimer);
      pendingCleanupTimer = null;
    }
    destroyed = false;
    wakeUpAll();

    return () => {
      mountCount = Math.max(0, mountCount - 1);
      if (mountCount === 0) {
        pendingCleanupTimer = setTimeoutFn(() => {
          pendingCleanupTimer = null;
          if (mountCount === 0) {
            abortAll();
          }
        }, 0);
      }
    };
  }

  return {
    wakeUpService,
    wakeUpAll,
    getServiceState,
    getSnapshot,
    subscribe,
    mount,
    abortAll,
    destroy,
  };
}

export const defaultWakeupManager = createWakeupManager();
