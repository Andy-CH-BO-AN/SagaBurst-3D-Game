/**
 * FinalBlowSlowMotion.ts
 * A short slow-motion beat when the player's kill clears the last nearby hostile.
 *
 * The scene loop converts each real frame step through `advance`; the beat runs on real time,
 * so its length does not depend on the scale it applies. Offline only: a networked co-op scene
 * keeps real time and never asks for the scaled step.
 */

/** Simulation speed at the start of the beat; it eases back to 1 by the end. */
export const FINAL_BLOW_TIME_SCALE = 0.3
/** Real seconds the beat lasts. */
export const FINAL_BLOW_SECONDS = 1.1

export class FinalBlowSlowMotion {
  private remaining = 0

  get active(): boolean { return this.remaining > 0 }

  trigger(): void { this.remaining = FINAL_BLOW_SECONDS }

  /** Real step → simulation step. Holds the slowest scale for the first half, then eases out. */
  advance(realDt: number): number {
    if (!(realDt > 0) || this.remaining <= 0) return realDt
    const progress = 1 - this.remaining / FINAL_BLOW_SECONDS
    this.remaining = Math.max(0, this.remaining - realDt)
    const ease = progress < 0.5 ? 0 : (progress - 0.5) / 0.5
    return realDt * (FINAL_BLOW_TIME_SCALE + (1 - FINAL_BLOW_TIME_SCALE) * ease * ease)
  }

  clear(): void { this.remaining = 0 }
}
