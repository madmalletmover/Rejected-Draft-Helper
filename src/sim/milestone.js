// Milestone planner: how much of a currency you would earn this run by killing what is left, against the next
// concept milestone (the game's own threshold, on total earned). Payouts come from the game's own reward code
// (decay, booster, brush multipliers), so brushes and the booster are included; the game state is put back afterwards.
import { useGameStore, milestoneThresholds } from "../../build/engine.js";
import {
  grantSketch,
  unmaxedInRun,
  statsWithBeatableOthersMaxed,
} from "./runPlanEngine.js";

const N = (x) => Number(x.toString());

/** Brushes in the collection that multiply `currency` rewards, best first. */
export function brushOptions(currency) {
  const c = useGameStore.getState().multiverse.collectibles;
  const key = `reward:${currency}`;
  return (c?.brushes ?? [])
    .filter((b) => b.effects?.[key] > 0 && !b.toBeRecycled)
    .map((b) => ({
      id: b.id,
      multiplier: b.effects[key],
      equipped: (c.equipped ?? []).includes(b.id),
    }))
    .sort((a, b) => b.multiplier - a.multiplier);
}

function boosterSlots(s) {
  return 1 + (s.fundamentals.rewardBoosterUses || 0);
}

/**
 * Plans a currency milestone. Returns { currency, earned, target, need, scenarios, ceiling, brush, boosterSlots, boosted }.
 * Each scenario: { id, label, total, crosses, gains: [{id, amount}] in kill order, counted, skipped }.
 *  current: what you can beat with the brush you have equipped now.
 *  brush:   the same with your best brush for this currency equipped (only if you own one that is not equipped).
 *  booster: the brush scenario with the reward booster moved onto the biggest payers (only if a booster exists).
 * `ceiling` is the total from every sketch left, beatable or not, with the best brush.
 */
export async function milestonePlan(
  currency = "Wax",
  {
    fights = 30,
    seed = 424242,
    flow = false,
    threshold = 0.01,
    signal,
    onProgress,
  } = {},
) {
  const store = useGameStore;
  const s0 = store.getState();
  const target = milestoneThresholds[s0.conceptMilestones[currency] || 0];
  if (!target) return { currency, maxed: true, scenarios: [] };
  const earned = s0.totalEarnedCurrencies[currency];
  const out = {
    currency,
    earned,
    target,
    need: target.minus(earned),
    scenarios: [],
    brush: null,
    boosterSlots: boosterSlots(s0),
    boosted: [...s0.boostedSketchIds],
  };
  const total = () => store.getState().totalEarnedCurrencies[currency];

  const scenario = async (id, label, setup) => {
    store.setState(s0, true);
    setup?.();
    let prev = total();
    const gains = [];
    const r = await statsWithBeatableOthersMaxed("", {
      fights,
      seed,
      flow,
      threshold,
      signal,
      onProgress,
      afterGrant: (sid) => {
        const t = total();
        gains.push({ id: sid, amount: t.minus(prev) });
        prev = t;
      },
    });
    const sc = {
      id,
      label,
      total: gains.length ? prev : earned,
      gains,
      counted: r.counted.length,
      skipped: r.skipped.length,
    };
    sc.crosses = sc.total.gte(target);
    out.scenarios.push(sc);
    return sc;
  };

  try {
    await scenario("current", "Kill what you can beat, brush as equipped");
    const best = brushOptions(currency).find((b) => !b.equipped);
    if (best) {
      // Put it in a free slot if the game has one, else in slot 0 (replacing what is there).
      const equip = () => {
        const c = store.getState().multiverse.collectibles;
        const free = [0, 1].find((i) => !c.equipped?.[i]);
        if (free !== undefined) store.getState().equipBrush(best.id, free);
        if (
          !store.getState().multiverse.collectibles.equipped.includes(best.id)
        )
          store.getState().equipBrush(best.id, 0);
      };
      store.setState(s0, true);
      equip();
      if (store.getState().multiverse.collectibles.equipped.includes(best.id)) {
        out.brush = best;
        out.equipBrush = equip;
        const sc = await scenario(
          "brush",
          "… with your best brush equipped",
          equip,
        );
        if (s0.rewardBoosterUnlocked) {
          const top = [...sc.gains]
            .sort((a, b) => N(b.amount) - N(a.amount))
            .slice(0, boosterSlots(s0))
            .map((g) => g.id);
          out.boostTargets = top;
          await scenario(
            "booster",
            "… and the booster on the biggest payers",
            () => {
              equip();
              store.setState({ boostedSketchIds: new Set(top) });
            },
          );
        }
      }
    }
    // Everything left, beatable or not, with the best brush: the ceiling.
    store.setState(s0, true);
    if (out.brush) out.equipBrush();
    for (const id of unmaxedInRun()) grantSketch(id);
    out.ceiling = total();
    delete out.equipBrush;
  } finally {
    store.setState(s0, true);
  }
  return out;
}
