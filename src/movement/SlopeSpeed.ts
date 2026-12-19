/** Ground grade (rise over run along the step) beyond which slope stops slowing or speeding further. */
const MAX_UPHILL_GRADE = 0.6
const MAX_DOWNHILL_GRADE = 0.4
/** Speed lost per unit of uphill grade, and gained per unit of downhill grade. */
const UPHILL_LOSS = 0.6
const DOWNHILL_GAIN = 0.25

/**
 * Speed multiplier for walking or riding over open terrain: uphill slower (down to 0.64 on a
 * 60% grade), downhill a little faster (up to 1.1 on a 40% grade). Flat ground is 1.
 */
export function slopeSpeedMultiplier(grade: number): number {
  if (!Number.isFinite(grade)) return 1
  if (grade > 0) return 1 - Math.min(grade, MAX_UPHILL_GRADE) * UPHILL_LOSS
  return 1 + Math.min(-grade, MAX_DOWNHILL_GRADE) * DOWNHILL_GAIN
}
