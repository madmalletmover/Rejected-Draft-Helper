// Reads the text of the game's combat log (copied from the log window) into plain facts.
// Only what the text states is kept; nothing is guessed. The log window shows the newest events
// first and may be pasted one page at a time, so everything here works on whatever events are present.

const SUFFIX = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

/** "5826" -> 5826, "50.3K" -> 50300, "4.93B" -> 4.93e9. Null for anything it does not know (never a guess). */
export function parseAmount(s) {
  const m = /^(\d+(?:\.\d+)?)([KMBT]?)$/.exec(String(s).trim());
  if (!m) return null;
  return Number(m[1]) * (m[2] ? SUFFIX[m[2]] : 1);
}

/** Half of the last digit the log printed: "25M" could be anything from 24.5M to 25.5M. Plain numbers are exact. */
export function amountSlack(s) {
  const m = /^\d+(?:\.(\d+))?([KMBT]?)$/.exec(String(s).trim());
  if (!m || !m[2]) return 0;
  return 0.5 * 10 ** -(m[1]?.length ?? 0) * SUFFIX[m[2]];
}

// Chances the game prints when it rolls one of YOUR abilities: log name -> [save stat, who the roll targets].
const YOUR_CHANCES = {
  Dodge: ["dodge", "enemy"],
  Parry: ["parry", "enemy"],
  Block: ["blockChance", "enemy"],
  Counter: ["counter", "enemy"],
  Exacerbate: ["exacerbateChance", "enemy"],
  Purge: ["purgeChance", "enemy"],
  "Multi-strike": ["multiStrikeChance", "enemy"],
  Remedy: ["remedy", "you"],
  Leap: ["leapChance", "you"],
  Haste: ["hasteChance", "you"],
  Thorns: ["thornsChance", "you"],
  "Energy Wave": ["energyWaveChance", "you"],
  Inspiration: ["inspirationChance", "you"],
};

export function parseCombatLog(text) {
  const lines = String(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length);
  const events = [];
  for (let i = 0; i + 3 < lines.length; i++) {
    if (/^\d+$/.test(lines[i]) && /^\d+(?:\.\d+)?s$/.test(lines[i + 1])) {
      events.push({
        n: Number(lines[i]),
        t: parseFloat(lines[i + 1]),
        source: lines[i + 2],
        text: lines[i + 3].replaceAll(" | ", ""),
      });
      i += 3;
    }
  }
  if (!events.length)
    throw new Error(
      "This does not look like a combat log: no numbered events were found. Copy the text from the game's Combat Log window.",
    );
  events.sort((a, b) => b.n - a.n); // newest first, whatever order it was pasted in
  // pages pasted twice or overlapping: keep each numbered event once
  for (let i = events.length - 1; i > 0; i--)
    if (events[i].n === events[i - 1].n) events.splice(i, 1);

  const head = lines.map((l) => /^(.+) #(\d+)$/.exec(l)).find(Boolean);
  const enemyName = head?.[1] ?? null;
  const outcome =
    events
      .map((e) => /^Encounter ended: (\w+)/.exec(e.text))
      .find(Boolean)?.[1] ?? null;
  const eventsLine = lines.map((l) => /^Events: (\d+)$/.exec(l)).find(Boolean);

  const totals = {};
  const labels = {
    "Damage to enemy": "damageToEnemy",
    "Damage to you": "damageToYou",
    "Healing restored to you": "healingToYou",
    "Healing restored to enemy": "healingToEnemy",
  };
  const at = lines.indexOf("Whole-fight totals");
  if (at >= 0)
    for (let i = at + 1; i + 1 < lines.length; i++)
      if (labels[lines[i]]) {
        const v = parseAmount(lines[i + 1]);
        if (v !== null) totals[labels[lines[i]]] = v;
      }

  const statuses = { player: {}, enemy: {} };
  const statusSlack = { player: {}, enemy: {} };
  const chances = {};
  const enemy = {};
  for (const e of events) {
    // newest first: the first time a thing is seen is its latest value
    const s =
      /^([A-Za-z][A-Za-z -]*): (\S+) → (\S+) on (.+?)\.(?=[A-Z(]|$)(.*)$/.exec(
        e.text,
      );
    if (s) {
      const side = s[4] === "You" ? "player" : "enemy";
      if (!(s[1] in statuses[side])) {
        const v = /Removed/.test(s[5]) ? 0 : parseAmount(s[3]);
        if (v !== null) {
          statuses[side][s[1]] = v;
          statusSlack[side][s[1]] = /Removed/.test(s[5])
            ? 0
            : amountSlack(s[3]);
        }
      }
      continue;
    }
    const c =
      /^(Dodge|Parry|Block|Counter|Exacerbate|Purge|Multi-strike|Remedy|Leap|Haste|Thorns|Energy Wave|Inspiration) → (You|.+?)(?:Value: \S+?)?Chance: ([\d.]+)%/.exec(
        e.text,
      );
    if (c && e.source === "You") {
      const [key, who] = YOUR_CHANCES[c[1]];
      if ((who === "you") === (c[2] === "You") && !(key in chances))
        chances[key] = Number(c[3]);
      continue;
    }
    let m;
    if (
      !("executeMultiplier" in enemy) &&
      (m = /^Execute → You\S+ × (\d+) → /.exec(e.text))
    )
      enemy.executeMultiplier = Number(m[1]);
    else if (
      !("hasteChance" in enemy) &&
      e.source === enemyName &&
      (m = /^Haste → .*?Value: \d+Chance: (\d+)%/.exec(e.text))
    )
      enemy.hasteChance = Number(m[1]);
    else if (
      !("brittleChanceBase" in enemy) &&
      (m = /^Brittle → You(\d+) × [\d.]+ → /.exec(e.text))
    )
      enemy.brittleChanceBase = Number(m[1]);
    else if (
      !("frailtyChanceBase" in enemy) &&
      (m = /^Frailty → You(\d+) × [\d.]+ → /.exec(e.text))
    )
      enemy.frailtyChanceBase = Number(m[1]);
  }

  return {
    enemyName,
    fightNumber: head ? Number(head[2]) : null,
    outcome,
    durationS: events[0].t,
    eventCount: eventsLine ? Number(eventsLine[1]) : events.length,
    eventsSeen: events.length,
    events,
    totals,
    statuses,
    statusSlack,
    chances,
    enemy,
  };
}
