// "What if I redraw now?" Everything here runs the game's own code on the live store:
//  - the game's own redraw action (prestige) pays the pending quintessence and draws the next run (its Math.random is
//    seeded, so a draw can be repeated and many draws can be sampled);
//  - the game's own skill purchases spend that quintessence;
//  - the game's own guarantee toggles decide which guaranteed picks are allowed.
// Game state is only ever changed through those actions; callers snapshot with store.getState() and put it back with
// store.setState(snap, true), as the run planner does.
import { useGameStore, sketches, skillNodes } from "../../build/engine.js";
import { buildFightInput, runFight, loadSave } from "../engine/fight.js";
import { wilson } from "./stats.js";
import {
  statsWithBeatableOthersMaxed,
  grantSketch,
  makeEngineDeps,
} from "./runPlanEngine.js";

const tick = () => new Promise((r) => setTimeout(r, 0));

/** A small seeded generator (mulberry32) standing in for Math.random during the game's redraw. */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Redraws with the game's own redraw action, as if the cooldown were over: the pending quintessence is paid into your
 * quintessence, the next run's sketches are drawn (your guaranteed picks included) and the stats start over.
 * Changes the live game state; the caller puts it back.
 */
export async function redrawWith(seed) {
  const store = useGameStore;
  const before = store.getState().redrawCount;
  const real = Math.random;
  Math.random = seededRandom(seed);
  try {
    store.getState().prestige({ bypassRedrawCooldown: true });
  } finally {
    Math.random = real;
  }
  await tick(); // the game queues a few follow-ups (medal checks) for the next tick
  const s = store.getState();
  if (s.redrawCount !== before + 1)
    throw new Error(
      "The game would not redraw (a cooldown, or this universe cannot take another redraw).",
    );
  loadSave({ player: s.playerStats });
  return s;
}

// How close one fight came to a kill, as a number: a win always beats any loss (1 plus the HP left over). A loss scores
// mostly by how far the enemy's HP came down, on a log scale (so "twice the damage" counts the same at 1e-9 or 1e-3 of
// the way), and a little by how long you lasted compared with your own attack delay, so that HP counts even when you
// die before landing a hit.
const lossScore = (progress) =>
  Math.min(
    0.999,
    Math.max(0, (Math.log10(Math.max(progress, 1e-12)) + 12) / 12),
  );

function fightScore(r, attackMs) {
  if (r.won) return 1 + (r.hpFraction ?? 0);
  const survived = Math.min(1, Math.max(0, (r.timeMs ?? 0) / attackMs));
  return 0.9 * lossScore(1 - (r.enemyHpFrac ?? 1)) + 0.09 * survived;
}

const attackDelayMs = () => {
  const a = useGameStore.getState().playerStats.attackSpeed;
  const n = typeof a?.toNumber === "function" ? a.toNumber() : Number(a);
  return Number.isFinite(n) && n > 0 ? n : 3000;
};

/** A smooth number for "how close am I to killing this sketch with the stats the game shows now" (fixed seeds). */
export function scoreAgainst(
  target,
  { fights = 12, seed = 770001, flow = false } = {},
) {
  loadSave({ player: useGameStore.getState().playerStats });
  const input = buildFightInput(target, { flow });
  const atk = attackDelayMs();
  let sum = 0;
  for (let i = 0; i < fights; i++)
    sum += fightScore(runFight(input, { seed: seed + i, maxMs: 600_000 }), atk);
  return sum / fights;
}

/**
 * Buys skill levels in the order given (each pick is {id, levels}), through the game's own purchase action, as far as
 * they can be bought right now. Returns what could not be bought yet (a parent skill or a glossary requirement may
 * still be missing, or the quintessence ran out): the same shape, with the levels still wanted.
 */
