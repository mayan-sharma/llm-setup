// How the jellyfish and the camera move. Units are map px, seconds and radians. No drawing here.

import { UP } from "./jelly.js";

const TURN = Math.PI * 2;
export const wrap = (a) => ((((a + Math.PI) % TURN) + TURN) % TURN) - Math.PI;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

export const CRUISE = 820;
export const BOOST = 2300;
const DRAG = 2.4;
export const TRAIL = 1.3; // seconds a spark of the wake lasts
export const RING = 0.8; // and the ring each stroke pushes off
export const KICK = 0.5; // and the ring where a boost began
export const ZOOM = { min: 0.3, max: 1.8 };

export function newFlight(at = {}) {
  return {
    x: at.x ?? 0, y: at.y ?? 170, vx: 0, vy: 0,
    a: at.a ?? -Math.PI / 2, // heading
    burn: 0, // how hard it swims (0..1)
    course: null, // autopilot: { x, y, face?, top, key? }
    trail: [], rings: [],
    boosting: false, kick: null, // the shock ring left where a boost began: { x, y, t }
    cam: { x: at.x ?? 0, y: at.y ?? 170, z: at.z ?? 0.85 },
    z: at.z ?? 0.85, // the zoom asked for
  };
}

export const speed = (f) => Math.hypot(f.vx, f.vy);

// Where you wait beside a body: on the side it comes from.
export function berth(body, from) {
  let dx = from.x - body.x, dy = from.y - body.y;
  let d = Math.hypot(dx, dy);
  if (d < 1) [dx, dy, d] = [-1, -0.6, Math.hypot(1, 0.6)];
  // the label hangs under a planet: come in beside it rather than on it
  let a = Math.atan2(dy, dx);
  if (a > 0.45 && a < Math.PI - 0.45) a = a < Math.PI / 2 ? 0.45 : Math.PI - 0.45;
  const r = body.r + 74;
  return { x: body.x + Math.cos(a) * r, y: body.y + Math.sin(a) * r };
}

export function setCourse(f, to, extra = {}) {
  const d = Math.hypot(to.x - f.x, to.y - f.y);
  f.course = { ...to, ...extra, top: Math.max(1100, d * 1.7) }; // any trip takes a second or two
}

// input: { x, y } wanted direction (-1..1 each), boost. view: { fit: {x, y, z} | null, wide: zoom factor }.
// True while anything still moves.
export function step(f, dt, input, limits, view = {}) {
  dt = Math.min(dt, 0.05);
  let ix = input.x, iy = input.y;
  const push = Math.min(1, Math.hypot(ix, iy));
  let turnTo = null, turnRate = 9;

  if (push > 0.01) {
    f.course = null;
    const n = Math.hypot(ix, iy);
    const top = input.boost ? BOOST : CRUISE;
    const accel = top * DRAG * push;
    f.vx += (ix / n) * accel * dt;
    f.vy += (iy / n) * accel * dt;
    turnTo = Math.atan2(iy, ix);
    f.burn += ((input.boost ? 1 : 0.55) * push - f.burn) * ease(12, dt);
  } else if (f.course) {
    const c = f.course;
    const dx = c.x - f.x, dy = c.y - f.y, d = Math.hypot(dx, dy);
    if (d < 3) {
      f.x = c.x;
      f.y = c.y;
      f.vx = f.vy = 0;
      if (c.face === undefined || Math.abs(wrap(c.face - f.a)) < 0.03) f.course = null;
      else [turnTo, turnRate] = [c.face, 7];
      f.burn += (0 - f.burn) * ease(8, dt);
    } else {
      const want = Math.min(c.top, d * 4.2 + 12);
      const k = ease(7, dt);
      f.vx += ((dx / d) * want - f.vx) * k;
      f.vy += ((dy / d) * want - f.vy) * k;
      const near = d < 90 && c.face !== undefined;
      turnTo = near ? c.face : Math.atan2(dy, dx);
      f.burn += (Math.min(1, want / 1500) * (near ? 0.2 : 1) - f.burn) * ease(8, dt);
    }
  } else {
    f.burn += (0 - f.burn) * ease(8, dt);
    // slow enough to rest: it rights itself, and hangs
    if (speed(f) < 110 && Math.abs(wrap(UP - f.a)) > 0.01) [turnTo, turnRate] = [UP, 3.2];
  }

  if (!f.course) {
    const k = Math.exp(-(push > 0.01 ? DRAG : 1.9) * dt);
    f.vx *= k;
    f.vy *= k;
    // a soft wall round the map, so nobody is lost in the dark
    for (const [p, v, mid, half] of [["x", "vx", limits.x, limits.w / 2 + 500], ["y", "vy", limits.y, limits.h / 2 + 500]]) {
      const over = Math.abs(f[p] - mid) - half;
      if (over > 0) f[v] -= Math.sign(f[p] - mid) * over * 9 * dt;
    }
  }

  if (turnTo !== null) f.a = wrap(f.a + wrap(turnTo - f.a) * ease(turnRate, dt));
  f.x += f.vx * dt;
  f.y += f.vy * dt;
  let v = speed(f);
  if (v < 4 && push < 0.01 && !f.course) f.vx = f.vy = v = 0;

  const boosting = Boolean(input.boost) && push > 0.01;
  if (boosting && !f.boosting) f.kick = { x: f.x, y: f.y, t: 0 };
  else if (f.kick && (f.kick.t += dt) > KICK) f.kick = null;
  f.boosting = boosting;

  for (const p of f.trail) p.t += dt;
  for (const p of f.rings) p.t += dt;
  while (f.trail.length && f.trail[0].t > TRAIL) f.trail.shift();
  while (f.rings.length && f.rings[0].t > RING) f.rings.shift();
  if (f.burn > 0.06 && v > 30) {
    const last = f.trail[f.trail.length - 1];
    if (!last || Math.hypot(f.x - last.x, f.y - last.y) > Math.max(24, v * 0.045)) f.trail.push({ x: f.x, y: f.y, t: 0, n: (f.shed = (f.shed ?? 0) + 1) });
  }

  // the camera looks a little ahead of the ship, and draws back as it speeds up
  const cam = f.cam, fit = view.fit;
  const to = fit ?? { x: f.x + f.vx * 0.2, y: f.y + f.vy * 0.2, z: f.z * (view.wide ?? 1) * (1 - 0.26 * Math.min(1, v / BOOST)) };
  const k = ease(fit ? 6 : 7, dt);
  cam.x += (to.x - cam.x) * k;
  cam.y += (to.y - cam.y) * k;
  cam.z *= Math.pow(to.z / cam.z, ease(6, dt));
  const settled = Math.hypot(to.x - cam.x, to.y - cam.y) * cam.z < 0.25 && Math.abs(to.z / cam.z - 1) < 0.0015;
  if (settled) Object.assign(cam, { x: to.x, y: to.y, z: to.z });

  if (f.burn < 0.01) f.burn = 0;
  return !settled || v > 0 || push > 0.01 || Boolean(f.course) || f.trail.length > 0 || f.rings.length > 0 || Boolean(f.kick) || turnTo !== null || f.burn > 0;
}
