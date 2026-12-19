import assert from "node:assert/strict";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import viteConfig, {
  beastBuildPlugin,
  findAssets,
  preparePublicDir,
  rewriteHtmlEntries,
  rewriteServiceWorker,
} from "../vite.config.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function withTempDir(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "beasttv-vite-config-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function write(file, content) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
}

function captureConsole(fn) {
  const logs = [];
  const warns = [];
  const origLog = console.log;
  const origWarn = console.warn;
  console.log = (...args) => { logs.push(args.join(" ")); };
  console.warn = (...args) => { warns.push(args.join(" ")); };
  let result;
  try {
    result = fn();
  } finally {
    console.log = origLog;
    console.warn = origWarn;
  }
  return { result, logs, warns };
}

const SW_TEMPLATE = [
  "const SHELL = [",
  '  "/tv",',
  '  "/tv/tv.css", "/tv/tv-app.ts",',
  '  "/app.ts",',
  '  "/styles.css",',
  '  "/css/tokens.css",',
  '  "/css/01-base.css",',
  '  "/css/02-layout.css",',
  '  "/index.html",',
  "];",
  "",
].join("\n");

const TV_ASSETS = { js: "tv-aaa123.js", css: "tv-bbb456.css" };

test("findAssets 從 assets 目錄找出 app / main / css 的 hash 檔名", () => {
  withTempDir((outDir) => {
    write(path.join(outDir, "assets", "app-abc123.js"), "");
    write(path.join(outDir, "assets", "main-def456.js"), "");
    write(path.join(outDir, "assets", "styles-ghi789.css"), "");
    write(path.join(outDir, "assets", "other.js"), "");

    const found = findAssets(outDir);

    assert.equal(found.app, "app-abc123.js");
    assert.equal(found.main, "main-def456.js");
    assert.equal(found.css, "styles-ghi789.css");
    assert.deepEqual(
      [...found.files].sort(),
      ["app-abc123.js", "main-def456.js", "other.js", "styles-ghi789.css"],
    );
  });
});

test("findAssets 找到 tv-*.js / tv-*.css，並以 modulepreload-polyfill 作 main fallback", () => {
  withTempDir((outDir) => {
    write(path.join(outDir, "assets", "app-abc123.js"), "");
    write(path.join(outDir, "assets", "modulepreload-polyfill-ccc999.js"), "");
    write(path.join(outDir, "assets", "styles-ghi789.css"), "");
    write(path.join(outDir, "assets", "tv-aaa111.js"), "");
    write(path.join(outDir, "assets", "tv-bbb222.css"), "");

    const found = findAssets(outDir);

    assert.equal(found.app, "app-abc123.js");
    assert.equal(found.main, "modulepreload-polyfill-ccc999.js");
    assert.equal(found.css, "styles-ghi789.css");
    assert.equal(found.tvJs, "tv-aaa111.js");
    assert.equal(found.tvCss, "tv-bbb222.css");
  });
});

test("findAssets 在沒有 assets 目錄時回傳 undefined 與空清單", () => {
  withTempDir((outDir) => {
    const found = findAssets(outDir);

    assert.equal(found.app, undefined);
    assert.equal(found.main, undefined);
    assert.equal(found.css, undefined);
    assert.deepEqual(found.files, []);
  });
});

test("rewriteServiceWorker 改寫 app / styles / CSS 分片（含 tokens）並插入 main", () => {
  withTempDir((outDir) => {
    write(path.join(outDir, "sw.js"), SW_TEMPLATE);

    const { logs, warns } = captureConsole(() => {
      rewriteServiceWorker(outDir, "app-abc.js", "main-def.js", "styles-ghi.css", TV_ASSETS);
    });
    const sw = readFileSync(path.join(outDir, "sw.js"), "utf8");

    assert.ok(sw.includes('"/assets/main-def.js", "/assets/app-abc.js"'));
    assert.ok(sw.includes('"/assets/styles-ghi.css"'));
    assert.ok(!sw.includes('"/css/tokens.css"'));
    assert.ok(!sw.includes('"/css/01-base.css"'));
    assert.ok(!sw.includes('"/css/02-layout.css"'));
    assert.ok(sw.includes('"/index.html"'));
    assert.ok(sw.includes('"/tv"'));
    assert.ok(sw.includes('"/assets/tv-aaa123.js"'));
    assert.ok(sw.includes('"/assets/tv-bbb456.css"'));
    assert.ok(!sw.includes("/tv/tv-app.ts"));
    assert.equal(warns.length, 0);
    assert.equal(logs.length, 1);
    assert.ok(logs[0].includes("main=/assets/main-def.js"));
  });
});

