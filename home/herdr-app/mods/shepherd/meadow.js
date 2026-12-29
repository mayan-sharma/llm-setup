// The meadow you run over. Everything on it comes from Herdr's live data (herd.js); this draws
// it, takes the keys and the pointer, and runs the clock while something moves. At rest it only
// draws on a slow beat, when a sheep takes a bite.

import { div, image, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, exec, focused, nextCommand, run, setAgentOrder, setShared, shared, window as win } from "herdr";
import { ART, C, MONO, UI, WORD, ago, chip, docked, dot, icon, launch, own, text, tone, zoom } from "./kit.js";
import { DOG, DRAWN, FLAT, SHEEP, STRAY, UNIT, about, amble, bounds, build, cell, count, hash, median, news, nextSheep, stroll, urgency } from "./herd.js";
import { SPRINT, ZOOM, heel, newDog, setCourse, speed, step } from "./run.js";
import { lines, read } from "./source.js";

const DIRS = { w: "up", up: "up", s: "down", down: "down", a: "left", left: "left", d: "right", right: "right" };
const REACH = 172; // how near a sheep you are with it
const FAR = 0.42; // zoomed out past this, each pasture tells of its sheep in one list
const BEAT = 600; // ms between two bites
const LISTEN = 2500; // how often the sheep you are with is read again, ms
const UP = Math.sin((43 * Math.PI) / 180) * UNIT; // px up the screen for one unit of height
const TILE = 1024;

const alpha = (colour, a) => colour + Math.max(0, Math.min(255, Math.round(a * 255))).toString(16).padStart(2, "0");
const load = (key, other) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? other;
  } catch {
    return other;
  }
};
const shape = (points, colour) => globalThis.window.paint_path(PathBuilder.fill().add_polygon(points, true).build(), colour).absolute().left(0).top(0).size_full();
const ellipse = (x, y, rx, ry, colour) => shape(Array.from({ length: 44 }, (_, i) => [x + rx * Math.cos((i / 44) * 2 * Math.PI), y + ry * Math.sin((i / 44) * 2 * Math.PI)]), colour);