export function applyPicks(picks) {
  const store = useGameStore;
  const want = picks.map((p) => ({ ...p }));
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const p of want) {
      while (p.levels > 0) {
        const q = store.getState().quintessence;
        store.getState().purchaseSkillNode(p.id);
        if (!store.getState().quintessence.lt(q)) break;
        p.levels--;
        progressed = true;
      }
    }
  }
  return want.filter((p) => p.levels > 0);
}

const addPick = (picks, id) => {
  const last = picks.find((p) => p.id === id);
  if (last) last.levels++;
  else picks.push({ id, levels: 1 });
};

/**
 * Greedy spend of the quintessence you hold, one skill level at a time, always the level that brings the most (measured
 * by how much closer it gets you to killing `target`) for the share of your remaining quintessence it costs.
 * Works on the live state (changes it): the skills it buys are bought. Returns {picks, startScore, endScore, steps}.
 */
export async function optimizeSkills(
  target,
  {
    fights = 12,
    seed = 770001,
    flow = false,
    signal,
    onProgress,
    maxSteps = 600,
  } = {},
) {
  const store = useGameStore;
  const sc = () => scoreAgainst(target, { fights, seed, flow });
  const startScore = sc();
  let cur = startScore;
  const picks = [];
  let steps = 0;
  for (; steps < maxSteps; steps++) {
    if (signal?.aborted) break;
    const base = store.getState();
    const q = base.quintessence;
    let best = null;
    for (const id of base.affordableSkillIds ?? []) {
      store.getState().purchaseSkillNode(id);
      const after = store.getState();
      const cost = q.minus(after.quintessence);
      if (cost.gt(0)) {
        const gain = sc() - cur;
        const share = Math.max(cost.div(q).toNumber(), 1e-9);
        if (gain > 1e-9 && (!best || gain / share > best.value))
          best = { id, gain, value: gain / share };
      }
      store.setState(base, true);
    }
    if (!best) break;
    store.getState().purchaseSkillNode(best.id);
    addPick(picks, best.id);
    cur = sc();
    onProgress?.(`skills: ${steps + 1} levels bought`);
    if (steps % 3 === 2) await tick();
  }
  loadSave({ player: store.getState().playerStats });
  return { picks, startScore, endScore: cur, steps };
}

const levelsOf = (state) =>
  Object.fromEntries(
    Object.entries(state.skillLevels).map(([k, v]) => [k, Number(v)]),
  );
const levelDiff = (before, after) =>
  Object.entries(levelsOf(after))
    .map(([id, n]) => ({ id, levels: n - (before[id] ?? 0) }))
    .filter((p) => p.levels > 0);

/**
 * One possible next run, start to finish, for one seed of the redraw's randomness:
 *  1. the game's redraw (pending quintessence paid, next run drawn, stats start over);
 *  2. the quintessence is spent by `qeRule`: "none", "game" (the game's own Buy All, again whenever more becomes buyable)
 *     or "best" (a greedy search for the skills that bring this target closest; see optimizeSkills);
 *  3. every other sketch of the run you can beat is cleared, round by round, as in the run planner;
 *  4. fights against the target with the stats that gives.
 * Fights run on the game's own combat code. The live game state is put back afterwards.
 * `present`: whether the draw put the target in this run. The odds are computed either way ("if it shows up").
 */
