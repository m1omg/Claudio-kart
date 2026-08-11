#!/usr/bin/env bash
# Headless capture: tools/shoot.sh <outfile> <query> [virtual-time-ms]
# e.g. tools/shoot.sh dune.png "demo=2&skip=1" 20000
set -u
OUT="${1:-shot.png}"
Q="${2:-demo=0&skip=1}"
VT="${3:-16000}"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
timeout 120 google-chrome-stable \
  --headless=new --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader \
  --enable-logging=stderr --v=0 --window-size=1600,900 \
  --virtual-time-budget="$VT" --screenshot="$OUT" \
  "http://127.0.0.1:8177/index.html?$Q" 2>&1 \
  | grep -Ei "CONSOLE|Uncaught|TypeError|ReferenceError|SyntaxError|Failed to load" \
  | grep -v "GL Driver Message" | head -30
echo "--- wrote $OUT ---"
