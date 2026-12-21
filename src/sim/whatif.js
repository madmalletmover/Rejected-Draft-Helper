// "What if this stat were X times bigger?" Every run uses the same seeds as the baseline, so
// differences come from the stat and not from dice noise.
import { runBatch } from "./monteCarlo.js";

/**
 * @param {{enemyId: string, playerStatOverrides: Record<string,string|number>}} input
 * @param {string[]} stats   stat names to test one at a time
 * @param {number} factor    each stat is multiplied by this (1.1 = +10%)
 * @param {number} iterations fights per run
 * @param {{seed: number, maxMs?: number, baseStats: Record<string, import("break_infinity.js").default>,
 *          fightFn?: Function, runner?: Function, signal?: AbortSignal, onProgress?: (doneRuns: number, totalRuns: number) => void}} opts
 *   baseStats: the save's stats; a stat already overridden in `input` starts from that override instead.
 * @returns {Promise<Array<{stat, winRate, delta, meanMs, progress, progressDelta, skipped?}> & {baseline, baselineMeanMs, baselineProgress, rankedBy}>}
 *   rows sorted by win-chance gain (or by progress gain when the baseline wins under 5%), biggest first.
 */
export async function whatIf(input, stats, factor, iterations, opts) {
  const { baseStats, runner = runBatch, onProgress, signal, ...runOpts } = opts;
  // One run -> win chance, average fight length, and "progress": the median share of the enemy's HP removed (1 for a win).
  const measure = async (inp) => {
    const a = await runner(inp, iterations, { ...runOpts, signal });
    const lens = a.winTimesMs.concat(a.lossTimesMs);
    const left = (a.leftFracs ?? []).slice().sort((x, y) => x - y);
    return {
      winRate: a.n ? a.wins / a.n : 0,
      meanMs: lens.length ? lens.reduce((x, y) => x + y, 0) / lens.length : NaN,
      progress: left.length
        ? 1 - left[Math.floor((left.length - 1) / 2)]
        : null,
    };
  };
  for (const s of stats)
    if (!(s in baseStats)) throw new Error(`unknown stat: ${s}`);
  const total = stats.length + 1;
  const base = await measure(input);
  const baseline = base.winRate;
  onProgress?.(1, total);
  const rows = [];
  for (const [i, stat] of stats.entries()) {
    if (signal?.aborted) break;
    const start = input.playerStatOverrides[stat] ?? baseStats[stat];
    const startD = typeof start === "object" ? start : null;
    if (startD ? startD.eq(0) : Number(start) === 0) {
      rows.push({
        stat,
        winRate: baseline,
        delta: 0,
        meanMs: base.meanMs,
        progress: base.progress,
        progressDelta: 0,
        skipped: "stat is 0, so multiplying changes nothing",
      });
    } else {
      const boosted = startD
        ? startD.times(factor).toString()
        : String(Number(start) * factor);
      const m = await measure({
        ...input,
        playerStatOverrides: { ...input.playerStatOverrides, [stat]: boosted },
      });
      rows.push({
        stat,
        winRate: m.winRate,
        delta: m.winRate - baseline,
        meanMs: m.meanMs,
        progress: m.progress,
        progressDelta:
          m.progress === null || base.progress === null
            ? null
            : m.progress - base.progress,
      });
    }
    onProgress?.(i + 2, total);
  }
  // With almost no wins at the baseline, win chance cannot tell upgrades apart, so rank by progress instead.
  const byProgress = baseline < 0.05 && base.progress !== null;
  rows.sort((a, b) =>
    byProgress
      ? (b.progressDelta ?? 0) - (a.progressDelta ?? 0) || b.delta - a.delta
      : b.delta - a.delta,
  );
  rows.baseline = baseline;
  rows.baselineMeanMs = base.meanMs;
  rows.baselineProgress = base.progress;
  rows.rankedBy = byProgress ? "progress" : "win chance";
  return rows;
}
