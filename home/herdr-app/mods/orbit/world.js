// Orbit's map: which body is where. No drawing and no Herdr calls, so Node can run it.
//   space -> a star system    agent -> a planet    other terminal -> a rock    helper -> a moon
// A place, once given, is kept (`slots`): people find an agent by where it was.

const TURN = Math.PI * 2;
// How far apart neighbouring suns are, for the widest system on the map.
export const spacingFor = (widest) => Math.max(1000, widest * 2 + 260);
export const ring = (i) => [250 + 150 * i, 3 + 2 * i]; // an orbit's radius, and how many bodies it holds
export const SUNS = ["amber", "white", "red", "gold", "blue"];
const LOOKS = { claude: "claude", codex: "codex", grok: "grok", antigravity: "tide", gemini: "tide" };
const OTHERS = ["moss", "ember", "dune", "rose"];
const URGENCY = { blocked: 4, done: 3, working: 2, idle: 1 };
export const urgency = (status) => URGENCY[status] ?? 0;
export const moreUrgent = (a, b) => (urgency(b) > urgency(a) ? b : a);

// A stable number in 0..1 from a string.
export function hash(text, salt = 0) {
  let h = 2166136261 ^ salt;
  for (const ch of String(text)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

export function systemPlace(slot, spacing) {
  // a sunflower: every neighbour about as far as the next, however many there are
  const r = spacing * Math.sqrt(slot);
  const a = slot * 2.399963 - 0.5;
  return slot ? { x: r * Math.cos(a), y: r * Math.sin(a) } : { x: 0, y: 0 };
}

export function bodyPlace(slot, seed, jitter) {
  let i = 0, at = slot;
  while (at >= ring(i)[1]) at -= ring(i++)[1];
  const [r, n] = ring(i);
  const a = seed * TURN + i * 0.9 + (at / n) * TURN + (jitter - 0.5) * 0.3;
  return { r, x: r * Math.cos(a), y: r * Math.sin(a) };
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

export function look(program, key) {
  const mine = LOOKS[String(program?.key ?? "").split("-")[0]];
  return `${mine ?? OTHERS[Math.floor(hash(program?.key ?? key, 5) * OTHERS.length)]}-${hash(key, 9) < 0.5 ? 0 : 1}`;
}

// Helpers: live terminals without a pane, under the pane whose agent (or whose agent's helper) started them.
function helpersOf(terminals, homes) {
  const byAddress = new Map(terminals.map((t) => [t.address, t]));
  const out = new Map();
  for (const t of terminals) {
    if (!t.parent || homes.has(t.address) || (t.state && t.state !== "live")) continue;
    let up = t.parent;
    for (let hops = 0; up && !homes.has(up) && hops < 16; hops++) up = byAddress.get(up)?.parent;
    if (!homes.has(up)) continue;
    const s = t.status === "error" ? "blocked" : t.status === "done" ? "idle" : (t.status ?? null);
    if (!out.has(up)) out.set(up, []);
    out.get(up).push({ address: t.address, name: t.name || t.program?.name || t.address, status: s });
  }
  return out;
}

// slots: { systems: {spaceId: slot}, bodies: {spaceId: {paneId: slot}} }, changed in place.
export function build({ spaces, panes, agents, terminals }, slots) {
  slots.systems ??= {};
  slots.bodies ??= {};
  let moved = assign(slots.systems, spaces.map((s) => s.id));
  for (const id of Object.keys(slots.bodies)) if (!(id in slots.systems)) delete slots.bodies[id];

  const since = new Map(agents.map((a) => [a.pane, a.since]));
  const shown = panes.filter((p) => p.terminal);
  const helpers = helpersOf(terminals ?? [], new Set(shown.map((p) => p.terminal)));
  const systems = [], bodies = [], members = new Map();
  let widest = 0;
  for (const s of spaces) {
    const mine = s.tabs.filter((t) => !t.settled).flatMap((tab) => shown.filter((p) => p.tab === tab.id).map((pane) => ({ tab, pane })));
    moved = assign((slots.bodies[s.id] ??= {}), mine.map(({ pane }) => pane.pane)) || moved;
    members.set(s.id, mine);
    for (const slot of Object.values(slots.bodies[s.id])) widest = Math.max(widest, bodyPlace(slot, 0, 0.5).r);
  }
  const spacing = spacingFor(widest);
  for (const s of spaces) {
    const place = systemPlace(slots.systems[s.id], spacing);
    const seed = hash(s.id);
    const mine = members.get(s.id);
    const system = { id: s.id, name: s.name, active: s.active, machine: s.machine ?? null, ...place, sun: SUNS[Math.floor(hash(s.id, 3) * SUNS.length)], status: null, rings: [], bodies: [] };
    for (const { tab, pane } of mine) {
      const agent = isAgent(pane);
      const at = bodyPlace(slots.bodies[s.id][pane.pane], seed, hash(pane.pane));
      const moons = helpers.get(pane.terminal) ?? [];
      const body = {
        key: pane.pane, terminal: pane.terminal, tab: tab.id, space: s.id, system: s.name, machine: system.machine,
        name: label(pane, tab), agent, program: pane.program ?? null, folder: pane.cwd, branch: pane.branch,
        status: agent ? (pane.status ?? "idle") : null, since: since.get(pane.pane) ?? null, focused: Boolean(pane.focused), moons,
        x: place.x + at.x, y: place.y + at.y, orbit: at.r,
        r: agent ? 42 + Math.round(hash(pane.pane, 7) * 12) : 17,
        look: agent ? look(pane.program, pane.pane) : `rock-${Math.floor(hash(pane.pane, 2) * 3)}`,
        sunward: Math.atan2(-at.y, -at.x),
      };
      // what this body asks of you: its own state, or a helper that is stuck
      body.alert = moons.some((m) => m.status === "blocked") ? moreUrgent(body.status, "blocked") : body.status;
      system.status = moreUrgent(system.status, body.alert);
      if (!system.rings.includes(at.r)) system.rings.push(at.r);
      system.bodies.push(body);
      bodies.push(body);
    }
    systems.push(system);
  }
  return { systems, bodies, moved, spacing };
}

export function bounds(world, pad = 330) {
  if (!world.systems.length) return { x: 0, y: 0, w: 1600, h: 1000 };
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of world.systems) {
    const reach = Math.max(150, ...s.rings) + pad - 150;
    l = Math.min(l, s.x - reach);
    r = Math.max(r, s.x + reach);
    t = Math.min(t, s.y - reach);
    b = Math.max(b, s.y + reach);
  }
  return { x: (l + r) / 2, y: (t + b) / 2, w: r - l, h: b - t };
}

// What a visit has seen of a body: when it changes, the body is news again.
export const news = (b) => `${b.key} ${b.alert} ${b.since}`;

// The next agent to visit. With `want`, round the ones in that state. Else whoever needs you or has
// finished and was not visited since (`seen` holds news()), the most urgent first, then the nearest
// to `here`; when there is none, round all of them.
export function nextBody(world, here, current, want = null, seen = new Set()) {
  const list = world.bodies.filter((b) => b.agent && (!want || b.alert === want));
  if (!list.length) return null;
  const away = (b) => Math.hypot(b.x - here.x, b.y - here.y);
  const first = (l) => l.reduce((a, b) => (urgency(b.alert) - urgency(a.alert) || away(a) - away(b)) > 0 ? b : a);
  const fresh = want ? [] : list.filter((b) => urgency(b.alert) >= 3 && b.key !== current && !seen.has(news(b)));
  if (fresh.length) return first(fresh);
  const at = list.findIndex((b) => b.key === current);
  return at < 0 ? first(list) : list[(at + 1) % list.length];
}
