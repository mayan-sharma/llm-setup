"""Models Shepherd's animals and props and renders every pose with Cycles.

    blender -b --factory-startup -P flock.py -- OUT            # every frame, into OUT
    blender -b --factory-startup -P flock.py -- OUT --test     # a few to look at (--only sheep, --only rest: a part)
    uv run sheets.py OUT                                       # packs them into .webp

x is forward, y is to port, z is up; the ground is z = 0. The camera hangs to the south and
looks down TILT from straight above. The light comes from the upper left, and each frame
carries its own shadow on the grass.
"""
import math
import random
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Vector

TILT = math.radians(43)
args = sys.argv[sys.argv.index("--") + 1 :]
OUT, TEST = Path(args[0]).resolve(), "--test" in args
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def rgb(h):
    c = [int(h[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1]


def material(name, colour, rough=0.6, coat=0.0, soft=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = rgb(colour)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Sheen Weight"].default_value = soft
    return m


def empty(name, parent=None, at=(0, 0, 0)):
    o = bpy.data.objects.new(name, None)
    scene.collection.objects.link(o)
    o.parent, o.location = parent, at
    return o


BALL = {}


def pebble(parent, mat, size, at=(0, 0, 0), turn=(0, 0, 0), square=2.0, segs=40):
    """A superellipsoid: square 2 is a ball, more is a box with ever tighter corners."""
    key = (square, segs)
    if key not in BALL:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=segs // 2)
        o = bpy.context.object
        for v in o.data.vertices:
            v.co /= (sum(abs(c) ** square for c in v.co)) ** (1 / square)
        for p in o.data.polygons:
            p.use_smooth = True
        BALL[key] = o.data
        bpy.data.objects.remove(o)
    me = BALL[key].copy()
    me.materials.clear()
    me.materials.append(mat)
    o = bpy.data.objects.new("pebble", me)
    scene.collection.objects.link(o)
    o.parent, o.location, o.rotation_euler, o.scale = parent, at, turn, size
    return o


def tube(parent, mat, points, thick, tip=None):
    cu = bpy.data.curves.new("tube", "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution, cu.use_fill_caps = "3D", thick, 6, True
    s = cu.splines.new("NURBS")
    s.points.add(len(points) - 1)
    for i, (p, c) in enumerate(zip(s.points, points)):
        p.co = (*c, 1)
        p.radius = 1 if tip is None else 1 + (tip / thick - 1) * i / (len(points) - 1)
    s.use_endpoint_u, s.order_u, s.resolution_u = True, min(4, len(points)), 8
    cu.materials.append(mat)
    o = bpy.data.objects.new("tube", cu)
    scene.collection.objects.link(o)
    o.parent = parent
    pebble(parent, mat, (thick,) * 3, points[0], segs=20)
    pebble(parent, mat, (tip or thick,) * 3, points[-1], segs=20)
    return o


def ring(parent, mat, radius, thick, at, turn=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=radius, minor_radius=thick, major_segments=40, minor_segments=14)
    o = bpy.context.object
    o.data.materials.append(mat)
    for p in o.data.polygons:
        p.use_smooth = True
    o.parent, o.location, o.rotation_euler = parent, at, turn
    return o


def show(root, on):
    for o in [root, *root.children_recursive]:
        o.hide_render = not on


INK = material("ink", "#17191f", 0.25, 0.6)
WHITE = material("white", "#ffffff", 0.3, 0.4)
GOLD = material("gold", "#f2b430", 0.25, 0.8)
PINK = material("pink", "#e88f8a", 0.5)
WOOD = material("wood", "#b07a48", 0.7)
PALE = material("pale", "#d9a86c", 0.7)

# ---- a sheep -----------------------------------------------------------------

# wool, face, collar
FLOCK = {
    "cream": ("#f6ecd8", "#4a3d3c", "#e8642c"),
    "mist": ("#cfdbe4", "#34414f", "#1fa7a0"),
    "coal": ("#4b4a55", "#23222a", "#f2d24a"),
    "rose": ("#f0cfc8", "#6d4550", "#8a5bd0"),
    "moss": ("#dfe0b4", "#4d4a30", "#3f8f4f"),
}
wool, face, band = (material(n, "#ffffff", r, 0, s) for n, r, s in (("wool", 0.95, 0.5), ("face", 0.55, 0.2), ("band", 0.5, 0)))


def dye(kind):
    for m, c in zip((wool, face, band), FLOCK[kind]):
        next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = rgb(c)


def fleece(parent, size, at, n, puff, seed):
    random.seed(seed)
    pebble(parent, wool, size, at)
    for i in range(n):
        z = 1 - 2 * (i + 0.5) / n
        a, r = i * 2.399963, math.sqrt(1 - z * z)
        k = puff * random.uniform(0.82, 1.2)
        pebble(parent, wool, (k, k, k), (at[0] + size[0] * r * math.cos(a), at[1] + size[1] * r * math.sin(a), at[2] + size[2] * z), segs=20)


sheep = empty("sheep")
trunk = empty("trunk", sheep)
fleece(trunk, (0.6, 0.43, 0.4), (0, 0, 0.72), 64, 0.155, 3)
pebble(trunk, wool, (0.15, 0.13, 0.15), (-0.74, 0, 0.8), segs=20)
neck = empty("neck", trunk, (0.5, 0, 0.86))
ring(neck, band, 0.2, 0.055, (0.1, 0, 0.02), (0, 1.0, 0))
pebble(neck, GOLD, (0.075, 0.075, 0.085), (0.24, 0, -0.17))
pebble(neck, face, (0.27, 0.185, 0.2), (0.33, 0, 0.1), (0, 0.45, 0), 2.3)
pebble(neck, face, (0.13, 0.14, 0.11), (0.52, 0, -0.03), (0, 0.45, 0), 2.3)
for i in range(9):
    a = i * 2.4
    pebble(neck, wool, (0.115,) * 3, (0.2 + 0.1 * math.cos(a) * (i / 9) ** 0.5, 0.13 * math.sin(a) * (i / 9) ** 0.5, 0.29), segs=20)
awake, asleep, mouth = empty("awake", neck), empty("asleep", neck), empty("mouth", neck)
for s in (1, -1):
    pebble(neck, face, (0.07, 0.19, 0.05), (0.2, s * 0.3, 0.13), (s * -0.35, 0.3, 0), 2.2)
    pebble(neck, PINK, (0.045, 0.13, 0.03), (0.225, s * 0.31, 0.145), (s * -0.35, 0.3, 0), 2.2)
    pebble(awake, WHITE, (0.055, 0.05, 0.07), (0.5, s * 0.125, 0.15))
    pebble(awake, INK, (0.035, 0.032, 0.045), (0.54, s * 0.13, 0.15))
    pebble(asleep, WHITE, (0.03, 0.06, 0.014), (0.525, s * 0.125, 0.12), (0, 0, s * 0.3))
    pebble(neck, INK, (0.015, 0.018, 0.012), (0.64, s * 0.045, 0.0))
pebble(mouth, INK, (0.05, 0.075, 0.06), (0.61, 0, -0.1))
pebble(mouth, PINK, (0.03, 0.045, 0.025), (0.645, 0, -0.125))
hips = {}
for x in (0.32, -0.34):
    for s in (1, -1):
        h = hips[(x, s)] = empty("hip", sheep, (x, s * 0.22, 0.5))
        tube(h, face, [(0, 0, 0), (0, 0, -0.42)], 0.075)
        pebble(h, INK, (0.095, 0.085, 0.06), (0.02, 0, -0.44))
SHEEP = ["stand", "graze1", "graze2", "walk1", "walk2", "walk3", "walk4", "sleep", "bleat", "happy"]


def pose_sheep(pose, turn):
    sheep.rotation_euler = (0, 0, -turn)
    walk = pose.startswith("walk")
    t = (int(pose[-1]) - 1) / 4 * 2 * math.pi if walk else 0
    lying = pose == "sleep"
    trunk.location = (0, 0, -0.32 if lying else 0.045 * abs(math.sin(t)) if walk else 0)
    trunk.rotation_euler = (0, 0.05 * math.cos(t) if walk else 0.07 if "graze" in pose else 0, 0)
    neck.rotation_euler = {"graze1": (0, 1.05, 0.12), "graze2": (0, 0.92, -0.12), "sleep": (0.1, 0.5, 0.5), "bleat": (0, -0.5, 0), "happy": (0.22, -0.25, 0)}.get(pose, (0, 0.08 * math.sin(t), 0))
    neck.location = (0.56, 0, 0.7) if "graze" in pose else (0.5, 0, 0.86)
    show(sheep, True)
    show(asleep, pose in ("sleep", "happy")), show(awake, pose not in ("sleep", "happy")), show(mouth, pose == "bleat")
    for (x, s), h in hips.items():
        show(h, not lying)
        h.rotation_euler = (0, 0.55 * math.sin(t + (0 if (x > 0) == (s > 0) else math.pi)) if walk else 0, 0)


# ---- the dog -----------------------------------------------------------------

BLACK = material("black", "#2b2d38", 0.6, 0, 0.6)
FUR = material("fur", "#fbf7ee", 0.7, 0, 0.5)
TAN = material("tan", "#c9783a", 0.6, 0, 0.4)
SCARF = material("scarf", "#e23f33", 0.7)

dog = empty("dog")
body = empty("body", dog, (-0.42, 0, 0.62))  # turns about the hips
pebble(body, BLACK, (0.66, 0.27, 0.27), (0.44, 0, 0.03), (0, 0.04, 0), 2.3)
pebble(body, BLACK, (0.3, 0.29, 0.3), (0.05, 0, 0.02))
pebble(body, FUR, (0.3, 0.285, 0.31), (0.82, 0, -0.01))
pebble(body, FUR, (0.4, 0.19, 0.13), (0.45, 0, -0.17))
skull = empty("skull", body, (1.02, 0, 0.3))
ring(skull, SCARF, 0.2, 0.06, (-0.08, 0, -0.08), (0, 0.9, 0))
pebble(skull, SCARF, (0.05, 0.16, 0.17), (0.1, 0, -0.26), (0, 0.5, 0), 2.4)
pebble(skull, BLACK, (0.27, 0.235, 0.225), (0.14, 0, 0.13), (0, 0, 0), 2.3)
pebble(skull, FUR, (0.27, 0.07, 0.215), (0.165, 0, 0.145), (0, 0, 0), 2.3)
pebble(skull, FUR, (0.2, 0.125, 0.11), (0.38, 0, 0.05), (0, 0.12, 0), 2.4)
pebble(skull, INK, (0.05, 0.06, 0.045), (0.575, 0, 0.085))
jaw, tongue = empty("jaw", skull), empty("tongue", skull)
pebble(jaw, INK, (0.1, 0.075, 0.07), (0.43, 0, -0.055))
pebble(tongue, PINK, (0.1, 0.05, 0.02), (0.5, 0, -0.07), (0, 0.6, 0))
ears = []
for s in (1, -1):
    pebble(skull, TAN, (0.05, 0.045, 0.03), (0.34, s * 0.105, 0.25))
    pebble(skull, WHITE, (0.045, 0.05, 0.055), (0.36, s * 0.115, 0.165))
    pebble(skull, INK, (0.032, 0.036, 0.042), (0.392, s * 0.122, 0.165))
    e = empty("ear", skull, (0.03, s * 0.17, 0.27))
    pebble(e, BLACK, (0.06, 0.085, 0.16), (0, s * 0.02, 0.09), (s * -0.35, 0, 0), 2.2)
    pebble(e, BLACK, (0.1, 0.075, 0.05), (0.07, s * 0.05, 0.2), (0, 0.5, 0), 2.2)
    ears.append(e)
tail = empty("tail", body, (-0.2, 0, 0.1))
tube(tail, BLACK, [(0, 0, 0), (-0.22, 0, 0.02), (-0.42, 0, 0.12)], 0.08, 0.13)
tube(tail, FUR, [(-0.44, 0, 0.13), (-0.54, 0, 0.2), (-0.62, 0, 0.29)], 0.12, 0.05)
legs = {}
for x, colour in ((0.42, FUR), (-0.42, BLACK)):
    for s in (1, -1):
        h = legs[(x, s)] = empty("leg", dog, (x, s * 0.17, 0.55))
        pebble(h, colour, (0.12, 0.09, 0.17), (0, 0, -0.03))
        k = empty("knee", h, (0, 0, -0.2))
        tube(h, colour, [(0, 0, 0), (0, 0, -0.2)], 0.075)
        tube(k, FUR, [(0, 0, 0), (0, 0, -0.24)], 0.06)
        pebble(k, FUR, (0.095, 0.075, 0.055), (0.035, 0, -0.28))
        legs[(x, s)] = (h, k)
DOG = [f"run{i}" for i in range(6)] + ["stand", "sit1", "sit2", "bark"]


def pose_dog(pose, turn):
    dog.rotation_euler = (0, 0, -turn)
    show(dog, True)
    show(jaw, pose == "bark" or pose.startswith("run")), show(tongue, pose.startswith("run") or pose.startswith("sit"))
    body.rotation_euler, body.location = (0, 0, 0), (-0.42, 0, 0.62)
    skull.rotation_euler, tail.rotation_euler = (0, 0, 0), (0, 0, 0)
    for e in ears:
        e.rotation_euler = (0, 0, 0)
    for (x, s), (h, k) in legs.items():
        h.location, h.rotation_euler, k.rotation_euler = (x, s * 0.17, 0.55), (0, 0, 0), (0, 0, 0)
    if pose.startswith("run"):
        t = int(pose[3:]) / 6 * 2 * math.pi
        lift = 0.1 * max(0, math.sin(t + 0.5))
        body.location = (-0.42, 0, 0.6 + lift)
        body.rotation_euler = (0, 0.13 * math.sin(t), 0)
        skull.rotation_euler, tail.rotation_euler = (0, 0.1 - 0.1 * math.sin(t), 0), (0, -0.25 + 0.2 * math.cos(t), 0)
        for e in ears:
            e.rotation_euler = (0, -0.7, 0)
        for (x, s), (h, k) in legs.items():
            # a gallop: the fore legs reach as the hind legs push, each pair a little apart
            ph = t + (0 if x > 0 else math.pi) + 0.35 * s
            h.location = (x, s * 0.17, 0.53 + lift)
            h.rotation_euler = (0, -0.95 * math.sin(ph), 0)
            k.rotation_euler = (0, 0.75 * max(0, math.cos(ph)) * (1 if x < 0 else 1.1), 0)
    elif pose.startswith("sit"):
        body.location, body.rotation_euler = (-0.36, 0, 0.3), (0, -0.72, 0)
        skull.rotation_euler = (0.12 if pose == "sit2" else -0.02, 0.72, 0)
        tail.rotation_euler = (0, 0.75, 0.55 if pose == "sit2" else -0.55)
        for (x, s), (h, k) in legs.items():
            if x > 0:
                h.location = (0.2, s * 0.15, 0.55)
            else:
                h.location, h.rotation_euler, k.rotation_euler = (-0.3, s * 0.24, 0.24), (0, -1.25, s * 0.25), (0, -0.25, 0)
    elif pose == "bark":
        skull.rotation_euler, tail.rotation_euler = (0, -0.42, 0), (0, 0.4, 0)
        body.rotation_euler = (0, -0.06, 0)


# ---- props -------------------------------------------------------------------

LEAF = [material(f"leaf{i}", c, 0.8, 0, 0.3) for i, c in enumerate(("#6fae4a", "#558f3d", "#8cc057"))]
PINE = material("pine", "#3d7a4d", 0.8, 0, 0.3)
BARK = material("bark", "#7a5238", 0.8)
STONE = material("stone", "#a9aaa6", 0.85)
HAY = material("hay", "#e9bf55", 0.9)
props = {}


def prop(name):
    props[name] = empty(name)
    return props[name]


for n, (seed, wide) in enumerate(((5, 0.62), (11, 0.72))):
    p = prop(f"tree{n}")
    random.seed(seed)
    tube(p, BARK, [(0, 0, 0), (0.03, 0, 0.45), (0, 0, 0.9)], 0.13, 0.1)
    for i in range(16):
        z = 1 - 1.75 * (i + 0.5) / 16
        a, r = i * 2.4, math.sqrt(max(0, 1 - z * z))
        k = random.uniform(0.3, 0.42)
        pebble(p, LEAF[i % 3 if n else i % 2], (k, k, k), (wide * r * math.cos(a), wide * r * math.sin(a), 1.35 + 0.55 * z))
    pebble(p, LEAF[1], (0.6, 0.6, 0.5), (0, 0, 1.3))
p = prop("pine")
tube(p, BARK, [(0, 0, 0), (0, 0, 0.5)], 0.1)
for i in range(4):
    bpy.ops.mesh.primitive_cone_add(vertices=48, radius1=0.68 - 0.14 * i, radius2=0.06, depth=0.72)
    o = bpy.context.object
    b = o.modifiers.new("round", "BEVEL")
    b.width, b.segments = 0.09, 4
    o.data.materials.append(PINE)
    for f in o.data.polygons:
        f.use_smooth = True
    o.parent, o.location = p, (0, 0, 0.68 + 0.4 * i)
for n, spots in enumerate((((0, 0, 0.5), (0.42, -0.2, 0.28)), ((0, 0, 0.34), (-0.34, -0.1, 0.24), (0.2, -0.26, 0.17)))):
    p = prop(f"stone{n}")
    for i, (x, y, k) in enumerate(spots):
        pebble(p, STONE, (k, k * 0.8, k * 0.66), (x, y, k * 0.35), (0.15 * i, 0.2, i), 2.8)
p = prop("bush")
random.seed(2)
for i in range(11):
    a, r = i * 2.4, 0.42 * math.sqrt(i / 11)
    k = random.uniform(0.2, 0.29)
    pebble(p, LEAF[i % 2], (k, k, k), (r * math.cos(a), r * math.sin(a), 0.2 + 0.2 * (1 - r / 0.42)))
    if i % 2:
        pebble(p, (PINK, WHITE)[i % 4 == 1], (0.055,) * 3, (r * 1.2 * math.cos(a), r * 1.2 * math.sin(a) - 0.1, 0.45 + 0.15 * (1 - r / 0.42)), segs=16)
p = prop("hay")
bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=0.46, depth=0.8)
o = bpy.context.object
b = o.modifiers.new("round", "BEVEL")
b.width, b.segments = 0.08, 5
o.data.materials.append(HAY)
for f in o.data.polygons:
    f.use_smooth = True
o.parent, o.location, o.rotation_euler = p, (0, 0, 0.46), (math.pi / 2, 0, 0.5)
for y in (-0.2, 0.2):
    ring(p, WOOD, 0.465, 0.02, (-y * math.sin(0.5), y * math.cos(0.5), 0.46), (math.pi / 2, 0, 0.5))
for r in (0.12, 0.23, 0.34):
    ring(p, PALE, r, 0.013, (0.4 * math.sin(0.5), -0.4 * math.cos(0.5), 0.46), (math.pi / 2, 0, 0.5))
p = prop("sign")
tube(p, WOOD, [(-0.62, 0, 0), (-0.62, 0, 0.86)], 0.06)
tube(p, WOOD, [(0.62, 0, 0), (0.62, 0, 0.86)], 0.06)
pebble(p, PALE, (1.0, 0.06, 0.27), (0, -0.04, 0.72), (-0.35, 0, 0), 9)

# a round fence, its gate to the south; the far and the near half apart, so sheep stand between
FENCES = {"s": 230, "m": 320, "l": 430}  # radius in map px; 74 px is one unit
UNIT = 74
for name, r in FENCES.items():
    R, back, front = r / UNIT, prop(f"fence-{name}-back"), prop(f"fence-{name}-front")
    n = round(2 * math.pi * R / 1.25 / 2) * 2
    gap = 1.05 / R  # half the gate, as an angle
    posts = [-math.pi / 2 + gap + (2 * math.pi - 2 * gap) * i / n for i in range(n + 1)]
    for i, a in enumerate(posts):
        half = back if math.sin(a) >= 0 else front
        x, y = R * math.cos(a), R * math.sin(a)
        end = i in (0, n)
        tube(half, WOOD, [(x, y, 0), (x, y, 0.95 if end else 0.68)], 0.095 if end else 0.07)
        if end:
            pebble(half, GOLD, (0.12,) * 3, (x, y, 1.05))
        if i < n:
            b, mid = posts[i + 1], (a + posts[i + 1]) / 2
            half = back if math.sin(mid) >= 0 else front
            for z in (0.27, 0.52):
                tube(half, PALE, [(R * math.cos(t), R * math.sin(t), z + 0.02 * math.sin(i * 2 + z * 9)) for t in (a, mid, b)], 0.045)

# ---- light and camera --------------------------------------------------------

bpy.ops.mesh.primitive_plane_add(size=60)
ground = bpy.context.object
ground.is_shadow_catcher = True
sun = bpy.data.lights.new("sun", "SUN")
sun.energy, sun.angle, sun.color = 2.9, 0.3, rgb("#fff0d6")[:3]
o = bpy.data.objects.new("sun", sun)
o.rotation_euler = Vector((0.3, -0.12, -1)).to_track_quat("-Z", "Y").to_euler()
scene.collection.objects.link(o)
world = scene.world = bpy.data.worlds.new("world")
world.use_nodes = True
bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
bg.inputs[0].default_value, bg.inputs[1].default_value = rgb("#d6e4f2"), 0.8
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
cam.data.type = "ORTHO"
scene.collection.objects.link(cam)
scene.camera = cam
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
for kind in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
    try:
        prefs.compute_device_type = kind
        prefs.get_devices()
        if any(d.type == kind for d in prefs.devices):
            for d in prefs.devices:
                d.use = d.type == kind
            scene.cycles.device = "GPU"
            break
    except TypeError:
        continue
scene.cycles.samples, scene.cycles.use_denoising, scene.cycles.max_bounces = 40, True, 4
scene.render.use_persistent_data = True
scene.render.film_transparent = True
scene.view_settings.view_transform = "Standard"
scene.render.image_settings.file_format, scene.render.image_settings.color_mode = "PNG", "RGBA"


def frame(span, w, h, up):
    """span: units across; up: how far over the ground, in units, the middle of the picture looks."""
    cam.data.ortho_scale = span if w >= h else span * h / w
    cam.location = (0, -40 * math.sin(TILT), up + 40 * math.cos(TILT))
    cam.rotation_euler = (TILT, 0, 0)
    scene.render.resolution_x, scene.render.resolution_y = w, h


def shoot(name):
    scene.render.filepath = str(OUT / f"{name}.png")
    bpy.ops.render.render(write_still=True)


def only(root):
    for r in (sheep, dog, *props.values()):
        show(r, r is root)


full, k = 2 * math.pi, 2 if TEST else 1
PART = args[args.index("--only") + 1] if "--only" in args else ""  # sheep, or rest: two runs at once
only(sheep)
frame(2.4, 200 * k, 200 * k, 0.5)
if TEST:
    for i, (kind, p, a) in enumerate((("cream", "stand", 0.6), ("mist", "graze1", 0.2), ("coal", "walk2", 2.6), ("rose", "sleep", 1.2), ("cream", "bleat", 1.6), ("moss", "happy", 1.57))):
        dye(kind), pose_sheep(p, a), shoot(f"t{i}")
else:
    for kind in FLOCK if PART != "rest" else ():
        dye(kind)
        for h in range(16):
            for p in SHEEP:
                pose_sheep(p, full * h / 16), shoot(f"sheep-{kind}-{h:02}-{p}")
if PART == "sheep":
    sys.exit()
only(dog)
frame(2.9, 232 * k, 232 * k, 0.5)
if TEST:
    for i, (p, a) in enumerate((("run0", 0), ("run2", 0.7), ("run4", 3.5), ("sit1", 1.4), ("stand", 0.4), ("bark", 2.4))):
        pose_dog(p, a), shoot(f"t{i + 6}")
else:
    for h in range(32):
        for p in DOG:
            pose_dog(p, full * h / 32), shoot(f"dog-{h:02}-{p}")
for name, p in props.items():
    only(p)
    if name.startswith("fence"):
        r = FENCES[name[6]] / UNIT
        px = round((2 * r + 1.6) * UNIT * 1.3)
        frame(2 * r + 1.6, px, round(px * 0.8), 0.3)
    elif name == "sign":
        frame(2.6, 288, 192, 0.45)
    else:
        frame(3.2, 256, 256, 0.75)
    shoot(name)
