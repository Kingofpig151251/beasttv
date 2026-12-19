#!/usr/bin/env node
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Parser, Tokenizer } from "htmlparser2";

const DEFAULT_PAGES = ["index.html", "edit.html", "credits.html", "tv.html"];
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);
const IMPLICIT = {
  li: new Set(["li"]),
  dt: new Set(["dt", "dd"]),
  dd: new Set(["dt", "dd"]),
  p: new Set([
    "address", "article", "aside", "blockquote", "div", "dl", "fieldset",
    "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr",
    "main", "nav", "ol", "p", "pre", "section", "table", "ul",
  ]),
  option: new Set(["option", "optgroup"]),
  optgroup: new Set(["optgroup"]),
  thead: new Set(["tbody", "tfoot"]),
  tbody: new Set(["tbody", "tfoot"]),
  tr: new Set(["tr"]),
  td: new Set(["td", "th"]),
  th: new Set(["td", "th"]),
};

export function resolveInternal(root, url) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(url, "http://localhost").pathname);
  } catch {
    return null;
  }
  const relative = pathname.replace(/^\/+/, "").replaceAll("/", path.sep);
  const candidates = relative
    ? [relative, `${relative}.html`, path.join(relative, "index.html")]
    : ["index.html"];
  const searchRoots = [path.resolve(root), path.resolve(root, "public")];
  for (const base of searchRoots) {
    for (const candidate of candidates) {
      const resolved = path.resolve(base, candidate);
      if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) {
        continue;
      }
      try {
        if (statSync(resolved).isFile()) {
          return resolved;
        }
      } catch {
        // Missing candidates are expected while trying clean URL variants.
      }
    }
  }
  return null;
}

export function checkHtml(root, relativePage, source) {
  const problems = [];
  const ids = new Map();
  const stack = [];
  const lineStarts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === "\n") {
      lineStarts.push(index + 1);
    }
  }
  const lineAt = (offset) => {
    let low = 0;
    let high = lineStarts.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (lineStarts[middle] <= offset) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  };
  let parser;
  const explicitEndTags = new Set();
  const rawEndTags = [];
  const pushId = (id, line) => {
    if (!id.trim()) {
      problems.push(`${relativePage}：第 ${line} 行：id 是空字串`);
    }
    const lines = ids.get(id) ?? [];
    lines.push(line);
    ids.set(id, lines);
  };
  const handleAttribute = (name, value) => {
    const line = lineAt(parser.startIndex);
    if (name === "id" && value !== undefined) {
      pushId(value, line);
    }
    if (!["href", "src"].includes(name) || !value) {
      return;
    }
    const url = value.trim();
    if (!url.startsWith("/") || url.startsWith("//")) {
      return;
    }
    if (!resolveInternal(root, url)) {
      problems.push(`${relativePage}：第 ${line} 行 ${name}="${url}" 對不到檔案`);
    }
  };
  const handleCloseTag = (name, implied) => {
    if (VOID.has(name)) {
      return;
    }
    const line = lineAt(parser.startIndex);
    const open = stack.pop();
    if (!open) {
      return;
    }
    if (implied) {
      const rest = source.slice(parser.startIndex);
      const nextOpen = /^<\s*([a-zA-Z][\w:-]*)/.exec(rest)?.[1]?.toLowerCase();
      const currentTag = /^<[^>]*\/\s*>/.test(rest);
      if (!currentTag && (!nextOpen || !IMPLICIT[name]?.has(nextOpen))) {
        problems.push(
          `${relativePage}：第 ${line} 行：<${open.name}>（第 ${open.line} 行）未在文件結尾前關閉`,
        );
      }
      return;
    }
    if (open.name !== name) {
      problems.push(`${relativePage}：第 ${line} 行：</${name}> 前 <${open.name}>（第 ${open.line} 行）未關閉`);
    } else {
      explicitEndTags.add(parser.startIndex);
    }
  };
  try {
    parser = new Parser({
      onattribute: handleAttribute,
      onopentag(name) {
        if (!VOID.has(name)) {
          stack.push({ name, line: lineAt(parser.startIndex) });
        }
      },
      onclosetag: handleCloseTag,
    }, { decodeEntities: true, recognizeSelfClosing: true });

    const noop = () => {};
    const tokenizerCallbacks = Object.fromEntries([
      "onattribdata", "onattribentity", "onattribend", "onattribname", "oncdata",
      "oncomment", "ondeclaration", "onend", "onopentagend", "onopentagname",
      "onprocessinginstruction", "onselfclosingtag", "ontext", "ontextentity",
    ].map((name) => [name, noop]));
    tokenizerCallbacks.onclosetag = (start) => {
      const name = source.slice(start).match(/^([^\s>]+)/)?.[1]?.toLowerCase() || "";
      rawEndTags.push({ start: start - 2, name });
    };
    const tokenizer = new Tokenizer(
      { xmlMode: false, decodeEntities: true, recognizeSelfClosing: true },
      tokenizerCallbacks,
    );
    tokenizer.write(source);
    tokenizer.end();
    parser.end(source);
  } catch (error) {
    return [`${relativePage}：HTML 解析失敗（${error instanceof Error ? error.message : String(error)}）`];
  }
  for (const open of stack) {
    problems.push(`${relativePage}：第 ${open.line} 行：<${open.name}> 直到文件結尾都沒有關閉`);
  }

  for (const { start, name } of rawEndTags) {
    if (VOID.has(name)) {
      problems.push(`${relativePage}：第 ${lineAt(start)} 行：void 元素 </${name}> 不應有結尾標籤`);
    } else if (!explicitEndTags.has(start)) {
      problems.push(`${relativePage}：第 ${lineAt(start)} 行：多餘的 </${name}>（沒有對應開始標籤）`);
    }
  }

  for (const [id, lines] of ids) {
    if (lines.length > 1) {
      const locations = lines.map((line) => `第 ${line} 行`).join("、");
      problems.push(`${relativePage}：id「${id}」重複（${locations}）`);
    }
  }
  return problems;
}

