// Plan limits of the LLM services on this machine, for the rail's gauges. Prints
//   [{ name: "CODEX", windows: [{ name: "5H", used: 3, resets: ms | null, at: ms }] }]
// `used` is a percentage and `at` is when the service said so. A service that is not
// installed, not signed in, or not answering is left out. To add one, write a function
// that returns its windows and list it in SERVICES.
import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const home = (...parts) => path.join(os.homedir(), ...parts);
const ms = (t) => (typeof t === "number" ? t * 1000 : Date.parse(t) || null);
const span = (minutes) => (minutes >= 1440 ? `${Math.round(minutes / 1440)}D` : `${Math.round(minutes / 60)}H`);

function json(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// Claude Code: the file its status line saves, and its own cache, which also holds a weekly
// limit kept for one model (named here by that model). The newer reading of a window wins.
function claude() {
  const LIMITS = { five_hour: "5H", seven_day: "7D", seven_day_opus: "OP", seven_day_sonnet: "SN" };
  const file = home(".claude", "usage-limits.json");
  const at = existsSync(file) ? statSync(file).mtimeMs : 0;
  const sent = Object.entries(json(file)?.limits ?? {}).map(([key, v]) => ({
    name: LIMITS[key] ?? key.slice(0, 2).toUpperCase(),
    used: v?.used_percentage,
    resets: ms(v?.resets_at),
    at,
  }));
  const cache = json(home(".claude.json"))?.cachedUsageUtilization;
  const list = cache?.utilization?.limits;
  const cached = (Array.isArray(list) ? list : []).map((l) => ({
    name: l.kind === "weekly_all" ? "7D" : l.group !== "weekly" ? "5H" : String(l.scope?.model?.display_name ?? l.kind ?? "").slice(0, 2).toUpperCase(),
    used: l.percent,
    resets: ms(l.resets_at),
    at: cache.fetchedAtMs ?? 0,
  }));
  const now = Date.now();
  const best = new Map();
  for (const w of [...sent, ...cached]) {
    if (!Number.isFinite(w.used) || (w.resets && w.resets <= now)) continue;
    if (!best.has(w.name) || best.get(w.name).at < w.at) best.set(w.name, w);
  }
  const order = ["5H", "7D"];
  const rank = (w) => (order.includes(w.name) ? order.indexOf(w.name) : order.length);
  return [...best.values()].sort((a, b) => rank(a) - rank(b));
}

// Codex: asked live, through the app server its own editors use. No model is called.
function codex() {
  if (!existsSync(home(".codex"))) return [];
  return new Promise((resolve) => {
    // a shell, since on Windows `codex` is a .cmd
    const child = spawn("codex app-server", { shell: true, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    const finish = (windows) => {
      clearTimeout(timer);
      child.stdin.end(); // the server quits when its input closes
      resolve(windows);
    };
    const timer = setTimeout(() => finish([]), 15000);
    child.on("error", () => finish([]));
    child.on("exit", () => finish([]));
    child.stdin.on("error", () => {});
    let buffer = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id === 1) {
          send({ method: "initialized" });
          send({ id: 2, method: "account/rateLimits/read" });
        } else if (message.id === 2) {
          const limits = message.result?.rateLimits;
          finish(
            [limits?.primary, limits?.secondary]
              .filter(Boolean)
              .map((w) => ({ name: span(w.windowDurationMins), used: w.usedPercent, resets: w.resetsAt ? ms(w.resetsAt) : null, at: Date.now() })),
          );
        }
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "herdr-pixel", version: "1" } } });
  });
}

// Grok: `grok usage` does not answer outside its background service, so this is the last
// reading Grok itself logged. It is as old as Grok's last look at its billing.
function grok() {
  const lines = readFileSync(home(".grok", "logs", "unified.jsonl"), "utf8").split("\n");
  const line = lines.findLast((l) => l.includes('"billing: fetched credits config"') && l.includes("creditUsagePercent"));
  if (!line) return [];
  const { ts, ctx } = JSON.parse(line);
  const { start, end } = ctx.config.currentPeriod ?? {};
  const minutes = (Date.parse(end) - Date.parse(start)) / 60000;
  return [{ name: minutes ? span(minutes) : "7D", used: ctx.config.creditUsagePercent, resets: ms(end), at: Date.parse(ts) }];
}

// Antigravity: its CLI asks Google for the account's quota. No model is called. Only the Gemini
// models' windows are shown; a paid plan may list other makers' models as a group of their own.
function antigravity() {
  if (!existsSync(home(".gemini", "antigravity-cli"))) return [];
  // where its installer puts it, since an app opened before the install has an older PATH
  const installed = process.platform === "win32" ? path.join(process.env.LOCALAPPDATA ?? "", "agy", "bin", "agy.exe") : home(".local", "bin", "agy");
  return new Promise((resolve) => {
    const child = execFile(existsSync(installed) ? installed : "agy", ["usage", "--json"], { timeout: 20000, windowsHide: true }, (error, stdout) => {
      if (error) return resolve([]);
      try {
        const buckets = JSON.parse(stdout).command.data.groups.flatMap((g) => g.buckets).filter((b) => b.id.startsWith("gemini-"));
        const windows = buckets.map((b) => ({
          name: b.window === "weekly" ? "7D" : b.window.toUpperCase(),
          used: (1 - b.remaining_fraction) * 100,
          resets: ms(b.reset_time),
          at: Date.now(),
        }));
        resolve(windows.sort((a, b) => a.name.localeCompare(b.name))); // 5H, then 7D
      } catch {
        resolve([]);
      }
    });
    child.stdin?.end();
  });
}

const SERVICES = { CLAUDE: claude, CODEX: codex, GROK: grok, AGY: antigravity };

const now = Date.now();
const all = await Promise.all(
  Object.entries(SERVICES).map(async ([name, read]) => {
    const windows = await Promise.resolve().then(read).catch(() => []);
    return { name, windows: windows.filter((w) => Number.isFinite(w.used) && !(w.resets && w.resets <= now)).map((w) => ({ ...w, used: Math.round(w.used) })) };
  }),
);
console.log(JSON.stringify(all.filter((s) => s.windows.length)));
