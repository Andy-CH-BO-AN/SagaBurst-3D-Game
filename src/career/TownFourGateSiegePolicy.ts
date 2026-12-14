import * as THREE from 'three'
import type { NpcSpawnSpec } from '../battle/BattleSpawner'
import { HERO_COMBAT_PROFILE_BY_ASSET } from '../battle/HeroCombatProfile'
import { resolveT4UnitLoadout,T4_UNIT_PROFILES } from '../battle/T4HeroCatalog'
import { SIEGE_RAMP,siegeRampDeckHeightAt,siegeRampRearHeightAt,type SiegeRampAssignment,type SiegeRampPlacement,type TownSiegeRampId } from '../campaign/MobileSiegeRampPolicy'
import { TOWN_PLAYABLE_WORLD_BOUND } from '../town/TownBounds'
import type { TownDockSite } from '../town/TownDockPassages'
import { TOWN_CITY,TOWN_GATES,townGatePoint,type TownGateId } from '../town/TownLayout'
import { TOWN_RAMPART,townRampartHeight,type TownRampartLayout } from '../town/TownRamparts'
import type { CharacterFaction } from '../world/CharacterVisuals'
import { AIType,Faction } from '../world/NPC'
import { getTerrainHeight,getWalkRampHeight,type ObstacleData,type WalkRampSurface } from '../world/Terrain'

export const TOWN_SIEGE_DOCK_INWARD = TOWN_RAMPART.inward - TOWN_RAMPART.width / 2 + .9
export const TOWN_SIEGE_WORLD_EDGE_INSET = 50
/** Edge reserve a gate near the border may keep at least; compact testudo blocks still fit behind it. */
export const TOWN_SIEGE_MIN_WORLD_EDGE_INSET = 10
const townGateEdgeRoom = (gateId: TownGateId) => {
  const gate = TOWN_GATES.find(g => g.id === gateId)!
  return TOWN_PLAYABLE_WORLD_BOUND - Math.max(Math.abs(Math.sin(gate.yaw) * gate.x), Math.abs(Math.cos(gate.yaw) * gate.z))
}
/**
 * The Town sits off-centre, so a fixed world-edge reserve starts the near-border gate's
 * attack much closer to its wall. Each gate spends its own reserve down to the same
 * gate-relative depth as the gate with the most room.
 */
export function townSiegeWorldEdgeInset(gateId: TownGateId) {
  return Math.max(TOWN_SIEGE_MIN_WORLD_EDGE_INSET, TOWN_SIEGE_WORLD_EDGE_INSET - townGateRoomShortfall(gateId))
}

/** How much less room (m) `gateId` has before the world edge than the gate with the most room. */
export function townGateRoomShortfall(gateId: TownGateId) {
  return Math.max(...TOWN_GATES.map(g => townGateEdgeRoom(g.id))) - townGateEdgeRoom(gateId)
}
export type TownSiegeApproach = 'near-wall' | 'world-edge'
/** Optional mounted escort envelope behind the complete vehicle, including body radius. */
export interface TownSiegeEscortClearance {
  rear: number
  halfWidth: number
  /** Mounted escorts leave their rear-relative slots on entering this gate radius. */
  releaseDistance?: number
  bodyRadius?: number
  /** Signed offset along the vehicle's inward-facing tangent, matching escort slots. */
  lateralOffset?: number
  /** Extra world-edge room left behind the escort envelope, keeping the muster off border scenery. */
  edgeReserve?: number
}

/** 0 is the vehicle nearest the gate on its side; 1 a second vehicle farther out on the same side. */
export type TownSiegeLane = 0 | 1
/**
 * One siege vehicle's place: its gate, the side of the gate and the lane on that side. `spread` is the
 * preferred along-wall distance from the gate (m); without it the vehicle docks as near the gate as it can.
 */
export interface TownSiegeLaneSpec { gateId: TownGateId; side: -1 | 1; lane: TownSiegeLane; spread?: number }
/** The original four-gate layout: one vehicle either side of every gate. */
export const TOWN_FOUR_GATE_SIEGE_LANES: readonly TownSiegeLaneSpec[] = TOWN_GATES.flatMap(gate =>
  ([-1, 1] as const).map(side => ({ gateId: gate.id, side, lane: 0 as const })))
