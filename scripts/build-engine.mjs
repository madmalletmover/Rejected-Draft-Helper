import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { patchChunks, NAME_MAP, CHUNK_EXPORTS } from "./patch-chunks.mjs";

const BANNER = `
const __g = globalThis;
if (!__g.window) __g.window = __g;
// The game picks its profile from window.electron.saves: present = "steam" (the real game's numbers), absent = "web" (a demo profile with weaker sketches and other overrides).
if (!__g.window.electron) __g.window.electron = { saves: {} };
if (!__g.document) __g.document = { createElement: () => ({ style: {}, getContext: () => null, setAttribute() {}, appendChild() {}, addEventListener() {} }), addEventListener() {}, removeEventListener() {}, hasFocus: () => true, body: { appendChild() {} }, documentElement: { style: {}, classList: { add() {}, remove() {} } }, querySelector: () => null, getElementById: () => null, head: { appendChild() {} } };
if (!__g.localStorage) { const m = new Map(); __g.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; }
if (!__g.navigator) __g.navigator = { userAgent: "node", language: "en", hardwareConcurrency: 4 };
if (!__g.requestAnimationFrame) __g.requestAnimationFrame = (f) => setTimeout(() => f(Date.now()), 16);
if (!__g.cancelAnimationFrame) __g.cancelAnimationFrame = (i) => clearTimeout(i);
if (!__g.addEventListener) __g.addEventListener = () => {};
if (!__g.removeEventListener) __g.removeEventListener = () => {};
`;

export async function buildEngine({
  workDir = "work",
  outFile = "build/engine.js",
  platform = "node",
  format = "esm",
} = {}) {
  const { version } = JSON.parse(
    fs.readFileSync(path.join(workDir, "version.json"), "utf8"),
  );
  const patchedDir = path.join(workDir, "patched");
  const patched = patchChunks({
    srcDir: path.join(workDir, "game-src"),
    outDir: patchedDir,
    version,
  });
  const lines = [];
  for (const [prefix, names] of Object.entries(NAME_MAP[version]))
    lines.push(
      `export { ${Object.values(names)
        .map((r) => `__sim_${r} as ${r}`)
        .join(", ")} } from "./patched/${patched[prefix]}";`,
    );
  for (const [prefix, names] of Object.entries(CHUNK_EXPORTS[version])) {
    const file = fs
      .readdirSync(patchedDir)
      .find((f) => f.startsWith(prefix + "-"));
    lines.push(
      `export { ${Object.entries(names)
        .map(([l, r]) => `${l} as ${r}`)
        .join(", ")} } from "./patched/${file}";`,
    );
  }
  lines.push(`export const BUILT_FOR = ${JSON.stringify(version)};`);
  const entry = path.join(workDir, "engine-entry.generated.js");
  fs.writeFileSync(entry, lines.join("\n") + "\n");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    outfile: outFile,
    platform,
    format,
    banner: { js: BANNER },
    logLevel: "warning",
    minify: false,
    legalComments: "none",
    plugins: [
      {
        name: "missing-dynamic",
        setup(b) {
          // Locale chunks that were not extracted resolve to an empty module.
          b.onResolve({ filter: /^\.\/locale-.*\.js$/ }, (a) =>
            fs.existsSync(path.join(a.resolveDir, a.path))
              ? null
              : { path: a.path, namespace: "empty" },
          );
          b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({
            contents: "export default {};",
            loader: "js",
          }));
        },
      },
    ],
  });
  return { version, outFile };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = await buildEngine();
  console.log(`built ${r.outFile} for game ${r.version}`);
}
