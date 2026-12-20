import { randomBytes, randomInt, scrypt, createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { PoolClient, QueryResultRow } from "pg";
import { Pool } from "pg";

type VercelRequest = IncomingMessage & { body?: unknown };
type VercelResponse = ServerResponse;
type JsonObject = Record<string, unknown>;
type ApiResponse = { status: number; body: unknown; cacheControl?: string };
type BankRules = {
  sec: number;
  roundsPer: number;
  allowSkip: boolean;
  skipCap: number;
  skipPenalty: boolean;
  foulPenalty: boolean;
};
type BankRow = QueryResultRow & {
  slug: string;
  name: string | null;
  text: string;
  title?: string | null;
  subtitle?: string | null;
  rules?: BankRules | string | null;
  key_hash: string | null;
  owner_id?: number | string | null;
  updated_at?: string;
};
type UserRow = QueryResultRow & {
  id: number | string;
  username: string;
  pass_hash?: string;
  salt?: string;
  bank_slug: string | null;
};
type TvBankRow = QueryResultRow & {
  id: string;
  name: string | null;
  words: unknown;
};

const ROOT = process.cwd();
const EDIT_KEY = process.env.EDIT_KEY ?? "";
const CREATE_KEY = process.env.CREATE_KEY ?? "";
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const USER_RE = /^[a-z0-9_.-]{3,24}$/;
const MISSING_DATABASE_URL = "MISSING_DATABASE_URL";
const TV_BANKS_CACHE_CONTROL = "public, max-age=60, s-maxage=300, stale-while-revalidate=600";

let pool: Pool | undefined;
let schemaPromise: Promise<void> | undefined;

function database(): Pool {
  const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
  if (!connectionString) {
    throw new Error(MISSING_DATABASE_URL);
  }
  pool ??= new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });
  return pool;
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    const value = await work(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("API transaction rollback failed", errorCode(rollbackError));
    }
    throw error;
  } finally {
    client.release();
  }
}

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String(error.code);
  }
  return error instanceof Error ? error.name : "UnknownError";
}

function response(status: number, body: unknown): ApiResponse {
  return { status, body };
}

function ok(body: unknown, cacheControl?: string): ApiResponse {
  return cacheControl ? { status: 200, body, cacheControl } : { status: 200, body };
}

function fail(status: number, error: string): ApiResponse {
  return response(status, { error });
}

function sendJson(res: VercelResponse, result: ApiResponse): void {
  res.statusCode = result.status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", result.cacheControl ?? "no-store");
  res.end(JSON.stringify(result.body));
}

function header(req: VercelRequest, name: string): string {
  const value = req.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !Buffer.isBuffer(value);
}

function parseJsonText(text: string): unknown {
  return text ? JSON.parse(text) : {};
}

function parseRequestBody(body: unknown): unknown {
  if (typeof body === "string") {
    return parseJsonText(body);
  }
  if (Buffer.isBuffer(body)) {
    return parseJsonText(new TextDecoder("utf-8").decode(body));
  }
  return body;
}

async function requestJson(req: VercelRequest): Promise<unknown> {
  if (req.body !== undefined) {
    return parseRequestBody(req.body);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return parseJsonText(new TextDecoder("utf-8").decode(Buffer.concat(chunks)));
}

async function requestBody(req: VercelRequest): Promise<JsonObject> {
  const value = await requestJson(req);
  if (isObject(value)) {
    return value;
  }
  throw new TypeError("Request body must be a JSON object");
}

function now(): string {
  return `${new Date().toISOString().slice(0, 19)}+00:00`;
}

function charLength(value: string): number {
  return Array.from(value).length;
}

function truncate(value: string, limit: number): string {
  return Array.from(value).slice(0, limit).join("");
}

function textValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function normalizeRules(raw: unknown): BankRules {
  let obj: JsonObject = {};
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isObject(parsed)) obj = parsed;
    } catch {
      obj = {};
    }
  } else if (isObject(raw)) {
    obj = raw;
  }
  const secNum = Number(obj.sec);
  const sec = Number.isFinite(secNum) && secNum > 0 ? Math.max(5, Math.min(600, Math.round(secNum))) : 90;
  const rpNum = Number(obj.roundsPer);
  const roundsPer = Number.isFinite(rpNum) && rpNum > 0 ? Math.max(1, Math.min(5, Math.round(rpNum))) : 2;
  const allowSkip = obj.allowSkip !== false;
  const rawCap = obj.skipCap;
  const capNum = Number(rawCap);
  const skipCap = (rawCap === 0 || rawCap === "0")
    ? 0
    : (Number.isFinite(capNum) && capNum > 0 ? Math.max(1, Math.min(10, Math.round(capNum))) : 3);
  const skipPenalty = allowSkip ? Boolean(obj.skipPenalty) : false;
  const foulPenalty = obj.foulPenalty === undefined ? true : Boolean(obj.foulPenalty);
  return { sec, roundsPer, allowSkip, skipCap, skipPenalty, foulPenalty };
}

