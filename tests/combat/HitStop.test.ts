import { describe, expect, it } from 'vitest'
import { HitStopClock } from '../../src/combat/HitStop'

/** Real seconds a clock needs to play `actionSeconds` of animation at a fixed frame step. */
function realSecondsToFinish(clock: HitStopClock, actionSeconds: number, step: number, holdAt?: { elapsed: number; seconds: number }): number {
  let animation = 0
  let real = 0
  let held = false
  while (animation < actionSeconds - 1e-9) {
    if (holdAt && !held && animation >= holdAt.elapsed) { clock.freeze(holdAt.seconds); held = true }
    animation += clock.advance(step)
    real += step
  }
  return real
}

describe('Hit-stop clock', () => {
  it('freezes on impact and replays the held time, so a held swing still ends on its unheld schedule', () => {
    const step = 1 / 120
    const unheld = realSecondsToFinish(new HitStopClock(), 0.48, step)
    const clock = new HitStopClock()
    const held = realSecondsToFinish(clock, 0.48, step, { elapsed: 0.24, seconds: 0.08 })

    expect(held).toBeCloseTo(unheld, 6)
    expect(clock.pendingDebt).toBe(0)

    const frozen = new HitStopClock()
    frozen.freeze(0.05)
    expect(frozen.advance(0.02)).toBe(0)
    frozen.freeze(0.01) // a weaker overlapping hold never extends the stronger one
    expect(frozen.advance(0.03)).toBe(0)
    expect(frozen.frozen).toBe(false)
    frozen.clear() // a new action starts at normal speed instead of repaying an old hold
    expect(frozen.advance(0.02)).toBe(0.02)
  })
})
