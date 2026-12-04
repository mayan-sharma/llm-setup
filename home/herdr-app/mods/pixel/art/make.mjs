// Paints the Pixel layout's art as raw RGBA; export.sh turns it into PNGs.
//   node make.mjs <out dir>
// sky   504x317 art px: a dithered dusk, stars, two far ridges (the layout background)
// camp  91x66 art px: the rail's foot. Moon, pines, a tent and the herder by the fire.
//       main.js draws what moves or answers a click: the flames at FIRE, the sheep, the lantern.
// pond  the same foot by a pond: the moon where the camp has it, a far shore, water, lily
//       pads and a jetty. main.js draws the frog, the fish, ripples and fireflies.
import { writeFileSync } from "node:fs";

const out = process.argv[2] ?? ".";
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255];

function canvas(w, h) {
  const px = new Uint8Array(w * h * 4);
  const set = (x, y, c) => {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    px.set(typeof c === "string" ? hex(c) : c, (y * w + x) * 4);
  };
  const rect = (x, y, rw, rh, c) => {
    for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) set(x + i, y + j, c);
  };
  // rows of characters; `key` maps a character to a colour, anything else is skipped
  const stamp = (x, y, rows, key) => rows.forEach((row, j) => [...row].forEach((ch, i) => key[ch] && set(x + i, y + j, key[ch])));
  const save = (name) => {
    writeFileSync(`${out}/${name}.rgba`, px);
    console.log(`${name} ${w} ${h}`);
  };
  return { w, h, set, rect, stamp, save };
}

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

// ---- sky --------------------------------------------------------------------

{
  const W = 504, H = 317;
  const c = canvas(W, H);
  const ramp = ["#0d0e18", "#11121e", "#151726", "#1a1c2c", "#1f2238", "#252947", "#2c2d56", "#382c5e", "#482b60", "#5d275d"];
  for (let y = 0; y < H; y++) {
    const t = Math.pow(y / (H - 1), 2.1) * (ramp.length - 1);
    for (let x = 0; x < W; x++) {
      const i = Math.min(ramp.length - 1, Math.floor(t + (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16));
      c.set(x, y, ramp[i]);
    }
  }
  const r = rng(7);
  const tones = ["#333c57", "#566c86", "#566c86", "#94b0c2", "#94b0c2", "#f4f4f4"];
  for (let i = 0; i < 330; i++) {
    const x = Math.floor(r() * W), y = Math.floor(Math.pow(r(), 1.25) * H * 0.84);
    // the rail's list sits over the top left: only faint stars there, or they read as punctuation
    const quiet = x < 98 && y < 222;
    if (quiet && i % 3) continue;
    c.set(x, y, quiet ? "#252947" : tones[Math.floor(r() * tones.length)]);
  }
  for (let i = 0; i < 16; i++) {
    const x = 4 + Math.floor(r() * (W - 8)), y = 4 + Math.floor(r() * H * 0.62);
    if (x < 100 && y < 224) continue;
    c.set(x, y, "#f4f4f4");
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) c.set(x + dx, y + dy, i % 4 === 0 ? "#73eff7" : "#94b0c2");
  }
  const ridge = (base, amp, colour, edge, seed) => {
    const q = rng(seed);
    const a = q() * 6, b = q() * 6, d = q() * 6;
    let step = 0;
    for (let x = 0; x < W; x++) {
      if (x % 3 === 0) step = Math.round((q() - 0.5) * 3);
      const top = Math.round(base - amp * (0.55 * Math.sin(x / 47 + a) + 0.3 * Math.sin(x / 19 + b) + 0.15 * Math.sin(x / 7 + d)) + step);
      for (let y = top; y < H; y++) c.set(x, y, y === top ? edge : colour);
    }
  };
  ridge(H - 34, 20, "#2a2350", "#3a2c62", 3);
  ridge(H - 15, 11, "#141523", "#1f2238", 11);
  c.save("sky");
}

// The moon sits in the same place in every scene: main.js puts the scene switch on it.
function moon(c) {
  const mx = 75, my = 11, mr = 7;
  for (let y = -mr; y <= mr; y++)
    for (let x = -mr; x <= mr; x++) {
      if (x * x + y * y > mr * mr + 2) continue;
      const shade = (x - 4) * (x - 4) + (y + 3) * (y + 3) > 84;
      c.set(mx + x, my + y, shade ? "#94b0c2" : "#f4f4f4");
    }
  for (const [x, y] of [[-3, -2], [-2, -2], [-3, -1], [1, 2], [2, 2], [-1, 4], [3, -3]]) c.set(mx + x, my + y, "#94b0c2");
}

// ---- camp -------------------------------------------------------------------

