// Shepherd: your agents as a flock, and a sheepdog to look after them with.
// Each space is a fenced pasture and each agent a sheep. Working ones graze, idle ones sleep,
// one that has finished waits at the gate, and one that needs you strays outside the fence and
// bleats. Run up to a sheep to read its last lines; open it and its terminal shows beside the
// meadow. Answer a stray and it trots home by itself; the bar keeps the day's tally. Any other
// terminal is a hay bale, an agent's helpers its lambs.
//
// The layout gives each copy props { role }:
//   meadow  the field and the dog (meadow.js; herd.js places and walks the sheep, run.js moves the dog,
//           source.js reads Herdr's data, art/ paints it all)
//   bar     the top of the window: how many agents are in each state, a click runs to the next one
//   dock    over the open terminal: back to the meadow, and the tabs of its space
// Keys while the dog has the keyboard: WASD or arrows run, shift sprints, space or tab goes to
// the next agent (whoever needs you first), enter opens it, 1-9 go to a pasture, B barks (every
// name shows for a while), M the whole meadow, N a new agent, - and = zoom. A click runs to a
// sheep, a double click opens it; hold the button on the grass to run toward the pointer.
// keys.json, "layout:shepherd", for when a terminal has the keyboard:
//   ctrl-shift-m shepherd.field (open or go back), ctrl-shift-. shepherd.next, ctrl-shift-, shepherd.map
// With no role (herdr-app check, mod.open): a gallery.

import { View, div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, openOverlay, props, run, shared, window as win } from "herdr";
import { ART, C, UI, WORD, ago, dot, docked, launch, own, text, tone, windowButtons, zoom } from "./kit.js";
import { isAgent, label, moreUrgent, wool } from "./herd.js";
import { read } from "./source.js";
import { Meadow } from "./meadow.js";
import { sample } from "./sample.js";

const WOOL = { cream: "#f6ecd8", mist: "#b5cbd9", coal: "#6b6a78", rose: "#eebcb3", moss: "#cfd18a" };
const two = (n) => String(n).padStart(2, "0");
const clock = (d = new Date()) => `${two(d.getHours())}:${two(d.getMinutes())}`;

class Bar {
  init(_p, cx) {
    this.time = clock();
    if (checking()) return;
    cx.timer.every(10000, (cx) => {
      if (this.time === clock()) return;
      this.time = clock();
      cx.notify();
    });
  }

  count(status, n) {
    const on = n > 0;
    return own(h_flex())
      .id(`shepherd-count-${status}`)
      .flex_none()
      .h(24)
      .px(9)
      .gap(7)
      .rounded(4)
      .items_center()
      .when(on, (el) => el.cursor_pointer().hover((s) => s.bg("#ffffff12")).on_click(() => run(`shepherd.${status}`)))
      .child(dot(on ? tone(status) : C.line, 7))
      .child(text(n, on ? C.ink : C.dim, 12).font_bold())
      .when(!this.tight, (el) => el.child(text(WORD[status].toLowerCase(), on ? C.soft : C.dim, 11.5)));
  }

  button(id, name, act) {
    return own(h_flex()).id(id).flex_none().h(24).px(9).rounded(4).items_center().cursor_pointer().hover((s) => s.bg("#ffffff12")).on_click(act).child(text(name, C.soft, 11.5));
  }

