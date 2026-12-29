# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "pillow"]
# ///
"""Paints the meadow: grass.webp, a tile that repeats without a seam.

    uv run ground.py
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE, N = Path(__file__).parent, 1024
rng = np.random.default_rng(7)


def noise(scale):
    """Smooth noise that wraps: random waves of about `scale` px, summed in the frequency domain."""
    f = np.fft.fftfreq(N)
    r = np.hypot(*np.meshgrid(f, f))
    n = np.fft.ifft2(np.fft.fft2(rng.standard_normal((N, N))) * np.exp(-((r * scale) ** 2) * 6)).real
    return (n - n.min()) / (n.max() - n.min())


def hexc(s):
    return np.array([int(s[i : i + 2], 16) for i in (1, 3, 5)], float)


big, mid = noise(420), noise(130)
t = np.clip((big * 0.65 + mid * 0.35 - 0.3) / 0.4, 0, 1)[..., None]
im = hexc("#7fb04c") * (1 - t) + hexc("#9cc65c") * t
im += (noise(18)[..., None] - 0.5) * 16
im = Image.fromarray(np.clip(im, 0, 255).astype("uint8"))


def everywhere(draw):  # what crosses an edge comes back on the other side
    for dx in (-N, 0, N):
        for dy in (-N, 0, N):
            draw(dx, dy)


blades = Image.new("RGBA", (N * 2, N * 2))
d = ImageDraw.Draw(blades)
for _ in range(520):
    x, y, dark = rng.uniform(0, N), rng.uniform(0, N), rng.random() < 0.6
    c = (74, 122, 44, 95) if dark else (196, 226, 128, 105)
    for k in range(3):
        lean, tall = (k - 1) * 3.4 + rng.uniform(-1, 1), rng.uniform(7, 12)
        everywhere(lambda dx, dy: d.line([(2 * (x + k * 2 + dx), 2 * (y + dy)), (2 * (x + k * 2 + lean + dx), 2 * (y - tall + dy))], fill=c, width=4))
for _ in range(105):
    x, y = rng.uniform(0, N), rng.uniform(0, N)
    petal = [(255, 255, 255, 235), (255, 226, 110, 235), (240, 170, 190, 235)][rng.choice(3, p=[0.55, 0.3, 0.15])]
    for a in range(5):
        px, py = x + 2.7 * np.cos(a * 1.2566), y + 2.0 * np.sin(a * 1.2566)
        everywhere(lambda dx, dy: d.ellipse([2 * (px - 1.8 + dx), 2 * (py - 1.5 + dy), 2 * (px + 1.8 + dx), 2 * (py + 1.5 + dy)], fill=petal))
    everywhere(lambda dx, dy: d.ellipse([2 * (x - 1.4 + dx), 2 * (y - 1.2 + dy), 2 * (x + 1.4 + dx), 2 * (y + 1.2 + dy)], fill=(242, 170, 50, 255)))
blades = blades.resize((N, N), Image.LANCZOS)
im.paste(blades, (0, 0), blades)
im.save(HERE / "grass.webp", quality=82, method=6)
print("grass.webp", (HERE / "grass.webp").stat().st_size // 1024, "KB")
