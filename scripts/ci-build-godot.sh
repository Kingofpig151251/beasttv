#!/usr/bin/env bash
set -euo pipefail

GODOT_VERSION="${GODOT_VERSION:-4.8-stable}"
GODOT_TEMPLATE_DIR="${GODOT_TEMPLATE_DIR:-4.8.stable}"
GODOT_CACHE_HIT="${GODOT_CACHE_HIT:-false}"
GODOT_BIN="${HOME}/.cache/godot-ci/godot"
TEMPLATE_ROOT="${HOME}/.local/share/godot/export_templates/${GODOT_TEMPLATE_DIR}"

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

HUNINN_PATH="godot/assets/fonts/jf-openhuninn-2.1.ttf"
if [ ! -f "${HUNINN_PATH}" ]; then
  echo "==> Downloading jf-openhuninn-2.1.ttf..."
  mkdir -p "$(dirname "${HUNINN_PATH}")"
  curl -fSL -o "${HUNINN_PATH}" \
    "https://github.com/justfont/open-huninn-font/releases/download/v2.1/jf-openhuninn-2.1.ttf"
fi

echo "==> Importing Godot project resources..."
godot --version
godot --headless --path godot --import --quit

echo "==> Running Godot automated tests..."
godot --headless --path godot --script res://tests/run_tests.gd

echo "==> Exporting Web build to public/godot..."
mkdir -p public/godot
godot --headless --path godot --export-release "Web" ../public/godot/index.html

echo "==> Committing and pushing updated Web build..."
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add public/godot
if git diff --cached --quiet; then
  echo "No changes in public/godot"
else
  git commit -m "chore(godot): rebuild Web export [skip ci]"
  git push origin HEAD:main
fi
