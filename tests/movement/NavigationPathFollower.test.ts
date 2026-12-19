import * as THREE from 'three'
import { searchesPerFrame } from '../helpers/navigationBudget'
import { describe, expect, it } from 'vitest'
import { NavigationPathFollower } from '../../src/navigation/NavigationPathFollower'
import { NavigationWorld } from '../../src/navigation/NavigationWorld'
import { getTerrainHeight, getWalkRampHeight, type ObstacleData, type WalkRampSurface } from '../../src/world/Terrain'
import { rampNavigationSides } from '../../src/town/TownRamparts'

function obstacle(
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
): ObstacleData {
  return {
    box: new THREE.Box3(
      new THREE.Vector3(minX, 0, minZ),
      new THREE.Vector3(maxX, 3, maxZ),
    ),
    isBarricade: true,
  }
}

/** A raised entrance as Town builds one: a ramp up to a landing against a wall, its sides sealed for navigation only. */
function raisedEntrance(): { obstacles: ObstacleData[]; surface: WalkRampSurface; ground: number } {
  const ground = getTerrainHeight(0, 5)
  const surface: WalkRampSurface = { startX: 0, startZ: 12, dirX: 0, dirZ: -1, halfWidth: 4.2, length: 8, landing: 6, startY: ground, topY: ground + 3 }
  const box = new THREE.Box3(new THREE.Vector3(-4.2, ground - 1, -2), new THREE.Vector3(4.2, ground + 3, 12))
  const wall = new THREE.Box3(new THREE.Vector3(-8, ground - 1, -4), new THREE.Vector3(8, ground + 5, -2))
  return { surface, ground, obstacles: [
    { box, walkSurface: surface, solidBelow: box.min.y, isBarricade: false, navigationPassable: true },
    ...rampNavigationSides(surface),
    { box: wall, isBarricade: false },
  ] }
}

describe('NavigationPathFollower', () => {

  it('follows A star waypoints around a blocking wall when both sides remain connected', () => {
    const world = new NavigationWorld({ minX: -50, maxX: 50, minZ: -50, maxZ: 50, cellSize: 2 })
    world.rebuild([
      obstacle(-1, -8, 1, 8),
    ])
    world.beginFrame()

    const follower = new NavigationPathFollower()
    const out = new THREE.Vector3()
    const start = new THREE.Vector3(-8, 0, 0)
    const goal = new THREE.Vector3(8, 0, 0)

    expect(
      follower.resolveMoveTarget(start, goal, world, true, out),
    ).toBe('path')
    expect(out.equals(goal)).toBe(false)
    expect(world.grid.isBlocked(world.grid.worldToCell(out)!)).toBe(false)
  })

  it('keeps following a clear existing path when unrelated topology changes hit a pending replan, and pauses only when a remaining cell becomes blocked', () => {
    const budget = 1
    const world = new NavigationWorld({ minX: -40, maxX: 40, minZ: -40, maxZ: 40, cellSize: 2 }, searchesPerFrame(budget))
    const wall = obstacle(-1, -8, 1, 8)
    world.rebuild([wall])
    world.beginFrame()

    const follower = new NavigationPathFollower()
    const out = new THREE.Vector3()
    const start = new THREE.Vector3(-8, 0, 0)
    const goal = new THREE.Vector3(8, 0, 0)

    expect(follower.resolveMoveTarget(start, goal, world, true, out)).toBe('path')
    const safeWaypoint = out.clone()

    // Rebuild with a distant obstacle so topology revision changes, then exhaust the 1-request budget.
    world.rebuild([wall, obstacle(-36, -36, -32, -32)])
    world.beginFrame()
    new NavigationPathFollower().resolveMoveTarget(
      new THREE.Vector3(-20, 0, -20),
      new THREE.Vector3(-20, 0, 20),
      world,
      true,
      new THREE.Vector3(),
    )
    // Another actor queues ahead, so the next frame's single search is its turn.
    new NavigationPathFollower().resolveMoveTarget(
      new THREE.Vector3(20, 0, -20),
      new THREE.Vector3(20, 0, 20),
      world,
      true,
      new THREE.Vector3(),
    )

    expect(follower.resolveMoveTarget(start, goal, world, true, out)).toBe('path')
    expect(out.toArray()).toEqual(safeWaypoint.toArray())

    // Block a cell directly on the follower's remaining path while it still waits its turn.
    world.rebuild([
      wall,
      obstacle(safeWaypoint.x - 1.5, safeWaypoint.z - 1.5, safeWaypoint.x + 1.5, safeWaypoint.z + 1.5),
    ])
    world.beginFrame()

    expect(follower.resolveMoveTarget(start, goal, world, true, out)).toBe('pending')
  })

  it('plans again from the ground after a walker is pushed off a ramp side, instead of steering into the raised side', () => {
    const { obstacles, surface, ground } = raisedEntrance()
    const world = new NavigationWorld({ minX: -30, maxX: 30, minZ: -30, maxZ: 40, cellSize: 2 })
    world.rebuild(obstacles)
    world.beginFrame()
    const follower = new NavigationPathFollower()
    const out = new THREE.Vector3()
    const goal = new THREE.Vector3(0, ground + 3, 0)
    const walker = new THREE.Vector3(0, getWalkRampHeight(surface, 0, 9)!, 9)
    expect(follower.resolveMoveTarget(walker, goal, world, true, out)).toBe('path')

    // Crowding shoves it over the side near the high end; it lands on the ground beside the ramp.
    walker.set(5, getTerrainHeight(5, 3), 3)
    world.beginFrame()
    expect(follower.resolveMoveTarget(walker, goal, world, true, out)).toBe('path')
    const height = getWalkRampHeight(surface, out.x, out.z)
    expect(height === null || height <= walker.y + .75).toBe(true)
  })
})
