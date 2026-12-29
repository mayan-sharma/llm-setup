// What Shepherd's pieces share: colours, type and the state of the layout.

import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run, settings, window as win } from "herdr";

export const ART = "mods/shepherd/art";
export const UI = "Averia Serif Libre";
export const MONO = "JetBrains Mono";
export const C = {
  grass: "#8bbb52",
  deck: "#20332a",
  plate: "#1d2f26f2",
  tag: "#1d2f26d0",
  line: "#3d5747",
  raised: "#2f4a3c",
  ink: "#fdf6e3",
  soft: "#cdd8c2",
  dim: "#93a893",
  butter: "#ffd66e",
  night: "#14211b",
  working: "#8fd0ff",
  blocked: "#ff8c5a",
  done: "#a4e58c",
  idle: "#aab8a6",
};
export const WORD = { blocked: "NEEDS YOU", done: "DONE", working: "WORKING", idle: "IDLE" };
export const tone = (status) => C[status] ?? C.dim;
export const zoom = () => Number(settings()?.zoom) || 1;

// A control keeps its own presses: the block behind it drags the window, or flies the ship.
export const own = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation());

export const text = (value, colour = C.soft, size = 11.5, font = UI) =>
  div().flex_none().font_family(font).text_size(size).line_height(`${Math.round(size * 1.35)}px`).text_color(colour).child(String(value));

export function icon(program, size, colour) {
  if (!program?.icon) return null;
  return program.tint ? svg(program.icon).size(size).flex_none().text_color(colour) : image(program.icon).w(size).h(size).flex_none();
}

export const dot = (colour, size = 6) => div().flex_none().w(size).h(size).rounded(size / 2).bg(colour);

export function chip(label, colour) {
  return h_flex().flex_none().h(16).px(6).rounded(3).items_center().bg(colour).child(text(label, C.night, 10).font_bold());
}

export function ago(ms, now = Date.now()) {
  if (!ms) return "";
  const m = Math.floor((now - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m`;
  return m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d`;
}

// Docked: the terminal is on screen beside the meadow. Else the meadow has the window, and you run.
function find(node, id) {
  if (node?.id === id) return node;
  for (const c of node?.children ?? []) {
    const hit = find(c, id);
    if (hit) return hit;
  }
  return null;
}
export const docked = () => {
  const node = find(layout(), "shepherd-dock");
  return Boolean(node) && !node.hidden;
};
export const launch = () => run("mod.open", { name: "agent-menu" });

const WIN = { min: "window.minimize", max: "window.maximize", close: "window.close" };
export function windowButtons() {
  const w = win() ?? {};
  if (!w.buttons) return [];
  return Object.keys(WIN).map((name) =>
    own(h_flex())
      .id(`shepherd-win-${name}`)
      .flex_none()
      .w(42)
      .h_full()
      .items_center()
      .justify_center()
      .hover((s) => s.bg(name === "close" ? "#c4412d" : "#ffffff14"))
      .on_click(() => run(WIN[name]))
      .child(svg(`mods/shepherd/win-${name === "max" && w.maximized ? "restore" : name}.svg`).size(10).text_color(C.soft)),
  );
}
