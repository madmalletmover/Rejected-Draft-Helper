/**
 * Seconds between a loss and the game's next automatic attempt.
 * Game source (game-store triggerDefeat / main-chunk defeat handler): the cooldown is fundamentals.deathRecovery,
 * halved while a battle speed-up is active (activeBattleSpeedupRemainingSeconds > 0); auto-retry restarts as soon
 * as the cooldown ends. The cooldown is real (wall-clock) seconds.
 */
export function retryGapSeconds(state) {
  const base = Number(state?.fundamentals?.deathRecovery);
  if (!Number.isFinite(base) || base < 0) return 0;
  return (state.activeBattleSpeedupRemainingSeconds || 0) > 0 ? base / 2 : base;
}