  render() {
    const list = read().panes.filter((p) => p.terminal && isAgent(p));
    const kept = shared("shepherd.tally"), home = kept?.day === new Date().toDateString() ? kept : { count: 0 };
    const w = win() ?? {};
    return h_flex()
      .id("shepherd-bar")
      .size_full()
      .overflow_hidden()
      .on_size_change((size, cx) => {
        const wide = size.width / zoom(), tight = wide < 800, brief = wide < 1040; // the counts lose their words, the tally its own
        if (tight === this.tight && brief === this.brief) return;
        Object.assign(this, { tight, brief });
        cx.notify();
      })
      .pl(w.platform === "macos" && !w.fullscreen ? 82 : 10)
      .gap(2)
      .items_center()
      .bg(C.deck)
      .border_b(1)
      .border_color(C.line)
      .font_family(UI)
      .children(Object.keys(WORD).map((s) => this.count(s, list.filter((p) => (p.status ?? "idle") === s).length)))
      .child(div().flex_1())
      .when(home.count > 0 && !this.tight, (el) =>
        el.child(text(this.brief ? `${home.count} home` : `${home.count} brought home today, ${ago(Date.now() - home.each).replace("just now", "under 1m")} each`, C.butter, 12).px(10)),
      )
      .child(this.button("shepherd-new", "New agent", launch))
      .child(this.button("shepherd-space", "New space", () => run("space.new")))
      .child(this.button("shepherd-map", "Meadow", () => run("shepherd.map")))
      .child(text(this.time, C.ink, 12).px(10))
      .child(h_flex().flex_none().h_full().children(windowButtons()));
  }
}

class Dock {
  tab(s, t, all) {
    const mine = all.filter((p) => p.tab === t.id && p.terminal);
    const lead = mine.find(isAgent) ?? mine[0];
    const status = mine.reduce((a, p) => moreUrgent(a, p.status), null);
    return own(h_flex())
      .id(`shepherd-tab-${t.id}`)
      .flex_shrink(t.active ? 0 : 1)
      .min_w(44)
      .max_w(210)
      .h(26)
      .px(8)
      .gap(7)
      .rounded(4)
      .items_center()
      .overflow_hidden()
      .cursor_pointer()
      .bg(t.active ? C.raised : "#00000000")
      .hover((el) => el.bg(C.raised))
      .on_click(() => run("tab.select", { id: t.id }))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: t.id, space: s.id } } });
      })
      .when(Boolean(lead) && isAgent(lead), (el) => el.child(dot(WOOL[wool(lead.program)], 10)))
      .when(!lead || !isAgent(lead), (el) => el.child(image(`${ART}/hay.webp`).w(20).h(20).flex_none()))
      .child(text(lead ? label(lead, t) : t.name, t.active ? C.ink : C.soft, 11.5).flex_shrink(1).min_w(0).truncate())
      .when(Boolean(status) && status !== "idle", (el) => el.child(dot(tone(status))));
  }

  render() {
    const { spaces, panes: all } = read();
    const s = spaces.find((x) => x.active);
    return h_flex()
      .id("shepherd-dock-strip")
      .size_full()
      .px(8)
      .gap(4)
      .items_center()
      .bg(C.deck)
      .border_b(1)
      .border_color(C.line)
      .font_family(UI)
      .child(
        own(h_flex())
          .id("shepherd-back")
          .flex_none()
          .h(24)
          .px(10)
          .mr(6)
          .rounded(4)
          .items_center()
          .cursor_pointer()
          .bg(C.butter)
          .hover((el) => el.bg("#ffe39a"))
          .on_click(() => run("shepherd.field"))
          .child(text("Back to the meadow", C.night, 11.5).font_bold()),
      )
      .children((s?.tabs ?? []).filter((t) => !t.settled).map((t) => this.tab(s, t, all)))
      .child(own(h_flex()).id("shepherd-tab-new").flex_none().w(26).h(26).rounded(4).items_center().justify_center().cursor_pointer().hover((el) => el.bg(C.raised)).on_click(launch).child(text("+", C.soft, 14)));
  }
}

const ROLES = { meadow: Meadow, bar: Bar, dock: Dock };

export default class Shepherd extends View {
  init(p, cx) {
    const role = (props() ?? p ?? {}).role;
    if (ROLES[role]) {
      this.role = new ROLES[role]();
      this.role.init?.(null, cx);
      return;
    }
    // The gallery: a made-up flock, and the dog at the gate.
    this.view = new Meadow();
    this.view.init({ sample: sample(), size: { w: 860, h: 616 }, at: { x: -60, y: 250, a: 1.1, z: 0.62 } }, cx);
  }

  render(cx) {
    if (this.role) return this.role.render(cx);
    if (props()?.role) return div().child(`shepherd: no role "${props().role}"`);
    return div().w(860).h(616).child(this.view.render(cx));
  }
}
