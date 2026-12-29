"""Models the jellyfish you fly in Orbit and renders its bell with Cycles.

    blender -b --factory-startup -P jelly.py -- OUT            # every frame, into OUT
    blender -b --factory-startup -P jelly.py -- OUT --test     # a few to look at
    uv run sheets.py OUT                                       # packs them into jelly.webp and moods.webp

x is forward, y is to port, z is up. The camera hangs south of it and looks down at TILT from
straight above, as jelly.js supposes. Only the bell is painted here: the tentacles are alive,
and cosmos.js draws them. Frames: swim-<heading>-<squeeze>.png, and <mood>-<squeeze>.png for
the bell at rest, pointing up the screen, in the colour of what it has met.
"""
import math
import random
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Vector

TILT, PITCH, SPAN, PX = math.radians(43), 0.35, 3.7, 176  # view angle, how far it noses up, units across a frame, its px
HEADINGS, SQUEEZES = 64, 6
# the skin at its edge and its middle, the inner bell at its edge and middle, the heart
MOODS = {
    "swim": ("#f06bff", "#4a2be0", "#7de8ff", "#c04dff", "#ffd27a"),
    "blocked": ("#ff8a3d", "#a3260f", "#ffd9a0", "#ff5a36", "#fff0b0"),
    "done": ("#6dffa8", "#0d7a5a", "#d6ffe0", "#2fd08a", "#f6ffb8"),
    "working": ("#5cb8ff", "#1c3fd0", "#c4f2ff", "#3f86ff", "#e6fbff"),
}

