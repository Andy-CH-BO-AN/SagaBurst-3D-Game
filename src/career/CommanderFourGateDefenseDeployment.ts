import * as THREE from 'three'
import { COMBAT_BALANCE } from '../combat/CombatBalance'
import type { TownSiegeSectorRoster } from './TownFourGateSiege'
import { TOWN_CENTER_FRAME, TOWN_CITY, TOWN_GATES, TOWN_GARRISON_EAGLE_SITES, TOWN_HR_REGION, TOWN_PRIVATE_EAGLE_SITES, townGatePoint, type TownGateId, type TownGateSpec } from '../town/TownLayout'
import { MOUNT_MOVEMENT_RADIUS } from '../world/MountGroundBody'
import type { CharacterFaction } from '../world/CharacterVisuals'
import { rampartHeightIndex, surfaceBox, TOWN_RAMPART, type TownRampartLayout } from '../town/TownRamparts'
import { COMMANDER_INFANTRY_ESCORT } from './CommanderInfantryEscort'
import { COMMANDER_FOUR_GATE_ATTACKED_GATE, commanderFourGateAttackedGates, commanderFourGateSiegeLanes, commanderFourGateCurtainArcherIds, commanderFourGateNorthReserveArcherIds, commanderFourGateDefenderSlots, commanderFourGateMissionSquads, fourGateHallDefenderIds, FOUR_GATE_RESERVE_SQUAD, type CommanderFourGateGarrisonSlot, isCommanderFullSiegeMission } from './CommanderFourGateDefenseRoster'
import { fourGateRearCavalryGate, planFourGateHallTestudo, planFourGateRearCavalry } from './FourGateMuster'
import type { TownSiegeRampId } from '../campaign/MobileSiegeRampPolicy'
import { FOUR_GATE_GROUND_FRONT } from '../town/TownGateBarricades'
import { GATEHOUSE_SHELL, gatehousePoint } from '../town/TownGatehouse'
import { planTownSiegeRamps, townSiegeFrame, type TownSiegeEscortClearance, type TownSiegeRampPlacement } from './TownFourGateSiegePolicy'
import { TOWN_SITES, type TownActorSpec } from '../town/TownRules'
import { eagleLandingFootprint } from '../world/EagleLanding'
import { EAGLE_APPROACH, eagleApproachDistance } from '../world/EagleApproach'
import { findBlockingProjectileObstacleAlongPath, getTerrainHeight, getWalkRampHeight, type ObstacleData } from '../world/Terrain'

interface StationPose { x: number; y: number; z: number; yaw: number }
/** `tower`: an archer post inside a gate tower or its gallery, already sheltered by the gatehouse. */
type GateStation = StationPose & { gateId: TownGateId; kind: 'wall' | 'cavalry'; tower?: true }
type Station = GateStation | (StationPose & { kind: 'reserve' | 'hall' | 'town' })
export interface CommanderFourGateDefenseDeployment {
  sectors: TownSiegeSectorRoster[]
  stations: Map<string, Station>
  /** Uncommanded curtain archers, keyed by the wall they stand on. Not members of sectors. */
  curtainArcherIds: ReadonlyMap<TownGateId, readonly string[]>
  /** Uncommanded reserve archers in three groups inside the town; they charge once few attackers remain. */
  northReserveArcherIds: readonly string[]
  /** The gate each plaza rider and town reserve archer answers to: his company's or block's gate, else the attacked gate. */
  reserveGates: ReadonlyMap<string, TownGateId>
  /** Every gate-squad seat by actor id: its post, kit and (wall testudos) vehicle. */
  seats: ReadonlyMap<string, CommanderFourGateGarrisonSlot>
  /** Each vehicle's wall testudo, keyed by the vehicle whose dock it holds. */
  wallTestudos: ReadonlyMap<TownSiegeRampId, readonly string[]>
  /** Where each vehicle's bridge meets the wall walk, from the same plan the siege builds its vehicles from. */
  docks: ReadonlyMap<TownSiegeRampId, THREE.Vector3>
  /** Uncommanded town-center company, faced at the door. Not members of a command squad. */
  hall: { actorIds: readonly string[]; center: { x: number; y: number; z: number }; forward: { x: number; z: number }; maxWidth: number }
}

/** Same escort envelope the siege plans its vehicles around (a ramp testudo behind each). */
export const FOUR_GATE_SIEGE_ESCORT_CLEARANCE: TownSiegeEscortClearance = {
  rear: COMMANDER_INFANTRY_ESCORT.requiredRearClearance,
  halfWidth: COMMANDER_INFANTRY_ESCORT.halfWidth,
  releaseDistance: COMMANDER_INFANTRY_ESCORT.clearanceEndDistance,
  bodyRadius: 2,
  lateralOffset: COMMANDER_INFANTRY_ESCORT.lateralOffset,
  // The south border bandit camp (tents from z ≈ 283) must stay clear of every column's muster.
  edgeReserve: 20,
}

