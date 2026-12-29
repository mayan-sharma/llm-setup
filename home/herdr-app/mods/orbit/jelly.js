// The jellyfish you fly. Its bell is painted ahead of time by art/jelly.py: here is which
// frame shows a pose, how it swims, and its tentacles, which are alive. No drawing here.
// x is forward, y is to starboard, z is up, in the model's units (the bell is 2.3 across).

const TURN = Math.PI * 2;
const TILT = (43 * Math.PI) / 180, PITCH = 0.35; // how far the eye is from straight above, and the bell noses up
const FLAT = Math.cos(TILT), DROP = Math.sin(TILT), CP = Math.cos(PITCH), SP = Math.sin(PITCH);
const SPAN = 3.7; // units across a frame
export const UP = -Math.PI / 2; // how it hangs at rest

const SQUEEZES = 6;
export const MOODS = ["blocked", "done", "working"];
export const SHEETS = {
  jelly: { headings: 64, cols: 4 * SQUEEZES, rows: 16 }, // four headings side by side in a row
  moods: { cols: SQUEEZES, rows: MOODS.length },
};
// What its tentacles, its arms and the sparks it leaves are made of.
export const LIGHT = {
  swim: { skin: "#d86bff", arm: "#ff9bf0", spark: ["#7de8ff", "#ff8df2", "#ffd27a"] },
  blocked: { skin: "#ff8a3d", arm: "#ffc08a", spark: ["#ffb26b"] },
  done: { skin: "#6dffa8", arm: "#c6ffd9", spark: ["#b8ffd0"] },
  working: { skin: "#5cb8ff", arm: "#c4e8ff", spark: ["#a8dcff"] },
};

const level = (squeeze) => Math.max(0, Math.min(SQUEEZES - 1, Math.round(squeeze * (SQUEEZES - 1))));
export function swimming(heading, squeeze) {
  const n = SHEETS.jelly.headings;
  const h = ((Math.round((heading / TURN) * n) % n) + n) % n;
  return { col: (h % 4) * SQUEEZES + level(squeeze), row: Math.floor(h / 4) };
}
export const resting = (mood, squeeze) => ({ col: level(squeeze), row: Math.max(0, MOODS.indexOf(mood)) });

// How hard the bell squeezes through one beat (0..1): a quick push, then a slow opening.
export function squeeze(beat) {
  const b = beat - Math.floor(beat);
  return b < 0.28 ? Math.sin((b / 0.28) * (Math.PI / 2)) : Math.cos(((b - 0.28) / 0.72) * (Math.PI / 2)) ** 2;
}
// How long a beat takes, in seconds: swimming, by how hard it goes; at rest, a beat now and then.
export const stroke = (burn) => 1.15 - 0.68 * burn;
const PAUSE = { blocked: 1.7, done: 2.8 };
export const BEAT = 1.2;
export function breath(t, mood) {
  const u = t % (PAUSE[mood] ?? 4.5);
  return u < BEAT ? u / BEAT : 0;
}

// A point of the model on the map or the screen, relative to its middle; `unit` is the px of one unit.
export function project([x, y, z], heading, unit) {
  const c = Math.cos(heading), s = Math.sin(heading);
  const along = x * CP - z * SP, up = x * SP + z * CP;
  return [(along * c - y * s) * unit, ((along * s + y * c) * FLAT - up * DROP) * unit];
}
// Whether you look into the bell, so what hangs from it is nearer than the bell itself.
export const open = (heading) => Math.sin(heading) * CP * DROP + SP * FLAT < 0;

// How large the frame is drawn at a zoom, and the px of one unit in it.
export function frame(z) {
  const unit = Math.max(15, Math.min(46, z * 38));
  return { size: unit * SPAN, unit };
}

// ---- tentacles ---------------------------------------------------------------

const JOINTS = 10;
export function newTentacles() {
  const all = [];
  for (let i = 0; i < 10; i++) all.push({ kind: "skin", a: ((i + 0.5) / 10) * TURN, long: 2.1 + 0.8 * ((i * 3) % 4) / 3, wide: 0.026, seed: i * 1.7, at: null });
  for (let i = 0; i < 3; i++) all.push({ kind: "arm", a: ((i + 0.25) / 3) * TURN, long: 1.6 + 0.25 * i, wide: 0.07, seed: 9 + i * 2.3, at: null });
  return all;
}

// Moves them on by `dt`. here: { x, y, a }; unit: map px of one unit; clock: seconds of swimming so far.
// Every joint drifts to where it would hang in still water, and is never further from the last than its
// cord allows: so they stream out at speed, sweep round in a turn and settle at rest.
export function drift(tentacles, dt, here, unit, clock, tight) {
  for (const t of tentacles) {
    const arm = t.kind === "arm", cord = (t.long / (JOINTS - 1)) * unit;
    const r0 = arm ? 0.2 : 1.08 * (1 - 0.3 * tight), x0 = arm ? 0.1 : -0.3;
    const cos = Math.cos(t.a), sin = Math.sin(t.a);
    const fresh = !t.at || Math.hypot(t.at[0][0] - here.x, t.at[0][1] - here.y) > 40 * unit;
    if (fresh) t.at = Array.from({ length: JOINTS }, () => [0, 0]);
    for (let i = 0; i < JOINTS; i++) {
      const k = i / (JOINTS - 1);
      const sway = k * (arm ? 0.2 : 0.24), r = r0 * (1 - (arm ? 0.1 : 0.42) * k);
      const wave = clock * 2.6 - k * 6.5 + t.seed;
      const [px, py] = project([x0 - t.long * k * (1 - 0.12 * tight), r * cos + sway * Math.sin(wave), r * sin + sway * Math.cos(wave * 0.8)], here.a, unit);
      const p = t.at[i], tx = here.x + px, ty = here.y + py;
      const pull = fresh || i === 0 ? 1 : 1 - Math.exp(-dt * (13 - 8 * k));
      p[0] += (tx - p[0]) * pull;
      p[1] += (ty - p[1]) * pull;
      if (i) {
        const q = t.at[i - 1], dx = p[0] - q[0], dy = p[1] - q[1], d = Math.sqrt(dx * dx + dy * dy);
        if (d > cord * 1.12) {
          p[0] = q[0] + (dx / d) * cord * 1.12;
          p[1] = q[1] + (dy / d) * cord * 1.12;
        }
      }
    }
  }
}

// The outline of a cord through screen points, `wide` px at its root and drawn out to nothing;
// `frill` ruffles its edges.
export function outline(points, wide, frill = 0) {
  const left = [], right = [], last = points.length - 1;
  for (let i = 0; i <= last; i++) {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(last, i + 1)], [x, y] = points[i];
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.sqrt(dx * dx + dy * dy) || 1;
    const w = wide * (1 - i / last) ** 0.6 + 0.15, l = w * (1 + frill * (i % 2)), r = w * (1 + frill * ((i + 1) % 2));
    left.push([x - (dy / d) * l, y + (dx / d) * l]);
    right.push([x + (dy / d) * r, y - (dx / d) * r]);
  }
  return [...left, ...right.reverse()];
}
