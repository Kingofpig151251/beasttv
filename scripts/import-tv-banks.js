#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BANK_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const DEFAULT_TV_BANK_ID = "default";
const DEFAULT_TV_BANK_NAME = "預設分類";

const CREATE_TV_BANKS_SQL =
  "CREATE TABLE IF NOT EXISTS tv_banks (" +
  "id TEXT PRIMARY KEY, name TEXT NOT NULL, words JSONB NOT NULL DEFAULT '[]'::jsonb, " +
  "sort_order INT NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)";

const UPSERT_TV_BANK_SQL =
  "INSERT INTO tv_banks (id,name,words,sort_order,created_at,updated_at) " +
  "VALUES ($1,$2,$3::jsonb,$4,$5,$5) " +
  "ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, words=EXCLUDED.words, " +
  "sort_order=EXCLUDED.sort_order, updated_at=EXCLUDED.updated_at";

function localEnv(name) {
  const file = path.join(ROOT, ".env.local");
  if (!existsSync(file)) {
    return "";
  }
  const prefix = `${name}=`;
  const line = readFileSync(file, "utf8").split(/\r?\n/).find((row) => row.startsWith(prefix));
  return line?.slice(prefix.length).trim().replace(/^["']|["']$/g, "") || "";
}

function databaseUrl() {
  const value = process.env.DATABASE_URL || localEnv("DATABASE_URL");
  if (!value) {
    throw new TypeError("找不到 DATABASE_URL（環境變數或 .env.local）");
  }
  return value;
}

function safeTerminalText(value) {
  return Array.from(String(value), (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 ? " " : character;
  }).join("").slice(0, 80);
}

function usage() {
  console.log([
    "Usage:",
    "  node scripts/import-tv-banks.js",
    "      匯出現有 banks 的 default 題庫 → tv_banks（id=default、名稱：預設分類）",
    "      若 banks 尚未建立，會用 samples/seed.txt 作初始資料",
    "  node scripts/import-tv-banks.js --bank <slug> [--id <id>] [--name <name>]",
    "      匯出指定現有題庫作為 TV 分類（預設 id=slug、name=該題庫名稱）",
    "  node scripts/import-tv-banks.js --file <path>",
    "      從 JSON 匯入：[{ \"id\":\"food\", \"name\":\"港式小食\", \"words\":[\"雞蛋仔\"] }]",
    "      或 { \"banks\": [...] }；可用 \"text\"（逐行文字）代替 \"words\"",
  ].join("\n"));
}

function parseOptions(options) {
  const parsed = { bank: "default", id: "", name: "", file: "" };
  for (let index = 0; index < options.length; index += 1) {
    const flag = options[index];
    if (!["--bank", "--id", "--name", "--file"].includes(flag)) {
      throw new TypeError(`Unknown option: ${safeTerminalText(flag)}`);
    }
    const value = options[index + 1];
    if (!value) {
      throw new TypeError(`Missing value for ${flag}`);
    }
    parsed[flag.slice(2)] = value;
    index += 1;
  }
  if (parsed.file && (parsed.bank !== "default" || parsed.id || parsed.name)) {
    throw new TypeError("--file 不可與 --bank／--id／--name 同時使用");
  }
  return parsed;
}

function cleanWords(input) {
  const list = typeof input === "string" ? input.split(/\r?\n/) : input;
  if (!Array.isArray(list)) {
    throw new TypeError("words 必須是字串陣列或逐行文字");
  }
  return list
    .filter((word) => typeof word === "string")
    .map((word) => word.trim())
    .filter(Boolean);
}

function normalizeBank(entry, { idFallback = "", nameFallback = "" } = {}) {
  const id = String(entry.id ?? idFallback ?? "").trim();
  if (!BANK_ID_RE.test(id)) {
    throw new TypeError(
      `id 無效：${safeTerminalText(id)}（只可用英數、底線、連字號，最多 64 字）`,
    );
  }
  const name = String(entry.name ?? nameFallback ?? id).trim();
  if (!name) {
    throw new TypeError(`題庫 ${id} 缺少名稱`);
  }
  const words = cleanWords(entry.words ?? entry.text ?? []);
  if (!words.length) {
    throw new TypeError(`題庫 ${id} 沒有任何字詞`);
  }
  return { id, name, words };
}

function readBanksFile(filePath) {
  let data;
  try {
    data = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new TypeError(
      `無法讀取或解析 JSON 檔案：${error instanceof Error ? error.message : "unknown"}`,
      { cause: error },
    );
  }
  let list = null;
  if (Array.isArray(data)) {
    list = data;
  } else if (data && typeof data === "object" && Array.isArray(data.banks)) {
    list = data.banks;
  } else if (data && typeof data === "object" && ("words" in data || "text" in data)) {
    list = [data];
  }
  if (!list) {
    throw new TypeError("JSON 檔案必須是 [{ id, name, words: string[] }] 或 { banks: [...] }");
  }
  return list.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new TypeError(`第 ${index + 1} 個題庫格式不正確`);
    }
    return normalizeBank(entry);
  });
}

async function bankFromDatabase(client, options) {
  const slug = options.bank;
  let row;
  try {
    const result = await client.query("SELECT slug,name,text FROM banks WHERE slug=$1", [slug]);
    row = result.rows[0];
  } catch (error) {
    // A brand-new database may not have the banks table yet; only the default seed can fall back.
    if (slug !== "default" || error?.code !== "42P01") {
      throw error;
    }
  }
  if (row) {
    const isDefault = slug === "default";
    return normalizeBank({
      id: options.id || (isDefault ? DEFAULT_TV_BANK_ID : row.slug || slug),
      name: options.name || (isDefault ? DEFAULT_TV_BANK_NAME : row.name || slug),
      text: row.text ?? "",
    });
  }
  if (slug !== "default") {
    throw new TypeError(`找不到現有題庫：${safeTerminalText(slug)}`);
  }
  const seedPath = path.join(ROOT, "samples", "seed.txt");
  if (!existsSync(seedPath)) {
    throw new TypeError("找不到預設題庫，亦找不到 samples/seed.txt");
  }
  return normalizeBank({
    id: options.id || DEFAULT_TV_BANK_ID,
    name: options.name || DEFAULT_TV_BANK_NAME,
    text: readFileSync(seedPath, "utf8"),
  });
}

async function upsertBanks(client, banks) {
  const timestamp = new Date().toISOString();
  for (const [index, bank] of banks.entries()) {
    await client.query(UPSERT_TV_BANK_SQL, [
      bank.id,
      bank.name,
      JSON.stringify(bank.words),
      index,
      timestamp,
    ]);
    console.log(
      `✓ tv_banks ${bank.id}：「${safeTerminalText(bank.name)}」共 ${bank.words.length} 個字詞`,
    );
  }
}

async function main(args) {
  if (args.includes("--help") || args.includes("-h")) {
    usage();
    return;
  }
  const options = parseOptions(args);
  const fileBanks = options.file ? readBanksFile(options.file) : null;
  const client = new Client({ connectionString: databaseUrl(), connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(CREATE_TV_BANKS_SQL);
    const banks = fileBanks ?? [await bankFromDatabase(client, options)];
    await upsertBanks(client, banks);
    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Preserve the original import error.
    }
    throw error;
  } finally {
    await client.end();
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
