// The slow reference: runs the game's own store and its real consolidateCombatTick.
import { useGameStore, sketches, da, wt, Decimal } from "../../build/engine.js";
import { installSeed, restoreRandom, randomCalls } from "./rng.js";

const T0 = 1_000_000_000_000;
const STEP_MS = 5000;

/** The game's default player stats with some stats overridden (values may be strings or numbers). */
export function defaultPlayerStats(overrides = {}) {
  const base = useGameStore.getState().playerStats;
  const out = { ...base };
  for (const [k, v] of Object.entries(overrides)) out[k] = new Decimal(v);
  return out;
}

/**
 * `start` (optional) is how a chained fight begins in the game (challengeSketch with the chain flag, game-store ~13897):
 * the player keeps the HP and the status counts the previous fight ended with, the enemy starts clean.
 *   start.hp: a Decimal HP to start with (capped to max HP). start.hpFraction: the same as a share of max HP.
 *   start.statuses: { Haste: 30, ... } counts the player starts with.
 */
/** What the precise eraser divides a sketch's max HP by: 2 x the multiverse's eraser multiplier (game-store ~13912). */
export function eraserDivisor(state) {
  return new Decimal(2).times(wt(state.multiverse, "preciseEraserMultiplier"));
}

export function startingCombatState(
  state,
  enemyId,
  flow = false,
  start = null,
  erased = undefined,
) {
  const sketch = sketches[enemyId];
  if (!sketch) throw new Error(`unknown sketch: ${enemyId}`);
  // Same as the game's challengeSketch (game-store ~13901-13914): artists use raw HP, everything else is scaled by da();
  // a precisely-erased sketch has its HP divided by 2 x the multiverse eraser multiplier, floored.
  let maxHp =
    sketch.rarity === "artist"
      ? new Decimal(sketch.stats.maxHp)
      : da(sketch.stats, state.multiverse).maxHp;
  // erased: true/false forces it, undefined follows the save (erasedSketchIds)
  if (erased ?? state.erasedSketchIds?.has(enemyId))
    maxHp = maxHp.div(eraserDivisor(state)).floor();
  const scaled = { maxHp };
  return {
    isFighting: true,
    encounterId: "oracle",
    enemyId,
    lastVictory: null,
    lastEnemyDefeatAnimation: null,
    currentPlayerHp: startHp(state.playerStats.maxHp, start),
    currentEnemyHp: scaled.maxHp,
    enemyMaxHp: scaled.maxHp,
    lastPlayerAttackTime: T0,
    lastEnemyAttackTime: T0,
    lastRegenTick: T0,
    lastStatusTick: T0,
    processedCombatTime: T0,
    combatCatchupPending: false,
    startTime: T0,
    statuses: { player: { ...(start?.statuses ?? {}) }, enemy: {} },
    pendingCombatEffects: [],
    isPlayerDefeated: false,
    playerAttackCount: 0,
    isInFlowState: flow, // the game sets this when a fight starts within 5 s of a victory (game-store ~13937) featBattleFlags: 0,
    enemyKilledByEnergyWave: false,
  };
}

function startHp(maxHp, start) {
  if (start?.hp !== undefined && start.hp !== null) {
    const hp = new Decimal(start.hp);
    return hp.gt(maxHp) ? maxHp : hp;
  }
  if (start?.hpFraction !== undefined) return maxHp.times(start.hpFraction);
  return maxHp;
}

export function oracleFight({
  save,
  enemyId,
  seed,
  maxMs = 3_600_000,
  flow = false,
  start = null,
  erased = undefined,
}) {
  const store = useGameStore;
  const base = store.getState();
  const merged = { ...base, ...(save.state ?? {}) };
  const combatState = startingCombatState(merged, enemyId, flow, start, erased);
  store.setState({
    ...(save.state ?? {}),
    trainingState: base.trainingState,
    isRedrawAnimating: false,
    combatState,
  });
  installSeed(seed);
  try {
    let now = T0;
    for (let guard = 0; ; guard++) {
      if (guard > 1_000_000)
        throw new Error(
          "oracle made no progress (tick patch not advancing combat state)",
        );
      now += STEP_MS;
      // consolidateCombatTick returns a state patch; the game's own caller merges it into the store.
      const patch = store.getState().consolidateCombatTick(now, false);
      const apply = {};
      if (patch.combatState) apply.combatState = patch.combatState;
      if (patch.playthroughStats)
        apply.playthroughStats = patch.playthroughStats;
      if (Object.keys(apply).length) store.setState(apply);
      const cs = store.getState().combatState;
      if (cs.currentPlayerHp.lte(0) || cs.currentEnemyHp.lte(0)) break;
      if (
        now >= T0 + maxMs &&
        cs.processedCombatTime >= T0 + maxMs - STEP_MS &&
        !cs.combatCatchupPending
      )
        break;
    }
    const cs = store.getState().combatState;
    return {
      // The game checks the enemy first: both at 0 on the same tick is a victory (main chunk ~13421-13445).
      won: cs.currentEnemyHp.lte(0),
      bothDead: cs.currentEnemyHp.lte(0) && cs.currentPlayerHp.lte(0),
      timeMs: cs.processedCombatTime - T0,
      playerHp: cs.currentPlayerHp,
      enemyHp: cs.currentEnemyHp,
      enemyMaxHp: cs.enemyMaxHp,
      statuses: cs.statuses,
      playerStatuses: cs.statuses.player,
      randomCalls: randomCalls(),
    };
  } finally {
    restoreRandom();
  }
}