/** Commander V's single-gate siege: two vehicles either side of the south gate, spread along the wall
 * (inner about 40m out, outer about 90m) rather than bunched by the gate. */
export const TOWN_SOUTH_GATE_SIEGE_LANES: readonly TownSiegeLaneSpec[] = ([[-1, 0], [-1, 1], [1, 0], [1, 1]] as const)
  .map(([side, lane]) => ({ gateId: 'south' as const, side, lane, spread: lane ? 90 : 40 }))
/** Farthest along-wall distance from its gate a vehicle may dock (m): a spread lane may use the whole wall. */
export function townSiegeLaneMaxLateral(spec: Pick<TownSiegeLaneSpec, 'spread'>): number {
  return spec.spread === undefined ? 65 : 130
}
/** Least along-wall distance between two vehicles docking on the same side of a gate (m). */
export const TOWN_SIEGE_LANE_GAP = 12
export interface TownSiegeRampAssignment extends SiegeRampAssignment<TownSiegeRampId> { gateId: TownGateId; lane: TownSiegeLane }
export interface TownSiegeRampPlacement extends SiegeRampPlacement<TownSiegeRampId> {
  gateId: TownGateId
  lane: TownSiegeLane
  passage: TownDockSite
  clearance: THREE.Box3
  /** Ground escort sweep ends before the wall; it is not a wider vehicle/platform. */
  escortClearance?: THREE.Box3
}
export interface TownSiegeCrewSlot { gateId: TownGateId; side: -1 | 1; lane: TownSiegeLane; role: 'pusher' | 'assault'; spec: NpcSpawnSpec }

/** Historical receipts record orders already delivered, not the actor's current mounted equipment/role. */
export function townSiegeSectorReceiptsMatch(
  sector: { gateId: TownGateId; wallActorIds: readonly string[]; cavalryActorIds: readonly string[] } | undefined,
  saved: { gateId: TownGateId; releasedWallActorIds: readonly string[]; releasedCavalryActorIds: readonly string[] },
): boolean {
  if (!sector) return saved.releasedWallActorIds.length === 0 && saved.releasedCavalryActorIds.length === 0
  return sector.gateId === saved.gateId
    && saved.releasedWallActorIds.every(id => sector.wallActorIds.includes(id))
    && saved.releasedCavalryActorIds.every(id => sector.cavalryActorIds.includes(id))
}

/** A bounded overlap across the authored Voronoi sector, not a moving chase leash.
 * A target leaving this strip cannot renew its allowance merely because the rider followed it. */
export function withinTownSiegeSector(point: { x: number; z: number }, gateId: TownGateId, overlap: number): boolean {
  const own = TOWN_GATES.find(gate => gate.id === gateId)!
  const ownDistanceSq = (point.x - own.x) ** 2 + (point.z - own.z) ** 2
  return TOWN_GATES.every(gate => gate.id === gateId || ownDistanceSq
    - ((point.x - gate.x) ** 2 + (point.z - gate.z) ** 2)
      <= 2 * Math.hypot(gate.x - own.x, gate.z - own.z) * overlap)
}

export const townSiegeRampId = (gateId: TownGateId, side: -1 | 1, lane: TownSiegeLane = 0): TownSiegeRampId =>
  `town-siege-ramp:${gateId}:${side < 0 ? 'left' : 'right'}${lane ? '-outer' : ''}`
export function townSiegeFrame(gateId: TownGateId) {
  const gate = TOWN_GATES.find(g => g.id === gateId)!
  // Cardinal snapping avoids floating-point drift at ramp/bridge seam boundaries.
  const outward = new THREE.Vector3(Math.round(Math.sin(gate.yaw)), 0, Math.round(Math.cos(gate.yaw)))
  return { gate, outward, inward: outward.clone().negate(), tangent: new THREE.Vector3(outward.z, 0, -outward.x) }
}

