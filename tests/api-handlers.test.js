import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, beforeEach, test } from "node:test";
import { Pool } from "pg";

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

class FakeDb {
  constructor() {
    this.users = [];
    this.banks = [];
    this.tvBanks = [];
    this.sessions = [];
    this.reports = [];
    this.rl = [];
    this.failures = [];
    this.queries = [];
    this.nextUserId = 1;
    this.nextReportId = 1;
  }

  failNext(match, error) {
    this.failures.push({ match, error });
  }

  client() {
    return {
      query: (sql, params) => this.query(sql, params),
      release: () => {},
    };
  }

  async query(sql, params = []) {
    const text = String(sql).replace(/\s+/g, " ").trim();
    this.queries.push({ sql: text, params });

    const failureIndex = this.failures.findIndex(({ match }) =>
      typeof match === "string" ? text.includes(match) : match.test(text),
    );
    if (failureIndex !== -1) {
      const [{ error }] = this.failures.splice(failureIndex, 1);
      throw error;
    }

    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text)) {
      return { rows: [], rowCount: 0 };
    }

    if (/^(SELECT pg_advisory_xact_lock|CREATE TABLE|ALTER TABLE|CREATE INDEX|SELECT value FROM meta WHERE key='(text|title|subtitle)'$)/.test(text)) {
      return { rows: [], rowCount: 0 };
    }

    if (/^SELECT 1 FROM banks WHERE slug='default'$/.test(text)) {
      const exists = this.banks.some((bank) => bank.slug === "default");
      return { rows: exists ? [{ "?column?": 1 }] : [], rowCount: exists ? 1 : 0 };
    }

    if (/^INSERT INTO banks \(slug,name,text,title,subtitle,key_hash,created_at,updated_at\) VALUES \('default'/.test(text)) {
      if (!this.banks.some((bank) => bank.slug === "default")) {
        const [bankText, title, subtitle, timestamp] = params;
        this.banks.push({
          slug: "default",
          name: "預設題庫",
          text: bankText,
          title,
          subtitle,
          key_hash: null,
          owner_id: null,
          created_at: timestamp,
          updated_at: timestamp,
          created_ip: null,
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (/^SELECT count\(\*\) AS n FROM rl WHERE bucket=\$1 AND key=\$2/.test(text)) {
      const [bucket, key] = params;
      const n = this.rl.filter((entry) => entry.bucket === bucket && entry.key === key).length;
      return { rows: [{ n: String(n) }], rowCount: 1 };
    }
    if (/^INSERT INTO rl \(bucket,key\) VALUES/.test(text)) {
      const [bucket, key] = params;
      this.rl.push({ bucket, key, ts: Date.now() });
      return { rows: [], rowCount: 1 };
    }
    if (/^DELETE FROM rl WHERE ts </.test(text)) {
      return { rows: [], rowCount: 0 };
    }

    if (/^SELECT count\(\*\) AS n FROM users$/.test(text)) {
      return { rows: [{ n: String(this.users.length) }], rowCount: 1 };
    }
    if (/^INSERT INTO users \(username,pass_hash,salt,created_at,bank_slug\)/.test(text)) {
      const [username, passHash, salt, createdAt] = params;
      if (this.users.some((user) => user.username === username)) {
        return { rows: [], rowCount: 0 };
      }
      const user = {
        id: this.nextUserId++,
        username,
        pass_hash: passHash,
        salt,
        created_at: createdAt,
        bank_slug: null,
        last_seen: null,
      };
      this.users.push(user);
      return { rows: [{ id: user.id }], rowCount: 1 };
    }

    if (/^INSERT INTO banks \(slug,name,text,title,subtitle,key_hash,created_at,updated_at,owner_id\)/.test(text)) {
      const [slug, name, bankText, timestamp, ownerId] = params;
      this.banks.push({
        slug,
        name,
        text: bankText,
        title: "",
        subtitle: "",
        key_hash: null,
        owner_id: ownerId,
        created_at: timestamp,
        updated_at: timestamp,
        created_ip: null,
      });
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO banks \(slug,name,text,title,subtitle,key_hash,created_at,updated_at,created_ip\)/.test(text)) {
      const [slug, name, bankText, keyHash, timestamp, createdIp] = params;
      this.banks.push({
        slug,
        name,
        text: bankText,
        title: "",
        subtitle: "",
        key_hash: keyHash,
        owner_id: null,
        created_at: timestamp,
        updated_at: timestamp,
        created_ip: createdIp,
      });
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO banks \(slug,name,text,title,subtitle,key_hash,created_at,updated_at\)/.test(text)) {
      const [slug, name, bankText, title, subtitle, keyHash, timestamp] = params;
      this.banks.push({
        slug,
        name,
        text: bankText,
        title,
        subtitle,
        key_hash: keyHash,
        owner_id: null,
        created_at: timestamp,
        updated_at: timestamp,
        created_ip: null,
      });
      return { rows: [], rowCount: 1 };
    }

    if (/^UPDATE users SET bank_slug=\$1, last_seen=\$2 WHERE id=\$3$/.test(text)) {
      const [bankSlug, lastSeen, id] = params;
      const user = this.users.find((entry) => String(entry.id) === String(id));
      if (user) {
        user.bank_slug = bankSlug;
        user.last_seen = lastSeen;
      }
      return { rows: [], rowCount: user ? 1 : 0 };
    }
    if (/^UPDATE users SET last_seen=\$1 WHERE id=\$2$/.test(text)) {
      const [lastSeen, id] = params;
      const user = this.users.find((entry) => String(entry.id) === String(id));
      if (user) {
        user.last_seen = lastSeen;
      }
      return { rows: [], rowCount: user ? 1 : 0 };
    }
    if (/^UPDATE users SET bank_slug=\$1 WHERE id=\$2$/.test(text)) {
      const [bankSlug, id] = params;
      const user = this.users.find((entry) => String(entry.id) === String(id));
      if (user) {
        user.bank_slug = bankSlug;
      }
      return { rows: [], rowCount: user ? 1 : 0 };
    }

    if (/^DELETE FROM auth_sessions WHERE expires_at::timestamptz < now\(\)$/.test(text)) {
      this.sessions = this.sessions.filter((session) => new Date(session.expires_at).getTime() >= Date.now());
      return { rows: [], rowCount: 0 };
    }
    if (/^INSERT INTO auth_sessions \(token_hash,user_id,created_at,expires_at\)/.test(text)) {
      const [tokenHash, userId, createdAt, expiresAt] = params;
      this.sessions.push({
        token_hash: tokenHash,
        user_id: userId,
        created_at: createdAt,
        expires_at: expiresAt,
      });
      return { rows: [], rowCount: 1 };
    }
    if (/^DELETE FROM auth_sessions WHERE token_hash=\$1$/.test(text)) {
      const [tokenHash] = params;
      const before = this.sessions.length;
      this.sessions = this.sessions.filter((session) => session.token_hash !== tokenHash);
      return { rows: [], rowCount: before - this.sessions.length };
    }
    if (/^SELECT u\.id,u\.username,u\.bank_slug FROM auth_sessions s JOIN users u/.test(text)) {
      const [tokenHash] = params;
      const session = this.sessions.find((entry) =>
        entry.token_hash === tokenHash && new Date(entry.expires_at).getTime() > Date.now());
      if (!session) {
        return { rows: [], rowCount: 0 };
      }
      const user = this.users.find((entry) => String(entry.id) === String(session.user_id));
      if (!user) {
        return { rows: [], rowCount: 0 };
      }
      return {
        rows: [{ id: user.id, username: user.username, bank_slug: user.bank_slug }],
        rowCount: 1,
      };
    }

    if (/^SELECT id,username,pass_hash,salt,bank_slug FROM users WHERE username=\$1$/.test(text)) {
      const [username] = params;
      const user = this.users.find((entry) => entry.username === username);
      return {
        rows: user ? [{
          id: user.id,
          username: user.username,
          pass_hash: user.pass_hash,
          salt: user.salt,
          bank_slug: user.bank_slug,
        }] : [],
        rowCount: user ? 1 : 0,
      };
    }

    if (/^SELECT slug,name,text,title,subtitle,rules,key_hash,owner_id,updated_at FROM banks WHERE slug=\$1$/.test(text)) {
      const [slug] = params;
      const bank = this.banks.find((entry) => entry.slug === slug);
      return { rows: bank ? [bank] : [], rowCount: bank ? 1 : 0 };
    }
    if (/^SELECT slug,name,text,key_hash,owner_id,updated_at FROM banks WHERE slug=\$1$/.test(text)) {
      const [slug] = params;
      const bank = this.banks.find((entry) => entry.slug === slug);
      return { rows: bank ? [bank] : [], rowCount: bank ? 1 : 0 };
    }
    if (/^SELECT slug,name FROM banks WHERE owner_id=\$1 ORDER BY created_at LIMIT 1$/.test(text)) {
      const [ownerId] = params;
      const bank = this.banks.find((entry) => String(entry.owner_id) === String(ownerId));
      return {
        rows: bank ? [{ slug: bank.slug, name: bank.name }] : [],
        rowCount: bank ? 1 : 0,
      };
    }
    if (/^SELECT 1 FROM banks WHERE slug=\$1$/.test(text)) {
      const [slug] = params;
      const exists = this.banks.some((entry) => entry.slug === slug);
      return { rows: exists ? [{ "?column?": 1 }] : [], rowCount: exists ? 1 : 0 };
    }

    if (/^SELECT slug,name,title,subtitle,length\(text\) AS chars,updated_at,/.test(text)) {
      const rows = this.banks.map((bank) => ({
        slug: bank.slug,
        name: bank.name,
        title: bank.title,
        subtitle: bank.subtitle,
        chars: Array.from(bank.text ?? "").length,
        updated_at: bank.updated_at,
        locked: Boolean(bank.key_hash),
      }));
      return { rows, rowCount: rows.length };
    }

    if (/^SELECT count\(\*\) AS n FROM banks$/.test(text)) {
      return { rows: [{ n: String(this.banks.length) }], rowCount: 1 };
    }
    if (/^SELECT count\(\*\) AS n FROM banks WHERE created_ip=\$1 AND created_at >= \$2$/.test(text)) {
      const [ip, since] = params;
      const n = this.banks.filter((bank) =>
        bank.created_ip === ip && String(bank.created_at) >= since).length;
      return { rows: [{ n: String(n) }], rowCount: 1 };
    }

    if (/^SELECT slug,name,key_hash FROM banks WHERE lower\(name\)=lower\(\$1\)$/.test(text)) {
      const [name] = params;
      const rows = this.banks
        .filter((bank) => String(bank.name ?? "").toLowerCase() === name.toLowerCase())
        .map((bank) => ({ slug: bank.slug, name: bank.name, key_hash: bank.key_hash }));
      return { rows, rowCount: rows.length };
    }

    if (/^UPDATE banks SET text=\$1, updated_at=\$2 WHERE slug=\$3$/.test(text)) {
      const [bankText, timestamp, slug] = params;
      const bank = this.banks.find((entry) => entry.slug === slug);
      if (bank) {
        bank.text = bankText;
        bank.updated_at = timestamp;
      }
      return { rows: [], rowCount: bank ? 1 : 0 };
    }
    if (/^UPDATE banks SET title=\$1 WHERE slug=\$2$/.test(text)) {
      const [title, slug] = params;
      const bank = this.banks.find((entry) => entry.slug === slug);
      if (bank) {
        bank.title = title;
      }
      return { rows: [], rowCount: bank ? 1 : 0 };
    }
    if (/^UPDATE banks SET subtitle=\$1 WHERE slug=\$2$/.test(text)) {
      const [subtitle, slug] = params;
      const bank = this.banks.find((entry) => entry.slug === slug);
      if (bank) {
        bank.subtitle = subtitle;
      }
      return { rows: [], rowCount: bank ? 1 : 0 };
    }
    if (/^UPDATE banks SET updated_at=\$1 WHERE slug=\$2$/.test(text)) {
      const [timestamp, slug] = params;
      const bank = this.banks.find((entry) => entry.slug === slug);
      if (bank) {
        bank.updated_at = timestamp;
      }
      return { rows: [], rowCount: bank ? 1 : 0 };
    }
    if (/^UPDATE banks SET rules=\$1::jsonb WHERE slug=\$2$/.test(text)) {
      const [rules, slug] = params;
      const bank = this.banks.find((entry) => entry.slug === slug);
      if (bank) {
        bank.rules = JSON.parse(rules);
      }
      return { rows: [], rowCount: bank ? 1 : 0 };
    }

    if (/^SELECT id,name,words FROM tv_banks ORDER BY sort_order,id$/.test(text)) {
      const rows = [...this.tvBanks]
        .sort((left, right) =>
          Number(left.sort_order ?? 0) - Number(right.sort_order ?? 0) ||
          String(left.id).localeCompare(String(right.id)))
        .map((bank) => ({ id: bank.id, name: bank.name, words: bank.words }));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT id,name,words FROM tv_banks WHERE id=\$1$/.test(text)) {
      const [id] = params;
      const bank = this.tvBanks.find((entry) => entry.id === id);
      return {
        rows: bank ? [{ id: bank.id, name: bank.name, words: bank.words }] : [],
        rowCount: bank ? 1 : 0,
      };
    }

    if (/^INSERT INTO reports \(created_at, kind, ua, vw, vh, body\)/.test(text)) {
      const [createdAt, kind, ua, vw, vh, body] = params;
      this.reports.push({
        id: this.nextReportId++,
        created_at: createdAt,
        kind,
        ua,
        vw,
        vh,
        body,
      });
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT count\(\*\) AS n FROM reports$/.test(text)) {
      return { rows: [{ n: String(this.reports.length) }], rowCount: 1 };
    }
    if (/^DELETE FROM reports WHERE id NOT IN/.test(text)) {
      const keep = new Set(
        [...this.reports].sort((a, b) => b.id - a.id).slice(0, 200).map((entry) => entry.id),
      );
      this.reports = this.reports.filter((entry) => keep.has(entry.id));
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT id, created_at, kind, vw, vh, body FROM reports ORDER BY id DESC LIMIT \$1$/.test(text)) {
      const [limit] = params;
      const rows = [...this.reports].sort((a, b) => b.id - a.id).slice(0, limit);
      return { rows, rowCount: rows.length };
    }

    if (/^SELECT u\.id, u\.bank_slug, b\.text FROM users u/.test(text)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^DELETE FROM auth_sessions WHERE user_id=\$1$/.test(text)) {
      const [userId] = params;
      this.sessions = this.sessions.filter((entry) => String(entry.user_id) !== String(userId));
      return { rows: [], rowCount: 0 };
    }
    if (/^DELETE FROM users WHERE id=\$1$/.test(text)) {
      const [id] = params;
      this.users = this.users.filter((entry) => String(entry.id) !== String(id));
      return { rows: [], rowCount: 0 };
    }
    if (/^DELETE FROM banks WHERE slug=\$1$/.test(text)) {
      const [slug] = params;
      this.banks = this.banks.filter((entry) => entry.slug !== slug);
      return { rows: [], rowCount: 0 };
    }

    throw new Error(`Unhandled SQL in fake pg: ${text}`);
  }
}

const db = new FakeDb();

process.env.DATABASE_URL = "postgres://tester:tester@127.0.0.1:5432/beasttv_fake";
process.env.POSTGRES_URL = "";
process.env.EDIT_KEY = "handler-edit-key";
process.env.CREATE_KEY = "handler-create-key";

const originalConnect = Pool.prototype.connect;
Pool.prototype.connect = async function connect() {
  return db.client();
};

const { default: handler } = await import("../api/_app.ts");

after(() => {
  Pool.prototype.connect = originalConnect;
});

beforeEach(() => {
  db.rl.length = 0;
  db.failures.length = 0;
});

let sequence = 0;
function unique(prefix) {
  sequence += 1;
  return `${prefix}${sequence}`;
}

function nextSlug(prefix) {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

async function callApi({
  method = "GET",
  url = "/",
  headers = {},
  body,
  chunks,
  remoteAddress = "127.0.0.1",
  socket,
} = {}) {
  const req = {
    method,
    url,
    headers: {},
    socket: socket ?? { remoteAddress },
  };
  for (const [name, value] of Object.entries(headers)) {
    req.headers[name.toLowerCase()] = value;
  }
  if (body !== undefined) {
    req.body = body;
  }
  if (chunks !== undefined) {
    req[Symbol.asyncIterator] = async function* iterate() {
      for (const chunk of chunks) {
        yield chunk;
      }
    };
  }
  const res = {
    statusCode: 0,
    headers: {},
    chunks: [],
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(chunk) {
      if (chunk !== undefined) {
        this.chunks.push(String(chunk));
      }
    },
  };
  await handler(req, res);
  const raw = res.chunks.join("");
  return { status: res.statusCode, headers: res.headers, body: raw ? JSON.parse(raw) : undefined };
}

async function callSilenced(options) {
  const original = console.error;
  const errors = [];
  console.error = (...args) => {
    errors.push(args.map(String).join(" "));
  };
  try {
    return { ...(await callApi(options)), errors };
  } finally {
    console.error = original;
  }
}

test("ensureSchema 失敗會重置快取並在下次請求重試，成功後回傳預設題庫與 JSON 標頭", async () => {
  db.failNext(
    "CREATE TABLE IF NOT EXISTS meta",
    Object.assign(new Error("schema down"), { code: "08006" }),
  );

  const failed = await callSilenced({ url: "/api/text?b=default" });
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.body, { error: "伺服器錯誤，請再試" });
  assert.equal(failed.headers["content-type"], "application/json; charset=utf-8");
  assert.equal(failed.headers["cache-control"], "no-store");
  assert.ok(failed.errors.some((line) => line.includes("API error 08006")));

  const retried = await callApi({ url: "/api/text?b=default" });
  assert.equal(retried.status, 200);
  assert.equal(retried.body.slug, "default");
  assert.equal(retried.body.name, "預設題庫");
  assert.equal(retried.body.title, "");
  assert.equal(retried.body.subtitle, "");
  assert.equal(typeof retried.body.text, "string");
  assert.ok(retried.body.text.trim().length > 0);
  assert.equal(typeof retried.body.updated_at, "string");
  assert.equal(db.banks.filter((bank) => bank.slug === "default").length, 1);
});

test("未知路由、錯誤方法與 config 回應", async () => {
  const notFound = await callApi({ url: "/api/unknown" });
  assert.equal(notFound.status, 404);
  assert.deepEqual(notFound.body, { detail: "Not Found" });

  const methodNotAllowed = await callApi({ method: "POST", url: "/api/config" });
  assert.equal(methodNotAllowed.status, 405);
  assert.deepEqual(methodNotAllowed.body, { detail: "Method Not Allowed" });

  const optionsNotAllowed = await callApi({ method: "OPTIONS", url: "/api/text" });
  assert.equal(optionsNotAllowed.status, 405);

  const config = await callApi({ method: "", url: "/api/config", headers: { host: "example.test" } });
  assert.equal(config.status, 200);
  assert.equal(config.body.ok, true);
  assert.equal(config.body.invite, true);
  assert.equal(config.body.backend_url, "http://example.test");
  assert.deepEqual(config.body.rules, {
    round_seconds: 90,
    rounds_per_team: 2,
    max_skips: 3,
    foul_penalty: -1,
  });
  assert.deepEqual(config.body.teams_override, []);
  assert.ok(Array.isArray(config.body.words) && config.body.words.length > 0);

  const httpsConfig = await callApi({
    method: "GET",
    url: "/api/config",
    headers: { host: "tv.example.test", "x-forwarded-proto": "https" },
  });
  assert.equal(httpsConfig.status, 200);
  assert.equal(httpsConfig.body.backend_url, "https://tv.example.test");

  const fallbackConfig = await callApi({ method: "GET", url: "/api/config", headers: {} });
  assert.equal(fallbackConfig.status, 200);
  assert.equal(fallbackConfig.body.backend_url, "http://localhost:3000");
});

test("帳號註冊、重複帳號、登入、token 過期與登出流程", async () => {
  const username = unique("alice");
  const signup = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "203.0.113.1, 10.0.0.1" },
    body: JSON.stringify({ username, password: "secret123", code: "handler-create-key" }),
  });
  assert.equal(signup.status, 200);
  assert.equal(signup.body.ok, true);
  assert.match(signup.body.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(signup.body.user.username, username);
  const slug = signup.body.bank.slug;
  assert.match(slug, /^[a-z0-9]{6}$/);
  assert.equal(signup.body.bank.name, username);
  const user = db.users.find((entry) => entry.username === username);
  const userBank = db.banks.find((entry) => entry.slug === slug);
  assert.equal(userBank.owner_id, user.id);
  assert.equal(user.bank_slug, slug);

  const duplicate = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "203.0.113.2" },
    body: { username, password: "secret123", code: "handler-create-key" },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error, "用戶名已被使用");

  const wrongPassword = await callApi({
    method: "POST",
    url: "/api/login",
    headers: { "x-forwarded-for": "203.0.113.3" },
    body: { username, password: "wrong-password" },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.body.error, "用戶名或密碼不正確");

  const ghost = await callApi({
    method: "POST",
    url: "/api/login",
    headers: { "x-forwarded-for": "203.0.113.3" },
    body: Buffer.from(JSON.stringify({ username: unique("ghost"), password: "whatever" })),
  });
  assert.equal(ghost.status, 401);

  const login = await callApi({
    method: "POST",
    url: "/api/login",
    headers: { "x-forwarded-for": "203.0.113.4" },
    body: { username, password: "secret123" },
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.ok, true);
  assert.equal(login.body.user.username, username);
  assert.deepEqual(login.body.bank, { slug, name: username });

  const me = await callApi({
    url: "/api/me",
    headers: { authorization: [`bearer   ${login.body.token}`] },
  });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.username, username);
  assert.equal(me.body.bank.slug, slug);
  assert.equal(me.body.bank.name, username);
  assert.equal(me.body.bank.chars, Array.from(userBank.text).length);

  const noAuth = await callApi({ url: "/api/me" });
  assert.equal(noAuth.status, 401);
  const nonBearer = await callApi({ url: "/api/me", headers: { authorization: "Basic abc" } });
  assert.equal(nonBearer.status, 401);
  const unknownToken = await callApi({ url: "/api/me", headers: { authorization: "Bearer not-a-real-token" } });
  assert.equal(unknownToken.status, 401);

  const session = db.sessions.find((entry) => entry.token_hash === sha256(login.body.token));
  const originalExpires = session.expires_at;
  session.expires_at = "2000-01-01T00:00:00+00:00";
  const expired = await callApi({ url: "/api/me", headers: { authorization: `Bearer ${login.body.token}` } });
  assert.equal(expired.status, 401);
  session.expires_at = originalExpires;

  const logout = await callApi({
    method: "POST",
    url: "/api/logout",
    headers: { authorization: `Bearer ${login.body.token}` },
  });
  assert.equal(logout.status, 200);
  assert.deepEqual(logout.body, { ok: true });
  const afterLogout = await callApi({ url: "/api/me", headers: { authorization: `Bearer ${login.body.token}` } });
  assert.equal(afterLogout.status, 401);

  const anonymousLogout = await callApi({ method: "POST", url: "/api/logout" });
  assert.equal(anonymousLogout.status, 200);
  const nonBearerLogout = await callApi({
    method: "POST",
    url: "/api/logout",
    headers: { authorization: "Basic abc" },
  });
  assert.equal(nonBearerLogout.status, 200);

  // userBank：bank_slug 指向不存在的題庫時，回落用 owner_id 找回擁有題庫
  user.bank_slug = "missing-bank-slug";
  const loginByOwner = await callApi({
    method: "POST",
    url: "/api/login",
    headers: { "x-forwarded-for": "203.0.113.5" },
    body: { username, password: "secret123" },
  });
  assert.equal(loginByOwner.status, 200);
  assert.deepEqual(loginByOwner.body.bank, { slug, name: username });
  assert.equal(user.bank_slug, slug);

  // 沒有題庫的帳號：bank 與 /api/me 回傳 null / 0
  const nobankName = unique("nobank");
  const nobankSignup = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "203.0.113.6" },
    body: { username: nobankName, password: "secret123", code: "handler-create-key" },
  });
  assert.equal(nobankSignup.status, 200);
  const nobankUser = db.users.find((entry) => entry.username === nobankName);
  db.banks = db.banks.filter((entry) => entry.slug !== nobankSignup.body.bank.slug);
  nobankUser.bank_slug = null;
  const nobankLogin = await callApi({
    method: "POST",
    url: "/api/login",
    headers: { "x-forwarded-for": "203.0.113.7" },
    body: { username: nobankName, password: "secret123" },
  });
  assert.equal(nobankLogin.status, 200);
  assert.deepEqual(nobankLogin.body.bank, { slug: null, name: null });
  const nobankMe = await callApi({
    url: "/api/me",
    headers: { authorization: `Bearer ${nobankLogin.body.token}` },
  });
  assert.equal(nobankMe.status, 200);
  assert.deepEqual(nobankMe.body.bank, { slug: null, name: null, chars: 0 });
});

