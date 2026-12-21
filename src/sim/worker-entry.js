// Runs inside a Blob worker. Re-imports the save (workers share nothing), then runs its slice of fights.
import { importSave } from "../save/importSave.js";
import { loadSave } from "../engine/fight.js";
import { runBatch } from "./monteCarlo.js";

let stop = new AbortController();

self.onmessage = async ({ data }) => {
  if (data.type === "stop") return stop.abort();
  try {
    stop = new AbortController();
    loadSave(await importSave(data.saveText));
    const aggregate = await runBatch(data.input, data.iterations, {
      seed: data.seed,
      maxMs: data.maxMs,
      signal: stop.signal,
      onProgress: (done, snap) =>
        self.postMessage({ type: "progress", aggregate: snap }),
    });
    self.postMessage({ type: "done", aggregate });
  } catch (e) {
    self.postMessage({ type: "error", message: String(e?.message ?? e) });
  }
};
