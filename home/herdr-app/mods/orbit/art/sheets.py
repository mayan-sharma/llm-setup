# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "pillow"]
# ///
"""Gives the frames jelly.py rendered their bloom and packs them, beside this script.

    uv run sheets.py FRAMES

jelly.webp: a column for each squeeze, four headings' worth of columns side by side.
moods.webp: a row for each mood, a column for each squeeze. jelly.js knows the layout.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).parent


def bloom(im):
    """Light spilling out of what is lit: the picture, blurred wide and laid under itself."""
    a = np.asarray(im.convert("RGBA"), float) / 255
    rgb, alpha = a[..., :3] * a[..., 3:], a[..., 3]
    layers = Image.fromarray((np.dstack([rgb, alpha]) * 255).astype("uint8"), "RGBA")
    px = im.width / 176
    spill = sum(k * np.asarray(layers.filter(ImageFilter.GaussianBlur(r * px)), float) / 255 for r, k in ((3, 0.35), (10, 0.45)))
    out = np.clip(np.dstack([rgb, alpha]) + spill * (1 - alpha[..., None] * 0.45), 0, 1)
    cover = np.maximum(out[..., 3], out[..., :3].max(2))
    straight = np.where(cover[..., None] > 0.004, out[..., :3] / np.maximum(cover, 0.004)[..., None], 0)
    return Image.fromarray((np.dstack([np.clip(straight, 0, 1), cover]) * 255).round().astype("uint8"), "RGBA")


def pack(frames, names, out, across):
    cells = [[bloom(Image.open(frames / f"{n}.png")) for n in row] for row in names]
    px, wide = cells[0][0].width, len(names[0])
    sheet = Image.new("RGBA", (px * across * wide, px * -(-len(names) // across)))
    for i, row in enumerate(cells):
        for j, im in enumerate(row):
            sheet.paste(im, (px * (i % across * wide + j), px * (i // across)))
    sheet.save(HERE / out, quality=76, method=4)
    print(out, sheet.size, (HERE / out).stat().st_size // 1024, "KB")


if __name__ == "__main__":
    frames = Path(sys.argv[1])
    pack(frames, [[f"swim-{h:02}-{k}" for k in range(6)] for h in range(64)], "jelly.webp", 4)
    pack(frames, [[f"{m}-{k}" for k in range(6)] for m in ("blocked", "done", "working")], "moods.webp", 1)