type OccupiedStation = { station: Station; radius: number }
const FOOT_RADIUS = .6
/** A horse's ground body: foot posts keep their usual gap from it. */
const MOUNTED_RADIUS = MOUNT_MOVEMENT_RADIUS + .25

/** Placement-time checks use the same physical volumes and walk surfaces as live NPCs. */
function clearStation(station: Station, radius: number, height: number, obstacles: readonly ObstacleData[]): boolean {
  for (const obstacle of obstacles) {
    if (obstacle.physicalPassable) continue
    const box = obstacle.box
    if (station.x + radius <= box.min.x || station.x - radius >= box.max.x
      || station.z + radius <= box.min.z || station.z - radius >= box.max.z
      || station.y >= box.max.y - .001 || station.y + height <= box.min.y + .001) continue
    if (obstacle.walkSurface) {
      const support = getWalkRampHeight(obstacle.walkSurface, station.x, station.z)
      // As in live foot physics, an adjacent slope's coarse box is not a wall.
      if (support === null || station.y >= support - .001) continue
    }
    return false
  }
  return true
}

function clearOutwardShot(station: Station, outward: THREE.Vector3, obstacles: readonly ObstacleData[], reach = 24): boolean {
  if (obstacles.length === 0) return true
  const origin = new THREE.Vector3(station.x, station.y + 1.6, station.z)
  const target = origin.clone().addScaledVector(outward, reach)
  target.y = getTerrainHeight(target.x, target.z) + 1.3
  return !findBlockingProjectileObstacleAlongPath(origin, target, obstacles)
}

/** Each foot rim point (±radius on x, then z) must stand on a deck within .4m of the centre height. */
function footSupported(supportHeight: (x: number, z: number) => number | null, x: number, z: number, y: number, radius: number): boolean {
  for (let i = 0; i < 4; i++) {
    const h = supportHeight(x + RIM_X[i] * radius, z + RIM_Z[i] * radius)
    if (h === null || Math.abs(h - y) > .4) return false
  }
  return true
}
const RIM_X = [1, -1, 0, 0] as const, RIM_Z = [0, 0, 1, -1] as const

function nearCorner(corners: readonly { x: number; z: number }[], x: number, z: number): boolean {
  for (let i = 0; i < corners.length; i++) if (Math.hypot(x - corners[i].x, z - corners[i].z) < 8) return true
  return false
}

/** Gate-local archer posts: first the two windows of each gate tower (|x| 8.3 / 12.3, between them
 * is solid wall), then the gallery between the towers, clear of the centre statue: a parapet rank and
 * a staggered rear rank. Window and rear posts shoot out only at longer range. */
const GATEHOUSE_ARCHER_POSTS = [
  ...[8.3, -8.3, 12.3, -12.3].map(lateral => ({ lateral, local: 2.6, reach: 60 })),
  // 2.35m apart: the station allocator needs at least 2.3m between foot bodies, with float margin.
  ...[1.65, -1.65, 4, -4, 6.35, -6.35].map(lateral => ({ lateral, local: 3.15, reach: 24 })),
  ...[2.825, -2.825, 5.175, -5.175].map(lateral => ({ lateral, local: 1.1, reach: 90 })),
] as const

/** Foot archers' first posts: the gate tower windows, then the gallery between the towers.
 * The same body, support and outward-shot checks as wall posts decide which remain legal. */
function gatehouseArcherStations(gateId: TownGateId, layout: TownRampartLayout, obstacles: readonly ObstacleData[]): GateStation[] {
  const house = layout.gatehouses?.find(house => house.gate.id === gateId)
  if (!house) return []
  const gate = house.gate, outward = new THREE.Vector3(Math.round(Math.sin(gate.yaw)), 0, Math.round(Math.cos(gate.yaw)))
  const stations: GateStation[] = []
  for (const { lateral, local, reach } of GATEHOUSE_ARCHER_POSTS) {
    const point = gatehousePoint(gate, lateral, local, 0)
    const y = getWalkRampHeight(house.deck, point.x, point.z)
    if (y === null || [[FOOT_RADIUS, 0], [-FOOT_RADIUS, 0], [0, FOOT_RADIUS], [0, -FOOT_RADIUS]].some(([dx, dz]) => {
      const h = getWalkRampHeight(house.deck, point.x + dx, point.z + dz)
      return h === null || Math.abs(h - y) > .4
    })) continue
    const station: GateStation = { gateId, kind: 'wall', tower: true, x: point.x, y, z: point.z, yaw: gate.yaw }
    if (clearStation(station, FOOT_RADIUS, 2.3, obstacles) && clearOutwardShot(station, outward, obstacles, reach)) stations.push(station)
  }
  return stations
}

type WallRole = 'melee' | 'spear' | 'ranged'

const WALL_LATERALS = { spear: -2.2, ranged: 3.8, melee: 2.9 } as const

/** One walk of the wall produces the spear, ranged and melee lanes. Each lane keeps
 * the order a separate scan used to produce, then the same nearest-gate sort. */
