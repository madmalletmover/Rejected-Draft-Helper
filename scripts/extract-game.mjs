import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as asar from "@electron/asar";
import * as prettier from "prettier";

// Chunks worth keeping: everything except non-English locale bundles.
const keep = (f) =>
  f.endsWith(".js") && (!f.startsWith("locale-") || f.startsWith("locale-en-"));

// Where Steam puts app.asar by default. On a Mac it sits inside the game's .app bundle.
export function findAsar({
  platform = process.platform,
  home = os.homedir(),
} = {}) {
  const game = "steamapps/common/Rejected Draft";
  const candidates = [];
  if (platform === "darwin") {
    const dir = path.join(home, "Library/Application Support/Steam", game);
    if (fs.existsSync(dir))
      for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".app")))
        candidates.push(path.join(dir, f, "Contents/Resources/app.asar"));
  } else if (platform === "win32") {
    candidates.push(
      path.join("C:/Program Files (x86)/Steam", game, "resources/app.asar"),
    );
  } else {
    for (const steam of [".steam/steam", ".local/share/Steam"])
      candidates.push(path.join(home, steam, game, "resources/app.asar"));
  }
  return candidates.find((c) => fs.existsSync(c));
}

export async function extractGame({ asarPath, outDir }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rdsim-asar-"));
  try {
    try {
      asar.extractAll(asarPath, tmp);
    } catch (e) {
      // Native Steam binaries live in app.asar.unpacked and are not needed; anything else is fatal.
      if (!/app\.asar\.unpacked/.test(String(e.message))) throw e;
    }
    const pkg = JSON.parse(
      fs.readFileSync(path.join(tmp, "package.json"), "utf8"),
    );
    fs.mkdirSync(outDir, { recursive: true });
    const assets = path.join(tmp, "dist", "assets");
    const files = [];
    for (const f of fs.readdirSync(assets).filter(keep)) {
      const text = fs.readFileSync(path.join(assets, f), "utf8");
      const pretty = await prettier.format(text, { parser: "babel" });
      fs.writeFileSync(path.join(outDir, f), pretty);
      files.push(f);
    }
    return { version: pkg.version, files };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--asar");
  const asarPath = i > 0 ? process.argv[i + 1] : findAsar();
  if (!asarPath) {
    console.error(
      i > 0
        ? 'Put the path to app.asar after --asar, in quotes.'
        : 'Could not find the game in the default Steam folder. Run: npm run extract -- --asar "<path to app.asar>"',
    );
    process.exit(1);
  }
  console.log(`reading ${asarPath}`);
  const r = await extractGame({ asarPath, outDir: "work/game-src" });
  fs.mkdirSync("work", { recursive: true });
  fs.writeFileSync(
    "work/version.json",
    JSON.stringify({ version: r.version, files: r.files }, null, 2),
  );
  console.log(`extracted ${r.files.length} files, game ${r.version}`);
}
