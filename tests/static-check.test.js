import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkHtml } from "./ci/static_check.js";

test("static HTML audit detects malformed markup and duplicate IDs", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "beasttv-static-check-"));
  try {
    const problems = checkHtml(
      root,
      "index.html",
      "<!doctype html><html><body><div id=\"same\"></div><p id=\"same\"></p></unknown></body></html>",
    );
    assert.ok(problems.some((problem) => problem.includes("多餘的 </unknown>")));
    assert.ok(problems.some((problem) => problem.includes("id「same」重複")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("static HTML audit resolves Vercel clean URLs and rejects broken internal links", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "beasttv-static-check-"));
  try {
    writeFileSync(path.join(root, "edit.html"), "<!doctype html><title>Edit</title>");
    const problems = checkHtml(
      root,
      "index.html",
      "<!doctype html><html><body><a href=\"/edit\">Edit</a><img src=\"/missing.png\"></body></html>",
    );
    assert.equal(problems.length, 1);
    assert.ok(problems[0].includes("/missing.png"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
