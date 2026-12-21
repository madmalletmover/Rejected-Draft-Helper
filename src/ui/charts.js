// Canvas charts, drawn by hand. Colors come from CSS variables so light and dark both read well.
import { fmtNum, fmtPct, fmtDuration } from "./format.js";
import { wilson } from "../sim/stats.js";

function setup(canvas) {
  const dpr = globalThis.devicePixelRatio || 1;
  const w = canvas.clientWidth || 360,
    h = canvas.clientHeight || 200;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const css = getComputedStyle(document.documentElement);
  const c = (n) => css.getPropertyValue(n).trim() || "#888";
  ctx.font = "12px system-ui, sans-serif";
  return {
    ctx,
    w,
    h,
    fg: c("--fg"),
    muted: c("--muted"),
    grid: c("--grid"),
    win: c("--win"),
    lose: c("--lose"),
    cap: c("--cap"),
    accent: c("--accent"),
  };
}

function noData(t) {
  t.ctx.fillStyle = t.muted;
  t.ctx.textAlign = "center";
  t.ctx.fillText("no data", t.w / 2, t.h / 2);
}

/** Win / lose / capped split as one stacked bar, with the 95% interval of the win rate marked. */
export function drawWinLose(canvas, wins, losses, capped) {
  const t = setup(canvas);
  const n = wins + losses;
  if (!n) return noData(t);
  const { ctx, w } = t;
  const x0 = 12,
    bw = w - 24,
    y = 56,
    bh = 44;
  const lossOnly = losses - capped;
  let x = x0;
  for (const [count, color] of [
    [wins, t.win],
    [lossOnly, t.lose],
    [capped, t.cap],
  ]) {
    const seg = (count / n) * bw;
    if (seg > 0) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, seg, bh);
      x += seg;
    }
  }
  ctx.textAlign = "left";
  ctx.fillStyle = t.fg;
  ctx.fillText(`Won ${wins.toLocaleString()}  (${fmtPct(wins / n)})`, x0, 28);
  ctx.fillStyle = t.muted;
  ctx.fillText(
    `Lost ${lossOnly.toLocaleString()}` +
      (capped ? `   Stalemate (hit time cap) ${capped.toLocaleString()}` : ""),
    x0,
    44,
  );
  const ci = wilson(wins, n);
  const lx = x0 + ci.low * bw,
    hx = x0 + ci.high * bw,
    cy = y + bh + 22;
  ctx.strokeStyle = t.fg;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(lx, cy);
  ctx.lineTo(hx, cy);
  ctx.moveTo(lx, cy - 5);
  ctx.lineTo(lx, cy + 5);
  ctx.moveTo(hx, cy - 5);
  ctx.lineTo(hx, cy + 5);
  ctx.stroke();
  ctx.fillStyle = t.fg;
  ctx.textAlign = "center";
  ctx.fillText(
    `95% range of the true win chance: ${fmtPct(ci.low)} to ${fmtPct(ci.high)}`,
    w / 2,
    cy + 24,
  );
}

/** Win rate as the sample grows; running[i] is the cumulative rate at each 1% of progress. */
export function drawConvergence(canvas, running, n) {
  const t = setup(canvas);
  if (!running.length) return noData(t);
  const { ctx, w, h } = t;
  const L = 44,
    R = 12,
    T = 12,
    B = 28;
  const lo = Math.max(0, Math.min(...running) - 0.02),
    hi = Math.min(1, Math.max(...running) + 0.02);
  const span = hi - lo || 1;
  const X = (i) =>
    L + (running.length === 1 ? 0.5 : i / (running.length - 1)) * (w - L - R);
  const Y = (v) => T + (1 - (v - lo) / span) * (h - T - B);
  ctx.strokeStyle = t.grid;
  ctx.lineWidth = 1;
  ctx.fillStyle = t.muted;
  ctx.textAlign = "right";
  for (let k = 0; k <= 4; k++) {
    const v = lo + (span * k) / 4,
      y = Y(v);
    ctx.beginPath();
    ctx.moveTo(L, y);
    ctx.lineTo(w - R, y);
    ctx.stroke();
    ctx.fillText(fmtPct(v), L - 6, y + 4);
  }
  ctx.strokeStyle = t.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  running.forEach((v, i) =>
    i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v)),
  );
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.fillStyle = t.muted;
  ctx.fillText(
    `win rate after more fights (up to ${n.toLocaleString()})`,
    w / 2,
    h - 8,
  );
}

/**
 * Histogram(s). `series` is [{hist: {edges, counts}, color, name}]. x labels use `fmtX` (default fmtNum).
 * Each series is normalised to its own share of fights so wins and losses of different counts compare.
 */
export function drawHistogram(
  canvas,
  series,
  { label = "", fmtX = fmtNum } = {},
) {
  const t = setup(canvas);
  const usable = series.filter(
    (s) => s.hist && s.hist.counts.some((c) => c > 0),
  );
  if (!usable.length) return noData(t);
  const { ctx, w, h } = t;
  const L = 12,
    R = 12,
    T = 22,
    B = 34;
  const edges = usable[0].hist.edges;
  const bins = usable[0].hist.counts.length;
  const share = usable.map((s) => {
    const tot = s.hist.counts.reduce((a, b) => a + b, 0);
    return s.hist.counts.map((c) => c / tot);
  });
  const top = Math.max(...share.flat());
  const bw = (w - L - R) / bins;
  usable.forEach((s, si) => {
    ctx.fillStyle = s.color;
    ctx.globalAlpha = usable.length > 1 ? 0.65 : 1;
    share[si].forEach((v, i) => {
      const bh = (v / top) * (h - T - B);
      ctx.fillRect(L + i * bw + 1, h - B - bh, Math.max(1, bw - 2), bh);
    });
  });
  ctx.globalAlpha = 1;
  ctx.strokeStyle = t.grid;
  ctx.beginPath();
  ctx.moveTo(L, h - B);
  ctx.lineTo(w - R, h - B);
  ctx.stroke();
  ctx.fillStyle = t.muted;
  ctx.textAlign = "left";
  ctx.fillText(fmtX(edges[0]), L, h - B + 14);
  ctx.textAlign = "right";
  ctx.fillText(fmtX(edges[edges.length - 1]), w - R, h - B + 14);
  ctx.textAlign = "right";
  ctx.fillStyle = t.muted;
  ctx.fillText(`tallest bar: ${fmtPct(top)} of fights`, w - R, 15);
  ctx.textAlign = "center";
  ctx.fillText(label, w / 2, h - 6);
  let lx = L;
  ctx.textAlign = "left";
  for (const s of usable) {
    ctx.fillStyle = s.color;
    ctx.fillRect(lx, 6, 10, 10);
    ctx.fillStyle = t.fg;
    ctx.fillText(s.name, lx + 14, 15);
    lx += 28 + ctx.measureText(s.name).width;
  }
}

export { fmtDuration };