test("註冊邀請碼、欄位驗證、限流與帳號上限", async () => {
  const wrongCode = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "198.51.100.10" },
    body: { username: "validname1", password: "secret123", code: "nope" },
  });
  assert.equal(wrongCode.status, 401);
  assert.equal(wrongCode.body.error, "邀請碼不正確");

  const badName = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "198.51.100.10" },
    body: { username: "ab", password: "secret123", code: "handler-create-key" },
  });
  assert.equal(badName.status, 400);
  assert.equal(badName.body.error, "用戶名 3-24 個字，只可用細楷英數、_ . -");

  const shortPassword = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "198.51.100.10" },
    body: { username: "validname2", password: "12345", code: "handler-create-key" },
  });
  assert.equal(shortPassword.status, 400);
  assert.equal(shortPassword.body.error, "密碼至少 6 個字");

  const numericName = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "198.51.100.10" },
    body: { username: 12345, password: 123456, code: "handler-create-key" },
  });
  assert.equal(numericName.status, 200);
  assert.equal(numericName.body.user.username, "12345");

  const booleanPassword = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "198.51.100.10" },
    body: { username: "validname3", password: true, code: "handler-create-key" },
  });
  assert.equal(booleanPassword.status, 400);
  assert.equal(booleanPassword.body.error, "密碼至少 6 個字");

  const objectName = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "198.51.100.10" },
    body: { username: { x: 1 }, password: "secret123", code: "handler-create-key" },
  });
  assert.equal(objectName.status, 400);

  const emptyBody = await callApi({ method: "POST", url: "/api/signup", chunks: [] });
  assert.equal(emptyBody.status, 401);

  const unknownIp = await callApi({
    method: "POST",
    url: "/api/signup",
    socket: {},
    body: { username: unique("noip"), password: "secret123", code: "handler-create-key" },
  });
  assert.equal(unknownIp.status, 200);
  assert.ok(db.rl.some((entry) => entry.bucket === "signup" && entry.key === "?"));

  const savedRate = db.rl.slice();
  try {
    for (let index = 0; index < 10; index += 1) {
      db.rl.push({ bucket: "signup", key: "198.51.100.11", ts: Date.now() });
    }
    const limited = await callApi({
      method: "POST",
      url: "/api/signup",
      headers: { "x-forwarded-for": ["198.51.100.11"] },
      body: { username: unique("rateuser"), password: "secret123", code: "handler-create-key" },
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.body.error, "嘗試太頻密，請遲一點再試");
  } finally {
    db.rl = savedRate;
  }

  const savedUsers = db.users.slice();
  try {
    while (db.users.length < 500) {
      db.users.push({
        id: 100000 + db.users.length,
        username: `dummy${db.users.length}`,
        pass_hash: "",
        salt: "",
        bank_slug: null,
      });
    }
    const full = await callApi({
      method: "POST",
      url: "/api/signup",
      headers: { "x-forwarded-for": "198.51.100.12" },
      body: { username: unique("newuser"), password: "secret123", code: "handler-create-key" },
    });
    assert.equal(full.status, 503);
    assert.equal(full.body.error, "帳號已滿，請聯絡主持人");
  } finally {
    db.users = savedUsers;
  }
});

