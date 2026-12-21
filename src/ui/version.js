// Simulator version. Bump VERSION and add a CHANGELOG entry (newest first) with every change.
// Patch = fix, minor = new feature or view, major = changes how results are produced.
export const VERSION = "1.7.0";

export const CHANGELOG = [
  {
    version: "1.7.0",
    notes: [
      "Enemy list: toggle between all enemies and this run only",
      "Enemy list height can be dragged taller or shorter (remembered)",
    ],
  },
  {
    version: "1.6.0",
    notes: [
      "Version number and changelog in the app",
      "Number style menu; compact milestone planner; color-coded results",
    ],
  },
  {
    version: "1.5.0",
    notes: [
      "Tabbed layout, Re-import button",
      "Milestone planner (brush and booster what-ifs)",
      "Red rows for sketches you cannot kill",
    ],
  },
  {
    version: "1.4.0",
    notes: [
      "Next redraw planner (spend pending QE, guarantee ranking)",
      "Dark mode, in-run sweep",
    ],
  },
  {
    version: "1.3.0",
    notes: [
      "What can I kill in this run, all-sketches table",
      "Currency rewards and shop spending",
    ],
  },
  {
    version: "1.0.0",
    notes: [
      "Win odds, time to victory, upgrade ranking, combat log check",
      "Runs the game's own combat code against your save",
    ],
  },
];

// stamp = { commit, date } injected at build time, or null when unstamped.
export function versionLabel(stamp) {
  return stamp ? `v${VERSION} (${stamp.commit}, ${stamp.date})` : `v${VERSION}`;
}
