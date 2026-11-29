import { describe, expect, it } from 'vitest'
import { angleDifference, canUseMountedBowOrbit, steerOrbitForward, orbitRadius, orbitTurnRate, writeOrbitDirection } from '../../src/movement/MountedArcherOrbit'

describe('Ground mounted archer steering', () => {
  it('uses forward orbit after charge reaches combat while preserving held positions and other units', () => {
    expect(canUseMountedBowOrbit('charge', true, false)).toBe(true)
    expect(canUseMountedBowOrbit('attack', true, false)).toBe(true)
    expect(canUseMountedBowOrbit('defend', true, false)).toBe(false)
    expect(canUseMountedBowOrbit('charge', true, true)).toBe(false)
    expect(canUseMountedBowOrbit('charge', false, false)).toBe(false)
  })
  it('runs forward around a stationary centre on either side and supports faster cat mounts without multiplier drift', () => {
    for (const [side, speed] of [[-1, 12], [1, 12], [1, 15]] as const) {
      const radius = orbitRadius(30, speed, .3)
      const p = { x: radius, z: 0 }, target = { x: 0, z: 0 }, direction = { x: 0, z: 0 }
      let yaw = side === 1 ? Math.PI : 0
      const dt = 1 / 60
      let maxTurn = 0, maxForwardError = 0, maxLateral = 0
      for (let frame = 0; frame < 900; frame++) {
        writeOrbitDirection(direction, p, target, side, radius)
        const previousYaw = yaw
        yaw = steerOrbitForward(direction, yaw, Math.atan2(direction.x, direction.z), speed, dt, radius)
        maxTurn = Math.max(maxTurn, Math.abs(angleDifference(yaw, previousYaw)))
        const dx = direction.x * speed * dt, dz = direction.z * speed * dt
        maxForwardError = Math.max(maxForwardError, Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw) - speed * dt))
        maxLateral = Math.max(maxLateral, Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw)))
        p.x += dx; p.z += dz
      }
      expect(maxTurn).toBeLessThanOrEqual(orbitTurnRate(speed, radius) * dt + 1e-10)
      expect(maxForwardError).toBeLessThan(1e-10)
      expect(maxLateral).toBeLessThan(1e-10)
      expect(Math.abs(Math.hypot(p.x, p.z) - radius)).toBeLessThan(1)
    }
  })
  it('takes the short turn across the rear-facing ±180 degree seam', () => {
    const from = 179 * Math.PI / 180
    const to = -179 * Math.PI / 180
    expect(angleDifference(to, from)).toBeCloseTo(2 * Math.PI / 180)
  })
})
