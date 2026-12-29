// The map you fly over. Everything on it comes from Herdr's live data (world.js); this
// draws it, takes the keys and the pointer, and runs the clock while something moves.

import { div, image, svg, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, exec, focused, hc, nextCommand, panes, run, setAgentOrder, spaces, terminals, window as win } from "herdr";
import { ART, C, MONO, WORD, ago, chip, docked, dot, icon, launch, own, text, tone, zoom } from "./kit.js";
import { bounds, build, hash, news, nextBody, urgency } from "./world.js";
import { KICK, RING, TRAIL, ZOOM, berth, newFlight, setCourse, speed, step, wrap } from "./flight.js";
import { BEAT, LIGHT, MOODS, SHEETS, UP, breath, drift, frame, newTentacles, open, outline, project, resting, squeeze, stroke, swimming } from "./jelly.js";

const TURN = Math.PI * 2;
const REACH = 118; // how near its surface you are in touch with a planet
const DIRS = { w: "up", up: "up", s: "down", down: "down", a: "left", left: "left", d: "right", right: "right" };
const SUN_R = 62;
const FAR = 0.46; // zoomed out past this, each system tells of its planets in one list
const BLAZE = "#ff9bf0"; // the light of a hard stroke
const COMMS = 2500; // how often a planet in reach is read again, ms

const paint = (path, colour) => globalThis.window.paint_path(path, colour).absolute().left(0).top(0).size_full();
const alpha = (colour, a) => colour + Math.max(0, Math.min(255, Math.round(a * 255))).toString(16).padStart(2, "0");
const load = (key, other) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? other;
  } catch {
    return other;
  }
};