/** A PR8 caller may provide its own identities; no roster slot is inferred from array order. */
export function allocateTownSiegeCrews(slots: readonly TownSiegeCrewSlot[],
  lanes: readonly TownSiegeLaneSpec[] = TOWN_FOUR_GATE_SIEGE_LANES): TownSiegeRampAssignment[] {
  if (slots.length !== lanes.length * 10) throw new Error('Town siege requires exactly ten crew per vehicle')
  const ids = new Set<string>()
  for (const { gateId, side, lane, role, spec } of slots) {
    if (!lanes.some(l => l.gateId === gateId && l.side === side && l.lane === lane) || !['pusher', 'assault'].includes(role)
      || !spec.actorId || ids.has(spec.actorId) || spec.cavalry || spec.loadout?.mountId || spec.aiType !== AIType.MELEE || spec.tier !== 4) throw new Error('Invalid Town siege crew')
    ids.add(spec.actorId)
  }
  return lanes.map(({ gateId, side, lane }) => {
    const crew = slots.filter(slot => slot.gateId === gateId && slot.side === side && slot.lane === lane)
    const pushers = crew.filter(slot => slot.role === 'pusher'), assault = crew.filter(slot => slot.role === 'assault')
    const t5 = (spec: NpcSpawnSpec) => spec.visualAssetId === `${spec.characterFaction}-hero-t5`
      && spec.combatProfileId === `${spec.characterFaction}-commander`
    const t4 = (spec: NpcSpawnSpec) => spec.visualAssetId === `${spec.characterFaction}-hero-t4`
      && spec.combatProfileId === (spec.characterFaction === 'roman' ? 'praetorian' : 'varangian')
    if (pushers.length !== 4 || assault.length !== 6 || !pushers.every(s => t4(s.spec))
      || assault.filter(s => t5(s.spec)).length !== 1 || assault.filter(s => t4(s.spec)).length !== 5
      || new Set(crew.map(s => s.spec.characterFaction)).size !== 1) throw new Error('Invalid Town T4/T5 crew allocation')
    return { id: townSiegeRampId(gateId, side, lane), gateId, side, lane,
      pusherIds: pushers.map(s => s.spec.actorId!), assaultIds: assault.map(s => s.spec.actorId!) }
  })
}

/** Preview/default mission plan: T5 is an existing hero profile, never UnitTier=5. */
/** The attacker's foot hero: T4 assault infantry, or the T5 leader with the T5 blade. */
export function townSiegeHeroInfantry(faction: CharacterFaction, t5: boolean) {
  const presetId = faction === 'roman' ? 'roman_heavy_infantry' as const : 'viking_berserker' as const
  const visualAssetId = t5 ? `${faction}-hero-t5` as const : T4_UNIT_PROFILES[presetId].visualAssetId
  const loadout = { ...resolveT4UnitLoadout(presetId), mountId: null, rangedWeaponId: null,
    ...(t5 ? { meleeWeaponId: faction === 'roman' ? 'sword_t5' : 'axe_t5' } : {}) }
  return { faction: Faction.ENEMY, characterFaction: faction, aiType: AIType.MELEE,
    tier: 4 as const, characterTier: t5 ? 5 as const : 4 as const, heroArchetype: t5 ? 'commander' as const : 'captain' as const,
    cavalry: false, respawnEnabled: false, presetId, loadout, visualAssetId,
    combatProfileId: HERO_COMBAT_PROFILE_BY_ASSET[visualAssetId] }
}

export function createTownSiegeCrewSlots(faction: CharacterFaction,
  lanes: readonly TownSiegeLaneSpec[] = TOWN_FOUR_GATE_SIEGE_LANES): TownSiegeCrewSlot[] {
  return lanes.flatMap(({ gateId, side, lane }) => Array.from({ length: 10 }, (_, slot) => {
    const t5 = slot === 9
    return { gateId, side, lane, role: slot < 4 ? 'pusher' as const : 'assault' as const, spec: {
      actorId: `${townSiegeRampId(gateId, side, lane)}:crew:${slot}`, x: 0, z: 0,
      name: `${gateId} ${side < 0 ? 'left' : 'right'}${lane ? ' outer' : ''} ${t5 ? 'T5' : 'T4'}`, ...townSiegeHeroInfantry(faction, t5),
    } }
  }))
}

