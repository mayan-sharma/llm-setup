// What Orbit's pieces share: colours, type and the state of the layout.

import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run, settings, window as win } from "herdr";

export const ART = "mods/orbit/art";
export const UI = "B612";
export const MONO = "B612 Mono";
export const C = {
  void: "#05070e",
  deck: "#0a0e18",
  plate: "#0c111de8",
  line: "#273147",
  faint: "#8fa6cf26",
  ink: "#ece6d9",
  soft: "#a5adbd",
  dim: "#68738a",
  helm: "#ffc46b",
  flame: "#ff8a3c",
  working: "#79c6ff",
  blocked: "#ff7547",
  done: "#8ce0a0",
  idle: "#727d93",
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
  return h_flex().flex_none().h(16).px(6).rounded(3).items_center().bg(colour).child(text(label, C.void, 9.5).font_bold());
}

export function ago(ms, now = Date.now()) {
  if (!ms) return "";
  const m = Math.floor((now - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m`;
  return m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d`;
}

// Docked: the terminal is on screen beside the map. Else the map has the window, and you fly.
function find(node, id) {
  if (node?.id === id) return node;
  for (const c of node?.children ?? []) {
    const hit = find(c, id);
    if (hit) return hit;
  }
  return null;
}
export const docked = () => {
  const node = find(layout(), "orbit-dock");
  return Boolean(node) && !node.hidden;
};
export const launch = () => run("mod.open", { name: "agent-menu" });

const WIN = { min: "window.minimize", max: "window.maximize", close: "window.close" };
export function windowButtons() {
  const w = win() ?? {};
  if (!w.buttons) return [];
  return Object.keys(WIN).map((name) =>
    own(h_flex())
      .id(`orbit-win-${name}`)
      .flex_none()
      .w(42)
      .h_full()
      .items_center()
      .justify_center()
      .hover((s) => s.bg(name === "close" ? "#c4412d" : "#ffffff14"))
      .on_click(() => run(WIN[name]))
      .child(svg(`mods/orbit/win-${name === "max" && w.maximized ? "restore" : name}.svg`).size(10).text_color(C.soft)),
  );
}
