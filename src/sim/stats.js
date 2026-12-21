// Pure statistics helpers. No NaN or Infinity ever leaves these functions as a displayed value.

/** 95% Wilson score interval for wins out of n. */
export function wilson(wins, n) {
  if (n <= 0) return { low: 0, high: 1 };
  const z = 1.959963984540054;
  const p = wins / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    low: wins === 0 ? 0 : Math.max(0, centre - half),
    high: wins === n ? 1 : Math.min(1, centre + half),
  };
}

/** Linear-interpolated quantile (q in 0..1). NaN for an empty list. */
export function quantile(values, q) {
  if (!values.length) return NaN;
  const s = Float64Array.from(values).sort();
  const pos = (s.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** Equal-width histogram; the maximum lands in the last bin. Values outside an explicit range are dropped. */
export function histogram(values, bins, range) {
  let [lo, hi] = range ?? [Infinity, -Infinity];
  if (!range)
    for (const v of values) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = 0;
    hi = 1;
  }
  if (hi === lo) hi = lo + 1; // all-identical values: one-unit-wide range instead of dividing by zero
  const width = (hi - lo) / bins;
  const edges = Array.from({ length: bins + 1 }, (_, i) => lo + i * width);
  const counts = new Array(bins).fill(0);
  for (const v of values) {
    if (v < lo || v > hi) continue;
    counts[Math.min(bins - 1, Math.floor((v - lo) / width))]++;
  }
  return { edges, counts };
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms)) return "unknown";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  if (d < 365) return `${d}d ${h % 24}h`;
  return "over a year";
}

/**
 * ETA readings.
 * fightLength: how long a winning fight lasts (median, 5th and 95th percentile), null if there are no wins.
 * timeToFirstWin: expected 1/p attempts, each mean-fight long, with the retry gap between attempts.
 */
export function etaTexts({ p, meanFightMs, winMs, retryGapMs }) {
  const fightLength = winMs.length
    ? {
        median: quantile(winMs, 0.5),
        p5: quantile(winMs, 0.05),
        p95: quantile(winMs, 0.95),
      }
    : null;
  if (!(p >= 1e-4) || !Number.isFinite(meanFightMs)) {
    return {
      fightLength,
      timeToFirstWin: { ms: null, text: "effectively never" },
    };
  }
  const attempts = 1 / p;
  const ms = attempts * meanFightMs + (attempts - 1) * retryGapMs;
  return { fightLength, timeToFirstWin: { ms, text: formatDuration(ms) } };
}
