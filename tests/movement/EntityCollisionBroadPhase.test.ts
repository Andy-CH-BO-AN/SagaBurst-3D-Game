import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  resolveEntityCollision,
  type EntityCollisionBody,
  type ObstacleData,
} from '../../src/world/Terrain'

function body(
  x: number,
  z: number,
  radius = 0.5,
  anchored = false,
): EntityCollisionBody {
  return {
    position: new THREE.Vector3(x, 0, z),
    radius,
    height: 2.3,
    bottomOffset: 0,
    anchored,
  }
}

describe('EntityCollisionBroadPhase', () => {
  it('separates mounted bodies on an admitted slope instead of anchoring them inside its broadphase box', () => {
    const first = { ...body(-.2, 4, 1), mountedSurfaces: true }
    const second = { ...body(.2, 4, 1), mountedSurfaces: true }
    first.position.y = second.position.y = 1
    const obstacle: ObstacleData = { isBarricade: true, box: new THREE.Box3(new THREE.Vector3(-3, 0, 0), new THREE.Vector3(3, 3, 12)),
      walkSurface: { startX: 0, startZ: 0, startY: 0, dirX: 0, dirZ: 1, length: 12, landing: 0, topY: 3, halfWidth: 3, mounted: true } }
    resolveEntityCollision(first, second, [obstacle])
    expect(first.position.distanceTo(second.position)).toBeCloseTo(2)
    expect(first.position.y).toBe(1)
  })
})