export async function nextRunOdds(
  target,
  {
    seed = 1,
    fights = 30,
    evalFights = 100,
    optFights = 8,
    qeRule = "game",
    spend = "auto",
    threshold = 0.01,
    flow = false,
    signal,
    onProgress,
  } = {},
) {
  const store = useGameStore;
  const pre = store.getState();
  try {
    const s0 = await redrawWith(seed);
    const present = s0.availableSketches.includes(target);
    const qeStart = s0.quintessence;
    const plan = (afterGrant) =>
      statsWithBeatableOthersMaxed(target, {
        fights,
        seed: 424242,
        flow,
        spend,
        threshold,
        signal,
        onProgress,
        afterGrant,
      });
    let waiting = [];
    let wantPicks = [];
    if (qeRule === "best") {
      onProgress?.("planning the run once to see what the skills have to beat");
      const first = await plan();
      store.setState(first.endState, true);
      const opt = await optimizeSkills(target, {
        fights: optFights,
        flow,
        signal,
        onProgress,
      });
      wantPicks = opt.picks;
      store.setState(s0, true);
      loadSave({ player: s0.playerStats });
      waiting = applyPicks(wantPicks);
    } else if (qeRule === "game") {
      store.getState().purchaseAllMaxSkills();
    }
    const afterGrant = () => {
      if (qeRule === "game") store.getState().purchaseAllMaxSkills();
      else if (waiting.length) waiting = applyPicks(waiting);
    };
    const r = await plan(afterGrant);
    store.setState(r.endState, true);
    afterGrant(); // whatever is still buyable at the end of the run
    loadSave({ player: store.getState().playerStats });
    const end = store.getState();
    const input = buildFightInput(target, { flow });
    let wins = 0;
    let score = 0;
    const atk = attackDelayMs();
    const left = [];
    for (let i = 0; i < evalFights; i++) {
      const f = runFight(input, { seed: 880001 + i, maxMs: 600_000 });
      if (f.won) wins++;
      score += fightScore(f, atk);
      left.push(f.enemyHpFrac ?? 1);
      if (i % 50 === 49) await tick();
    }
    left.sort((a, b) => a - b);
    const ci = wilson(wins, evalFights);
    return {
      seed,
      present,
      p: wins / evalFights,
      n: evalFights,
      low: ci.low,
      high: ci.high,
      score: score / evalFights,
      progress: 1 - left[Math.floor((left.length - 1) / 2)],
      counted: r.count,
      skipped: r.skipped,
      stopped: r.stopped,
      qeStart,
      qeSpent: qeStart.minus(end.quintessence),
      skillPicks: levelDiff(levelsOf(s0), end),
      waiting,
      draw: s0.availableSketches.length,
    };
  } finally {
    store.setState(pre, true);
    loadSave({ player: pre.playerStats });
  }
}

// ---------------------------------------------------------------- guarantees
const RARITIES = ["scrap", "rough", "framed", "opus", "masterpiece"];
const emptySelections = () =>
  Object.fromEntries(RARITIES.map((r) => [r, new Set()]));

/** The sketches you have guaranteed for the next redraw right now, by rarity. */
export function currentGuarantees() {
  const sel = useGameStore.getState().guaranteedSketchSelections || {};
  return Object.fromEntries(RARITIES.map((r) => [r, [...(sel[r] || [])]]));
}

/** Guarantees a sketch through the game's own toggle (which enforces its slot and unlock rules). True if it is on. */
function tryGuarantee(id) {
  const store = useGameStore;
  const r = sketches[id]?.rarity;
  if (!RARITIES.includes(r)) return false;
  if (store.getState().guaranteedSketchSelections?.[r]?.has(id)) return true;
  store.getState().toggleGuaranteedSketchSelection(id, r);
  return store.getState().guaranteedSketchSelections?.[r]?.has(id) === true;
}

/** Every sketch the game would let you guarantee, with nothing else guaranteed. Live state is put back. */
export function guaranteeCandidates() {
  const store = useGameStore;
  const pre = store.getState();
  const out = [];
  try {
    store.setState({ guaranteedSketchSelections: emptySelections() });
    const cleared = store.getState();
    for (const id of Object.keys(sketches)) {
      if (tryGuarantee(id)) out.push(id);
      store.setState(cleared, true);
    }
  } finally {
    store.setState(pre, true);
  }
  return out;
}

/** Cheap check: can this sketch be beaten with the stats the game shows now? */
async function beatable(id, fights, threshold) {
  const ev = await makeEngineDeps({ fights, seed: 515151 }).evaluate(id);
  return ev.p >= threshold;
}