function wallStationsByRole(gateId: TownGateId, layout: TownRampartLayout,
  obstacles: readonly ObstacleData[]): Record<WallRole, GateStation[]> {
  const gate = TOWN_GATES.find(g => g.id === gateId)!
  const outward = new THREE.Vector3(Math.round(Math.sin(gate.yaw)), 0, Math.round(Math.cos(gate.yaw)))
  const radius = FOOT_RADIUS
  const found: Record<WallRole, GateStation[]> = { spear: [], ranged: [], melee: [] }
  const spans = layout.wallSpans.filter(span => span.gateId === gateId)
  const reach = Math.abs(WALL_LATERALS.ranged) + radius
  const gateBand = spans.reduce((box, { surface }) => box.union(surfaceBox(surface)), new THREE.Box3()).expandByScalar(reach)
  gateBand.min.y = -Infinity; gateBand.max.y = Infinity
  const supportHeight = rampartHeightIndex(layout.decks.filter(deck => gateBand.intersectsBox(deck.box)))
  for (const { surface } of spans) {
    for (const along of [.4, 2.55, 4.65]) {
      if (along > surface.length - .25) continue
      for (const role of ['spear', 'ranged', 'melee'] as const) {
        const lateral = WALL_LATERALS[role]
        const x = surface.startX + surface.dirX * along + surface.dirZ * lateral
        const z = surface.startZ + surface.dirZ * along - surface.dirX * lateral
        if (Math.hypot(x - gate.x, z - gate.z) < 12 || nearCorner(layout.corners, x, z)) continue
        const y = supportHeight(x, z)
        if (y === null || !footSupported(supportHeight, x, z, y, radius)) continue
        const station: GateStation = { gateId, kind: 'wall', x, y, z, yaw: gate.yaw }
        if (!clearStation(station, radius, 2.3, obstacles)) continue
        if (role === 'ranged' && !clearOutwardShot(station, outward, obstacles)) continue
        found[role].push(station)
      }
    }
  }
  return { spear: nearestGateFirst(found.spear, gate), ranged: nearestGateFirst(found.ranged, gate), melee: nearestGateFirst(found.melee, gate) }
}

/** `wide` (the full siege) runs each rank further along the wall, where a yard ends early in town buildings or an eagle lane. */
function* groundStations(gateId: TownGateId, obstacles: readonly ObstacleData[], role: WallRole, wide = false): Generator<GateStation> {
  const radius = FOOT_RADIUS
  const gate = TOWN_GATES.find(g => g.id === gateId)!
  // Landing pads have no solid ground collider. Retain the same full wing and
  // approach corridors reserved by Town scenery for native/private eagle duty.
  const eaglePads = [...TOWN_GARRISON_EAGLE_SITES, ...TOWN_PRIVATE_EAGLE_SITES]
    .map(pad => eagleLandingFootprint(pad).union(eagleLandingFootprint({
      x: pad.x - Math.sin(pad.yaw) * eagleApproachDistance(40),
      z: pad.z - Math.cos(pad.yaw) * eagleApproachDistance(40), yaw: pad.yaw,
    })).expandByScalar(radius + EAGLE_APPROACH.trackingMargin))
  const front = FOUR_GATE_GROUND_FRONT
  const firingLanes = role === 'ranged' ? [front - 2, front + 4].flatMap(depth =>
    [-24, -14.5, -8.5, 0, 8.5, 14.5, 24].map(lateral => {
      const p = townGatePoint(gate, lateral, depth)
      return new THREE.Vector3(p.x, getTerrainHeight(p.x, p.z) + 1.4, p.z)
    })) : []
  // Cover the portal with two staggered spear ranks. Use the wider yard for
  // reserves and ranged firing positions, checking the centre of each rank first.
  const spacing = 2.4
  for (let row = 0; row < 14; row++) for (let slot = 0; slot < (role === 'spear' && row < 2 ? 7 - row : wide ? 49 : 33); slot++) {
    const depth = front + (role === 'spear' ? 0 : role === 'melee' ? 3 * spacing : 4 * spacing) + row * spacing
    const side = slot % 2 === 0 ? 1 : -1
    const lateral = row % 2 === 0 ? side * Math.ceil(slot / 2) * spacing : side * (Math.floor(slot / 2) + .5) * spacing
    const p = townGatePoint(gate, lateral, depth)
    if (p.x - radius <= TOWN_CITY.minX || p.x + radius >= TOWN_CITY.maxX
      || p.z - radius <= TOWN_CITY.minZ || p.z + radius >= TOWN_CITY.maxZ) continue
    if (eaglePads.some(box => p.x >= box.min.x && p.x <= box.max.x && p.z >= box.min.z && p.z <= box.max.z)) continue
    const station: GateStation = { gateId, kind: 'cavalry', ...p, y: getTerrainHeight(p.x, p.z) }
    if (!clearStation(station, radius, 2.3, obstacles)) continue
    if (role === 'ranged') {
      const originY = station.y + 1.6
      const inRange = (target: THREE.Vector3) => Math.hypot(station.x - target.x, originY - target.y, station.z - target.z) <= COMBAT_BALANCE.javelin.footAttackRange
      if (obstacles.length === 0) {
        if (!firingLanes.some(inRange)) continue
      } else {
        const origin = new THREE.Vector3(station.x, originY, station.z)
        if (!firingLanes.some(target => inRange(target) && !findBlockingProjectileObstacleAlongPath(origin, target, obstacles))) continue
      }
    }
    yield station
  }
}

