# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "pillow"]
# ///
"""Paints Orbit's art: planets, the light on them, suns, rocks and the sky.

    uv run make.py            # writes the .webp files beside this script

A planet is two pictures: its surface, lit flat, and one of 16 shades that says
where its sun is. So one set of shades lights every planet, and the dark side is
always away from the sun of its own system.
"""
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).parent
SIZE, SS = 288, 2  # planet px, supersampling


def hexc(s):
    return np.array([int(s[i : i + 2], 16) for i in (1, 3, 5)], float) / 255


# ---- noise -------------------------------------------------------------------


def perlin3(p, seed):
    rng = np.random.default_rng(seed)
    perm = np.concatenate([rng.permutation(256)] * 3)
    g = rng.normal(size=(256, 3))
    g /= np.linalg.norm(g, axis=1, keepdims=True)
    i = np.floor(p).astype(int)
    f = p - i
    u = f * f * f * (f * (f * 6 - 15) + 10)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                c = i + (dx, dy, dz)
                h = perm[perm[perm[c[..., 0] & 255] + (c[..., 1] & 255)] + (c[..., 2] & 255)]
                d = (g[h] * (f - (dx, dy, dz))).sum(-1)
                w = (u[..., 0] if dx else 1 - u[..., 0]) * (u[..., 1] if dy else 1 - u[..., 1]) * (u[..., 2] if dz else 1 - u[..., 2])
                out = out + d * w
    return out


def fbm(p, seed, octaves=5, ridged=False):
    total, amp, norm = 0, 1.0, 0
    for o in range(octaves):
        n = perlin3(p * 2**o + 17.3 * o, seed + o)
        total = total + amp * ((1 - np.abs(n) * 2.2) if ridged else n * 1.5)
        norm += amp
        amp *= 0.52
    return total / norm


def ramp(t, stops):
    t = np.clip(t, 0, 1)
    at = [s[0] for s in stops]
    cols = np.array([hexc(s[1]) for s in stops])
    return np.stack([np.interp(t, at, cols[:, k]) for k in range(3)], -1)


# ---- planets -----------------------------------------------------------------


def sphere(px):
    a = (np.arange(px) + 0.5) / px * 2 - 1
    x, y = np.meshgrid(a, a)
    r = np.hypot(x, y)
    z = np.sqrt(np.clip(1 - r * r, 0, 1))
    return x, y, z, r


def turned(x, y, z, tilt, yaw):
    c, s = np.cos(tilt), np.sin(tilt)
    x, y = x * c - y * s, x * s + y * c
    c, s = np.cos(yaw), np.sin(yaw)
    return np.stack([x * c + z * s, y, z * c - x * s], -1)


def gas(p, seed, stops, bands=5.0, warp=0.35):
    w = fbm(p * [1.1, 3.2, 1.1], seed)
    fine = fbm(p * [1.6, 11, 1.6], seed + 40, 4)
    lat = p[..., 1] + warp * 0.28 * w
    t = 0.5 + 0.34 * np.sin(lat * bands * np.pi + 1.7 * w) + 0.22 * fine
    col = ramp(t, stops)
    rng = np.random.default_rng(seed)
    for _ in range(2):  # storms
        c = np.array([rng.uniform(-0.6, 0.6), rng.uniform(-0.5, 0.5), 0.8])
        c /= np.linalg.norm(c)
        d = np.sqrt((((p - c) * [1, 2.1, 1]) ** 2).sum(-1))
        k = np.clip(1 - d / rng.uniform(0.18, 0.3), 0, 1)[..., None] ** 0.6
        col = col * (1 - 0.75 * k) + hexc(stops[-1][1]) * 0.75 * k
    return col