test("/api/banks 權限、驗證、建立、重複 slug 與 Buffer body", async () => {
  const unauthenticated = await callApi({ url: "/api/banks" });
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.error, "未授權");

  const shortKey = await callApi({ url: "/api/banks", headers: { "x-edit-key": "bad" } });
  assert.equal(shortKey.status, 401);
  const sameLengthWrongKey = await callApi({
    url: "/api/banks",
    headers: { "x-edit-key": "wrong-key-123456" },
  });
  assert.equal(sameLengthWrongKey.status, 401);

  const listed = await callApi({ url: "/api/banks", headers: { "x-edit-key": "handler-edit-key" } });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.ok, true);
  assert.equal(listed.body.count, listed.body.items.length);
  const defaultItem = listed.body.items.find((item) => item.slug === "default");
  assert.ok(defaultItem);
  assert.equal(defaultItem.locked, false);

  const unauthCreate = await callApi({
    method: "POST",
    url: "/api/banks",
    body: { slug: nextSlug("noauth"), text: "x" },
  });
  assert.equal(unauthCreate.status, 401);

  const invalidSlug = await callApi({
    method: "POST",
    url: "/api/banks",
    headers: { "x-edit-key": "handler-edit-key" },
    body: { slug: "Bad Slug!", text: "x" },
  });
  assert.equal(invalidSlug.status, 400);
  assert.equal(invalidSlug.body.error, "slug 只可以用細楷英數同連字號（2-32 字）");

  const badText = await callApi({
    method: "POST",
    url: "/api/banks",
    headers: { "x-edit-key": "handler-edit-key" },
    body: { slug: nextSlug("badtext"), text: 123 },
  });
  assert.equal(badText.status, 400);
  assert.equal(badText.body.error, "text 要係字串");

  const slug = nextSlug("bank");
  const created = await callApi({
    method: "POST",
    url: "/api/banks",
    headers: { "x-edit-key": "handler-edit-key" },
    body: {
      slug,
      name: "  My Bank  ",
      text: "line1\r\nline2\rline3",
      title: "T".repeat(30),
      subtitle: "S".repeat(40),
      key: "bank-secret",
    },
  });
  assert.equal(created.status, 200);
  assert.deepEqual(created.body, { ok: true, slug, url: `/b/${slug}`, edit: `/edit?b=${slug}` });
  const stored = db.banks.find((bank) => bank.slug === slug);
  assert.equal(stored.name, "My Bank");
  assert.equal(stored.text, "line1\nline2\nline3");
  assert.equal(stored.title, "T".repeat(24));
  assert.equal(stored.subtitle, "S".repeat(36));
  assert.equal(stored.key_hash, sha256("bank-secret"));

  const duplicate = await callApi({
    method: "POST",
    url: "/api/banks",
    headers: { "x-edit-key": "handler-edit-key" },
    body: { slug, text: "again" },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error, "slug 已存在");

  const bufferSlug = nextSlug("buffer");
  const createdFromBuffer = await callApi({
    method: "POST",
    url: "/api/banks",
    headers: { "x-edit-key": "handler-edit-key" },
    body: Buffer.from(JSON.stringify({ slug: bufferSlug, text: "buffer body" })),
  });
  assert.equal(createdFromBuffer.status, 200);
  const storedBuffer = db.banks.find((bank) => bank.slug === bufferSlug);
  assert.equal(storedBuffer.name, bufferSlug);
  assert.equal(storedBuffer.key_hash, null);
});

