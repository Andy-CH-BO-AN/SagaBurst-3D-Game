import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { clearOfBody, restingPose } from '../../src/world/HeldItemDrop'

describe('Held item drop', () => {
  it('lays a dropped item on its face on the ground, beside the body rather than under it', () => {
    // A shield held upright in the hand: thin along its own Z, standing 0.9 m tall.
    const bounds = new THREE.Box3(new THREE.Vector3(-0.3, -0.45, -0.03), new THREE.Vector3(0.3, 0.45, 0.03))
    const held = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.4)
    const position = new THREE.Vector3(0.2, 1, 0.1), rest = new THREE.Vector3(), lying = new THREE.Quaternion()
    restingPose(bounds, position, held, new THREE.Vector3(1, 1, 1), 0, rest, lying)

    // Its thin axis is vertical: it lies flat, and its lowest corner sits just on the ground.
    expect(Math.abs(new THREE.Vector3(0, 0, 1).applyQuaternion(lying).y)).toBeCloseTo(1, 5)
    const pose = new THREE.Matrix4().compose(rest, lying, new THREE.Vector3(1, 1, 1))
    const lowest = Math.min(...[0, 1, 2, 3, 4, 5, 6, 7].map(i => new THREE.Vector3(
      i & 1 ? 0.3 : -0.3, i & 2 ? 0.45 : -0.45, i & 4 ? 0.03 : -0.03).applyMatrix4(pose).y))
    expect(lowest).toBeGreaterThan(0)
    expect(lowest).toBeLessThan(0.03)

    // A body lying along +X through the pelvis at the origin; the shield's near edge overlaps it.
    const corners = [new THREE.Vector3(-0.3, 0, -0.1), new THREE.Vector3(0.3, 0, 0.5)]
    const shift = clearOfBody(new THREE.Vector3(0.2, 0, 0.1), corners, new THREE.Vector3(), 1, 0, new THREE.Vector3())
    expect(shift.x).toBe(0)
    // Its near edge (rest z + nearest corner z) moves out to the body half-width.
    expect(0.1 + shift.z + corners[0].z).toBeCloseTo(0.24, 5)
    // Past the head or feet, or already clear, it stays where it fell.
    expect(clearOfBody(new THREE.Vector3(1.5, 0, 0), corners, new THREE.Vector3(), 1, 0, new THREE.Vector3()).length()).toBe(0)
    expect(clearOfBody(new THREE.Vector3(0, 0, 0.6), corners, new THREE.Vector3(), 1, 0, new THREE.Vector3()).length()).toBe(0)
  })
})