test("rewriteServiceWorker 在沒有 sw.js 時直接返回", () => {
  withTempDir((outDir) => {
    const { logs, warns } = captureConsole(() => {
      rewriteServiceWorker(outDir, "app-abc.js", "main-def.js", "styles-ghi.css", TV_ASSETS);
    });

    assert.deepEqual(logs, []);
    assert.deepEqual(warns, []);
    assert.equal(existsSync(path.join(outDir, "sw.js")), false);
  });
});

test("rewriteServiceWorker 在 sw.js 沒有可改寫 token 時 warn 且不改動檔案", () => {
  withTempDir((outDir) => {
    const original = 'const SHELL = ["/index.html", "/manifest.json"];\n';
    write(path.join(outDir, "sw.js"), original);

    const { logs, warns } = captureConsole(() => {
      rewriteServiceWorker(outDir, "app-abc.js", "main-def.js", "styles-ghi.css", TV_ASSETS);
    });

    assert.equal(readFileSync(path.join(outDir, "sw.js"), "utf8"), original);
    assert.deepEqual(logs, []);
    assert.equal(warns.length, 1);
    assert.ok(warns[0].includes("沒有任何改動"));
  });
});

test("rewriteServiceWorker 在缺少 hash 檔名時 warn 並仍改寫提供的項目", () => {
  withTempDir((outDir) => {
    const swPath = path.join(outDir, "sw.js");

    // 只有 css：改寫 /styles.css 與分片，app / main 缺失時 warn
    write(swPath, SW_TEMPLATE);
    let captured = captureConsole(() => {
      rewriteServiceWorker(outDir, undefined, undefined, "styles-ghi.css", TV_ASSETS);
    });
    let sw = readFileSync(swPath, "utf8");
    assert.ok(sw.includes('"/assets/styles-ghi.css"'));
    assert.ok(sw.includes('"/app.ts"'));
    assert.equal(captured.logs.length, 1);
    assert.ok(captured.warns.some((w) => w.includes("搵唔到 hash 檔名") && w.includes("app=undefined")));

    // 只有 app：改寫 /app.ts，但不會插入 main；仍 warn
    write(swPath, SW_TEMPLATE);
    captured = captureConsole(() => {
      rewriteServiceWorker(outDir, "app-abc.js", undefined, undefined, TV_ASSETS);
    });
    sw = readFileSync(swPath, "utf8");
    assert.ok(sw.includes('"/assets/app-abc.js"'));
    assert.ok(!sw.includes("/assets/main-"));
    assert.ok(captured.logs.length === 1);
    assert.ok(captured.warns.some((w) => w.includes("搵唔到 hash 檔名")));

    // 全部缺失：檔案原封不動，「無改動」與「找不到 hash」兩個 warn 都出現
    write(swPath, SW_TEMPLATE);
    captured = captureConsole(() => {
      rewriteServiceWorker(outDir, undefined, undefined, undefined);
    });
    assert.equal(readFileSync(swPath, "utf8"), SW_TEMPLATE);
    assert.equal(captured.logs.length, 0);
    assert.equal(captured.warns.length, 2);
    assert.ok(captured.warns.some((w) => w.includes("沒有任何改動")));
    assert.ok(captured.warns.some((w) => w.includes("搵唔到 hash 檔名")));
  });
});

