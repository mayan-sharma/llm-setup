# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "pillow"]
# ///
"""Packs the frames flock.py rendered into .webp sheets beside this script.

    uv run sheets.py FRAMES

sheep-<kind>.webp and dog.webp: a row for each pose, a column for each heading (herd.js has
the order). The props stay one picture each.
"""
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

HERE, FRAMES = Path(__file__).parent, Path(sys.argv[1])
SHEEP = ["stand", "graze1", "graze2", "walk1", "walk2", "walk3", "walk4", "sleep", "bleat", "happy"]
DOG = [f"run{i}" for i in range(6)] + ["stand", "sit1", "sit2", "bark"]


def clean(im):
    """Takes off the last haze of the shadow, which would show the edge of the picture."""
    a = np.asarray(im.convert("RGBA")).astype(float)
    shade = a[..., :3].max(-1) < 40
    a[..., 3] = np.where(shade, np.clip((a[..., 3] - 26) * 0.86, 0, 255), a[..., 3])
    h, w = shade.shape
    y, x = np.mgrid[:h, :w]
    edge = np.minimum.reduce([x, y, w - 1 - x, h - 1 - y]) / (0.05 * w)
    a[..., 3] *= np.where(shade, np.clip(edge, 0, 1), 1)
    return Image.fromarray(a.round().astype("uint8"))


def save(im, out):
    im.save(HERE / out, quality=72, alpha_quality=82, method=4)
    print(out, im.size, (HERE / out).stat().st_size // 1024, "KB")


def pack(stem, poses, headings, out):
    """Sixteen headings across; the next sixteen come below all the poses of the first."""
    px = Image.open(FRAMES / f"{stem}-00-{poses[0]}.png").width
    sheet = Image.new("RGBA", (px * 16, px * len(poses) * (headings // 16)))
    for y, p in enumerate(poses):
        for h in range(headings):
            sheet.paste(clean(Image.open(FRAMES / f"{stem}-{h:02}-{p}.png")), (px * (h % 16), px * (y + h // 16 * len(poses))))
    save(sheet, out)


with ThreadPoolExecutor() as pool:
    jobs = [pool.submit(pack, f"sheep-{k}", SHEEP, 16, f"sheep-{k}.webp") for k in ("cream", "mist", "coal", "rose", "moss")]
    jobs.append(pool.submit(pack, "dog", DOG, 32, "dog.webp"))
    for f in sorted(FRAMES.glob("*.png")):
        if not f.name.startswith(("sheep-", "dog-")):
            jobs.append(pool.submit(lambda f: save(clean(Image.open(f)), f.with_suffix(".webp").name), f))
    for j in jobs:
        j.result()
