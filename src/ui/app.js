import {
  sketches,
  da,
  wt,
  Li,
  BUILT_FOR,
  Decimal,
} from "../../build/engine.js";
import { importSave, SaveError } from "../save/importSave.js";
import { loadSave, buildFightInput, runFight } from "../engine/fight.js";
import { retryGapSeconds } from "../save/retryGap.js";
import { runParallel } from "../sim/pool.js";
import { wilson, histogram, etaTexts } from "../sim/stats.js";
import { whatIf } from "../sim/whatif.js";
import { planRun } from "../sim/runPlan.js";
import {
  unmaxedInRun,
  victoriesOf,
  makeEngineDeps,
  statsWithOthersMaxed,
  statsWithBeatableOthersMaxed,
} from "../sim/runPlanEngine.js";
import { useGameStore } from "../../build/engine.js";
import { parseCombatLog } from "../sim/combatLog.js";
import { compareLog } from "../sim/logCompare.js";
import { readableLog, logToText } from "../sim/logView.js";
import { eraserDivisor } from "../engine/oracle.js";
import {
  nextRunOdds,
  rankGuarantees,
  bestGuaranteeSet,
  withGuarantees,
  currentGuarantees,
  skillInfo,
} from "../sim/nextRun.js";
import { parseStartStatuses } from "../sim/startStatuses.js";
import {
  fmtNum as fmtPlain,
  fmtDuration,
  fmtPct,
  setNumFormat,
  getNumFormat,
  NUM_FORMATS,
} from "./format.js";
import { milestonePlan } from "../sim/milestone.js";
import { drawWinLose, drawConvergence, drawHistogram } from "./charts.js";
import { VERSION, CHANGELOG, versionLabel } from "./version.js";

/* global __WORKER_SOURCE__ */
const $ = (id) => document.getElementById(id);
// Numbers in generated HTML keep their raw value, so changing the number style re-writes them in place.
const fmtNum = (x) =>
  x === undefined || x === null
    ? "–"
    : `<span class="num" data-n="${x.toString()}">${fmtPlain(x)}</span>`;
// Green / amber / red by win chance.
const grade = (p) => (p >= 0.9 ? "good" : p >= 0.1 ? "mid" : "bad");
const pctC = (p) => `<span class="${grade(p)}">${fmtPct(p)}</span>`;
const sign = (x) => (x > 0.0005 ? "good" : x < -0.0005 ? "bad" : "");
const S = {
  save: null,
  saveText: null,
  sketchId: null,
  agg: null,
  ctl: null,
  input: null,
  speed: 1,
  overrides: {},
};

// __BUILD_STAMP__ is injected by scripts/build-app.mjs
const STAMP = typeof __BUILD_STAMP__ === "undefined" ? null : __BUILD_STAMP__;
$("versionLine").textContent = `${versionLabel(STAMP)} · game v${BUILT_FOR}`;
$("changelog").innerHTML = CHANGELOG.map(
  (c) =>
    `<li><b>v${c.version}</b><ul>${c.notes.map((n) => `<li>${n}</li>`).join("")}</ul></li>`,
).join("");

const LIMITS = [
  "Fights start with no status effects, at full HP, and not in “flow state” unless you tick the box or use “Start like a chained fight” (in the game's auto-challenge / auto-advance chain, a fight begins with the HP and buffs/debuffs the last won fight ended with, so a chain is harder than a fresh start) (flow state = the fight starts within 5 seconds of a win; your first attack then comes sooner by your flow-state level %). Fights you start after a loss are never in flow, because the death cooldown is longer than 5 seconds.",
  "Your stats are the ones the game recomputes from the save (gear, skills, meditation buffs saved with it). If they differ from the numbers stored in the save you get a warning.",
  "Your save's own rules run as in the game, for example your Seppuku setting (fleeing/dying on a status threshold) and the max-victories pause. A Seppuku exit counts as a loss here, and the “likely cause” of a loss is a best guess from the final state.",
  "Random rolls use the game's formulas but a different random sequence, so single fights differ and only averages over many fights are comparable.",
  "Rewards, drops, progress, meditation minigames, training dummies' timed mode and everything outside the fight itself are not simulated, except in the run planner and the “other sketches maxed” option: there each sketch's stat and currency rewards are credited through the game's own reward code, and the currency is spent on shop upgrades by the rule you pick (your auto-buy upgrades by default). Not modelled there: the time it takes to earn the victories, the order you would really buy in over time, and rewards from sketches outside the current redraw.",
  "“Next redraw” runs the game's own redraw on a copy of your save, but the draw is random: each redraw tried is one possible draw (seeded), the odds are “if the sketch shows up”, and the redraw cooldown, the time to earn the victories and deaths on the way are not modelled. The skill search is greedy, not a proven best.",
];
$("limits").innerHTML = LIMITS.map((t) => `<li>${t}</li>`).join("");

/* ---------- save import ---------- */
function msg(el, kind, text) {
  const d = document.createElement("div");
  d.className = `msg ${kind}`;
  d.textContent = text;
  el.appendChild(d);
}

async function handleFile(file, handle) {
  const box = $("saveMsgs");
  box.textContent = "";
  $("saveInfo").textContent = "Reading…";
  try {
    const text = await file.text();
    const save = await importSave(text);
    loadSave(save);
    S.save = save;
    S.saveText = text;
    S.overrides = {};
    S.fileName = file.name;
    if (handle !== undefined) S.handle = handle;
    S.importedAt = new Date();
    $("gapSec").value = String(+retryGapSeconds(save.state).toFixed(2));
    try {
      S.speed = Number(Li(save.state)) || 1;
    } catch {
      S.speed = 1;
    }
    $("saveInfo").innerHTML =
      `<b>${file.name}</b> · read at ${S.importedAt.toLocaleTimeString()}<br>slot ${save.slot ?? "?"} · game v${String(save.gameVersion).replace(/^v/, "")} · saved ${save.savedAt ? new Date(save.savedAt).toLocaleString() : "unknown"}<br>game speed ×${fmtNum(S.speed)} · last enemy: ${sketches[save.lastEnemyId]?.name ?? save.lastEnemyId ?? "none"}`;
    for (const w of save.warnings) msg(box, "warn", w);
    buildSketchList(save.lastEnemyId);
    buildStatsTable();
    buildWhatIfList();
    $("runBtn").disabled = false;
    $("wiRun").disabled = false;
    $("logRun").disabled = false;
    $("sweepRun").disabled = false;
    $("planRun").disabled = false;
    $("msRun").disabled = false;
    $("reimportBtn").disabled = false;
  } catch (e) {
    S.save = null;
    $("runBtn").disabled = true;
    $("wiRun").disabled = true;
    $("sweepRun").disabled = true;
    $("planRun").disabled = true;
    $("msRun").disabled = true;
    $("pinBtn").disabled = true;
    $("saveInfo").textContent = "";
    msg(
      box,
      "err",
      e instanceof SaveError
        ? e.message
        : `Could not read that file: ${e?.message ?? e}`,
    );
  }
}
// Where the browser allows it, keep a handle to the chosen file so Re-import can read it again without a new pick.
// Chrome's file-handle picker refuses anything under ~/Library, where Mac saves live.
const IS_MAC = /Mac/.test(navigator.platform);
if (IS_MAC)
  $("savePath").innerHTML =
    "Saves live in <code>~/Library/Application Support/Rejected Draft/saves/steam/</code><br>Library is hidden: in the file dialog press ⌘⇧G and paste that path.";
$("pickBtn").onclick = async () => {
  if (!IS_MAC && window.showOpenFilePicker) {
    try {
      const [h] = await window.showOpenFilePicker({
        types: [
          {
            description: "Save file",
            accept: { "application/json": [".json"] },
          },
        ],
      });
      return handleFile(await h.getFile(), h);
    } catch (e) {
      if (e?.name === "AbortError") return;
    }
  }
  $("file").value = ""; // so that picking the same file again still loads it
  $("file").click();
};
$("reimportBtn").onclick = async () => {
  if (S.handle) {
    try {
      return handleFile(await S.handle.getFile(), S.handle);
    } catch {
      /* permission lost: fall back to the picker below */
    }
  }
  $("pickBtn").click();
};
$("file").onchange = (e) =>
  e.target.files[0] && handleFile(e.target.files[0], null);
