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
# 1. Install / reuse cached Godot 4.8 & Web export templates
# ----------------------------------------------------------------------------
if [[ "${GODOT_CACHE_HIT}" != "true" ]] || [[ ! -x "${GODOT_BIN}" ]] || [[ ! -f "${TEMPLATE_ROOT}/version.txt" ]]; then
  echo "==> Installing Godot ${GODOT_VERSION} & Web export templates..."
  mkdir -p "${HOME}/.cache/godot-ci" "${TEMPLATE_ROOT}"

  curl -fSL --proto '=https' -o /tmp/godot.zip \
    "https://github.com/godotengine/godot-builds/releases/download/${GODOT_VERSION}/Godot_v${GODOT_VERSION}_linux.x86_64.zip"
  unzip -o /tmp/godot.zip -d /tmp/godot_bin
  mv "/tmp/godot_bin/Godot_v${GODOT_VERSION}_linux.x86_64" "${GODOT_BIN}"
  chmod +x "${GODOT_BIN}"

  curl -fSL --proto '=https' -o /tmp/templates.tpz \
    "https://github.com/godotengine/godot-builds/releases/download/${GODOT_VERSION}/Godot_v${GODOT_VERSION}_export_templates.tpz"
  unzip -o -j /tmp/templates.tpz "templates/web_*" "templates/version.txt" -d "${TEMPLATE_ROOT}"

  rm -rf /tmp/godot.zip /tmp/godot_bin /tmp/templates.tpz
fi

chmod +x "${GODOT_BIN}"
export PATH="${HOME}/.cache/godot-ci:${PATH}"

# ----------------------------------------------------------------------------
# 2. Ensure cute rounded font (jf-openhuninn-2.1.ttf) is present
# ----------------------------------------------------------------------------
HUNINN_PATH="godot/assets/fonts/jf-openhuninn-2.1.ttf"

if [[ ! -f "${HUNINN_PATH}" ]]; then
  echo "==> Downloading jf-openhuninn-2.1.ttf..."
  mkdir -p "$(dirname "${HUNINN_PATH}")"
  curl -fSL --proto '=https' -o "${HUNINN_PATH}" \
    "https://github.com/justfont/open-huninn-font/releases/download/v2.1/jf-openhuninn-2.1.ttf"
fi

# ----------------------------------------------------------------------------
# 3. Import, run automated tests, and export Godot Web build
# ----------------------------------------------------------------------------
echo "==> Importing Godot project resources..."
godot --version
godot --headless --path godot --import --quit

echo "==> Running Godot automated tests..."
godot --headless --path godot --script res://tests/run_tests.gd

echo "==> Exporting versioned Web build to public/godot..."
BUILD_ID="${GITHUB_SHA:-$(git rev-parse HEAD 2>/dev/null || date +%s)}"
BUILD_ID="${BUILD_ID:0:8}"
rm -rf public/godot
mkdir -p public/godot
godot --headless --path godot --export-release "Web" "../public/godot/app-${BUILD_ID}.html"
mv "public/godot/app-${BUILD_ID}.html" "public/godot/index.html"

# Inject build stamp + legacy Service Worker / bfcache auto-cleanup into index.html
python3 - "${BUILD_ID}" <<'PY'
import sys
from pathlib import Path

build_id = sys.argv[1]
p = Path("public/godot/index.html")
html = p.read_text(encoding="utf-8")
snippet = (
    f'<meta name="beasttv-build" content="{build_id}">'
    '<script>(function(){try{'
    'if("serviceWorker"in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){'
    'if(!rs||!rs.length)return;'
    'Promise.all(rs.map(function(r){return r.unregister();})).then(function(){'
    'if("caches"in window){caches.keys().then(function(ks){return Promise.all(ks.map(function(c){return caches.delete(c);}));}).finally(function(){location.reload();});}'
    'else{location.reload();}});});}'
    'if("caches"in window){caches.keys().then(function(ks){ks.forEach(function(c){caches.delete(c);});});}'
    'window.addEventListener("pageshow",function(e){if(e.persisted)location.reload();});'
    '}catch(e){}})();</script>'
)
if "</head>" in html:
    html = html.replace("</head>", snippet + "\n</head>", 1)
p.write_text(html, encoding="utf-8")
print(f"Injected cache-buster for build {build_id}")
PY

for asset in apple-touch-icon.png favicon.ico icon-192.png icon-512.png icon-maskable-512.png; do
  if [[ -f "public/${asset}" ]]; then
    cp "public/${asset}" "public/godot/${asset}"
  fi
done

ls -lh "public/godot/app-${BUILD_ID}.pck" "public/godot/app-${BUILD_ID}.wasm" || true

# ----------------------------------------------------------------------------
# 4. Force-push single-commit orphan deploy branch (zero .git history bloat)
# ----------------------------------------------------------------------------
echo "==> Publishing static Godot Web build to orphan deploy branch..."
git checkout --orphan deploy-build
git rm -rf --cached . >/dev/null
git add -f \
  public/godot \
  vercel.json
git commit -m "chore(deploy): static Godot Web export [skip ci]"
git push --force origin HEAD:deploy
