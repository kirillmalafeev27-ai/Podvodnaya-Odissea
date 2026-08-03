import { GAME_CONFIG } from "./config.js";

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function leviathanSearchDelaySeconds(mode, randomUnit = Math.random()) {
  const config = GAME_CONFIG.leviathan;
  const randomExtra = config.randomSearchMinSeconds
    + (config.randomSearchMaxSeconds - config.randomSearchMinSeconds) * clamp(Number(randomUnit) || 0, 0, 1);
  const multiplier = mode === "recall" ? config.recallTimeMultiplier : 1;
  return (config.minimumSearchSeconds + randomExtra) * multiplier;
}

export function leviathanDetectionChance(idleThinkingSeconds) {
  const config = GAME_CONFIG.leviathan;
  return clamp(
    config.baseDetectionChance + Math.max(0, Number(idleThinkingSeconds) || 0) * config.detectionGrowthPerSecond,
    config.baseDetectionChance,
    config.maximumDetectionChance,
  );
}

export function isInsideLeviathanSearchZone(playerPosition, center, radius = GAME_CONFIG.leviathan.searchRadius) {
  if (!playerPosition || !center) return false;
  const dx = Number(playerPosition.x) - Number(center.x);
  const dy = Number(playerPosition.y) - Number(center.y);
  const dz = Number(playerPosition.z) - Number(center.z);
  return Math.hypot(dx, dy, dz) <= radius;
}

// The hunt timer is a warning, not the weapon. The creature may only kill once
// its body actually reaches the diver, so every death has a visible cause.
export function hasLeviathanReachedPlayer(
  leviathanPosition,
  playerPosition,
  contactDistance = GAME_CONFIG.leviathan.contactDistance,
) {
  if (!leviathanPosition || !playerPosition) return false;
  const dx = Number(playerPosition.x) - Number(leviathanPosition.x);
  const dy = Number(playerPosition.y) - Number(leviathanPosition.y);
  const dz = Number(playerPosition.z) - Number(leviathanPosition.z);
  return Math.hypot(dx, dy, dz) <= contactDistance;
}

// While the hunt timer runs, the body has to cover the remaining gap in the
// remaining time; otherwise the deadline would expire with the creature still
// on the other side of the map.
export function leviathanApproachSpeed(distanceToTarget, secondsRemaining, config = GAME_CONFIG.leviathan) {
  const distance = Math.max(0, Number(distanceToTarget) || 0);
  const seconds = Math.max(0.25, Number(secondsRemaining) || 0);
  return clamp(distance / seconds, config.searchSpeed, config.approachSpeedLimit);
}
