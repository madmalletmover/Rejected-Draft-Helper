// Connects the run planner to the real game engine and the fight runner.
import {
  useGameStore,
  sketches,
  victoryDecaySum,
  rewardDecayNumber,
  statMeta,
  currencyBase,
  currencyScale,
  shopUpgrades,
  shopUnlocked,
  autoBuyCandidates,
} from "../../build/engine.js";
import { buildFightInput, runFight, loadSave } from "../engine/fight.js";
import { wilson } from "./stats.js";
import { planRun } from "./runPlan.js";

/** Ids of the sketches in the current redraw that are not at the maximum number of victories yet. */
export function unmaxedInRun() {
  const st = useGameStore.getState();
  const max = st.fundamentals.maxVictories;
  return [...st.availableSketches].filter(
    (id) => Object.hasOwn(sketches, id) && (st.sketchVictories[id] || 0) < max,
  );
}

/** The run's current state of one sketch: victories so far out of the maximum. */
export function victoriesOf(id) {
  const st = useGameStore.getState();
  return {
    victories: st.sketchVictories[id] || 0,
    max: st.fundamentals.maxVictories,
  };
}

/**
 * Gives a sketch all the victories it still needs, through the game's own reward code (the same call the game makes for
 * a win), so decay, boosts, the stat multiplier and the glossary unlock all apply as in play. Changes the live game state.
 */
export function grantSketch(id) {
  const store = useGameStore;
  const s = store.getState();
  const sk = sketches[id];
  const w = s.sketchVictories[id] || 0;
  const L = Math.max(0, s.fundamentals.maxVictories - w);
  const decay = rewardDecayNumber(s.fundamentals.rewardDecay);
  const sum = victoryDecaySum(w, L, decay);
  const sumImmune =
    decay !== 1 && sk.rewards.some((r) => statMeta[r.statName]?.isDecayImmune)
      ? victoryDecaySum(w, L, 1)
      : sum;
  const z = {};
  for (const r of sk.rewards) {
    const f = statMeta[r.statName]?.isDecayImmune ? sumImmune : sum;
    z[r.statName] = (z[r.statName] ?? r.amount.times(0)).plus(
      r.amount.times(f),
    );
  }
  // Currency rewards, computed the way the game's win path does: base amount, then the universe scaling, then the decay sum.
  const cz = {};
  for (const r of sk.currencyRewards ?? []) {
    const base = currencyBase(r.amount, r.name, s.fundamentals);
    const amt = currencyScale(base, r.name, s.multiverse).times(sum);
    cz[r.name] = (cz[r.name] ?? amt.times(0)).plus(amt);
  }
  const before = s.playerStats;
  store.getState().processCombatRewards(id, L, z, cz, 0, "showdown");
  const after = store.getState().playerStats;
  const statChanges = [];
  for (const k of Object.keys(after)) {
    const a = before[k],
      b = after[k];
    if (typeof a?.eq !== "function" || typeof b?.eq !== "function" || a.eq(b))
      continue;
    const ratio = a.eq(0) ? Infinity : b.div(a).toNumber();
    statChanges.push({ stat: k, ratio });
  }
  statChanges.sort(
    (x, y) => Math.abs(Math.log(y.ratio)) - Math.abs(Math.log(x.ratio)),
  );
  return { statChanges, remainingVictories: L };
}

/**
 * Spends the currency the run holds on shop upgrades, through the game's own purchase code (buyMaxUpgrade).
 *  - "none": buys nothing.
 *  - "auto": only the upgrades you have set to auto-buy (the game's own candidate list, which also skips currencies the
 *    current universe blocks), as the game's auto-buy would.
 *  - "all": every unlocked upgrade, in shop order.
 * Repeats until a pass buys nothing (a purchase can unlock the next one). Changes the live game state.
 * Returns { levels, bought: {upgradeId: levelsBought} }.
 */
export function spendCurrency(rule) {
  const store = useGameStore;
  const bought = {};
  let levels = 0;
  if (rule !== "auto" && rule !== "all") return { levels, bought };
  for (let pass = 0; pass < 25; pass++) {
    const s = store.getState();
    const list =
      rule === "auto"
        ? autoBuyCandidates(s).candidates
        : shopUpgrades.filter((u) => shopUnlocked(u, s.skillLevels));
    let gained = 0;
    for (const u of list) {
      const b = store.getState().shopLevels[u.id];
      store.getState().buyMaxUpgrade(u.id);
      const a = store.getState().shopLevels[u.id];
      const n = a && b ? a.minus(b).toNumber() : a ? a.toNumber() : 0;
      if (n > 0) {
        bought[u.id] = (bought[u.id] ?? 0) + n;
        gained += n;
      }
    }
    if (gained === 0) break;
    levels += gained;
  }
  return { levels, bought };
}

/**
 * The stats you would have if every other unmaxed sketch in this run were maxed, the one being fought excepted
 * (sketches that cannot be beaten count too: it is "as if" they were). Returned as stat overrides ready for a fight input.
 * The game state is put back afterwards.
 */
