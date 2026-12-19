import * as THREE from 'three'
import { searchesPerFrame } from '../helpers/navigationBudget'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { NavigationPathFollower } from '../../src/navigation/NavigationPathFollower'
import {
  NavigationWorld,
} from '../../src/navigation/NavigationWorld'
import {
  getTerrainHeight,
  getWalkRampHeight,
  type ObstacleData,
  type WalkRampSurface,
} from '../../src/world/Terrain'
import { rampNavigationSides } from '../../src/town/TownRamparts'
import { markObstacleTopologyChanged } from '../../src/world/ObstacleTopology'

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

describe('NavigationWorld', () => {

  it('rebuilds only when shared obstacle topology changes', () => {
    const world = new NavigationWorld({ minX: -50, maxX: 50, minZ: -50, maxZ: 50, cellSize: 2 })
    const obstacles: ObstacleData[] = []

    expect(world.sync(obstacles)).toBe(true)
    const firstRevision = world.revision
    expect(world.sync(obstacles)).toBe(false)
    expect(world.revision).toBe(firstRevision)

    obstacles.push(obstacle(-1, -1, 1, 1))

    expect(world.sync(obstacles)).toBe(true)
    expect(world.revision).toBe(firstRevision + 1)
    expect(
      world.grid.isBlocked(world.grid.worldToCell(new THREE.Vector3(0, 0, 0))!),
    ).toBe(true)

    obstacles.pop()
    expect(world.sync(obstacles)).toBe(true)
    expect(
      world.grid.isBlocked(world.grid.worldToCell(new THREE.Vector3(0, 0, 0))!),
    ).toBe(false)
  })

  it('invalidates a moved ground footprint only when raster occupancy changes and releases its old cells', () => {
    const world = new NavigationWorld({ minX: -12, maxX: 12, minZ: -12, maxZ: 12 })
    const moving = { ...obstacle(-1.8, -12, -.2, 12), dynamic: true }
    const fixed = obstacle(8, 8, 10, 10), obstacles = [moving, fixed]
    const start = new THREE.Vector3(-6, 0, 0), goal = new THREE.Vector3(6, 0, 0), out = new THREE.Vector3()
    const follower = new NavigationPathFollower()
    world.sync(obstacles)
    expect(follower.resolveMoveTarget(start, goal, world, true, out)).toBe('unreachable')
    const revision = world.revision
    moving.box.translate(new THREE.Vector3(.1, 3, 0))
    expect(world.sync(obstacles)).toBe(false)
    expect(world.revision).toBe(revision)
    moving.box.translate(new THREE.Vector3(0, 0, 26))
    expect(world.sync(obstacles)).toBe(true)
    expect(world.revision).toBe(revision + 1)
    expect(world.grid.isBlocked(world.grid.worldToCell({ x: -1, z: 0 })!)).toBe(false)
    expect(world.grid.isBlocked(world.grid.worldToCell({ x: 9, z: 9 })!)).toBe(true)
    expect(follower.resolveMoveTarget(start, goal, world, true, out)).toBe('path')
    moving.box.translate(new THREE.Vector3(0, 0, 2))
    expect(world.sync(obstacles)).toBe(false)
    obstacles.shift()
    expect(world.sync(obstacles)).toBe(true)
    expect(world.queryPath(start, goal).status).toBe('path')
  })

  it('rejects disconnected regions before spending an A star request', () => {
    const budget = 2
    const world = new NavigationWorld({ minX: -50, maxX: 50, minZ: -50, maxZ: 50, cellSize: 2 }, searchesPerFrame(budget))
    world.rebuild([
      obstacle(-1, -50, 1, 50),
    ])
    world.beginFrame()

    expect(
      world.queryPath(
        new THREE.Vector3(-10, 0, 0),
        new THREE.Vector3(10, 0, 0),
      ).status,
    ).toBe('unreachable')

    // The disconnected query above must not consume the frame A* budget.
    for (let i = 0; i < budget; i++) {
      expect(
        world.queryPath(
          new THREE.Vector3(-10, 0, -40 + i * 4),
          new THREE.Vector3(-20, 0, -40 + i * 4),
        ).status,
      ).toBe('path')
    }
  })

  it('routes a body on a sealed band out over open ground, never through the wall beside it', () => {
    const world = new NavigationWorld({ minX: -20, maxX: 20, minZ: -20, maxZ: 20, cellSize: 2 })
    const tall = (minX: number, maxX: number) => new THREE.Box3(new THREE.Vector3(minX, -100, -10), new THREE.Vector3(maxX, 100, 10))
    world.rebuild([
      // A solid wall with the nearest walkable cell just behind it.
      { box: tall(-.6, 0), isBarricade: false },
      // Nav-only seal: open ground for the body, sealed for routing, wider than the plain snap reach.
      { box: tall(0, 10), isBarricade: false, physicalPassable: true },
    ])
    world.beginFrame()
    const result = world.queryPath({ x: .5, z: 0 }, { x: -15, z: 0 })
    expect(result.status).toBe('path')
    const first = world.grid.cellToWorld((result as { path: { x: number; z: number }[] }).path[0])
    // Out across the seal's open side, then around the wall's end.
    expect(first.x).toBeGreaterThan(10)
  })

  it('spends a frame budget in search time: one long search ends the frame, cheap ones share it, and the first always runs', () => {
    let clock = 0, read = 0
    const cost = [5, 1, 1, 1, 1]
    // Each search reads the clock twice; the second read adds that search's cost.
    const world = new NavigationWorld({ minX: -50, maxX: 50, minZ: -50, maxZ: 50, cellSize: 2 },
      { msPerFrame: 3, now: () => (read++ % 2 ? clock += cost.shift()! : clock) })
    world.rebuild([obstacle(-1, -8, 1, 8)])
    const query = (z: number, owner?: object) => world.queryPath({ x: -8, z }, { x: 8, z }, owner).status
    const waiting = {}
    world.beginFrame()
    expect(query(-16)).toBe('path') // 5ms, over budget, still runs as the frame's first
    expect(query(-8, waiting)).toBe('pending')
    world.beginFrame() // the waiting owner's 1ms search runs first
    expect(query(0)).toBe('path')
    expect(query(8)).toBe('path')
    expect(query(16)).toBe('pending')
    expect(query(-8, waiting)).toBe('path')
  })

  it('routes a goal standing in a ramp side seal to the ramp, not to the ground below its raised side', () => {
    const { obstacles, surface } = raisedEntrance()
    const world = new NavigationWorld({ minX: -30, maxX: 30, minZ: -30, maxZ: 40, cellSize: 2 })
    world.rebuild(obstacles)
    world.beginFrame()
    const goal = new THREE.Vector3(4.1, getWalkRampHeight(surface, 4.1, 3)!, 3)
    const result = world.queryPath(new THREE.Vector3(12, getTerrainHeight(12, 20), 20), goal)
    expect(result.status).toBe('path')
    const last = world.grid.cellToWorld(result.status === 'path' ? result.path.at(-1)! : { x: 0, z: 0 })
    expect(getWalkRampHeight(surface, last.x, last.z)).not.toBeNull()
  })
})

