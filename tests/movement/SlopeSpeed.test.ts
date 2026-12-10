import { describe, expect, it } from 'vitest'
import { slopeSpeedMultiplier } from '../../src/movement/SlopeSpeed'

describe('slopeSpeedMultiplier', () => {
  it('slows climbs, speeds descents and stops changing past the steepest grade', () => {
    const flat = slopeSpeedMultiplier(0)
    expect(flat).toBe(1)
    expect(slopeSpeedMultiplier(0.3)).toBeLessThan(flat)
    expect(slopeSpeedMultiplier(0.6)).toBeLessThan(slopeSpeedMultiplier(0.3))
    expect(slopeSpeedMultiplier(3)).toBe(slopeSpeedMultiplier(0.6))
    expect(slopeSpeedMultiplier(-0.2)).toBeGreaterThan(flat)
    expect(slopeSpeedMultiplier(-3)).toBe(slopeSpeedMultiplier(-0.4))
    expect(slopeSpeedMultiplier(Number.NaN)).toBe(1)
  })
})