export function statsWithOthersMaxed(enemyId, spend = "none") {
  const store = useGameStore;
  const snap = store.getState();
  const ids = unmaxedInRun().filter((id) => id !== enemyId);
  try {
    for (const id of ids) grantSketch(id);
    const sp = spendCurrency(spend);
    const after = store.getState().playerStats,
      before = snap.playerStats;
    const overrides = {},
      changes = [];
    for (const k of Object.keys(after)) {
      const a = before[k],
        b = after[k];
      if (!a || !b || typeof b.eq !== "function" || a.eq(b)) continue;
      overrides[k] = b.toString();
      changes.push({
        stat: k,
        ratio: a.eq(0) ? Infinity : b.div(a).toNumber(),
      });
    }
    changes.sort(
      (x, y) => Math.abs(Math.log(y.ratio)) - Math.abs(Math.log(x.ratio)),
    );
    return {
      overrides,
      count: ids.length,
      changes,
      levelsBought: sp.levels,
      bought: sp.bought,
    };
  } finally {
    store.setState(snap, true);
  }
}

/**
 * Like statsWithOthersMaxed, but only sketches you can actually beat count. The other unmaxed sketches are tested round
 * by round (with the stats you would have after maxing the ones already counted); one is counted once its win chance
 * reaches `threshold`, and the rest are left out for good, as if they could never be killed. Same game reward code,
 * same optional shop spending. Game state is put back afterwards.
 * Returns { overrides, changes, count, counted, skipped, levelsBought, bought, stopped }.
 */
export async function statsWithBeatableOthersMaxed(
  enemyId,
  {
    fights = 100,
    seed = 424242,
    flow = false,
    spend = "none",
    threshold = 0.01,
    signal,
    onProgress,
    afterGrant,
  } = {},
) {
  const store = useGameStore;
  const deps = makeEngineDeps({ fights, seed, flow, spend });
  const ids = unmaxedInRun().filter((id) => id !== enemyId);
  const before = store.getState().playerStats;
  let after = before;
  let endState = null;
  let levelsBought = 0;
  const bought = {};
  const r = await planRun({
    unmaxed: ids,
    threshold,
    evaluate: deps.evaluate,
    grant: async (id) => {
      const g = await deps.grant(id);
      afterGrant?.(id); // e.g. spend quintessence on skills that have just become buyable
      levelsBought += g.levelsBought ?? 0;
      for (const [k, v] of Object.entries(g.bought ?? {}))
        bought[k] = (bought[k] ?? 0) + v;
      return g;
    },
    snapshot: deps.snapshot,
    restore: (snap) => {
      after = store.getState().playerStats; // the stats with the counted sketches maxed, read just before the state is put back
      endState = store.getState(); // and the whole state, for callers that want to carry on from the end of the run
      deps.restore(snap);
    },
    signal,
    onProgress,
  });
  const overrides = {};
  const changes = [];
  for (const k of Object.keys(after)) {
    const a = before[k],
      b = after[k];
    if (!a || !b || typeof b.eq !== "function" || a.eq(b)) continue;
    overrides[k] = b.toString();
    changes.push({ stat: k, ratio: a.eq(0) ? Infinity : b.div(a).toNumber() });
  }
  changes.sort(
    (x, y) => Math.abs(Math.log(y.ratio)) - Math.abs(Math.log(x.ratio)),
  );
  return {
    overrides,
    changes,
    count: r.maxedInOrder.length,
    counted: r.maxedInOrder,
    skipped: r.stopped ? [] : r.unreachable,
    levelsBought,
    bought,
    stopped: r.stopped,
    endState,
  };
}

export function makeEngineDeps({
  fights = 300,
  seed = 424242,
  flow = false,
  spend = "auto",
} = {}) {
  const store = useGameStore;
  return {
    snapshot: () => store.getState(),
    restore: (snap) => {
      store.setState(snap, true);
      loadSave({ player: snap.playerStats });
    },
    // Fights always start from the stats the game currently shows, so rewards that were just granted count.
    evaluate: async (id) => {
      loadSave({ player: store.getState().playerStats });
      const input = buildFightInput(id, { flow });
      let wins = 0,
        ms = 0;
      const left = [];
      for (let i = 0; i < fights; i++) {
        const r = runFight(input, { seed: seed + i, maxMs: 600_000 });
        if (r.won) wins++;
        ms += r.timeMs;
        left.push(r.enemyHpFrac);
        if (i % 50 === 49) await new Promise((res) => setTimeout(res, 0));
      }
      const ci = wilson(wins, fights);
      left.sort((a, b) => a - b);
      return {
        p: wins / fights,
        n: fights,
        meanMs: ms / fights,
        low: ci.low,
        high: ci.high,
        progress: 1 - left[Math.floor((left.length - 1) / 2)],
      };
    },
    // Gives the sketch all the victories it still needs, through the game's own reward code (the same call the game
    // makes for a win), so boosts, the stat multiplier and the glossary unlock all apply as in play.
    // After each sketch, the money it paid is spent by the chosen rule.
    grant: async (id) => {
      const g = grantSketch(id);
      const sp = spendCurrency(spend);
      return { ...g, levelsBought: sp.levels, bought: sp.bought };
    },
  };
}
