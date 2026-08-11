#!/usr/bin/env python3
"""
Turn the generated albedo textures into genuinely tileable JPEGs.

GPT Image 2 gets *close* to seamless but still leaves visible edges when a
texture is repeated 60+ times across a track. We fix that with a wrap-around
cross-fade: the right band is blended into the left band (and bottom into top)
with a smoothstep ramp, which makes opposite edges identical by construction.
A mild histogram flattening pass also kills the low-frequency brightness
gradient that otherwise shows up as blotches at grazing angles.
"""
import sys, pathlib
import numpy as np
from PIL import Image, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "_source"
DST = ROOT / "assets" / "textures"
OUT_SIZE = 1024
BAND = 0.11          # fraction of the image cross-faded
QUALITY = 88


def smoothstep(t):
    return t * t * (3.0 - 2.0 * t)


def wrap_blend(a):
    """a: float32 HxWx3 -> seamless, cropped by the blend band."""
    h, w = a.shape[:2]
    b = int(round(w * BAND))
    if b < 4:
        return a

    # --- horizontal: fold the right band onto the left band ---
    ramp = smoothstep(np.linspace(0.0, 1.0, b, dtype=np.float32))[None, :, None]
    left = a[:, :b]
    right = a[:, w - b:]
    a = a.copy()
    a[:, :b] = right * (1.0 - ramp) + left * ramp
    a = a[:, : w - b]

    # --- vertical: same thing on the other axis ---
    h, w = a.shape[:2]
    b = int(round(h * BAND))
    ramp = smoothstep(np.linspace(0.0, 1.0, b, dtype=np.float32))[:, None, None]
    top = a[:b]
    bottom = a[h - b:]
    a = a.copy()
    a[:b] = bottom * (1.0 - ramp) + top * ramp
    a = a[: h - b]
    return a


def flatten_lighting(img, strength=0.75):
    """Divide out the very-low-frequency luminance so tiles don't blotch."""
    blur = img.filter(ImageFilter.GaussianBlur(radius=img.width / 9))
    a = np.asarray(img, dtype=np.float32)
    b = np.asarray(blur, dtype=np.float32)
    mean = b.mean(axis=(0, 1), keepdims=True)
    corrected = a * (mean / np.maximum(b, 8.0))
    out = a * (1.0 - strength) + corrected * strength
    return np.clip(out, 0, 255)


# ---------------------------------------------------------------------------
# Albedo normalisation.
#
# An image generator produces a picture of a material as it LOOKS under some
# lighting — but an albedo map must be the material's *reflectance*, which the
# renderer then lights. Feeding a picture in directly double-darkens it: the
# texture is decoded from sRGB to linear before shading, so a photo of asphalt
# at sRGB 0.24 becomes linear 0.05, and once a low sun hits it at a grazing
# angle the surface renders as pure black.
#
# So each texture is rescaled in LINEAR space to a plausible reflectance for
# its material class. Values below are linear albedo, roughly matching measured
# real-world figures but floored so nothing can render as a void.
TARGET_ALBEDO = {
    "asphalt": 0.10,        # real tarmac is 0.04-0.12; top of the range reads better
    "citytile": 0.10,
    "concrete": 0.32,
    "grass": 0.16,
    "sand": 0.30,
    "snow": 0.62,
    "cliff": 0.18,
    "wood": 0.13,
    "lava_rock": 0.07,      # near-black basalt, but never zero
    "metal_panel": 0.30,
    "checker": 0.40,        # keep the black/white contrast intact
    "alu_brushed": 0.20,
    "alu_white": 0.55,
    "glass_dark": 0.06,     # dark glass still has to show its highlights
    "wafer": 0.20,
    "lattice": 0.32,
    "solar": 0.09,
    "fabric_mesh": 0.10,
}


def srgb_to_linear(s):
    return np.where(s <= 0.04045, s / 12.92, ((s + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(l):
    l = np.clip(l, 0.0, 1.0)
    return np.where(l <= 0.0031308, l * 12.92, 1.055 * (l ** (1 / 2.4)) - 0.055)


def normalize_albedo(a, name):
    """Rescale to the material's target mean linear reflectance."""
    target = None
    for key, val in TARGET_ALBEDO.items():
        if name.startswith(key):
            target = val
            break
    if target is None:
        return a

    lin = srgb_to_linear(a / 255.0)
    lum = lin[..., 0] * 0.2126 + lin[..., 1] * 0.7152 + lin[..., 2] * 0.0722
    mean = float(lum.mean())
    if mean <= 1e-6:
        return a
    gain = target / mean
    # A soft shoulder keeps highlights from clipping to flat white when a very
    # dark texture needs a large gain.
    out = lin * gain
    out = out / (1.0 + np.maximum(out - 0.85, 0.0))
    return linear_to_srgb(out) * 255.0


def process(path, flatten=True):
    img = Image.open(path).convert("RGB")
    a = flatten_lighting(img) if flatten else np.asarray(img, dtype=np.float32)
    a = wrap_blend(a)
    a = normalize_albedo(a, path.stem)
    out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    out = out.resize((OUT_SIZE, OUT_SIZE), Image.LANCZOS)
    dest = DST / (path.stem + ".jpg")
    out.save(dest, "JPEG", quality=QUALITY, optimize=True, subsampling=1)
    return dest, dest.stat().st_size


if __name__ == "__main__":
    total = 0
    for p in sorted(SRC.glob("*_albedo.png")):
        # The checkerboard is already perfectly periodic; blending would smear it.
        flatten = "checker" not in p.name
        dest, size = process(p, flatten=flatten)
        total += size
        print(f"{dest.name:28s} {size/1024:7.1f} KB")
    print(f"total {total/1024/1024:.2f} MB")
