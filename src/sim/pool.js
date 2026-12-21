// Splits a run across Blob workers (browser) or runs in-thread (workerCount 1, tests).
import { runBatch, emptyAggregate } from "./monteCarlo.js";

/** Sums aggregates; arrays concatenate in order. `running` is the cumulative win rate at each 1% of the merged run. */
export function mergeAggregates(list) {
  const out = emptyAggregate();
  for (const a of list) {
    out.n += a.n;
    out.wins += a.wins;
    out.capped += a.capped;
    out.winTimesMs.push(...a.winTimesMs);
    out.lossTimesMs.push(...a.lossTimesMs);
    out.winHpFractions.push(...a.winHpFractions);
    out.leftFracs.push(...(a.leftFracs ?? []));
    for (const [k, v] of Object.entries(a.causes))
      out.causes[k] = (out.causes[k] ?? 0) + v;
  }
  const points = Math.max(0, ...list.map((a) => a.running.length));
  for (let i = 0; i < points; i++) {
    let w = 0,
      c = 0;
    for (const a of list) {
      const j = Math.min(i, a.running.length - 1);
      if (j < 0) continue;
      const done = Math.round((a.n * (j + 1)) / a.running.length); // fights this worker had run at that mark
      w += a.running[j] * done;
      c += done;
    }
    out.running.push(c ? w / c : 0);
  }
  return out;
}

export function defaultWorkerCount() {
  return Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1);
}

/**
 * opts: { seed, maxMs?, onProgress?, signal?, fightFn? (in-thread only), saveText (workers need it), workerSource }
 * workerSource is the text of the worker bundle, supplied by the app build.
 */
export async function runParallel(
  input,
  iterations,
  opts,
  workerCount = defaultWorkerCount(),
) {
  const count = Math.min(workerCount, iterations);
  if (count <= 1) return runBatch(input, iterations, opts);
  const { seed, maxMs, onProgress, signal, saveText, workerSource } = opts;
  if (!workerSource || !saveText)
    throw new Error(
      "runParallel with workers needs opts.saveText and opts.workerSource",
    );
  const url = URL.createObjectURL(
    new Blob([workerSource], { type: "text/javascript" }),
  );
  const base = Math.floor(iterations / count);
  const latest = new Array(count).fill(null);
  const workers = [];
  try {
    const parts = Array.from({ length: count }, (_, k) => {
      const start = k * base;
      return { start, n: k === count - 1 ? iterations - start : base };
    });
    const results = await Promise.all(
      parts.map(
        (part, k) =>
          new Promise((resolve, reject) => {
            const w = new Worker(url);
            workers.push(w);
            w.onerror = (e) => reject(new Error(e.message || "worker failed"));
            w.onmessage = ({ data }) => {
              if (data.type === "error") return reject(new Error(data.message));
              latest[k] = data.aggregate;
              if (data.type === "progress") {
                const merged = mergeAggregates(latest.filter(Boolean));
                onProgress?.(merged.n, merged);
              } else resolve(data.aggregate);
            };
            w.postMessage({
              type: "run",
              saveText,
              input,
              iterations: part.n,
              seed: seed + part.start,
              maxMs,
            });
            signal?.addEventListener(
              "abort",
              () => w.postMessage({ type: "stop" }),
              { once: true },
            );
          }),
      ),
    );
    return mergeAggregates(results);
  } finally {
    for (const w of workers) w.terminate();
    URL.revokeObjectURL(url);
  }
}
