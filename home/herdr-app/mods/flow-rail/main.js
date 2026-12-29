// Flow's left rail: every project (space) with its tabs underneath, so the whole board
// reads at a glance. Each tab shows its live agent title, status and how long it has
// been working or waiting. Alt+N jumps to project N; hover a project for "+ Claude".

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, run, theme, pickFolder } from "herdr";

const ICON = "mods/workspace-chrome/";
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

function ago(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// Same rule as the tab bar: an unnamed tab (or one named after its program) shows its agent's title.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export default class FlowRail extends View {
  init(_props, cx) {
    try { this.folded = new Set(JSON.parse(localStorage.getItem("folded") ?? "[]")); } catch { this.folded = new Set(); }
    this.hover = null;
    cx.timer.every(30000, (cx) => cx.notify());
  }

  fold(id) {
    this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id);
    localStorage.setItem("folded", JSON.stringify([...this.folded]));
  }

  status(t, s, size = 8) {
    if (s === "working") return svg(ICON + "spinner.svg").size(size + 4).flex_none().text_color(t.working).spin(900);
    if (s === "blocked") return div().size(size).flex_none().rounded(size / 2).bg(t.blocked).loop("opacity", { from: 0.35, to: 1, period: 900 });
    if (s === "done") return div().size(size).flex_none().rounded(size / 2).bg(t.done);
    if (s === "idle") return div().size(size).flex_none().rounded(size / 2).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(size).flex_none();
  }

  render(cx) {
    const t = theme();
    const now = Date.now();
    const all = panes();
    const leads = new Map();
    for (const p of all) {
      if (!p.terminal) continue;
      const cur = leads.get(p.tab);
      if (!cur || (!cur.program?.agent && p.program?.agent)) leads.set(p.tab, p);
    }
    const stop = (_e, cx) => cx.stop_propagation();

    const tabRow = (s, tab) => {
      const lead = leads.get(tab.id);
      const on = s.active && tab.active;
      const pic = lead?.program?.icon ? (lead.program.tint ? svg(lead.program.icon).size(13).text_color(on ? t.foreground : t.dim) : image(lead.program.icon).size(13)) : null;
      const when = tab.status === "working" && tab.working_since ? tab.working_since : tab.changed_at;
      const loud = tab.status === "blocked" || tab.status === "done";
      return h_flex().id(`t-${tab.id}`).h(28).pl(30).pr(10).gap(8).flex_none().items_center().rounded(7)
        .text_size(12.8)
        .when(on, (el) => el.bg(t.selected).border_l(3).border_color(t.accent))
        .when(!on && loud, (el) => el.bg(t[tab.status] + "18"))
        .cursor_pointer().hover((el) => el.bg(t.hover))
        .on_click(() => { run("space.select", { id: s.id }); run("tab.select", { id: tab.id }); })
        .when(Boolean(pic), (el) => el.child(pic))
        .child(div().flex_1().min_w(0).truncate()
          .text_color(on ? t.foreground : loud ? t.foreground : t.muted)
          .when(on, (el) => el.font_semibold())
          .child(label(tab, lead)))
        .when(tab.panes > 1, (el) => el.child(div().text_size(10.5).text_color(t.dim).child(`${tab.panes}▦`)))
        .when(Boolean(when) && tab.status && tab.status !== "idle", (el) => el.child(div().flex_none().text_size(11)
          .text_color(t[tab.status] ?? t.dim).child(ago(now - when))))
        .child(this.status(t, tab.status));
    };

    const spaceRow = (s, i) => {
      const folded = this.folded.has(s.id);
      const hovered = this.hover === s.id;
      return h_flex().id(`s-${s.id}`).h(34).pl(8).pr(8).gap(8).flex_none().items_center().rounded(8)
        .when(s.active, (el) => el.bg(t.accent + "26").border_l(3).border_color(t.accent))
        .cursor_pointer().hover((el) => el.bg(s.active ? t.accent + "33" : t.hover))
        .on_hover((h, cx) => { this.hover = h ? s.id : this.hover === s.id ? null : this.hover; cx.notify(); })
        .on_click(() => run("space.select", { id: s.id }))
        // Chevron folds the tab list.
        .child(div().id(`f-${s.id}`).size(16).flex_none().flex().items_center().justify_center().rounded(4).text_color(t.dim)
          .hover((el) => el.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); this.fold(s.id); cx.notify(); })
          .child(svg(ICON + (folded ? "chevron-right.svg" : "chevron-down.svg")).size(12)))
        .child(div().flex_none().w(18).h(18).rounded(5).flex().items_center().justify_center()
          .text_size(10.5).font_bold()
          .bg(s.active ? t.accent : t.raised).text_color(s.active ? t.accent_foreground : t.dim)
          .child(i < 9 ? String(i + 1) : "·"))
        .child(div().flex_1().min_w(0).truncate().text_size(13.5)
          .text_color(s.active ? t.foreground : t.muted).when(s.active, (el) => el.font_bold()).when(!s.active, (el) => el.font_medium())
          .child(s.name))
        .when(Boolean(s.branch) && !hovered, (el) => el.child(div().max_w(80).truncate().text_size(11).text_color(t.dim).child(s.branch)))
        .when(hovered, (el) => el.child(h_flex().id(`n-${s.id}`).h(22).px(6).gap(4).flex_none().items_center().rounded(5)
          .text_size(11.5).text_color(t.foreground).bg(t.raised).hover((e) => e.bg(t.accent).text_color(t.accent_foreground))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); run("space.select", { id: s.id }); run("tab.new", { space: s.id, argv: ["claude"] }); })
          .tooltip("New Claude tab here")
          .child(svg(ICON + "plus.svg").size(11)).child("Claude")))
        .when(folded || !hovered, (el) => el.child(this.status(t, s.status)));
    };

    const rows = spaces().flatMap((s, i) => [
      spaceRow(s, i),
      ...(this.folded.has(s.id) ? [] : s.tabs.filter((tab) => !tab.settled).map((tab) => tabRow(s, tab))),
      div().h(6).flex_none(),
    ]);

    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(38).px(14).flex_none().items_center().justify_between()
        .child(div().text_size(11).font_semibold().text_color(t.dim).child("PROJECTS   Alt+1…9"))
        .child(div().id("new-space").p(3).rounded(5).text_color(t.dim).hover((el) => el.bg(t.hover).text_color(t.foreground))
          .tooltip("New project space from a folder")
          .on_click((_e, cx) => cx.spawn(async () => {
            const folder = await pickFolder({ prompt: "Open as space" });
            if (folder) run("space.new", { folder, argv: ["claude"] });
          }))
          .child(svg(ICON + "folder-plus.svg").size(14))))
      .child(v_flex().id("rail").flex_1().min_h(0).px(8).overflow_y_scrollbar().children(rows));
  }
}
