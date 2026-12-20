import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";

test("Vercel handler serves config and reports a missing database explicitly", async (t) => {
  process.env.DATABASE_URL = "";
  process.env.POSTGRES_URL = "";
  process.env.EDIT_KEY = "";
  process.env.CREATE_KEY = "";
  const { default: handler } = await import("../api/_app.ts");
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));

  const configResponse = await fetch(`http://127.0.0.1:${address.port}/api/config`);
  assert.equal(configResponse.status, 200);
  const configBody = await configResponse.json();
  assert.equal(configBody.ok, true);
  assert.equal(configBody.invite, false);
  assert.equal(configBody.backend_url, `http://127.0.0.1:${address.port}`);
  assert.deepEqual(configBody.rules, {
    round_seconds: 90,
    rounds_per_team: 2,
    max_skips: 3,
    foul_penalty: -1,
  });
  assert.deepEqual(configBody.teams_override, []);
  assert.ok(Array.isArray(configBody.words) && configBody.words.length > 0);

  const dataResponse = await fetch(`http://127.0.0.1:${address.port}/api/text`);
  assert.equal(dataResponse.status, 503);
  assert.deepEqual(await dataResponse.json(), { error: "未設定 DATABASE_URL" });
});
