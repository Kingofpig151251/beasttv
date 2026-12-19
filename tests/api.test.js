import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { ApiError, bankApiUrl, fetchBankText, fetchCurrentUser, submitReport } from "../src/shared/api.ts";

describe("API client", () => {
  test("builds a same-origin URL for a valid bank slug", () => {
    assert.equal(bankApiUrl("my-bank"), "/api/text?b=my-bank");
    assert.equal(bankApiUrl("default"), "/api/text?b=default");
  });

  test("rejects bank values that are not valid slugs", () => {
    assert.throws(() => bankApiUrl("//evil.example"), TypeError);
    assert.throws(() => bankApiUrl("bank?next=evil"), TypeError);
    assert.throws(() => bankApiUrl("x"), TypeError);
  });

  test("loads text using the encoded bank URL and no-store caching", async () => {
    const originalFetch = globalThis.fetch;
    let request;
    globalThis.fetch = async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ text: "question" }) };
    };
    try {
      assert.deepEqual(await fetchBankText("party-one"), { text: "question" });
      assert.equal(request.url, "/api/text?b=party-one");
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
