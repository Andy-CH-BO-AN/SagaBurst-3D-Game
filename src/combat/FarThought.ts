/** Four-gate siege: a soldier on foot past this camera distance thinks in steps instead of every frame. */
export const FAR_THOUGHT_DISTANCE = 64
/** Seconds between two such thoughts; each one simulates all the time saved up since the last. */
export const FAR_THOUGHT_INTERVAL = .15
/** The longest frame the simulation steps; an unseen swing is caught up one of these before it can hit. */
export const LONGEST_FRAME = .05
/** A far rider still this far from the enemy he chases cannot reach him before his next thought. */
export const FAR_RIDER_CLEARANCE = 8
/** Far shooters keep one clear/blocked sight answer this many times longer (time and movement). */
export const FAR_SIGHT_REUSE_SCALE = 2
/** The bow's release clip starts this long before the cooldown ends. */
export const BOW_RELEASE_WINDUP = .04

/**
 * How long a far soldier may save up time when his next blow or arrow is `secondsToAttack` away and he has
 * already saved `savedSeconds` (this frame included). 0 on the frame the attack is due: he never strikes
 * later than he would have by thinking every frame.
 */
export function farThoughtInterval(secondsToAttack: number, savedSeconds: number): number {
  return savedSeconds < secondsToAttack ? FAR_THOUGHT_INTERVAL : 0
}