def ocean(p, seed, sea, land, cloud="#f3f6f4"):
    h = fbm(p * 1.7, seed, 6)
    shore = np.clip((h - 0.06) * 14, 0, 1)[..., None]
    water = ramp(0.5 + h * 1.6, sea)
    ground = ramp((h - 0.06) * 3.2 + 0.18 * fbm(p * 7, seed + 9, 3), land)
    col = water * (1 - shore) + ground * shore
    q = p + 0.35 * np.stack([fbm(p * 1.4, seed + 20 + k, 3) for k in range(3)], -1)
    c = np.clip(fbm(q * [1.6, 3.4, 1.6], seed + 30, 5) * 3.0 - 0.25, 0, 1)[..., None] * 0.85
    return col * (1 - c) + hexc(cloud) * c


def rocky(p, seed, stops, craters=46):
    h = fbm(p * 2.1, seed, 6)
    rng = np.random.default_rng(seed)
    dent = np.zeros(p.shape[:2])
    for _ in range(craters):
        c = rng.normal(size=3)
        c /= np.linalg.norm(c)
        r = rng.uniform(0.04, 0.09) if rng.random() < 0.8 else rng.uniform(0.14, 0.24)
        d = np.linalg.norm(p - c, axis=-1) / r
        dent += np.where(d < 1, -0.16 * (1 - d**2), 0) + 0.13 * np.exp(-(((d - 1.02) / 0.13) ** 2))
    return ramp(0.48 + 0.75 * h + dent, stops)


def molten(p, seed, stops, glow):
    crust = ramp(0.45 + fbm(p * 2.4, seed, 5), stops)
    crack = np.clip(fbm(p * 1.9, seed + 7, 5, True) * 3.4 - 2.15, 0, 1)[..., None] ** 1.4
    return crust * (1 - crack) + hexc(glow) * crack


TERRA = [(0, "#6e2a18"), (0.3, "#b4552f"), (0.55, "#d98456"), (0.8, "#efc39a"), (1, "#f8e6cf")]
KINDS = {
    # one look per agent people start most, then a few for everyone else
    "claude": lambda p, s: gas(p, s, TERRA),
    "codex": lambda p, s: gas(p, s, [(0, "#3f7f86"), (0.35, "#86bcc0"), (0.65, "#cfe5e3"), (1, "#fbfdfb")], 3.2, 0.7),
    "grok": lambda p, s: rocky(p, s, [(0, "#17181c"), (0.45, "#4a4c54"), (0.8, "#8f9098"), (1, "#dcdad4")]),
    "tide": lambda p, s: ocean(p, s, [(0, "#06203f"), (0.6, "#0f4f86"), (1, "#2b8fbd")], [(0, "#c9b98a"), (0.3, "#6f8f54"), (0.8, "#4d6340"), (1, "#8d7d66")]),
    "moss": lambda p, s: ocean(p, s, [(0, "#0b2b2b"), (1, "#1f6b5c")], [(0, "#8fa65a"), (0.5, "#4f7a45"), (1, "#27452f")], "#e6efd8"),
    "ember": lambda p, s: molten(p, s, [(0, "#150c0d"), (0.6, "#3d2624"), (1, "#6d4a40")], "#ff9a3d"),
    "dune": lambda p, s: rocky(p, s, [(0, "#6a3f25"), (0.45, "#b98347"), (0.8, "#e2bd7c"), (1, "#f6e6bd")], 16),
    "rose": lambda p, s: gas(p, s, [(0, "#4a2036"), (0.4, "#99506a"), (0.7, "#d797a0"), (1, "#f7dcd3")], 6.5, 0.5),
}


def save(name, rgb, alpha, px, quality=86):
    a = np.clip(np.dstack([rgb, alpha]), 0, 1)
    # shrink premultiplied, so the edge does not pick up the colour outside it
    a[..., :3] *= a[..., 3:]
    n = a.shape[0] // px
    a = a.reshape(px, n, px, n, 4).mean((1, 3))
    a[..., :3] /= np.maximum(a[..., 3:], 1e-4)
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype("uint8"), "RGBA").save(HERE / f"{name}.webp", quality=quality, alpha_quality=92, method=6)


def planet(k, v):
    name, paint = list(KINDS.items())[k]
    px = SIZE * SS
    x, y, z, r = sphere(px)
    edge = np.clip((1 - r) * px / 2 / SS + 0.5, 0, 1)
    p = turned(x, y, z, 0.35 - 0.7 * v, 1.9 * v + k)
    col = paint(p, 100 * k + 31 * v + 5) * (0.62 + 0.38 * z[..., None] ** 0.55)
    save(f"{name}-{v}", col, edge, SIZE)