/**
 * One baseline per redraw seed: with nothing guaranteed, redraw, spend the quintessence the way the game's Buy All
 * would, clear everything you can beat (the target excepted), and keep the end of that run. Returns
 * [{seed, end, present: Set, base: score}].
 */
async function baselines(
  target,
  { seeds, fights, scoreFights, threshold, signal, onProgress },
) {
  const store = useGameStore;
  const out = [];
  for (const seed of seeds) {
    if (signal?.aborted) break;
    const keep = store.getState();
    try {
      onProgress?.(`baseline for redraw ${out.length + 1} of ${seeds.length}`);
      const s0 = await redrawWith(seed);
      store.getState().purchaseAllMaxSkills();
      const r = await statsWithBeatableOthersMaxed(target, {
        fights,
        seed: 424242,
        spend: "auto",
        threshold,
        signal,
        afterGrant: () => store.getState().purchaseAllMaxSkills(),
      });
      store.setState(r.endState, true);
      store.getState().purchaseAllMaxSkills();
      const end = store.getState();
      out.push({
        seed,
        end,
        present: new Set(s0.availableSketches),
        base: scoreAgainst(target, { fights: scoreFights }),
      });
    } finally {
      store.setState(keep, true);
    }
  }
  return out;
}

/** What guaranteeing `id` adds to one baseline: how much closer the target gets (0 if it is already in that draw). */
async function gainOn(b, id, target, { scoreFights, fights, threshold }) {
  if (b.present.has(id))
    return { gain: 0, present: true, beatable: true, after: null };
  const store = useGameStore;
  const keep = store.getState();
  try {
    store.setState(b.end, true);
    loadSave({ player: b.end.playerStats });
    if (!(await beatable(id, fights, threshold)))
      return { gain: 0, present: false, beatable: false, after: null };
    grantSketch(id);
    store.getState().purchaseAllMaxSkills();
    const after = store.getState();
    const score = scoreAgainst(target, { fights: scoreFights });
    return {
      gain: Math.max(0, score - b.base),
      present: false,
      beatable: true,
      after,
      score,
    };
  } finally {
    store.setState(keep, true);
  }
}

/**
 * Ranks the sketches you could guarantee by how much each one brings you closer to killing `target` next run, averaged
 * over several possible redraws (a sketch that is already in a draw adds nothing in that draw). Each is measured on its
 * own, from "nothing guaranteed". Returns the top rows [{id, name, rarity, gain, absent, beatable}], best first.
 */
export async function rankGuarantees(
  target,
  {
    seeds = [101, 102, 103],
    fights = 8,
    scoreFights = 8,
    threshold = 0.01,
    top = 15,
    signal,
    onProgress,
  } = {},
) {
  const store = useGameStore;
  const pre = store.getState();
  try {
    store.setState({ guaranteedSketchSelections: emptySelections() });
    const cands = guaranteeCandidates();
    const bs = await baselines(target, {
      seeds,
      fights,
      scoreFights,
      threshold,
      signal,
      onProgress,
    });
    const rows = [];
    for (const [k, id] of cands.entries()) {
      if (signal?.aborted) break;
      if (k % 10 === 0)
        onProgress?.(`trying guarantees: ${k} of ${cands.length}`);
      let sum = 0,
        absent = 0,
        beat = 0;
      for (const b of bs) {
        const g = await gainOn(b, id, target, {
          scoreFights,
          fights,
          threshold,
        });
        sum += g.gain;
        if (!g.present) absent++;
        if (g.beatable) beat++;
      }
      rows.push({
        id,
        name: sketches[id].name,
        rarity: sketches[id].rarity,
        gain: bs.length ? sum / bs.length : 0,
        absent: bs.length ? absent / bs.length : 0,
        beatable: bs.length ? beat / bs.length : 0,
      });
      if (k % 5 === 4) await tick();
    }
    rows.sort((a, b) => b.gain - a.gain);
    return rows.slice(0, top);
  } finally {
    store.setState(pre, true);
    loadSave({ player: pre.playerStats });
  }
}