const drop = $("drop");
drop.ondragover = (e) => {
  e.preventDefault();
  drop.classList.add("over");
};
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  e.dataTransfer.files[0] && handleFile(e.dataTransfer.files[0]);
};

/* ---------- sketch picker ---------- */
const RARITY_ORDER = [
  "scrap",
  "rough",
  "framed",
  "opus",
  "masterpiece",
  "artist",
];
function allSketches() {
  return Object.values(sketches).sort(
    (a, b) =>
      RARITY_ORDER.indexOf(a.rarity) - RARITY_ORDER.indexOf(b.rarity) ||
      a.name.localeCompare(b.name),
  );
}
function buildSketchList(selectId) {
  S.sketchId = sketches[selectId]
    ? selectId
    : (S.sketchId ?? allSketches()[0].id);
  renderSketchOptions();
}
function fillChainSketches() {
  const sel = $("chainFrom");
  const keep = sel.value;
  sel.textContent = "";
  sel.append(new Option("(no chain)", ""));
  for (const s of allSketches())
    sel.append(new Option(`${s.name}  ·  ${s.rarity}`, s.id));
  sel.value = keep;
}
function fillNrTargets() {
  const sel = $("nrTarget");
  const keep = sel.value || S.sketchId;
  sel.textContent = "";
  for (const s of allSketches())
    sel.append(new Option(`${s.name}  ·  ${s.rarity}`, s.id));
  sel.value = sketches[keep] ? keep : S.sketchId;
  const st = useGameStore.getState();
  const g = Object.values(currentGuarantees()).flat();
  $("nrInfo").textContent =
    `Pending quintessence ${decText(st.pendingQuintessence)}, quintessence now ${decText(st.quintessence)}. Guaranteed for the next redraw: ${g.length ? g.map((id) => sketches[id]?.name ?? id).join(", ") : "none"}.`;
  $("nrRun").disabled = false;
}
const scope = () =>
  document.querySelector('input[name="scope"]:checked')?.value ?? "all";
function renderSketchOptions() {
  fillChainSketches();
  fillNrTargets();
  const q = $("filter").value.trim().toLowerCase();
  const sel = $("sketch");
  sel.textContent = "";
  const runIds = S.save?.state?.availableSketches;
  const inRun = runIds ? new Set([...runIds]) : null;
  const runOnly = scope() === "run" && inRun;
  $("scopeCount").textContent = inRun
    ? `(${[...inRun].filter((id) => sketches[id]).length})`
    : "";
  for (const s of allSketches()) {
    if (runOnly && !inRun.has(s.id)) continue;
    if (
      q &&
      !(s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q))
    )
      continue;
    const o = document.createElement("option");
    o.value = s.id;
    o.textContent = `${s.name}  ·  ${s.rarity}`;
    o.selected = s.id === S.sketchId;
    sel.appendChild(o);
  }
  showSketch();
}
/** The eraser choice as a fight-input value: undefined follows the save, true erases, false does not. */
const eraserChoice = () =>
  $("eraser").value === "on"
    ? true
    : $("eraser").value === "off"
      ? false
      : undefined;
function eraserText() {
  const st = S.save?.state;
  if (!st) return "";
  const div = Number(eraserDivisor(st).toString());
  const slots = 1 + (st.fundamentals?.preciseEraserUses || 0);
  return `Eraser divides max HP by ${div.toFixed(4)} (2 × ${Number(wt(st.multiverse, "preciseEraserMultiplier").toString()).toPrecision(8)}, from your save), leaving ${(100 / div).toFixed(2)}% rounded down. ${st.preciseEraserUnlocked ? `You have ${slots} eraser slot${slots === 1 ? "" : "s"}, ${st.erasedSketchIds?.size ?? 0} in use; this tool does not check them.` : "Your save has not unlocked the eraser yet."}`;
}
function enemyStats(id) {
  const sk = sketches[id],
    mv = S.save?.state.multiverse;
  const scaled = sk.rarity === "artist" ? sk.stats : da(sk.stats, mv);
  let hp = scaled.maxHp;
  if (eraserChoice() ?? S.save?.state.erasedSketchIds?.has(id))
    hp = new Decimal(hp).div(eraserDivisor(S.save.state)).floor();
  return { ...scaled, maxHp: hp };
}
function showSketch() {
  const id = S.sketchId,
    sk = sketches[id];
  if (!sk || !S.save) {
    $("sketchInfo").textContent = "";
    return;
  }
  const st = enemyStats(id);
  $("eraserNote").textContent = eraserText();
  $("sketchInfo").innerHTML =
    `<b>${sk.name}</b> (${sk.rarity})${(eraserChoice() ?? S.save.state.erasedSketchIds?.has(id)) ? " · erased" : ""}<br>HP ${fmtNum(st.maxHp)} · attack ${fmtNum(st.attack)} · attack time ${fmtNum(st.attackSpeed)} ms<br>armor ${st.armor === undefined ? "none" : fmtNum(st.armor)} · regen ${st.regen === undefined ? "none" : fmtNum(st.regen)}` +
    buildFightInput(id)
      .notices.map((n) => `<div class="msg warn">${n}</div>`)
      .join("");
}
$("eraser").onchange = showSketch;
$("filter").oninput = renderSketchOptions;
for (const r of document.querySelectorAll('input[name="scope"]')) {
  r.onchange = () => {
    try {
      localStorage.setItem("rdsim-scope", scope());
    } catch {}
    renderSketchOptions();
  };
}
try {
  const saved = localStorage.getItem("rdsim-scope");
  const r = document.querySelector(`input[name="scope"][value="${saved}"]`);
  if (r) r.checked = true;
  const h = Number(localStorage.getItem("rdsim-listheight"));
  if (h >= 110 && h <= 480) $("sketchBox").style.height = `${h}px`;
} catch {}
new ResizeObserver(() => {
  const h = Math.round($("sketchBox").getBoundingClientRect().height);
  if (h < 110) return;
  try {
    localStorage.setItem("rdsim-listheight", String(h));
  } catch {}
}).observe($("sketchBox"));
$("sketch").onchange = (e) => {
  S.sketchId = e.target.value;
  showSketch();
};

/* ---------- editable stats ---------- */
function buildStatsTable() {
  const rows = Object.entries(S.save.player)
    .filter(([, v]) => v && typeof v.eq === "function")
    .sort(([a], [b]) => a.localeCompare(b));
  $("statsTable").innerHTML =
    `<table><tr><th>Stat</th><th>Value in save</th><th>Override</th></tr>${rows.map(([k, v]) => `<tr><td>${k}</td><td title="${v.toString()}">${fmtNum(v)}</td><td><input type="text" data-stat="${k}" placeholder="–" size="10"></td></tr>`).join("")}</table>`;
  $("statsTable").oninput = (e) => {
    const k = e.target.dataset.stat;
    if (!k) return;
    const v = e.target.value.trim();
    if (!v) {
      delete S.overrides[k];
      e.target.style.outline = "";
      return;
    }
    try {
      const d = new Decimal(v);
      if (!Number.isFinite(d.mantissa) || d.lt(0)) throw 0;
      S.overrides[k] = v;
      e.target.style.outline = "";
    } catch {
      delete S.overrides[k];
      e.target.style.outline = "2px solid var(--lose)";
    }
  };
}
$("resetStats").onclick = () => {
  S.overrides = {};
  document.querySelectorAll("#statsTable input").forEach((i) => {
    i.value = "";
    i.style.outline = "";
  });
};

/* ---------- running ---------- */
let paintQueued = false;
function schedulePaint() {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => {
    paintQueued = false;
    paint();
  });
}

