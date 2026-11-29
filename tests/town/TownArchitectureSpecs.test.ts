import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import {
  architectureSpec,
  CIVIC_BUILDING_KINDS,
  DEEP,
  type ArchitectureCollider, type ArchitectureFaction, type BuildingSpec, type LocalRect,
} from '../../src/town/architecture/ArchitectureSpecs'
import { type ObstacleData } from '../../src/world/Terrain'
import { standingPlayerY, stepPlayerFootBody } from '../../src/player/PlayerFootBody'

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