/**
 * Builds a guarantee set pick by pick: the sketch that helps most, then the one that helps most on top of it, and so
 * on, as long as the game's own slot rules still allow it and something still helps. The first round tries every
 * allowed sketch; later rounds only the `shortlist` best of it. Returns {picks: [{id, name, rarity, gain}], rounds}.
 */
export async function bestGuaranteeSet(
  target,
  {
    seeds = [101, 102, 103],
    fights = 8,
    scoreFights = 8,
    threshold = 0.01,
    shortlist = 20,
    maxPicks = 12,
    signal,
    onProgress,
  } = {},
) {
  const store = useGameStore;
  const pre = store.getState();
  try {
    store.setState({ guaranteedSketchSelections: emptySelections() });
    const cleared = store.getState();
    const bs = await baselines(target, {
      seeds,
      fights,
      scoreFights,
      threshold,
      signal,
      onProgress,
    });
    let cands = guaranteeCandidates();
    let sel = cleared; // the game state with the picks so far toggled on, to enforce its slot rules
    const picks = [];
    const mean = async (id) => {
      let sum = 0;
      for (const b of bs)
        sum += (await gainOn(b, id, target, { scoreFights, fights, threshold }))
          .gain;
      return bs.length ? sum / bs.length : 0;
    };
    for (let round = 0; round < maxPicks && cands.length; round++) {
      if (signal?.aborted) break;
      onProgress?.(
        `guarantee pick ${round + 1}: trying ${cands.length} sketches`,
      );
      const scored = [];
      for (const [k, id] of cands.entries()) {
        if (signal?.aborted) break;
        // does the game still let this one in on top of the picks so far?
        store.setState(sel, true);
        const ok = tryGuarantee(id);
        store.setState(cleared, true);
        if (!ok) continue;
        scored.push({ id, gain: await mean(id) });
        if (k % 5 === 4) await tick();
      }
      scored.sort((a, b) => b.gain - a.gain);
      const best = scored[0];
      if (!best || best.gain <= 1e-6) break;
      store.setState(sel, true);
      tryGuarantee(best.id);
      sel = store.getState();
      store.setState(cleared, true);
      picks.push({
        id: best.id,
        name: sketches[best.id].name,
        rarity: sketches[best.id].rarity,
        gain: best.gain,
      });
      // fold the pick into every baseline, then only re-test the best of this round
      for (const b of bs) {
        const g = await gainOn(b, best.id, target, {
          scoreFights,
          fights,
          threshold,
        });
        if (g.after) {
          b.end = g.after;
          b.base = g.score;
        }
        b.present.add(best.id);
      }
      cands = scored.slice(1, 1 + shortlist).map((x) => x.id);
    }
    return { picks, rounds: picks.length };
  } finally {
    store.setState(pre, true);
    loadSave({ player: pre.playerStats });
  }
}

/** Puts exactly these sketches in the guaranteed slots (through the game's toggle). Returns the ones it refused. */
export function setGuarantees(ids) {
  useGameStore.setState({ guaranteedSketchSelections: emptySelections() });
  return ids.filter((id) => !tryGuarantee(id));
}

/** Runs `fn` with exactly these sketches guaranteed, then puts the guarantees (and everything else) back. */
export async function withGuarantees(ids, fn) {
  const store = useGameStore;
  const pre = store.getState();
  try {
    const refused = setGuarantees(ids);
    return await fn(refused);
  } finally {
    store.setState(pre, true);
    loadSave({ player: pre.playerStats });
  }
}

const nodeById = new Map(skillNodes.map((n) => [n.id, n]));
/** A skill's name and what one level does, as the game words it. */
export function skillInfo(id) {
  const n = nodeById.get(id);
  return { name: n?.name ?? id, description: n?.description ?? "" };
}
