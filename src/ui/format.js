// Display formatting. Never emits NaN/Infinity and handles break_infinity Decimals of any size.

export const NUM_FORMATS = {
  sci: "Scientific (1.23e12)",
  named: "Named (1.23T)",
  eng: "Engineering (123e12)",
  letters: "Letters (K, M, B, T, aa…)",
  full: "Full digits (1,234,567)",
};
const NAMES = [
  "",
  "K",
  "M",
  "B",
  "T",
  "Qa",
  "Qi",
  "Sx",
  "Sp",
  "Oc",
  "No",
  "Dc",
  "Ud",
  "Dd",
  "Td",
  "Qad",
  "Qid",
  "Sxd",
  "Spd",
  "Ocd",
  "Nod",
  "Vg",
];
const ALPHA = "abcdefghijklmnopqrstuvwxyz";
let mode = "sci";
/** Picks how fmtNum writes large numbers. Unknown modes are ignored. */
export function setNumFormat(m) {
  if (Object.prototype.hasOwnProperty.call(NUM_FORMATS, m)) mode = m;
}
export function getNumFormat() {
  return mode;
}

/** Three significant figures, e.g. 1.50, 16.8, 250; the result may round up to 1000. */
function sig3(m) {
  return m >= 100 ? m.toFixed(0) : m >= 10 ? m.toFixed(1) : m.toFixed(2);
}

/** Compact number: 950, 12.3K, 2.50e12, 1.00e106, 1.00e-5. Accepts Decimal or number. The style of large numbers follows setNumFormat. */
export function fmtNum(x) {
  if (x === undefined || x === null) return "–";
  let mant, exp;
  if (typeof x === "number") {
    if (!Number.isFinite(x)) return "–";
    if (x === 0) return "0";
    exp = Math.floor(Math.log10(Math.abs(x)));
    mant = x / 10 ** exp;
  } else {
    if (typeof x.eq === "function" && x.eq(0)) return "0";
    mant = x.mantissa;
    exp = x.exponent;
    if (!Number.isFinite(mant) || !Number.isFinite(exp)) return "–";
  }
  const v = mant * 10 ** exp;
  if (Number.isFinite(v) && Math.abs(v) < 1e3 && Math.abs(v) >= 1e-3) {
    const a = Math.abs(v);
    const s = a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
    return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
  }
  const sci = () => {
    let m = mant,
      e = exp;
    if (Math.abs(m) >= 9.995) {
      m /= 10;
      e += 1;
    } // keep 9.999 -> 1.00e(n+1)
    return `${m.toFixed(2)}e${e}`;
  };
  if (mode === "sci") {
    if (Number.isFinite(v) && Math.abs(v) >= 1e3 && Math.abs(v) < 1e6)
      return (v / 1e3).toFixed(1) + "K";
    return sci();
  }
  if (mode === "full")
    return Number.isFinite(v) && Math.abs(v) < 1e15
      ? Math.round(v).toLocaleString("en-US")
      : sci();
  if (exp < 3 || mant < 0) return sci(); // tiny or negative large numbers: keep it simple
  let tier = Math.floor(exp / 3);
  let m = mant * 10 ** (exp - 3 * tier);
  let t = sig3(m);
  if (parseFloat(t) >= 1000) {
    m /= 1000;
    tier += 1;
    t = sig3(m);
  }
  if (mode === "eng") return `${t}e${tier * 3}`;
  if (mode === "named") return tier < NAMES.length ? t + NAMES[tier] : sci();
  // letters: K M B T, then aa ab ac ... az ba ...
  if (tier < 5) return t + NAMES[tier];
  const idx = tier - 5;
  const hi = Math.floor(idx / 26);
  return hi < 26 ? t + ALPHA[hi] + ALPHA[idx % 26] : sci();
}

export function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "–";
  const total = Math.round(ms / 1000);
  const d = Math.floor(total / 86400);
  if (d >= 365) return "over a year";
  const h = Math.floor((total % 86400) / 3600),
    m = Math.floor((total % 3600) / 60),
    s = total % 60;
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (d || h) parts.push(`${h}h`);
  if (d || h || m) parts.push(`${m}m`);
  if (!d) parts.push(`${s}s`);
  return parts.join(" ");
}

/** Percent that never rounds a near-miss into a certainty (or an impossibility). */
export function fmtPct(p) {
  if (!Number.isFinite(p)) return "–";
  if (p <= 0) return "0%";
  if (p >= 1) return "100%";
  if (p >= 0.9999) return ">99.99%";
  if (p < 0.0001) return "<0.01%";
  return (p * 100).toFixed(1) + "%";
}