test("/api/newbank 驗證、每日與總量配額、成功建立與 IP 解析", async () => {
  const wrongCode = await callApi({
    method: "POST",
    url: "/api/newbank",
    body: { code: "bad", name: "Bank X", key: "1234" },
  });
  assert.equal(wrongCode.status, 401);
  assert.equal(wrongCode.body.error, "開庫碼不正確");

  const missingName = await callApi({
    method: "POST",
    url: "/api/newbank",
    body: { code: "handler-create-key", name: "   ", key: "1234" },
  });
  assert.equal(missingName.status, 400);
  assert.equal(missingName.body.error, "請填題庫名稱");

  const shortKey = await callApi({
    method: "POST",
    url: "/api/newbank",
    body: { code: "handler-create-key", name: "Bank X", key: "123" },
  });
  assert.equal(shortKey.status, 400);
  assert.equal(shortKey.body.error, "密碼至少 4 個字");

  const badText = await callApi({
    method: "POST",
    url: "/api/newbank",
    body: { code: "handler-create-key", name: "Bank X", key: "1234", text: 5 },
  });
  assert.equal(badText.status, 400);
  assert.equal(badText.body.error, "text 要係字串");

  const tooBig = await callApi({
    method: "POST",
    url: "/api/newbank",
    body: { code: "handler-create-key", name: "Bank X", key: "1234", text: "a".repeat(200001) },
  });
  assert.equal(tooBig.status, 413);
  assert.equal(tooBig.body.error, "題庫太大（上限 20 萬字）");

  const name = unique("newbank");
  const payload = JSON.stringify({
    code: "handler-create-key",
    name,
    key: "key-1234",
    text: "題目一\r\n題目二\r題目三",
  });
  const first = await callApi({
    method: "POST",
    url: "/api/newbank",
    headers: { "x-forwarded-for": " , proxied", "x-real-ip": "192.0.2.9" },
    chunks: [Buffer.from(payload.slice(0, 10)), payload.slice(10)],
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.ok, true);
  assert.equal(first.body.name, name);
  assert.match(first.body.slug, /^[a-z0-9]{6}$/);
  assert.equal(first.body.play, `/b/${first.body.slug}`);
  assert.equal(first.body.edit, `/edit?b=${first.body.slug}`);
  const stored = db.banks.find((bank) => bank.slug === first.body.slug);
  assert.equal(stored.created_ip, "192.0.2.9");
  assert.equal(stored.text, "題目一\n題目二\n題目三");
  assert.equal(stored.key_hash, sha256("key-1234"));

  for (let index = 0; index < 4; index += 1) {
    const extra = await callApi({
      method: "POST",
      url: "/api/newbank",
      headers: { "x-forwarded-for": "192.0.2.9" },
      body: { code: "handler-create-key", name: `${name}-${index}`, key: "key-1234" },
    });
    assert.equal(extra.status, 200);
    assert.equal(db.banks.find((bank) => bank.slug === extra.body.slug).created_ip, "192.0.2.9");
  }
  const sixth = await callApi({
    method: "POST",
    url: "/api/newbank",
    headers: { "x-forwarded-for": "192.0.2.9" },
    body: { code: "handler-create-key", name: `${name}-6`, key: "key-1234" },
  });
  assert.equal(sixth.status, 429);
  assert.equal(sixth.body.error, "今日開庫次數已用完（每日 5 份）");

  const savedBanks = db.banks.slice();
  try {
    while (db.banks.length < 120) {
      db.banks.push({
        slug: `dummy-bank-${db.banks.length}`,
        name: "dummy",
        text: "",
        title: "",
        subtitle: "",
        key_hash: null,
        owner_id: null,
        created_at: "2000-01-01T00:00:00+00:00",
        updated_at: "2000-01-01T00:00:00+00:00",
        created_ip: "203.0.113.250",
      });
    }
    const full = await callApi({
      method: "POST",
      url: "/api/newbank",
      headers: { "x-forwarded-for": "192.0.2.10" },
      body: { code: "handler-create-key", name: "overflow", key: "key-1234" },
    });
    assert.equal(full.status, 429);
    assert.equal(full.body.error, "題庫數量已滿，請聯絡管理員");
  } finally {
    db.banks = savedBanks;
  }
});

test("/api/findbank 驗證、密碼比對、查無結果與限流", async () => {
  const missing = await callApi({
    method: "POST",
    url: "/api/findbank",
    body: { name: "x" },
  });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, "請填題庫名稱同密碼");

  const slug = nextSlug("find");
  const name = `Findable ${slug}`;
  const created = await callApi({
    method: "POST",
    url: "/api/banks",
    headers: { "x-edit-key": "handler-edit-key" },
    body: { slug, name, key: "find-secret" },
  });
  assert.equal(created.status, 200);

  const found = await callApi({
    method: "POST",
    url: "/api/findbank",
    body: JSON.stringify({ name: name.toLowerCase(), key: "find-secret" }),
  });
  assert.equal(found.status, 200);
  assert.deepEqual(found.body, { ok: true, count: 1, items: [{ slug, name }] });

  const wrong = await callApi({
    method: "POST",
    url: "/api/findbank",
    body: { name, key: "nope" },
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.error, "名稱或密碼不正確");

  const unprotected = await callApi({
    method: "POST",
    url: "/api/findbank",
    body: { name: "預設題庫", key: "anything" },
  });
  assert.equal(unprotected.status, 401);

  const savedRate = db.rl.slice();
  try {
    for (let index = 0; index < 20; index += 1) {
      db.rl.push({ bucket: "find", key: "198.51.100.77", ts: Date.now() });
    }
    const limited = await callApi({
      method: "POST",
      url: "/api/findbank",
      headers: { "x-forwarded-for": "198.51.100.77" },
      body: { name, key: "find-secret" },
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.body.error, "嘗試太頻密，請 10 分鐘後再試");
  } finally {
    db.rl = savedRate;
  }
});

test("/api/text GET：slug 正規化、找不到與 check 權限判斷", async () => {
  const fallback = await callApi({ url: "/api/text?b=NOT%20VALID" });
  assert.equal(fallback.status, 200);
  assert.equal(fallback.body.slug, "default");

  const missing = await callApi({ url: "/api/text?b=missing-bank" });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error, "找不到題庫");

  const missingCheck = await callApi({ url: "/api/text?b=missing-bank&check=1" });
  assert.equal(missingCheck.status, 404);
  assert.equal(missingCheck.body.error, "找不到題庫");

  const slug = nextSlug("check");
  const created = await callApi({
    method: "POST",
    url: "/api/banks",
    headers: { "x-edit-key": "handler-edit-key" },
    body: { slug, name: "Check Bank", text: "abc", key: "check-key" },
  });
  assert.equal(created.status, 200);

  const checkNoKey = await callApi({ url: `/api/text?b=${slug}&check=1` });
  assert.equal(checkNoKey.status, 200);
  assert.deepEqual(checkNoKey.body, { ok: false, protected: true });

  const checkWrongKey = await callApi({
    url: `/api/text?b=${slug}&check=1`,
    headers: { "x-edit-key": "wrong-key-123456" },
  });
  assert.deepEqual(checkWrongKey.body, { ok: false, protected: true });

  const checkBankKey = await callApi({
    url: `/api/text?b=${slug}&check=1`,
    headers: { "x-edit-key": "check-key" },
  });
  assert.deepEqual(checkBankKey.body, { ok: true, protected: true });

  const checkMaster = await callApi({
    url: `/api/text?b=${slug}&check=1`,
    headers: { "x-edit-key": "handler-edit-key" },
  });
  assert.deepEqual(checkMaster.body, { ok: true, protected: true });

  const normal = await callApi({ url: `/api/text?b=${slug}&check=0` });
  assert.equal(normal.status, 200);
  assert.equal(normal.body.slug, slug);
  assert.equal(normal.body.name, "Check Bank");
  assert.equal(normal.body.text, "abc");
  assert.equal(normal.body.title, "");
  assert.equal(normal.body.subtitle, "");
});

test("/api/text PUT：權限（主人 token／其他用戶／銀行密碼／master key）、驗證與更新", async () => {
  const missing = await callApi({
    method: "PUT",
    url: "/api/text?b=absent-bank",
    headers: { "x-edit-key": "handler-edit-key" },
    body: { text: "x" },
  });
  assert.equal(missing.status, 404);

  const owner = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "203.0.113.21" },
    body: { username: unique("owner"), password: "secret123", code: "handler-create-key" },
  });
  assert.equal(owner.status, 200);
  const ownerUser = db.users.find((entry) => entry.username === owner.body.user.username);
  const ownerBank = db.banks.find((entry) => entry.slug === owner.body.bank.slug);

  const noAuth = await callApi({
    method: "PUT",
    url: `/api/text?b=${ownerBank.slug}`,
    body: { text: "hack" },
  });
  assert.equal(noAuth.status, 401);

  const other = await callApi({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "203.0.113.22" },
    body: { username: unique("other"), password: "secret123", code: "handler-create-key" },
  });
  assert.equal(other.status, 200);
  const otherPut = await callApi({
    method: "PUT",
    url: `/api/text?b=${ownerBank.slug}`,
    headers: { authorization: `Bearer ${other.body.token}` },
    body: { text: "hack" },
  });
  assert.equal(otherPut.status, 401);

  const badText = await callApi({
    method: "PUT",
    url: `/api/text?b=${ownerBank.slug}`,
    headers: { authorization: `Bearer ${owner.body.token}` },
    body: { text: 123 },
  });
  assert.equal(badText.status, 400);
  assert.equal(badText.body.error, "text 要係字串");

  const badTitle = await callApi({
    method: "PUT",
    url: `/api/text?b=${ownerBank.slug}`,
    headers: { authorization: `Bearer ${owner.body.token}` },
    body: { text: "ok", title: 5 },
  });
  assert.equal(badTitle.status, 400);
  assert.equal(badTitle.body.error, "title 要係字串");

  const badSubtitle = await callApi({
    method: "PUT",
    url: `/api/text?b=${ownerBank.slug}`,
    headers: { authorization: `Bearer ${owner.body.token}` },
    body: { text: "ok", subtitle: 5 },
  });
  assert.equal(badSubtitle.status, 400);
  assert.equal(badSubtitle.body.error, "subtitle 要係字串");

  const tooBig = await callApi({
    method: "PUT",
    url: `/api/text?b=${ownerBank.slug}`,
    headers: { authorization: `Bearer ${owner.body.token}` },
    body: { text: "a".repeat(200001) },
  });
  assert.equal(tooBig.status, 413);
  assert.equal(tooBig.body.error, "題庫太大（上限 20 萬字）");

  const updated = await callApi({
    method: "PUT",
    url: `/api/text?b=${ownerBank.slug}`,
    headers: { authorization: `Bearer ${owner.body.token}` },
    body: {
      text: "貓😀\r\n茶\r第二行",
      title: " 午茶 ",
      subtitle: " 香港 ",
    },
  });
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.body, { ok: true, slug: ownerBank.slug, chars: 8 });
  assert.equal(ownerBank.text, "貓😀\n茶\n第二行");
  assert.equal(ownerBank.title, "午茶");
  assert.equal(ownerBank.subtitle, "香港");

  ownerBank.title = "keep";
  ownerBank.subtitle = "keep2";
  const nullTitles = await callApi({
    method: "PUT",
    url: `/api/text?b=${ownerBank.slug}`,
    headers: { "x-edit-key": "handler-edit-key" },
    body: { text: "plain", title: null },
  });
  assert.equal(nullTitles.status, 200);
  assert.equal(ownerBank.title, "keep");
  assert.equal(ownerBank.subtitle, "keep2");
  assert.equal(ownerBank.text, "plain");

  ownerBank.owner_id = -1;
  const byUserBankSlug = await callApi({
    method: "PUT",
    url: `/api/text?b=${ownerBank.slug}`,
    headers: { authorization: `Bearer ${owner.body.token}` },
    body: { text: "owner via bank_slug" },
  });
  assert.equal(byUserBankSlug.status, 200);
  assert.equal(ownerBank.text, "owner via bank_slug");
  assert.equal(ownerUser.bank_slug, ownerBank.slug);

  const keyedSlug = nextSlug("keyed");
  const keyedCreate = await callApi({
    method: "POST",
    url: "/api/banks",
    headers: { "x-edit-key": "handler-edit-key" },
    body: { slug: keyedSlug, name: "Keyed Bank", key: "edit-secret" },
  });
  assert.equal(keyedCreate.status, 200);

  const wrongBankKey = await callApi({
    method: "PUT",
    url: `/api/text?b=${keyedSlug}`,
    headers: { "x-edit-key": "wrong-secret" },
    body: { text: "nope" },
  });
  assert.equal(wrongBankKey.status, 401);

  const byBankKey = await callApi({
    method: "PUT",
    url: `/api/text?b=${keyedSlug}`,
    headers: { "x-edit-key": "edit-secret" },
    body: { text: "via bank key", title: "T", subtitle: "S" },
  });
  assert.equal(byBankKey.status, 200);
  assert.equal(byBankKey.body.chars, "via bank key".length);
  const keyedBank = db.banks.find((entry) => entry.slug === keyedSlug);
  assert.equal(keyedBank.text, "via bank key");
  assert.equal(keyedBank.title, "T");
  assert.equal(keyedBank.subtitle, "S");
});

