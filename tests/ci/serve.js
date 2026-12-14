import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = path.join(ROOT, "dist");
const SAMPLE_TEXT = "熱帶雨林\n雪櫃\n太空站\n珍珠奶茶\n";
const CONTENT_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".webp", "image/webp"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".mp3", "audio/mpeg"],
  [".ico", "image/x-icon"],
  [".woff2", "font/woff2"],
]);

function sendJson(res, body) {
  const content = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(200, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": content.length,
    "Cache-Control": "no-store",
  });
  res.end(content);
}

function staticPath(urlPath) {
  let pathname;
  try {
    pathname = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const relative = pathname.replace(/^\/+/, "");
  const candidates = [relative];
  if (pathname !== "/" && !path.extname(pathname)) {
    candidates.push(`${relative}.html`);
  }
  candidates.push(path.join(relative, "index.html"));
  for (const candidate of candidates) {
    const file = path.resolve(DIST, candidate);
    if (file !== DIST && !file.startsWith(`${DIST}${path.sep}`)) {
      continue;
    }
    if (existsSync(file) && statSync(file).isFile()) {
      return file;
    }
  }
  return null;
}

function handle(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/api/text" && req.method === "GET") {
    sendJson(res, { text: SAMPLE_TEXT, title: "", subtitle: "" });
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    sendJson(res, { ok: true });
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, { ok: true });
    return;
  }
  const file = staticPath(url.pathname);
  if (!file) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  const type = CONTENT_TYPES.get(path.extname(file).toLowerCase()) || "application/octet-stream";
  res.writeHead(200, { "Content-Type": type });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(file).on("error", (error) => {
    console.error("Smoke server failed to read a built file", error.code || error.name);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    }
    res.end("Unable to read file");
  }).pipe(res);
}

export function startServer(port = 0, host = "127.0.0.1") {
  if (!existsSync(DIST)) {
    throw new Error("dist/ 不存在；請先執行 npm run build");
  }
  const server = createServer(handle);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const portIndex = process.argv.indexOf("--port");
  const port = portIndex >= 0 ? Number.parseInt(process.argv[portIndex + 1], 10) : 8000;
  startServer(port).then((server) => {
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Could not read the smoke server address");
    }
    console.log(`serving ${DIST} at http://127.0.0.1:${address.port}/`);
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
