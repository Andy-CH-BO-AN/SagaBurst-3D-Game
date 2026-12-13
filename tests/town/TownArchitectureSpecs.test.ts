import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { NavigationWorld } from '../../src/navigation/NavigationWorld'
import {
  architectureSpec,
  CIVIC_BUILDING_KINDS,
  DEEP,
  townCenterFloorNavigationEdges,
  TOWN_CENTER_NAV_SEAL_BAND,
  type ArchitectureCollider, type ArchitectureFaction, type BuildingSpec, type LocalRect,
} from '../../src/town/architecture/ArchitectureSpecs'
import { standingPlayerY, stepPlayerFootBody } from '../../src/player/PlayerFootBody'
import { TOWN_NAVIGATION_BOUNDS } from '../../src/town/TownBounds'
import { TOWN_CENTER } from '../../src/town/TownLayout'
import { rampNavigationSides } from '../../src/town/TownRamparts'
import { type ObstacleData, type WalkRampSurface } from '../../src/world/Terrain'

const FACTIONS: readonly ArchitectureFaction[] = ['roman', 'viking']
const SPECS: readonly BuildingSpec[] = FACTIONS.flatMap(faction => CIVIC_BUILDING_KINDS.map(kind => architectureSpec(faction, kind)))
/** Everything an on-foot or mounted body can hit (overhead roof volumes start above riders). */
const blocking = (spec: BuildingSpec): ArchitectureCollider[] => spec.colliders.filter(c => c.role !== 'roof' && c.role !== 'overhead')
const overlaps = (c: ArchitectureCollider, r: LocalRect, margin = 0): boolean =>
  c.box[0] < r.maxX + margin && c.box[3] > r.minX - margin && c.box[2] < r.maxZ + margin && c.box[5] > r.minZ - margin
const label = (spec: BuildingSpec) => `${spec.faction}/${spec.kind}`

describe('Town architecture plans', () => {

  it('keep collider and floor inside their authored plan and match the public entrance to its floor edge', () => {
    for (const spec of SPECS) {
      const e = spec.envelope
      if (spec.kind === 'weapons') {
        const publicFloorFront = Math.max(...spec.floor.filter(r => spec.entrance.x > r.minX && spec.entrance.x < r.maxX).map(r => r.maxZ))
        expect(spec.entrance.z, label(spec)).toBe(publicFloorFront)
      }
      for (const c of [...spec.colliders.map(c => ({ minX: c.box[0], maxX: c.box[3], minZ: c.box[2], maxZ: c.box[5] })), ...spec.floor]) {
        expect(c.minX, label(spec)).toBeGreaterThanOrEqual(e.minX - 1e-6)
        expect(c.maxX, label(spec)).toBeLessThanOrEqual(e.maxX + 1e-6)
        expect(c.minZ, label(spec)).toBeGreaterThanOrEqual(e.minZ - 1e-6)
        expect(c.maxZ, label(spec)).toBeLessThanOrEqual(e.maxZ + 1e-6)
      }
    }
  })

  it('give enterable halls an open doorway, a clear aisle and NPC anchors on free floor', () => {
    const halls = SPECS.filter(spec => spec.interior)
    expect(halls.map(label).sort()).toEqual(['roman/hr-center', 'roman/town-center', 'viking/hr-center', 'viking/town-center'])
    for (const spec of halls) {
      const e = spec.entrance, solid = blocking(spec)
      expect(e.doorWidth, label(spec)).toBeGreaterThanOrEqual(3.6)
      expect(e.height, label(spec)).toBeGreaterThanOrEqual(3.2)
      // Door passage from the foot of the steps through the threshold into the aisle (entrances face local +Z).
      const doorway: LocalRect = { minX: e.x - e.doorWidth / 2 + .05, maxX: e.x + e.doorWidth / 2 - .05, minZ: e.z - 1.5, maxZ: e.z + e.approach }
      for (const corridor of [doorway, spec.aisle!]) {
        expect(solid.filter(c => overlaps(c, corridor)).map(c => c.box), label(spec)).toEqual([])
      }
      const npcs = spec.anchors.filter(a => a.role !== 'merchant' && a.role !== 'horse')
      expect(npcs.filter(a => a.role === 'recruit' || a.role === 'npc').length, label(spec)).toBeGreaterThanOrEqual(12)
      if (spec.kind === 'town-center') {
        const edges = townCenterFloorNavigationEdges(spec)
        const e = spec.entrance
        const onEdge = (x: number, z: number) => edges.some(edge =>
          x >= edge.minX - .05 && x <= edge.maxX + .05 && z >= edge.minZ - .05 && z <= edge.maxZ + .05)
        expect(onEdge(e.x, e.z), `${label(spec)} front ramp`).toBe(false)
        expect(onEdge(e.x + e.width / 2 + 1.2, e.z), `${label(spec)} foundation beside the ramp`).toBe(true)
      }
      for (const anchor of npcs) {
        const spot: LocalRect = { minX: anchor.x, maxX: anchor.x, minZ: anchor.z, maxZ: anchor.z }
        expect(spec.floor.some(r => anchor.x > r.minX && anchor.x < r.maxX && anchor.z > r.minZ && anchor.z < r.maxZ), `${label(spec)} ${anchor.id}`).toBe(true)
        expect(solid.filter(c => overlaps(c, spot, .45)).map(c => c.box), `${label(spec)} ${anchor.id}`).toEqual([])
      }
    }
  })

})

