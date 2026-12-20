#!/usr/bin/env bash
set -euo pipefail

GODOT_VERSION="${GODOT_VERSION:-4.8-stable}"
GODOT_TEMPLATE_DIR="${GODOT_TEMPLATE_DIR:-4.8.stable}"
GODOT_CACHE_HIT="${GODOT_CACHE_HIT:-false}"
GODOT_BIN="${HOME}/.cache/godot-ci/godot"
TEMPLATE_ROOT="${HOME}/.local/share/godot/export_templates/${GODOT_TEMPLATE_DIR}"

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

# ----------------------------------------------------------------------------
# 1. One-time idempotent legacy cleanup & API seed migration on main
# ----------------------------------------------------------------------------
LEGACY_PATHS=(
  android-tv
  docs/design
  docs/godot-design-kit/assets
  docs/REWRITE-PROGRESS.md
  samples
  scripts/bank.js
  scripts/import-tv-banks.js
  pnpm-workspace.yaml
  eslint.config.js
  sonar-project.properties
  public/godot
  tests/ci
  tests/helpers
  tests/api.test.js
  tests/app-state.test.js
  tests/app-ui-coverage.test.js
  tests/audio-ui.test.js
  tests/audit.js
  tests/bank-deck.test.js
  tests/design-system.test.js
  tests/diag.test.js
  tests/dom.test.js
  tests/edge.js
  tests/endgame.test.js
  tests/format.test.js
  tests/game.test.js
  tests/i18n.test.js
  tests/keys.test.js
  tests/lint.sh
  tests/logic.test.js
  tests/mock_sync_server.js
  tests/pre-commit
  tests/preview_result.js
  tests/real-app.test.js
  tests/reveal.test.js
  tests/ring.test.js
  tests/sfx.test.js
  tests/smoke.js
  tests/src-coverage.test.js
  tests/state.test.js
  tests/static-check.test.js
  tests/storage.test.js
  tests/turn.test.js
  tests/tv-app.test.js
  tests/utils.test.js
  tests/vite-config.test.js
)

git rm -rf --ignore-unmatch "${LEGACY_PATHS[@]}" >/dev/null 2>&1 || true

if [ -f api/_app.ts ] && grep -q 'join(ROOT, "samples", "seed.txt")' api/_app.ts; then
  python3 -c '
p = "api/_app.ts"
s = open(p, "r", encoding="utf-8").read()
s = s.replace("join(ROOT, \"samples\", \"seed.txt\")", "join(ROOT, \"godot\", \"assets\", \"data\", \"seed.txt\")")
open(p, "w", encoding="utf-8").write(s)
'
  git add api/_app.ts
fi

if ! git diff --cached --quiet; then
  echo "==> Committing one-time legacy cleanup on main..."
  git commit -m "chore: remove legacy files, migrate API seed path, stop tracking public/godot [skip ci]"
  git push origin HEAD:main
fi

# ----------------------------------------------------------------------------
# 2. Install / reuse cached Godot 4.8 & Web export templates
# ----------------------------------------------------------------------------
if [ "${GODOT_CACHE_HIT}" != "true" ] || [ ! -x "${GODOT_BIN}" ] || [ ! -f "${TEMPLATE_ROOT}/version.txt" ]; then
  echo "==> Installing Godot ${GODOT_VERSION} & Web export templates..."
  mkdir -p "${HOME}/.cache/godot-ci" "${TEMPLATE_ROOT}"

  curl -fSL -o /tmp/godot.zip \
    "https://github.com/godotengine/godot-builds/releases/download/${GODOT_VERSION}/Godot_v${GODOT_VERSION}_linux.x86_64.zip"
  unzip -o /tmp/godot.zip -d /tmp/godot_bin
  mv "/tmp/godot_bin/Godot_v${GODOT_VERSION}_linux.x86_64" "${GODOT_BIN}"
  chmod +x "${GODOT_BIN}"

  curl -fSL -o /tmp/templates.tpz \
    "https://github.com/godotengine/godot-builds/releases/download/${GODOT_VERSION}/Godot_v${GODOT_VERSION}_export_templates.tpz"
  unzip -o -j /tmp/templates.tpz "templates/web_*" "templates/version.txt" -d "${TEMPLATE_ROOT}"

  rm -rf /tmp/godot.zip /tmp/godot_bin /tmp/templates.tpz
fi

chmod +x "${GODOT_BIN}"
export PATH="${HOME}/.cache/godot-ci:${PATH}"

# ----------------------------------------------------------------------------
# 3. Fetch primary rounded font & subset NotoSansHK fallback for Web size
# ----------------------------------------------------------------------------
HUNINN_PATH="godot/assets/fonts/jf-openhuninn-2.1.ttf"
NOTO_PATH="godot/assets/fonts/NotoSansHK-Bold.ttf"

