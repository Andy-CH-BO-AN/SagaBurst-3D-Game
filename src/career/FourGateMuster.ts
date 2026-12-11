import { assignBattleFormation, battleFormationRank, corridorColumns } from '../battle/BattleFormation'
import { architectureLocalToWorld, architectureSpec, type ArchitectureFaction } from '../town/architecture/ArchitectureSpecs'
import { TOWN_CENTER, TOWN_CENTER_FRAME, TOWN_CITY } from '../town/TownLayout'
import { MOUNT_MOVEMENT_RADIUS } from '../world/MountGroundBody'
import { getTerrainHeight, type ObstacleData } from '../world/Terrain'

/** Wide enough to keep the block short, still clear of the longhouse's inner posts. */
export const FOUR_GATE_HALL_TESTUDO_MAX_WIDTH = 8
const FOOT_RADIUS = .55
/** Keeps the front rank behind the inner door wall, including bodies wider than the opening. */
const DOOR_CLEARANCE = 1.6

export interface FourGateMusterPost { x: number; y: number; z: number; yaw: number }

export interface FourGateHallMuster {
  posts: Map<string, FourGateMusterPost>
  center: { x: number; y: number; z: number }
  forward: { x: number; z: number }
  maxWidth: number
}

/** Civilians carry a bow, so the testudo seats them behind the shielded ranks. */
function hallRank(actorId: string): number {
  return battleFormationRank('testudo', {
    mounted: false, flying: false, lance: false,
    shield: true, ranged: actorId.startsWith('civilian-'),
  })
}

function hallBodyColliders(spec: ReturnType<typeof architectureSpec>) {
  const feet = spec.floorY, head = feet + 1.8
  return spec.colliders.flatMap(collider => {
    if (collider.role === 'roof' || collider.role === 'overhead') return []
    const [minX, minY, minZ, maxX, maxY, maxZ] = collider.box
    if (head <= minY || feet >= maxY) return []
    return [[minX, minZ, maxX, maxZ] as const]
  })
}
function bodyHitsHall(colliders: readonly (readonly [number, number, number, number])[], x: number, z: number): boolean {
  return colliders.some(([minX, minZ, maxX, maxZ]) =>
    x + FOOT_RADIUS > minX && x - FOOT_RADIUS < maxX && z + FOOT_RADIUS > minZ && z - FOOT_RADIUS < maxZ)
}

/**
 * The uncommanded town-center company, faced at the door in one defensive testudo.
 * The block stands on the hall floor nearest the middle of the interior. A fit
 * pressed against the door leaves the outer files in the opening, and the
 * foundation then shoves those bodies outside.
 */