function compareDigest(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function seedItemText(item: unknown): string {
  if (typeof item === "string") {
    return item;
  }
  if (isObject(item)) {
    return textValue(item.t);
  }
  return "";
}

function seedText(): string {
  const plainPath = join(ROOT, "godot", "assets", "data", "seed.txt");
  if (existsSync(plainPath)) {
    const rows = readFileSync(plainPath, "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (rows.length) {
      return rows.join("\n");
    }
  }

  const jsonPath = join(ROOT, "samples", "hk-icebreaker.json");
  if (!existsSync(jsonPath)) {
    return "";
  }
  const seed: unknown = JSON.parse(readFileSync(jsonPath, "utf8"));
  if (!isObject(seed) || !Array.isArray(seed.decks)) {
    return "";
  }
  const out: string[] = [];
  for (const deck of seed.decks) {
    if (!isObject(deck) || !Array.isArray(deck.items)) {
      continue;
    }
    for (const item of deck.items) {
      const value = seedItemText(item);
      if (value.trim()) {
        out.push(value.trim());
      }
    }
  }
  return out.join("\n");
}

async function ensureSchema(): Promise<void> {
  schemaPromise ??= transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(724193851)");
    await client.query("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
    await client.query(
      "CREATE TABLE IF NOT EXISTS reports (" +
      "id BIGSERIAL PRIMARY KEY, created_at TEXT NOT NULL, " +
      "kind TEXT, ua TEXT, vw INT, vh INT, body TEXT)",
    );
    await client.query(
      "CREATE TABLE IF NOT EXISTS banks (" +
      "slug TEXT PRIMARY KEY, name TEXT, text TEXT NOT NULL DEFAULT '', " +
      "title TEXT DEFAULT '', subtitle TEXT DEFAULT '', key_hash TEXT, " +
      "created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    );
    await client.query(
      "CREATE TABLE IF NOT EXISTS tv_banks (" +
      "id TEXT PRIMARY KEY, name TEXT NOT NULL, words JSONB NOT NULL DEFAULT '[]'::jsonb, " +
      "sort_order INT NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    );
    await client.query("ALTER TABLE banks ADD COLUMN IF NOT EXISTS created_ip TEXT");
    await client.query("ALTER TABLE banks ADD COLUMN IF NOT EXISTS owner_id INT");
    await client.query("ALTER TABLE banks ADD COLUMN IF NOT EXISTS rules JSONB");
    await client.query(
      "CREATE TABLE IF NOT EXISTS users (" +
      "id BIGSERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, " +
      "pass_hash TEXT NOT NULL, salt TEXT NOT NULL, " +
      "created_at TEXT NOT NULL, bank_slug TEXT)",
    );
    await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen TEXT");
    await client.query(
      "CREATE TABLE IF NOT EXISTS auth_sessions (" +
      "token_hash TEXT PRIMARY KEY, user_id INT NOT NULL, " +
      "created_at TEXT NOT NULL, expires_at TEXT NOT NULL)",
    );
    await client.query(
      "CREATE TABLE IF NOT EXISTS rl (id BIGSERIAL PRIMARY KEY, bucket TEXT NOT NULL, " +
      "key TEXT NOT NULL, ts TIMESTAMPTZ NOT NULL DEFAULT now())",
    );
    await client.query("CREATE INDEX IF NOT EXISTS rl_lookup ON rl (bucket, key, ts)");
    await client.query("CREATE INDEX IF NOT EXISTS rl_ts ON rl (ts)");

    const existing = await client.query("SELECT 1 FROM banks WHERE slug='default'");
    if (existing.rowCount === 0) {
      const metaText = await client.query<{ value: string }>("SELECT value FROM meta WHERE key='text'");
      const metaTitle = await client.query<{ value: string }>("SELECT value FROM meta WHERE key='title'");
      const metaSubtitle = await client.query<{ value: string }>("SELECT value FROM meta WHERE key='subtitle'");
      const timestamp = now();
      await client.query(
        "INSERT INTO banks (slug,name,text,title,subtitle,key_hash,created_at,updated_at) " +
        "VALUES ('default','預設題庫',$1,$2,$3,NULL,$4,$4) ON CONFLICT (slug) DO NOTHING",
        [
          metaText.rows[0]?.value ?? seedText(),
          metaTitle.rows[0]?.value ?? "",
          metaSubtitle.rows[0]?.value ?? "",
          timestamp,
        ],
      );
    }
  }).catch((error: unknown) => {
    schemaPromise = undefined;
    throw error;
  });
  await schemaPromise;
}

async function withSchema<T>(work: () => Promise<T>): Promise<T> {
  await ensureSchema();
  return work();
}

async function getBank(client: PoolClient, slug: string): Promise<BankRow | undefined> {
  const result = await client.query<BankRow>(
    "SELECT slug,name,text,title,subtitle,rules,key_hash,owner_id,updated_at FROM banks WHERE slug=$1",
    [slug],
  );
  return result.rows[0];
}

async function tooMany(
  client: PoolClient,
  bucket: string,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const result = await client.query<{ n: string }>(
    "SELECT count(*) AS n FROM rl WHERE bucket=$1 AND key=$2 " +
    "AND ts > now() - make_interval(secs => $3)",
    [bucket, key, windowSeconds],
  );
  if (Number(result.rows[0]?.n ?? 0) >= limit) {
    return true;
  }
  await client.query("INSERT INTO rl (bucket,key) VALUES ($1,$2)", [bucket, key]);
  if (randomInt(50) === 0) {
    await client.query("DELETE FROM rl WHERE ts < now() - interval '1 day'");
  }
  return false;
}

function clientIp(req: VercelRequest): string {
  const forwarded = header(req, "x-forwarded-for");
  const first = forwarded.split(",")[0]?.trim();
  return first || req.socket.remoteAddress || "?";
}

function bankKeyOk(req: VercelRequest, bank: BankRow | undefined): boolean {
  const supplied = header(req, "x-edit-key");
  if (EDIT_KEY && compareDigest(supplied, EDIT_KEY)) {
    return true;
  }
  const stored = bank?.key_hash;
  return Boolean(stored) && compareDigest(sha256(supplied), stored ?? "");
}

function masterKeyOk(req: VercelRequest): boolean {
  return Boolean(EDIT_KEY) && compareDigest(header(req, "x-edit-key"), EDIT_KEY);
}

function normalizeSlug(value: string | null): string {
  const slug = (value || "default").trim().toLowerCase();
  return SLUG_RE.test(slug) ? slug : "default";
}

function passwordHash(password: string, salt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      Buffer.from(salt, "hex"),
      32,
      { N: 2 ** 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, derivedKey) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(derivedKey.toString("hex"));
      },
    );
  });
}