{
  const W = 91, H = 66;
  const c = canvas(W, H);
  const INK = "#0b0c15", EDGE = "#191b2b";
  const FIRE = 59;
  const ground = (x) => 40 - Math.round(2 * Math.sin((x - 10) / 26));

  moon(c);

  // pines: silhouettes, with a little firelight on the side that faces it
  const pine = (cx, height, lit) => {
    const gy = ground(cx);
    c.rect(cx, gy - 2, 1, 2, INK);
    for (let r = 0; r < height; r++) {
      const hw = Math.floor(Math.floor(r / 4) * 1.25) + (r % 4);
      const y = gy - 2 - height + r;
      c.rect(cx - hw, y, hw * 2 + 1, 1, INK);
      if (lit && hw > 0 && r % 2 === 1) c.set(cx + (lit > 0 ? hw : -hw), y, "#3a2c62");
    }
  };
  pine(7, 27, 1);
  pine(17, 18, 1);
  pine(86, 16, -1);

  // ground, lit from the fire
  for (let x = 0; x < W; x++) {
    const g = ground(x);
    for (let y = g; y < H; y++) c.set(x, y, y === g ? EDGE : INK);
    const d = Math.abs(x - FIRE);
    if (d <= 3) c.set(x, g, "#ef7d57");
    else if (d <= 7) c.set(x, g, "#b13e53");
    else if (d <= 13) c.set(x, g, d % 2 ? "#5d275d" : "#3a2c62");
    if (d <= 5 && (x + g) % 2 === 0) c.set(x, g + 1, "#5d275d");
  }

  // tent
  {
    const tx = 35, base = ground(35) - 1;
    for (let r = 0; r < 10; r++) {
      const hw = Math.ceil(r * 0.9);
      const y = base - 9 + r;
      for (let x = -hw; x <= hw; x++) c.set(tx + x, y, x < 0 ? "#252947" : "#482b60");
      c.set(tx + hw, y, "#b13e53");
      c.set(tx - hw, y, "#333c57");
      if (r >= 4) c.set(tx, y, INK);
      if (r >= 7) c.rect(tx - 1, y, 3, 1, INK);
    }
    c.set(tx, base - 10, "#566c86");
  }

  // the herder, sitting by the fire with a crook
  c.stamp(47, ground(51) - 10, [".ss......", "s..s.....", "s...hhh..", "s..hhhhh.", "s...ff...", "s..cccc..", "s..cccco.", "s.ccccco.", "s.cccccck", "s.kkkkkkk"], {
    s: "#566c86", h: "#94b0c2", f: "#ffcd75", c: "#3b5dc9", o: "#ef7d57", k: "#29366f",
  });

  // logs
  c.stamp(FIRE - 3, ground(FIRE) - 1, ["b.....b", ".bbbbb."], { b: "#482b60" });

  c.save("camp");
}

// ---- pond -------------------------------------------------------------------

{
  const W = 91, H = 66;
  const c = canvas(W, H);
  const INK = "#0b0c15", EDGE = "#191b2b";
  const SHORE = 27, BANK = 41; // the water lies between them
  const PADS = [[20, 33], [38, 37], [56, 32]]; // the frog's; main.js has the same list

  moon(c);

  // the far shore: a low line of trees, and three pines standing out of it
  const r = rng(23);
  let h = 3;
  for (let x = 0; x < W; x++) {
    if (x % 2 === 0) h = Math.max(2, Math.min(6, h + Math.round((r() - 0.5) * 3)));
    c.rect(x, SHORE - h, 1, h, INK);
  }
  const pine = (cx, height) => {
    for (let i = 0; i < height; i++) {
      const hw = Math.floor(Math.floor(i / 4) * 1.25) + (i % 4);
      c.rect(cx - hw, SHORE - height + i, hw * 2 + 1, 1, INK);
    }
  };
  pine(6, 21);
  pine(15, 14);
  pine(44, 10);

  // water: the sky's dusk near the far shore, darkening toward the bank
  for (let y = SHORE; y < BANK + 2; y++) {
    const t = ((y - SHORE) / (BANK - SHORE)) * 2; // runs on under the bank's uneven edge
    for (let x = 0; x < W; x++) {
      const i = Math.min(2, Math.floor(t + (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16));
      c.set(x, y, ["#252947", "#1a1c2c", "#141523"][i]);
    }
  }
  for (let i = 0; i < 14; i++) {
    const x = Math.floor(r() * W), y = SHORE + 2 + Math.floor(r() * (BANK - SHORE - 3));
    c.rect(x, y, 2 + Math.floor(r() * 4), 1, "#29366f");
  }
  // the moon's path on it
  for (let y = SHORE + 1, n = 0; y < BANK - 1; y += 2, n++) {
    const w = [6, 4, 7, 3, 5, 2][n % 6];
    c.rect(75 - (w >> 1) + (n % 2 ? 1 : -1), y, w, 1, n < 2 ? "#94b0c2" : "#566c86");
  }

  // lily pads, and a small one in flower
  for (const [x, y] of PADS) {
    c.rect(x + 1, y, 5, 1, "#38b764");
    c.rect(x, y + 1, 7, 1, "#257179");
    c.set(x + 3, y, "#257179");
  }
  c.rect(67, 37, 4, 1, "#257179");
  c.set(69, 36, "#f4f4f4");
  c.set(70, 36, "#b13e53");

  // the near bank, with grass standing against the water
  for (let x = 0; x < W; x++) {
    const g = BANK + Math.round(Math.sin(x / 9));
    for (let y = g; y < H; y++) c.set(x, y, y === g ? EDGE : INK);
    const tall = r();
    if (tall < 0.4) c.set(x, g - 1, INK);
    if (tall < 0.14) c.set(x, g - 2, INK);
  }

  // a jetty from the left
  c.rect(0, BANK - 4, 17, 1, "#5d275d");
  c.rect(0, BANK - 3, 17, 1, "#482b60");
  for (const x of [5, 14]) c.rect(x, BANK - 2, 1, 4, "#333c57");

  // cattails at the right
  for (const [x, top] of [[81, 27], [84, 23], [88, 29]]) {
    c.rect(x, top, 1, BANK + 2 - top, "#333c57");
    c.rect(x, top, 1, 4, "#5d275d");
    c.set(x, top - 1, "#333c57");
  }

  c.save("pond");
}