export function planFourGateHallTestudo(faction: ArchitectureFaction, actorIds: readonly string[], hallFloorY?: number): FourGateHallMuster {
  const spec = architectureSpec(faction, 'town-center')
  // Without the built hall's floor, use the authored floor over the terrain under the hall.
  const worldFloorY = hallFloorY ?? getTerrainHeight(TOWN_CENTER.x, TOWN_CENTER.z) + spec.floorY
  const interior = spec.interior
  if (!interior) throw new Error('Town Center must define an indoor deployment area')
  const columns = corridorColumns('testudo', FOUR_GATE_HALL_TESTUDO_MAX_WIDTH)
  const { slots } = assignBattleFormation('testudo', actorIds.map(id => ({ id, rank: hallRank(id) })), columns)
  const forward = { x: Math.sin(TOWN_CENTER.yaw), z: Math.cos(TOWN_CENTER.yaw) }
  const yaw = Math.atan2(forward.x, forward.z)
  const colliders = hallBodyColliders(spec)
  const doorLimit = interior.maxZ - DOOR_CLEARANCE
  const offsets = actorIds.map(id => {
    const slot = slots.get(id)
    if (!slot) throw new Error('Missing hall formation seat: ' + id)
    return slot
  })
  let minLateral = Infinity, maxLateral = -Infinity, minBack = Infinity, maxBack = -Infinity
  for (const slot of offsets) {
    if (slot.lateral < minLateral) minLateral = slot.lateral
    if (slot.lateral > maxLateral) maxLateral = slot.lateral
    if (slot.back < minBack) minBack = slot.back
    if (slot.back > maxBack) maxBack = slot.back
  }
  // The block is one rigid footprint. A candidate is legal exactly when every seat is
  // inside the nave and clear of furniture, which is the old per-seat scan.
  const fits = (x: number, z: number) => {
    if (x + minLateral - FOOT_RADIUS < interior.minX || x + maxLateral + FOOT_RADIUS > interior.maxX
      || z - maxBack - FOOT_RADIUS < interior.minZ || z - minBack + FOOT_RADIUS > doorLimit) return false
    return offsets.every(slot => !bodyHitsHall(colliders, x + slot.lateral, z - slot.back))
  }
  const midZ = (interior.minZ + interior.maxZ) / 2
  // Same 0.4m lattice as the full scan. Visiting it by rising score, and within a
  // score by the original z-then-x order, stops at the same winning cell.
  const candidates: { x: number; z: number; score: number; order: number }[] = []
  let order = 0
  for (let z = interior.minZ + 4; z <= interior.maxZ - 4; z += .4) {
    for (let x = -2.4; x <= 2.4; x += .4) candidates.push({ x, z, score: (z - midZ) ** 2 + x * x, order: order++ })
  }
  candidates.sort((a, b) => a.score - b.score || a.order - b.order)
  const best = candidates.find(cell => fits(cell.x, cell.z))
  if (!best) throw new Error(`${faction} town center cannot hold its defensive testudo`)
  const posts = new Map<string, FourGateMusterPost>()
  for (const id of actorIds) {
    const slot = slots.get(id)!
    const world = architectureLocalToWorld(TOWN_CENTER, best.x + slot.lateral, best.z - slot.back)
    posts.set(id, { ...world, y: worldFloorY, yaw })
  }
  const center = architectureLocalToWorld(TOWN_CENTER, best.x, best.z)
  return { posts, center: { ...center, y: worldFloorY }, forward, maxWidth: FOUR_GATE_HALL_TESTUDO_MAX_WIDTH }
}

/**
 * Mounted ranks behind the town center (its north side), facing the hall and the south gate beyond:
 * out of the arrows that clear the south wall. The block nearest the hall's back that clears every
 * ground collider and the city wall wins.
 */
export function planFourGateRearCavalry(_faction: ArchitectureFaction, actorIds: readonly string[],
  obstacles: readonly ObstacleData[] = []): FourGateMusterPost[] {
  const columns = 10, rows = Math.ceil(actorIds.length / columns)
  const columnSpacing = 2.6, rowSpacing = 3.6, radius = MOUNT_MOVEMENT_RADIUS + .25
  const width = (columns - 1) * columnSpacing, depth = (rows - 1) * rowSpacing
  const ground = obstacles.filter(obstacle => !obstacle.physicalPassable && !obstacle.walkSurface)
  const blocked = (x: number, z: number) => {
    const y = getTerrainHeight(x, z)
    return ground.some(({ box }) => box.min.y < y + 2.5 && box.max.y > y + .2
      && x + radius > box.min.x && x - radius < box.max.x && z + radius > box.min.z && z - radius < box.max.z)
  }
  const centerX = (TOWN_CENTER_FRAME.minX + TOWN_CENTER_FRAME.maxX) / 2
  for (let back = 4; TOWN_CENTER_FRAME.minZ - back - depth - radius > TOWN_CITY.minZ + 4; back += 1) {
    const front = TOWN_CENTER_FRAME.minZ - back
    for (let shift = 0; shift <= 40; shift += 1) for (const sign of shift ? [1, -1] : [1]) {
      const x0 = centerX + sign * shift - width / 2
      if (x0 - radius <= TOWN_CITY.minX + 4 || x0 + width + radius >= TOWN_CITY.maxX - 4) continue
      const seats: { x: number; z: number }[] = []
      for (let index = 0; index < actorIds.length; index++) {
        const x = x0 + index % columns * columnSpacing, z = front - Math.floor(index / columns) * rowSpacing
        if (blocked(x, z)) break
        seats.push({ x, z })
      }
      if (seats.length === actorIds.length) return seats.map(seat => ({ ...seat, y: getTerrainHeight(seat.x, seat.z), yaw: 0 }))
    }
  }
  throw new Error('No clear cavalry block behind the town center')
}