function paint() {
  const a = S.agg;
  if (!a) return;
  const losses = a.n - a.wins;
  const ci = wilson(a.wins, a.n);
  $("headline").textContent = a.n ? fmtPct(a.wins / a.n) : "–";
  $("headline").className = "big " + (a.n ? grade(a.wins / a.n) : "");
  const ovr = Object.keys(S.input?.playerStatOverrides ?? {});
  $("headlineSub").textContent =
    `chance to beat ${sketches[S.input.enemyId].name} · ${a.n.toLocaleString()} fights · 95% range ${fmtPct(ci.low)} to ${fmtPct(ci.high)}` +
    (ovr.length ? ` · with overridden: ${ovr.join(", ")}` : "");
  drawWinLose($("cWinLose"), a.wins, losses, a.capped);
  drawConvergence($("cConv"), a.running, a.n);
  const lenAll = a.winTimesMs.concat(a.lossTimesMs);
  if (lenAll.length) {
    const hi = Math.max(...lenAll),
      range = [0, hi || 1];
    drawHistogram(
      $("cLen"),
      [
        {
          hist: histogram(a.winTimesMs, 30, range),
          color: getComputedStyle(document.documentElement)
            .getPropertyValue("--win")
            .trim(),
          name: "wins",
        },
        {
          hist: histogram(a.lossTimesMs, 30, range),
          color: getComputedStyle(document.documentElement)
            .getPropertyValue("--lose")
            .trim(),
          name: "losses",
        },
      ],
      {
        label: "fight length (real time at your game speed)",
        fmtX: fmtDuration,
      },
    );
  } else drawHistogram($("cLen"), [], {});
  drawHistogram(
    $("cHp"),
    [
      {
        hist: histogram(a.winHpFractions, 20, [0, 1]),
        color: getComputedStyle(document.documentElement)
          .getPropertyValue("--win")
          .trim(),
        name: "wins",
      },
    ],
    {
      label: "share of your max HP left",
      fmtX: (v) => Math.round(v * 100) + "%",
    },
  );
  paintEta(a);
  if (a.capped)
    $("runMsgs").innerHTML =
      `<div class="msg warn">${a.capped.toLocaleString()} fights hit the stalemate cap and count as not won.</div>`;
}

