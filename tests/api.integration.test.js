import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { Pool } from "pg";

const databaseUrl = process.env.TEST_DATABASE_URL;

test("Vercel API preserves PostgreSQL and existing-account behavior", {
  skip: !databaseUrl && "Set TEST_DATABASE_URL to an isolated local PostgreSQL database",
}, async (t) => {
  const parsedUrl = new URL(databaseUrl);
  assert.ok(
    ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsedUrl.hostname),
    "API integration tests must use a local PostgreSQL database",
  );

  process.env.DATABASE_URL = databaseUrl;
  process.env.EDIT_KEY = "beasttv-test-edit-key";
  process.env.CREATE_KEY = "beasttv-test-create-key";
  const { default: handler } = await import("../api/_app.ts");
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const testPool = new Pool({ connectionString: databaseUrl, max: 1 });

  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await testPool.end();
  });

  async function call(path, { method = "GET", token, body, editKey } = {}) {
    const headers = {};
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }
    if (editKey) {
      headers["x-edit-key"] = editKey;
    }
    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  await call("/api/text");
  await testPool.query(
    "TRUNCATE reports, auth_sessions, users, banks, rl, meta RESTART IDENTITY CASCADE",
  );
  await testPool.query(
    "INSERT INTO banks (slug,name,text,title,subtitle,key_hash,created_at,updated_at) " +
    "VALUES ('default','預設題庫','預設題目','','',NULL,now()::text,now()::text)",
  );

  const fixtureSalt = "00112233445566778899aabbccddeeff";
  const fixtureHash = "1c7467850311488cb32ac79e2b1c9ca327b41325a67226c25b449a7d1f79037d";
  await testPool.query(
    "INSERT INTO users (username,pass_hash,salt,created_at,bank_slug) " +
    "VALUES ('legacy_fixture',$1,$2,now()::text,'default')",
    [fixtureHash, fixtureSalt],
  );

  const config = await call("/api/config");
  assert.equal(config.status, 200);
  assert.equal(config.body.ok, true);
  assert.equal(config.body.invite, true);
  assert.match(config.body.backend_url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.deepEqual(config.body.rules, {
    round_seconds: 90,
    rounds_per_team: 2,
    max_skips: 3,
    foul_penalty: -1,
  });
  assert.deepEqual(config.body.teams_override, []);
  assert.deepEqual(config.body.words, ["預設題目"]);
  assert.equal((await call("/api/banks")).status, 401);
  assert.equal(
    (await call("/api/signup", {
      method: "POST",
      body: { username: "invalid", password: "password", code: "wrong" },
    })).status,
    401,
  );

  const legacyLogin = await call("/api/login", {
    method: "POST",
    body: { username: "legacy_fixture", password: "beasttv-existing-password" },
  });
  assert.equal(legacyLogin.status, 200);
  assert.equal(legacyLogin.body.user.username, "legacy_fixture");
  assert.match(legacyLogin.body.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await call("/api/me", { token: legacyLogin.body.token })).body.user.username, "legacy_fixture");
  assert.equal(
    (await call("/api/login", {
      method: "POST",
      body: { username: "legacy_fixture", password: "wrong-password" },
    })).status,
    401,
  );

  const username = `node_${Date.now().toString(36)}`;
  const signup = await call("/api/signup", {
    method: "POST",
    body: { username, password: "new-password", code: "beasttv-test-create-key" },
  });
  assert.equal(signup.status, 200);
  assert.equal(signup.body.user.username, username);
  assert.match(signup.body.bank.slug, /^[a-z0-9-]{2,32}$/);
  assert.equal((await call("/api/signup", {
    method: "POST",
    body: { username, password: "new-password", code: "beasttv-test-create-key" },
  })).status, 409);

  const bankSlug = signup.body.bank.slug;
  const updateText = "貓😀\n茶";
  const updated = await call(`/api/text?b=${bankSlug}`, {
    method: "PUT",
    token: signup.body.token,
    body: { text: updateText, title: "午茶", subtitle: "香港" },
  });
  assert.deepEqual(updated, {
    status: 200,
    body: { ok: true, slug: bankSlug, chars: 4 },
  });
  const text = await call(`/api/text?b=${bankSlug}`);
  assert.equal(text.status, 200);
  assert.equal(text.body.text, updateText);
  assert.equal(text.body.title, "午茶");
  assert.equal(text.body.subtitle, "香港");

  assert.equal((await call("/api/report", {
    method: "POST",
    body: { kind: "integration", ua: "node", vw: 1024, vh: 768 },
  })).status, 200);
  const reports = await call("/api/report", {
    editKey: "beasttv-test-edit-key",
  });
  assert.equal(reports.status, 200);
  assert.equal(reports.body.count, 1);
  assert.equal(JSON.parse(reports.body.items[0].body).kind, "integration");

  assert.deepEqual(
    await call("/api/logout", { method: "POST", token: signup.body.token }),
    { status: 200, body: { ok: true } },
  );
  assert.equal((await call("/api/me", { token: signup.body.token })).status, 401);
});
