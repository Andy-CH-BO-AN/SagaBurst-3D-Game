import { describe, expect, it } from 'vitest'
import { angleDifference, canUseMountedBowOrbit } from '../../src/movement/MountedArcherOrbit'

describe('Ground mounted archer steering', () => {
  it('uses forward orbit after charge reaches combat while preserving held positions and other units', () => {
    expect(canUseMountedBowOrbit('charge', true, false)).toBe(true)
    expect(canUseMountedBowOrbit('attack', true, false)).toBe(true)
    expect(canUseMountedBowOrbit('defend', true, false)).toBe(false)
    expect(canUseMountedBowOrbit('charge', true, true)).toBe(false)
    expect(canUseMountedBowOrbit('charge', false, false)).toBe(false)
  })
  it('takes the short turn across the rear-facing ±180 degree seam', () => {
    const from = 179 * Math.PI / 180
    const to = -179 * Math.PI / 180
    expect(angleDifference(to, from)).toBeCloseTo(2 * Math.PI / 180)
  })
})
