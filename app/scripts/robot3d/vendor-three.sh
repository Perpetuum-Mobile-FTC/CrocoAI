#!/usr/bin/env bash
# Rebuilds public/vendor/three/three-bundle.min.js (three.js + GLTFLoader + OrbitControls in ONE ES module).
# Why a bundle: the addons import the bare specifier "three", which needs an import map; an inline import map
# breaks CSP script-src 'self'. Usage: app/scripts/robot3d/vendor-three.sh [three-version]
set -euo pipefail
VERSION="${1:-0.187.0}"
APP="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cd "$TMP"
npm init -y >/dev/null
npm install --no-audit --no-fund "three@$VERSION" esbuild@0.25 >/dev/null
cp "$APP/scripts/robot3d/three-entry.js" entry.js
mkdir -p "$APP/public/vendor/three"
npx esbuild entry.js --bundle --format=esm --minify --legal-comments=none \
  --banner:js="/* three.js r${VERSION#0.} (MIT, see LICENSE) + GLTFLoader + OrbitControls, bundled by scripts/robot3d/vendor-three.sh */" \
  --outfile="$APP/public/vendor/three/three-bundle.min.js"
cp node_modules/three/LICENSE "$APP/public/vendor/three/LICENSE"
ls -l "$APP/public/vendor/three"
