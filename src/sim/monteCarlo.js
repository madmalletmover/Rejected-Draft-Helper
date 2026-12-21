// Runs many fights and keeps only aggregates (never per-fight logs).
import { runFight } from "../engine/fight.js";

export function emptyAggregate() {
  return {
    n: 0,
    wins: 0,
    capped: 0,
    winTimesMs: [],
    lossTimesMs: [],
    winHpFractions: [],
    leftFracs: [],
    causes: {},
    running: [],
  };
}

const yieldToLoop = () => new Promise((r) => setTimeout(r, 0));

/**
 * Fight i uses seed `seed + i`, so any run reproduces exactly.
 * opts: { seed, maxMs?, fightFn?, onProgress?(done, snapshot), signal? }
 * Resolves with the partial aggregate if the signal aborts.
 */
export async function runBatch(input, iterations, opts) {
  const {
    seed,
    maxMs = 3_600_000,
    fightFn = runFight,
    onProgress,
    signal,
  } = opts;
  const agg = emptyAggregate();
  const tick = Math.max(1, Math.ceil(iterations / 100)); // one progress point per 1%
  for (let i = 0; i < iterations; i++) {
    const r = fightFn(input, { seed: seed + i, maxMs });
    agg.n++;
    if (r.won) {
      agg.wins++;
      agg.winTimesMs.push(r.timeMs);
      agg.winHpFractions.push(r.hpFraction);
    } else agg.lossTimesMs.push(r.timeMs);
    if (Number.isFinite(r.enemyHpFrac)) agg.leftFracs.push(r.enemyHpFrac);
    if (r.capped) agg.capped++;
    agg.causes[r.cause] = (agg.causes[r.cause] ?? 0) + 1;
    if (agg.n % tick === 0 || agg.n === iterations) {
      agg.running.push(agg.wins / agg.n);
      onProgress?.(agg.n, agg);
      if (signal?.aborted) break;
      await yieldToLoop(); // lets Stop clicks and progress paints through
    }
  }
  return agg;
}
