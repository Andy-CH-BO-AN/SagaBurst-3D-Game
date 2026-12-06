/**
 * HitStop.ts
 * Animation-clock freeze on impact that gives the frozen time back right after.
 *
 * A hold stops the owning animator's clock for a few frames. The held seconds become
 * debt, and the following frames run at up to (1 + HIT_STOP_CATCH_UP_RATE)× until the
 * debt is repaid, so an action that is held still ends when it would have without the
 * hold. Swing cadence, hit windows of later swings and AI attack timing are unchanged.
 */

/** Extra playback speed while repaying held time: 1 means up to 2× until caught up. */
export const HIT_STOP_CATCH_UP_RATE = 1
/** Remainders below this are float noise from subtracting frame steps. */
const EPSILON = 1e-9

export class HitStopClock {
  private hold = 0
  private debt = 0

  /** True while the clock is frozen. */
  get frozen(): boolean { return this.hold > 0 }

  /** Held seconds not yet given back. */
  get pendingDebt(): number { return this.debt }

  /** Freeze for `seconds`. Overlapping holds keep the longer one; they never stack. */
  freeze(seconds: number): void {
    if (!(seconds > 0) || !Number.isFinite(seconds)) return
    this.hold = Math.max(this.hold, seconds)
  }

  /** Converts one real frame step into the animator's step. */
  advance(dt: number): number {
    if (!(dt > 0) || !Number.isFinite(dt)) return dt
    let live = dt
    if (this.hold > 0) {
      const held = Math.min(live, this.hold)
      this.hold -= held
      if (this.hold < EPSILON) this.hold = 0
      this.debt += held
      live -= held
    }
    if (live > 0 && this.hold === 0 && this.debt > 0) {
      const repaid = Math.min(this.debt, live * HIT_STOP_CATCH_UP_RATE)
      this.debt -= repaid
      if (this.debt < EPSILON) this.debt = 0
      live += repaid
    }
    return live
  }

  /** Drops any hold and debt, e.g. when a new action starts. */
  clear(): void {
    this.hold = 0
    this.debt = 0
  }
}
