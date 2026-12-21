import fs from "node:fs";
import path from "node:path";

// Minified local names -> readable export names, per game version.
// Only export lines are appended to copies of the chunks; no game logic is edited.
export const NAME_MAP = {
  "0.9782.0": {
    "data-skill-tree": {
      Tc: "Tc",
      Do: "Do",
      ei: "ei",
      Ja: "Ja",
      Of: "Of",
      di: "skillNodes",
    },
    "game-store": {
      Li: "Li",
      ia: "ia",
      oa: "oa",
      Jc: "Jc",
      $c: "dollarC",
      _e: "_e",
      Pe: "useGameStore",
      Qi: "saveStorage",
      Vh: "prepareLoadedState",
      fs: "decodeSave",
      cs: "serializeSave",
      Zc: "SAVE_VERSION",
      Vr: "victoryDecaySum",
      ra: "rewardDecayNumber",
      Ca: "currencyBase",
      Xp: "autoBuyCandidates",
    },
  },
};
// Names the game's chunks already export (alias in the chunk -> readable name).
export const CHUNK_EXPORTS = {
  "0.9782.0": {
    "data-sketches": {
      b: "sketches",
      c: "profileId",
      S: "statMeta",
      k: "milestoneThresholds",
    },
    "data-skill-tree": {
      aE: "da",
      bZ: "cf",
      v: "wt",
      aA: "medalFlags",
      U: "shopUpgrades",
      Z: "currencyScale",
      bF: "shopUpgradeById",
      bG: "shopUnlocked",
    },
    vendor: { a: "Decimal" },
  },
};

export function patchChunks({ srcDir, outDir, version }) {
  const map = NAME_MAP[version];
  if (!map)
    throw new Error(
      `no name map for game version ${version}; add one to scripts/patch-chunks.mjs`,
    );
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(srcDir))
    fs.copyFileSync(path.join(srcDir, f), path.join(outDir, f));
  const patched = {};
  for (const [prefix, names] of Object.entries(map)) {
    const file = fs.readdirSync(outDir).find((f) => f.startsWith(prefix + "-"));
    if (!file) throw new Error(`chunk ${prefix}-*.js not found`);
    const p = path.join(outDir, file);
    const src = fs.readFileSync(p, "utf8");
    for (const local of Object.keys(names)) {
      const esc = local.replace(/\$/g, "\\$");
      if (!new RegExp(`^(?:  |const )${esc} = `, "m").test(src))
        throw new Error(`${prefix}: no top-level binding "${local}"`);
    }
    const line = `\nexport { ${Object.entries(names)
      .map(([l, r]) => `${l} as __sim_${r}`)
      .join(", ")} };\n`;
    fs.writeFileSync(p, src + line);
    patched[prefix] = file;
  }
  return patched;
}
