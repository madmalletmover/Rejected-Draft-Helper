// Imports a Rejected Draft save by running the game's own load pipeline:
// its decoder (base64/JSON + HMAC integrity check), its post-load preparation,
// its version migrations and its stat recomputation, via the store's rehydrate().
import {
  useGameStore,
  saveStorage,
  prepareLoadedState,
  decodeSave,
  BUILT_FOR,
} from "../../build/engine.js";

export class SaveError extends Error {
  constructor(message) {
    super(message);
    this.name = "SaveError";
  }
}

const major = (v) =>
  String(v ?? "")
    .replace(/^v/i, "")
    .split(".")
    .slice(0, 2)
    .join(".");
const PROFILES_OK = new Set(["steam", "web"]);

export async function importSave(text) {
  if (typeof text !== "string" || !text.trim())
    throw new SaveError("The file is empty.");
  let decoded;
  try {
    decoded = await decodeSave(text);
  } catch (e) {
    const m = String(e?.message ?? e);
    if (/integrity/i.test(m))
      throw new SaveError(
        `The save failed the game's integrity check (${m}). Was it edited?`,
      );
    throw new SaveError(
      `This does not look like a Rejected Draft save (${m}).`,
    );
  }
  const env = decoded?.envelope;
  if (!env?.state?.playerStats && !env?.state?.battleStats)
    throw new SaveError("The save has no player data.");

  const profile = env.meta?.profile ?? env.state?.saveProfile;
  if (profile && !PROFILES_OK.has(profile)) {
    throw new SaveError(
      `This is a "${profile}" save${/demo/i.test(profile) ? " (Steam Demo)" : ""}; only full-game saves are supported.`,
    );
  }

  const savedPlayerStats = env.state.playerStats;
  // Feed the game's own loader the same shape its storage layer returns.
  // The simulator never saves: make the game's storage layer unable to write or remove anything.
  saveStorage.setItem = () => {};
  saveStorage.removeItem = async () => {};
  saveStorage.getItem = async () => {
    const state = { ...env.state };
    prepareLoadedState(state);
    if (!state.lastOpenedGameVersion && env.meta?.gameVersion)
      state.lastOpenedGameVersion = env.meta.gameVersion;
    return { state, version: env.version };
  };
  try {
    await useGameStore.persist.rehydrate();
  } catch (e) {
    throw new SaveError(
      `The game's loader rejected this save: ${e?.message ?? e}`,
    );
  }
  const state = useGameStore.getState();

  const warnings = [];
  const saveVersion = env.meta?.gameVersion ?? state.lastOpenedGameVersion;
  if (saveVersion && major(saveVersion) !== major(BUILT_FOR)) {
    warnings.push(
      `Save is from game ${saveVersion}, but this simulator was built from ${BUILT_FOR}; results may differ.`,
    );
  }
  if (savedPlayerStats) {
    const drift = [];
    for (const [k, v] of Object.entries(savedPlayerStats)) {
      const now = state.playerStats[k];
      if (now == null) continue;
      const a = Number(v),
        b = now.toNumber();
      if (
        Number.isFinite(a) &&
        Number.isFinite(b) &&
        Math.abs(a - b) > 1e-6 * Math.max(1, Math.abs(a))
      )
        drift.push(k);
    }
    if (drift.length)
      warnings.push(
        `Recomputed stats differ from the stats stored in the save for: ${drift.join(", ")}.`,
      );
  }

  return {
    gameVersion: saveVersion ?? "unknown",
    slot: env.meta?.slot ?? state.currentSaveSlot ?? null,
    savedAt: env.meta?.savedAt ?? state.lastSaveTime ?? null,
    lastEnemyId: state.lastEnemyId ?? null,
    state,
    player: state.playerStats,
    warnings,
  };
}