args = sys.argv[sys.argv.index("--") + 1 :]
OUT, TEST = Path(args[0]).resolve(), "--test" in args
OUT.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def rgb(h):
    c = [int(h[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1]


def glow(colour, strength):
    m = bpy.data.materials.new("glow")
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    n.clear()
    em, out = n.new("ShaderNodeEmission"), n.new("ShaderNodeOutputMaterial")
    em.inputs[0].default_value, em.inputs[1].default_value = rgb(colour), strength
    l.new(em.outputs[0], out.inputs[0])
    return m


def skin(edge, middle, floor, strength, power, gloss):
    """A thin lit film: bright and solid where you look along it, clear where you look through it."""
    m = bpy.data.materials.new("skin")
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    n.clear()
    facing = n.new("ShaderNodeLayerWeight")
    facing.inputs[0].default_value = 0.5
    curve = n.new("ShaderNodeMath")
    curve.operation = "POWER"
    curve.inputs[1].default_value = power
    l.new(facing.outputs["Facing"], curve.inputs[0])
    cover = n.new("ShaderNodeMapRange")
    cover.inputs[3].default_value, cover.inputs[4].default_value = floor, 1
    l.new(curve.outputs[0], cover.inputs[0])
    ramp = n.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color, ramp.color_ramp.elements[1].color = rgb(middle), rgb(edge)
    l.new(curve.outputs[0], ramp.inputs[0])
    em, clear, mix = n.new("ShaderNodeEmission"), n.new("ShaderNodeBsdfTransparent"), n.new("ShaderNodeMixShader")
    em.inputs[1].default_value = strength
    l.new(ramp.outputs[0], em.inputs[0])
    l.new(cover.outputs[0], mix.inputs[0])
    l.new(clear.outputs[0], mix.inputs[1])
    l.new(em.outputs[0], mix.inputs[2])
    shine, both, out = n.new("ShaderNodeBsdfGlossy"), n.new("ShaderNodeAddShader"), n.new("ShaderNodeOutputMaterial")
    shine.inputs["Roughness"].default_value = 0.1
    side, wet = n.new("ShaderNodeNewGeometry"), n.new("ShaderNodeMapRange")  # wet on the outside only
    wet.inputs[3].default_value, wet.inputs[4].default_value = gloss, 0
    l.new(side.outputs["Backfacing"], wet.inputs[0])
    l.new(wet.outputs[0], shine.inputs["Color"])
    l.new(mix.outputs[0], both.inputs[0])
    l.new(shine.outputs[0], both.inputs[1])
    l.new(both.outputs[0], out.inputs[0])
    return m


def empty(name, parent=None, at=(0, 0, 0)):
    o = bpy.data.objects.new(name, None)
    scene.collection.objects.link(o)
    o.parent, o.location = parent, at
    return o


def add(parent, mat, data):
    o = bpy.data.objects.new("part", data)
    o.data.materials.append(mat)
    o.parent = parent
    scene.collection.objects.link(o)
    return o


def ball(parent, mat, r, at):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=r)
    o = bpy.context.object
    o.data.materials.append(mat)
    for p in o.data.polygons:
        p.use_smooth = True
    o.parent, o.location = parent, at
    return o


def line(parent, mat, points, thick, closed=False):
    cu = bpy.data.curves.new("line", "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution = "3D", thick, 4
    s = cu.splines.new("POLY")
    s.points.add(len(points) - 1)
    s.use_cyclic_u = closed
    for p, c in zip(s.points, points):
        p.co = (*c, 1)
    return add(parent, mat, cu)


# ---- the bell ----------------------------------------------------------------


def on_bell(p, a, c, grow=1.0):
    """A point of the bell: p from its crown (0) to its rim (1), a round it, c how hard it squeezes."""
    t = p * math.pi * 0.6
    wide = 1.16 * grow * (1 - 0.3 * c * p**1.6) * math.sin(t) ** 0.92
    hem = p**7 * math.cos(16 * a)
    wide *= 1 + 0.03 * hem
    return ((1.02 + 0.24 * c) * grow * math.cos(t) - 0.045 * hem, wide * math.cos(a), wide * math.sin(a))


def bell(parent, mat, c, grow=1.0, to=1.0, shift=0.0):
    A, B = 192, 40
    verts = [on_bell(max(0.004, to * j / B), 2 * math.pi * i / A, c, grow) for j in range(B + 1) for i in range(A)]
    verts = [(x + shift, y, z) for x, y, z in verts]
    faces = [(j * A + i, (j + 1) * A + i, (j + 1) * A + (i + 1) % A, j * A + (i + 1) % A) for j in range(B) for i in range(A)]
    me = bpy.data.meshes.new("bell")
    me.from_pydata(verts, [], faces)
    for p in me.polygons:
        p.use_smooth = True
    return add(parent, mat, me)


def jelly(mood, c):
    edge, middle, inner_edge, inner_middle, heart = MOODS[mood]
    root = empty(f"{mood}-{c}")
    body = empty("body", root)
    body.rotation_euler = (0, -PITCH, 0)
    petal = skin(heart, edge, 0.55, 1.25, 0.8, 0)
    lit, vein, warm = glow(inner_edge, 1.5), skin(edge, edge, 0.12, 0.8, 1.4, 0), glow(heart, 1.35)
    bell(body, skin(edge, middle, 0.16, 1.05, 1.7, 0.3), c)
    bell(body, skin(inner_edge, inner_middle, 0.1, 0.95, 1.9, 0.0), c, 0.66, 0.92, 0.06)
    turn = 2 * math.pi
    for i in range(16):
        a = turn * (i + 0.5) / 16
        line(body, vein, [on_bell(0.2 + 0.78 * k / 14, a, c, 0.995) for k in range(15)], 0.011)
        ball(body, warm if i % 2 else lit, 0.034, on_bell(1, turn * i / 16, c, 1.01))
    line(body, skin(edge, edge, 0.3, 1.0, 1, 0), [on_bell(1, turn * k / 192, c) for k in range(192)], 0.016, True)
    dice = random.Random(7)
    for _ in range(26):  # freckles of light on the crown
        ball(body, lit, dice.uniform(0.008, 0.021), on_bell(dice.uniform(0.12, 0.72), dice.uniform(0, turn), c, 1.005))
    for i in range(4):  # the clover a moon jelly carries
        a = turn * (i + 0.5) / 4
        ring = [(0.42 + 0.06 * c, 0.25 * math.cos(a) + 0.17 * math.cos(k * turn / 32), 0.25 * math.sin(a) + 0.17 * math.sin(k * turn / 32)) for k in range(32)]
        line(body, petal, ring, 0.05, True)
    ball(body, warm, 0.1, (0.46 + 0.06 * c, 0, 0))
    return root


# ---- light and camera --------------------------------------------------------


def area(at, size, power, colour):
    li = bpy.data.lights.new("area", "AREA")
    li.size, li.energy, li.color = size, power, rgb(colour)[:3]
    o = bpy.data.objects.new("area", li)
    o.location = at
    o.rotation_euler = (-Vector(at)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(o)


area((-4, 1.5, 6), 1.5, 300, "#ffffff")
area((5, 3, 4), 1.2, 90, "#a9c8ff")

cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
cam.data.type, cam.data.ortho_scale = "ORTHO", SPAN
cam.location, cam.rotation_euler = (0, -20 * math.sin(TILT), 20 * math.cos(TILT)), (TILT, 0, 0)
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
scene.cycles.samples, scene.cycles.use_denoising = 40, True
scene.cycles.max_bounces, scene.cycles.transparent_max_bounces = 3, 24
scene.render.use_persistent_data = True
scene.render.film_transparent = True
scene.render.resolution_x = scene.render.resolution_y = PX * (2 if TEST else 1)
scene.view_settings.view_transform = "Standard"
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"

# ---- the frames --------------------------------------------------------------


def shoot(root, turn, name):
    """turn: clockwise from pointing right, as on a screen. A frame already there is kept."""
    if not TEST and (OUT / f"{name}.png").exists():
        return
    for o in scene.objects:
        if o.type in ("MESH", "CURVE"):
            o.hide_render = root not in (o.parent, o.parent and o.parent.parent)
    root.rotation_euler = Euler((0, 0, -turn), "XYZ")
    scene.render.filepath = str(OUT / f"{name}.png")
    bpy.ops.render.render(write_still=True)


def drop(root):
    """Out of the scene again, or every bell slows the next."""
    bpy.data.batch_remove([*root.children_recursive, root])
    bpy.data.orphans_purge(do_recursive=True)


UP = 1.5 * math.pi
if TEST:
    a, b = jelly("swim", 0), jelly("swim", 1)
    for i, (r, turn) in enumerate([(a, -0.4), (b, -0.4), (a, 2.4), (a, UP)]):
        shoot(r, turn, f"test{i}")
    for i, mood in enumerate(["blocked", "done", "working"]):
        shoot(jelly(mood, 0.0), UP, f"test{i + 4}")
    shoot(b, UP, "test7")
else:
    for k in range(SQUEEZES):
        for mood in MOODS:
            r = jelly(mood, k / (SQUEEZES - 1))
            if mood == "swim":
                for h in range(HEADINGS):
                    shoot(r, 2 * math.pi * h / HEADINGS, f"swim-{h:02}-{k}")
            else:
                shoot(r, UP, f"{mood}-{k}")
            drop(r)
