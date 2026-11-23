#!/usr/bin/env python3
"""Render crisp anti-aliased KristaTech PNG extension icons at exact MV3 pixel dimensions."""
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "public", "icons")
os.makedirs(OUT_DIR, exist_ok=True)

BG_DARK = (11, 16, 29, 255)       # #0b101d
COBALT = (118, 149, 205, 255)     # #7695CD
CORAL = (245, 137, 124, 255)      # #F5897C

# Vector coordinates normalized from official public/logo.svg viewBox="179.765625 143.0078125 58 58"
VX, VY, VW = 179.765625, 143.0078125, 58.0

K_POLY = [
    (225.105469, 194.265625),
    (209.386719, 172.542969),
    (209.386719, 194.265625),
    (199.753906, 194.265625),
    (199.753906, 170.3125),
    (209.386719, 170.3125),
    (223.976562, 149.75),
    (235.203125, 149.75),
    (220.058594, 171.078125),
    (236.859375, 194.265625),
]

SQUARES = [
    (190.210938, 160.769531, 199.753906, 170.3125),
    (199.753906, 151.226562, 209.292969, 160.769531),
    (180.671875, 151.226562, 190.210938, 160.769531),
]


def render_icon(size: int) -> None:
    scale = 4
    hi = size * scale
    img = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = max(2, hi // 24)
    radius = hi // 5
    draw.rounded_rectangle([pad, pad, hi - pad, hi - pad], radius=radius, fill=BG_DARK)

    inner_pad = hi * 0.14
    span = hi - 2 * inner_pad

    def tx(pt):
        return (
            inner_pad + ((pt[0] - VX) / VW) * span,
            inner_pad + ((pt[1] - VY) / VW) * span,
        )

    for sq in SQUARES:
        x0, y0 = tx((sq[0], sq[1]))
        x1, y1 = tx((sq[2], sq[3]))
        draw.rectangle([x0, y0, x1, y1], fill=COBALT)

    draw.polygon([tx(p) for p in K_POLY], fill=CORAL)

    final_img = img.resize((size, size), Image.Resampling.LANCZOS)
    out_path = os.path.join(OUT_DIR, f"icon-{size}.png")
    final_img.save(out_path, format="PNG")
    print(f"Generated {out_path} ({size}x{size})")


if __name__ == "__main__":
    for sz in (16, 32, 48, 128):
        render_icon(sz)
