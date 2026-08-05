import { GAME_CONFIG } from "./config.js";

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function distanceBetween(a, b) {
  const dx = Number(b.x) - Number(a.x);
  const dy = Number(b.y) - Number(a.y);
  const dz = Number(b.z) - Number(a.z);
  return Math.hypot(dx, dy, dz);
}

// Attention is not a dice roll. The diver is safe for the whole grace period
// and is noticed the moment it runs out, so "why is it coming for me?" always
// has the same answer: you have not moved for two minutes.
export function leviathanIdleProgress(idleSeconds, graceSeconds = GAME_CONFIG.leviathan.idleGraceSeconds) {
  const grace = Math.max(0.001, Number(graceSeconds) || 0);
  return clamp(Math.max(0, Number(idleSeconds) || 0) / grace, 0, 1);
}

export function shouldLeviathanNoticeIdlePlayer(idleSeconds, graceSeconds = GAME_CONFIG.leviathan.idleGraceSeconds) {
  return leviathanIdleProgress(idleSeconds, graceSeconds) >= 1;
}

// The hunt is pure geometry: a zone anchored on the mistake, a body that has to
// swim there, and a diver who is free to leave. Nothing here runs on a timer.
export function isInsideLeviathanSearchZone(position, center, radius = GAME_CONFIG.leviathan.searchRadius) {
  if (!position || !center) return false;
  return distanceBetween(position, center) <= radius;
}

// Sight has to be earned: the creature only picks the diver out once its own
// body is inside the zone it was sent to, and the diver is still in there.
export function hasLeviathanFoundPlayer(
  leviathanPosition,
  playerPosition,
  center,
  radius = GAME_CONFIG.leviathan.searchRadius,
) {
  return isInsideLeviathanSearchZone(leviathanPosition, center, radius)
    && isInsideLeviathanSearchZone(playerPosition, center, radius);
}

// The creature may only kill once its body actually reaches the diver, so every
// death has a visible cause.
export function hasLeviathanReachedPlayer(
  leviathanPosition,
  playerPosition,
  contactDistance = GAME_CONFIG.leviathan.contactDistance,
) {
  if (!leviathanPosition || !playerPosition) return false;
  return distanceBetween(leviathanPosition, playerPosition) <= contactDistance;
}

// A hunt that ends without a kill is over only once the body is back on its own
// patrol anchor.
export function hasLeviathanReachedHome(
  leviathanPosition,
  homePosition,
  arrivalDistance = GAME_CONFIG.leviathan.homeArrivalDistance,
) {
  if (!leviathanPosition || !homePosition) return false;
  return distanceBetween(leviathanPosition, homePosition) <= arrivalDistance;
}

// One cruise speed for patrolling, hunting and going home — the creature never
// has a faster gear. The single exception goes the other way: a correct answer
// given while it is already inside the zone throws it off, and it crawls at a
// quarter speed until the diver's next mistake.
export function leviathanSpeed(slowed = false, config = GAME_CONFIG.leviathan) {
  return slowed ? config.cruiseSpeed / config.answeredSlowFactor : config.cruiseSpeed;
}
