// Builds dist/index.html + dist/app.js: a classic IIFE bundle that runs from file:// with no network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import * as esbuild from "esbuild";
import { buildEngine } from "./build-engine.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function buildApp({ outDir = path.join(ROOT, "dist") } = {}) {
  // Browser flavour of the engine; the Node-flavoured build/engine.js stays for tests.
  const engineBrowser = path.join(ROOT, "build", "engine.browser.js");
  await buildEngine({
    workDir: path.join(ROOT, "work"),
    outFile: engineBrowser,
    platform: "browser",
    format: "esm",
  });
  const useBrowserEngine = {
    name: "browser-engine",
    setup(b) {
      b.onResolve({ filter: /build\/engine\.js$/ }, () => ({
        path: engineBrowser,
      }));
    },
  };
  const common = {
    bundle: true,
    platform: "browser",
    format: "iife",
    plugins: [useBrowserEngine],
    logLevel: "warning",
    legalComments: "none",
    target: "es2022",
  };

  const worker = await esbuild.build({
    ...common,
    entryPoints: [path.join(ROOT, "src/sim/worker-entry.js")],
    write: false,
  });
  const workerSource = worker.outputFiles[0].text;

  let commit = "unknown";
  try {
    if (!fs.existsSync(path.join(ROOT, ".git"))) throw new Error("no git");
    commit = execSync("git rev-parse --short HEAD", { cwd: ROOT })
      .toString()
      .trim();
    if (execSync("git status --porcelain", { cwd: ROOT }).toString().trim())
      commit += "+edits";
  } catch {}
  const stamp = { commit, date: new Date().toISOString().slice(0, 10) };

  fs.mkdirSync(outDir, { recursive: true });
  await esbuild.build({
    ...common,
    entryPoints: [path.join(ROOT, "src/ui/app.js")],
    outfile: path.join(outDir, "app.js"),
    define: {
      __WORKER_SOURCE__: JSON.stringify(workerSource),
      __BUILD_STAMP__: JSON.stringify(stamp),
    },
  });
  fs.copyFileSync(
    path.join(ROOT, "src/ui/index.html"),
    path.join(outDir, "index.html"),
  );
  return { outDir, workerBytes: workerSource.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = await buildApp();
  console.log(
    `built ${r.outDir} (worker ${(r.workerBytes / 1024).toFixed(0)} KB)`,
  );
}