/** The plan's own colliders and floor slabs as building-local collision data (terrain at 0 under the plinth). */
function localBuildingObstacles(spec: BuildingSpec): ObstacleData[] {
  return [
    ...spec.colliders.map(c => ({ isBarricade: false,
      box: new Box3(new Vector3(c.box[0], c.box[1] <= DEEP ? DEEP : c.box[1], c.box[2]), new Vector3(c.box[3], c.box[4], c.box[5])) })),
    ...spec.floor.map(r => ({ isBarricade: false, navigationPassable: true, solidBelow: DEEP,
      box: new Box3(new Vector3(r.minX, DEEP, r.minZ), new Vector3(r.maxX, spec.floorY, r.maxZ)),
      walkSurface: { startX: (r.minX + r.maxX) / 2, startZ: r.minZ, startY: spec.floorY, topY: spec.floorY, dirX: 0, dirZ: 1,
        length: r.maxZ - r.minZ, landing: 0, halfWidth: (r.maxX - r.minX) / 2, mounted: true } })),
  ]
}
/** Walks the real on-foot body toward each point at 8 m/s; returns the farthest miss and the feet's largest drift off the floor. */
function walkOnFoot(position: Vector3, route: readonly (readonly [number, number])[], obstacles: ObstacleData[], floorY: number) {
  let state = { velocityY: 0, onGround: true }, miss = 0, drift = 0
  for (const [x, z] of route) {
    for (let frame = 0; frame < 240 && Math.hypot(x - position.x, z - position.z) > .05; frame++) {
      const previous = position.clone(), d = Math.hypot(x - position.x, z - position.z), step = Math.min(d, 8 / 30)
      position.x += (x - position.x) / d * step; position.z += (z - position.z) / d * step
      state = stepPlayerFootBody(position, previous, state, 1 / 30, obstacles, () => 0)
      drift = Math.max(drift, Math.abs(position.y - standingPlayerY(floorY)))
    }
    miss = Math.max(miss, Math.hypot(x - position.x, z - position.z))
  }
  return { miss, drift }
}

it('walks from the Roman Town Center door through each wing arch to the back of both wing rooms and out again on one floor', () => {
  const spec = architectureSpec('roman', 'town-center'), obstacles = localBuildingObstacles(spec), F = spec.floorY
  for (const side of [-1, 1]) {
    const into = [[0, 7.5], [0, 1], [side * 7.4, 0], [side * 10.6, 0], [side * 10.6, -11.8], [side * 16.6, -11.8]] as const
    const position = new Vector3(0, standingPlayerY(F), 7.5)
    const walk = walkOnFoot(position, [...into, ...[...into].reverse()], obstacles, F)
    const name = side < 0 ? 'left council room' : 'right trophy hall'
    expect(walk.miss, name).toBeLessThan(.06)
    expect(walk.drift, name).toBeLessThan(1e-6)
  }
})

/** Town nav origin, cropped around the town center so the 2m cells match the live grid. Walls are
 * solid bodies; the floor bands and ramp sides are nav-only, as in the built hall. */
function townCenterNavigation(spec: BuildingSpec): NavigationWorld {
  const cell = 2
  const minX = TOWN_NAVIGATION_BOUNDS.minX + Math.floor((TOWN_CENTER.x - 34 - TOWN_NAVIGATION_BOUNDS.minX) / cell) * cell
  const minZ = TOWN_NAVIGATION_BOUNDS.minZ + Math.floor((TOWN_CENTER.z - 36 - TOWN_NAVIGATION_BOUNDS.minZ) / cell) * cell
  const navigation = new NavigationWorld({ minX, maxX: minX + 72, minZ, maxZ: minZ + 72, cellSize: cell })
  const local = (x0: number, z0: number, x1: number, z1: number) =>
    new Box3(new Vector3(x0 + TOWN_CENTER.x, -100, z0 + TOWN_CENTER.z), new Vector3(x1 + TOWN_CENTER.x, 100, z1 + TOWN_CENTER.z))
  const obstacles: ObstacleData[] = []
  for (const collider of spec.colliders) {
    if (collider.role === 'roof' || collider.role === 'overhead' || collider.role === 'post') continue
    const [x0, , z0, x1, , z1] = collider.box
    obstacles.push({ box: local(x0, z0, x1, z1), isBarricade: false })
  }
  for (const edge of townCenterFloorNavigationEdges(spec)) {
    obstacles.push({ box: local(edge.minX - .02, edge.minZ - .02, edge.maxX + .02, edge.maxZ + .02), isBarricade: false, physicalPassable: true })
  }
  const entrance = spec.entrance
  const ramp: WalkRampSurface = {
    startX: TOWN_CENTER.x + entrance.x, startZ: TOWN_CENTER.z + entrance.z + entrance.approach, startY: 0, topY: spec.floorY,
    dirX: 0, dirZ: -1, halfWidth: entrance.width / 2, length: entrance.approach, landing: 0, mounted: true,
  }
  obstacles.push(...rampNavigationSides(ramp))
  navigation.rebuild(obstacles)
  return navigation
}

