// A made-up fleet for the gallery: every state, a rock, and helpers.

export function sample() {
  const now = Date.now();
  const kinds = { claude: "Claude Code", codex: "Codex", grok: "Grok", pi: "Pi", node: "Node" };
  const fleet = [
    ["web app", [["claude", "blocked", "Move sessions to the new table"], ["claude", "working", "Split the checkout page"], ["codex", "done", "Fix the flaky upload test"], ["node", null, "dev server"]]],
    ["notes", [["grok", "idle", "Tidy the reading list"], ["claude", "working", "Search by tag"]]],
    ["films", [["pi", "idle", "Cut the trailer"], ["codex", "working", "Colour pass"], ["claude", "done", "Subtitles"]]],
  ];
  const spaces = [], panes = [], agents = [], terminals = [];
  fleet.forEach(([name, list], i) => {
    const id = `sample-${i}`;
    spaces.push({
      id, index: i + 1, name, active: i === 0, machine: null,
      tabs: list.map(([key, status, title], j) => {
        const tab = `${id}-t${j}`, pane = `${id}-p${j}`, terminal = `s${i}${j}`;
        const program = { key, name: kinds[key], icon: null, tint: false, agent: key !== "node", shell: false };
        panes.push({ pane, terminal, tab, title, name: null, cwd: `/work/${name}`, branch: "main", status, program, focused: false });
        if (status) agents.push({ pane, address: terminal, status, since: now - (j + 1) * 420000 });
        terminals.push({ address: terminal, state: "live" });
        return { id: tab, index: j + 1, name: title, named: true, active: j === 0, status, settled: false };
      }),
    });
  });
  for (const [n, status] of [["a", "working"], ["b", "working"], ["c", "idle"]]) terminals.push({ address: `helper-${n}`, parent: "s01", state: "live", status, name: n });
  return { spaces, panes, agents, terminals };
}
