/** How a charging rider ranks targets, shared by the main thread and the target-search worker. */
export const CAVALRY_FORWARD_CONE_COS = 0.2 // ~78° forward cone
/** The widest a rider ever looks for someone to charge. */
export const CAVALRY_SEARCH_MAX = 120

/** The lowest score a target can get per metre, so distance alone can rule it out. */
export function cavalryScoreFactor(isPassthrough: boolean): number {
  return isPassthrough ? 0.5 : 0.6
}

export function scoreCavalryTargetWithForward(
  cx: number,
  cz: number,
  forwardX: number,
  forwardZ: number,
  tx: number,
  tz: number,
  isPassthrough: boolean,
): number {
  const dx = tx - cx
  const dz = tz - cz
  const distSq = dx * dx + dz * dz
  if (distSq < 0.0001) return isPassthrough ? Infinity : 1000

  const dist = Math.sqrt(distSq)
  const dot = (forwardX * dx + forwardZ * dz) / dist

  if (isPassthrough) {
    // In pass-through, ignore targets behind or far to the sides
    if (dot < CAVALRY_FORWARD_CONE_COS) return Infinity
    return dist * (1.2 - 0.7 * dot)
  }

  // Normal charge selection:
  if (dot > 0) {
    return dist * (1.2 - 0.6 * dot)
  }

  // Targets behind are heavily penalized so forward enemies take precedence
  return dist * (3.5 - 2.0 * dot)
}
