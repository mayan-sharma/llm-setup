// Where the flock comes from. Everything the meadow knows of Herdr's agents passes here.
import { agents, hc, panes, spaces, terminals } from "herdr";

export const read = () => ({ spaces: spaces(), panes: panes(), agents: agents(), terminals: terminals() });

// The last lines with words on a terminal's screen, null when it does not answer.
export async function lines(terminal) {
  try {
    const { code, stdout } = await hc(["read", terminal]);
    if (code !== 0) return null;
    return stdout.split("\n").map((l) => l.replace(/[\u2500-\u257f]{3,}/g, "").replace(/\s+$/, "")).filter((l) => /[\p{L}\p{N}]/u.test(l)).slice(-7);
  } catch {
    return null;
  }
}