function paintEta(a) {
  const el = $("eta");
  if (!a.n) {
    el.textContent = "–";
    return;
  }
  const p = a.wins / a.n;
  const mean =
    a.winTimesMs.concat(a.lossTimesMs).reduce((x, y) => x + y, 0) / a.n;
  const gap = Math.max(0, Number($("gapSec").value) || 0) * 1000;
  const e = etaTexts({
    p,
    meanFightMs: mean,
    winMs: a.winTimesMs,
    retryGapMs: gap,
  });
  const sp = S.speed;
  const fl = e.fightLength;
  const ft = (ms) =>
    `${fmtDuration(ms)} <span class="muted">(${fmtDuration(ms * sp)} of game time)</span>`;
  const basis = `average fight ${fmtDuration(mean)} ÷ win chance ${fmtPct(p)}, counting losses${gap ? ` and a ${fmtDuration(gap)} wait after each (the game's death recovery)` : "; with no wait between attempts"}`;
  const first =
    e.timeToFirstWin.ms === null
      ? `<b>Effectively never</b> <span class="muted">(win chance ${fmtPct(p)} in this run)</span>`
      : `<b>about ${e.timeToFirstWin.text}</b> <span class="muted">(${basis}). Real time at game speed ×${fmtNum(sp)}.</span>`;
  el.innerHTML =
    `<div><b>One winning fight takes</b> ` +
    (fl
      ? `a median of ${ft(fl.median)}; most (90%) fall between ${fmtDuration(fl.p5)} and ${fmtDuration(fl.p95)}.`
      : "–: no wins in this run.") +
    `</div>` +
    `<div style="margin-top:6px"><b>If you keep retrying, your first win takes</b> ${first}</div>`;
}
$("gapSec").oninput = () => S.agg && paintEta(S.agg);

async function run() {
  const iterations = Math.max(1, Math.floor(Number($("iters").value) || 1));
  const maxMs = Math.max(1, Number($("capMin").value) || 60) * 60_000;
  const startOpts = startOptions();
  S.ctl = new AbortController();
  $("runBtn").disabled = true;
  $("stopBtn").disabled = false;
  const ov = await overridesFor(S.sketchId, S.ctl.signal);
  if (!ov) {
    $("runBtn").disabled = false;
    $("stopBtn").disabled = true;
    $("othersNote").textContent = "stopped";
    return;
  }
  S.input = buildFightInput(S.sketchId, {
    playerStatOverrides: ov,
    flow: $("flow").checked,
    erased: eraserChoice(),
    ...startOpts,
  });
  $("othersNote").innerHTML = othersNote(S.othersUsed);
  S.agg = null;
  $("runMsgs").textContent = "";
  $("prog").max = iterations;
  $("prog").value = 0;
  const t0 = performance.now();
  const opts = {
    seed: Number($("seed").value) || 1,
    maxMs,
    signal: S.ctl.signal,
    saveText: S.saveText,
    workerSource:
      typeof __WORKER_SOURCE__ === "string" ? __WORKER_SOURCE__ : undefined,
    onProgress: (done, snap) => {
      S.agg = snap;
      $("prog").value = done;
      $("progText").textContent =
        `${done.toLocaleString()} / ${iterations.toLocaleString()} · ${((performance.now() - t0) / 1000).toFixed(1)}s`;
      schedulePaint();
    },
  };
  try {
    let agg;
    try {
      agg = await runParallel(S.input, iterations, opts);
    } catch (e) {
      msg(
        $("runMsgs"),
        "warn",
        `Background workers were not available (${e.message}); running in the page instead, which is slower.`,
      );
      agg = await runParallel(S.input, iterations, opts, 1);
    }
    S.agg = agg;
    paint();
    $("pinBtn").disabled = !agg.n;
    $("progText").textContent =
      `${agg.n.toLocaleString()} fights in ${((performance.now() - t0) / 1000).toFixed(1)}s` +
      (S.ctl.signal.aborted ? " (stopped)" : "");
  } catch (e) {
    msg($("runMsgs"), "err", `Run failed: ${e?.message ?? e}`);
  }
  $("runBtn").disabled = false;
  $("stopBtn").disabled = true;
}
$("runBtn").onclick = run;
$("stopBtn").onclick = () => S.ctl?.abort();
addEventListener("resize", schedulePaint);
globalThis.__sim = S; // for debugging in the console

/* ---------- what-if ---------- */
// A starting selection only; the person ticks what they care about. Stats that are 0 in the save are listed but unticked.
const WI_DEFAULT = [
  "maxHp",
  "attack",
  "attackSpeed",
  "regen",
  "armor",
  "armorPen",
  "accuracy",
  "critChance",
  "critDmg",
  "dodge",
  "parry",
  "lifesteal",
  "absorb",
  "blockChance",
  "blockAmount",
  "execute",
  "berserk",
  "multiStrikeChance",
  "burnDamage",
  "counter",
];
function buildWhatIfList() {
  const names = Object.entries(S.save.player)
    .filter(([, v]) => v && typeof v.eq === "function" && !v.eq(0))
    .map(([k]) => k)
    .sort();
  $("wiStats").innerHTML = names
    .map(
      (k) =>
        `<label style="display:block;font-weight:400;margin:1px 0"><input type="checkbox" value="${k}" ${WI_DEFAULT.includes(k) ? "checked" : ""}> ${k}${k === "attackSpeed" ? " <span class=muted>(lower = faster)</span>" : ""}</label>`,
    )
    .join("");
  $("wiOut").textContent = "";
}
$("wiRun").onclick = async () => {
  const stats = [...document.querySelectorAll("#wiStats input:checked")].map(
    (i) => i.value,
  );
  if (!stats.length) {
    $("wiOut").innerHTML =
      '<div class="msg warn">Tick at least one stat.</div>';
    return;
  }
  const factor = Number($("wiFactor").value),
    iters = Math.max(1, Math.floor(Number($("wiIters").value) || 1));
  if (!(factor > 0)) {
    $("wiOut").innerHTML =
      '<div class="msg err">Multiplier must be above 0.</div>';
    return;
  }
  const startOpts = startOptions();
  S.ctl = new AbortController();
  $("wiRun").disabled = true;
  $("runBtn").disabled = true;
  $("stopBtn").disabled = false;
  const ov = await overridesFor(S.sketchId, S.ctl.signal);
  if (!ov) {
    $("wiRun").disabled = false;
    $("runBtn").disabled = false;
    $("stopBtn").disabled = true;
    return;
  }
  const input = buildFightInput(S.sketchId, {
    playerStatOverrides: ov,
    flow: $("flow").checked,
    erased: eraserChoice(),
    ...startOpts,
  });
  const wiNote = othersNote(S.othersUsed);
  $("stopBtn").disabled = false;
  $("wiOut").textContent = "";
  const t0 = performance.now();
  const base = {
    seed: Number($("seed").value) || 1,
    maxMs: Math.max(1, Number($("capMin").value) || 60) * 60_000,
    saveText: S.saveText,
    workerSource:
      typeof __WORKER_SOURCE__ === "string" ? __WORKER_SOURCE__ : undefined,
  };
  const runner = async (inp, n, o) => {
    try {
      return await runParallel(inp, n, o);
    } catch {
      return runParallel(inp, n, o, 1);
    }
  };
  try {
    const rows = await whatIf(input, stats, factor, iters, {
      ...base,
      baseStats: S.save.player,
      runner,
      signal: S.ctl.signal,
      onProgress: (d, t) => {
        $("wiProg").max = t;
        $("wiProg").value = d;
        $("wiText").textContent =
          `${d} / ${t} runs · ${((performance.now() - t0) / 1000).toFixed(0)}s`;
      },
    });
    const pp = (x) =>
      (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(1) + " pts";
    const gap = Math.max(0, Number($("gapSec").value) || 0) * 1000;
    const eta = (p, mean) =>
      etaTexts({ p, meanFightMs: mean, winMs: [], retryGapMs: gap })
        .timeToFirstWin.text;
    const prog = (x) =>
      x === null || x === undefined ? "–" : (x * 100).toFixed(1) + "%";
    const progD = (x) =>
      x === null || x === undefined
        ? "–"
        : (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(1) + " pts";
    $("wiOut").innerHTML =
      wiNote +
      `<p class="small">${sketches[input.enemyId].name}: baseline <b>${fmtPct(rows.baseline)}</b> win chance, median progress <b>${prog(rows.baselineProgress)}</b> of the enemy's HP removed, first win in <b>${eta(rows.baseline, rows.baselineMeanMs)}</b>, over ${iters.toLocaleString()} fights. Each row multiplies one stat by ${factor}. Win-chance differences under about ${(100 / Math.sqrt(iters)).toFixed(1)} points are within noise.` +
      (rows.rankedBy === "progress"
        ? " <b>Ranked by progress</b>, because the baseline almost never wins, so win chance cannot tell the stats apart."
        : " Ranked by win chance.") +
      ` The time estimate assumes your stats stay at that level; the game's income and progress between attempts are not modelled.</p>` +
      `<table><tr><th>Stat ×${factor}</th><th>Win chance</th><th>Change</th><th>Progress</th><th>Change</th><th>First win in</th></tr>${rows.map((r) => (r.skipped ? `<tr><td>${r.stat}</td><td colspan="5"><span class="muted">${r.skipped}</span></td></tr>` : `<tr><td>${r.stat}</td><td>${pctC(r.winRate)}</td><td class="${sign(r.delta)}">${pp(r.delta)}</td><td>${prog(r.progress)}</td><td class="${sign(r.progressDelta)}">${progD(r.progressDelta)}</td><td>${eta(r.winRate, r.meanMs)}</td></tr>`)).join("")}</table>` +
      (S.ctl.signal.aborted
        ? '<div class="msg warn">Stopped early: only the stats above were tested.</div>'
        : "");
  } catch (e) {
    $("wiOut").innerHTML =
      `<div class="msg err">What-if failed: ${e?.message ?? e}</div>`;
  }
  $("wiRun").disabled = false;
  $("runBtn").disabled = false;
  $("stopBtn").disabled = true;
};

/* ---------- chained / custom starting state ---------- */
/** { start, chain } for buildFightInput from the "start like a chained fight" controls; null fields when unused. */
function startOptions() {
  const note = $("startNote");
  note.textContent = "";
  const parsed = parseStartStatuses($("startStatuses").value);
  if (parsed.error) {
    note.innerHTML = `<span class="err">${esc(parsed.error)}</span>`;
    throw new Error(parsed.error);
  }
  const hpPct = $("startHp").value === "" ? null : Number($("startHp").value);
  const start =
    Object.keys(parsed.statuses).length || hpPct !== null
      ? {
          statuses: parsed.statuses,
          ...(hpPct !== null ? { hpFraction: Math.min(1, hpPct / 100) } : {}),
        }
      : null;
  const wins = Math.max(0, Math.floor(Number($("chainWins").value) || 0));
  const chain =
    $("chainFrom").value && wins ? { from: $("chainFrom").value, wins } : null;
  if (start || chain)
    note.textContent = `Fights start ${chain ? `after ${chain.wins} win${chain.wins === 1 ? "" : "s"} against ${sketches[chain.from]?.name ?? chain.from}` : ""}${chain && start ? ", then with " : ""}${start ? "your typed buffs/HP" : ""}.${chain ? " A lost chain fight resets to a fresh start, as in the game." : ""}`;
  return { start, chain };
}

/* ---------- stats for a single-sketch run ---------- */
/** Your manual edits on top of (optionally) the combined rewards of every other sketch in the run. */
async function overridesFor(id, signal) {
  S.othersUsed = null;
  if (!$("othersMaxed").checked) return { ...S.overrides };
  let o;
  if ($("othersBeatable").checked) {
    $("othersNote").textContent =
      "Working out which other sketches you can beat…";
    o = await statsWithBeatableOthersMaxed(id, {
      fights: 100,
      threshold: Number($("othersBar").value),
      spend: $("othersSpend").value,
      flow: $("flow").checked,
      signal,
      onProgress: (m) => ($("othersNote").textContent = m),
    });
    if (o.stopped) return null;
  } else o = statsWithOthersMaxed(id, $("othersSpend").value);
  S.othersUsed = o;
  return { ...o.overrides, ...S.overrides };
}
const othersNote = (o) =>
  o
    ? `<div class="msg ok small">Includes the combined rewards of ${o.count} other unmaxed sketch${o.count === 1 ? "" : "es"} in this run, as if maxed${o.skipped?.length ? ` (left out because you cannot beat ${o.skipped.length === 1 ? "it" : "them"}: ${esc(o.skipped.map((id) => sketches[id]?.name ?? id).join(", "))})` : ""}${
        o.changes.length
          ? `: ${o.changes
              .slice(0, 6)
              .map(
                (x) =>
                  `${esc(x.stat)} ×${Number.isFinite(x.ratio) ? x.ratio.toPrecision(3) : "∞"}${x.stat === "attackSpeed" ? (x.ratio > 1 ? " (slower attacks)" : " (faster attacks)") : ""}`,
              )
              .join(", ")}`
          : " (no change to your stats)"
      }.${o.levelsBought ? ` Their currency bought ${o.levelsBought} shop upgrade level${o.levelsBought === 1 ? "" : "s"}.` : ""} Stats you edited by hand still win over these.</div>`
    : "";

/* ---------- combat log check ---------- */
const esc = (t) =>
  String(t).replace(
    /[&<>]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c],
  );
const num = (d) => Number(d?.toString?.() ?? d);
$("logRun").onclick = async () => {
  const out = $("logOut");
  out.textContent = "";
  let parsed;
  try {
    parsed = parseCombatLog($("logText").value);
  } catch (e) {
    out.innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
    return;
  }
  const found = allSketches().find(
    (s) => s.name.toLowerCase() === String(parsed.enemyName).toLowerCase(),
  );
  const id = found?.id ?? S.sketchId;
  if (!found)
    msg(
      out,
      "warn",
      `The log's enemy (${parsed.enemyName ?? "unknown"}) is not a sketch name I know, so the selected sketch (${sketches[id].name}) is used instead.`,
    );
  const n = Math.max(100, Math.floor(Number($("logIters").value) || 1000));
  const input = buildFightInput(id, {
    flow: false,
    erased: eraserChoice(),
    ...startOptions(),
  });
  const samples = [];
  $("logRun").disabled = true;
  $("logProg").max = n;
  $("logProg").value = 0;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) {
    const r = runFight(input, { seed: 700001 + i, maxMs: 600_000 });
    samples.push({
      won: r.won,
      timeMs: r.timeMs,
      enemyHp: r.end.enemyHp,
      statuses: r.end.statuses,
    });
    if (i % 25 === 24 || i === n - 1) {
      $("logProg").value = i + 1;
      $("logTextProg").textContent =
        `${i + 1} / ${n} · ${((performance.now() - t0) / 1000).toFixed(0)}s`;
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const sk = enemyStats(id);
  const res = compareLog(parsed, {
    samples,
    enemyMaxHp: num(sk.maxHp),
    saveStats: Object.fromEntries(
      Object.entries(S.save.player)
        .filter(([, v]) => v?.eq)
        .map(([k, v]) => [k, num(v)]),
    ),
    enemyStats: {
      hasteChance: num(sk.hasteChance),
      brittleChance: num(sk.brittleChance),
      frailtyChance: num(sk.frailtyChance),
      execute: num(sk.execute),
    },
  });
  const tick = (ok) => (ok ? "✓ matches" : "✗ differs");
  const verdict = (r) =>
    r.verdict === "inside"
      ? `✓ inside the simulated range (higher than ${(r.rank * 100).toFixed(1)}% of simulated fights)`
      : r.verdict === "outside"
        ? `<b>✗ outside the simulated range</b> (${r.rank >= 0.5 ? "above" : "below"} ${r.rank >= 0.5 ? (r.rank * 100).toFixed(1) : ((1 - r.rank) * 100).toFixed(1)}% of simulated fights)`
        : `<span class="muted">too few comparable simulated fights to judge</span>`;
  const rowHtml = res.rows
    .map(
      (r) =>
        `<tr><td>${esc(r.name)}</td><td>${fmtNum(r.real)}</td><td>${r.sim ? `${fmtNum(r.sim.p5)} · <b>${fmtNum(r.sim.p50)}</b> · ${fmtNum(r.sim.p95)}` : "–"}</td><td>${verdict(r)}</td></tr>`,
    )
    .join("");
  const outside = res.rows.filter((r) => r.verdict === "outside");
  out.innerHTML =
    `<p class="small">${esc(parsed.enemyName ?? "Fight")} #${parsed.fightNumber ?? "?"} · ${esc(parsed.outcome ?? "unknown result")} at ${parsed.durationS}s · ${parsed.eventCount.toLocaleString()} events (${parsed.eventsSeen} in the pasted text). Compared with ${n.toLocaleString()} simulated fights; ${res.matched} of them ended the same way within ±${res.window}% of that length.</p>` +
    (res.rows.length
      ? `<table><tr><th>What</th><th>Your log</th><th>Simulated (5% · median · 95%)</th><th>Verdict</th></tr>${rowHtml}</table>`
      : `<div class="msg warn">This log did not end in a victory or defeat, so there is no end state to compare.</div>`) +
    `<h3 style="font-size:13px">Chances the log prints for you, against your save</h3>` +
    (res.stats.length
      ? `<table><tr><th>Stat</th><th>Log</th><th>Save</th><th></th></tr>${res.stats.map((r) => `<tr><td>${r.name}</td><td>${r.log}%</td><td>${fmtNum(r.save)}</td><td>${tick(r.ok)}</td></tr>`).join("")}</table>`
      : `<p class="muted small">None of the chance rolls were in the pasted part of the log.</p>`) +
    `<h3 style="font-size:13px">Enemy numbers in the log, against the game data</h3>` +
    (res.enemy.length
      ? `<table><tr><th>What</th><th>Log</th><th>Game data</th><th></th></tr>${res.enemy.map((r) => `<tr><td>${r.name}</td><td>${r.log}</td><td>${r.game}</td><td>${tick(r.ok)}</td></tr>`).join("")}</table>`
      : `<p class="muted small">No enemy attack rolls were in the pasted part of the log.</p>`) +
    (outside.length
      ? `<div class="msg warn">${outside.length} value${outside.length > 1 ? "s" : ""} fell outside the simulated range. One fight can be a rare outlier, so this is a prompt to check, not proof of a difference: paste a few more logs, and if the same thing is off every time, that points at a rule I have not matched.</div>`
      : "");
  $("logRun").disabled = false;
};

/* ---------- readable combat log ---------- */
const LOG_TONE = {
  action: "font-weight:600;border-top:1px solid #ccc",
  damage: "",
  heal: "color:#2a7a2a",
  status: "color:#555",
  system: "font-style:italic",
  defense: "color:#555",
  roll: "color:#888",
  calc: "color:#888",
  other: "",
};
let lastRows = [];
function showTimeline() {
  const out = $("logView");
  try {
    const parsed = parseCombatLog($("logText").value);
    lastRows = readableLog(parsed.events, {
      rolls: $("logRolls").checked,
      calcs: $("logCalcs").checked,
    });
    out.innerHTML = `<p class="small muted">${esc(parsed.enemyName ?? "Fight")} #${parsed.fightNumber ?? "?"} · ${esc(parsed.outcome ?? "no result line in the paste")} · events ${parsed.events.at(-1).n}–${parsed.events[0].n} of ${parsed.eventCount.toLocaleString()} (${parsed.eventsSeen} pasted, ${lastRows.length} shown)${parsed.events.at(-1).n > 1 ? " · the start of the fight is not in the paste" : ""}</p><div style="max-height:420px;overflow:auto"><table class="small">${lastRows.map((r) => `<tr style="${LOG_TONE[r.kind]}"><td>${r.n}</td><td>${r.t.toFixed(2)}s</td><td>${esc(r.source)}</td><td>${esc(r.text)}</td></tr>`).join("")}</table></div>`;
  } catch (e) {
    out.innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
  }
}
$("logRead").onclick = showTimeline;
$("logRolls").onchange = $("logCalcs").onchange = () => {
  if (lastRows.length) showTimeline();
};
$("logCopy").onclick = async () => {
  if (!lastRows.length) showTimeline();
  try {
    await navigator.clipboard.writeText(logToText(lastRows));
    $("logCopy").textContent = "Copied";
  } catch {
    $("logCopy").textContent = "Copy failed";
  }
  setTimeout(() => ($("logCopy").textContent = "Copy as text"), 1500);
};

/* ---------- pinned results (compare saves, upgrades, sketches) ---------- */
S.pins = [];
function renderPins() {
  const el = $("pinOut");
  if (!S.pins.length) {
    el.innerHTML =
      '<p class="muted small">Nothing pinned yet. Run a fight, press Pin, then import another save or change a stat and pin again to compare.</p>';
    return;
  }
  const first = S.pins[0];
  el.innerHTML = `<table><tr><th>#</th><th>What</th><th>Win chance</th><th>vs #1</th><th>Average fight</th><th>First win in</th><th></th></tr>${S.pins.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.label)}</td><td>${pctC(p.p)} <span class="muted">(${fmtPct(p.low)} to ${fmtPct(p.high)}, ${p.n.toLocaleString()} fights)</span></td><td>${i === 0 ? "–" : (p.p >= first.p ? "+" : "−") + Math.abs((p.p - first.p) * 100).toFixed(1) + " pts"}</td><td>${fmtDuration(p.meanMs)}</td><td>${esc(p.eta)}</td><td><button data-unpin="${i}">remove</button></td></tr>`).join("")}</table>`;
}
$("pinBtn").onclick = () => {
  const a = S.agg;
  if (!a?.n) return;
  const ci = wilson(a.wins, a.n),
    p = a.wins / a.n;
  const mean =
    a.winTimesMs.concat(a.lossTimesMs).reduce((x, y) => x + y, 0) / a.n;
  const gap = Math.max(0, Number($("gapSec").value) || 0) * 1000;
  const ov = Object.keys(S.overrides ?? {});
  S.pins.push({
    label: `${S.fileName ?? "save"} · ${sketches[S.input.enemyId].name}${S.othersUsed ? " · all other run sketches maxed" : ""}${ov.length ? ` · overrides: ${ov.join(", ")}` : ""}`,
    p,
    low: ci.low,
    high: ci.high,
    n: a.n,
    meanMs: mean,
    eta: etaTexts({
      p,
      meanFightMs: mean,
      winMs: a.winTimesMs,
      retryGapMs: gap,
    }).timeToFirstWin.text,
  });
  renderPins();
};
$("pinOut").onclick = (e) => {
  const i = e.target.dataset?.unpin;
  if (i !== undefined) {
    S.pins.splice(Number(i), 1);
    renderPins();
  }
};
$("pinClear").onclick = () => {
  S.pins = [];
  renderPins();
};
renderPins();

/* ---------- every sketch at once ---------- */
let sweepRows = [],
  sweepSort = { key: "p", dir: -1 };
function renderSweep() {
  const gap = Math.max(0, Number($("gapSec").value) || 0) * 1000;
  const rows = sweepRows.map((r) => ({
    ...r,
    eta: r.p >= 1e-4 ? (1 / r.p) * r.meanMs + (1 / r.p - 1) * gap : Infinity,
  }));
  const k = sweepSort.key,
    d = sweepSort.dir;
  rows.sort(
    (a, b) =>
      (typeof a[k] === "string" ? a[k].localeCompare(b[k]) : a[k] - b[k] || 0) *
      d,
  );
  const th = (key, text) =>
    `<th data-sort="${key}" style="cursor:pointer">${text}${sweepSort.key === key ? (sweepSort.dir > 0 ? " ▲" : " ▼") : ""}</th>`;
  $("sweepOut").innerHTML = rows.length
    ? `<table><tr>${th("name", "Sketch")}<th>Rarity</th>${th("beaten", "Beaten before")}${th("p", "Win chance")}${th("progress", "Progress")}${th("meanMs", "Average fight")}${th("eta", "First win in")}</tr>${rows.map((r) => `<tr data-pick="${r.id}" style="cursor:pointer"><td>${esc(r.name)}</td><td>${r.rarity}</td><td>${r.beaten ? "yes" : "no"}</td><td>${pctC(r.p)}</td><td>${(r.progress * 100).toFixed(0)}%</td><td>${fmtDuration(r.meanMs)}</td><td>${r.eta === Infinity ? "effectively never" : fmtDuration(r.eta)}</td></tr>`).join("")}</table>`
    : "";
}
$("sweepOut").onclick = (e) => {
  const h = e.target.closest("th[data-sort]");
  if (h) {
    sweepSort = {
      key: h.dataset.sort,
      dir: sweepSort.key === h.dataset.sort ? -sweepSort.dir : 1,
    };
    return renderSweep();
  }
  const row = e.target.closest("tr[data-pick]");
  if (row) {
    S.sketchId = row.dataset.pick;
    $("filter").value = "";
    renderSketchOptions();
    scrollTo({ top: 0, behavior: "smooth" });
  }
};
$("sweepRun").onclick = async () => {
  const n = Math.max(10, Math.floor(Number($("sweepIters").value) || 100));
  const who = $("sweepWho").value;
  const inRun = who === "inrun" ? new Set(unmaxedInRun()) : null;
  const list = allSketches().filter((s) =>
    inRun
      ? inRun.has(s.id)
      : !(who === "unbeaten" && S.save.state.glossaryUnlocks?.has?.(s.id)),
  );
  sweepRows = [];
  S.ctl = new AbortController();
  $("sweepRun").disabled = true;
  $("sweepStop").disabled = false;
  $("sweepProg").max = list.length;
  $("sweepProg").value = 0;
  const t0 = performance.now();
  for (const [i, sk] of list.entries()) {
    if (S.ctl.signal.aborted) break;
    const input = buildFightInput(sk.id, {
      playerStatOverrides: { ...S.overrides },
      flow: $("flow").checked,
    });
    let wins = 0,
      ms = 0;
    const left = [];
    for (let f = 0; f < n; f++) {
      const r = runFight(input, { seed: 900001 + f, maxMs: 600_000 });
      if (r.won) wins++;
      ms += r.timeMs;
      left.push(r.enemyHpFrac);
    }
    left.sort((a, b) => a - b);
    sweepRows.push({
      id: sk.id,
      name: sk.name,
      rarity: sk.rarity,
      beaten: !!S.save.state.glossaryUnlocks?.has?.(sk.id) ? 1 : 0,
      p: wins / n,
      meanMs: ms / n,
      progress: 1 - left[Math.floor((left.length - 1) / 2)],
    });
    $("sweepProg").value = i + 1;
    $("sweepText").textContent =
      `${i + 1} / ${list.length} sketches · ${((performance.now() - t0) / 1000).toFixed(0)}s`;
    if (i % 3 === 2) {
      renderSweep();
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  renderSweep();
  $("sweepText").textContent += S.ctl.signal.aborted ? " (stopped)" : " · done";
  $("sweepRun").disabled = false;
  $("sweepStop").disabled = true;
};
$("sweepStop").onclick = () => S.ctl?.abort();

/* ---------- what can I kill in this run ---------- */
$("planRun").onclick = async () => {
  const out = $("planOut");
  out.textContent = "";
  const ids = unmaxedInRun();
  const st = useGameStore.getState();
  const total = st.availableSketches.length,
    left = ids.length;
  if (!left) {
    out.innerHTML = `<div class="msg ok">All ${total} sketches in this run are already maxed.</div>`;
    return;
  }
  const fightsN = Math.max(
    50,
    Math.floor(Number($("planFights").value) || 300),
  );
  const bar =
    $("planBar").value === "any" ? 1 / fightsN : Number($("planBar").value);
  const start = Object.fromEntries(ids.map((id) => [id, victoriesOf(id)]));
  S.ctl = new AbortController();
  $("planRun").disabled = true;
  $("planStop").disabled = false;
  let r;
  try {
    r = await planRun({
      unmaxed: ids,
      threshold: bar,
      signal: S.ctl.signal,
      ...makeEngineDeps({
        fights: fightsN,
        flow: $("flow").checked,
        spend: $("planSpend").value,
      }),
      onProgress: (m) => ($("planText").textContent = m),
    });
  } catch (e) {
    out.innerHTML = `<div class="msg err">Could not finish: ${esc(e?.message ?? e)}</div>`;
    $("planRun").disabled = false;
    $("planStop").disabled = true;
    return;
  }
  $("planText").textContent = r.stopped ? "stopped" : "done";
  const nm = (id) => esc(sketches[id]?.name ?? id);
  const pc = (x) => (x * 100).toFixed(x < 0.1 || x > 0.9 ? 1 : 0) + "%";
  const changes = (c) =>
    c
      .slice(0, 8)
      .map(
        (x) =>
          `${esc(x.stat)} ×${Number.isFinite(x.ratio) ? x.ratio.toPrecision(3) : "∞"}${x.stat === "attackSpeed" ? (x.ratio > 1 ? " <b>(slower attacks)</b>" : " (faster attacks)") : ""}`,
      )
      .join(", ") || "no change to your stats";
  let html = `<p class="small">Each victory gives a sketch's reward ÷ (1 + victories × ${esc(String(st.fundamentals.rewardDecay))}), up to ${st.fundamentals.maxVictories} victories per sketch, so later victories add less. This run has ${total} sketches; ${total - left} are maxed, <b>${left}</b> are not. "Can kill" means ${$("planBar").value === "any" ? `at least one win in ${fightsN} fights` : `a win chance of ${pc(bar)} or more`}.</p>`;
  for (const rd of r.rounds) {
    const prev =
      rd.n === 1
        ? "with your stats as they are now"
        : `after maxing ${r.rounds
            .slice(0, rd.n - 1)
            .flatMap((x) => x.granted)
            .map((g) => nm(g.id))
            .join(", ")}`;
    html += `<h3 style="font-size:13px">Round ${rd.n}: ${prev}</h3><table><tr><th>Sketch</th><th>Victories now</th><th>Win chance</th><th>Progress</th><th>Average fight</th><th></th></tr>${rd.evals.map((e) => `<tr${e.p >= bar ? "" : ' class="no"'}><td>${e.p >= bar ? "" : '<span aria-hidden="true">✗</span> '}${nm(e.id)}${e.p >= bar ? "" : '<span class="sr"> (cannot kill)</span>'}</td><td>${start[e.id].victories} / ${start[e.id].max}</td><td class="${e.p >= bar ? "good" : ""}">${pc(e.p)} <span class="muted">(${pc(e.low)} to ${pc(e.high)})</span></td><td>${e.p >= 1 ? "–" : pc(e.progress)}</td><td>${fmtDuration(e.meanMs)}</td><td>${e.p >= bar ? '<b class="good">✓ can kill</b>' : e.p > 0 ? "sometimes" : "not yet"}</td></tr>`).join("")}</table>`;
    if (rd.granted.length)
      html += `<p class="small">Maxed in this round: ${rd.granted.map((g) => `<b>${nm(g.id)}</b> (${g.remainingVictories} more victories) changes ${changes(g.statChanges)}${g.levelsBought ? `, and its currency bought ${g.levelsBought} shop upgrade level${g.levelsBought === 1 ? "" : "s"}` : ""}`).join("; ")}.</p>`;
  }
  const can = r.maxedInOrder;
  html +=
    `<div class="msg ${r.unreachable.length ? "warn" : "ok"}"><b>You can kill:</b> ${can.length ? can.map(nm).join(", ") : "none of them yet"}.` +
    (r.unreachable.length
      ? `<br><b>Not even after maxing the rest:</b> ${r.unreachable.map(nm).join(", ")}. The "What should I upgrade?" section shows which stat moves these most.`
      : "") +
    `</div>`;
  if (r.stopped)
    html +=
      '<div class="msg warn">Stopped early: the result above is incomplete.</div>';
  out.innerHTML = html;
  $("planRun").disabled = false;
  $("planStop").disabled = true;
};
$("planStop").onclick = () => S.ctl?.abort();

// Theme: dark by default (the page was too bright), remembered per browser.
(() => {
  const sel = $("theme");
  let saved = null;
  try {
    saved = localStorage.getItem("rdsim-theme");
  } catch {}
  const apply = (v) => {
    document.documentElement.dataset.theme = v;
    sel.value = v;
    try {
      localStorage.setItem("rdsim-theme", v);
    } catch {}
    window.dispatchEvent(new Event("themechange"));
  };
  apply(["dark", "light", "system"].includes(saved) ? saved : "dark");
  sel.onchange = () => apply(sel.value);
})();

// ---------------------------------------------------------------- next redraw
const decText = (d) =>
  d && typeof d.lt === "function"
    ? d.lt(1e6)
      ? Math.round(d.toNumber()).toLocaleString()
      : d.toExponential(2).replace("e+", "e")
    : "?";
const nrPct = (x) => (x * 100).toFixed(x < 0.1 || x > 0.9 ? 1 : 0) + "%";

function nrOddsTable(rows, title) {
  const n = rows.length;
  if (!n) return "";
  const present = rows.filter((r) => r.present).length;
  const mean = rows.reduce((a, r) => a + r.p, 0) / n;
  const best = Math.max(...rows.map((r) => r.p));
  const picks = new Map();
  for (const r of rows)
    for (const k of r.skillPicks)
      picks.set(k.id, (picks.get(k.id) ?? 0) + k.levels);
  const skills = [...picks.entries()]
    .map(([id, l]) => ({ id, l: Math.round(l / n) }))
    .filter((x) => x.l > 0)
    .sort((a, b) => b.l - a.l)
    .slice(0, 12)
    .map((x) => `${esc(skillInfo(x.id).name)} ×${x.l}`)
    .join(", ");
  const sample = rows[0];
  return `<h3 style="font-size:13px">${esc(title)}</h3>
    <p class="small">The sketch was in the run in <b>${present} of ${n}</b> redraws. If it shows up, the chance to beat it is <b>${nrPct(mean)}</b> on average (best draw ${nrPct(best)}). Quintessence spent: ${decText(sample.qeSpent)} of ${decText(sample.qeStart)}.${skills ? ` Skills bought (levels, averaged): ${skills}.` : ""}</p>
    <table><tr><th>Redraw</th><th>In the run?</th><th>Win chance</th><th>Progress</th><th>Other sketches cleared</th></tr>${rows
      .map(
        (r, i) =>
          `<tr><td>#${i + 1}</td><td>${r.present ? "yes" : "no"}</td><td>${nrPct(r.p)} <span class="muted">(${nrPct(r.low)} to ${nrPct(r.high)})</span></td><td>${r.p >= 1 ? "–" : nrPct(r.progress)}</td><td>${r.counted}</td></tr>`,
      )
      .join("")}</table>`;
}

$("nrStop").onclick = () => S.ctl?.abort();
$("nrRun").onclick = async () => {
  const target = $("nrTarget").value;
  const N = Math.min(
    30,
    Math.max(1, Math.floor(Number($("nrSamples").value) || 5)),
  );
  const fights = Math.max(10, Math.floor(Number($("nrFights").value) || 30));
  const qeRule = $("nrQe").value;
  const mode = document.querySelector('input[name="nrG"]:checked').value;
  const out = $("nrOut");
  S.ctl = new AbortController();
  const signal = S.ctl.signal;
  $("nrRun").disabled = true;
  $("nrStop").disabled = false;
  $("nrProg").style.display = "";
  const base = {
    fights,
    evalFights: 100,
    qeRule,
    signal,
    flow: $("flow").checked,
  };
  const say = (m) => ($("nrText").textContent = m);
  const odds = async (seeds, label) => {
    const rows = [];
    for (const [i, seed] of seeds.entries()) {
      if (signal.aborted) break;
      $("nrProg").max = seeds.length;
      $("nrProg").value = i;
      rows.push(
        await nextRunOdds(target, {
          ...base,
          seed,
          onProgress: (m) =>
            say(`${label}, redraw ${i + 1} of ${seeds.length}: ${m}`),
        }),
      );
    }
    $("nrProg").value = seeds.length;
    return rows;
  };
  const name = esc(sketches[target].name);
  let html = "";
  try {
    const seeds = Array.from({ length: N }, (_, i) => 1 + i);
    if (mode === "current" || mode === "rank") {
      const rows = await odds(seeds, "your current guarantees");
      html += nrOddsTable(
        rows,
        `${sketches[target].name}: with your current guarantees`,
      );
    }
    if (mode === "rank") {
      say("trying every guarantee the game allows…");
      const rows = await rankGuarantees(target, { signal, onProgress: say });
      html += `<h3 style="font-size:13px">Guarantee picks, best first</h3><p class="small">"Closer" is how much each pick, alone, moves the next run toward killing ${name} (a score; 0 means it changes nothing). A sketch already in a draw adds nothing in that draw, so "in the draw anyway" is how often that happened. Only sketches the game lets you guarantee with your slots are listed.</p><table><tr><th>Sketch</th><th>Rarity</th><th>Closer</th><th>In the draw anyway</th><th>Beatable that run</th></tr>${rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.rarity}</td><td>${r.gain.toFixed(4)}</td><td>${nrPct(1 - r.absent)}</td><td>${nrPct(r.beatable)}</td></tr>`).join("")}</table>`;
    }
    if (mode === "best") {
      say("looking for the best set of guarantees…");
      const set = await bestGuaranteeSet(target, { signal, onProgress: say });
      if (!set.picks.length) {
        html += `<div class="msg warn">No guarantee the game allows brings you closer to killing ${name}.</div>`;
      } else {
        html += `<h3 style="font-size:13px">Best set of guarantees (in the order picked)</h3><table><tr><th>Sketch</th><th>Rarity</th><th>Adds (score)</th></tr>${set.picks.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.rarity}</td><td>${p.gain.toFixed(4)}</td></tr>`).join("")}</table>`;
        const fresh = Array.from({ length: N }, (_, i) => 1001 + i);
        const cur = await odds(
          fresh,
          "checking your current guarantees on new redraws",
        );
        const rec = [];
        for (const [i, seed] of fresh.entries()) {
          if (signal.aborted) break;
          rec.push(
            await withGuarantees(
              set.picks.map((p) => p.id),
              () =>
                nextRunOdds(target, {
                  ...base,
                  seed,
                  onProgress: (m) =>
                    say(
                      `checking the recommended set, redraw ${i + 1} of ${N}: ${m}`,
                    ),
                }),
            ),
          );
        }
        html +=
          nrOddsTable(cur, "Your current guarantees, on fresh redraws") +
          nrOddsTable(rec, "The recommended set, on the same fresh redraws");
      }
    }
    html += `<p class="small muted">Not modelled: the redraw cooldown, the time it takes to earn the victories, deaths and fleeing while clearing, and which exact sketches your real redraw will draw (each redraw here is one random draw by the game's own code). The skill search is a greedy one, so it can miss a better mix.</p>`;
    out.innerHTML = html;
    say(signal.aborted ? "stopped" : "done");
  } catch (e) {
    out.innerHTML = `<div class="msg err">Could not finish: ${esc(e?.message ?? e)}</div>`;
  } finally {
    $("nrRun").disabled = false;
    $("nrStop").disabled = true;
    $("nrProg").style.display = "none";
  }
};