function newToken(): string {
  return randomBytes(32).toString("base64url");
}

async function issueToken(client: PoolClient, userId: number | string): Promise<string> {
  const token = newToken();
  const timestamp = new Date();
  const createdAt = timestamp.toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const expiresAt = new Date(timestamp.getTime() + 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "+00:00");
  await client.query("DELETE FROM auth_sessions WHERE expires_at::timestamptz < now()");
  await client.query(
    "INSERT INTO auth_sessions (token_hash,user_id,created_at,expires_at) VALUES ($1,$2,$3,$4)",
    [sha256(token), userId, createdAt, expiresAt],
  );
  return token;
}

function bearerToken(req: VercelRequest): string {
  const auth = header(req, "authorization");
  return auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
}

async function sessionUser(req: VercelRequest): Promise<UserRow | undefined> {
  const token = bearerToken(req);
  if (!token) {
    return undefined;
  }
  return transaction(async (client) => {
    const result = await client.query<UserRow>(
      "SELECT u.id,u.username,u.bank_slug FROM auth_sessions s JOIN users u ON u.id=s.user_id " +
      "WHERE s.token_hash=$1 AND s.expires_at::timestamptz > now()",
      [sha256(token)],
    );
    return result.rows[0];
  });
}

async function userBank(client: PoolClient, user: UserRow): Promise<BankRow | undefined> {
  if (user.bank_slug) {
    const bank = await client.query<BankRow>(
      "SELECT slug,name,text,key_hash,owner_id,updated_at FROM banks WHERE slug=$1",
      [user.bank_slug],
    );
    if (bank.rows[0]) {
      return bank.rows[0];
    }
  }
  const owned = await client.query<BankRow>(
    "SELECT slug,name FROM banks WHERE owner_id=$1 ORDER BY created_at LIMIT 1",
    [user.id],
  );
  const bank = owned.rows[0];
  if (bank) {
    await client.query("UPDATE users SET bank_slug=$1 WHERE id=$2", [bank.slug, user.id]);
  }
  return bank;
}