def shades(n=16):
    """The night side as black, the lit limb as a thin veil of air; `shade-i` has its sun at i/n of a turn."""
    px = SIZE * SS
    x, y, z, r = sphere(px)
    edge = np.clip((1 - r) * px / 2 / SS + 0.5, 0, 1)
    for i in range(n):
        a = 2 * np.pi * i / n
        lit = (x * np.cos(a) + y * np.sin(a)) * 0.86 + z * 0.5
        day = np.clip((lit + 0.16) / 0.72, 0, 1)
        day = day * day * (3 - 2 * day)
        dark = (1 - day) * 0.93
        air = np.clip((r - 0.8) / 0.2, 0, 1) ** 2.4 * np.clip(lit * 1.5, 0, 1) * 0.55
        alpha = dark + (1 - dark) * air
        rgb = (hexc("#04060d") * dark[..., None] + hexc("#dcecff") * ((1 - dark) * air)[..., None]) / np.maximum(alpha, 1e-4)[..., None]
        save(f"shade-{i}", rgb, alpha * edge, SIZE, 80)


def rock(v):
    px, out = 96 * 4, 96
    x, y, z, r = sphere(px)
    ang = np.stack([np.cos(np.arctan2(y, x)), np.sin(np.arctan2(y, x)), 0 * x], -1)
    rim = 0.74 + 0.34 * fbm(ang * 1.25 + v * 9, 70 + v, 3)
    q = r / rim
    zz = np.sqrt(np.clip(1 - q * q, 0, 1))
    p = np.stack([x, y, zz], -1)
    h = fbm(p * 2.6, 80 + v, 5) + 0.6 * zz
    gy, gx = np.gradient(h, 2 / px)
    nrm = np.stack([-gx * 0.5 + x / rim, -gy * 0.5 + y / rim, 0.25 + zz], -1)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    base = ramp(0.45 + 0.8 * fbm(p * 4, 90 + v, 4), [(0, "#4b443f"), (0.6, "#8b8078"), (1, "#bcb0a2")])
    for i in range(8):
        a = 2 * np.pi * i / 8
        lit = np.clip(nrm @ np.array([np.cos(a) * 0.86, np.sin(a) * 0.86, 0.5]), 0, 1)
        save(f"rock-{v}-{i}", base * (0.1 + 1.05 * lit[..., None]), np.clip((1 - q) * 60, 0, 1), out, 82)


SUNS = {"amber": ("#fff6dc", "#ffbf5e", "#ff7a2a"), "white": ("#ffffff", "#dfeaff", "#7fa9ff"), "red": ("#ffe9cf", "#ff8a5c", "#d2362a"), "gold": ("#fffbe6", "#ffe08a", "#e8a02c"), "blue": ("#f4fbff", "#a7dcff", "#2f86e0")}


def sun(k):
    """The disc fills the middle quarter of the picture; the rest is its glow."""
    name, (core, mid, far) = list(SUNS.items())[k]
    px, out = 1024, 512
    x, y, _, r = sphere(px)
    d = r * 4  # 1 at the disc's edge
    th = np.arctan2(y, x)
    ring = np.stack([np.cos(th), np.sin(th), 0 * th], -1)
    flare = 1 + 0.5 * fbm(ring * 2.6, 200 + k, 4)
    disc = np.clip((1 - d) * px / 16 + 0.5, 0, 1)
    z = np.sqrt(np.clip(1 - d * d, 0, 1))
    grain = fbm(np.stack([x * 4, y * 4, z], -1) * 3.4, 210 + k, 5)
    face = ramp(0.25 + 0.75 * z + 0.3 * grain, [(0, far), (0.35, mid), (0.85, core), (1, core)])
    out_d = np.maximum(d - 1, 0)
    halo = 0.85 * np.exp(-out_d / (0.16 * flare)) + 0.36 * np.exp(-out_d / 0.75)
    halo *= np.clip((4 - d) / 1.6, 0, 1) ** 1.5
    tint = ramp(np.exp(-out_d * 2.2), [(0, far), (0.5, mid), (1, core)])
    save(f"sun-{name}", face * disc[..., None] + tint * (1 - disc[..., None]), np.maximum(disc, halo * 0.95), out, 88)


