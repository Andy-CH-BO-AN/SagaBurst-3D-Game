import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { intersectsSweptPart } from '../../src/movement/SweptBodyCollision'
import { siegeRampSideSkirtBox, siegeRampUnderfillBounds } from '../../src/campaign/MobileSiegeRampPolicy'
import { getWalkRampHeight, resolveObstacleCollision, findBlockingProjectileObstacleAlongPath, TERRAIN_MIN_HEIGHT, type ObstacleData } from '../../src/world/Terrain'

describe('vehicle part swept body collision (pure geometry)', () => {
  it('seals the moving ramp sides below the slope while keeping the upper lane and rear pushers clear', () => {
    const surface = { startX: 0, startZ: 0, startY: .04, topY: 8.04, dirX: 0, dirZ: 1,
      length: 20, landing: 6, halfWidth: 2.5, mounted: true }
    const frame = new THREE.Vector3(0, surface.topY, 26)
    const skirt = siegeRampSideSkirtBox(new THREE.Box3(), surface, 2, 2, -1, () => 0).translate(frame)
    const obstacles: ObstacleData[] = [{ box: skirt, dynamic: true, isBarricade: true }]
    const previous = new THREE.Vector3(-4, 0, 3), body = new THREE.Vector3(-1, 0, 3)
    resolveObstacleCollision(body, previous, 0, true, 1, 2.6, 0, obstacles, { mountedSurfaces: true })
    expect(body.x).toBeCloseTo(-3.7)
    // A moving chassis still stops for a body against its skirt; no enclosing lane box.
    const collisionBody = { position: new THREE.Vector3(-2.6, 0, 3), radius: .5, height: 2.3, bottomOffset: 0 }
    expect(intersectsSweptPart(collisionBody, skirt, new THREE.Matrix4(), .1)).toBe(true)
    body.set(0, getWalkRampHeight(surface, 0, 3)!, 3)
    previous.copy(body)
    resolveObstacleCollision(body, previous, 0, true, 1, 2.6, 0, obstacles, { mountedSurfaces: true })
    expect(body).toEqual(previous)
    collisionBody.position.set(-1, 0, -1.6)
    expect(intersectsSweptPart(collisionBody, skirt, new THREE.Matrix4(), .1)).toBe(false)
    // The same reused bounds follow terrain and translation on the next geometry update.
    surface.startZ = 5
    siegeRampSideSkirtBox(skirt, surface, 2, 2, -1, (_x, z) => z / 10)
    expect(skirt.min.y + surface.topY).toBeCloseTo(.55)
  })

  it('recovers a saved actor from the ramp/deck seam outside the full hull without lifting them onto its roof', () => {
    const surface = { startX: 0, startZ: 0, startY: .04, topY: 8.04, dirX: 0, dirZ: 1,
      length: 20, landing: 6, halfWidth: 2.5, mounted: true }
    const deck = new THREE.Box3(new THREE.Vector3(-2.5, 7.79, 20), new THREE.Vector3(2.5, 8.04, 26))
    const underfill = siegeRampUnderfillBounds(new THREE.Box3(new THREE.Vector3(-2.5, -.21, 0),
      new THREE.Vector3(2.5, 8.04, 20)), deck, surface)
    const frame = new THREE.Vector3(0, 8.04, 26)
    const obstacles: ObstacleData[] = [
      { box: underfill, walkSurface: surface, solidBelow: TERRAIN_MIN_HEIGHT - .15, dynamic: true, isBarricade: true },
      { box: deck, walkSurface: surface, dynamic: true, isBarricade: true },
      ...[-1, 1].map(side => ({ box: siegeRampSideSkirtBox(new THREE.Box3(), surface, 0, 26, side, () => 0).translate(frame),
        dynamic: true, isBarricade: true })),
    ]
    const position = new THREE.Vector3(0, 0, 19.8)
    resolveObstacleCollision(position, position.clone(), 0, true, .5, 2.3, 0, obstacles, { walkSurfaces: true })
    expect(position.toArray()).toEqual([3.2, 0, 19.8])
    resolveObstacleCollision(position, position.clone(), 0, true, .5, 2.3, 0, obstacles, { walkSurfaces: true })
    expect(position.toArray()).toEqual([3.2, 0, 19.8])
    // Once recovered, an adjacent opponent has an unobstructed attack segment;
    // combat obstruction rules remain unchanged and the hull stays intact.
    expect(findBlockingProjectileObstacleAlongPath(new THREE.Vector3(4.5, 1, 19.8),
      new THREE.Vector3(position.x, 1, position.z), obstacles)).toBeNull()
    position.set(0, 8.04, 23)
    const previous = position.clone()
    resolveObstacleCollision(position, previous, 0, true, 1, 2.6, 0, obstacles, { mountedSurfaces: true })
    expect(position).toEqual(previous)
    // Flight has no walk-surface admission. Only the real wedge is solid, not
    // the taller front/deck AABB above this low tail section.
    previous.set(0, 4, 3)
    position.set(0, 4, 4)
    resolveObstacleCollision(position, previous, 0, false, .5, 2.3, 0, obstacles)
    expect(position.toArray()).toEqual([0, 4, 4])
  })

})
