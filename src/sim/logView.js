// Turns the parsed combat log into a readable, oldest-first timeline. Nothing is added or guessed: every row is one
// event from the log, with its text only spaced out for reading. Chance rolls and calculation lines are hidden by default.

/** What kind of line this is, judged from its text. */
export function kindOf(e) {
  const t = e.text;
  if (/^Encounter (started|ended)/.test(t)) return "system";
  if (/^(.+?) (Attack|Counter) → [^:]+$/.test(t) && !/Chance: /.test(t))
    return "action";
  if (/ took [\d.]+[KMBT]? damage from /.test(t)) return "damage";
  if (/ restored [\d.]+[KMBT]? health /.test(t)) return "heal";
  if (/^[A-Za-z][A-Za-z -]*: \S+ → \S+ on .+?\./.test(t)) return "status";
  if (/Chance: /.test(t) || /^Roll: |→ [A-Za-z ]*Roll: [\d.]+%$/.test(t))
    return "roll";
  if (e.source === "System") return "system";
  if (/Min\/Max Dmg Roll/.test(t) || /×.*→ /.test(t) || /^Opacity → /.test(t))
    return "calc";
  if (/^(Armor|Block|Absorb)\S* → /.test(t) || /\(.* reduced\)/.test(t))
    return "defense";
  return "other";
}

const spaced = (t) =>
  t
    .replace(/(Value|Chance|Roll):/g, " · $1:")
    .replace(/(Succeeded|Failed|Capped|Immune)$/, " · $1")
    .replace(/\.(?=[A-Z])/g, ". ");

/**
 * Rows oldest first: { n, t, source, kind, text }. Options: rolls (show chance-roll lines), calcs (show calculation lines).
 */
export function readableLog(events, { rolls = false, calcs = false } = {}) {
  return [...events]
    .sort((a, b) => a.n - b.n)
    .map((e) => ({
      n: e.n,
      t: e.t,
      source: e.source,
      kind: kindOf(e),
      text: e.kind === undefined ? e.text : e.text,
    }))
    .filter((r) =>
      r.kind === "roll" ? rolls : r.kind === "calc" ? calcs : true,
    )
    .map((r) => ({
      ...r,
      text: r.kind === "roll" || r.kind === "calc" ? spaced(r.text) : r.text,
    }));
}

/** Plain text, one line per row; a blank line before each new attack so the actions stand apart. */
export function logToText(rows) {
  const out = [];
  for (const r of rows) {
    if (r.kind === "action" && out.length) out.push("");
    out.push(`#${r.n}  ${r.t.toFixed(2)}s  ${r.source}: ${r.text}`);
  }
  return out.join("\n");
}
