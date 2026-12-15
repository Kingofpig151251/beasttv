#!/usr/bin/env node
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.BEASTTV_BASE || "https://beasttv.vercel.app";

function localEnv(name) {
  const file = path.join(ROOT, ".env.local");
  if (!existsSync(file)) {
    return "";
  }
  const prefix = `${name}=`;
  const line = readFileSync(file, "utf8").split(/\r?\n/).find((row) => row.startsWith(prefix));
  return line?.slice(prefix.length).trim().replace(/^["']|["']$/g, "") || "";
}

function masterKey() {
  const key = process.env.EDIT_KEY || localEnv("EDIT_KEY");
  if (!key) {
    throw new TypeError("找不到 EDIT_KEY（環境變數或 .env.local）");
  }
  return key;
}

async function call(endpoint, { method = "GET", body, key = masterKey() } = {}) {
  const headers = { "x-edit-key": key };
  const options = { method, headers, signal: AbortSignal.timeout(30_000) };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(new URL(endpoint, BASE), options);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${response.status} ${text.slice(0, 200)}`);
  }
  return text ? JSON.parse(text) : {};
}

function usage() {
  console.log([
    "Usage:",
    "  node scripts/bank.js list",
    "  node scripts/bank.js new <slug> <name> [--key <password>] [--from <slug>]",
    "  node scripts/bank.js text <slug>",
    "  node scripts/bank.js rm <slug>",
  ].join("\n"));
}

function safeTerminalText(value) {
  return Array.from(String(value), (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 ? " " : character;
  }).join("").slice(0, 500);
}

function parseOptions(options) {
  let key = "";
  let source = "";
  for (let index = 0; index < options.length; index += 1) {
    if (options[index] === "--key") {
      key = options[index + 1] || "";
      index += 1;
    } else if (options[index] === "--from") {
      source = options[index + 1] || "";
      index += 1;
    } else {
      throw new TypeError(`Unknown option: ${safeTerminalText(options[index])}`);
    }
  }
  return { key, source };
}

async function listBanks() {
  const data = await call("/api/banks");
  if (!Array.isArray(data.items)) {
    throw new TypeError("API 回應缺少題庫清單");
  }
  for (const item of data.items) {
    const lock = item.locked ? "🔒" : "  ";
    console.log(
      `${String(item.slug).padEnd(18)} ${lock} ${String(item.chars).padStart(6)} 字  ` +
      `${safeTerminalText(item.name)}  (${safeTerminalText(item.updated_at)})`,
    );
  }
}

async function showText(slug) {
  const result = await call(`/api/text?b=${encodeURIComponent(slug)}`);
  process.stdout.write(safeTerminalText(result.text ?? "") + "\n");
}

async function createBank(slug, name, options) {
  const { key, source } = parseOptions(options);
  const text = source
    ? (await call(`/api/text?b=${encodeURIComponent(source)}`, { key: "" })).text
    : "";
  const data = await call("/api/banks", {
    method: "POST",
    body: { slug, name, text, key },
  });
  console.log(`✓ 開好：${safeTerminalText(`${BASE}/b/${data.slug}`)}   設定頁：${safeTerminalText(`${BASE}${data.edit}`)}`);
}

async function removeBank(slug) {
  const connectionString = process.env.DATABASE_URL || localEnv("DATABASE_URL");
  if (!connectionString) {
    throw new TypeError("找不到 DATABASE_URL（環境變數或 .env.local）");
  }
  const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    const result = await client.query("DELETE FROM banks WHERE slug=$1", [slug]);
    console.log(`✓ 刪除 ${slug}（${result.rowCount ?? 0} 行）`);
  } finally {
    await client.end();
  }
}

async function main(args) {
  const [command, ...values] = args;
  if (command === "list" && values.length === 0) {
    await listBanks();
    return;
  }
  if (command === "text" && values.length === 1) {
    await showText(values[0]);
    return;
  }
  if (command === "rm" && values.length === 1) {
    await removeBank(values[0]);
    return;
  }
  if (command === "new" && values.length >= 2) {
    const [slug, name, ...options] = values;
    await createBank(slug, name, options);
    return;
  }
  usage();
  throw new TypeError("Invalid bank command");
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