it('updates one deferred owner to its latest destination and searches it first on rebuilt topology', () => {
  const world = new NavigationWorld({ minX: 0, maxX: 100, minZ: 0, maxZ: 100, cellSize: 2 }, searchesPerFrame(2))
  world.rebuild([]); world.beginFrame()
  const find = vi.spyOn(world.grid, 'findPathCells'); onTestFinished(() => find.mockRestore())
  world.queryPath({ x: 5, z: 5 }, { x: 15, z: 5 })
  world.queryPath({ x: 5, z: 15 }, { x: 15, z: 15 })
  const owner = {}
  expect(world.queryPath({ x: 5, z: 25 }, { x: 15, z: 25 }, owner).status).toBe('pending')
  expect(world.queryPath({ x: 5, z: 25 }, { x: 35, z: 25 }, owner).status).toBe('pending')
  const before = find.mock.calls.length
  world.beginFrame()
  expect(find.mock.calls.length - before).toBe(1)
  const result = world.queryPath({ x: 5, z: 25 }, { x: 35, z: 25 }, owner)
  expect(result.status).toBe('path')
  if (result.status === 'path') expect(result.path.at(-1)).toEqual({ x: 17, z: 12 })
  world.queryPath({ x: 5, z: 45 }, { x: 35, z: 45 })
  expect(world.queryPath({ x: 5, z: 65 }, { x: 35, z: 65 }, owner).status).toBe('pending')
  world.rebuild([obstacle(18, 55, 22, 80)])
  const beforeDrain = find.mock.calls.length
  world.beginFrame()
  // The waiting owner keeps its turn: its search runs before anyone else asks this frame.
  expect(find.mock.calls.length - beforeDrain).toBe(1)
  const rebuilt = world.queryPath({ x: 5, z: 65 }, { x: 35, z: 65 }, owner)
  expect(find.mock.calls.length - beforeDrain).toBe(1)
  expect(rebuilt.status).toBe('path')
  if (rebuilt.status === 'path') expect(rebuilt.path.every(cell => !world.grid.isBlocked(cell))).toBe(true)
})

