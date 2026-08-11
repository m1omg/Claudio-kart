#!/usr/bin/env bash
# Sweep a circuit and report the fraction of near-black pixels per viewpoint.
# Usage: tools/scan_dark.sh <trackIndex> [steps]
set -u
T="${1:-0}"
N="${2:-16}"
OUT="${SCAN_OUT:-/tmp/scan}"
mkdir -p "$OUT"
for i in $(seq 0 $((N - 1))); do
  U=$(python3 -c "print(f'{$i/$N:.4f}')")
  F="$OUT/t${T}_u${U}.png"
  timeout 100 google-chrome-stable --headless=new --enable-unsafe-swiftshader \
    --use-gl=angle --use-angle=swiftshader --window-size=960,540 \
    --virtual-time-budget=14000 --screenshot="$F" \
    "http://127.0.0.1:8177/index.html?demo=$T&skip=1&at=$U" >/dev/null 2>&1
  # Fraction of pixels below 6% luminance, ignoring the HUD strip at the edges.
  python3 - "$F" "$U" <<'PY'
import sys
from PIL import Image
import numpy as np
f, u = sys.argv[1], sys.argv[2]
try:
    im = Image.open(f).convert('RGB')
except Exception as e:
    print(f"u={u} ERROR {e}"); raise SystemExit
a = np.asarray(im, dtype=np.float32) / 255.0
h, w = a.shape[:2]
a = a[int(h*0.08):int(h*0.92), int(w*0.16):int(w*0.97)]   # crop HUD
lum = a[..., 0]*0.299 + a[..., 1]*0.587 + a[..., 2]*0.114
dark = float((lum < 0.06).mean())
print(f"u={u} dark={dark*100:5.1f}%  mean={lum.mean():.3f}")
PY
done
