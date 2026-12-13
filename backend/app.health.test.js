import test from "node:test";
import assert from "node:assert/strict";
import app from "./app.js";

test("GET /health and GET /api/health are publicly accessible with CORS headers", async () => {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });

  try {
    const { port } = server.address();
    const origin = "https://ai-interviewer-okay1.vercel.app";

    for (const path of ["/health", "/api/health"]) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, {
        headers: { Origin: origin },
      });

      assert.equal(res.headers.get("access-control-allow-origin"), origin);
      assert.match(res.headers.get("content-type") || "", /application\/json/i);
      assert.ok([200, 503].includes(res.status));

      const data = await res.json();
      assert.equal(typeof data.ok, "boolean");
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
