// Shepherd's meadow: which sheep is where, and how it gets there. No drawing and no Herdr
// calls, so Node can run it.
//   space -> a fenced pasture    agent -> a sheep    other terminal -> a hay bale    helper -> a lamb
// Working sheep graze, idle ones sleep, one that has finished waits at the gate, and one that
// needs you has strayed outside the fence. A place, once given, is kept (`slots`).

export const FLAT = Math.cos((43 * Math.PI) / 180); // lengths up the screen look this much shorter (art/flock.py)
export const UNIT = 74; // map px of one unit of the models
const TURN = Math.PI * 2;
const GATE = Math.PI / 2; // the gate faces the viewer
const URGENCY = { blocked: 4, done: 3, working: 2, idle: 1 };
export const urgency = (status) => URGENCY[status] ?? 0;
export const moreUrgent = (a, b) => (urgency(b) > urgency(a) ? b : a);

// ---- the pictures ------------------------------------------------------------

export const SHEEP = { poses: ["stand", "graze1", "graze2", "walk1", "walk2", "walk3", "walk4", "sleep", "bleat", "happy"], headings: 16, span: 2.4, up: 0.5 };
export const DOG = { poses: ["run0", "run1", "run2", "run3", "run4", "run5", "stand", "sit1", "sit2", "bark"], headings: 32, span: 2.9, up: 0.5 };
// The cell of a sheet for a pose and a heading: [column, row]. Sixteen headings lie side by side.
export function cell(kind, pose, heading) {
  const n = kind.headings, h = ((Math.round((heading / TURN) * n) % n) + n) % n;
  return [h % 16, Math.max(0, kind.poses.indexOf(pose)) + Math.floor(h / 16) * kind.poses.length];
}
const WOOLS = { claude: "cream", codex: "mist", grok: "coal", antigravity: "rose", gemini: "rose" };
const OTHERS = ["moss", "rose", "mist"];
export const wool = (program) => WOOLS[String(program?.key ?? "").split("-")[0]] ?? OTHERS[Math.floor(hash(program?.key ?? "", 5) * OTHERS.length)];

// ---- places ------------------------------------------------------------------

