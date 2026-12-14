#!/usr/bin/env node
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTENT_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".webp", "image/webp"],
  [".png", "image/png"],
  [".mp3", "audio/mpeg"],
  [".ico", "image/x-icon"],
]);

let text = "雞蛋仔\n菠蘿包\n絲襪奶茶\n尖沙咀鐘樓\n山頂纜車";

function json(res, body, status = 200) {
  const content = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": content.length,
    "Cache-Control": "no-store",
  });
  res.end(content);
}

function staticFile(urlPath) {
  let pathname;
  try {
    pathname = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const relative = pathname.replace(/^\/+/, "");
  const candidates = pathname === "/" ? ["index.html"] : [relative];
  if (pathname !== "/" && !path.extname(pathname)) {
    candidates.push(`${relative}.html`);
  }
  candidates.push(path.join(relative, "index.html"));
  for (const candidate of candidates) {
    const file = path.resolve(ROOT, candidate);
    if (file !== ROOT && !file.startsWith(`${ROOT}${path.sep}`)) {
      continue;
    }
    if (file.split(path.sep).some((part) => part.startsWith("."))) {
      continue;
    }
    if (existsSync(file) && statSync(file).isFile()) {
      return file;
    }
  }
  return null;
}

function sendFile(req, res, urlPath) {
  const file = staticFile(urlPath);
  if (!file) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  res.writeHead(200, {
    "Content-Type": CONTENT_TYPES.get(path.extname(file).toLowerCase()) || "application/octet-stream",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(file)
    .on("error", (error) => {
      console.error("Mock server failed to read a file", error.code || error.name);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      }
      res.end("Unable to read file");
    })
    .pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error("Request body exceeds 1 MB"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/api/text" && req.method === "GET") {
    json(res, { text, updated_at: "now" });
    return;
  }
  if (url.pathname === "/api/ping" && req.method === "GET") {
    json(res, { ok: true });
    return;
  }
  if (url.pathname === "/api/text" && req.method === "PUT") {
    try {
      const body = JSON.parse((await readBody(req)) || "{}");
      text = typeof body.text === "string" ? body.text : "";
      json(res, { ok: true, chars: Array.from(text).length });
    } catch (error) {
      if (!res.destroyed) {
        json(res, { error: error instanceof Error ? error.message : "Invalid request" }, 400);
      }
    }
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    json(res, { error: "Not found" }, 404);
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    json(res, { error: "Method not allowed" }, 405);
    return;
  }
  sendFile(req, res, url.pathname);
});

const host = process.env.MOCK_HOST || "127.0.0.1";
const port = Number.parseInt(process.env.MOCK_PORT || "8899", 10);
server.listen(port, host, () => {
  console.log(`Mock backend serving ${ROOT} at http://${host}:${port}`);
});