# ---- the sky: tiles that meet themselves on every side -------------------------


def soft(px, slope, seed, low=1):
    """Noise filtered in the frequency domain, so it wraps. Mean 0, spread 1."""
    rng = np.random.default_rng(seed)
    f = np.hypot(*np.meshgrid(np.fft.fftfreq(px) * px, np.fft.fftfreq(px) * px))
    f[0, 0] = 1
    spec = np.fft.fft2(rng.normal(size=(px, px))) * np.where(f >= low, f**-slope, 0)
    n = np.fft.ifft2(spec).real
    return (n - n.mean()) / n.std()


def sky():
    px = 1024
    big, wisps = soft(px, 2.0, 11), soft(px, 1.55, 12, 2)
    dust = np.clip(0.36 + 0.27 * big + 0.13 * wisps, 0, 1) ** 1.8
    warm = np.clip(0.18 + 0.3 * soft(px, 2.1, 13), 0, 1)[..., None]
    col = hexc("#05070e") + dust[..., None] * (hexc("#1d3a4e") * (1 - warm) + hexc("#5a2c22") * warm) * 0.8
    lane = np.clip(0.9 * soft(px, 1.8, 14, 2) - 0.7, 0, 1)[..., None] * 0.55
    col = col * (1 - lane) + hexc("#04050a") * lane
    col += np.random.default_rng(3).normal(size=(px, px, 1)) * 0.004  # no banding
    Image.fromarray((np.clip(col, 0, 1) * 255 + 0.5).astype("uint8")).save(HERE / "sky.webp", quality=88, method=6)


def stars(name, count, seed, size, glow):
    px = 1024
    rng = np.random.default_rng(seed)
    a, rgb = np.zeros((px, px)), np.ones((px, px, 3))
    tones = [hexc(c) for c in ("#ffffff", "#dbe8ff", "#fff0d6", "#ffd9b8", "#c4dcff")]
    for _ in range(count):
        cx, cy = rng.uniform(0, px, 2)
        mag = rng.pareto(2.6) + 0.35
        s = size * min(1.9, 0.7 + 0.35 * mag)
        reach = int(6 * s * (2.4 if mag > 2.2 and glow else 1)) + 2
        ix, iy = np.meshgrid(np.arange(int(cx) - reach, int(cx) + reach + 1), np.arange(int(cy) - reach, int(cy) + reach + 1))
        d = np.hypot(ix + 0.5 - cx, iy + 0.5 - cy)
        v = min(1, 0.32 * mag + 0.12) * np.exp(-((d / s) ** 2))
        if mag > 2.2 and glow:
            v = np.maximum(v, 0.22 * np.exp(-d / (3.2 * s)))
        jx, jy = ix % px, iy % px
        rgb[jy, jx] = np.where((v > a[jy, jx])[..., None], tones[rng.integers(len(tones))], rgb[jy, jx])
        a[jy, jx] = np.maximum(a[jy, jx], v)
    Image.fromarray((np.dstack([rgb, np.clip(a, 0, 1)]) * 255 + 0.5).astype("uint8"), "RGBA").save(HERE / f"{name}.webp", quality=90, alpha_quality=95, method=6)


if __name__ == "__main__":
    jobs = [(planet, k, v) for k in range(len(KINDS)) for v in range(2)] + [(rock, v) for v in range(3)] + [(sun, k) for k in range(len(SUNS))]
    jobs += [(shades,), (sky,), (stars, "stars-far", 620, 21, 0.75, False), (stars, "stars-near", 110, 22, 1.15, True)]
    with ProcessPoolExecutor(6) as pool:
        for done in [pool.submit(*job) for job in jobs]:
            done.result()
