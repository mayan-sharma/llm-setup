// Flow's top bar: what needs you right now, across every space.
// - Counters: needs you / done / working / servers.
// - A queue of agents waiting on you (blocked first, then finished), oldest first; click to jump.
// - Scratch: a Claude in a floating window for side questions (Ctrl+Shift+Space).
// - Owns agent.next order (Alt+Down) and the window buttons.
// Keys: "flow-bar:scratch" toggles the scratch window, "flow-bar:next" jumps to the top of the queue.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import {
  agents, panes, spaces, terminals, run, hc, home, theme, window, checking,
  setWindowTitle, setAgentOrder, openOverlay, closeOverlay, shared, setShared, nextCommand, notify,
} from "herdr";

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const ICON = "mods/workspace-chrome/";

// Drops an agent's leading status glyph ("✳ Fix login" -> "Fix login").
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

function ago(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// A scratch terminal: started by this bar, not adopted into a tab.
const isScratch = (t) => t.state === "live" && /^scratch(-\d+)?$/.test(t.name ?? "") && !t.labels?.["herdr.tab"];

export default class FlowBar extends View {
  init(_props, cx) {
    this.title = undefined;
    if (checking()) return;
    // An overlay id from before a restart means nothing now.
    setShared("flow.scratch", null);
    cx.timer.every(30000, (cx) => cx.notify());
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "scratch") await this.toggleScratch();
        else if (c === "next") this.jump();
        cx.notify();
      }
    });
  }

  queue() {
    const tabs = new Map(spaces().flatMap((s) => s.tabs).map((t) => [t.id, t]));
    const now = Date.now();
    return agents()
      .filter((a) => a.status === "blocked" || a.status === "done")
      .map((a) => ({ a, since: tabs.get(a.tab)?.changed_at ?? now }))
      .sort((x, y) => RANK[y.a.status] - RANK[x.a.status] || x.since - y.since);
  }

  jump() {
    const top = this.queue()[0];
    if (top) run("pane.focus", { pane: top.a.pane });
    else notify({ title: "Nothing needs you", level: "info", timeout: 2000 });
  }

  async toggleScratch() {
    const open = shared("flow.scratch");
    let term = terminals().find(isScratch);
    if (open && term) {
      closeOverlay(open);
      setShared("flow.scratch", null);
      return;
    }
    if (!term) {
      const folder = spaces().find((s) => s.name === "inbox")?.folder || home();
      const taken = new Set(terminals().filter((t) => t.state === "live").map((t) => t.name));
      let name = "scratch";
      for (let i = 2; taken.has(name); i++) name = `scratch-${i}`;
      const r = await hc(["run", "--bg", "--json", "--keep", "--no-parent", "--name", name, "--cwd", folder, "--", "claude"]);
      try { term = JSON.parse(r.stdout); } catch { term = null; }
      if (!term?.address) {
        notify({ title: "Scratch didn't start", body: (r.stderr || r.stdout).slice(0, 200), level: "error" });
        return;
      }
    }
    const id = openOverlay({
      kind: "window", key: "flow-scratch", width: 0.62, height: 0.7,
      layout: {
        type: "column",
        children: [
          { type: "block", size: { px: 34 }, content: { mod: "flow-scratch", props: { terminal: term.address } } },
          { type: "block", content: { terminal: term.address } },
        ],
      },
    });
    setShared("flow.scratch", id);
  }

  render(cx) {
    const t = theme();
    const w = window();
    const list = agents();
    const now = Date.now();

    // Alt+Down / Alt+Up walk agents most-urgent first.
    const ordered = [...list].sort((x, y) => (RANK[y.status] ?? 0) - (RANK[x.status] ?? 0) || y.seq - x.seq);
    setAgentOrder(ordered.map((a) => a.address));

    const count = (s) => list.filter((a) => a.status === s).length;
    const blocked = count("blocked"), done = count("done"), working = count("working");
    const servers = panes().filter((p) => p.terminal && !p.status && !p.program?.agent && !p.program?.shell).length;
    const scratch = terminals().find(isScratch);
    const scratchOpen = Boolean(shared("flow.scratch")) && Boolean(scratch);

    const title = blocked ? `(${blocked}) needs you · Herdr` : done ? `(${done}) done · Herdr` : null;
    if (title !== this.title) { this.title = title; setWindowTitle(title); }

    const stop = (_e, cx) => cx.stop_propagation();
    const counter = (id, n, label, color, extra) => h_flex().id(id).h(26).px(9).gap(6).flex_none().items_center().rounded(7)
      .text_size(12.5).font_semibold()
      .bg(n ? color + "2e" : t.chrome).border(1).border_color(n ? color + "88" : t.border)
      .text_color(n ? color : t.dim)
      .on_mouse_down("left", stop)
      .child(div().font_bold().child(String(n)))
      .child(div().font_medium().child(label))
      .when(Boolean(extra), (el) => extra(el));

    const chip = ({ a, since }, i) => {
      const color = t[a.status];
      const what = clean(a.title) || a.tab_name;
      const pic = a.program?.icon ? (a.program.tint ? svg(a.program.icon).size(13).text_color(color) : image(a.program.icon).size(13)) : null;
      return h_flex().id(`q-${a.address}`).h(26).px(8).gap(6).flex_none().items_center().rounded(7)
        .bg(color + (i === 0 ? "40" : "1f")).border(1).border_color(color + (i === 0 ? "cc" : "55"))
        .cursor_pointer().hover((s) => s.bg(color + "55"))
        .on_mouse_down("left", stop)
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .tooltip(`${a.space_name} · ${what}${i === 0 ? "  (Ctrl+Shift+J)" : ""}`)
        .when(Boolean(pic), (el) => el.child(pic))
        .child(div().text_size(12).font_semibold().text_color(t.foreground).child(a.space_name))
        .child(div().max_w(220).truncate().text_size(12).text_color(t.muted).child(what))
        .child(div().text_size(11).text_color(color).child(ago(now - since)));
    };

    const button = (id, icon, label, action, on = false, tip = null) => h_flex().id(id).h(28).px(label ? 10 : 7).gap(6).flex_none().items_center().rounded(7)
      .text_size(12.5).font_medium()
      .bg(on ? t.accent : t.chrome).text_color(on ? t.accent_foreground : t.muted)
      .border(1).border_color(on ? t.accent : t.border)
      .hover((s) => s.bg(on ? t.accent : t.hover).text_color(on ? t.accent_foreground : t.foreground))
      .on_mouse_down("left", stop).on_click(action)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(svg(icon).size(14))
      .when(Boolean(label), (el) => el.child(label));

    const winButton = (id, icon, action) => div().id(id).w(40).h_full().flex().flex_none().items_center().justify_center()
      .text_color(t.muted).hover((s) => s.bg(id === "w-close" ? "#c42b1c" : t.hover).text_color(id === "w-close" ? "#ffffff" : t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(svg(icon).size(16));

    const q = this.queue();
    return h_flex().size_full().min_w(0).pl(12).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      // Brand
      .child(h_flex().gap(7).flex_none().items_center().pr(4)
        .child(div().size(10).rounded(2).bg(blocked ? t.blocked : t.accent).when(blocked > 0, (el) => el.loop("opacity", { from: 0.35, to: 1, period: 900 })))
        .child(div().text_size(13).font_bold().text_color(t.foreground).child("FLOW")))
      // Counters
      .child(counter("c-need", blocked, "need you", t.blocked, (el) => el.cursor_pointer().on_click(() => this.jump())
        .when(blocked > 0, (el) => el.loop("opacity", { from: 0.6, to: 1, period: 1100 }))))
      .child(counter("c-done", done, "done", t.done, (el) => el.cursor_pointer().on_click(() => this.jump())))
      .child(counter("c-work", working, "working", t.working, (el) => el.when(working > 0, (el) => el.child(svg(ICON + "spinner.svg").size(12).spin(900)))))
      .child(counter("c-srv", servers, "servers", t.ansi4 ?? t.accent, (el) => el.cursor_pointer().on_click(() => {
        run("layout.select", { stack: "panel-body", child: "servers" }); run("layout.show", { id: "panel" });
      })))
      .child(div().w(1).h(20).flex_none().bg(t.border))
      // Queue
      .child(h_flex().id("queue").flex_1().min_w(0).h_full().gap(6).items_center().overflow_x_scrollbar()
        .when(q.length === 0, (el) => el.child(div().text_size(12).text_color(t.dim).child(working ? "All clear: agents are working." : "All clear.")))
        .children(q.map(chip)))
      // Actions
      .child(button("b-scratch", ICON + "terminal.svg", scratch?.status === "working" ? "Scratch …" : "Scratch",
        () => this.toggleScratch(), scratchOpen, "Side-question Claude in a floating window (Ctrl+Shift+Space)"))
      .child(button("b-claude", ICON + "plus.svg", "Claude", () => run("tab.new", { argv: ["claude"] }), false, "New Claude tab in this space (Ctrl+Shift+A: pick any agent)"))
      .child(button("b-panel", ICON + "panel-right.svg", null, () => run("layout.toggle", { id: "panel" }), false, "Side panel (Ctrl+Shift+G)"))
      .when(Boolean(w?.buttons), (el) => el
        .child(winButton("w-min", "mods/flow-tabs/win-min.svg", () => run("window.minimize")))
        .child(winButton("w-max", `mods/flow-tabs/${w.maximized ? "win-restore" : "win-max"}.svg`, () => run("window.maximize")))
        .child(winButton("w-close", "mods/flow-tabs/win-close.svg", () => run("window.close"))));
  }
}
