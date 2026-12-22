# Rejected Draft battle simulator

An unofficial fan tool for Rejected Draft by Kuzzi, not affiliated with or endorsed by the developer. It imports your save, simulates fights with the game's own combat code, and shows win odds, graphs and time to win. It runs offline and never writes to the game or save folders.

**No game code or data is included.** You build the app from your own installed copy. **Don't share the built app (`dist/`)**: it contains the game's scripts.

## Build it (Windows)

No programming knowledge needed.

1. Install the game on Steam (this build is for v0.9782).
2. Install the LTS version of [Node.js](https://nodejs.org) (20 or newer) with the default options.
3. On GitHub, click **Code → Download ZIP** and unzip it, for example to `C:\RejectedDraftSim`.
4. Open that folder, type `cmd` in the address bar and press Enter.
5. Run `npm install`.
6. In Steam, right-click the game → **Manage → Browse local files**, then open `resources`. Copy the folder's full path from the address bar.
7. Run this, using your path followed by `\app.asar`:
   ```
   npm run extract -- --asar "C:\Program Files (x86)\Steam\steamapps\common\Rejected Draft\resources\app.asar"
   ```
8. Run `npm run build:app`.
9. Open `dist\index.html` in Chrome, Edge or Firefox.
10. Click the open button and choose your save, `slot-N.json`, in `%APPDATA%\Rejected Draft\saves\steam` (`last-slot.txt` shows your last slot). Pick a sketch, set the number of fights and press **Run**.

**Problems?** Check the terminal message. Usually the `app.asar` path is wrong or Node.js isn't found (reopen the terminal after installing it). Saves from another game version import with a warning; corrupt, edited or demo saves are rejected.

## Build it (Mac)

Not yet tried on a real Mac.

1. Install the game on Steam (this build is for v0.9782).
2. Install the LTS version of [Node.js](https://nodejs.org) (20 or newer) with the default options.
3. On GitHub, click **Code → Download ZIP** and double-click it to unzip.
4. Open the Terminal app, type `cd ` (with the space), drag the unzipped folder onto the window and press Enter.
5. Run these one at a time:
   ```
   npm install
   npm run extract
   npm run build:app
   open -a "Google Chrome" dist/index.html
   ```
   For Firefox, use `open -a Firefox dist/index.html`. Safari is untested.
6. Click the open button, press **⌘⇧G**, paste `~/Library/Application Support/Rejected Draft/saves/steam/` and choose your save, `slot-N.json`.

**Game not found?** (for example, your Steam library is on another drive) In Steam, right-click the game → **Manage → Browse local files**. Right-click the game app → **Show Package Contents**, then open `Contents/Resources`. Type `npm run extract -- --asar ` in Terminal, drag `app.asar` onto the window and press Enter.

## After a game update

On Windows, repeat steps 5, 7 and 8. On a Mac, repeat step 5. A "missing binding" error means the game's internal names changed: update the name it lists in `scripts/patch-chunks.mjs`.

## Features

**Fights**
- Win chance, fight length and ETA graphs for any sketch
- Upgrade ranking: which stat helps most, with a first-win time for each
- Chained fights: start with leftover HP and buffs/debuffs
- Eraser preview using the exact HP factor from your save
- Pinned results to compare saves, stats or sketches

**Run planning**
- Test every sketch at once in a sortable table, or only those in your run that aren't maxed
- "What can I kill?": maxes the sketches you can beat, applies the rewards and currency purchases, then re-tests the rest
- Add other sketches' rewards to a single fight
- Next redraw: try several redraws, spend quintessence and compare guarantees
- Milestone planner: rewards toward the next concept milestone, including brush and booster options (excludes passive income and milestone rewards; booster moves aren't verified in-game)

**Combat log**
- Compare a real fight with simulated ones
- View pasted logs as a timeline (the game keeps the last 500 events)

Dark, light and system themes are included.

## More

- Version history: the app's Notes tab. Update `src/ui/version.js` with each change.
- Personal use only; see [LICENSE](LICENSE)