function placementAt(layout: TownRampartLayout, gateId: TownGateId, side: -1 | 1, lane: TownSiegeLane, lateral: number,
  approach: TownSiegeApproach, escortClearance?: TownSiegeEscortClearance): TownSiegeRampPlacement | null {
  const { gate, inward } = townSiegeFrame(gateId)
  // Only the opt-in edge convoy reserves escort space. PR7/legacy approaches keep
  // their exact start and clearance geometry, including saved forty-metre journeys.
  const rearClearance = approach === 'world-edge' ? Math.max(5.5, escortClearance?.rear ?? 0) : 5.5
  const center = townGatePoint(gate, lateral, TOWN_RAMPART.inward), y = townRampartHeight(layout, center.x, center.z)
  if (y === null) return null
  // Bridge ends inside the real outer deck edge, beyond its 1.36m safety rail.
  const exit = townGatePoint(gate, lateral, TOWN_SIEGE_DOCK_INWARD)
  const deckConnection = new THREE.Vector3(exit.x, y, exit.z)
  // Crown contact is independent of the approach sweep. Reject an invalid
  // bridge width before sampling the full journey over terrain.
  const tangent = townSiegeFrame(gateId).tangent
  for (const offset of [-2.5, 0, 2.5]) {
    const sample = deckConnection.clone().addScaledVector(tangent, offset)
    const height = townRampartHeight(layout, sample.x, sample.z)
    if (height === null || Math.abs(height - y) > .2) return null
  }
  const dock = deckConnection.clone().addScaledVector(inward, -SIEGE_RAMP.bridgeLength)
  let length = 24
  for (let i = 0; i < 40; i++) {
    const x = dock.x - inward.x * (SIEGE_RAMP.platformLength + length), z = dock.z - inward.z * (SIEGE_RAMP.platformLength + length)
    length = Math.max(length, (y - getTerrainHeight(x, z) + .04) / SIEGE_RAMP.maxSlope)
  }
  const rear = dock.clone().addScaledVector(inward, -SIEGE_RAMP.platformLength - length)
  const surface: WalkRampSurface = { startX: rear.x, startZ: rear.z, dirX: inward.x, dirZ: inward.z,
    startY: getTerrainHeight(rear.x, rear.z) + .04, topY: y, length, halfWidth: SIEGE_RAMP.halfWidth, landing: SIEGE_RAMP.platformLength }
  const id = townSiegeRampId(gateId, side, lane)
  const p: TownSiegeRampPlacement = { id, gateId, side, lane, start: dock.clone(), dock, surface, deckConnection,
    dirX: inward.x, dirZ: inward.z, clearance: new THREE.Box3(),
    passage: { rampId: id, gateId, point: new THREE.Vector3(center.x, y, center.z), halfWidth: SIEGE_RAMP.halfWidth + .35 } }
  if (approach === 'world-edge') {
    p.terrainAnchor = 'deck'
    // The complete vehicle, four ground pushers and any requested mounted escort
    // fit inside the real border with two metres beyond the reserved footprint.
    // Journey length is independent of this finite articulated ramp's length.
    let legal = false
    // One chassis step rechecks almost the same metre marks. Key those marks by
    // their offset from this journey's start and measure each once.
    const lateralX = inward.z * SIEGE_RAMP.halfWidth, lateralZ = -inward.x * SIEGE_RAMP.halfWidth
    const offset = 80, capacity = 800
    const rear = new Float64Array(capacity), ground = new Float64Array(capacity)
    const rearSeen = new Uint8Array(capacity), groundSeen = new Uint8Array(capacity)
    const terrainAt = (step: number, samples: Float64Array, seen: Uint8Array, read: (x: number, z: number) => number) => {
      const index = step + offset
      if (index >= 0 && index < capacity && index === (index | 0)) {
        if (seen[index]) return samples[index]
        const height = read(p.start.x + inward.x * step, p.start.z + inward.z * step)
        seen[index] = 1
        samples[index] = height
        return height
      }
      return read(p.start.x + inward.x * step, p.start.z + inward.z * step)
    }
    const rearAt = (step: number) => terrainAt(step, rear, rearSeen, (x, z) => Math.max(
      getTerrainHeight(x, z), getTerrainHeight(x + lateralX, z + lateralZ), getTerrainHeight(x - lateralX, z - lateralZ)) + .04)
    const groundAt = (step: number) => terrainAt(step, ground, groundSeen, getTerrainHeight)
    const dockGround = getTerrainHeight(p.dock.x - inward.x * (SIEGE_RAMP.platformLength / 2), p.dock.z - inward.z * (SIEGE_RAMP.platformLength / 2))
    for (length = 24; length <= 40; length += 2) {
      surface.length = length
      surface.startX = dock.x - inward.x * (SIEGE_RAMP.platformLength + length)
      surface.startZ = dock.z - inward.z * (SIEGE_RAMP.platformLength + length)
      surface.startY = siegeRampRearHeightAt(p, surface.startX, surface.startZ)
      const frontBound = TOWN_PLAYABLE_WORLD_BOUND - townSiegeWorldEdgeInset(gateId) - (escortClearance?.edgeReserve ?? 0)
        - Math.max(8, rearClearance + 2) - SIEGE_RAMP.platformLength - length
      p.start.copy(dock)
      if (inward.x) p.start.x = -inward.x * frontBound
      else p.start.z = -inward.z * frontBound
      rearSeen.fill(0); groundSeen.fill(0)
      p.start.y = groundAt(0 - SIEGE_RAMP.platformLength / 2) + p.dock.y - dockGround
      const travel = Math.hypot(p.start.x - dock.x, p.start.z - dock.z)
      const body = SIEGE_RAMP.platformLength + length
      legal = true
      const windowRear = wholeMetreWindowMax(rearAt, body, length, Math.floor(travel))
      for (let step = 0; step <= Math.ceil(travel); step++) {
        const distance = Math.min(step, travel)
        const low = rearAt(distance - body), high = groundAt(distance - SIEGE_RAMP.platformLength / 2) + p.dock.y - dockGround
        // Small headroom covers terrain between the one-metre sweep samples.
        if (high <= low || (high - low) / length > SIEGE_RAMP.maxSlope - .01) { legal = false; break }
        // The ramp line is straight: when even its lower end clears the highest mark under it,
        // every mark is clear. The margin covers rounding; anything closer runs the exact scan.
        if (windowRear && distance === step && windowRear[step] - .05
          <= Math.min(low + (high - low) * 1 / length, low + (high - low) * (length - 1) / length) - 1e-9) continue
        const rearOrigin = distance - body
        for (let along = 1; along < length; along += 1) {
          const rampY = low + (high - low) * along / length
          if (rampY < rearAt(rearOrigin + along) - .05) { legal = false; break }
        }
        if (!legal) break
      }
      if (legal) break
    }
    if (!legal) return null
  } else {
    // The original PR7/Campaign approach is unchanged unless explicitly opted in.
    p.start.addScaledVector(inward, -40)
    p.start.y = siegeRampDeckHeightAt(p, p.start.x, p.start.z)
  }
  const startRear = new THREE.Vector3(surface.startX + p.start.x - dock.x, 0, surface.startZ + p.start.z - dock.z)
  const clearance = new THREE.Box3().setFromPoints([startRear.clone().addScaledVector(inward, -5.5), dock])
    .expandByVector(new THREE.Vector3(Math.abs(inward.z) * 3.1, 0, Math.abs(inward.x) * 3.1))
  clearance.min.y = -Infinity; clearance.max.y = Infinity
  if (Math.max(Math.abs(clearance.min.x), Math.abs(clearance.max.x), Math.abs(clearance.min.z), Math.abs(clearance.max.z)) > TOWN_PLAYABLE_WORLD_BOUND - 2) return null
  if (approach === 'world-edge' && escortClearance) {
    // Ground escorts never occupy the slope or its wall connection. Reserve their
    // own swept footprint, rather than widening the vehicle through the crown.
    const end = new THREE.Vector3(surface.startX, 0, surface.startZ)
    const lateralOffset = escortClearance.lateralOffset ?? 0
    if (escortClearance.releaseDistance !== undefined) {
      const radius = escortClearance.bodyRadius ?? 0
      // townGatePoint uses the outward-facing tangent; rear slots face inward.
      const outerRiderLateral = Math.abs(lateral - lateralOffset) + escortClearance.halfWidth - radius
      if (outerRiderLateral < escortClearance.releaseDistance) {
        // Even if the nearer column died, the outermost surviving rider releases
        // at this circle intersection. Include its complete forward body radius.
        const stopBeforeGate = Math.sqrt(escortClearance.releaseDistance ** 2 - outerRiderLateral ** 2) - radius
        const current = (end.x - gate.x) * inward.x + (end.z - gate.z) * inward.z
        end.addScaledVector(inward, Math.min(0, -stopBeforeGate - current))
      }
    }
    p.escortClearance = new THREE.Box3().setFromPoints([startRear.clone().addScaledVector(inward, -rearClearance), end])
      .expandByVector(new THREE.Vector3(Math.abs(inward.z) * escortClearance.halfWidth, 0,
        Math.abs(inward.x) * escortClearance.halfWidth))
      .translate(new THREE.Vector3(inward.z * lateralOffset, 0, -inward.x * lateralOffset))
    p.escortClearance.min.y = -Infinity; p.escortClearance.max.y = Infinity
    if (Math.max(Math.abs(p.escortClearance.min.x), Math.abs(p.escortClearance.max.x),
      Math.abs(p.escortClearance.min.z), Math.abs(p.escortClearance.max.z)) > TOWN_PLAYABLE_WORLD_BOUND - 2) return null
  }
  if (approach === 'near-wall' && Math.abs(y - surface.startY) / length > SIEGE_RAMP.maxSlope + 1e-6) return null
  p.clearance.copy(clearance)
  return p
}

