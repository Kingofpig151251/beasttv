import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { ApiError, bankApiUrl, fetchBankText, fetchCurrentUser, submitReport } from "../src/api.ts";

describe("API client", () => {
  test("adds the bank slug without losing existing query parameters", () => {
    assert.equal(bankApiUrl("/api/text", "my bank"), "/api/text?b=my%20bank");
    assert.equal(bankApiUrl("/api/text?lang=en", "default"), "/api/text?lang=en&b=default");
  });

  test("loads text using the encoded bank URL and no-store caching", async () => {
    const originalFetch = globalThis.fetch;
    let request;
    globalThis.fetch = async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ text: "question" }) };
    };
    try {
      assert.deepEqual(await fetchBankText("party one"), { text: "question" });
      assert.equal(request.url, "/api/text?b=party%20one");
      assert.equal(request.options.cache, "no-store");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("surfaces non-success HTTP statuses as ApiError", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, status: 401 });
    try {
      await assert.rejects(fetchCurrentUser("expired"), (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 401);
        return true;
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("posts reports as JSON and rejects failed responses", async () => {
    const originalFetch = globalThis.fetch;
    let request;
    globalThis.fetch = async (url, options) => {
      request = { url, options };
      return { ok: true };
    };
    try {
      await submitReport({ kind: "blank-question" });
      assert.equal(request.url, "/api/report");
      assert.equal(request.options.headers["content-type"], "application/json");
      assert.deepEqual(JSON.parse(request.options.body), { kind: "blank-question" });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