test("rewriteServiceWorker 缺少 main / tvJs / tvCss 時會 warn 並仍改寫提供的項目", () => {
  withTempDir((outDir) => {
    write(path.join(outDir, "sw.js"), SW_TEMPLATE);
    const { logs, warns } = captureConsole(() => {
      rewriteServiceWorker(outDir, "app-abc.js", undefined, "styles-ghi.css");
    });
    const sw = readFileSync(path.join(outDir, "sw.js"), "utf8");
    assert.ok(sw.includes('"/assets/app-abc.js"'));
    assert.ok(sw.includes('"/assets/styles-ghi.css"'));
    assert.equal(logs.length, 1);
    assert.equal(warns.length, 1);
    assert.ok(warns[0].includes("main=undefined"));
    assert.ok(warns[0].includes("tvJs=undefined"));
    assert.ok(warns[0].includes("tvCss=undefined"));
  });
});

test("rewriteServiceWorker 改寫 tv entry JS 與 CSS，保留 /tv", () => {
  withTempDir((outDir) => {
    const template = [
      "const SHELL = [",
      '  "/tv",',
      '  "/tv/tv.css", "/tv/tv-app.ts",',
      '  "/styles.css", "/app.ts",',
      "];",
      "",
    ].join("\n");
    write(path.join(outDir, "sw.js"), template);
    const { logs, warns } = captureConsole(() => {
      rewriteServiceWorker(outDir, "app-abc.js", "main-def.js", "styles-ghi.css", {
        js: "tv-aaa111.js",
        css: "tv-bbb222.css",
      });
    });
    const sw = readFileSync(path.join(outDir, "sw.js"), "utf8");
    assert.ok(sw.includes('"/assets/tv-aaa111.js"'));
    assert.ok(sw.includes('"/assets/tv-bbb222.css"'));
    assert.ok(sw.includes('"/tv"'));
    assert.ok(!sw.includes("/tv.html"));
    assert.ok(!sw.includes("/tv/tv-app.ts"));
    assert.ok(!sw.includes("/tv/tv.css"));
    assert.equal(logs.length, 1);
    assert.equal(warns.length, 0);
  });
});

test("rewriteHtmlEntries 改寫三個 HTML 的 app.ts entry", () => {
  withTempDir((outDir) => {
    const html = (name) => `<!doctype html><html><head><title>${name}</title></head><body><script type="module" src="/app.ts"></script></body></html>`;
    for (const name of ["index.html", "edit.html", "credits.html"]) {
      write(path.join(outDir, name), html(name));
    }

    const { logs, warns } = captureConsole(() => {
      rewriteHtmlEntries(outDir, "app-abc.js");
    });

    for (const name of ["index.html", "edit.html", "credits.html"]) {
      const out = readFileSync(path.join(outDir, name), "utf8");
      assert.ok(out.includes('src="/assets/app-abc.js"'));
      assert.ok(!out.includes('src="/app.ts"'));
      assert.ok(out.includes(`<title>${name}</title>`));
    }
    assert.equal(logs.length, 3);
    assert.equal(warns.length, 0);
  });
});

test("rewriteHtmlEntries 在 app 為 undefined 時不改動任何 HTML", () => {
  withTempDir((outDir) => {
    const original = '<!doctype html><script type="module" src="/app.ts"></script>';
    write(path.join(outDir, "index.html"), original);

    const { logs, warns } = captureConsole(() => {
      rewriteHtmlEntries(outDir, undefined);
    });

    assert.equal(readFileSync(path.join(outDir, "index.html"), "utf8"), original);
    assert.deepEqual(logs, []);
    assert.deepEqual(warns, []);
  });
});

test("rewriteHtmlEntries 跳過不存在的 HTML，未含 entry 的檔案也不改動", () => {
  withTempDir((outDir) => {
    const withEntry = '<!doctype html><script type="module" src="/app.ts"></script>';
    const withoutEntry = "<!doctype html><h1>no entry</h1>";
    write(path.join(outDir, "index.html"), withEntry);
    write(path.join(outDir, "edit.html"), withoutEntry);

    const { logs } = captureConsole(() => {
      rewriteHtmlEntries(outDir, "app-abc.js");
    });

    assert.ok(readFileSync(path.join(outDir, "index.html"), "utf8").includes('src="/assets/app-abc.js"'));
    assert.equal(readFileSync(path.join(outDir, "edit.html"), "utf8"), withoutEntry);
    assert.equal(existsSync(path.join(outDir, "credits.html")), false);
    assert.equal(logs.length, 1);
  });
});