/**
 * Highest rear-terrain mark under the ramp at each whole-metre step: entry `step` covers the marks
 * `step - body + 1` through `step - body + length - 1`, the same marks the exact scan reads.
 * Null when the body or ramp length is not whole metres.
 */
function wholeMetreWindowMax(rearAt: (offset: number) => number, body: number, length: number, lastStep: number): Float64Array | null {
  if (body !== Math.floor(body) || length !== Math.floor(length) || length < 2 || lastStep < 0) return null
  const width = length - 1, marks = new Float64Array(lastStep + width)
  for (let i = 0; i < marks.length; i++) marks[i] = rearAt(i + 1 - body)
  // Monotonic deque of mark indices with decreasing heights.
  const result = new Float64Array(lastStep + 1), queue = new Int32Array(marks.length)
  let head = 0, tail = 0
  for (let i = 0; i < marks.length; i++) {
    while (tail > head && marks[queue[tail - 1]] <= marks[i]) tail--
    queue[tail++] = i
    const step = i - width + 1
    if (step < 0) continue
    if (queue[head] < step) head++
    result[step] = marks[queue[head]]
  }
  return result
}

/** All-or-nothing deterministic search over actual wall surfaces and the built Town's obstacles.
 * On each side of a gate its lanes take the legal laterals nearest the gate in lane order, at least
 * `TOWN_SIEGE_LANE_GAP` apart along the wall. */