it('keeps town-center ground routes on the front ramp, sealed only in a band beside the floor', () => {
  for (const faction of FACTIONS) {
    const spec = architectureSpec(faction, 'town-center')
    const navigation = townCenterNavigation(spec), grid = navigation.grid
    const env = spec.envelope, entrance = spec.entrance, inside = spec.interior!
    const world = (x: number, z: number) => ({ x: x + TOWN_CENTER.x, z: z + TOWN_CENTER.z })
    const floorGap = (x: number, z: number) => Math.min(...spec.floor.map(r =>
      Math.hypot(Math.max(r.minX - x, 0, x - r.maxX), Math.max(r.minZ - z, 0, z - r.maxZ))))
    const onRamp = (x: number, z: number) => Math.abs(x - entrance.x) <= entrance.width / 2 && z >= entrance.z && z <= env.maxZ
    const route = (from: { x: number; z: number }, to: { x: number; z: number }) => {
      navigation.beginFrame()
      const result = navigation.queryPath(from, to)
      return result.status === 'path' ? result.path : null
    }
    const goal = world((inside.minX + inside.maxX) / 2, (inside.minZ + inside.maxZ) / 2)
    expect(route(world(entrance.x, entrance.z + entrance.approach + 2), goal), `${faction} front ramp`).not.toBeNull()
    // Every floor (Roman wing rooms through their arches included) is reachable from the street.
    for (const floor of spec.floor) {
      const room = world((floor.minX + floor.maxX) / 2, (floor.minZ + floor.maxZ) / 2)
      expect(route(world(entrance.x, entrance.z + entrance.approach + 2), room), `${faction} floor ${floor.minX},${floor.minZ}`).not.toBeNull()
    }
    const around = route(world(0, env.minZ - 4), goal)
    expect(around, `${faction} rear approach`).not.toBeNull()
    for (const cell of around!) {
      const at = grid.cellToWorld(cell)
      const x = at.x - TOWN_CENTER.x, z = at.z - TOWN_CENTER.z
      const gap = floorGap(x, z)
      const sealed = gap > 0 && gap <= TOWN_CENTER_NAV_SEAL_BAND && !onRamp(x, z)
      expect(sealed, `${faction} cuts through ${x.toFixed(1)},${z.toFixed(1)}`).toBe(false)
    }
    const solid = blocking(spec).filter(c => c.role !== 'post')
    for (let x = env.minX + 1; x < env.maxX; x += 2) for (let z = env.minZ + 1; z < env.maxZ; z += 2) {
      const onFloor = spec.floor.some(r => x > r.minX + .3 && x < r.maxX - .3 && z > r.minZ + .3 && z < r.maxZ - .3)
      if (onFloor || Math.abs(x - entrance.x) < entrance.width / 2) continue
      const sample = world(x, z)
      const cell = grid.worldToCell(sample)!
      const gap = floorGap(x, z)
      if (gap > TOWN_CENTER_NAV_SEAL_BAND + 3) {
        // Open ground in front of and around the hall stays routable (cells clear of the hall's own solids).
        const c = grid.cellToWorld(cell), cx = c.x - TOWN_CENTER.x, cz = c.z - TOWN_CENTER.z
        if (solid.some(collider => overlaps(collider, { minX: cx - 1, maxX: cx + 1, minZ: cz - 1, maxZ: cz + 1 }))
          || Math.abs(cx - entrance.x) < entrance.width / 2 + 2) continue
        expect(grid.isBlocked(cell), `${faction} open ground ${x},${z}`).toBe(false)
        continue
      }
      if (gap > TOWN_CENTER_NAV_SEAL_BAND || z >= env.minZ + 12) continue
      if (solid.some(collider => overlaps(collider, { minX: x, maxX: x, minZ: z, maxZ: z }, .5))) continue // no body stands in a wall
      expect(grid.isBlocked(cell), `${faction} rear ${x},${z}`).toBe(true)
      // A body on the rear band routes from outside the hall, never from a floor behind the wall.
      const path = route(sample, world(0, env.minZ - 6))
      expect(path, `${faction} rear ${x},${z} routes out`).not.toBeNull()
      const at = grid.cellToWorld(path![0])
      const nx = at.x - TOWN_CENTER.x, nz = at.z - TOWN_CENTER.z
      const insideFloor = spec.floor.some(r => nx > r.minX && nx < r.maxX && nz > r.minZ && nz < r.maxZ)
      expect(insideFloor, `${faction} snap ${x},${z} -> ${nx.toFixed(1)},${nz.toFixed(1)}`).toBe(false)
    }
  }
})
