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
