import * as THREE from 'three'
import { COMBAT_BALANCE } from '../combat/CombatBalance'
import { COMMANDER_TOWN_GATE_ORDER } from './CommanderTownRoster'
import type { TownSiegeSectorRoster } from './TownFourGateSiege'
import { TOWN_CITY, TOWN_GATES, TOWN_GARRISON_EAGLE_SITES, TOWN_PRIVATE_EAGLE_SITES, townGatePoint, type TownGateId } from '../town/TownLayout'
import type { CharacterFaction } from '../world/CharacterVisuals'
import { rampartHeightIndex, surfaceBox, TOWN_RAMPART, type TownRampartLayout } from '../town/TownRamparts'
import { COMMANDER_CAVALRY_ESCORT } from './CommanderCavalryEscort'
import { COMMANDER_INFANTRY_ESCORT } from './CommanderInfantryEscort'
import { COMMANDER_FOUR_GATE_CURTAIN_ARCHERS_PER_WALL, commanderFourGateCurtainArcherIds, commanderFourGateGarrisonSlots, commanderFourGateMissionSquads, fourGateHallDefenderIds, FOUR_GATE_RESERVE_SQUAD, FOUR_GATE_SQUAD_SIZE } from './CommanderFourGateDefenseRoster'
import { planFourGateHallTestudo, planFourGatePlazaCavalry } from './FourGateMuster'
import { FOUR_GATE_GROUND_FRONT } from '../town/TownGateBarricades'
import { GATEHOUSE_SHELL, gatehousePoint } from '../town/TownGatehouse'
import { planTownSiegeRamps, townSiegeFrame, type TownSiegeEscortClearance, type TownSiegeRampPlacement } from './TownFourGateSiegePolicy'
import type { TownActorSpec } from '../town/TownRules'
import { eagleLandingFootprint } from '../world/EagleLanding'
import { EAGLE_APPROACH, eagleApproachDistance } from '../world/EagleApproach'
import { findBlockingProjectileObstacleAlongPath, getTerrainHeight, getWalkRampHeight, type ObstacleData } from '../world/Terrain'

interface StationPose { x: number; y: number; z: number; yaw: number }
/** `tower`: an archer post inside a gate tower or its gallery, already sheltered by the gatehouse. */
type GateStation = StationPose & { gateId: TownGateId; kind: 'wall' | 'cavalry'; tower?: true }
type Station = GateStation | (StationPose & { kind: 'reserve' | 'hall' })
export interface CommanderFourGateDefenseEquipment {
  ranged: boolean
  /** A bow: long enough reach for the gate tower windows and gallery. Javelins hold the wall's own firing gaps. */
  bow?: boolean
  spear?: boolean
}
export interface CommanderFourGateDefenseDeployment {
  sectors: TownSiegeSectorRoster[]
  stations: Map<string, Station>
  /** Uncommanded curtain archers, keyed by the wall they stand on. Not members of sectors. */
  curtainArcherIds: ReadonlyMap<TownGateId, readonly string[]>
  /** Uncommanded town-center company, faced at the door. Not members of a command squad. */
  hall: { actorIds: readonly string[]; center: { x: number; y: number; z: number }; forward: { x: number; z: number }; maxWidth: number }
}

/** Same escort envelope the four-gate siege uses when it docks the ramps. */
export const FOUR_GATE_SIEGE_ESCORT_CLEARANCE: TownSiegeEscortClearance = {
  rear: COMMANDER_INFANTRY_ESCORT.requiredRearClearance,
  halfWidth: COMMANDER_CAVALRY_ESCORT.halfWidth,
  releaseDistance: COMMANDER_CAVALRY_ESCORT.clearanceEndDistance,
  bodyRadius: COMMANDER_CAVALRY_ESCORT.bodyRadius,
  lateralOffset: COMMANDER_CAVALRY_ESCORT.lateralOffset,
}

type OccupiedStation = { station: Station; radius: number }
const FOOT_RADIUS = .6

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