it('serves every waiting owner when the topology is rebuilt each frame by a destroyed obstacle', () => {
  const world = new NavigationWorld({ minX: -20, maxX: 20, minZ: -20, maxZ: 20 }, searchesPerFrame(1))
  const obstacles: ObstacleData[] = [obstacle(-12, -1, 12, 1), obstacle(14, 10, 15, 11)]
  world.sync(obstacles)
  const owners = [-8, 0, 8].map(x => ({ start: { x, z: -10 }, goal: { x, z: 10 } }))
  const served = new Set<number>()
  for (let frame = 0; frame < 4; frame++) {
    // A felled tree or broken caltrop changes topology between frames.
    if (frame > 0) obstacles.push(obstacles.shift()!) && markObstacleTopologyChanged(obstacles)
    world.sync(obstacles)
    world.beginFrame()
    owners.forEach((owner, index) => {
      if (world.queryPath(owner.start, owner.goal, owner).status === 'path') served.add(index)
    })
  }
  expect([...served].sort()).toEqual([0, 1, 2])
})

it('serves the waiting FIFO after eight moving footprints change every frame without spending another budget', () => {
  const budget = 2
  const world = new NavigationWorld({ minX: -20, maxX: 20, minZ: -20, maxZ: 20 }, searchesPerFrame(budget))
  const obstacles = Array.from({ length: 8 }, (_, i) => ({
    ...obstacle(-18 + i * 4, -8 + i * .25, -16 + i * 4, -2 + i * .25), dynamic: true,
  }))
  const owners = Array.from({ length: budget * 2 + 1 }, (_, i) => ({
    start: new THREE.Vector3(-16 + i * 8, 0, -14), goal: new THREE.Vector3(-16 + i * 8, 0, 14),
  }))
  world.sync(obstacles)
  const find = vi.spyOn(world.grid, 'findPathCells'); onTestFinished(() => find.mockRestore())
  const served = new Set<number>()
  let latestGoalServed = false
  for (let frame = 0; frame < 8; frame++) {
    const before = find.mock.calls.length
    world.beginFrame(true)
    // Peace actors may request before the vehicle update, but must not consume
    // searches against geometry that will be invalidated later in this frame.
    world.queryPath(owners[0].start, owners[0].goal, owners[0])
    if (frame === 1) {
      owners[4].goal.x = 12
      expect(world.queryPath(owners[4].start, owners[4].goal, owners[4]).status).toBe('pending')
    }
    expect(find.mock.calls.length).toBe(before)
    for (const moving of obstacles) moving.box.translate(new THREE.Vector3(0, 0, .48))
    expect(world.sync(obstacles)).toBe(true)
    world.resumePathSearches()
    owners.forEach((owner, index) => {
      const result = world.queryPath(owner.start, owner.goal, owner)
      if (result.status === 'path') {
        served.add(index)
        expect(result.path.every(cell => !world.grid.isBlocked(cell))).toBe(true)
        if (index === 4 && frame >= 1) {
          expect(result.path.at(-1)).toEqual(world.grid.worldToCell(owner.goal))
          latestGoalServed = true
        }
      }
    })
    const after = find.mock.calls.length
    world.resumePathSearches()
    expect(find.mock.calls.length).toBe(after)
    expect(after - before).toBeLessThanOrEqual(budget)
  }
  expect(served.size).toBe(owners.length)
  expect(latestGoalServed).toBe(true)
})