export class Meadow {
  init(p, cx) {
    this.sample = p?.sample; // made-up data, for the gallery
    this.size = p?.size ?? null; // px as written, whatever the zoom
    this.keys = {};
    this.flock = new Map(); // how each sheep stands: herd.js amble()
    this.seen = new Set(); // news of the sheep already visited
    this.near = null;
    this.comms = null;
    this.map = Boolean(p?.map);
    this.slots = this.sample ? {} : load("slots", {});
    const left = this.sample ? p.at : load("dog", {});
    this.dog = newDog(left);
    this.kennel = left.by ? left : null;
    this.beat = 0;
    if (this.sample) return;
    this.handle = cx.focus_handle();
    if (checking()) return;
    this.tally = load("tally", {});
    this.docked = docked();
    cx.timer.every(400, (cx) => this.pulse(cx));
    cx.timer.every(BEAT, (cx) => this.graze(cx));
    // keys.json: "shepherd.field" opens a sheep or goes back, "shepherd.next" the next agent to see,
    // "shepherd.map" the whole meadow; the bar sends the rest. Herdr itself sends "focus".
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand(), cx);
        cx.notify();
      }
    });
  }

  command(c, cx) {
    if (c === "focus") this.handle.focus();
    if (c === "field") docked() ? this.back(cx) : this.open(this.touched() ?? this.sheepOf(focused()?.pane) ?? this.world?.sheep[0], cx);
    if (c === "next") this.visitNext(cx);
    if (c === "map") this.toggleMap(cx);
    if (c in WORD) this.visitNext(cx, c);
  }

  // ---- data ------------------------------------------------------------------

  // Herdr's data as a meadow. On the run a frame can use what an earlier one read.
  look() {
    const now = Date.now();
    if (this.world && this.loop && now - this.lookedAt < 250) return this.world;
    this.lookedAt = now;
    const before = this.world;
    this.world = build(this.sample ?? read(), this.slots);
    this.limits = bounds(this.world);
    const live = !this.sample && !checking();
    this.settle(before);
    if (live) {
      if (this.world.moved) localStorage.setItem("slots", JSON.stringify(this.slots));
      const was = JSON.stringify(this.tally), home = count(this.tally, this.world.sheep);
      if (was !== JSON.stringify(this.tally)) localStorage.setItem("tally", JSON.stringify(this.tally));
      if (home.length) this.cheer = { name: home[0].name, more: home.length - 1, took: this.tally.home[this.tally.home.length - 1], at: now };
    }
    return this.world;
  }

  // Puts every sheep on its feet: the first time where it belongs, a new one outside the gate.
  settle(before) {
    const old = new Map((before?.pastures ?? []).map((p) => [p.id, p]));
    const keys = new Set();
    for (const b of this.world.sheep) {
      const p = b.pasture, was = old.get(p.id);
      let m = this.flock.get(b.key);
      keys.add(b.key);
      if (!m) {
        const at = before ? { x: p.x, y: p.y + (p.r + 62) * FLAT } : b.spot;
        this.flock.set(b.key, (m = { x: at.x, y: at.y, a: 1.2, at: before ? "" : `${b.spot.x} ${b.spot.y}`, dx: 0, dy: 0 }));
      } else if (was && (was.x !== p.x || was.y !== p.y)) {
        // the pasture itself has a new place: it takes its sheep along
        const dx = p.x - was.x, dy = p.y - was.y;
        for (const q of [m, ...(m.path ?? [])]) (q.x += dx), (q.y += dy);
      }
    }
    for (const key of this.flock.keys()) if (!keys.has(key)) this.flock.delete(key);
    const f = this.dog;
    const by = this.kennel ? this.world.pastures.find((p) => p.id === this.kennel.by) : null;
    if (this.kennel && this.world.pastures.length) {
      if (by) Object.assign(f, { x: by.x + this.kennel.dx, y: by.y + this.kennel.dy }), Object.assign(f.cam, { x: f.x, y: f.y });
      this.kennel = null;
    } else if (before && before.spacing !== this.world.spacing) {
      const p = this.nearest(before), now = this.world.pastures.find((q) => q.id === p?.id);
      if (now) for (const q of [f, f.cam]) (q.x += now.x - p.x), (q.y += now.y - p.y);
    }
  }

  nearest(world = this.world) {
    const far = (p) => Math.hypot(p.x - this.dog.x, p.y - this.dog.y);
    return world.pastures.reduce((a, p) => (!a || far(p) < far(a) ? p : a), null);
  }

  sheepOf(pane) {
    return this.world?.sheep.find((b) => b.key === pane) ?? null;
  }

  touched() {
    return this.sheepOf(this.near);
  }

  // Which sheep the dog is with; the one it has keeps it until clearly left behind.
  feel() {
    const f = this.dog;
    const gap = (b) => {
      const m = this.flock.get(b.key) ?? b.spot;
      return Math.hypot(m.x - f.x, (m.y - f.y) / FLAT);
    };
    const best = this.world.sheep.reduce((a, b) => (!a || gap(b) < gap(a) ? b : a), null);
    const held = this.touched();
    if (!(held && gap(held) < REACH + 20 && gap(held) < gap(best) + 34)) this.near = best && gap(best) < REACH ? best.key : null;
    const now = this.touched();
    if (now) this.seen.add(news(now));
    return now;
  }

  // Slow housekeeping, for what no event tells: the shown terminal changed, the keyboard moved.
  pulse(cx) {
    if (!win()?.visible) return;
    // the bar shows the day's tally; it has a storage of its own, so it is told
    const { day, home = [] } = this.tally, told = { day, count: home.length, each: median(home) ?? 0 };
    if (JSON.stringify(told) !== JSON.stringify(shared("shepherd.tally") ?? null)) setShared("shepherd.tally", told);
    const isDocked = docked();
    const pane = focused()?.pane ?? null;
    if (isDocked !== this.docked) {
      this.docked = isDocked;
      this.wake(cx); // the view draws back beside a terminal
    }
    // Another terminal was picked elsewhere: a tab, a key, a notification, a new agent. The dog goes
    // there, and in the open it opens it, or the keyboard would be with a terminal nobody sees.
    if (pane && pane !== this.shown) {
      const closed = this.shown && !read().panes.some((p) => p.pane === this.shown); // focus only fell to a neighbour
      this.look();
      const b = this.sheepOf(pane);
      if (b && this.shown !== undefined) isDocked ? this.goTo(b, cx) : closed ? this.takeLead(cx) : this.open(b, cx);
    }
    this.shown = pane;
    // beside an open terminal the dog stays with its sheep, wherever that walks
    const mine = isDocked ? this.sheepOf(pane) : null, spot = mine && `${mine.key} ${mine.spot.x} ${mine.spot.y}`;
    if (spot && spot !== this.with) this.goTo(mine, cx);
    this.with = spot;
    const held = this.handle.is_focused();
    if (held !== this.held) {
      this.held = held;
      if (!held) this.keys = {};
      cx.notify();
    }
    if (!isDocked && !held && win()?.active) this.reclaim(cx);
    if (this.near && !isDocked && Date.now() - (this.comms?.at ?? 0) > LISTEN) this.listen(cx);
    // a state changed while all was still: somebody has to walk
    if (!this.loop && this.world?.sheep.some((b) => !this.home(b))) this.wake(cx);
  }

  home(b) {
    const m = this.flock.get(b.key);
    return !m || (!m.path && m.at === `${b.spot.x} ${b.spot.y}`);
  }

  // The beat: a bite of grass, a wag, and now and then a few steps.
  graze(cx) {
    if (!win()?.visible) return;
    this.beat++;
    const now = Date.now(), awake = this.world?.sheep.filter((b) => b.agent && b.alert !== "idle") ?? [];
    const calm = awake.filter((b) => b.alert === "working" && !this.flock.get(b.key)?.path);
    if (win()?.active && calm.length && this.beat % 9 === 0) {
      const b = calm[Math.floor(Math.random() * calm.length)];
      if (stroll(this.flock.get(b.key), b)) this.wake(cx);
    }
    if (this.world && !this.loop) for (const b of this.world.sheep) {
      const m = this.flock.get(b.key);
      if (m?.shy && now > m.shy) (m.shy = 0), (m.dx = m.dy = 0), this.wake(cx);
    }
    if (awake.length || win()?.active || now - (this.drawn ?? 0) > 30000) cx.notify();
  }

  // The last lines on the screen of the sheep you are with.
  listen(cx) {
    const b = this.touched();
    if (!b || this.listening) return;
    this.listening = true;
    cx.spawn(async (cx) => {
      const said = await lines(b.terminal);
      this.listening = false;
      const same = this.comms?.key === b.key && JSON.stringify(this.comms.lines) === JSON.stringify(said);
      this.comms = { key: b.key, lines: said, at: Date.now() };
      if (!same) cx.notify();
    });
  }

  // ---- running ---------------------------------------------------------------

  // Runs the clock until everything has come to rest.
  wake(cx) {
    if (this.loop || this.sample) return;
    this.tick = Date.now();
    this.loop = cx.timer.every(8, (cx) => {
      const now = Date.now(), dt = Math.min(0.05, Math.max(0.001, (now - this.tick) / 1000));
      this.tick = now;
      const before = this.near, f = this.dog;
      let moving = step(f, dt, this.input(), this.limits ?? { x: 0, y: 0, w: 1e5, h: 1e5 }, { fit: this.fit(), wide: this.docked ? 0.74 : 1 }, this.world?.pastures);
      const v = speed(f);
      for (const b of this.world?.sheep ?? []) {
        const m = this.flock.get(b.key);
        if (!m || !b.agent) {
          if (m) Object.assign(m, { x: b.spot.x, y: b.spot.y, at: `${b.spot.x} ${b.spot.y}` });
          continue;
        }
        if (v > 260 && b.alert !== "blocked" && !m.path) this.shoo(m, b);
        if (amble(m, b, dt)) moving = true;
      }
      if (this.world) this.feel();
      if (this.near && this.near !== before && !docked()) this.listen(cx);
      if (!moving) {
        this.loop.cancel();
        this.loop = null;
        this.sat = now;
        const p = this.world && this.nearest();
        if (p) localStorage.setItem("dog", JSON.stringify({ by: p.id, dx: f.x - p.x, dy: f.y - p.y, a: f.a, z: f.z }));
      }
      cx.notify();
    });
  }

  // A sheep steps out of a running dog's way, and comes back when it has passed.
  shoo(m, b) {
    const dx = m.x - this.dog.x, dy = m.y - this.dog.y, d = Math.hypot(dx, dy / FLAT);
    if (d > 92 || this.dog.course?.key === b.key) return;
    const to = { x: m.x + (dx / (d || 1)) * 60, y: m.y + (dy / (d || 1)) * 60 * FLAT };
    const inside = about(b.pasture, b.spot).d < 1, at = about(b.pasture, to).d;
    if (inside ? at > 0.86 : at < 1.12) return;
    [m.dx, m.dy] = [to.x - b.spot.x, to.y - b.spot.y];
    m.shy = Date.now() + 2200;
  }

  input() {
    const k = this.keys, f = this.dog;
    let x = (k.right ? 1 : 0) - (k.left ? 1 : 0), y = (k.down ? 1 : 0) - (k.up ? 1 : 0);
    if (this.steer && this.size) {
      // the pointer, held down: run toward it, faster the further it is
      const dx = this.steer.x - this.size.w / 2 - (f.x - f.cam.x) * f.cam.z, dy = this.steer.y - this.size.h / 2 - (f.y - f.cam.y) * f.cam.z;
      const d = Math.hypot(dx, dy), push = Math.min(1, Math.max(0, d - 24) / 150);
      if (d > 24) [x, y] = [(dx / d) * push, (dy / d) * push];
    }
    return { x, y, fast: Boolean(this.shift) };
  }

  fit() {
    if (!this.map || !this.size || !this.limits) return null;
    const { x, y, w, h } = this.limits, foot = 150; // room for the lists under the lowest pastures
    const z = Math.max(0.05, Math.min(0.6, this.size.w / w, (this.size.h - foot) / h));
    return { x, y: y + foot / 2 / z, z };
  }

  // The keyboard is elsewhere though no terminal is in sight. A mod is not told when a dialog
  // closes, so ask the app what is open, and take it back once nothing is.
  reclaim(cx) {
    if (this.asking) return;
    this.asking = true;
    cx.spawn(async (cx) => {
      try {
        const { stdout } = await exec("herdr-app", ["status"], { timeout: 4000 });
        const open = JSON.parse(stdout).overlays.filter((o) => o !== "toast");
        if (!open.length && !docked()) this.handle.focus();
      } catch {
        this.adrift = true; // cannot ask: say that a click takes it
        cx.notify();
      }
      await cx.sleep(300);
      this.asking = false;
    });
  }

  takeLead(cx, wait = 60) {
    cx.timer.after(wait, (cx) => {
      if (!docked()) this.handle.focus();
      cx.notify();
    });
  }

  goTo(b, cx) {
    const at = heel(b.spot, this.dog);
    setCourse(this.dog, at, { face: Math.atan2((b.spot.y - at.y) / FLAT, b.spot.x - at.x), key: b.key });
    this.wake(cx);
  }

  visitNext(cx, want = null) {
    const b = nextSheep(this.look(), this.dog, this.dog.course?.key ?? this.near, want, this.seen);
    if (!b) return;
    if (docked()) this.open(b, cx);
    else this.goTo(b, cx);
  }

  // Shows the sheep's terminal beside the meadow and gives it the keyboard; the dog follows.
  open(b, cx) {
    if (!b) return;
    this.map = false;
    this.shown = b.key;
    if (!docked()) run("layout.show", { id: "shepherd-dock" });
    run("pane.focus", { pane: b.key });
    this.docked = true;
    this.goTo(b, cx);
  }

  back(cx) {
    run("layout.hide", { id: "shepherd-dock" });
    this.docked = false;
    this.takeLead(cx);
    this.wake(cx);
  }

  toggleMap(cx) {
    this.map = !this.map;
    this.wake(cx);
  }

  bark(cx) {
    this.barked = Date.now();
    for (const wait of [450, 4100]) cx.timer.after(wait, (cx) => cx.notify());
  }

  zoomBy(factor, cx) {
    const f = this.dog;
    if (this.map) f.z = f.cam.z;
    this.map = false;
    f.z = Math.max(ZOOM.min, Math.min(ZOOM.max, f.z * factor));
    this.wake(cx);
  }

  keyDown(e, cx) {
    const m = e.modifiers;
    if (m.control || m.alt || m.platform) return; // the app's own keys
    this.shift = m.shift;
    const dir = DIRS[e.key];
    const pasture = /^[1-9]$/.test(e.key) ? this.world?.pastures[Number(e.key) - 1] : null;
    if (dir) this.keys[dir] = true;
    else if (e.is_held) return;
    else if (e.key === "enter") this.open(this.sheepOf(this.dog.course?.key) ?? this.touched(), cx);
    else if (e.key === "space" || e.key === "tab") this.visitNext(cx);
    else if (e.key === "m") this.toggleMap(cx);
    else if (e.key === "b") this.bark(cx);
    else if (e.key === "n") launch();
    else if (e.key === "=" || e.key === "+") this.zoomBy(1.25, cx);
    else if (e.key === "-") this.zoomBy(0.8, cx);
    else if (e.key === "escape") {
      this.map = false;
      this.dog.course = null;
    } else if (pasture) setCourse(this.dog, { x: pasture.x - 130, y: pasture.y + (pasture.r + 100) * FLAT });
    else return;
    cx.stop_propagation();
    this.wake(cx);
  }

  keyUp(e) {
    const dir = DIRS[e.key];
    if (dir) this.keys[dir] = false;
  }

  // ---- drawing ---------------------------------------------------------------

  ground(z) {
    const { w, h } = this.size, { cam } = this.dog;
    const size = TILE * (z < 0.3 ? 2 : 1) * z, wrap = (v) => ((v % size) + size) % size;
    const out = [];
    for (let x = wrap(w / 2 - cam.x * z) - size; x < w; x += size)
      for (let y = wrap(h / 2 - cam.y * z) - size; y < h; y += size) out.push(image(`${ART}/grass.webp`).absolute().left(x).top(y).w(size + 1).h(size + 1));
    return out;
  }

  // A picture standing on the ground at (x, y): `span` units wide, its middle `up` units over the ground.
  prop(name, x, y, z, span, up, tall = 1, scale = 1) {
    const w = span * UNIT * scale * z, h = w * tall;
    return image(`${ART}/${name}.webp`).absolute().left(x - w / 2).top(y - h / 2 - up * UP * scale * z).w(w).h(h);
  }

  // One pose out of a sheet, through a window its size.
  animal(sheet, kind, pose, heading, x, y, z, scale = 1) {
    const size = kind.span * UNIT * scale * z, [col, row] = cell(kind, pose, heading);
    return div()
      .absolute()
      .left(x - size / 2)
      .top(y - size / 2 - kind.up * UP * scale * z)
      .w(size)
      .h(size)
      .overflow_hidden()
      .child(image(`${ART}/${sheet}.webp`).absolute().left(-col * size).top(-row * size).w(16 * size).h(kind.poses.length * (kind.headings / 16) * size));
  }

  // Trees, bushes and stones between the pastures: the same ones for ever.
  wilds(at, z, seen) {
    const { w, h } = this.size, { cam } = this.dog, G = 300, far = z < FAR;
    const out = [], pastures = this.world.pastures;
    this.wild ??= new Map();
    if (this.wildFor !== this.world.spacing || this.wildN !== pastures.length) (this.wildFor = this.world.spacing), (this.wildN = pastures.length), this.wild.clear();
    for (let i = Math.floor((cam.x - w / 2 / z) / G) - 1; i <= (cam.x + w / 2 / z) / G + 1; i++)
      for (let j = Math.floor((cam.y - h / 2 / z) / G) - 1; j <= (cam.y + h / 2 / z) / G + 1; j++) {
        const key = `${i} ${j}`;
        if (!this.wild.has(key)) {
          const k = hash(key), p = { x: (i + 0.15 + 0.7 * hash(key, 1)) * G, y: (j + 0.15 + 0.7 * hash(key, 2)) * G };
          const clear = pastures.every((q) => about(q, p).d > 1 + (STRAY + 130) / q.r);
          this.wild.set(key, k < 0.62 && clear ? { ...p, name: ["tree0", "pine", "tree1", "bush", "stone0", "tree0", "stone1", "bush"][Math.floor((k / 0.62) * 8)], scale: 1.05 + 0.5 * hash(key, 3) } : null);
        }
        const t = this.wild.get(key);
        if (!t || (far && !/tree|pine/.test(t.name))) continue;
        const [x, y] = at(t.x, t.y), big = t.name === "bush" || t.name.startsWith("stone") ? 0.8 : t.scale;
        if (seen(x, y, 170 * z)) out.push([t.y, this.prop(t.name, x, y, z, 3.2, 0.75, 1, big)]);
      }
    return out;
  }

  posture(b, m) {
    if (m.path) return [`walk${(Math.floor((m.gone ?? 0) * (m.fast ? 11 : 6)) % 4) + 1}`, m.a];
    const own = Math.floor(hash(b.key, 6) * 8), t = this.beat + own;
    if (b.alert === "blocked") return [t % 3 ? "bleat" : "stand", 1.57 + (hash(b.key, 8) - 0.5) * 0.9];
    if (b.alert === "done") return [t % 7 < 3 ? "happy" : "stand", 1.57 + (hash(b.key, 8) - 0.5) * 0.7];
    if (b.alert === "working") return [t % 9 === 0 ? "stand" : `graze${(t % 2) + 1}`, m.a];
    return ["sleep", hash(b.key, 8) * 6.28];
  }

  // Everything that stands on the ground, far to near: [y, element].
  standing(at, z, seen) {
    const out = this.wilds(at, z, seen), f = this.dog;
    for (const p of this.world.pastures) {
      const [x, y] = at(p.x, p.y);
      if (!seen(x, y, p.r * z + 120)) continue;
      const span = (2 * DRAWN[p.size]) / UNIT + 1.6, scale = p.r / DRAWN[p.size];
      out.push([p.y - p.r * FLAT, this.prop(`fence-${p.size}-back`, x, y, z, span, 0.3, 0.8, scale)]);
      out.push([p.y + p.r * FLAT, this.prop(`fence-${p.size}-front`, x, y, z, span, 0.3, 0.8, scale)]);
      if (z >= FAR) {
        const sy = p.y + Math.sin(0.72) * (p.r + 80) * FLAT, [sx, syy] = at(p.x + Math.cos(0.72) * (p.r + 80), sy);
        const W = 2 * UNIT * z;
        out.push([sy, div().absolute().left(sx - 1.3 * UNIT * z).top(syy - UNIT * z * 1.2).w(2.6 * UNIT * z).h(1.8 * UNIT * z)
          .child(this.prop("sign", 1.3 * UNIT * z, 1.2 * UNIT * z, z, 2.6, 0.45, 2 / 3))
          .child(h_flex().absolute().left(0.3 * UNIT * z).top((1.2 - 0.72 * 0.68 - 0.2) * UNIT * z).w(W).h(0.42 * UNIT * z).items_center().justify_center()
            .child(text(p.name, "#4a2f17", Math.max(9, 17 * z)).font_bold().max_w(W * 0.92).truncate()))]);
      }
    }
    for (const b of this.world.sheep) {
      const m = this.flock.get(b.key) ?? b.spot, [x, y] = at(m.x, m.y);
      if (!seen(x, y, 110)) continue;
      const press = (el) =>
        el.id(`sheep-${b.key}`).cursor_pointer()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((e, cx) => {
            if (!docked()) this.handle.focus();
            if (docked() || e.click_count > 1) this.open(b, cx);
            else (this.map = false), this.goTo(b, cx);
          });
      if (!b.agent) {
        const s = 1.6 * UNIT * z;
        out.push([m.y, press(div().absolute().left(x - s / 2).top(y - s * 0.75).w(s).h(s)).child(this.prop("hay", s / 2, s * 0.75, z, 3.2, 0.75))]);
        continue;
      }
      const [pose, a] = this.posture(b, m), grow = z < FAR ? 1.35 : 1;
      out.push([m.y, press(this.animal(`sheep-${b.wool}`, SHEEP, pose, a, x, y, z, grow))]);
      // the lambs keep to their mother's far side
      b.lambs.slice(0, 5).forEach((l, i) => {
        const turn = 3.6 + i * 0.75, lx = m.x + Math.cos(turn) * 88, ly = m.y + Math.sin(turn) * 88 * FLAT, [px, py] = at(lx, ly);
        const how = m.path ? pose : l.status === "blocked" ? "bleat" : l.status === "working" ? `graze${((this.beat + i) % 2) + 1}` : "sleep";
        out.push([ly, this.animal(`sheep-${b.wool}`, SHEEP, how, m.path ? a : turn * 2 + i, px, py, z, 0.5)]);
      });
    }
    const [dx, dy] = at(f.x, f.y), v = speed(f), now = Date.now();
    const barking = now - (this.barked ?? 0) < 420, sitting = !this.loop && now - (this.sat ?? 0) > 500;
    const pose = v > 50 ? `run${Math.floor(f.gait / 34) % 6}` : barking ? "bark" : sitting || this.sample ? `sit${(this.beat % 2) + 1}` : "stand";
    const size = z < FAR ? 1.5 : 1;
    out.push([f.y, this.animal("dog", DOG, pose, f.a, dx, dy - f.lift * z, z, size)]);
    return out.sort((a, b) => a[0] - b[0]).map(([, el]) => el);
  }

  // The state of a sheep, over the grass so it can be read.
  names(at, z, seen, near) {
    const out = [], all = Date.now() - (this.barked ?? 0) < 4000;
    if (z < FAR) {
      const placed = [];
      return [...this.world.pastures].sort((a, b) => a.y - b.y).map((p) => this.list(p, at, z, placed));
    }
    for (const b of this.world.sheep) {
      const m = this.flock.get(b.key) ?? b.spot, [x, y] = at(m.x, m.y);
      if (!seen(x, y, 60)) continue;
      const loud = urgency(b.alert) >= 3, top = y - 1.42 * UP * z;
      if (b.alert === "blocked") {
        const up = this.beat % 2 ? 4 : 0;
        out.push(v_flex().absolute().left(x - 15).top(top - 30 - up).w(30).items_center()
          .child(h_flex().w(26).h(26).rounded(13).items_center().justify_center().bg(C.ink).child(text("!", "#d9480f", 17).font_bold()))
          .child(div().w(6).h(6).mt(1).rounded(3).bg(C.ink)));
      }
      if (b.key === near?.key && !this.docked) continue; // the card says it
      if (!b.agent && !all) continue;
      const width = loud || all ? 190 : Math.max(84, 126 * z);
      out.push(
        h_flex().absolute().left(x - 100).top(y + 15 * z + 4).w(200).justify_center().child(
          h_flex().flex_none().h(19).px(7).gap(5).rounded(9.5).items_center().bg(loud ? "#1d2f26ee" : C.tag)
            .when(Boolean(b.alert), (el) => el.child(dot(tone(b.alert), loud ? 7 : 5)))
            .child(text(b.name, loud ? C.ink : C.soft, loud ? 12 : 10.5).max_w(width).truncate())
            .when(loud, (el) => el.child(text(WORD[b.alert], tone(b.alert), 9.5).font_bold())),
        ),
      );
    }
    return out;
  }

  // From afar: a pasture's name, who wants something, and how many are at it.
  list(p, at, z, placed) {
    const [x, y] = at(p.x, p.y);
    const loud = p.sheep.filter((b) => urgency(b.alert) >= 3).sort((a, b) => urgency(b.alert) - urgency(a.alert));
    const rest = ["working", "idle"].map((s) => [s, p.sheep.filter((b) => b.alert === s).length]).filter(([, n]) => n);
    // about how large it comes out, to keep it off the lists above it
    const long = Math.max(p.name.length * 8, rest.length * 72, ...loud.slice(0, 4).map((b) => 14 + Math.min(200, b.name.length * 6.2)));
    const wide = long + 24, tall = 30 + (p.machine ? 16 : 0) + 17 * Math.min(5, loud.length) + (rest.length ? 16 : 0);
    let top = y + (p.r + (loud.some((b) => b.alert === "done") ? 130 : 30)) * FLAT * z + 6;
    for (const q of [...placed].sort((a, b) => a.top - b.top)) if (Math.abs(q.x - x) < (q.wide + wide) / 2 + 6 && top < q.top + q.tall + 5 && q.top < top + tall + 5) top = q.top + q.tall + 5;
    placed.push({ x, top, wide, tall });
    return h_flex().absolute().left(x - 150).top(top).w(300).justify_center().child(
      v_flex().flex_none().px(10).py(5).gap(2).rounded(8).items_center().bg(C.tag)
        .child(text(p.name, C.ink, 13.5).font_bold().max_w(230).truncate())
        .when(Boolean(p.machine), (el) => el.child(text(`on ${p.machine}`, C.dim, 10.5)))
        .children(loud.slice(0, 4).map((b) => h_flex().gap(6).items_center().child(dot(tone(b.alert))).child(text(b.name, C.ink, 11).max_w(200).truncate())))
        .when(loud.length > 4, (el) => el.child(text(`and ${loud.length - 4} more`, C.soft, 10.5)))
        .when(rest.length > 0, (el) => el.child(h_flex().gap(10).children(rest.map(([s, n]) => h_flex().gap(5).items_center().child(dot(tone(s), 5)).child(text(`${n} ${WORD[s].toLowerCase()}`, C.soft, 10.5)))))),
    );
  }

  // Who wants something out of sight: a tag at the edge, on the way there.
  calls(at) {
    const { w, h } = this.size, out = [], placed = [];
    const hidden = this.world.sheep.filter((b) => urgency(b.alert) >= 3 && b.key !== this.near).map((b) => ({ b, p: at(b.spot.x, b.spot.y) }))
      .filter(({ p: [x, y] }) => x < -20 || y < -20 || x > w + 20 || y > h + 6).sort((a, b) => urgency(b.b.alert) - urgency(a.b.alert)).slice(0, this.docked ? 3 : 5);
    const [L, R, T, B] = [18, w - 18, 24, h - 64];
    for (const { b, p } of hidden) {
      const dx = p[0] - w / 2, dy = p[1] - h / 2, wide = this.docked ? 120 : 170;
      const k = Math.min((w / 2 - 18) / Math.abs(dx || 1), (dy > 0 ? B - h / 2 : h / 2 - T) / Math.abs(dy || 1));
      let x = Math.max(L + wide / 2, Math.min(R - wide / 2, w / 2 + dx * k)), y = Math.max(T, Math.min(B, h / 2 + dy * k));
      while (placed.some(([px, py]) => Math.abs(px - x) < wide && Math.abs(py - y) < 26)) y += y > h / 2 ? -28 : 28;
      placed.push([x, y]);
      const a = Math.atan2(dy, dx), tip = (r, t) => [9 + r * Math.cos(a + t), 9 + r * Math.sin(a + t)];
      out.push(
        h_flex().absolute().left(x - wide / 2).top(y - 12).w(wide).justify_center().child(
          own(h_flex()).id(`call-${b.key}`).flex_none().h(24).pl(4).pr(9).gap(4).rounded(12).items_center().cursor_pointer().bg(tone(b.alert)).hover((s) => s.bg(C.ink))
            .on_click((_e, cx) => (docked() ? this.open(b, cx) : this.goTo(b, cx)))
            .child(div().relative().w(18).h(18).flex_none().child(shape([tip(7, 0), tip(6, 2.45), tip(2, Math.PI), tip(6, -2.45)], C.night)))
            .child(text(b.name, C.night, 11).font_bold().max_w(wide - 44).truncate()),
        ),
      );
    }
    return out;
  }

  // With a sheep: who it is, how it is doing, and the last it said.
  card(b, at, z) {
    const { w, h } = this.size, W = 356, m = this.flock.get(b.key) ?? b.spot;
    const [x, y] = at(m.x, m.y), R = 70 * z;
    let left = this.dog.x <= b.spot.x ? x + R + 26 : x - R - 26 - W;
    let top = Math.max(12, Math.min(h - 290, y - 130));
    if (left < 12 || left + W > w - 12) [left, top] = [18, Math.max(12, h - 306)];
    const said = this.comms?.key === b.key ? this.comms.lines : undefined;
    const folder = String(b.folder ?? "").split(/[\\/]/).filter(Boolean).pop();
    const facts = [b.place, folder, b.branch].filter((v, i, a) => v && a.indexOf(v) === i);
    const key = (k, what) => h_flex().flex_none().gap(5).items_center().child(h_flex().h(17).px(5).rounded(4).border(1).border_color(C.line).items_center().child(text(k, C.butter, 10).font_bold())).child(text(what, C.soft, 11.5));
    return own(v_flex()).id("shepherd-card").absolute().left(left).top(top).w(W).rounded(12).bg(C.plate).overflow_hidden()
      .child(
        v_flex().p(13).gap(4)
          .child(h_flex().gap(8).items_center().children([icon(b.program, 16, C.ink)].filter(Boolean)).child(text(b.name, C.ink, 15).font_bold().flex_1().min_w(0).truncate())
            .when(Boolean(b.alert), (el) => el.child(chip(WORD[b.alert], tone(b.alert)))))
          .child(h_flex().gap(8).child(text(facts.join("  /  "), C.dim, 11.5).flex_1().min_w(0).truncate()).when(Boolean(b.since), (el) => el.child(text(ago(b.since), C.dim, 11.5))))
          .when(b.lambs.length > 0, (el) => {
            const n = (s) => b.lambs.filter((l) => l.status === s).length;
            const more = [n("working") && `${n("working")} working`, n("blocked") && `${n("blocked")} stuck`].filter(Boolean).join(", ");
            return el.child(text(`${b.lambs.length} helper${b.lambs.length > 1 ? "s" : ""}${more ? `: ${more}` : ""}`, n("blocked") ? C.blocked : C.soft, 11.5));
          }),
      )
      .child(
        v_flex().px(13).py(9).min_h(116).bg("#14211b99")
          .children((said ?? []).map((l) => text(l, C.soft, 9.5, MONO).w_full().truncate()))
          .when(!said?.length, (el) => el.child(text(said === undefined ? "Listening" : said ? "Nothing on its screen" : "No answer", C.dim, 11.5))),
      )
      .child(h_flex().p(12).gap(14).child(own(div()).id("shepherd-open").cursor_pointer().on_click((_e, cx) => this.open(b, cx)).child(key("Enter", "Open"))).child(key("Space", "Next agent")));
  }

  hints() {
    const keys = [["WASD", "Run"], ["Shift", "Sprint"], ["Space", "Next agent"], ["B", "Bark"], ["M", this.map ? "Close map" : "Whole meadow"], ["N", "New agent"]];
    return h_flex().absolute().left(14).bottom(14).h(26).px(12).gap(14).rounded(13).items_center().bg(C.tag)
      .children(keys.map(([k, what]) => h_flex().flex_none().gap(5).items_center().child(text(k, C.butter, 10.5).font_bold()).child(text(what, C.soft, 11.5))));
  }

  // The light of the hour, over everything but the words.
  dusk() {
    if (this.sample) return null;
    const d = new Date(), t = d.getHours() + d.getMinutes() / 60;
    const night = t < 5.5 || t > 20.5 ? 1 : t < 7 ? (7 - t) / 1.5 : t > 19 ? (t - 19) / 1.5 : 0;
    const gold = Math.max(0, 1 - Math.abs(t - 7) / 1.3, 1 - Math.abs(t - 18.4) / 1.4);
    if (night <= 0.01 && gold <= 0.01) return null;
    const veil = (c, a) => div().absolute().left(0).top(0).size_full().bg(alpha(c, a));
    return div().absolute().left(0).top(0).size_full().child(veil("#ff9a3c", 0.15 * gold)).child(veil("#0d1b4a", 0.46 * night));
  }

  render() {
    this.drawn = Date.now();
    const world = this.look(), f = this.dog;
    const scene = div().id("shepherd-meadow").relative().size_full().overflow_hidden().bg(C.grass).font_family(UI)
      .on_size_change((s, cx) => {
        const [w, h] = [s.width / zoom(), s.height / zoom()];
        if (this.size && Math.abs(this.size.w - w) < 0.5 && Math.abs(this.size.h - h) < 0.5) return;
        this.size = { w, h };
        this.wake(cx);
        cx.notify();
      });
    if (!this.sample) this.controls(scene);
    if (!this.size) return scene;
    const { w, h } = this.size;
    if (this.sample && this.map) Object.assign(f.cam, this.fit());
    const { cam } = f, z = cam.z;
    const at = (x, y) => [w / 2 + (x - cam.x) * z, h / 2 + (y - cam.y) * z];
    const seen = (x, y, pad) => x > -pad && y > -pad && x < w + pad && y < h + pad;
    const near = this.feel();
    if (!this.sample) setAgentOrder([...world.sheep].filter((b) => b.agent).sort((a, b) => urgency(b.alert) - urgency(a.alert)).map((b) => b.terminal));

    scene.children(this.ground(z));
    for (const p of world.pastures) {
      const [x, y] = at(p.x, p.y);
      if (!seen(x, y, p.r * z + 160)) continue;
      scene.child(ellipse(x, y, p.r * z, p.r * z * FLAT, "#d3e07a30")); // cropped grass
      scene.child(ellipse(x, y + (p.r + 34) * z * FLAT, 88 * z, 66 * z * FLAT, "#b98f5570")); // worn at the gate
    }
    if (near && near.agent && !this.map) {
      const m = this.flock.get(near.key) ?? near.spot, [x, y] = at(m.x, m.y);
      scene.child(ellipse(x, y, 72 * z, 72 * z * FLAT, alpha(near.alert ? tone(near.alert) : C.butter, 0.5)));
    }
    scene.children(this.standing(at, z, seen));
    scene.children([this.dusk()].filter(Boolean));
    scene.children(this.names(at, z, seen, near));
    if (!this.map) scene.children(this.calls(at));
    if (Date.now() - (this.barked ?? 0) < 420) {
      const [x, y] = at(f.x, f.y);
      scene.child(h_flex().absolute().left(x - 40).top(y - 118 * z - 26).w(80).justify_center().child(h_flex().h(24).px(10).rounded(12).items_center().bg(C.ink).child(text("Woof!", C.night, 13).font_bold())));
    }
    if (near && !this.docked && !this.map && z >= FAR && speed(f) < SPRINT * 0.6) scene.child(this.card(near, at, z));
    if (this.cheer && Date.now() - this.cheer.at < 6000) {
      const { name, more, took } = this.cheer;
      scene.child(h_flex().absolute().left(0).top(16).w(w).justify_center().child(h_flex().h(30).px(14).gap(8).rounded(15).items_center().bg(C.done)
        .child(text(`${name}${more ? ` and ${more} more` : ""} came home`, C.night, 13).font_bold().max_w(w - 160).truncate()).child(text(`after ${ago(Date.now() - took).replace("just now", "under 1m")}`, C.night, 12))));
    }
    if (!this.docked && w > 700) scene.child(this.hints());
    if (!world.sheep.length)
      scene.child(h_flex().absolute().left(0).top(h * 0.22).w(w).justify_center().child(v_flex().px(20).py(12).gap(4).rounded(12).items_center().bg(C.tag).child(text("An empty meadow", C.ink, 19).font_bold()).child(text("Press N to start an agent. It comes in by the gate.", C.soft, 13))));
    if (!this.sample && !this.docked && this.adrift && !this.held)
      scene.child(h_flex().absolute().left(0).bottom(56).w(w).justify_center().child(h_flex().h(28).px(14).rounded(14).items_center().bg(C.butter).child(text("Click anywhere to call the dog", C.night, 12).font_bold())));
    return scene;
  }

  controls(scene) {
    const spot = (e) => ({ x: (e.position.x - e.bounds.x) / zoom(), y: (e.position.y - e.bounds.y) / zoom() });
    scene
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.keyDown(e, cx))
      .on_key_up((e) => this.keyUp(e))
      .on_modifiers_changed((e) => (this.shift = e.modifiers.shift))
      .on_mouse_down("left", (e, cx) => {
        this.handle.focus();
        if (!e.bounds) return;
        this.steer = spot(e);
        this.wake(cx);
      })
      .on_mouse_move((e) => {
        if (!this.steer) return;
        this.steer = e.pressed_button === "left" ? spot(e) : null;
      })
      .on_window_mouse_up("left", () => (this.steer = null))
      .on_scroll_wheel((e, cx) => this.zoomBy(Math.exp(Math.max(-60, Math.min(60, e.delta.y)) / 260), cx));
  }
}