export function planTownSiegeRamps(layout: TownRampartLayout, obstacles: readonly ObstacleData[],
  isPassageRail: (obstacle: ObstacleData) => boolean = () => false,
  approach: TownSiegeApproach = 'near-wall', escortClearance?: TownSiegeEscortClearance,
  lanes: readonly TownSiegeLaneSpec[] = TOWN_FOUR_GATE_SIEGE_LANES): TownSiegeRampPlacement[] {
  const plan: TownSiegeRampPlacement[] = []
  const clearances = (placement: TownSiegeRampPlacement) => placement.escortClearance
    ? [placement.clearance, placement.escortClearance] : [placement.clearance]
  const sides = new Map<string, TownSiegeLaneSpec[]>()
  for (const spec of lanes) {
    const key = `${spec.gateId}:${spec.side}`, list = sides.get(key)
    if (list) list.push(spec)
    else sides.set(key, [spec])
  }
  for (const gate of TOWN_GATES) {
    const frame = townSiegeFrame(gate.id), prefix = `${gate.id}:`
    // Both sides sample the same wall decks; each keeps its own laterals in deck order.
    const laterals = layout.decks.filter(d => d.gateId === gate.id && d.id.startsWith(prefix))
      .flatMap(d => [0, .25, .5, .75, 1].map(t => {
        const s = d.surface, x = s.startX + s.dirX * s.length * t, z = s.startZ + s.dirZ * s.length * t
        return (x - gate.x) * frame.tangent.x + (z - gate.z) * frame.tangent.z
      }))
    for (const side of [-1, 1] as const) {
      const wanted = [...sides.get(`${gate.id}:${side}`) ?? []].sort((a, b) => a.lane - b.lane)
      if (!wanted.length) continue
      const taken: number[] = []
      for (const spec of wanted) {
        const { lane, spread } = spec
        // Nearest the gate by default; a spread lane takes the legal lateral nearest its preferred distance.
        const candidates = laterals.filter(lateral => lateral * side >= TOWN_CITY.gateWidth / 2 + 10 && lateral * side <= townSiegeLaneMaxLateral(spec))
          .sort((a, b) => spread === undefined ? Math.abs(a) - Math.abs(b) : Math.abs(Math.abs(a) - spread) - Math.abs(Math.abs(b) - spread))
        let chosen: TownSiegeRampPlacement | undefined
        for (const lateral of candidates) {
          if (taken.some(other => Math.abs(other - lateral) < TOWN_SIEGE_LANE_GAP)) continue
          if (layout.ramps.some(r => r.gateId === gate.id && Math.abs((r.connection.x - gate.x) * frame.tangent.x
            + (r.connection.z - gate.z) * frame.tangent.z - lateral) < 8)) continue
          const p = placementAt(layout, gate.id, side, lane, lateral, approach, escortClearance)
          if (!p || plan.some(other => clearances(other).some(a => clearances(p).some(b => a.intersectsBox(b))))) continue
          if (obstacles.some(o => !o.walkSurface && !isPassageRail(o) && clearances(p).some(box => o.box.intersectsBox(box)))) continue
          const bridgeBox = new THREE.Box3().setFromPoints([p.dock, p.deckConnection])
            .expandByVector(new THREE.Vector3(Math.abs(frame.inward.z) * 2.5, 0, Math.abs(frame.inward.x) * 2.5))
          bridgeBox.min.y += .02; bridgeBox.max.y += 2.3
          if (obstacles.some(o => !o.walkSurface && !isPassageRail(o) && o.box.intersectsBox(bridgeBox))) continue
          chosen = p; taken.push(lateral); break
        }
        if (!chosen) throw new Error(`No legal siege ramp placement: ${townSiegeRampId(gate.id, side, lane)}`)
        plan.push(chosen)
      }
    }
  }
  // Callers index vehicles by the lane order they asked for.
  return lanes.map(spec => plan.find(p => p.id === townSiegeRampId(spec.gateId, spec.side, spec.lane))!)
}

/** Physical walk-surface contact is checked at Dock before publishing a topology edge. */
export function isTownSiegeDockConnected(layout: TownRampartLayout, bridge: WalkRampSurface, connection: THREE.Vector3): boolean {
  const endX = bridge.startX + bridge.dirX * bridge.length, endZ = bridge.startZ + bridge.dirZ * bridge.length
  if (Math.hypot(endX - connection.x, endZ - connection.z) > .02 || Math.abs(bridge.topY - connection.y) > .02) return false
  for (const side of [-bridge.halfWidth, 0, bridge.halfWidth]) {
    const x = endX + bridge.dirZ * side, z = endZ - bridge.dirX * side
    const deck = townRampartHeight(layout, x, z), top = getWalkRampHeight(bridge, x, z)
    if (deck === null || top === null || Math.abs(deck - top) > .2) return false
  }
  return true
}