test("/api/report POST 成功、重複提交、串流 body、驗證、限流與清理", async () => {
  const firstBody = { kind: "blank", ua: "Mozilla", vw: 1024, vh: 768 };
  const first = await callApi({
    method: "POST",
    url: "/api/report",
    headers: { "x-forwarded-for": "203.0.113.31" },
    body: firstBody,
  });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { ok: true });

  const duplicate = await callApi({
    method: "POST",
    url: "/api/report",
    headers: { "x-forwarded-for": "203.0.113.31" },
    body: firstBody,
  });
  assert.equal(duplicate.status, 200);
  const duplicateRows = db.reports.filter((report) => report.body === JSON.stringify(firstBody));
  assert.equal(duplicateRows.length, 2);
  assert.equal(duplicateRows[0].vw, 1024);
  assert.equal(duplicateRows[0].vh, 768);

  const payload = JSON.stringify({ kind: "stream", ua: "ua-stream" });
  const streamed = await callApi({
    method: "POST",
    url: "/api/report",
    headers: { "x-forwarded-for": "203.0.113.32" },
    chunks: [payload.slice(0, 8), payload.slice(8)],
  });
  assert.equal(streamed.status, 200);
  const streamRow = db.reports.find((report) => report.kind === "stream");
  assert.ok(streamRow);
  assert.equal(streamRow.vw, null);
  assert.equal(streamRow.vh, null);
  assert.equal(JSON.parse(streamRow.body).kind, "stream");

  const long = await callApi({
    method: "POST",
    url: "/api/report",
    headers: { "x-forwarded-for": "203.0.113.33" },
    body: { kind: "k".repeat(100), ua: "u".repeat(400) },
  });
  assert.equal(long.status, 200);
  const longRow = db.reports.at(-1);
  assert.equal(longRow.kind.length, 40);
  assert.equal(longRow.ua.length, 300);

  const arrayBody = await callApi({
    method: "POST",
    url: "/api/report",
    headers: { "x-forwarded-for": "203.0.113.34" },
    body: [],
  });
  assert.equal(arrayBody.status, 400);
  assert.equal(arrayBody.body.error, "body 要係物件");

  const parsedNonObject = await callApi({
    method: "POST",
    url: "/api/report",
    headers: { "x-forwarded-for": "203.0.113.35" },
    body: "[1,2,3]",
  });
  assert.equal(parsedNonObject.status, 400);

  const savedRate = db.rl.slice();
  try {
    for (let index = 0; index < 40; index += 1) {
      db.rl.push({ bucket: "report", key: "198.51.100.88", ts: Date.now() });
    }
    const limited = await callApi({
      method: "POST",
      url: "/api/report",
      headers: { "x-forwarded-for": "198.51.100.88" },
      body: { kind: "limited" },
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.body.error, "回報太頻密");
  } finally {
    db.rl = savedRate;
  }

  const savedReports = db.reports.slice();
  const savedNextReportId = db.nextReportId;
  try {
    db.nextReportId = 10000;
    for (let index = 0; index < 401; index += 1) {
      db.reports.push({
        id: 1000 + index,
        created_at: "2000-01-01T00:00:00+00:00",
        kind: "dummy",
        ua: "",
        vw: null,
        vh: null,
        body: "{}",
      });
    }
    const cleanup = await callApi({
      method: "POST",
      url: "/api/report",
      headers: { "x-forwarded-for": "203.0.113.36" },
      body: { kind: "cleanup" },
    });
    assert.equal(cleanup.status, 200);
    assert.equal(db.reports.length, 200);
    assert.ok(db.reports.some((report) => report.kind === "cleanup"));
  } finally {
    db.reports = savedReports;
    db.nextReportId = savedNextReportId;
  }
});

