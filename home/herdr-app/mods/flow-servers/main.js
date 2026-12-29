// Flow's Servers panel: every long-running non-agent program (dev servers, watchers, builds)
// in any space, so nothing hides in a background task. Click to jump, stop with Ctrl+C, or kill.
// With nothing running in the shown space, it offers to start the project's dev server beside you.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, run, hc, theme, readTextFile } from "herdr";

const ICON = "mods/workspace-chrome/";
const base = (p) => (p ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";

// What "start the dev server" means in a folder, or null.
async function devCommand(folder) {
  if (!folder) return null;
  const sep = folder.includes("\\") ? "\\" : "/";
  const pkg = await readTextFile(folder + sep + "package.json").catch(() => null);
  if (pkg) {
    try {
      const scripts = JSON.parse(pkg).scripts ?? {};
      for (const s of ["dev", "start", "serve"]) if (scripts[s]) return { argv: ["npm", "run", s], label: `npm run ${s}` };
    } catch {}
  }
  if (await readTextFile(folder + sep + "Cargo.toml").catch(() => null)) return { argv: ["cargo", "run"], label: "cargo run" };
  return null;
}

export default class FlowServers extends View {
  init() {
    this.dev = {};
  }

  detect(cx, space, folder) {
    const key = `${space}|${folder}`;
    if (!folder || key in this.dev) return;
    this.dev[key] = null;
    cx.spawn(async (cx) => { this.dev[key] = await devCommand(folder); cx.notify(); });
  }

  render(cx) {
    const t = theme();
    const sps = spaces();
    const where = new Map(sps.flatMap((s) => s.tabs.map((tab) => [tab.id, { s, tab }])));
    const all = panes();
    const list = all.filter((p) => p.terminal && !p.status && !p.program?.agent && !p.program?.shell);
    const active = sps.find((s) => s.active);
    const here = all.find((p) => p.focused && p.cwd)?.cwd ?? active?.folder;
    this.detect(cx, active?.id, here);
    const dev = this.dev[`${active?.id}|${here}`];
    const stop = (_e, cx) => cx.stop_propagation();

    const act = (id, icon, tip, action, danger = false) => div().id(id).p(4).rounded(5).flex_none().text_color(t.dim)
      .hover((el) => el.bg(danger ? t.blocked + "33" : t.hover).text_color(danger ? t.blocked : t.foreground))
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); action(); }).tooltip(tip)
      .child(svg(icon).size(13));

    const row = (p) => {
      const w = where.get(p.tab);
      const pic = p.program?.icon ? (p.program.tint ? svg(p.program.icon).size(16).text_color(t.foreground) : image(p.program.icon).size(16)) : svg(ICON + "server.svg").size(16).text_color(t.muted);
      return h_flex().id(`sv-${p.pane}`).px(10).py(7).gap(10).flex_none().items_center().rounded(8)
        .border(1).border_color(p.focused ? t.accent : t.border).bg(p.focused ? t.selected : t.background)
        .cursor_pointer().hover((el) => el.bg(t.hover))
        .on_click(() => { if (w) { run("space.select", { id: w.s.id }); run("tab.select", { id: w.tab.id }); } run("pane.focus", { pane: p.pane }); })
        .child(pic)
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(h_flex().gap(6).items_center()
            .child(div().size(7).rounded(4).flex_none().bg(t.done).loop("opacity", { from: 0.45, to: 1, period: 1600 }))
            .child(div().text_size(13).font_semibold().text_color(t.foreground).child(p.program?.name ?? "program"))
            .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(p.title && p.title !== p.program?.name ? p.title : "")))
          .child(div().truncate().text_size(11.5).text_color(t.dim)
            .child(`${w?.s.name ?? "?"} · ${w?.tab.name ?? ""} · ${base(p.cwd)}`)))
        .child(act(`int-${p.pane}`, ICON + "square.svg", "Stop (Ctrl+C)", () => hc(["interrupt", p.terminal])))
        .child(act(`kill-${p.pane}`, ICON + "x.svg", "Kill and close the pane", () => run("terminal.kill", { terminal: p.terminal }), true));
    };

    const inActive = list.some((p) => where.get(p.tab)?.s.id === active?.id);
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(40).px(14).flex_none().items_center().gap(8)
        .child(svg(ICON + "server.svg").size(14).text_color(t.muted))
        .child(div().text_size(12).font_semibold().text_color(t.foreground).child("Servers & watchers"))
        .child(div().text_size(12).text_color(t.dim).child(String(list.length))))
      .child(v_flex().id("sv-list").flex_1().min_h(0).px(10).pb(10).gap(6).overflow_y_scrollbar()
        .when(list.length === 0, (el) => el.child(div().px(4).py(6).text_size(12).text_color(t.dim)
          .child("Nothing running. Dev servers started here stay visible instead of hiding in an agent's background tasks.")))
        .children(list.map(row))
        .when(Boolean(dev) && !inActive, (el) => el.child(h_flex().id("sv-start").mt(6).px(10).h(34).gap(8).flex_none().items_center().rounded(8)
          .border(1).border_color(t.accent + "99").bg(t.accent + "1f").text_color(t.foreground)
          .cursor_pointer().hover((e) => e.bg(t.accent + "40"))
          .on_click(() => run("pane.split", { direction: "right", argv: dev.argv }))
          .child(svg(ICON + "plus.svg").size(13))
          .child(div().text_size(12.5).font_medium().child(`Start ${dev.label}`))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(`in ${active?.name ?? ""}, beside this pane`)))));
  }
}
