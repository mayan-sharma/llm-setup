// Orbit: your agents as planets, and a jellyfish to visit them on.
// Each space is a star system, each agent a planet round its sun, any other terminal a
// rock, and an agent's helpers its moons. Fly up to a planet to read its last lines;
// land on it and its terminal opens beside the map.
//
// The layout gives each copy props { role }:
//   cosmos  the map and the ship (cosmos.js; world.js places things, flight.js moves them, jelly.js is what you fly)
//   bar     the top of the window: how many agents are in each state, a click flies to the next one
//   dock    over the landed terminal: take off, and the tabs of its space
// Keys while you hold the helm: WASD or arrows fly, shift boosts, space or tab goes to the
// next agent (whoever needs you first), enter lands, 1-9 go to a system, M the map, N a new
// agent, - and = zoom. A click flies to a planet, a double click lands; hold the button on
// empty space to fly toward the pointer.
// keys.json, "layout:orbit", for when a terminal has the keyboard:
//   ctrl-shift-m orbit.flight (land or take off), ctrl-shift-. orbit.next, ctrl-shift-, orbit.map
// With no role (herdr-app check, mod.open): a gallery.

import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, openOverlay, panes, props, run, spaces, window as win } from "herdr";
import { ART, C, UI, WORD, dot, docked, launch, own, text, tone, windowButtons, zoom } from "./kit.js";
import { isAgent, label, look, moreUrgent } from "./world.js";
import { Cosmos } from "./cosmos.js";
import { sample } from "./sample.js";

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
      .id(`orbit-count-${status}`)
      .flex_none()
      .h(24)
      .px(9)
      .gap(7)
      .rounded(4)
      .items_center()
      .when(on, (el) => el.cursor_pointer().hover((s) => s.bg("#ffffff12")).on_click(() => run(`orbit.${status}`)))
      .child(dot(on ? tone(status) : C.line, 7))
      .child(text(n, on ? C.ink : C.dim, 12).font_bold())
      .when(!this.tight, (el) => el.child(text(WORD[status].toLowerCase(), on ? C.soft : C.dim, 11.5)));
  }

  button(id, name, act) {
    return own(h_flex()).id(id).flex_none().h(24).px(9).rounded(4).items_center().cursor_pointer().hover((s) => s.bg("#ffffff12")).on_click(act).child(text(name, C.soft, 11.5));
  }

  render() {
    const list = panes().filter((p) => p.terminal && isAgent(p));
    const w = win() ?? {};
    return h_flex()
      .id("orbit-bar")
      .size_full()
      .overflow_hidden()
      .on_size_change((size, cx) => {
        const tight = size.width / zoom() < 800; // the counts lose their words
        if (tight === Boolean(this.tight)) return;
        this.tight = tight;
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
      .child(this.button("orbit-new", "New agent", launch))
      .child(this.button("orbit-space", "New space", () => run("space.new")))
      .child(this.button("orbit-map", "Map", () => run("orbit.map")))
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
      .id(`orbit-tab-${t.id}`)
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
      .bg(t.active ? "#1b2437" : "#00000000")
      .hover((el) => el.bg("#1b2437"))
      .on_click(() => run("tab.select", { id: t.id }))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: t.id, space: s.id } } });
      })
      .when(Boolean(lead) && isAgent(lead), (el) => el.child(image(`${ART}/${look(lead.program, lead.pane)}.webp`).w(14).h(14).flex_none()))
      .when(!lead || !isAgent(lead), (el) => el.child(image(`${ART}/rock-0-5.webp`).w(13).h(13).flex_none()))
      .child(text(lead ? label(lead, t) : t.name, t.active ? C.ink : C.soft, 11.5).flex_shrink(1).min_w(0).truncate())
      .when(Boolean(status) && status !== "idle", (el) => el.child(dot(tone(status))));
  }

  render() {
    const s = spaces().find((x) => x.active);
    const all = panes();
    return h_flex()
      .id("orbit-dock-strip")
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
          .id("orbit-takeoff")
          .flex_none()
          .h(24)
          .px(10)
          .mr(6)
          .rounded(4)
          .items_center()
          .cursor_pointer()
          .bg(C.helm)
          .hover((el) => el.bg("#ffd694"))
          .on_click(() => run("orbit.flight"))
          .child(text("Take off", C.void, 11.5).font_bold()),
      )
      .children((s?.tabs ?? []).filter((t) => !t.settled).map((t) => this.tab(s, t, all)))
      .child(own(h_flex()).id("orbit-tab-new").flex_none().w(26).h(26).rounded(4).items_center().justify_center().cursor_pointer().hover((el) => el.bg("#1b2437")).on_click(launch).child(text("+", C.soft, 14)));
  }
}

const ROLES = { cosmos: Cosmos, bar: Bar, dock: Dock };

export default class Orbit extends View {
  init(p, cx) {
    const role = (props() ?? p ?? {}).role;
    if (ROLES[role]) {
      this.role = new ROLES[role]();
      this.role.init?.(null, cx);
      return;
    }
    // The gallery: you beside a planet that needs you, and the whole map.
    this.views = [{}, { map: true }].map((more) => {
      const c = new Cosmos();
      c.init({ sample: sample(), size: { w: 860, h: 304 }, at: { x: 40, y: 150, a: 0.5 }, ...more }, cx);
      return c;
    });
  }

  render(cx) {
    if (this.role) return this.role.render(cx);
    if (props()?.role) return div().child(`orbit: no role "${props().role}"`);
    return v_flex().size_full().gap(8).bg(C.void).children(this.views.map((v, i) => div().id(`gallery-${i}`).w(860).h(304).child(v.render(cx))));
  }
}