test("/api/report GET：權限與 limit 邊界", async () => {
  const unauthenticated = await callApi({ url: "/api/report" });
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.error, "未授權");

  const wrongKey = await callApi({ url: "/api/report", headers: { "x-edit-key": "bad" } });
  assert.equal(wrongKey.status, 401);

  const list = await callApi({
    url: "/api/report?limit=1",
    headers: { "x-edit-key": "handler-edit-key" },
  });
  assert.equal(list.status, 200);
  assert.equal(list.body.ok, true);
  assert.equal(list.body.count, list.body.items.length);
  assert.ok(list.body.items.length <= 1);

  const cases = [
    ["?limit=abc", 20],
    ["?limit=-5", 1],
    ["?limit=999", 100],
    ["?limit=0", 1],
    ["", 20],
  ];
  for (const [suffix, expected] of cases) {
    const response = await callApi({
      url: `/api/report${suffix}`,
      headers: { "x-edit-key": "handler-edit-key" },
    });
    assert.equal(response.status, 200);
    const query = [...db.queries].reverse().find((entry) =>
      entry.sql.startsWith("SELECT id, created_at, kind, vw, vh, body FROM reports ORDER BY id DESC LIMIT $1"));
    assert.equal(query.params[0], expected);
  }
});

test("/api/login 限流：IP 維度與帳號維度", async () => {
  const savedRate = db.rl.slice();
  try {
    for (let index = 0; index < 30; index += 1) {
      db.rl.push({ bucket: "login", key: "198.51.100.66", ts: Date.now() });
    }
    const ipLimited = await callApi({
      method: "POST",
      url: "/api/login",
      headers: { "x-forwarded-for": "198.51.100.66" },
      body: { username: "someone", password: "whatever" },
    });
    assert.equal(ipLimited.status, 429);
    assert.equal(ipLimited.body.error, "嘗試太頻密，請 10 分鐘後再試");

    const ip = "198.51.100.67";
    const username = "rateuser";
    for (let index = 0; index < 8; index += 1) {
      db.rl.push({ bucket: "login_u", key: `${ip}|${username}`, ts: Date.now() });
    }
    const accountLimited = await callApi({
      method: "POST",
      url: "/api/login",
      headers: { "x-forwarded-for": ip },
      body: { username, password: "whatever" },
    });
    assert.equal(accountLimited.status, 429);
  } finally {
    db.rl = savedRate;
  }
});

