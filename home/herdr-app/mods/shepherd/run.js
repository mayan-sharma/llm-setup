// How the dog and the camera move. Units are map px, seconds and radians. No drawing here.
import { FLAT, about } from "./herd.js";

const TURN = Math.PI * 2;
export const wrap = (a) => ((((a + Math.PI) % TURN) + TURN) % TURN) - Math.PI;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
export const RUN = 520;
export const SPRINT = 1150;
export const ZOOM = { min: 0.2, max: 1.3 };
const HOP = 58; // how high the dog goes over a fence

export function newDog(at = {}) {
  const x = at.x ?? 0, y = at.y ?? 360, z = at.z ?? 0.7;
  return { x, y, vx: 0, vy: 0, a: at.a ?? 1.2, lift: 0, gait: 0, course: null, z, cam: { x, y, z } };
}
export const speed = (f) => Math.hypot(f.vx, f.vy);

// Where the dog stops beside a sheep: on the side it comes from, clear of the name underneath.
export function heel(spot, from) {
  let dx = from.x - spot.x, dy = from.y - spot.y;
  if (Math.hypot(dx, dy) < 1) dx = -1;
  let a = Math.atan2(dy, dx);
  if (a > 0.3 && a < Math.PI - 0.3) a = a < Math.PI / 2 ? 0.3 : Math.PI - 0.3;
  return { x: spot.x + Math.cos(a) * 128, y: spot.y + Math.sin(a) * 128 * FLAT };
}
export function setCourse(f, to, extra = {}) {
  const d = Math.hypot(to.x - f.x, to.y - f.y);
  f.course = { ...to, ...extra, top: Math.max(700, d * 1.5) }; // any run takes a second or two
}

// input: { x, y, fast } where to go (-1..1 each). view: { fit: {x, y, z} | null, wide }. fences: pastures.
// True while anything still moves.
export function step(f, dt, input, limits, view = {}, fences = []) {
  dt = Math.min(dt, 0.05);
  const push = Math.min(1, Math.hypot(input.x, input.y));
  let want = null, top = 0;
  if (push > 0.01) {
    f.course = null;
    top = (input.fast ? SPRINT : RUN) * push;
    want = Math.atan2(input.y, input.x);
  } else if (f.course) {
    const c = f.course, dx = c.x - f.x, dy = c.y - f.y, d = Math.hypot(dx, dy);
    if (d < 4) {
      f.vx = f.vy = 0;
      [f.x, f.y] = [c.x, c.y];
      const off = c.face === undefined ? 0 : wrap(c.face - f.a);
      if (Math.abs(off) < 0.06) f.course = null;
      else f.a = wrap(f.a + off * ease(10, dt));
    } else {
      top = Math.min(c.top, d * 5 + 20);
      want = Math.atan2(dy, dx);
    }
  }
  const k = ease(want === null ? 7 : 9, dt);
  f.vx += ((want === null ? 0 : Math.cos(want) * top) - f.vx) * k;
  f.vy += ((want === null ? 0 : Math.sin(want) * top) - f.vy) * k;
  if (want !== null) f.a = wrap(f.a + wrap(Math.atan2(Math.sin(want) / FLAT, Math.cos(want)) - f.a) * ease(13, dt));
  // a soft hedge round the meadow, so nobody is lost
  for (const [p, v, mid, half] of [["x", "vx", limits.x, limits.w / 2 + 350], ["y", "vy", limits.y, limits.h / 2 + 350]]) {
    const over = Math.abs(f[p] - mid) - half;
    if (over > 0 && !f.course) f[v] -= Math.sign(f[p] - mid) * over * 9 * dt;
  }
  // nobody rests on a rail: it steps off to the side it is on
  if (want === null && !f.course) for (const p of fences) {
    const { a, d } = about(p, f), off = (d - 1) * p.r;
    if (Math.abs(off) > 46 || Math.abs(wrap(a - Math.PI / 2)) < 62 / p.r) continue;
    const out = off < 0 ? -1 : 1;
    f.vx += out * Math.cos(a) * 1500 * dt;
    f.vy += out * Math.sin(a) * FLAT * 1500 * dt;
  }
  f.x += f.vx * dt;
  f.y += f.vy * dt;
  let v = speed(f);
  if (v < 6 && want === null) f.vx = f.vy = v = 0;
  f.gait += v * dt;

  // over a fence it jumps, higher the nearer the rail; through a gate it need not
  let lift = 0;
  for (const p of fences) {
    const { a, d } = about(p, f), off = Math.abs(d - 1) * p.r;
    const span = 70 + v * 0.05;
    if (off < span && !(Math.abs(wrap(a - Math.PI / 2)) < 62 / p.r)) lift = Math.max(lift, HOP * Math.cos((off / span) * (Math.PI / 2)));
  }
  f.lift = v > 60 ? lift : f.lift * Math.exp(-12 * dt);
  if (f.lift < 0.4) f.lift = 0;

  const cam = f.cam, fit = view.fit;
  const to = fit ?? { x: f.x + f.vx * 0.22, y: f.y + f.vy * 0.22, z: f.z * (view.wide ?? 1) * (1 - 0.16 * Math.min(1, v / SPRINT)) };
  const c = ease(6, dt);
  cam.x += (to.x - cam.x) * c;
  cam.y += (to.y - cam.y) * c;
  cam.z *= Math.pow(to.z / cam.z, c);
  const settled = Math.hypot(to.x - cam.x, to.y - cam.y) * cam.z < 0.25 && Math.abs(to.z / cam.z - 1) < 0.0015;
  if (settled) Object.assign(cam, { x: to.x, y: to.y, z: to.z });
  return !settled || v > 0 || push > 0.01 || Boolean(f.course) || f.lift > 0;
}