// A stable number in 0..1 from a string.
export function hash(text, salt = 0) {
  let h = 2166136261 ^ salt;
  for (const ch of String(text)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

// The fence for so many: its picture, its radius and how many places it has.
export const DRAWN = { s: 230, m: 320, l: 430 }; // the radius art/flock.py drew each with
const SIZES = [["s", 280, 4], ["m", 395, 9], ["l", 520, 16]];
export function fence(n) {
  const [size, r, places] = SIZES.find(([, , most]) => n <= most) ?? SIZES[2];
  const grow = n > places ? Math.sqrt(n / places) : 1;
  return { size, r: r * grow, places: Math.max(places, n) };
}
export const STRAY = 215; // how far past the fence a stray stands

const spiral = (slot, r, from = -0.5) => {
  const a = slot * 2.399963 + from;
  return { x: r * Math.cos(a), y: r * Math.sin(a) };
};
export const pasturePlace = (slot, spacing) => {
  const p = slot ? spiral(slot, spacing * Math.sqrt(slot), -2.5) : // the second to the right of the first, as a window is wide
    { x: 0, y: 0 };
  return { x: p.x, y: p.y * 0.9 };
};
// A place inside the fence, evenly spread.
export function homePlace(slot, { r, places }) {
  const p = spiral(slot, r * 0.76 * Math.sqrt((slot + 0.5) / places));
  return { x: p.x, y: p.y * FLAT };
}

// Gives every key a slot: its old one, else the lowest free. True when `held` changed.
export function assign(held, keys) {
  const wanted = new Set(keys);
  let changed = false;
  for (const key of Object.keys(held)) if (!wanted.has(key)) {
    delete held[key];
    changed = true;
  }
  const taken = new Set(Object.values(held));
  for (const key of keys) {
    if (key in held) continue;
    let slot = 0;
    while (taken.has(slot)) slot++;
    taken.add(slot);
    held[key] = slot;
    changed = true;
  }
  return changed;
}

// ---- names -------------------------------------------------------------------

// What an agent puts before its title (a spinner, a status glyph) goes; a path keeps its ~ or /.
const clean = (s) => String(s ?? "").replace(/^[^\p{L}\p{N}~/([{"']+/u, "").trim();
const isPath = (s) => /^([~/]|[A-Za-z]:[\\/])/.test(s);
export function label(pane, tab) {
  if (pane.name) return pane.name;
  if (tab.named) return tab.name;
  const title = clean(pane.title);
  if (title && !isPath(title) && title !== pane.terminal && !/\.exe$/i.test(title)) return title;
  return pane.program?.name || `tab ${tab.index}`;
}
export const isAgent = (pane) => Boolean(pane.program?.agent || pane.status);

// Helpers: live terminals without a pane, under the pane whose agent (or whose agent's helper) started them.
function helpersOf(terminals, homes) {
  const byAddress = new Map(terminals.map((t) => [t.address, t]));
  const out = new Map();
  for (const t of terminals) {
    if (!t.parent || homes.has(t.address) || (t.state && t.state !== "live")) continue;
    let up = t.parent;
    for (let hops = 0; up && !homes.has(up) && hops < 16; hops++) up = byAddress.get(up)?.parent;
    if (!homes.has(up)) continue;
    const status = t.status === "error" ? "blocked" : t.status === "done" ? "idle" : (t.status ?? null);
    if (!out.has(up)) out.set(up, []);
    out.get(up).push({ address: t.address, status });
  }
  return out;
}

// ---- the meadow --------------------------------------------------------------

// slots: { pastures: {spaceId: slot}, sheep: {spaceId: {paneId: slot}} }, changed in place.
export function build({ spaces, panes, agents, terminals }, slots) {
  slots.pastures ??= {};
  slots.sheep ??= {};
  let moved = assign(slots.pastures, spaces.map((s) => s.id));
  for (const id of Object.keys(slots.sheep)) if (!(id in slots.pastures)) delete slots.sheep[id];
  const since = new Map(agents.map((a) => [a.pane, a.since]));
  const shown = panes.filter((p) => p.terminal);
  const helpers = helpersOf(terminals ?? [], new Set(shown.map((p) => p.terminal)));

  const plan = spaces.map((s) => {
    const mine = s.tabs.filter((t) => !t.settled).flatMap((tab) => shown.filter((p) => p.tab === tab.id).map((pane) => ({ tab, pane })));
    const held = (slots.sheep[s.id] ??= {});
    moved = assign(held, mine.map(({ pane }) => pane.pane)) || moved;
    return { s, mine, held, fence: fence(Math.max(0, ...Object.values(held)) + 1) };
  });
  const widest = Math.max(280, ...plan.map((p) => p.fence.r));
  const spacing = 2 * widest + 2 * STRAY + 240;

  const pastures = [], sheep = [];
  for (const { s, mine, held, fence: f } of plan) {
    const at = pasturePlace(slots.pastures[s.id], spacing);
    const pasture = { id: s.id, name: s.name, active: s.active, machine: s.machine ?? null, ...at, ...f, status: null, sheep: [] };
    for (const { tab, pane } of mine) {
      const agent = isAgent(pane), lambs = helpers.get(pane.terminal) ?? [];
      const home = homePlace(held[pane.pane], f);
      const status = agent ? (pane.status ?? "idle") : null;
      const one = {
        key: pane.pane, terminal: pane.terminal, space: s.id, pasture, place: s.name,
        name: label(pane, tab), agent, program: pane.program ?? null, folder: pane.cwd, branch: pane.branch,
        status, alert: lambs.some((l) => l.status === "blocked") ? moreUrgent(status, "blocked") : status,
        since: since.get(pane.pane) ?? null, lambs, wool: agent ? wool(pane.program) : null,
        home: { x: at.x + home.x, y: at.y + home.y },
      };
      pasture.status = moreUrgent(pasture.status, one.alert);
      pasture.sheep.push(one);
      sheep.push(one);
    }
    // the queue at the gate, and the strays round the far side, each in the order of their places
    const byPlace = (l) => l.sort((a, b) => held[a.key] - held[b.key]);
    const queue = byPlace(pasture.sheep.filter((b) => b.alert === "done")), lost = byPlace(pasture.sheep.filter((b) => b.alert === "blocked"));
    for (const b of pasture.sheep) b.spot = b.home;
    queue.forEach((b, i) => {
      const row = Math.floor(i / 4), across = Math.min(4, queue.length - row * 4);
      b.spot = { x: at.x + ((i % 4) - (across - 1) / 2) * 118, y: at.y + f.r * FLAT + 78 + row * 92 };
    });
    // on the sides first, where the names have room, then over the top
    const angles = [-0.35, Math.PI + 0.35, -1.05, Math.PI + 1.05, -Math.PI / 2, 0.2, Math.PI - 0.2];
    const flip = hash(s.id, 4) < 0.5;
    lost.forEach((b, i) => {
      const a = angles[i % angles.length], r = f.r + STRAY + Math.floor(i / angles.length) * 110;
      b.spot = { x: at.x + r * Math.cos(a) * (flip ? -1 : 1), y: at.y + r * Math.sin(a) * FLAT };
    });
    pastures.push(pasture);
  }
  return { pastures, sheep, moved, spacing };
}

export function bounds(world) {
  if (!world.pastures.length) return { x: 0, y: 0, w: 1600, h: 1000 };
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of world.pastures) {
    const reach = p.r + STRAY + 90;
    l = Math.min(l, p.x - reach);
    r = Math.max(r, p.x + reach);
    t = Math.min(t, p.y - reach * FLAT);
    b = Math.max(b, p.y + reach * FLAT);
  }
  return { x: (l + r) / 2, y: (t + b) / 2, w: r - l, h: b - t };
}

// ---- walking -----------------------------------------------------------------

// Where a point is about a pasture as if seen from right above: its angle, and its distance in radii.
export function about(p, { x, y }) {
  const dx = x - p.x, dy = (y - p.y) / FLAT;
  return { a: Math.atan2(dy, dx), d: Math.hypot(dx, dy) / p.r };
}
const round = (p, a, r) => ({ x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r * FLAT });
const wrap = (a) => ((((a + Math.PI) % TURN) + TURN) % TURN) - Math.PI;

// The way from one spot to another that goes through the gate and round the fence, never over it.
export function route(p, from, to) {
  const a = about(p, from), b = about(p, to);
  const out = [], inside = a.d < 1;
  const [door, step] = [round(p, GATE, p.r - 45), round(p, GATE, p.r + 62)];
  if (inside && b.d < 1) return [to];
  let at = a.a;
  if (inside) {
    out.push(door, step);
    at = GATE;
  }
  const goal = b.d < 1 ? GATE : b.a;
  const turn = wrap(goal - at), n = Math.ceil(Math.abs(turn) / 0.45);
  for (let i = 1; i < n; i++) out.push(round(p, at + (turn * i) / n, p.r + 110));
  if (b.d < 1) out.push(step, door);
  out.push(to);
  return out;
}

const WALK = 95, TROT = 260;
// Moves one sheep along; `m` is what the meadow remembers of it: { x, y, a, path, gone }.
export function amble(m, b, dt) {
  const last = m.path?.[m.path.length - 1] ?? m;
  if (Math.hypot(last.x - b.spot.x - (m.dx ?? 0), last.y - b.spot.y - (m.dy ?? 0)) > 2) {
    const strolling = m.at === `${b.spot.x} ${b.spot.y}`; // only its own wandering changed
    m.at = `${b.spot.x} ${b.spot.y}`;
    if (!strolling) m.dx = m.dy = 0;
    m.path = route(b.pasture, m, { x: b.spot.x + (m.dx ?? 0), y: b.spot.y + (m.dy ?? 0) });
    m.fast = !strolling;
  }
  let left = (m.fast ? TROT : WALK) * dt;
  while (m.path?.length && left > 0) {
    const to = m.path[0], dx = to.x - m.x, dy = to.y - m.y, d = Math.hypot(dx, dy);
    if (d > 1) {
      const want = Math.atan2(dy / FLAT, dx);
      m.a = wrap(m.a + wrap(want - m.a) * Math.min(1, dt * 9));
    }
    if (d <= left) {
      [m.x, m.y] = [to.x, to.y];
      m.path.shift();
      left -= d;
    } else {
      m.x += (dx / d) * left;
      m.y += (dy / d) * left;
      left = 0;
    }
    m.gone = (m.gone ?? 0) + dt;
  }
  if (!m.path?.length) m.path = null;
  return Boolean(m.path);
}

// A sheep that is let graze takes a few steps now and then, never near the fence.
export function stroll(m, b, random = Math.random) {
  const a = random() * TURN, r = 18 + random() * 26;
  const to = { x: b.spot.x + Math.cos(a) * r, y: b.spot.y + Math.sin(a) * r * FLAT };
  if (about(b.pasture, to).d > 0.86) return false;
  [m.dx, m.dy] = [to.x - b.spot.x, to.y - b.spot.y];
  return true;
}

// ---- visits ------------------------------------------------------------------

// What a visit has seen of a sheep: when it changes, the sheep is news again.
export const news = (b) => `${b.key} ${b.alert} ${b.since}`;

// The next agent to visit. With `want`, round the ones in that state. Else whoever needs you or has
// finished and was not visited since, the most urgent first, then the nearest; else round all of them.
export function nextSheep(world, here, current, want = null, seen = new Set()) {
  const list = world.sheep.filter((b) => b.agent && (!want || b.alert === want));
  if (!list.length) return null;
  const away = (b) => Math.hypot(b.spot.x - here.x, b.spot.y - here.y);
  const first = (l) => l.reduce((a, b) => (urgency(b.alert) - urgency(a.alert) || away(a) - away(b)) > 0 ? b : a);
  const fresh = want ? [] : list.filter((b) => urgency(b.alert) >= 3 && b.key !== current && !seen.has(news(b)));
  if (fresh.length) return first(fresh);
  const at = list.findIndex((b) => b.key === current);
  return at < 0 ? first(list) : list[(at + 1) % list.length];
}

// The day's tally: who strayed and when, and how long each took to come home.
// tally: { day, lost: {key: since}, home: [ms, ...] }, changed in place. Returns the sheep just brought home.
export function count(tally, sheep, now = Date.now()) {
  const day = new Date(now).toDateString();
  if (tally.day !== day) Object.assign(tally, { day, home: [] });
  tally.lost ??= {};
  const back = [], here = new Set();
  for (const b of sheep) {
    here.add(b.key);
    if (b.alert === "blocked") tally.lost[b.key] ??= b.since ?? now;
    else if (b.key in tally.lost) {
      tally.home.push(Math.max(0, now - tally.lost[b.key]));
      delete tally.lost[b.key];
      back.push(b);
    }
  }
  for (const key of Object.keys(tally.lost)) if (!here.has(key)) delete tally.lost[key]; // closed, not helped
  return back;
}
export function median(list) {
  if (!list?.length) return null;
  const l = [...list].sort((a, b) => a - b), m = l.length >> 1;
  return l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2;
}