function* groundStations(gateId: TownGateId, obstacles: readonly ObstacleData[], role: WallRole): Generator<GateStation> {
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
  for (let row = 0; row < 14; row++) for (let slot = 0; slot < (role === 'spear' && row < 2 ? 7 - row : 33); slot++) {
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

/** Along-wall half-length of one wall testudo: at most half a gate squad, five files on a 10m wall. */
const CURTAIN_TESTUDO_HALF = (() => {
  const rows = Math.max(2, Math.floor((TOWN_RAMPART.width - 1.5) / 1.5))
  const columns = Math.ceil(FOUR_GATE_SQUAD_SIZE / 2 / rows)
  return columns * 1.3 / 2 + FOOT_RADIUS * 2
})()
const CURTAIN_LATERAL = 3.8
const CURTAIN_SAMPLE_STEP = 1.2

function withinAny(centers: readonly number[], value: number, gap: number): boolean {
  for (let i = 0; i < centers.length; i++) if (Math.abs(value - centers[i]) < gap) return true
  return false
}

function alongWall(frame: ReturnType<typeof townSiegeFrame>, point: { x: number; z: number }): number {
  return (point.x - frame.gate.x) * frame.tangent.x + (point.z - frame.gate.z) * frame.tangent.z
}

/** Exterior parapet samples that stay off the gatehouse, the docked testudo, stairs and corners. */
function curtainSamples(gateId: TownGateId, layout: TownRampartLayout, obstacles: readonly ObstacleData[],
  docks: readonly TownSiegeRampPlacement[]): GateStation[] {
  const frame = townSiegeFrame(gateId), gate = frame.gate
  const blocked = docks.filter(dock => dock.gateId === gateId).map(dock => alongWall(frame, dock.deckConnection))
  const stairs = layout.ramps.filter(ramp => ramp.gateId === gateId).map(ramp => alongWall(frame, ramp.connection))
  const stairGap = TOWN_RAMPART.rampWidth / 2 + FOOT_RADIUS + .8
  const spans = layout.wallSpans.filter(span => span.gateId === gateId), reach = CURTAIN_LATERAL + FOOT_RADIUS
  const gateBand = spans.reduce((box, { surface }) => box.union(surfaceBox(surface)), new THREE.Box3()).expandByScalar(reach)
  gateBand.min.y = -Infinity; gateBand.max.y = Infinity
  const gateDecks = layout.decks.filter(deck => gateBand.intersectsBox(deck.box))
  const supportHeight = rampartHeightIndex(gateDecks)
  const gateCos = Math.cos(gate.yaw), gateSin = Math.sin(gate.yaw)
  const stations: GateStation[] = []
  for (const { surface } of spans) {
    for (let along = .8; along < surface.length - .4; along += CURTAIN_SAMPLE_STEP) {
      const x = surface.startX + surface.dirX * along + surface.dirZ * CURTAIN_LATERAL
      const z = surface.startZ + surface.dirZ * along - surface.dirX * CURTAIN_LATERAL
      // gatehouseLocal(gate, { x, z }).x, without a point object per sample.
      if (Math.abs((x - gate.x) * gateCos - (z - gate.z) * gateSin) <= GATEHOUSE_SHELL.footOuter + .5) continue
      if (nearCorner(layout.corners, x, z)) continue
      const lateral = (x - gate.x) * frame.tangent.x + (z - gate.z) * frame.tangent.z
      if (withinAny(blocked, lateral, CURTAIN_TESTUDO_HALF) || withinAny(stairs, lateral, stairGap)) continue
      const y = supportHeight(x, z)
      if (y === null || !footSupported(supportHeight, x, z, y, FOOT_RADIUS)) continue
      const station: GateStation = { gateId, kind: 'wall', x, y, z, yaw: gate.yaw }
      if (!clearStation(station, FOOT_RADIUS, 2.3, obstacles) || !clearOutwardShot(station, frame.outward, obstacles)) continue
      stations.push(station)
    }
  }
  return stations
}

function placeEvenPosts(gateId: TownGateId, samples: readonly GateStation[], count: number, occupied: StationOccupancy): GateStation[] {
  if (samples.length < count) throw new Error(`Not enough ${gateId} curtain posts`)
  const used = new Set<number>(), picks: number[] = []
  for (let i = 0; i < count; i++) {
    let index = Math.min(samples.length - 1, Math.floor((i + .5) * samples.length / count))
    if (used.has(index) || !occupied.isClear(samples[index], FOOT_RADIUS)) {
      let found = -1
      for (let delta = 1; delta < samples.length && found < 0; delta++) {
        for (const next of [index + delta, index - delta]) {
          if (next < 0 || next >= samples.length || used.has(next) || !occupied.isClear(samples[next], FOOT_RADIUS)) continue
          found = next; break
        }
      }
      if (found < 0) throw new Error(`No clear ${gateId} curtain post`)
      index = found
    }
    used.add(index); picks.push(index)
    occupied.add(samples[index], FOOT_RADIUS)
  }
  return picks.sort((a, b) => a - b).map(index => samples[index])
}

/** Share the twenty posts between the two flanks in proportion to open parapet, so a short flank is not left empty. */
function placeCurtainArchers(gateId: TownGateId, samples: readonly GateStation[], occupied: StationOccupancy): GateStation[] {
  const frame = townSiegeFrame(gateId)
  const left = samples.filter(sample => alongWall(frame, sample) < 0)
  const right = samples.filter(sample => alongWall(frame, sample) > 0)
  const total = left.length + right.length
  if (total < COMMANDER_FOUR_GATE_CURTAIN_ARCHERS_PER_WALL) throw new Error(`Not enough ${gateId} curtain posts`)
  const leftCount = Math.round(COMMANDER_FOUR_GATE_CURTAIN_ARCHERS_PER_WALL * left.length / total)
  return [...placeEvenPosts(gateId, left, leftCount, occupied),
    ...placeEvenPosts(gateId, right, COMMANDER_FOUR_GATE_CURTAIN_ARCHERS_PER_WALL - leftCount, occupied)]
}

/** Keep the two gate release sectors in lockstep with the accepted command roster. */
export function planCommanderFourGateDefenseDeployment(missionId: string, roster: readonly TownActorSpec[],
  layout: TownRampartLayout, obstacles: readonly ObstacleData[],
  equipment: (actor: TownActorSpec) => CommanderFourGateDefenseEquipment,
  isPassageRail: (obstacle: ObstacleData) => boolean = () => false,
  faction: CharacterFaction = 'roman', hallFloorY?: number): CommanderFourGateDefenseDeployment {
  const byId = new Map(roster.map(actor => [actor.id, actor]))
  if (byId.size !== roster.length) throw new Error('Duplicate native Town actor identity')
  const squads = commanderFourGateMissionSquads(missionId)
  const added = new Map(commanderFourGateGarrisonSlots(missionId).map(member => [member.actorId, member]))
  const stations = new Map<string, Station>(), occupied = new StationOccupancy()
  const reserve = squads.find(squad => squad.squadId === FOUR_GATE_RESERVE_SQUAD)!
  const plaza = planFourGatePlazaCavalry(faction, reserve.actorIds)
  reserve.actorIds.forEach((id, index) => stations.set(id, { kind: 'reserve', ...plaza[index] }))
  const hallIds = fourGateHallDefenderIds(missionId)
  const hall = planFourGateHallTestudo(faction, hallIds, hallFloorY)
  for (const [id, post] of hall.posts) stations.set(id, { kind: 'hall', ...post })
  const assign = (id: string, candidates: Iterator<GateStation>, gateId: TownGateId) => {
    for (let candidate = candidates.next(); !candidate.done; candidate = candidates.next()) {
      const station = candidate.value
      if (!occupied.isClear(station, FOOT_RADIUS)) continue
      stations.set(id, station); occupied.add(station, FOOT_RADIUS)
      return
    }
    throw new Error(`No legal ${gateId} defense station for ${id}`)
  }
  const docks = planTownSiegeRamps(layout, obstacles, isPassageRail, 'world-edge', FOUR_GATE_SIEGE_ESCORT_CLEARANCE)
  const curtainArcherIds = new Map<TownGateId, readonly string[]>()
  for (const gateId of COMMANDER_TOWN_GATE_ORDER) {
    const ids = commanderFourGateCurtainArcherIds(missionId).filter(id => id.includes(`:${gateId}:curtain:`))
    const posts = placeCurtainArchers(gateId, curtainSamples(gateId, layout, obstacles, docks), occupied)
    if (posts.length !== ids.length) throw new Error(`Incomplete curtain deployment: ${gateId}`)
    ids.forEach((id, index) => stations.set(id, posts[index]))
    curtainArcherIds.set(gateId, ids)
  }
  const sectors = COMMANDER_TOWN_GATE_ORDER.map((gateId, index): TownSiegeSectorRoster => {
    const wallActorIds = squads[index * 2].actorIds, cavalryActorIds = squads[index * 2 + 1].actorIds
    const gallery = gatehouseArcherStations(gateId, layout, obstacles)
    const walls = wallStationsByRole(gateId, layout, obstacles)
    const ranged = [...gallery, ...walls.ranged].values()
    const spears = walls.spear
    const melee = walls.melee
    const spearPosts = spears.values(), meleePosts = melee.values()
    const wallNative = wallActorIds.filter(id => !added.has(id)).map(id => {
      const actor = byId.get(id)
      if (!actor) throw new Error('Missing wall defender: ' + id)
      return { id, state: equipment(actor) }
    })
    // Bows take the gate tower windows and gallery first (native, then reinforcement
    // archers); 30m javelins would idle there and read as swordsmen. Javelins then
    // fill the remaining wall firing gaps, ahead of the melee and spear lanes.
    for (const { id, state } of wallNative) if (state.ranged && state.bow) assign(id, ranged, gateId)
    for (const id of wallActorIds) if (added.get(id)?.role === 'archer') assign(id, ranged, gateId)
    for (const { id, state } of wallNative) if (state.ranged && !state.bow) assign(id, ranged, gateId)
    for (const { id, state } of wallNative) if (!state.ranged && !state.spear) assign(id, meleePosts, gateId)
    for (const { id, state } of wallNative) if (!state.ranged && state.spear) assign(id, spearPosts, gateId)
    const extraMelee = [...melee, ...spears].values()
    for (const id of wallActorIds) {
      const member = added.get(id)
      if (member && member.role !== 'archer') assign(id, member.role === 'spear' ? spearPosts : extraMelee, gateId)
    }
    for (const role of ['spear', 'ranged', 'melee'] as const) {
      const yard = groundStations(gateId, obstacles, role)
      for (const id of cavalryActorIds) {
        const unit = byId.get(id)
        const assignedRole = unit ? unit.unitKind === 'spearman' ? 'spear' : unit.unitKind : added.get(id)?.role
        if (assignedRole === role) assign(id, yard, gateId)
      }
    }
    if (cavalryActorIds.some(id => !stations.has(id))) throw new Error('Incomplete ground deployment: ' + gateId)
    return { gateId, wallActorIds, cavalryActorIds }
  })
  return { sectors, stations, curtainArcherIds, hall: { actorIds: hallIds, center: hall.center, forward: hall.forward, maxWidth: hall.maxWidth } }
}
