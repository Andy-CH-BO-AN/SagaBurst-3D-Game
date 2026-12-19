import { assignBattleFormation, battleFormationRank, corridorColumns } from '../battle/BattleFormation'
import { architectureLocalToWorld, architectureSpec, type ArchitectureFaction } from '../town/architecture/ArchitectureSpecs'
import { TOWN_CENTER, TOWN_CENTER_FRAME, TOWN_CITY, TOWN_GATES, townGatePoint, type TownGateId } from '../town/TownLayout'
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

/** Civilians and the full siege's hall rangers carry a bow, so the testudo seats them behind the shielded ranks. */
function hallRank(actorId: string): number {
  return battleFormationRank('testudo', {
    mounted: false, flying: false, lance: false,
    shield: true, ranged: actorId.startsWith('civilian-') || actorId.includes(':hall:ranger:'),
  })
}

function hallBodyColliders(spec: ReturnType<typeof architectureSpec>) {
  const feet = spec.floorY, head = feet + 1.8
  return spec.colliders.flatMap(collider => {
    if (collider.role === 'roof' || collider.role === 'overhead') return []
    const [minX, minY, minZ, maxX, maxY, maxZ] = collider.box
    if (head <= minY || feet >= maxY) return []
    return [Object.assign([minX, minZ, maxX, maxZ] as const, { post: collider.role === 'post' })]
  })
}
type HallCollider = readonly [number, number, number, number] & { readonly post: boolean }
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
  const forward = { x: Math.sin(TOWN_CENTER.yaw), z: Math.cos(TOWN_CENTER.yaw) }
  const yaw = Math.atan2(forward.x, forward.z)
  const colliders = hallBodyColliders(spec)
  const doorLimit = interior.maxZ - DOOR_CLEARANCE
  // The single-gate company of 50 keeps its 8m block. A larger company (the full siege's 100)
  // tries wider, shallower blocks until one fits the nave.
  const widths = actorIds.length > 50 ? HALL_WIDER_BLOCKS : [FOUR_GATE_HALL_TESTUDO_MAX_WIDTH]
  // The longhouse's roof posts split its nave into aisles too narrow for 100 shields. As a last
  // resort the larger company stands across the post rows: a post only nudges the body on it, and
  // every wall, door and furnishing still has to stay clear.
  const attempts = [...widths.map(width => ({ width, colliders })),
    ...(actorIds.length > 50 ? widths.map(width => ({ width, colliders: colliders.filter(collider => !collider.post) })) : [])]
  for (const { width, colliders } of attempts) {
    const placed = placeHallBlock(actorIds, width, interior, colliders, doorLimit)
    if (!placed) continue
    const posts = new Map<string, FourGateMusterPost>()
    for (const id of actorIds) {
      const slot = placed.slots.get(id)!
      const world = architectureLocalToWorld(TOWN_CENTER, placed.x + slot.lateral, placed.z - slot.back)
      posts.set(id, { ...world, y: worldFloorY, yaw })
    }
    const center = architectureLocalToWorld(TOWN_CENTER, placed.x, placed.z)
    return { posts, center: { ...center, y: worldFloorY }, forward, maxWidth: width }
  }
  throw new Error(`${faction} town center cannot hold its defensive testudo`)
}

const HALL_WIDER_BLOCKS = [FOUR_GATE_HALL_TESTUDO_MAX_WIDTH, 10, 12, 14, 16, 18, 20] as const

function placeHallBlock(actorIds: readonly string[], width: number,
  interior: { minX: number; maxX: number; minZ: number; maxZ: number },
  colliders: readonly HallCollider[], doorLimit: number) {
  const columns = corridorColumns('testudo', width)
  const { slots } = assignBattleFormation('testudo', actorIds.map(id => ({ id, rank: hallRank(id) })), columns)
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
    // Only furnishings overlapping the block's footprint can touch a seat.
    const near = colliders.filter(([minX, minZ, maxX, maxZ]) => x + maxLateral + FOOT_RADIUS > minX && x + minLateral - FOOT_RADIUS < maxX
      && z - minBack + FOOT_RADIUS > minZ && z - maxBack - FOOT_RADIUS < maxZ)
    return !near.length || offsets.every(slot => !bodyHitsHall(near, x + slot.lateral, z - slot.back))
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
  return best ? { x: best.x, z: best.z, slots } : undefined
}

/**
 * Mounted ranks behind the town center (its north side), facing the hall and the south gate beyond:
 * out of the arrows that clear the south wall. The block nearest the hall's back that clears every
 * ground collider and the city wall wins.
 */