/** Nearest the gate first, then x, then z; each distance is computed once per station. */
function nearestGateFirst(stations: GateStation[], gate: { x: number; z: number }): GateStation[] {
  return stations.map(station => ({ station, distance: Math.hypot(station.x - gate.x, station.z - gate.z) }))
    .sort((a, b) => a.distance - b.distance || a.station.x - b.station.x || a.station.z - b.station.z)
    .map(({ station }) => station)
}

/** Largest body separation any occupancy check can require: two foot soldiers plus clearance. */
const MAX_STATION_SEPARATION = FOOT_RADIUS * 2 + 1.1
/** Wider than that separation, so occupants outside the 3x3 neighbouring cells can never conflict. */
const OCCUPANCY_CELL = Math.ceil(MAX_STATION_SEPARATION + .1)

class StationOccupancy {
  /** Column -> row -> occupants; numeric keys avoid a string per neighbouring cell. */
  private readonly cells = new Map<number, Map<number, OccupiedStation[]>>()

  /** Same rule as checking every occupant: a body is clear vertically or by horizontal separation. */
  isClear(candidate: Station, radius: number): boolean {
    const cx = Math.floor(candidate.x / OCCUPANCY_CELL), cz = Math.floor(candidate.z / OCCUPANCY_CELL)
    for (let dx = -1; dx <= 1; dx++) {
      const column = this.cells.get(cx + dx)
      if (!column) continue
      for (let dz = -1; dz <= 1; dz++) {
        const cell = column.get(cz + dz)
        if (!cell) continue
        for (const other of cell) {
          if (!(Math.abs(candidate.y - other.station.y) > 3.6
            || Math.hypot(candidate.x - other.station.x, candidate.z - other.station.z) >= radius + other.radius + 1.1)) return false
        }
      }
    }
    return true
  }

  add(station: Station, radius: number): void {
    const cx = Math.floor(station.x / OCCUPANCY_CELL), cz = Math.floor(station.z / OCCUPANCY_CELL)
    let column = this.cells.get(cx)
    if (!column) this.cells.set(cx, column = new Map())
    const cell = column.get(cz)
    if (cell) cell.push({ station, radius })
    else column.set(cz, [{ station, radius }])
  }
}

/** Along-wall half-length of one wall testudo of 25 on a 10m wall, plus a body of margin. */
const WALL_TESTUDO_HALF = (() => {
  const rows = Math.max(2, Math.floor((TOWN_RAMPART.width - 1.5) / 1.5))
  const columns = Math.ceil(25 / rows)
  return columns * 1.3 / 2 + FOOT_RADIUS * 2
})()
/** Archer ranks across the wall walk, outermost first: 2.35m apart, the allocator's least body separation. */
const ARCHER_LATERALS = [3.8, 1.45, -.9] as const
/** Rear ranks loose over the parapet: like the gatehouse rear posts, they only need a clear longer shot. */
const ARCHER_REACH = [24, 60, 90] as const
const ARCHER_SAMPLE_STEP = 1.2

function withinAny(centers: readonly number[], value: number, gap: number): boolean {
  for (let i = 0; i < centers.length; i++) if (Math.abs(value - centers[i]) < gap) return true
  return false
}

function alongWall(frame: ReturnType<typeof townSiegeFrame>, point: { x: number; z: number }): number {
  return (point.x - frame.gate.x) * frame.tangent.x + (point.z - frame.gate.z) * frame.tangent.z
}

/** Wall-walk archer samples in three ranks, off the gatehouse, the docked testudos, stairs and corners;
 * ordered along the wall so an even pick spreads the line from end to end. */
