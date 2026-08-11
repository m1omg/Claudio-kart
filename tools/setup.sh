#!/usr/bin/env bash
# The game resolves "three" through the browser import map in index.html.
# The Node-side tools (validate_track, checkall, music_check) import the same
# source files, so they need the bare specifier to resolve too. This creates a
# tiny local shim pointing at the vendored build — no network, no npm install.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/node_modules/three"
printf '{"name":"three","version":"0.169.0","type":"module","main":"three.module.js","exports":{".":"./three.module.js"}}' \
  > "$ROOT/node_modules/three/package.json"
ln -sf ../../vendor/three.module.js "$ROOT/node_modules/three/three.module.js"
echo "three shim ready — you can now run:"
echo "  node tools/checkall.mjs"
echo "  node tools/music_check.mjs"