export class Cosmos {
  init(p, cx) {
    this.sample = p?.sample; // made-up data, for the gallery
    this.size = p?.size ?? null; // px as written, whatever the zoom
    this.keys = {};
    this.seen = new Set(); // news of the planets already visited
    this.near = null;
    this.comms = null;
    this.map = Boolean(p?.map);
    this.slots = this.sample ? {} : load("slots", {});
    const left = this.sample ? p.at : load("ship", {});
    this.flight = newFlight(left);
    this.berthed = left.sun ? left : null;
    this.tentacles = newTentacles();
    [this.beat, this.clock, this.tint, this.mood] = [this.sample ? 0.2 : 0, 0, 0, "working"];
    if (this.sample) drift(this.tentacles, 0, this.flight, frame(this.flight.cam.z).unit / this.flight.cam.z, 1, 0.8);
    this.stars = Array.from({ length: 26 }, (_, i) => [hash(`s${i}`), hash(`s${i}`, 1), 0.7 + hash(`s${i}`, 2)]);
    if (this.sample) return;
    this.handle = cx.focus_handle();
    if (checking()) return;
    this.docked = docked();
    cx.timer.every(400, (cx) => this.pulse(cx));
    cx.timer.every(80, (cx) => this.breathe(cx));
    // keys.json: "orbit.flight" lands or takes off, "orbit.next" the next agent to see, "orbit.map" the
    // whole map; the bar sends the rest. Herdr itself sends "focus".
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand(), cx);
        cx.notify();
      }
    });
  }

  command(c, cx) {
    if (c === "focus") this.handle.focus();
    if (c === "flight") docked() ? this.takeOff(cx) : this.land(this.touched() ?? this.bodyOf(focused()?.pane) ?? this.world?.bodies[0], cx);
    if (c === "next") this.visitNext(cx);
    if (c === "map") this.toggleMap(cx);
    if (c in WORD) this.visitNext(cx, c);
  }

  // ---- data ------------------------------------------------------------------

  // Herdr's data as a map. In flight a frame can use what an earlier one read.
  look() {
    const now = Date.now();
    if (this.world && this.loop && now - this.lookedAt < 250) return this.world;
    this.lookedAt = now;
    const before = this.world;
    this.world = build(this.sample ?? { spaces: spaces(), panes: panes(), agents: agents(), terminals: terminals() }, this.slots);
    this.limits = bounds(this.world);
    if (before && before.spacing !== this.world.spacing) this.carry(before);
    if (this.berthed) this.restore();
    if (this.world.moved && !this.sample && !checking()) localStorage.setItem("slots", JSON.stringify(this.slots));
    return this.world;
  }

  // Back where the ship was left, once the sun it was left by is on the map.
  restore() {
    const { sun, dx, dy } = this.berthed;
    const s = this.world.systems.find((s) => s.id === sun);
    if (!this.world.systems.length) return;
    this.berthed = null;
    if (!s) return;
    const f = this.flight;
    f.x = f.cam.x = s.x + dx;
    f.y = f.cam.y = s.y + dy;
  }

  nearestSun(world = this.world) {
    const f = this.flight, far = (s) => Math.hypot(s.x - f.x, s.y - f.y);
    return world.systems.reduce((a, s) => (!a || far(s) < far(a) ? s : a), null);
  }

  // The map grew: the ship stays by the sun it was nearest to.
  carry(before) {
    const f = this.flight;
    const was = this.nearestSun(before);
    const now = this.world.systems.find((s) => s.id === was?.id);
    if (!now) return;
    const dx = now.x - was.x, dy = now.y - was.y;
    for (const p of [f, ...f.trail, ...(this.map ? [] : [f.cam])]) {
      p.x += dx;
      p.y += dy;
    }
    f.course = null;
  }

  bodyOf(pane) {
    return this.world?.bodies.find((b) => b.key === pane) ?? null;
  }

  touched() {
    return this.bodyOf(this.near);
  }

  // Which body the ship is in touch with; the one it has keeps it until clearly left behind.
  feel() {
    const f = this.flight;
    const gap = (b) => Math.hypot(b.x - f.x, b.y - f.y) - b.r;
    const best = this.world.bodies.reduce((a, b) => (!a || gap(b) < gap(a) ? b : a), null);
    const held = this.touched();
    if (held && gap(held) < REACH + 24 && gap(held) < gap(best) + 24) {
      this.seen.add(news(held));
      return held;
    }
    this.near = best && gap(best) < REACH ? best.key : null;
    const now = this.touched();
    if (now) this.seen.add(news(now));
    return now;
  }

  // Slow housekeeping, for what no event tells: the shown terminal changed, the keyboard moved, a readout aged.
  pulse(cx) {
    if (!win()?.visible) return;
    const isDocked = docked();
    const pane = focused()?.pane ?? null;
    if (isDocked !== this.docked) {
      this.docked = isDocked;
      this.wake(cx); // the camera draws back beside a terminal
    }
    // Another terminal was picked elsewhere: a tab, a key, a notification, a new agent. The ship goes
    // there, and in flight it lands, or the keyboard would be with a terminal nobody sees.
    if (pane && pane !== this.shown) {
      const all = panes();
      const closed = this.shown && !all.some((p) => p.pane === this.shown); // focus only fell to a neighbour
      this.look();
      const body = this.bodyOf(pane);
      if (body && this.shown !== undefined) isDocked ? this.flyTo(body, cx) : closed ? this.takeHelm(cx) : this.land(body, cx);
    }
    this.shown = pane;
    const held = this.handle.is_focused();
    if (held !== this.held) {
      this.held = held;
      if (!held) this.keys = {};
      cx.notify();
    }
    if (!isDocked && !held && win()?.active) this.reclaim(cx);
    if (this.near && !isDocked && Date.now() - (this.comms?.at ?? 0) > COMMS) this.listen(cx);
    if (Date.now() - (this.drawn ?? 0) > 30000) cx.notify(); // the ages on show
  }

  // The last lines on the screen of the planet in reach.
  listen(cx) {
    const body = this.touched();
    if (!body || this.listening) return;
    this.listening = true;
    cx.spawn(async (cx) => {
      let lines = null;
      try {
        const { code, stdout } = await hc(["read", body.terminal]);
        if (code === 0) lines = stdout.split("\n").map((l) => l.replace(/[\u2500-\u257f]{3,}/g, "").replace(/\s+$/, "")).filter((l) => /[\p{L}\p{N}]/u.test(l)).slice(-7);
      } catch {}
      this.listening = false;
      const same = this.comms?.key === body.key && JSON.stringify(this.comms.lines) === JSON.stringify(lines);
      this.comms = { key: body.key, lines, at: Date.now() };
      if (!same) cx.notify();
    });
  }

  // ---- flying ----------------------------------------------------------------

  // Runs the clock until everything has come to rest.
  wake(cx) {
    if (this.loop || this.sample) return;
    this.tick = this.moved = Date.now();
    this.loop = cx.timer.every(8, (cx) => {
      const now = Date.now();
      const dt = Math.max(0.001, (now - this.tick) / 1000);
      this.tick = now;
      const before = this.near;
      const moving = step(this.flight, dt, this.input(), this.limits ?? { x: 0, y: 0, w: 1e5, h: 1e5 }, { fit: this.fit(), wide: this.docked ? 0.72 : 1 });
      if (this.world) this.feel();
      this.live(dt);
      if (this.near && this.near !== before && !docked()) this.listen(cx);
      if (moving || this.beat > 0 || (this.tint > 0 && this.tint < 1)) this.moved = now;
      if (now - this.moved > 900) {
        this.loop.cancel();
        this.loop = null;
        const f = this.flight, s = this.world && this.nearestSun();
        if (s) localStorage.setItem("ship", JSON.stringify({ sun: s.id, dx: f.x - s.x, dy: f.y - s.y, a: f.a, z: f.z }));
      }
      cx.notify();
    });
  }

  input() {
    const k = this.keys;
    let x = (k.right ? 1 : 0) - (k.left ? 1 : 0), y = (k.down ? 1 : 0) - (k.up ? 1 : 0);
    if (this.steer && this.size) {
      // the pointer, held down: fly toward it, harder the further it is
      const cam = this.flight.cam;
      const dx = this.steer.x - this.size.w / 2 - (this.flight.x - cam.x) * cam.z, dy = this.steer.y - this.size.h / 2 - (this.flight.y - cam.y) * cam.z;
      const d = Math.hypot(dx, dy);
      const push = Math.min(1, Math.max(0, d - 24) / 170);
      if (d > 24) [x, y] = [(dx / d) * push, (dy / d) * push];
    }
    return { x, y, boost: Boolean(this.shift) };
  }

  fit() {
    if (!this.map || !this.size || !this.limits) return null;
    const { x, y, w, h } = this.limits;
    // room at the foot for the lists under the lowest systems, and the hints
    const foot = 96, z = Math.max(0.05, Math.min(0.9, this.size.w / w, (this.size.h - foot) / h));
    return { x, y: y + foot / 2 / z, z };
  }

  // The keyboard is elsewhere though no terminal is in sight. A mod is not told when a dialog
  // closes, so ask the app what is open, and take the helm back once nothing is.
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

  takeHelm(cx, wait = 60) {
    cx.timer.after(wait, (cx) => {
      if (!docked()) this.handle.focus();
      cx.notify();
    });
  }

  flyTo(body, cx) {
    const at = berth(body, this.flight);
    setCourse(this.flight, at, { face: UP, key: body.key });
    this.wake(cx);
  }

  visitNext(cx, want = null) {
    const current = this.flight.course?.key ?? this.near;
    const body = nextBody(this.look(), this.flight, current, want, this.seen);
    if (!body) return;
    if (docked()) this.land(body, cx);
    else this.flyTo(body, cx);
  }

  // Shows the planet's terminal beside the map and gives it the keyboard; the ship follows.
  land(body, cx) {
    if (!body) return;
    this.map = false;
    this.shown = body.key;
    if (!docked()) run("layout.show", { id: "orbit-dock" });
    run("pane.focus", { pane: body.key });
    this.docked = true;
    this.flyTo(body, cx);
  }

  takeOff(cx) {
    run("layout.hide", { id: "orbit-dock" });
    this.docked = false;
    const f = this.flight, b = this.touched();
    if (b) {
      const d = Math.hypot(f.x - b.x, f.y - b.y) || 1;
      f.course = null;
      f.vx += ((f.x - b.x) / d) * 150;
      f.vy += ((f.y - b.y) / d) * 150;
    }
    this.takeHelm(cx);
    this.wake(cx);
  }

  toggleMap(cx) {
    this.map = !this.map;
    this.wake(cx);
  }

  zoomBy(factor, cx) {
    const f = this.flight;
    if (this.map) f.z = this.flight.cam.z;
    this.map = false;
    f.z = Math.max(ZOOM.min, Math.min(ZOOM.max, f.z * factor));
    this.wake(cx);
  }

  keyDown(e, cx) {
    const m = e.modifiers;
    if (m.control || m.alt || m.platform) return; // the app's own keys
    this.shift = m.shift;
    const dir = DIRS[e.key];
    const system = /^[1-9]$/.test(e.key) ? this.world?.systems[Number(e.key) - 1] : null;
    if (dir) this.keys[dir] = true;
    else if (e.is_held) return;
    else if (e.key === "enter") this.land(this.bodyOf(this.flight.course?.key) ?? this.touched(), cx);
    else if (e.key === "space" || e.key === "tab") this.visitNext(cx);
    else if (e.key === "m") this.toggleMap(cx);
    else if (e.key === "n") launch();
    else if (e.key === "=" || e.key === "+") this.zoomBy(1.25, cx);
    else if (e.key === "-") this.zoomBy(0.8, cx);
    else if (e.key === "escape") {
      this.map = false;
      this.flight.course = null;
    } else if (system) setCourse(this.flight, { x: system.x, y: system.y + 150 });
    else return;
    cx.stop_propagation();
    this.wake(cx);
  }

  keyUp(e) {
    const dir = DIRS[e.key];
    if (dir) this.keys[dir] = false;
  }

  // ---- drawing ---------------------------------------------------------------

  // The sky: tiles that wrap, each layer slower than the map. They do not zoom.
  sky() {
    const { cam } = this.flight, { w, h } = this.size;
    const out = [];
    for (const [name, size, pace] of [["sky", 1400, 0.03], ["stars-far", 900, 0.07], ["stars-near", 1100, 0.17]]) {
      const x0 = -((((cam.x * pace) % size) + size) % size), y0 = -((((cam.y * pace) % size) + size) % size);
      for (let x = x0; x < w; x += size)
        for (let y = y0; y < h; y += size) out.push(image(`${ART}/${name}.webp`).absolute().left(x).top(y).w(size + 1).h(size + 1));
    }
    return out;
  }

  // Dust the ship tears past: streaks along its course, once it is fast.
  dust() {
    const f = this.flight, v = speed(f), { w, h } = this.size;
    const k = Math.min(1, Math.max(0, (v - 500) / 1500));
    if (!k) return [];
    const ux = f.vx / v, uy = f.vy / v, z = f.cam.z;
    const path = PathBuilder.fill();
    for (const [a, b, depth] of this.stars) {
      const x = (((a * w * 1.2 - f.cam.x * z * depth) % (w * 1.2)) + w * 1.2) % (w * 1.2) - w * 0.1;
      const y = (((b * h * 1.2 - f.cam.y * z * depth) % (h * 1.2)) + h * 1.2) % (h * 1.2) - h * 0.1;
      const l = v * z * depth * 0.045, t = 0.7 * depth;
      path.add_polygon([[x - uy * t, y + ux * t], [x + uy * t, y - ux * t], [x - ux * l, y - uy * l]], true);
    }
    return [paint(path.build(), alpha("#cfe0ff", 0.34 * k))];
  }

  system(s, at, z) {
    const [x, y] = at(s.x, s.y);
    const { w, h } = this.size;
    const out = [];
    for (const r of s.rings) {
      const R = r * z;
      if (x + R < 0 || x - R > w || y + R < 0 || y - R > h) continue;
      out.push(div().absolute().left(x - R).top(y - R).w(R * 2).h(R * 2).rounded(R).border(1).border_color(C.faint));
    }
    const R = SUN_R * z, glow = R * 4;
    if (x + glow < 0 || x - glow > w || y + glow < 0 || y - glow > h) return out;
    out.push(image(`${ART}/sun-${s.sun}.webp`).absolute().left(x - glow).top(y - glow).w(glow * 2).h(glow * 2));
    const far = z < FAR;
    const loud = far ? s.bodies.filter((b) => urgency(b.alert) >= 3).sort((a, b) => urgency(b.alert) - urgency(a.alert)) : [];
    const rest = far ? ["working", "idle"].map((state) => [state, s.bodies.filter((b) => b.alert === state).length]).filter(([, n]) => n) : [];
    out.push(
      v_flex()
        .absolute()
        .left(x - 150)
        .top(far ? y + Math.max(R, ...s.rings.map((r) => r * z)) + 24 : y + R + 12)
        .w(300)
        .gap(far ? 3 : 0)
        .items_center()
        .child(text(s.name, C.ink, 14).font_bold().max_w(280).truncate())
        .when(Boolean(s.machine), (el) => el.child(text(`on ${s.machine}`, C.dim, 10.5)))
        .children(loud.slice(0, 4).map((b) => h_flex().gap(6).items_center().child(dot(tone(b.alert))).child(text(b.name, C.ink, 11).max_w(210).truncate())))
        .when(loud.length > 4, (el) => el.child(text(`and ${loud.length - 4} more`, C.soft, 10.5)))
        .when(rest.length > 0, (el) => el.child(h_flex().gap(10).children(rest.map(([state, n]) => h_flex().gap(5).items_center().child(dot(tone(state), 5)).child(text(`${n} ${WORD[state].toLowerCase()}`, C.soft, 10.5)))))),
    );
    return out;
  }

  body(b, at, z, near) {
    const [x, y] = at(b.x, b.y);
    const R = Math.max(b.r * z, b.agent ? 11 : 5);
    const { w, h } = this.size;
    if (x < -160 || x > w + 160 || y < -120 || y > h + 90) return [];
    const colour = tone(b.alert);
    const out = [];
    const square = (r) => div().absolute().left(x - r).top(y - r).w(r * 2).h(r * 2);

    if (b.alert === "working") out.push(square(R + 15).id(`fx-${b.key}`).child(svg("mods/orbit/orbiters.svg").w(R * 2 + 30).h(R * 2 + 30).text_color(C.working).spin(7000)));
    if (b.alert === "blocked") {
      // a distress call: two rings swelling and fading
      const a = R + 6, big = R + 34;
      const u = zoom(); // a loop's lengths are in the window's px, not the app's
      const ping = (id, from, to, period) =>
        div().id(`${id}-${b.key}`).absolute().rounded(big).border(2).border_color(C.blocked)
          .left(big - from).top(big - from).w(from * 2).h(from * 2)
          .loop("left", { from: (big - from) * u, to: (big - to) * u, period }).loop("top", { from: (big - from) * u, to: (big - to) * u, period })
          .loop("width", { from: from * 2 * u, to: to * 2 * u, period }).loop("height", { from: from * 2 * u, to: to * 2 * u, period })
          .loop("opacity", { from: 1, to: 0.08, period });
      out.push(square(big).child(ping("p1", a, big, 1300)).child(ping("p2", a - 2, a + 12, 1300)));
    }
    if (b.alert === "done") out.push(square(R + 9).rounded(R + 9).border(2).border_color(alpha(C.done, 0.85)));
    if (near) out.push(square(R + 22).rounded(R + 22).border(1).border_color(alpha(C.helm, 0.55)));

    const turn = (n) => ((Math.round((b.sunward / TURN) * n) % n) + n) % n;
    const face = square(R).id(`body-${b.key}`).cursor_pointer().when(z < FAR, (el) => el.tooltip(b.name));
    if (b.agent) {
      face.child(image(`${ART}/${b.look}.webp`).absolute().left(0).top(0).w(R * 2).h(R * 2));
      face.child(image(`${ART}/shade-${turn(16)}.webp`).absolute().left(0).top(0).w(R * 2).h(R * 2));
      if (b.alert === "idle") face.child(div().absolute().left(0).top(0).w(R * 2).h(R * 2).rounded(R).bg("#05070e78"));
    } else face.child(image(`${ART}/${b.look}-${turn(8)}.webp`).absolute().left(0).top(0).w(R * 2).h(R * 2));
    own(face).on_click((e, cx) => {
      if (docked() || e.click_count > 1) this.land(b, cx);
      else {
        this.handle.focus();
        this.flyTo(b, cx);
      }
    });
    out.push(face);

    b.moons.slice(0, 8).forEach((m, i) => {
      const a = hash(m.address) * 0.5 + (i / Math.min(8, b.moons.length)) * TURN, r = R + 24 * Math.max(0.5, z), s = Math.max(2.5, 5 * z);
      out.push(div().absolute().left(x + Math.cos(a) * r - s).top(y + Math.sin(a) * r - s).w(s * 2).h(s * 2).rounded(s).bg(m.status ? tone(m.status) : C.soft));
    });

    // the name, unless the card or the system's list says it
    if (z < FAR || (near && !this.docked && !this.map)) return out;
    out.push(
      v_flex()
        .absolute()
        .left(x - 110)
        .top(y + R + (b.alert === "working" ? 19 : 12))
        .w(220)
        .gap(3)
        .items_center()
        .child(text(b.name, b.alert === "idle" || !b.agent ? C.soft : C.ink, 12).max_w(200).truncate())
        .when(b.alert === "blocked" || b.alert === "done", (el) => el.child(chip(WORD[b.alert], colour)))
        .when(b.alert === "working", (el) => el.child(text([WORD.working, ago(b.since)].filter(Boolean).join("  "), colour, 10))),
    );
    return out;
  }

  // At the window's edge, the way to each system out of sight, coloured by what is waiting there.
  pointers(world, at, z) {
    const { w, h } = this.size;
    const seen = (x, y, m = 0) => x > -m && x < w + m && y > -m && y < h + m;
    const out = [];
    const list = world.systems
      .map((s) => {
        const hidden = s.bodies.filter((b) => !seen(...at(b.x, b.y), b.r * z + 30));
        const top = hidden.reduce((a, b) => (!a || urgency(b.alert) > urgency(a.alert) ? b : a), null);
        const visible = seen(...at(s.x, s.y)) || hidden.length < s.bodies.length;
        if ((visible || this.docked) && urgency(top?.alert) < 3) return null;
        return { s, top, count: hidden.filter((b) => b.alert === top?.alert).length, d: Math.hypot(s.x - this.flight.x, s.y - this.flight.y) };
      })
      .filter(Boolean)
      .sort((a, b) => urgency(b.top?.alert) - urgency(a.top?.alert) || a.d - b.d)
      .slice(0, this.docked ? 4 : 7);
    // they ride a frame inside the window's edge, clear of the hints below and the radar in its corner
    const mx = 26, top0 = 26, foot = this.docked ? 26 : 58, corner = this.docked ? 112 : 160;
    // nor over a planet in sight, or its name
    const placed = world.bodies.flatMap((b) => [at(b.x, b.y), at(b.x, b.y + b.r + 34 / z)]).filter(([x, y]) => seen(x, y, 30));
    for (const { s, top, count } of list) {
      const loud = urgency(top?.alert) >= 2;
      const to = loud ? top : s;
      const [tx, ty] = at(to.x, to.y);
      const dx = tx - w / 2, dy = ty - h / 2;
      const k = Math.min((w / 2 - mx) / Math.abs(dx || 1e-6), (h / 2 - (dy > 0 ? foot : top0)) / Math.abs(dy || 1e-6));
      let x = w / 2 + dx * k, y = h / 2 + dy * k;
      const side = Math.abs(dx) * k > w / 2 - mx - 1;
      if (side && dx > 0) y = Math.min(y, h - corner - 16);
      if (!side && dy > 0) x = Math.min(x, w - corner - 90);
      const a = Math.atan2(dy, dx), c = Math.cos(a), q = Math.sin(a);
      // two the same way: a quiet one gives way, one that matters moves along
      const clash = () => placed.some(([px, py]) => Math.abs(px - x) < 140 && Math.abs(py - y) < 52);
      for (let tries = 0; loud && clash() && tries < 6; tries++) side ? (y += y > h / 2 ? -48 : 48) : (x += x > w / 2 ? -145 : 145);
      if (clash()) continue;
      placed.push([x, y]);
      const colour = loud ? tone(top.alert) : C.dim;
      const p = (f, l) => [x + f * c - l * q, y + f * q + l * c];
      out.push(paint(PathBuilder.fill().add_polygon([p(11, 0), p(-6, 7), p(-2, 0), p(-6, -7)], true).build(), colour));
      const right = dx > 0;
      const box = own(v_flex()).id(`to-${s.id}`).absolute().w(150).cursor_pointer().top(side ? Math.max(8, Math.min(h - 40, y - 15)) : dy > 0 ? y - 46 : y + 14)
        .on_click((_e, cx) => (docked() && to.key ? this.land(to, cx) : to.key ? this.flyTo(to, cx) : (setCourse(this.flight, { x: s.x, y: s.y + 150 }), this.wake(cx))));
      if (side && right) box.left(x - 168).items_end();
      else if (side) box.left(x + 18);
      else box.left(Math.max(8, Math.min(w - 158, x - 75))).items_center();
      out.push(
        box
          .child(text(s.name, loud ? C.ink : C.dim, 11).max_w(148).truncate())
          .when(loud, (el) => el.child(text(count > 1 ? `${count} ${WORD[top.alert]}` : WORD[top.alert], colour, 9.5).font_bold())),
      );
    }
    return out;
  }

  // At rest, or nearly, and hanging upright.
  still() {
    const f = this.flight;
    return speed(f) < 12 && !f.course && f.burn < 0.06 && Math.abs(wrap(UP - f.a)) < 0.08;
  }

  // One step of its own life: its beat, its colour and its tentacles.
  live(dt) {
    const f = this.flight;
    const swims = f.burn > 0.06, beat = this.beat;
    if (swims) this.beat = (beat + dt / stroke(f.burn)) % 1;
    else if (beat > 0) this.beat = beat + dt / BEAT >= 1 ? 0 : beat + dt / BEAT;
    if (swims && this.beat < beat) f.rings.push({ x: f.x, y: f.y, a: f.a, t: 0 });
    this.clock += dt * (1 + f.burn);
    // it takes on the colour of what it has met
    const met = this.still() ? this.touched()?.alert : null;
    if (MOODS.includes(met) && (met === this.mood || !this.tint)) {
      this.mood = met;
      this.tint = Math.min(1, this.tint + dt * 3);
    } else this.tint = Math.max(0, this.tint - dt * 4);
    const { unit } = frame(f.cam.z);
    drift(this.tentacles, dt, f, unit / f.cam.z, this.clock, squeeze(this.beat));
  }

  // At rest the big clock stops, so a slow one lets it breathe now and then.
  breathe(cx) {
    if (this.loop || !win()?.visible || !win()?.active) return;
    const now = Date.now(), alert = this.touched()?.alert ?? null;
    if (alert !== this.metWith) {
      this.metWith = alert;
      this.since = now;
      return this.wake(cx); // to change colour
    }
    const beat = breath((now - this.since) / 1000, alert);
    if (!beat && !this.beat) return;
    this.clock += 0.08;
    this.beat = beat;
    drift(this.tentacles, 0.08, this.flight, frame(this.flight.cam.z).unit / this.flight.cam.z, this.clock, squeeze(beat));
    cx.notify();
  }

  ship(at, z) {
    const f = this.flight;
    const { size, unit } = frame(z);
    const [x, y] = at(f.x, f.y);
    const tight = squeeze(this.beat);
    const light = LIGHT[this.tint > 0.5 ? this.mood : "swim"];
    const out = [];
    const shape = (points, colour, line) => out.push(paint((line ? PathBuilder.stroke(line) : PathBuilder.fill()).add_polygon(points, true).build(), colour));
    if (f.kick) {
      const age = f.kick.t / KICK, r = (0.8 + 4 * (1 - (1 - age) ** 3)) * unit;
      const [kx, ky] = at(f.kick.x, f.kick.y);
      out.push(div().absolute().left(kx - r).top(ky - r).w(r * 2).h(r * 2).rounded(r).border(2).border_color(alpha(BLAZE, 0.7 * (1 - age) ** 1.5)));
    }
    // the ring of water, or whatever is out here, that each stroke pushes off
    for (const ring of f.rings) {
      const age = ring.t / RING, r = 0.75 + 0.8 * age, [rx, ry] = at(ring.x, ring.y);
      shape(Array.from({ length: 22 }, (_, i) => {
        const a = (i / 22) * TURN, [px, py] = project([-0.5 - 0.5 * age, r * Math.cos(a), r * Math.sin(a)], ring.a, unit);
        return [rx + px, ry + py];
      }), alpha(light.skin, 0.55 * (1 - age) ** 1.4), 1.6);
    }
    // sparks adrift in its wake
    for (const p of f.trail) {
      const life = 1 - p.t / TRAIL, off = (hash(`${p.n}`) - 0.5) * 1.5 * unit, up = (hash(`${p.n}`, 1) - 0.5) * 1.5 * unit;
      const r = (0.028 + 0.045 * hash(`${p.n}`, 2)) * unit * (0.5 + 0.5 * life), [px, py] = at(p.x, p.y);
      out.push(div().absolute().left(px + off - r).top(py + up - r).w(r * 2).h(r * 2).rounded(r).bg(alpha(light.spark[p.n % light.spark.length], 0.9 * life)));
    }

    // the bell: one frame of a sheet, through a window its size. Both sheets are always there,
    // so the colours are loaded by the time they are wanted.
    const bell = div().absolute().left(x - size / 2).top(y - size / 2).w(size).h(size).overflow_hidden();
    for (const [name, now, seen] of [["jelly", swimming(f.a, tight), 1 - this.tint], ["moods", resting(this.mood, tight), this.tint]]) {
      const { cols, rows } = SHEETS[name];
      bell.child(image(`${ART}/${name}.webp`).absolute().left(-now.col * size).top(-now.row * size).w(cols * size).h(rows * size).opacity(seen));
    }
    // Placing a path costs more than its points do, so the tentacles share one, and so does their glow.
    const hang = () => {
      let glow = PathBuilder.stroke(0.2 * unit), cords = PathBuilder.fill();
      const arms = [];
      for (const t of this.tentacles) {
        if (!t.at) continue;
        const line = t.at.map(([px, py]) => at(px, py));
        if (t.kind === "arm") arms.push(outline(line, t.wide * unit, 0.9));
        else {
          glow = glow.add_polygon(line, false);
          cords = cords.add_polygon(outline(line, t.wide * unit), true);
        }
      }
      out.push(paint(glow.build(), alpha(light.skin, 0.13)));
      for (const arm of arms) shape(arm, alpha(light.arm, 0.55));
      out.push(paint(cords.build(), alpha(light.skin, 0.88)));
    };
    if (open(f.a)) {
      out.push(bell);
      hang();
    } else {
      hang();
      out.push(bell);
    }
    return out;
  }

  // In touch with a planet: who it is, how it is doing, and the last it said.
  card(b, at, z) {
    const { w, h } = this.size;
    const W = 348, [x, y] = at(b.x, b.y), R = Math.max(b.r * z, 11);
    const right = this.flight.x <= b.x; // on the side the ship is not
    let left = right ? x + R + 40 : x - R - 40 - W;
    let top = Math.max(12, Math.min(h - (left + W > w - 148 ? 376 : 270), y - 92));
    if (left < 12 || left + W > w - 12) [left, top] = [18, Math.max(12, h - 268)]; // no room there: the corner, clear of the ship
    const lines = this.comms?.key === b.key ? this.comms.lines : undefined;
    const folder = String(b.folder ?? "").split(/[\\/]/).filter(Boolean).pop();
    const key = (k, label) => h_flex().flex_none().gap(5).items_center().child(h_flex().h(15).px(4).rounded(3).border(1).border_color(C.line).items_center().child(text(k, C.helm, 9))).child(text(label, C.soft, 10.5));
    const facts = [b.system, folder, b.branch].filter((v, i, a) => v && a.indexOf(v) === i);
    return own(v_flex())
      .id("orbit-card")
      .absolute()
      .left(left)
      .top(top)
      .w(W)
      .rounded(6)
      .border(1)
      .border_color(C.line)
      .bg(C.plate)
      .overflow_hidden()
      .child(
        v_flex()
          .p(12)
          .gap(5)
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .children([icon(b.program, 15, C.ink)].filter(Boolean))
              .child(text(b.name, C.ink, 13.5).font_bold().flex_1().min_w(0).truncate())
              .when(Boolean(b.alert), (el) => el.child(chip(WORD[b.alert], tone(b.alert)))),
          )
          .child(
            h_flex()
              .gap(8)
              .child(text(facts.join("  /  "), C.dim, 10.5).flex_1().min_w(0).truncate())
              .when(Boolean(b.since), (el) => el.child(text(ago(b.since), C.dim, 10.5))),
          )
          .when(b.moons.length > 0, (el) => {
            const busy = b.moons.filter((m) => m.status === "working").length, stuck = b.moons.filter((m) => m.status === "blocked").length;
            const more = [busy && `${busy} working`, stuck && `${stuck} stuck`].filter(Boolean).join(", ");
            return el.child(text(`${b.moons.length} helper${b.moons.length > 1 ? "s" : ""}${more ? `: ${more}` : ""}`, stuck ? C.blocked : C.soft, 10.5));
          }),
      )
      .child(
        v_flex()
          .mx(12)
          .py(8)
          .min_h(112)
          .border_t(1)
          .border_b(1)
          .border_color(C.line)
          .children((lines ?? []).map((l) => text(l, C.soft, 9.5, MONO).w_full().truncate()))
          .when(!lines?.length, (el) => el.child(text(lines === undefined ? "Listening" : lines ? "Nothing on its screen" : "No answer", C.dim, 10.5))),
      )
      .child(h_flex().p(12).gap(14).child(own(div()).id("orbit-land").cursor_pointer().on_click((_e, cx) => this.land(b, cx)).child(key("ENTER", "Land"))).child(key("SPACE", "Next agent")));
  }

  radar(world) {
    const D = this.docked ? 84 : 124;
    const { x, y, w, h } = this.limits;
    const k = (D - 22) / Math.hypot(w, h), mid = D / 2;
    const spot = (px, py, size, colour) => {
      let dx = (px - x) * k, dy = (py - y) * k;
      const d = Math.hypot(dx, dy), most = mid - 5;
      if (d > most) [dx, dy] = [(dx / d) * most, (dy / d) * most];
      return div().absolute().left(mid + dx - size / 2).top(mid + dy - size / 2).w(size).h(size).rounded(size / 2).bg(colour);
    };
    const marks = world.bodies.filter((b) => b.agent).sort((a, b) => urgency(a.alert) - urgency(b.alert));
    return own(div())
      .id("orbit-radar")
      .absolute()
      .right(14)
      .bottom(14)
      .w(D)
      .h(D)
      .rounded(mid)
      .border(1)
      .border_color(this.map ? C.helm : C.line)
      .bg("#070a13d9")
      .cursor_pointer()
      .hover((s) => s.border_color(C.dim))
      .on_click((_e, cx) => {
        if (!docked()) this.handle.focus();
        this.toggleMap(cx);
      })
      .children(world.systems.map((s) => spot(s.x, s.y, 3, "#ffffff55")))
      .children(marks.map((b) => spot(b.x, b.y, urgency(b.alert) >= 3 ? 6 : 4, tone(b.alert))))
      .child(spot(this.flight.x, this.flight.y, 5, C.helm));
  }

  hints() {
    const keys = [["WASD", "Fly"], ["SHIFT", "Boost"], ["SPACE", "Next agent"], ["M", this.map ? "Close map" : "Map"], ["N", "New agent"]];
    return h_flex()
      .absolute()
      .left(18)
      .bottom(16)
      .gap(14)
      .children(keys.map(([k, what]) => h_flex().flex_none().gap(5).items_center().child(text(k, C.soft, 9.5).font_bold()).child(text(what, C.dim, 10.5))));
  }

  render() {
    this.drawn = Date.now();
    const world = this.look();
    const f = this.flight;
    const scene = div()
      .id("orbit-cosmos")
      .relative()
      .size_full()
      .overflow_hidden()
      .bg(C.void)
      .on_size_change((s, cx) => {
        const [w, h] = [s.width / zoom(), s.height / zoom()];
        if (this.size && Math.abs(this.size.w - w) < 0.5 && Math.abs(this.size.h - h) < 0.5) return;
        this.size = { w, h };
        if (this.map) this.wake(cx);
        cx.notify();
      });
    if (!this.sample) this.controls(scene);
    if (!this.size) return scene;
    const { w, h } = this.size;
    if (this.sample && this.map) Object.assign(f.cam, this.fit());
    const { cam } = f, z = cam.z;
    const at = (x, y) => [w / 2 + (x - cam.x) * z, h / 2 + (y - cam.y) * z];
    const near = this.feel();
    if (!this.sample) setAgentOrder([...world.bodies].filter((b) => b.agent).sort((a, b) => urgency(b.alert) - urgency(a.alert)).map((b) => b.terminal));

    scene.children(this.sky()).children(this.dust());
    for (const s of world.systems) scene.children(this.system(s, at, z));
    for (const b of world.bodies) scene.children(this.body(b, at, z, b === near));
    scene.children(this.ship(at, z));
    if (!this.map) scene.children(this.pointers(world, at, z));
    if (near && !this.docked && !this.map && speed(f) < 900) scene.child(this.card(near, at, z));
    if (world.systems.length) scene.child(this.radar(world));
    if (!this.docked && w > 700) scene.child(this.hints());
    if (!world.bodies.length)
      scene.child(v_flex().absolute().left(0).top(h * 0.26).w(w).gap(6).items_center().child(text("Nothing out here yet", C.ink, 18).font_bold()).child(text("Press N to start an agent. It arrives as a planet.", C.soft, 12.5)));
    if (!this.sample && !this.docked && this.adrift && !this.held)
      scene.child(h_flex().absolute().left(0).bottom(52).w(w).justify_center().child(h_flex().h(28).px(12).gap(8).rounded(14).items_center().bg(C.helm).child(text("Click anywhere to take the helm", C.void, 11.5).font_bold())));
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