async function newSlug(client: PoolClient): Promise<string> {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const slug = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
    const result = await client.query("SELECT 1 FROM banks WHERE slug=$1", [slug]);
    if (result.rowCount === 0) {
      return slug;
    }
  }
  throw new Error("slug generation failed");
}

function stringFrom(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

function tvWords(value: unknown): string[] {
  let source: unknown = value;
  if (typeof source === "string") {
    const text = source.trim();
    if (text.startsWith("[")) {
      try {
        source = JSON.parse(text);
      } catch {
        source = text.split(/\r?\n/);
      }
    } else {
      source = text ? text.split(/\r?\n/) : [];
    }
  }
  if (!Array.isArray(source)) {
    return [];
  }
  return source
    .filter((word): word is string => typeof word === "string")
    .map((word) => word.trim())
    .filter(Boolean);
}

function tvBankFromRow(row: TvBankRow): { id: string; name: string; words: string[] } {
  const id = String(row.id);
  return {
    id,
    name: String(row.name ?? "").trim() || id,
    words: tvWords(row.words),
  };
}

function parseWords(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function backendUrlFrom(req: VercelRequest): string {
  const host = header(req, "host").trim();
  if (!host) {
    return "http://localhost:3000";
  }
  const forwardedProto = header(req, "x-forwarded-proto").split(",")[0]?.trim().toLowerCase();
  const proto = forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : "http";
  return `${proto}://${host}`;
}

function configRulesFrom(r: BankRules): {
  round_seconds: number;
  rounds_per_team: number;
  max_skips: number;
  foul_penalty: number;
} {
  return {
    round_seconds: r.sec,
    rounds_per_team: r.roundsPer,
    max_skips: r.allowSkip ? (r.skipCap === 0 ? -1 : r.skipCap) : 0,
    foul_penalty: r.foulPenalty ? -1 : 0,
  };
}

async function route(req: VercelRequest): Promise<ApiResponse> { // NOSONAR - Central API dispatcher is intentionally handled as one route table.
  const url = new URL(req.url || "/", `http://${header(req, "host") || "localhost"}`);
  const path = url.pathname;
  const method = req.method || "GET";

  if (path === "/api/config" && method === "GET") {
    let rules = normalizeRules({});
    let words = parseWords(seedText());
    if (process.env.DATABASE_URL || process.env.POSTGRES_URL) {
      try {
        const bank = await withSchema(() => transaction((client) => getBank(client, "default")));
        if (bank) {
          rules = normalizeRules(bank.rules);
          const bankWords = parseWords(textValue(bank.text));
          if (bankWords.length > 0) {
            words = bankWords;
          }
        }
      } catch {
        // Gracefully fall back to seedText() and default rules when DB is unavailable.
      }
    }
    return ok({
      ok: true,
      invite: Boolean(CREATE_KEY),
      backend_url: backendUrlFrom(req),
      rules: configRulesFrom(rules),
      teams_override: [],
      words,
    });
  }

  if (path === "/api/tv/banks" && method === "GET") {
    return withSchema(() => transaction(async (client) => {
      const result = await client.query<TvBankRow>(
        "SELECT id,name,words FROM tv_banks ORDER BY sort_order,id",
      );
      return ok(result.rows.map(tvBankFromRow), TV_BANKS_CACHE_CONTROL);
    }));
  }

  if (path === "/api/tv/bank" && method === "GET") {
    const id = (url.searchParams.get("id") || "").trim();
    if (!id) {
      return fail(400, "缺少題庫 id");
    }
    return withSchema(() => transaction(async (client) => {
      const result = await client.query<TvBankRow>(
        "SELECT id,name,words FROM tv_banks WHERE id=$1",
        [id],
      );
      const row = result.rows[0];
      if (!row) {
        return fail(404, "找不到題庫");
      }
      return ok(tvBankFromRow(row), TV_BANKS_CACHE_CONTROL);
    }));
  }

  if (path === "/api/signup" && method === "POST") {
    const body = await requestBody(req);
    const username = stringFrom(body.username).trim().toLowerCase();
    const password = stringFrom(body.password);
    const code = stringFrom(body.code);
    if (CREATE_KEY && !compareDigest(code, CREATE_KEY)) {
      return fail(401, "邀請碼不正確");
    }
    if (!USER_RE.test(username)) {
      return fail(400, "用戶名 3-24 個字，只可用細楷英數、_ . -");
    }
    if (charLength(password) < 6) {
      return fail(400, "密碼至少 6 個字");
    }
    const salt = randomBytes(16).toString("hex");
    return withSchema(() => transaction(async (client) => {
      if (await tooMany(client, "signup", clientIp(req), 10, 3600)) {
        return fail(429, "嘗試太頻密，請遲一點再試");
      }
      const count = await client.query<{ n: string }>("SELECT count(*) AS n FROM users");
      if (Number(count.rows[0]?.n ?? 0) >= 500) {
        return fail(503, "帳號已滿，請聯絡主持人");
      }
      const passHash = await passwordHash(password, salt);
      const timestamp = now();
      const inserted = await client.query<UserRow>(
        "INSERT INTO users (username,pass_hash,salt,created_at,bank_slug) " +
        "VALUES ($1,$2,$3,$4,NULL) ON CONFLICT (username) DO NOTHING RETURNING id",
        [username, passHash, salt, timestamp],
      );
      const user = inserted.rows[0];
      if (!user) {
        return fail(409, "用戶名已被使用");
      }
      const slug = await newSlug(client);
      await client.query(
        "INSERT INTO banks (slug,name,text,title,subtitle,key_hash,created_at,updated_at,owner_id) " +
        "VALUES ($1,$2,$3,'','',NULL,$4,$4,$5)",
        [slug, username, seedText(), timestamp, user.id],
      );
      await client.query(
        "UPDATE users SET bank_slug=$1, last_seen=$2 WHERE id=$3",
        [slug, timestamp, user.id],
      );
      if (randomInt(3) === 0) {
        await sweepAccounts(client);
      }
      const token = await issueToken(client, user.id);
      return ok({ ok: true, token, user: { username }, bank: { slug, name: username } });
    }));
  }

  if (path === "/api/login" && method === "POST") {
    const body = await requestBody(req);
    const username = stringFrom(body.username).trim().toLowerCase();
    const password = stringFrom(body.password);
    return withSchema(() => transaction(async (client) => {
      const ip = clientIp(req);
      if (
        await tooMany(client, "login", ip, 30, 600) ||
        await tooMany(client, "login_u", `${ip}|${username}`, 8, 600)
      ) {
        return fail(429, "嘗試太頻密，請 10 分鐘後再試");
      }
      const result = await client.query<UserRow>(
        "SELECT id,username,pass_hash,salt,bank_slug FROM users WHERE username=$1",
        [username],
      );
      const user = result.rows[0];
      const actualHash = user?.salt ? await passwordHash(password, user.salt) : "";
      const passHash = user?.pass_hash;
      if (!passHash || !compareDigest(actualHash, passHash)) {
        return fail(401, "用戶名或密碼不正確");
      }
      await client.query("UPDATE users SET last_seen=$1 WHERE id=$2", [now(), user.id]);
      const bank = await userBank(client, user);
      const token = await issueToken(client, user.id);
      return ok({
        ok: true,
        token,
        user: { username: user.username },
        bank: { slug: bank?.slug ?? null, name: bank?.name ?? null },
      });
    }));
  }

  if (path === "/api/logout" && method === "POST") {
    const token = bearerToken(req);
    if (token) {
      await transaction(async (client) => {
        await client.query("DELETE FROM auth_sessions WHERE token_hash=$1", [sha256(token)]);
      });
    }
    return ok({ ok: true });
  }

  if (path === "/api/me" && method === "GET") {
    const user = await sessionUser(req);
    if (!user) {
      return fail(401, "未登入");
    }
    return transaction(async (client) => {
      await client.query("UPDATE users SET last_seen=$1 WHERE id=$2", [now(), user.id]);
      const bank = await userBank(client, user);
      return ok({
        ok: true,
        user: { username: user.username },
        bank: {
          slug: bank?.slug ?? null,
          name: bank?.name ?? null,
          chars: charLength(bank?.text ?? ""),
        },
      });
    });
  }

  if (path === "/api/banks" && method === "GET") {
    if (!masterKeyOk(req)) {
      return fail(401, "未授權");
    }
    return withSchema(() => transaction(async (client) => {
      const result = await client.query(
        "SELECT slug,name,title,subtitle,length(text) AS chars,updated_at," +
        "(key_hash IS NOT NULL) AS locked FROM banks ORDER BY created_at",
      );
      return ok({ ok: true, count: result.rows.length, items: result.rows });
    }));
  }

  if (path === "/api/banks" && method === "POST") {
    if (!masterKeyOk(req)) {
      return fail(401, "未授權");
    }
    const body = await requestBody(req);
    const slug = textValue(body.slug).trim().toLowerCase();
    if (!SLUG_RE.test(slug)) {
      return fail(400, "slug 只可以用細楷英數同連字號（2-32 字）");
    }
    if (body.text !== undefined && typeof body.text !== "string") {
      return fail(400, "text 要係字串");
    }
    const text = truncate(textValue(body.text).replaceAll("\r\n", "\n").replaceAll("\r", "\n"), 200_000);
    const name = truncate(textValue(body.name || slug).trim(), 40);
    const key = textValue(body.key);
    const timestamp = now();
    return withSchema(() => transaction(async (client) => {
      if (await getBank(client, slug)) {
        return fail(409, "slug 已存在");
      }
      await client.query(
        "INSERT INTO banks (slug,name,text,title,subtitle,key_hash,created_at,updated_at) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$7)",
        [
          slug,
          name,
          text,
          truncate(textValue(body.title), 24),
          truncate(textValue(body.subtitle), 36),
          key ? sha256(key) : null,
          timestamp,
        ],
      );
      return ok({ ok: true, slug, url: `/b/${slug}`, edit: `/edit?b=${slug}` });
    }));
  }

  if (path === "/api/newbank" && method === "POST") {
    if (!CREATE_KEY) {
      return fail(503, "自助開庫未啟用");
    }
    const body = await requestBody(req);
    if (!compareDigest(stringFrom(body.code), CREATE_KEY)) {
      return fail(401, "開庫碼不正確");
    }
    const name = truncate(stringFrom(body.name).trim(), 40);
    if (!name) {
      return fail(400, "請填題庫名稱");
    }
    const key = stringFrom(body.key);
    if (charLength(key) < 4) {
      return fail(400, "密碼至少 4 個字");
    }
    if (body.text !== undefined && typeof body.text !== "string") {
      return fail(400, "text 要係字串");
    }
    const text = textValue(body.text).replaceAll("\r\n", "\n").replaceAll("\r", "\n");
    if (charLength(text) > 200_000) {
      return fail(413, "題庫太大（上限 20 萬字）");
    }
    const forwarded = header(req, "x-forwarded-for").split(",")[0]?.trim();
    const ip = forwarded || header(req, "x-real-ip");
    return withSchema(() => transaction(async (client) => {
      const total = await client.query<{ n: string }>("SELECT count(*) AS n FROM banks");
      if (Number(total.rows[0]?.n ?? 0) >= 120) {
        return fail(429, "題庫數量已滿，請聯絡管理員");
      }
      const daily = await client.query<{ n: string }>(
        "SELECT count(*) AS n FROM banks WHERE created_ip=$1 AND created_at >= $2",
        [ip, now().slice(0, 10)],
      );
      if (Number(daily.rows[0]?.n ?? 0) >= 5) {
        return fail(429, "今日開庫次數已用完（每日 5 份）");
      }
      const slug = await newSlug(client);
      const timestamp = now();
      await client.query(
        "INSERT INTO banks (slug,name,text,title,subtitle,key_hash,created_at,updated_at,created_ip) " +
        "VALUES ($1,$2,$3,'','',$4,$5,$5,$6)",
        [slug, name, text, sha256(key), timestamp, ip],
      );
      return ok({ ok: true, slug, name, play: `/b/${slug}`, edit: `/edit?b=${slug}` });
    }));
  }

  if (path === "/api/findbank" && method === "POST") {
    const body = await requestBody(req);
    const name = stringFrom(body.name).trim();
    const key = stringFrom(body.key);
    if (!name || !key) {
      return fail(400, "請填題庫名稱同密碼");
    }
    return withSchema(() => transaction(async (client) => {
      if (await tooMany(client, "find", clientIp(req), 20, 600)) {
        return fail(429, "嘗試太頻密，請 10 分鐘後再試");
      }
      const result = await client.query<Pick<BankRow, "slug" | "name" | "key_hash">>(
        "SELECT slug,name,key_hash FROM banks WHERE lower(name)=lower($1)",
        [name],
      );
      const hits = result.rows
        .filter((bank) => bank.key_hash && compareDigest(bank.key_hash, sha256(key)))
        .map((bank) => ({ slug: bank.slug, name: bank.name }));
      if (!hits.length) {
        return fail(401, "名稱或密碼不正確");
      }
      return ok({ ok: true, count: hits.length, items: hits });
    }));
  }

  if (path === "/api/text" && method === "GET") {
    const slug = normalizeSlug(url.searchParams.get("b"));
    if (Number.parseInt(url.searchParams.get("check") || "0", 10)) {
      return withSchema(() => transaction(async (client) => {
        const bank = await getBank(client, slug);
        if (!bank) {
          return fail(404, "找不到題庫");
        }
        return ok({ ok: bankKeyOk(req, bank), protected: Boolean(bank.key_hash || EDIT_KEY) });
      }));
    }
    return withSchema(() => transaction(async (client) => {
      const bank = await getBank(client, slug);
      if (!bank) {
        return fail(404, "找不到題庫");
      }
      return ok({
        slug: bank.slug,
        name: bank.name || bank.slug,
        text: bank.text,
        title: bank.title || "",
        subtitle: bank.subtitle || "",
        rules: normalizeRules(bank.rules),
        updated_at: bank.updated_at,
      });
    }));
  }

  if (path === "/api/text" && method === "PUT") {
    await ensureSchema();
    const slug = normalizeSlug(url.searchParams.get("b"));
    const bank = await transaction((client) => getBank(client, slug));
    if (!bank) {
      return fail(404, "找不到題庫");
    }
    const user = await sessionUser(req);
    const owns = Boolean(
      user && (Number(bank.owner_id) === Number(user.id) || user.bank_slug === slug),
    );
    if (!owns && !bankKeyOk(req, bank)) {
      return fail(401, "未授權");
    }
    const body = await requestBody(req);
    if (typeof body.text !== "string") {
      return fail(400, "text 要係字串");
    }
    const text = body.text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
    if (charLength(text) > 200_000) {
      return fail(413, "題庫太大（上限 20 萬字）");
    }
    if (body.title !== undefined && body.title !== null && typeof body.title !== "string") {
      return fail(400, "title 要係字串");
    }
    if (body.subtitle !== undefined && body.subtitle !== null && typeof body.subtitle !== "string") {
      return fail(400, "subtitle 要係字串");
    }
    if (body.rules !== undefined && body.rules !== null && !isObject(body.rules)) {
      return fail(400, "rules 要係物件");
    }
    const timestamp = now();
    return transaction(async (client) => {
      await client.query("UPDATE banks SET text=$1, updated_at=$2 WHERE slug=$3", [text, timestamp, slug]);
      if (typeof body.title === "string") {
        await client.query("UPDATE banks SET title=$1 WHERE slug=$2", [truncate(body.title.trim(), 24), slug]);
      }
      if (typeof body.subtitle === "string") {
        await client.query(
          "UPDATE banks SET subtitle=$1 WHERE slug=$2",
          [truncate(body.subtitle.trim(), 36), slug],
        );
      }
      if (isObject(body.rules)) {
        await client.query(
          "UPDATE banks SET rules=$1::jsonb WHERE slug=$2",
          [JSON.stringify(normalizeRules(body.rules)), slug],
        );
      }
      await client.query("UPDATE banks SET updated_at=$1 WHERE slug=$2", [now(), slug]);
      return ok({ ok: true, slug, chars: charLength(text) });
    });
  }

  if (path === "/api/report" && method === "POST") {
    await ensureSchema();
    const bodyValue = await requestJson(req);
    if (!isObject(bodyValue)) {
      return fail(400, "body 要係物件");
    }
    const body = bodyValue;
    const blob = truncate(JSON.stringify(body), 20_000);
    return transaction(async (client) => {
      if (await tooMany(client, "report", clientIp(req), 40, 3600)) {
        return fail(429, "回報太頻密");
      }
      await client.query(
        "INSERT INTO reports (created_at, kind, ua, vw, vh, body) VALUES ($1,$2,$3,$4,$5,$6)",
        [
          now(),
          truncate(stringFrom(body.kind || ""), 40),
          truncate(stringFrom(body.ua || ""), 300),
          body.vw ?? null,
          body.vh ?? null,
          blob,
        ],
      );
      const count = await client.query<{ n: string }>("SELECT count(*) AS n FROM reports");
      if (Number(count.rows[0]?.n ?? 0) > 400) {
        await client.query(
          "DELETE FROM reports WHERE id NOT IN (SELECT id FROM reports ORDER BY id DESC LIMIT 200)",
        );
      }
      return ok({ ok: true });
    });
  }

  if (path === "/api/report" && method === "GET") {
    if (!masterKeyOk(req)) {
      return fail(401, "未授權");
    }
    const rawLimit = url.searchParams.get("limit") || "20";
    const parsedLimit = Number.parseInt(rawLimit, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(parsedLimit, 100)) : 20;
    return withSchema(() => transaction(async (client) => {
      const result = await client.query(
        "SELECT id, created_at, kind, vw, vh, body FROM reports ORDER BY id DESC LIMIT $1",
        [limit],
      );
      return ok({ ok: true, count: result.rows.length, items: result.rows });
    }));
  }

  const knownPath = [
    "/api/signup",
    "/api/login",
    "/api/logout",
    "/api/me",
    "/api/banks",
    "/api/newbank",
    "/api/findbank",
    "/api/text",
    "/api/report",
    "/api/config",
    "/api/tv/banks",
    "/api/tv/bank",
  ].includes(path);
  if (knownPath) {
    return response(405, { detail: "Method Not Allowed" });
  }
  return response(404, { detail: "Not Found" });
}

async function sweepAccounts(client: PoolClient, days = 90, cap = 20): Promise<number> {
  const result = await client.query<{
    id: number | string;
    bank_slug: string | null;
    text: string | null;
  }>(
    "SELECT u.id, u.bank_slug, b.text FROM users u " +
    "LEFT JOIN banks b ON b.slug = u.bank_slug " +
    "WHERE COALESCE(u.last_seen, u.created_at)::timestamptz " +
    "      < now() - make_interval(days => $1) LIMIT 200",
    [days],
  );
  const seed = seedText().trim();
  let removed = 0;
  for (const account of result.rows) {
    if (removed >= cap) {
      break;
    }
    if ((account.text || "").trim() !== "" && (account.text || "").trim() !== seed) {
      continue;
    }
    await client.query("DELETE FROM auth_sessions WHERE user_id=$1", [account.id]);
    await client.query("DELETE FROM users WHERE id=$1", [account.id]);
    if (account.bank_slug) {
      await client.query("DELETE FROM banks WHERE slug=$1", [account.bank_slug]);
    }
    removed += 1;
  }
  return removed;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    sendJson(res, await route(req));
  } catch (error) {
    if (error instanceof Error && error.message === MISSING_DATABASE_URL) {
      sendJson(res, fail(503, "未設定 DATABASE_URL"));
      return;
    }
    console.error("API error", errorCode(error));
    sendJson(res, fail(500, "伺服器錯誤，請再試"));
  }
}