function parseArgs(args) {
  let root = path.resolve(SCRIPT_DIR, "../..");
  let pages;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--root") {
      root = args[index + 1];
      index += 1;
    } else if (args[index] === "--pages") {
      pages = [];
      while (args[index + 1] && !args[index + 1].startsWith("--")) {
        pages.push(args[index + 1]);
        index += 1;
      }
    } else {
      throw new Error(`Unknown argument: ${args[index]}`);
    }
  }
  return { root: path.resolve(root), pages: pages?.length ? pages : DEFAULT_PAGES };
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  const pages = args.pages.map((page) => path.resolve(args.root, page));
  const missing = pages.filter((page) => {
    try {
      return !statSync(page).isFile();
    } catch {
      return true;
    }
  });
  if (missing.length) {
    for (const page of missing) {
      console.log(`FAIL 找不到頁面：${path.relative(args.root, page).split(path.sep).join("/")}`);
    }
    console.log("\nSTATIC CHECK: FAIL（頁面不存在）");
    return 1;
  }

  let total = 0;
  for (const page of pages) {
    const relative = path.relative(args.root, page).split(path.sep).join("/");
    let source;
    try {
      source = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(page));
    } catch (error) {
      const detail = error instanceof TypeError ? "不是合法的 UTF-8" : String(error);
      console.log(`FAIL ${relative}：${detail}`);
      total += 1;
      continue;
    }
    const problems = checkHtml(args.root, relative, source);
    if (problems.length) {
      total += problems.length;
      for (const problem of problems) {
        console.log(`FAIL ${problem}`);
      }
    } else {
      console.log(`OK   ${relative}：HTML 結構、id 唯一、站內連結都正常`);
    }
  }
  console.log();
  if (total) {
    console.log(`STATIC CHECK: FAIL（${total} 項）`);
    return 1;
  }
  console.log(`STATIC CHECK: PASS（${pages.length} 頁）`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