/* ---------- tabs ---------- */
(function tabs() {
  const ids = ["fight", "run", "next", "edit", "notes"];
  const show = (id) => {
    if (!ids.includes(id)) id = "fight";
    document.body.dataset.tab = id;
    for (const b of document.querySelectorAll("#tabs button"))
      b.setAttribute("aria-selected", String(b.dataset.go === id));
    try {
      localStorage.setItem("rdsim-tab", id);
    } catch {
      /* storage can be unavailable */
    }
  };
  for (const b of document.querySelectorAll("#tabs button"))
    b.onclick = () => show(b.dataset.go);
  let start = "fight";
  try {
    start = localStorage.getItem("rdsim-tab") || "fight";
  } catch {
    /* ignore */
  }
  show(start);
})();

/* ---------- milestone planner ---------- */
$("msStop").onclick = () => S.ctl?.abort();
$("msRun").onclick = async () => {
  const currency = $("msCur").value;
  const fights = Math.max(10, Math.floor(Number($("msFights").value) || 20));
  const out = $("msOut");
  S.ctl = new AbortController();
  $("msRun").disabled = true;
  $("msStop").disabled = false;
  $("msProg").style.display = "";
  $("msProg").removeAttribute("value");
  out.textContent = "";
  try {
    const p = await milestonePlan(currency, {
      fights,
      flow: $("flow").checked,
      signal: S.ctl.signal,
      onProgress: (m) => ($("msText").textContent = String(m)),
    });
    out.innerHTML = msHtml(p);
    $("msText").textContent = "";
  } catch (e) {
    $("msText").textContent = "";
    msg(out, "err", `Could not plan the milestone: ${e?.message ?? e}`);
  } finally {
    $("msRun").disabled = false;
    $("msStop").disabled = true;
    $("msProg").style.display = "none";
  }
};