function wallArcherSamples(gateId: TownGateId, layout: TownRampartLayout, obstacles: readonly ObstacleData[],
  docks: readonly TownSiegeRampPlacement[]): GateStation[] {
  const frame = townSiegeFrame(gateId), gate = frame.gate
  const blocked = docks.filter(dock => dock.gateId === gateId).map(dock => alongWall(frame, dock.deckConnection))
  const stairs = layout.ramps.filter(ramp => ramp.gateId === gateId).map(ramp => alongWall(frame, ramp.connection))
  const stairGap = TOWN_RAMPART.rampWidth / 2 + FOOT_RADIUS + .8
  const spans = layout.wallSpans.filter(span => span.gateId === gateId), reach = Math.max(...ARCHER_LATERALS.map(Math.abs)) + FOOT_RADIUS
  const gateBand = spans.reduce((box, { surface }) => box.union(surfaceBox(surface)), new THREE.Box3()).expandByScalar(reach)
  gateBand.min.y = -Infinity; gateBand.max.y = Infinity
  const supportHeight = rampartHeightIndex(layout.decks.filter(deck => gateBand.intersectsBox(deck.box)))
  const gateCos = Math.cos(gate.yaw), gateSin = Math.sin(gate.yaw)
  const samples: { station: GateStation; along: number; rank: number }[] = []
  for (const { surface } of spans) {
    for (let along = .8; along < surface.length - .4; along += ARCHER_SAMPLE_STEP) {
      ARCHER_LATERALS.forEach((lateral, rank) => {
        const x = surface.startX + surface.dirX * along + surface.dirZ * lateral
        const z = surface.startZ + surface.dirZ * along - surface.dirX * lateral
        // gatehouseLocal(gate, { x, z }).x, without a point object per sample.
        if (Math.abs((x - gate.x) * gateCos - (z - gate.z) * gateSin) <= GATEHOUSE_SHELL.footOuter + .5) return
        if (nearCorner(layout.corners, x, z)) return
        const wallAlong = (x - gate.x) * frame.tangent.x + (z - gate.z) * frame.tangent.z
        if (withinAny(blocked, wallAlong, WALL_TESTUDO_HALF) || withinAny(stairs, wallAlong, stairGap)) return
        const y = supportHeight(x, z)
        if (y === null || !footSupported(supportHeight, x, z, y, FOOT_RADIUS)) return
        const station: GateStation = { gateId, kind: 'wall', x, y, z, yaw: gate.yaw }
        if (!clearStation(station, FOOT_RADIUS, 2.3, obstacles) || !clearOutwardShot(station, frame.outward, obstacles, ARCHER_REACH[rank])) return
        samples.push({ station, along: wallAlong, rank })
      })
    }
  }
  return samples.sort((a, b) => a.along - b.along || a.rank - b.rank).map(sample => sample.station)
}

const HR_CENTER = { x: (TOWN_HR_REGION.minX + TOWN_HR_REGION.maxX) / 2, z: (TOWN_HR_REGION.minZ + TOWN_HR_REGION.maxZ) / 2 }
const WEAPONS = TOWN_SITES.weapons
/** The town reserve archers: 15 between the weapon shop and the HR center, 20 between the weapon shop and the
 * town center, 15 on the town center's far (east) side. `count` sums to the reserve. */
const TOWN_RESERVE_ARCHER_GROUPS = [
  { count: 15, x: (WEAPONS.x + HR_CENTER.x) / 2, z: (WEAPONS.z + HR_CENTER.z) / 2 },
  { count: 20, x: (WEAPONS.x + TOWN_CENTER_FRAME.minX) / 2, z: WEAPONS.z },
  { count: 15, x: TOWN_CENTER_FRAME.maxX + 8, z: (TOWN_CENTER_FRAME.minZ + TOWN_CENTER_FRAME.maxZ) / 2 + 20 },
] as const
const TOWN_RESERVE_SPACING = 2.4
/** The groups' shares of `total` reserve archers, keeping the 15 : 20 : 15 split. */
function townReserveArcherGroups(total: number) {
  const whole = TOWN_RESERVE_ARCHER_GROUPS.reduce((sum, group) => sum + group.count, 0)
  return TOWN_RESERVE_ARCHER_GROUPS.map(group => ({ ...group, count: group.count * total / whole, gateId: COMMANDER_FOUR_GATE_ATTACKED_GATE as TownGateId }))
}

/** Full siege: how far inside each gate (m) its reserve archer block stands, behind the ranged arc. */
const FULL_SIEGE_RESERVE_ARCHER_INWARD = 84
/** Full siege: the reserve archers in equal blocks, one on each gate's axis behind its ranged arc. */
function fullSiegeReserveArcherGroups(total: number) {
  return TOWN_GATES.map(gate => ({ ...townGatePoint(gate, 0, FULL_SIEGE_RESERVE_ARCHER_INWARD), gateId: gate.id, count: total / TOWN_GATES.length }))
}

/** Ground posts on a grid around `center`, nearest first, each facing `gateId`. */
function* townBlockStations(center: { x: number; z: number }, obstacles: readonly ObstacleData[],
  gateId: TownGateId = COMMANDER_FOUR_GATE_ATTACKED_GATE): Generator<Station> {
  const gate = TOWN_GATES.find(g => g.id === gateId)!, cells: { x: number; z: number; d: number }[] = []
  for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) cells.push({ x: center.x + i * TOWN_RESERVE_SPACING, z: center.z + j * TOWN_RESERVE_SPACING, d: i * i + j * j })
  cells.sort((a, b) => a.d - b.d)
  for (const { x, z } of cells) {
    const station: Station = { kind: 'town', x, y: getTerrainHeight(x, z), z, yaw: Math.atan2(gate.x - x, gate.z - z) }
    if (clearStation(station, FOOT_RADIUS, 2.3, obstacles)) yield station
  }
}