test("handler 統一捕捉 500（非物件 body、壞 JSON、原始例外與 rollback 失敗）", async () => {
  const arrayBody = await callSilenced({
    method: "POST",
    url: "/api/signup",
    body: Buffer.from("[]"),
  });
  assert.equal(arrayBody.status, 500);
  assert.ok(arrayBody.errors.some((line) => line.includes("API error TypeError")));

  const malformed = await callSilenced({
    method: "POST",
    url: "/api/signup",
    body: "{",
  });
  assert.equal(malformed.status, 500);
  assert.ok(malformed.errors.some((line) => line.includes("API error SyntaxError")));

  db.failNext("INSERT INTO reports", new Error("report boom"));
  db.failNext("ROLLBACK", new Error("rollback boom"));
  const rolledBack = await callSilenced({
    method: "POST",
    url: "/api/report",
    headers: { "x-forwarded-for": "203.0.113.41" },
    body: { kind: "boom" },
  });
  assert.equal(rolledBack.status, 500);
  assert.deepEqual(rolledBack.body, { error: "伺服器錯誤，請再試" });
  assert.ok(rolledBack.errors.some((line) => line.includes("API error Error")));
  assert.ok(rolledBack.errors.some((line) => line.includes("API transaction rollback failed Error")));

  db.failNext("SELECT count(*) AS n FROM users", "boom");
  const primitive = await callSilenced({
    method: "POST",
    url: "/api/signup",
    headers: { "x-forwarded-for": "203.0.113.42" },
    body: { username: unique("primm"), password: "secret123", code: "handler-create-key" },
  });
  assert.equal(primitive.status, 500);
  assert.ok(primitive.errors.some((line) => line.includes("API error UnknownError")));
});

