// Title bar of Flow's scratch window: drag it by the bar, promote the chat to a real tab, or hide it.
// Hiding keeps the Claude running; Ctrl+Shift+Space brings the same one back.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { terminals, run, theme, props, closeOverlay, setShared } from "herdr";

const ICON = "mods/workspace-chrome/";

export default class FlowScratch extends View {
  hide() {
    setShared("flow.scratch", null);
    closeOverlay(props().overlay);
  }

  render() {
    const t = theme();
    const addr = props()?.terminal;
    const term = terminals().find((x) => x.address === addr);
    const status = term?.status ?? "idle";
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, icon, label, tip, action) => h_flex().id(id).h(24).px(8).gap(5).flex_none().items_center().rounded(6)
      .text_size(12).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).tooltip(tip)
      .child(svg(icon).size(13)).when(Boolean(label), (el) => el.child(label));

    return h_flex().size_full().px(10).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().size(8).rounded(4).flex_none().bg(t[status] ?? t.dim)
        .when(status === "working", (el) => el.loop("opacity", { from: 0.3, to: 1, period: 800 })))
      .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child("Scratch"))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim)
        .child("side questions · Ctrl+Shift+Space hides · drag here to move"))
      .child(button("s-tab", ICON + "square.svg", "Make it a tab", "Keep this chat as a tab in the current space", () => {
        if (addr) run("terminal.keep", { terminal: addr, place: "tab" });
        this.hide();
      }))
      .child(button("s-hide", ICON + "x.svg", null, "Hide (keeps running)", () => this.hide()));
  }
}
