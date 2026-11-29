import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { FallingRider, riderFallDamage } from '../../src/movement/FallingRider'
import { getTownRampartLayout, townRampFoundation } from '../../src/town/TownRamparts'
import { PLAYER_FOOT_OFFSET, stepPlayerFootBody } from '../../src/player/PlayerFootBody'
import {
  getTerrainHeight,
  getWalkRampHeight,
  resolveEntityCollision,
  resolveObstacleCollision,
  type ObstacleData
} from '../../src/world/Terrain'

function deck(y: number): ObstacleData {
  return {
    isBarricade: false,
    box: new THREE.Box3(new THREE.Vector3(-2, y - .35, 0), new THREE.Vector3(2, y, 10)),
    walkSurface: {
      startX: 0, startZ: 0, startY: y, topY: y,
      dirX: 0, dirZ: 1, length: 10, landing: 0, halfWidth: 2, mounted: true,
    },
  }
}

describe('obstacle walk-surface collision', () => {
  it('sweeps a thin railing from the approach side, slides along it and exits through the opening', () => {
    const rail: ObstacleData = { isBarricade: false,
      box: new THREE.Box3(new THREE.Vector3(0, 10, -4), new THREE.Vector3(.2, 11.4, 4)) }
    const position = new THREE.Vector3(18, 10, 1)
    const previous = new THREE.Vector3(-2, 10, 0)
    resolveObstacleCollision(position, previous, 0, true, .5, 2.3, 0, [rail])
    expect(position.toArray()).toEqual([-.5, 10, 1])
    previous.copy(position)
    position.set(.1, 10, 3)
    resolveObstacleCollision(position, previous, 0, true, .5, 2.3, 0, [rail])
    expect(position.toArray()).toEqual([-.5, 10, 3])
    previous.copy(position)
    position.z = 5
    resolveObstacleCollision(position, previous, 0, true, .5, 2.3, 0, [rail])
    expect(position.toArray()).toEqual([-.5, 10, 5])
    previous.copy(position)
    position.x = 2
    resolveObstacleCollision(position, previous, 0, true, .5, 2.3, 0, [rail])
    expect(position.toArray()).toEqual([2, 10, 5])
  })

  it('finds the nearest clear side or corner across a spatial cell boundary, regardless of collider order', () => {
    const obstacles = [
      { isBarricade: false, box: new THREE.Box3(new THREE.Vector3(5, -1, -2), new THREE.Vector3(7.8, 4, 2)) },
      { isBarricade: false, box: new THREE.Box3(new THREE.Vector3(8, -1, -1), new THREE.Vector3(10, 4, 1)) },
    ]
    const origin = new THREE.Vector3(6.8, 0, 0)
    for (const layout of [obstacles, [...obstacles].reverse()]) {
      const position = origin.clone()
      resolveObstacleCollision(position, origin, 0, true, .5, 2.3, 0, layout, { groundHeight: () => 0 })
      const body = new THREE.Box3(
        new THREE.Vector3(position.x - .499999, .001, position.z - .499999),
        new THREE.Vector3(position.x + .499999, 2.299, position.z + .499999),
      )
      expect(layout.some(obstacle => obstacle.box.intersectsBox(body))).toBe(false)
      // Reaching the opposite side of the first box is legal but farther away.
      expect(position.distanceTo(origin)).toBeLessThan(2.25)
      const recovered = position.clone()
      resolveObstacleCollision(position, recovered, 0, true, .5, 2.3, 0, layout, { groundHeight: () => 0 })
      expect(position).toEqual(recovered)
    }
  })

  it('exits a solid cluster even when internal faces fill the nearest candidate list', () => {
    const outer = { isBarricade: false,
      box: new THREE.Box3(new THREE.Vector3(-7, -2, -9), new THREE.Vector3(7, 9, 9)) }
    const inner = Array.from({ length: 20 }, (_, i) => {
      const edge = .3 + .15 * i
      return { isBarricade: false,
        box: new THREE.Box3(new THREE.Vector3(-edge, -2, -edge), new THREE.Vector3(edge, 9, edge)) }
    })
    const origin = new THREE.Vector3(0, getTerrainHeight(0, 0), 0)
    const position = origin.clone()
    resolveObstacleCollision(position, origin, 0, true, .5, 2.3, 0, [outer, ...inner])
    const body = new THREE.Box3(
      new THREE.Vector3(position.x - .499999, position.y + .001, position.z - .499999),
      new THREE.Vector3(position.x + .499999, position.y + 2.299, position.z + .499999),
    )
    expect([outer, ...inner].some(obstacle => obstacle.box.intersectsBox(body))).toBe(false)
    expect(position.distanceTo(origin)).toBeLessThan(12)
  })

  it('keeps recovered feet clear of rising terrain and resumes falling above lower ground', () => {
    const wall = { isBarricade: false,
      box: new THREE.Box3(new THREE.Vector3(-.3, -2, -3), new THREE.Vector3(.3, 6, 3)) }
    const ground = (x: number) => x > .5 ? 1.5 : x < -.5 ? -.6 : 0
    const position = new THREE.Vector3(.14, PLAYER_FOOT_OFFSET, 0)
    const dt = 1 / 60
    let state = stepPlayerFootBody(position, position.clone(), { velocityY: 0, onGround: true }, dt, [wall], ground)
    expect(position.y - PLAYER_FOOT_OFFSET).toBeGreaterThan(ground(position.x))
    expect(state.onGround).toBe(false)
    const recovered = position.clone()
    state = stepPlayerFootBody(position, recovered, state, dt, [wall], ground)
    expect(position.x).toBe(recovered.x)
    expect(position.y).toBeLessThan(recovered.y)
    expect(state.onGround).toBe(false)
  })

  it('rejects an embedded previous pose when a broad foundation has no local side exit', () => {
    const foundation = { isBarricade: false,
      box: new THREE.Box3(new THREE.Vector3(-30, -2, -30), new THREE.Vector3(30, 1.4, 30)) }
    const position = new THREE.Vector3(0, .2, 0), previous = new THREE.Vector3(-.1, 0, 0)
    const collision = resolveObstacleCollision(position, previous, 0, true, .5, 2.3, 0,
      [foundation], { recoverOnly: true })
    expect(position.y).toBeGreaterThanOrEqual(foundation.box.max.y)
    expect(position.distanceTo(previous)).toBeLessThan(3)
    expect(collision).toEqual({ velocityY: 0, onGround: true, recovered: true })
  })

  it('keeps a supported actor on the platform when a closer horizontal exit would drop it', () => {
    const platform = deck(6)
    const wall = { isBarricade: false,
      box: new THREE.Box3(new THREE.Vector3(-2, 6, 4), new THREE.Vector3(2.1, 10, 6)) }
    const position = new THREE.Vector3(1.95, 6, 5)
    const collision = resolveObstacleCollision(position, position.clone(), 0, true, .5, 2.3, 0,
      [wall, platform], { walkSurfaces: true })
    expect(collision).toEqual({ velocityY: 0, onGround: true, recovered: true })
    expect(getWalkRampHeight(platform.walkSurface!, position.x, position.z)).toBe(position.y)
    expect(wall.box.clone().expandByScalar(.499999).containsPoint(position)).toBe(false)
  })

  it('does not let a crowded mount separate a ground body through a thin railing', () => {
    const rail: ObstacleData = { isBarricade: false,
      box: new THREE.Box3(new THREE.Vector3(0, 10, -4), new THREE.Vector3(.2, 11.4, 4)) }
    const first = { position: new THREE.Vector3(-.6, 10, 0), radius: 1, height: 2.6, bottomOffset: 0, anchored: true }
    const second = { position: new THREE.Vector3(-.5, 10, 0), radius: .5, height: 2.3, bottomOffset: 0 }
    resolveEntityCollision(first, second, [rail])
    expect(second.position.toArray()).toEqual([-.5, 10, 0])
    // Recover an existing penetration toward its nearby clear side.
    first.position.x = .3
    second.position.x = -.3
    resolveEntityCollision(first, second, [rail])
    expect(second.position.x).toBeCloseTo(-1.2)
  })

  it('seals each whole rampart foundation while retaining mounted travel and recovering embedded bodies', () => {
    for (const ramp of getTownRampartLayout().ramps) {
      const s = ramp.surface
      const obstacles = [townRampFoundation(s)]
      const point = (along: number, lateral: number, upper: boolean) => {
        const x = s.startX + s.dirX * along - s.dirZ * lateral
        const z = s.startZ + s.dirZ * along + s.dirX * lateral
        return new THREE.Vector3(x, upper ? getWalkRampHeight(s, x, z)! : getTerrainHeight(x, z), z)
      }
      // A radius touches the grounded front lip before its centre reaches the
      // walk plane; preserve the original small step at that first contact.
      const entrance = point(.1, 0, false), entranceExpected = point(.1, 0, true)
      resolveObstacleCollision(entrance, point(-1.2, 0, false), 0, true, 1, 2.6, 0, obstacles, { mountedSurfaces: true })
      expect(entrance.toArray()).toEqual(entranceExpected.toArray())
      const under = point(6, 0, false), outside = point(6, 5, false)
      resolveObstacleCollision(under, outside, 0, true, 1, 2.6, 0, obstacles, { mountedSurfaces: true })
      expect(Math.abs((under.x - s.startX) * -s.dirZ + (under.z - s.startZ) * s.dirX)).toBeCloseTo(s.halfWidth + 1.32)
      // The same support boxes cannot snag the uphill part of a mount's radius.
      const upper = point(6.4, 0, true), expected = upper.clone()
      resolveObstacleCollision(upper, point(6, 0, true), 0, true, 1, 2.6, 0, obstacles, { mountedSurfaces: true })
      expect(upper.toArray()).toEqual(expected.toArray())
      const embedded = point(s.length - 2, 0, false), groundY = embedded.y
      resolveObstacleCollision(embedded, embedded.clone(), 0, true, 1, 2.6, 0, obstacles, { mountedSurfaces: true })
      expect(Math.abs((embedded.x - s.startX) * -s.dirZ + (embedded.z - s.startZ) * s.dirX)).toBeCloseTo(s.halfWidth + 1.32)
      expect(embedded.y).toBeCloseTo(Math.max(groundY, getTerrainHeight(embedded.x, embedded.z)))
      const anchored = { position: point(6, 5, false), radius: 1, height: 2.6, bottomOffset: 0, anchored: true }
      const other = { position: point(6, 4.32, false), radius: 1, height: 2.6, bottomOffset: 0 }
      const before = other.position.clone()
      resolveEntityCollision(anchored, other, obstacles)
      expect(other.position).toEqual(before)
    }
  })

  it('lands an existing falling rider on the actual slope and preserves height-based damage', () => {
    const slope = deck(12)
    slope.walkSurface!.startY = 0
    slope.box.min.y = -.35
    const feet = new THREE.Vector3(0, 10, 5)
    const rider = new FallingRider()
    rider.begin(feet, new THREE.Vector3())
    const height = rider.update(feet, 1, [slope], 500, () => -100)
    expect(feet.toArray()).toEqual([0, 6, 5])
    expect(height).toBe(4)
    expect(riderFallDamage(90, height!)).toBe(24)
    expect(rider.active).toBe(false)
    expect(rider.update(feet, 1, [slope], 500, () => -100)).toBeNull()
  })

})