test("/api/tv/banks 與 /api/tv/bank：公開唯讀、排序、words 正規化與快取標頭", async () => {
  const saved = db.tvBanks.slice();
  try {
    db.tvBanks = [
      { id: "food", name: " 港式小食 ", words: [" 雞蛋仔 ", "", "菠蘿包", 7, null], sort_order: 2 },
      { id: "place", name: "香港地標", words: JSON.stringify(["山頂纜車", " 天星小輪 "]), sort_order: 0 },
      { id: "music", name: "", words: "陳奕迅\n\n MIRROR \n", sort_order: 1 },
    ];
    const expected = [
      { id: "place", name: "香港地標", words: ["山頂纜車", "天星小輪"] },
      { id: "music", name: "music", words: ["陳奕迅", "MIRROR"] },
      { id: "food", name: "港式小食", words: ["雞蛋仔", "菠蘿包"] },
    ];

    const list = await callApi({ url: "/api/tv/banks" });
    assert.equal(list.status, 200);
    assert.equal(list.headers["content-type"], "application/json; charset=utf-8");
    assert.equal(
      list.headers["cache-control"],
      "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
    );
    assert.deepEqual(list.body, expected);
    assert.ok(db.queries.some((entry) => entry.sql.includes("CREATE TABLE IF NOT EXISTS tv_banks")));

    const single = await callApi({ url: "/api/tv/bank?id=food" });
    assert.equal(single.status, 200);
    assert.equal(single.headers["cache-control"], list.headers["cache-control"]);
    assert.deepEqual(single.body, expected[2]);

    const missingRow = await callApi({ url: `/api/tv/bank?id=${encodeURIComponent("香港")}` });
    assert.equal(missingRow.status, 404);
    assert.deepEqual(missingRow.body, { error: "找不到題庫" });
    assert.equal(missingRow.headers["cache-control"], "no-store");

    const injection = await callApi({
      url: `/api/tv/bank?id=${encodeURIComponent("food' OR 1=1 --")}`,
    });
    assert.equal(injection.status, 404);
    const injectionQuery = [...db.queries].reverse().find((entry) =>
      entry.sql.startsWith("SELECT id,name,words FROM tv_banks WHERE id=$1"));
    assert.equal(injectionQuery.params[0], "food' OR 1=1 --");

    for (const url of ["/api/tv/bank", "/api/tv/bank?id=", "/api/tv/bank?id=%20%20"]) {
      const missing = await callApi({ url });
      assert.equal(missing.status, 400);
      assert.deepEqual(missing.body, { error: "缺少題庫 id" });
      assert.equal(missing.headers["cache-control"], "no-store");
    }

    for (const url of ["/api/tv/banks", "/api/tv/bank?id=food"]) {
      const post = await callApi({ method: "POST", url });
      assert.equal(post.status, 405);
      assert.deepEqual(post.body, { detail: "Method Not Allowed" });
      assert.equal(post.headers["cache-control"], "no-store");
    }

    db.tvBanks = [{ id: "place", name: "香港地標", words: { not: "array" }, sort_order: 0 }];
    const invalidWords = await callApi({ url: "/api/tv/banks" });
    assert.equal(invalidWords.status, 200);
    assert.deepEqual(invalidWords.body, [{ id: "place", name: "香港地標", words: [] }]);

    db.tvBanks = [];
    const empty = await callApi({ url: "/api/tv/banks" });
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, []);
    assert.equal(empty.headers["cache-control"], list.headers["cache-control"]);
  } finally {
    db.tvBanks = saved;
  }
});

test("/api/tv/banks 資料庫錯誤時回 500 且不快取", async () => {
  db.failNext("FROM tv_banks", new Error("tv banks down"));
  const failed = await callSilenced({ url: "/api/tv/banks" });
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.body, { error: "伺服器錯誤，請再試" });
  assert.equal(failed.headers["cache-control"], "no-store");
  assert.ok(failed.errors.some((line) => line.includes("API error Error")));
});