/** Yields every post of each source in turn; a drained source is skipped on the next call. */
function* chainStations(...sources: Iterator<Station>[]): Generator<Station> {
  for (const source of sources) for (let next = source.next(); !next.done; next = source.next()) yield next.value
}

/** `count` posts spread evenly along the wall: pack every clear post first, then take an even share of them. */
function placeEvenPosts(gateId: TownGateId, samples: readonly GateStation[], count: number, occupied: StationOccupancy): GateStation[] {
  const packed: GateStation[] = [], local = new StationOccupancy()
  for (const sample of samples) {
    if (!occupied.isClear(sample, FOOT_RADIUS) || !local.isClear(sample, FOOT_RADIUS)) continue
    packed.push(sample); local.add(sample, FOOT_RADIUS)
  }
  if (packed.length < count) throw new Error(`Not enough ${gateId} wall archer posts (${packed.length}/${count})`)
  return Array.from({ length: count }, (_, i) => {
    const post = packed[Math.floor((i + .5) * packed.length / count)]
    occupied.add(post, FOOT_RADIUS)
    return post
  })
}

/** Interleaves groups so each one's members spread along the whole line, in proportion to its size. */
function interleave(groups: readonly (readonly string[])[]): string[] {
  const total = groups.reduce((sum, group) => sum + group.length, 0), taken = groups.map(() => 0), result: string[] = []
  for (let i = 0; i < total; i++) {
    let best = -1, deficit = -Infinity
    groups.forEach((group, index) => {
      if (taken[index] >= group.length) return
      const behind = (i + 1) * group.length / total - taken[index]
      if (behind > deficit) { deficit = behind; best = index }
    })
    result.push(groups[best][taken[best]++])
  }
  return result
}

/** Ground posts on an arc `radius` metres from the gate, inside it, across the yard it opens on, ordered from the middle out;
 * each faces the gate. */
function* arcStations(gateId: TownGateId, obstacles: readonly ObstacleData[], radii: readonly number[],
  sightBlockers?: readonly ObstacleData[]): Generator<GateStation> {
  const gate = TOWN_GATES.find(g => g.id === gateId)!
  for (const radius of radii) {
    const step = 2.4 / radius, limit = Math.PI * .42
    for (let i = 0; i * step <= limit; i++) for (const sign of i === 0 ? [1] : [1, -1]) {
      const angle = sign * i * step
      const p = townGatePoint(gate, Math.sin(angle) * radius, Math.cos(angle) * radius)
      if (p.x - FOOT_RADIUS <= TOWN_CITY.minX || p.x + FOOT_RADIUS >= TOWN_CITY.maxX
        || p.z - FOOT_RADIUS <= TOWN_CITY.minZ || p.z + FOOT_RADIUS >= TOWN_CITY.maxZ) continue
      const station: GateStation = { gateId, kind: 'cavalry', ...p, y: getTerrainHeight(p.x, p.z), yaw: Math.atan2(gate.x - p.x, gate.z - p.z) }
      if (clearStation(station, FOOT_RADIUS, 2.3, obstacles) && (!sightBlockers || seesGateway(gate, station, sightBlockers))) yield station
    }
  }
}

/** Full siege: further arc rows, used only where buildings hide the nearer posts from the gateway. */
const ARC_EXTRA_RADII = [66.8, 69.2, 71.6, 74]
/** A post sees the gateway at an archer's eye height; the gate's own towers and wall end where the yard begins. */
const ARC_EYE_HEIGHT = 1.6
const GATEWAY_INWARD = 6
/** Only something taller than this (m) hides the gateway: a house, a hall, a tent. */
const ARC_SIGHT_BLOCK_HEIGHT = 2.5

/** Tall solid colliders that can stand between a yard post and `gateId`'s gateway. */
function gateSightBlockers(gateId: TownGateId, obstacles: readonly ObstacleData[]): ObstacleData[] {
  const gate = TOWN_GATES.find(g => g.id === gateId)!, reach = Math.max(...ARC_EXTRA_RADII) + 4
  return obstacles.filter(({ physicalPassable, walkSurface, box }) => !physicalPassable && !walkSurface
    && box.max.x > gate.x - reach && box.min.x < gate.x + reach && box.max.z > gate.z - reach && box.min.z < gate.z + reach)
}

/** Whether the straight line from `post` to the gateway, at eye height, clears every blocker. */
function seesGateway(gate: TownGateSpec, post: { x: number; y: number; z: number }, blockers: readonly ObstacleData[]): boolean {
  const target = townGatePoint(gate, 0, GATEWAY_INWARD), length = Math.hypot(target.x - post.x, target.z - post.z)
  for (let along = 2; along < length; along += 1.5) {
    const t = along / length, x = post.x + (target.x - post.x) * t, z = post.z + (target.z - post.z) * t
    const ground = getTerrainHeight(x, z), eye = ground + ARC_EYE_HEIGHT
    // Arrows clear anything lower than a building, the gate's own barricades included.
    if (blockers.some(({ box }) => x > box.min.x && x < box.max.x && z > box.min.z && z < box.max.z
      && box.min.y < eye && box.max.y > ground + ARC_SIGHT_BLOCK_HEIGHT)) return false
  }
  return true
}