export function planFourGateRearCavalry(_faction: ArchitectureFaction, actorIds: readonly string[],
  obstacles: readonly ObstacleData[] = []): FourGateMusterPost[] {
  // The full siege's 200 riders split into four companies, one under the wall beside each gate.
  if (splitsIntoWallCompanies(actorIds.length)) return planFourGateWallCavalry(actorIds, obstacles)
  // The full siege's 200 riders stand twenty abreast so the block stays as shallow as the single-gate 50.
  const columns = actorIds.length > 50 ? 20 : 10, rows = Math.ceil(actorIds.length / columns)
  const columnSpacing = 2.6, rowSpacing = 3.6, radius = MOUNT_MOVEMENT_RADIUS + .25
  const width = (columns - 1) * columnSpacing, depth = (rows - 1) * rowSpacing
  const centerX = (TOWN_CENTER_FRAME.minX + TOWN_CENTER_FRAME.maxX) / 2
  // Only colliders over the searched ground (behind the hall, within the widest shift) can block a seat;
  // dropping the rest up front keeps the 200-rider search off the town's thousands of other colliders.
  const reachX = 40 + width / 2 + radius
  const ground = obstacles.filter(({ physicalPassable, walkSurface, box }) => !physicalPassable && !walkSurface
    && box.max.x > centerX - reachX && box.min.x < centerX + reachX && box.min.z < TOWN_CENTER_FRAME.minZ)
  const blocked = (x: number, z: number) => {
    const y = getTerrainHeight(x, z)
    return ground.some(({ box }) => box.min.y < y + 2.5 && box.max.y > y + .2
      && x + radius > box.min.x && x - radius < box.max.x && z + radius > box.min.z && z - radius < box.max.z)
  }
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

const splitsIntoWallCompanies = (riders: number) => riders > 50

/**
 * The gate whose company plaza rider `index` of `riders` rides with: rider `i` joins gate `i % 4` once the
 * plaza cavalry split into wall companies; the single block behind the town center belongs to no one gate.
 */
export function fourGateRearCavalryGate(index: number, riders: number): TownGateId | undefined {
  return splitsIntoWallCompanies(riders) ? TOWN_GATES[index % TOWN_GATES.length].id : undefined
}

/** How far beside its gate (m) a wall company may stand: clear of the gate's ranged arc, inside the wall's length. */
const WALL_CAVALRY_LATERAL = { from: 82, to: 150 } as const
/** How far inside the wall (m) a wall company's first rank may stand. */
const WALL_CAVALRY_INWARD = { from: 6, to: 40 } as const

/**
 * The full siege's plaza cavalry as four companies of ten abreast, one per gate (rider `i` joins gate `i % 4`, so
 * officers, heavy riders and lancers share out evenly): each on open ground just inside the wall beside its gate,
 * past the reach of the gate's ranged arc, facing the gate yard it rides out to.
 */
function planFourGateWallCavalry(actorIds: readonly string[], obstacles: readonly ObstacleData[]): FourGateMusterPost[] {
  const columns = 10, columnSpacing = 2.6, rowSpacing = 3.6, radius = MOUNT_MOVEMENT_RADIUS + .25
  const ground = obstacles.filter(({ physicalPassable, walkSurface }) => !physicalPassable && !walkSurface)
  const placed: { x: number; z: number }[] = [], posts: FourGateMusterPost[] = new Array(actorIds.length)
  TOWN_GATES.forEach((gate, gateIndex) => {
    const ids = actorIds.map((_, index) => index).filter(index => fourGateRearCavalryGate(index, actorIds.length) === TOWN_GATES[gateIndex].id)
    const rows = Math.ceil(ids.length / columns), width = (columns - 1) * columnSpacing
    const near = ground.filter(({ box }) => Math.hypot((box.min.x + box.max.x) / 2 - gate.x, (box.min.z + box.max.z) / 2 - gate.z)
      < WALL_CAVALRY_LATERAL.to + WALL_CAVALRY_INWARD.to + 40)
    const blocked = (x: number, z: number) => {
      if (x - radius <= TOWN_CITY.minX + 4 || x + radius >= TOWN_CITY.maxX - 4 || z - radius <= TOWN_CITY.minZ + 4 || z + radius >= TOWN_CITY.maxZ - 4) return true
      if (placed.some(other => Math.hypot(other.x - x, other.z - z) < radius * 2)) return true
      const y = getTerrainHeight(x, z)
      return near.some(({ box }) => box.min.y < y + 2.5 && box.max.y > y + .2
        && x + radius > box.min.x && x - radius < box.max.x && z + radius > box.min.z && z - radius < box.max.z)
    }
    for (let lateral = WALL_CAVALRY_LATERAL.from; lateral <= WALL_CAVALRY_LATERAL.to; lateral += 2) {
      for (const side of [1, -1]) for (let inward = WALL_CAVALRY_INWARD.from; inward <= WALL_CAVALRY_INWARD.to; inward += 2) {
        // Columns run along the wall, the nearest file `lateral` metres from the gate; ranks step inward.
        const seats = ids.map((_, k) => townGatePoint(gate, side * (lateral + k % columns * columnSpacing), inward + Math.floor(k / columns) * rowSpacing))
        if (seats.some(seat => blocked(seat.x, seat.z))) continue
        const yard = townGatePoint(gate, 0, inward + (rows - 1) * rowSpacing / 2)
        const center = townGatePoint(gate, side * (lateral + width / 2), inward + (rows - 1) * rowSpacing / 2)
        const yaw = Math.atan2(yard.x - center.x, yard.z - center.z)
        seats.forEach((seat, k) => { posts[ids[k]] = { x: seat.x, y: getTerrainHeight(seat.x, seat.z), z: seat.z, yaw }; placed.push(seat) })
        return
      }
    }
    throw new Error(`No clear cavalry company beside the ${gate.id} gate`)
  })
  return posts
}