if [ ! -f "${HUNINN_PATH}" ]; then
  echo "==> Downloading jf-openhuninn-2.1.ttf..."
  mkdir -p "$(dirname "${HUNINN_PATH}")"
  curl -fSL -o "${HUNINN_PATH}" \
    "https://github.com/justfont/open-huninn-font/releases/download/v2.1/jf-openhuninn-2.1.ttf"
fi

if [ -f "${NOTO_PATH}" ] && [ -f "${HUNINN_PATH}" ]; then
  echo "==> Subsetting NotoSansHK-Bold.ttf fallback font for Web export..."
  if ! python3 -c "import fontTools" >/dev/null 2>&1; then
    python3 -m pip install --user --quiet fonttools >/dev/null 2>&1 \
      || python3 -m pip install --break-system-packages --quiet fonttools >/dev/null 2>&1 \
      || true
  fi

  python3 - <<'PYEOF' || echo "Warning: font subsetting skipped; using full NotoSansHK-Bold.ttf"
import glob
import os
from fontTools.ttLib import TTFont
from fontTools.subset import Subsetter, Options

huninn_path = "godot/assets/fonts/jf-openhuninn-2.1.ttf"
noto_path = "godot/assets/fonts/NotoSansHK-Bold.ttf"
orig_size = os.path.getsize(noto_path)

huninn_font = TTFont(huninn_path)
huninn_cps = set(huninn_font.getBestCmap().keys())
huninn_font.close()

keep_cps = set()
# Always keep ASCII, CJK punctuation, Fullwidth forms, and UI symbols
keep_cps.update(range(0x0020, 0x007F))
keep_cps.update(range(0x3000, 0x3040))
keep_cps.update(range(0xFF00, 0xFFF0))
for ch in "●∞×−✕←⏸★▶–—·…「」『』《》【】（）！？、。：；":
    keep_cps.add(ord(ch))

# Keep all characters used in seed.txt, scenes, and scripts
for pattern in ("godot/assets/data/*.txt", "godot/**/*.gd", "godot/**/*.tscn"):
    for path in glob.glob(pattern, recursive=True):
        try:
            with open(path, "r", encoding="utf-8", errors="ignore") as f:
                for ch in f.read():
                    keep_cps.add(ord(ch))
        except OSError:
            pass

# Keep every BMP CJK Unified Ideograph not already covered by jf-openhuninn-2.1
for cp in range(0x4E00, 0xA000):
    if cp not in huninn_cps:
        keep_cps.add(cp)

noto_font = TTFont(noto_path)
options = Options()
options.layout_features = ["*"]
options.name_IDs = ["*"]
options.drop_tables += ["DSIG"]
subsetter = Subsetter(options=options)
subsetter.populate(unicodes=keep_cps)
subsetter.subset(noto_font)
tmp_path = noto_path + ".subset.ttf"
noto_font.save(tmp_path)
noto_font.close()
os.replace(tmp_path, noto_path)

new_size = os.path.getsize(noto_path)
print(f"NotoSansHK-Bold.ttf subsetted: {orig_size/1024/1024:.2f} MB -> {new_size/1024/1024:.2f} MB")
PYEOF
fi

# ----------------------------------------------------------------------------
# 4. Import, run automated tests, and export Godot Web build
# ----------------------------------------------------------------------------
echo "==> Importing Godot project resources..."
godot --version
godot --headless --path godot --import --quit

echo "==> Running Godot automated tests..."
godot --headless --path godot --script res://tests/run_tests.gd

echo "==> Exporting Web build to public/godot..."
mkdir -p public/godot
godot --headless --path godot --export-release "Web" ../public/godot/index.html

for asset in apple-touch-icon.png favicon.ico icon-192.png icon-512.png icon-maskable-512.png; do
  if [ -f "public/${asset}" ]; then
    cp "public/${asset}" "public/godot/${asset}"
  fi
done

ls -lh public/godot/index.pck public/godot/index.wasm || true

# ----------------------------------------------------------------------------
# 5. Force-push single-commit orphan deploy branch (zero .git history bloat)
# ----------------------------------------------------------------------------
echo "==> Publishing Web build + Vercel API to orphan deploy branch..."
git checkout --orphan deploy-build
git rm -rf --cached . >/dev/null
git add -f \
  public/godot \
  api \
  godot/assets/data/seed.txt \
  package.json \
  package-lock.json \
  tsconfig.json \
  tsconfig.api.json \
  vercel.json
git commit -m "chore(deploy): Godot Web export + Vercel API [skip ci]"
git push --force origin HEAD:deploy