/**
 * The gate defense: every gate squad at its gate (the single-gate siege: all at the south gate). Wall testudos hold the four vehicle
 * docks, rangers the gate towers, archers the wall walk, a testudo the barricades and a ranged arc the
 * yard behind the gate; the plaza cavalry wait behind the town center, out of the arrows (the full siege splits
 * them into four companies under the walls beside the gates).
 */
export function planCommanderFourGateDefenseDeployment(missionId: string, roster: readonly TownActorSpec[],
  layout: TownRampartLayout, obstacles: readonly ObstacleData[],
  isPassageRail: (obstacle: ObstacleData) => boolean = () => false,
  faction: CharacterFaction = 'roman', hallFloorY?: number): CommanderFourGateDefenseDeployment {
  const byId = new Map(roster.map(actor => [actor.id, actor]))
  if (byId.size !== roster.length) throw new Error('Duplicate native Town actor identity')
  const squads = commanderFourGateMissionSquads(missionId)
  const seats = new Map(commanderFourGateDefenderSlots(missionId).map(seat => [seat.actorId, seat]))
  for (const seat of seats.values()) if (seat.native && !byId.has(seat.actorId)) throw new Error('Missing gate defender: ' + seat.actorId)
  const stations = new Map<string, Station>(), occupied = new StationOccupancy()
  const reserve = squads.find(squad => squad.squadId === FOUR_GATE_RESERVE_SQUAD)!
  const rear = planFourGateRearCavalry(faction, reserve.actorIds, obstacles)
  const full = isCommanderFullSiegeMission(missionId)
  const reserveGates = new Map<string, TownGateId>()
  reserve.actorIds.forEach((id, index) => {
    const station: Station = { kind: 'reserve', ...rear[index] }
    stations.set(id, station)
    reserveGates.set(id, fourGateRearCavalryGate(index, reserve.actorIds.length) ?? COMMANDER_FOUR_GATE_ATTACKED_GATE)
    // The full siege's companies stand beside the gates, so no gate post may be planned on top of a horse.
    if (full) occupied.add(station, MOUNTED_RADIUS)
  })
  const hallIds = fourGateHallDefenderIds(missionId)
  const hall = planFourGateHallTestudo(faction, hallIds, hallFloorY)
  for (const [id, post] of hall.posts) stations.set(id, { kind: 'hall', ...post })
  const assign = (id: string, candidates: Iterator<Station>, gateId: TownGateId | 'town') => {
    for (let candidate = candidates.next(); !candidate.done; candidate = candidates.next()) {
      const station = candidate.value
      if (!occupied.isClear(station, FOOT_RADIUS)) continue
      stations.set(id, station); occupied.add(station, FOOT_RADIUS)
      return
    }
    throw new Error(`No legal ${gateId} defense station for ${id}`)
  }
  // The single-gate siege's reserve archers, in their three groups across the middle of the town, facing the south gate.
  // They stand on open town ground, never on a wall or a gate yard, so placing them first changes no gate post.
  const reserveIds = commanderFourGateNorthReserveArcherIds(missionId)
  let reserveIndex = 0
  // The full siege shares them out evenly, one block behind each gate's ranged arc, each watching its own gate.
  const reserveGroups = full ? fullSiegeReserveArcherGroups(reserveIds.length) : townReserveArcherGroups(reserveIds.length)
  for (const group of reserveGroups) {
    const ids = reserveIds.slice(reserveIndex, reserveIndex += group.count), posts = townBlockStations(group, obstacles, group.gateId)
    for (const id of ids) { assign(id, posts, 'town'); reserveGates.set(id, group.gateId) }
  }
  const placements = planTownSiegeRamps(layout, obstacles, isPassageRail, 'world-edge', FOUR_GATE_SIEGE_ESCORT_CLEARANCE, commanderFourGateSiegeLanes(missionId))
  const docks = new Map(placements.map(placement => [placement.id, placement.deckConnection]))
  const wallTestudos = new Map<TownSiegeRampId, string[]>(), curtainArcherIds = new Map<TownGateId, string[]>()
  const sectors: TownSiegeSectorRoster[] = []
  // Every attacked gate gets the same plan (the single-gate siege has only the south gate).
  for (const gateId of commanderFourGateAttackedGates(missionId)) {
    const gateSeats = [...seats.values()].filter(seat => seat.gateId === gateId)
    const gatePlacements = placements.filter(placement => placement.gateId === gateId)
    const byPost = (post: CommanderFourGateGarrisonSlot['post']) => gateSeats.filter(seat => seat.post === post)
    // Wall testudos first: each on the wall-walk posts nearest its vehicle's dock (the testudo then forms there).
    const walls = wallStationsByRole(gateId, layout, obstacles)
    const wallPosts = [...walls.melee, ...walls.spear]
    const testudoPosts = new StationOccupancy()
    for (const { id: rampId, deckConnection: dock } of gatePlacements) {
      const members = byPost('wall-testudo').filter(seat => seat.rampId === rampId).map(seat => seat.actorId)
      // The testudo forms on its seats around the dock, a stretch the archer line leaves free; these posts are
      // only where a soldier returns to, so they are kept apart from each other but not from the archers.
      const nearest = [...wallPosts].sort((a, b) => Math.hypot(a.x - dock.x, a.z - dock.z) - Math.hypot(b.x - dock.x, b.z - dock.z))
      const posts = nearest.values()
      for (const id of members) {
        for (let candidate = posts.next(); !candidate.done; candidate = posts.next()) {
          if (!testudoPosts.isClear(candidate.value, FOOT_RADIUS)) continue
          stations.set(id, candidate.value); testudoPosts.add(candidate.value, FOOT_RADIUS)
          break
        }
        if (!stations.has(id)) throw new Error(`No legal ${gateId} wall testudo post for ${id}`)
      }
      wallTestudos.set(rampId, members)
    }
    // Gate towers: the rangers, overflowing onto the wall walk if a window is ever blocked.
    const towers = gatehouseArcherStations(gateId, layout, obstacles).values()
    const towerIds = byPost('tower').map(seat => seat.actorId), overflow: string[] = []
    for (const id of towerIds) {
      let placed = false
      for (let candidate = towers.next(); !candidate.done; candidate = towers.next()) {
        if (!occupied.isClear(candidate.value, FOOT_RADIUS)) continue
        stations.set(id, candidate.value); occupied.add(candidate.value, FOOT_RADIUS); placed = true
        break
      }
      if (!placed) overflow.push(id)
    }
    // The archer line: squad archers and the uncommanded curtain archers spread together along the wall.
    const curtainIds = commanderFourGateCurtainArcherIds(missionId, gateId)
    curtainArcherIds.set(gateId, curtainIds)
    const archerIds = interleave([[...overflow, ...byPost('wall-archer').map(seat => seat.actorId)], curtainIds])
    const archerPosts = placeEvenPosts(gateId, wallArcherSamples(gateId, layout, obstacles, gatePlacements), archerIds.length, occupied)
    archerIds.forEach((id, index) => stations.set(id, archerPosts[index]))
    // Behind the gate: the barricade testudo's spears and swords, then the ranged arc (javelins in front).
    const spearYard = groundStations(gateId, obstacles, 'spear'), meleeYard = groundStations(gateId, obstacles, 'melee')
    // The full siege's west yard ends early in buildings and an eagle approach lane. Only once a yard
    // runs out do its ranks continue further along the wall; a roomy yard places as the single-gate siege.
    const wideYard = full ? chainStations(groundStations(gateId, obstacles, 'spear', true), groundStations(gateId, obstacles, 'melee', true)) : undefined
    const yard = (first: Iterator<Station>): Iterator<Station> => wideYard ? chainStations(first, wideYard) : first
    for (const seat of byPost('barricade')) assign(seat.actorId, yard(seat.role === 'spear' ? spearYard : meleeYard), gateId)
    // 50m back: clear of the wall-walk stairs and the ground the gate testudo fights over. In the full siege a
    // post with a building between it and the gateway is skipped, and the arc takes further rows instead.
    const sight = full ? gateSightBlockers(gateId, obstacles) : undefined
    const front = arcStations(gateId, obstacles, full ? [50, 52.4, 54.8, ...ARC_EXTRA_RADII] : [50, 52.4, 54.8], sight)
    for (const seat of byPost('arc-front')) assign(seat.actorId, front, gateId)
    const back = arcStations(gateId, obstacles, full ? [57.2, 59.6, 62, 64.4, ...ARC_EXTRA_RADII] : [57.2, 59.6, 62, 64.4], sight)
    for (const seat of byPost('arc-rear')) assign(seat.actorId, back, gateId)
    const wallActorIds = gateSeats.filter(seat => seat.gateSquad <= 4).map(seat => seat.actorId)
    const cavalryActorIds = gateSeats.filter(seat => seat.gateSquad > 4).map(seat => seat.actorId)
    if ([...wallActorIds, ...cavalryActorIds].some(id => !stations.has(id))) throw new Error(`Incomplete ${gateId} gate deployment`)
    sectors.push({ gateId, wallActorIds, cavalryActorIds })
  }
  return { sectors, stations, curtainArcherIds, northReserveArcherIds: reserveIds, reserveGates,
    seats, wallTestudos, docks,
    hall: { actorIds: hallIds, center: hall.center, forward: hall.forward, maxWidth: hall.maxWidth } }
}
