// "What can I kill in this run?" Works on the sketches still unmaxed in the current redraw.
// Round by round: test each one with the stats you have now, "max" the ones you can already beat (the game's own
// reward routine applies their combined rewards), then test the rest again with the new stats, until nothing changes.
// The game state is always put back afterwards.

/**
 * @param {{unmaxed: string[], threshold: number, maxRounds?: number,
 *   evaluate: (id: string) => Promise<{p: number, n: number, meanMs: number, low?: number, high?: number}>,
 *   grant: (id: string) => Promise<{statChanges: Array<{stat: string, ratio: number}>, remainingVictories: number}>,
 *   snapshot: () => any, restore: (snap: any) => void,
 *   signal?: AbortSignal, onProgress?: (msg: string) => void}} o
 */
export async function planRun({
  unmaxed,
  threshold,
  maxRounds = 25,
  evaluate,
  grant,
  snapshot,
  restore,
  signal,
  onProgress,
}) {
  const snap = snapshot();
  const rounds = [];
  const maxedInOrder = [];
  let remaining = [...unmaxed];
  let stopped = false;
  try {
    for (let n = 1; n <= maxRounds && remaining.length; n++) {
      const evals = [];
      for (const id of remaining) {
        if (signal?.aborted) {
          stopped = true;
          break;
        }
        onProgress?.(`round ${n}: testing ${id}`);
        evals.push({ id, ...(await evaluate(id)) });
      }
      if (stopped) break;
      const winners = evals.filter((e) => e.p >= threshold);
      const granted = [];
      for (const w of winners) {
        if (signal?.aborted) {
          stopped = true;
          break;
        }
        onProgress?.(`round ${n}: maxing ${w.id}`);
        granted.push({ id: w.id, ...(await grant(w.id)) });
        maxedInOrder.push(w.id);
      }
      rounds.push({ n, evals, granted });
      if (stopped || !granted.length) break;
      remaining = remaining.filter((id) => !granted.some((g) => g.id === id));
    }
  } finally {
    restore(snap);
  }
  const last = rounds.at(-1);
  const unreachable = stopped
    ? []
    : remaining.filter((id) => !maxedInOrder.includes(id));
  return {
    rounds,
    maxedInOrder,
    unreachable,
    stopped,
    finalEvals: last?.evals ?? [],
  };
}
