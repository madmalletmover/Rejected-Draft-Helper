// Compares a parsed combat log with simulated fights. It reports what matches and what does not, and never
// declares the simulator wrong from one fight: a value outside the simulated range is a prompt to paste more logs.

const MIN_MATCHED = 30;

function quantile(sorted, q) {
  const pos = (sorted.length - 1) * q,
    lo = Math.floor(pos),
    hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Share of values below `x`, counting ties as half. */
function rankOf(values, x) {
  let below = 0,
    equal = 0;
  for (const v of values) {
    if (v < x) below++;
    else if (v === x) equal++;
  }
  return (below + equal / 2) / values.length;
}

function row(name, real, values, slack = 0, minN = MIN_MATCHED) {
  if (values.length < minN)
    return { name, real, n: values.length, verdict: "too few" };
  const s = Float64Array.from(values).sort();
  const rank = rankOf(s, real);
  return {
    name,
    real,
    n: s.length,
    rank,
    sim: {
      p5: quantile(s, 0.05),
      p50: quantile(s, 0.5),
      p95: quantile(s, 0.95),
    },
    verdict:
      rankOf(s, real + slack) < 0.025 || rankOf(s, real - slack) > 0.975
        ? "outside"
        : "inside",
  };
}

/**
 * @param parsed output of parseCombatLog
 * @param ctx { samples: [{won, timeMs, enemyHp, statuses:{player,enemy}}], enemyMaxHp: number, saveStats: {name: number}, enemyStats: {hasteChance, brittleChance, frailtyChance, execute} }
 */
export function compareLog(parsed, ctx) {
  const wantWin = parsed.outcome === "Victory";
  const endState = parsed.outcome === "Victory" || parsed.outcome === "Defeat";
  const same = ctx.samples.filter((s) => s.won === wantWin);
  const near = (tol) =>
    same.filter(
      (s) =>
        Math.abs(s.timeMs / 1000 - parsed.durationS) <= parsed.durationS * tol,
    );
  let matched = near(0.05),
    window = 5;
  if (matched.length < MIN_MATCHED) {
    matched = near(0.15);
    window = 15;
  }

  const rows = [];
  if (endState) {
    rows.push(
      row(
        "fight length (s)",
        parsed.durationS,
        same.map((s) => s.timeMs / 1000),
      ),
    );
    if (
      !wantWin &&
      parsed.totals?.damageToEnemy != null &&
      parsed.totals.healingToEnemy === 0
    )
      rows.push(
        row(
          "enemy HP left",
          ctx.enemyMaxHp - parsed.totals.damageToEnemy,
          matched.map((s) => s.enemyHp),
        ),
      );
    for (const side of ["enemy", "player"])
      for (const [k, v] of Object.entries(parsed.statuses?.[side] ?? {}))
        rows.push(
          row(
            `${side} ${k}`,
            v,
            matched.map((s) => s.statuses?.[side]?.[k] ?? 0),
            parsed.statusSlack?.[side]?.[k] ?? 0,
          ),
        );
  }

  const stats = Object.entries(parsed.chances ?? {})
    .filter(([k]) => ctx.saveStats[k] != null)
    .map(([name, log]) => ({
      name,
      log,
      save: ctx.saveStats[name],
      ok: Math.abs(log - ctx.saveStats[name]) <= 0.011,
    }));

  const enemy = [];
  const e = parsed.enemy ?? {},
    g = ctx.enemyStats ?? {};
  const add = (name, log, game) => {
    if (log != null && game != null)
      enemy.push({ name, log, game, ok: log === game });
  };
  add("enemy haste chance", e.hasteChance, g.hasteChance);
  add("enemy brittle chance", e.brittleChanceBase, g.brittleChance);
  add("enemy frailty chance", e.frailtyChanceBase, g.frailtyChance);
  add(
    "execute multiplier",
    e.executeMultiplier,
    g.execute != null ? g.execute / 100 : undefined,
  );

  return {
    rows,
    stats,
    enemy,
    matched: matched.length,
    window,
    sameOutcome: same.length,
  };
}