function msHtml(p) {
  if (p.maxed)
    return `<p class="muted">${esc(p.currency)} has no further milestone.</p>`;
  const num = (d) => Number(d.toString());
  const target = num(p.target),
    earned = num(p.earned);
  const frac = (v) => Math.min(1, v / target);
  const tone = (v) => (v >= target ? "good" : v >= target / 2 ? "mid" : "bad");
  const bar = (v) =>
    `<div class="bar"><i class="${tone(v)}" style="width:${(frac(v) * 100).toFixed(1)}%"></i></div>`;
  const names = (ids) =>
    esc((ids || []).map((i) => sketches[i]?.name ?? i).join(", ") || "none");
  const labels = {
    current: "As equipped",
    brush: p.brush ? `Best brush ×${fmtNum(p.brush.multiplier)}` : "",
    booster: "Best brush + booster",
  };
  let h = `<div style="max-width:560px"><div style="margin:8px 0 4px"><b>${fmtNum(earned)}</b> / ${fmtNum(target)} ${esc(p.currency)} · ${earned >= target ? '<span class="good">reached ✓</span>' : `<span class="bad">${fmtNum(num(p.need))} to go</span>`}</div>`;
  h += `<div class="bar" style="width:100%"><i style="width:${(frac(earned) * 100).toFixed(1)}%"></i></div>`;
  h += `<table class="ms" style="margin-top:10px">`;
  for (const sc of p.scenarios) {
    const t = num(sc.total);
    h += `<tr title="${sc.counted} beatable sketches counted${sc.crosses ? "" : `, short by ${fmtPlain(target - t)}`}"><td>${labels[sc.id] ?? esc(sc.label)}</td><td>${bar(t)}</td><td class="${tone(t)}"><b>${fmtNum(t)}</b> ${sc.crosses ? "✓" : "✗"}</td></tr>`;
  }
  h += `</table>`;
  const last = p.scenarios[p.scenarios.length - 1];
  h += `<p class="small muted" style="margin:6px 0">${last ? `${last.counted} beatable · ${last.skipped} not` : ""} · everything left: ${fmtNum(num(p.ceiling))}${p.brush ? "" : " · no spare brush boosts it"}</p>`;
  if (p.boostTargets?.length)
    h += `<p class="small muted" style="margin:6px 0">Booster on: ${names(p.boostTargets)} (now: ${names(p.boosted)})</p>`;
  if (last) {
    const rows = [...last.gains]
      .map((g, i) => ({ ...g, i }))
      .sort((a, b) => num(b.amount) - num(a.amount))
      .slice(0, 8);
    h += `<details style="margin-top:6px"><summary class="small">Biggest payers</summary><table class="small"><tr><th>Sketch</th><th>${esc(p.currency)}</th><th>Kill #</th></tr>`;
    for (const r of rows)
      h += `<tr><td>${esc(sketches[r.id]?.name ?? r.id)}</td><td>${fmtNum(num(r.amount))}</td><td>${r.i + 1}</td></tr>`;
    h += `</table></details>`;
  }
  return h + `</div>`;
}

/* ---------- number style ---------- */
(function numberStyle() {
  const sel = $("numfmt");
  for (const [k, label] of Object.entries(NUM_FORMATS))
    sel.add(new Option(label, k));
  const refresh = () => {
    for (const el of document.querySelectorAll(".num")) {
      try {
        el.textContent = fmtPlain(new Decimal(el.dataset.n));
      } catch {
        /* leave it as it was */
      }
    }
  };
  let start = "sci";
  try {
    start = localStorage.getItem("rdsim-numfmt") || "sci";
  } catch {
    /* ignore */
  }
  setNumFormat(start);
  sel.value = getNumFormat();
  sel.onchange = () => {
    setNumFormat(sel.value);
    try {
      localStorage.setItem("rdsim-numfmt", getNumFormat());
    } catch {
      /* ignore */
    }
    refresh();
  };
})();