test("preparePublicDir 複製存在的 PWA 檔案與目錄並略過不存在的項目", () => {
  withTempDir((base) => {
    write(path.join(base, "sw.js"), "// sw");
    write(path.join(base, "manifest.json"), "{}");
    write(path.join(base, "art", "logo.png"), "png");
    const publicDir = path.join(base, ".vite-public");
    write(path.join(publicDir, "stale.txt"), "stale");

    captureConsole(() => {
      preparePublicDir(base);
    });

    assert.equal(readFileSync(path.join(publicDir, "sw.js"), "utf8"), "// sw");
    assert.equal(readFileSync(path.join(publicDir, "manifest.json"), "utf8"), "{}");
    assert.equal(readFileSync(path.join(publicDir, "art", "logo.png"), "utf8"), "png");
    assert.equal(existsSync(path.join(publicDir, "stale.txt")), false);
    assert.equal(existsSync(path.join(publicDir, "favicon.ico")), false);
    assert.equal(existsSync(path.join(publicDir, "sfx")), false);
  });
});

test("beastBuildPlugin 的 config / configResolved / closeBundle 在指定 base 運作", () => {
  withTempDir((base) => {
    write(path.join(base, "sw.js"), SW_TEMPLATE);
    const plugin = beastBuildPlugin(base);
    assert.equal(plugin.name, "beasttv-build");
    assert.equal(plugin.apply, "build");

    captureConsole(() => {
      plugin.config();
    });
    const publicDir = path.join(base, ".vite-public");
    assert.equal(existsSync(path.join(publicDir, "sw.js")), true);

    const outDir = path.join(base, "dist");
    write(path.join(outDir, "assets", "app-abc.js"), "");
    write(path.join(outDir, "assets", "main-def.js"), "");
    write(path.join(outDir, "assets", "styles-ghi.css"), "");
    write(path.join(outDir, "assets", "tv-aaa123.js"), "");
    write(path.join(outDir, "assets", "tv-bbb456.css"), "");
    write(path.join(outDir, "sw.js"), SW_TEMPLATE);
    for (const name of ["index.html", "edit.html", "credits.html"]) {
      write(path.join(outDir, name), '<!doctype html><script type="module" src="/app.ts"></script>');
    }

    plugin.configResolved({ build: { outDir: "dist" } });

    const { logs } = captureConsole(() => {
      plugin.closeBundle();
    });

    const sw = readFileSync(path.join(outDir, "sw.js"), "utf8");
    assert.ok(sw.includes('"/assets/main-def.js", "/assets/app-abc.js"'));
    assert.ok(sw.includes('"/assets/styles-ghi.css"'));
    assert.ok(!sw.includes('"/css/tokens.css"'));
    assert.ok(!sw.includes('"/css/01-base.css"'));
    for (const name of ["index.html", "edit.html", "credits.html"]) {
      assert.ok(readFileSync(path.join(outDir, name), "utf8").includes('src="/assets/app-abc.js"'));
    }
    assert.equal(existsSync(publicDir), false);
    assert.ok(logs.some((line) => line.includes("sw.js SHELL 已改寫")));
    assert.equal(logs.filter((line) => line.includes("script src")).length, 3);
  });
});

test("default export 保留 build.rollupOptions.input 的 keys 與 publicDir", () => {
  assert.deepEqual(
    Object.keys(viteConfig.build.rollupOptions.input),
    ["main", "edit", "credits", "tv", "app", "styles"],
  );
  assert.equal(viteConfig.publicDir, path.resolve(ROOT, ".vite-public"));
  assert.equal(viteConfig.root, ROOT);
  assert.equal(viteConfig.base, "/");
  assert.equal(viteConfig.plugins.length, 1);
  assert.equal(viteConfig.plugins[0].name, "beasttv-build");
});
