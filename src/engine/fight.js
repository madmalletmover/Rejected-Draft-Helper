// Public fight API. Fights run on the game's own combat loop (see oracle.js): the real store and
// the real consolidateCombatTick, so every roll, status and ability behaves as in the game.
import { sketches, Decimal } from "../../build/engine.js";
import { oracleFight } from "./oracle.js";

let baseline = null; // the imported player's stats; never mutated, overrides are layered on a copy per fight

/** Call once after importSave(): remembers the player's stats as the baseline for all later fights. */
export function loadSave(save) {
  baseline = save.player;
}

/**
 * @param {string} enemyId
 * @param {{playerStatOverrides?: Record<string, string|number>}} [opts]
 * flow: the fight starts within 5 s of a victory ("flow state": the first attack comes sooner by flowStateLevel %).
 * @returns {{enemyId: string, playerStatOverrides: Record<string,string|number>, flow: boolean, notices: string[]}}
 */
export function buildFightInput(
  enemyId,
  {
    playerStatOverrides = {},
    flow = false,
    start = null,
    chain = null,
    erased = undefined,
  } = {},
) {
  const sketch = Object.hasOwn(sketches, enemyId) ? sketches[enemyId] : null;
  if (!sketch) throw new Error(`unknown sketch: ${enemyId}`);
  const notices = [];
  if (sketch.rarity === "artist")
    notices.push(
      "Artist fight: the enemy's stats are not scaled by the multiverse, as in the game.",
    );
  return { enemyId, playerStatOverrides, flow, start, chain, erased, notices };
}

const DOT = [
  "Bleed",
  "Burn",
  "Poison",
  "Plague",
  "Curse",
  "BlackFlame",
  "Irradiate",
  "Electrocute",
  "Frailty",
  "Brittle",
  "Wound",
  "HotPotato",
];

function likelyCause(statuses) {
  const stacks = Object.entries(statuses?.player ?? {})
    .filter(([k, v]) => DOT.includes(k) && v > 0)
    .sort((a, b) => b[1] - a[1]);
  return stacks.length
    ? `damage over time (mostly ${stacks[0][0]})`
    : "enemy attacks";
}

function numericStatuses(st) {
  const out = { player: {}, enemy: {} };
  for (const side of ["player", "enemy"])
    for (const [k, v] of Object.entries(st?.[side] ?? {}))
      out[side][k] = Number(v.toString());
  return out;
}

/**
 * Runs one fight to a result.
 * @returns {{won: boolean, timeMs: number, hpFraction: number, cause: string, capped: boolean, randomCalls: number, end: {enemyHp: number, statuses: object}}}
 *   timeMs is real fight time at the game's current speed; cause is a best guess from the final state.
 */
export function runFight(input, { seed, maxMs = 3_600_000 }) {
  if (!baseline)
    throw new Error("no save loaded: call loadSave(importedSave) first");
  const playerStats = { ...baseline };
  for (const [k, v] of Object.entries(input.playerStatOverrides ?? {}))
    playerStats[k] = new Decimal(v);
  // A chain (auto-challenge / auto-advance) hands each fight's HP and buffs/debuffs to the next one when the
  // player survived; after a loss the next fight starts fresh. Same rule as the game's challengeSketch.
  let carried = null;
  for (let i = 0; i < (input.chain?.wins ?? 0); i++) {
    const prev = oracleFight({
      save: { state: { playerStats } },
      enemyId: input.chain.from,
      seed: seed * 7919 + i + 1,
      maxMs,
      flow: !!input.flow,
      start: carried,
    });
    carried =
      prev.won && prev.playerHp.gt(0)
        ? { hp: prev.playerHp, statuses: { ...prev.playerStatuses } }
        : null;
  }
  const start =
    carried || input.start
      ? {
          ...(carried ?? {}),
          ...(input.start?.hpFraction !== undefined ? { hp: undefined } : {}),
          ...(input.start ?? {}),
          statuses: {
            ...(carried?.statuses ?? {}),
            ...(input.start?.statuses ?? {}),
          },
        }
      : null;
  const r = oracleFight({
    save: { state: { playerStats } },
    enemyId: input.enemyId,
    seed,
    maxMs,
    flow: !!input.flow,
    start,
    erased: input.erased,
  });
  const playerDead = r.playerHp.lte(0);
  const capped = !r.won && !playerDead;
  const hp = r.won || capped ? r.playerHp.div(playerStats.maxHp).toNumber() : 0;
  return {
    won: r.won,
    timeMs: r.timeMs,
    hpFraction: Math.min(1, Math.max(0, Number.isFinite(hp) ? hp : 0)),
    cause: r.won ? "win" : capped ? "stalemate" : likelyCause(r.statuses),
    capped,
    randomCalls: r.randomCalls,
    enemyHpFrac: r.won
      ? 0
      : Math.min(1, Math.max(0, r.enemyHp.div(r.enemyMaxHp).toNumber())), // share of the enemy's HP still left when the fight ended
    end: {
      enemyHp: Number(r.enemyHp.toString()),
      statuses: numericStatuses(r.statuses),
    },
  };
}
