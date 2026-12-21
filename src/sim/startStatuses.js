// Reads "Haste 36, Plague 14" into status counts a fight can start with. Only names the engine has been seen to use
// are accepted (checked by running every sketch); an unknown name is reported, never guessed.
import { parseAmount } from "./combatLog.js";

export const STATUS_NAMES = [
  "Balloon",
  "BananaPeel",
  "BlackFlame",
  "Bleed",
  "Brittle",
  "Burn",
  "Curse",
  "Electrocute",
  "EnergyWave",
  "Frailty",
  "Freeze",
  "Haste",
  "Hinder",
  "HotPotato",
  "Hypnotize",
  "Inspiration",
  "Irradiate",
  "Leap",
  "Paralysis",
  "Plague",
  "Poison",
  "Slow",
  "Thorns",
  "Wound",
];
const byKey = new Map(STATUS_NAMES.map((n) => [n.toLowerCase(), n]));

/** { statuses } on success, { error } with a message otherwise. */
export function parseStartStatuses(text) {
  const parts = String(text ?? "")
    .split(/[,;\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const statuses = {};
  for (const p of parts) {
    const m = /^([A-Za-z][A-Za-z ]*?)\s*[:=]?\s*(\d[\d.]*[KMBT]?)?$/.exec(p);
    if (!m)
      return {
        error: `Could not read “${p}”. Write it like “Haste 36, Plague 14”.`,
      };
    const name = byKey.get(m[1].replace(/\s+/g, "").toLowerCase());
    if (!name)
      return {
        error: `“${m[1]}” is not a status name I know. Known: ${STATUS_NAMES.join(", ")}.`,
      };
    if (m[2] === undefined)
      return { error: `${name} needs a number, like “${name} 5”.` };
    const v = parseAmount(m[2]);
    if (v === null) return { error: `Could not read the number in “${p}”.` };
    statuses[name] = v;
  }
  return { statuses };
}
