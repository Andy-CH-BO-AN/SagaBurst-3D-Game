import { TOWN_CITY, TOWN_GATES, type TownGateId } from '../../town/TownLayout'
import type { StaticObstacleSnapshot } from './ObstacleSnapshot'
import type { SharedTargetBuffers } from './SharedBattleBuffers'

/** No hostile target exists for this actor in the snapshot. */
export const TARGET_RESULT_NONE = -1
/** Actor must fall back to the main-thread exact target search. */
export const TARGET_RESULT_FALLBACK = -2

/** Precomputed ballistic LOS result for an archer's current target. */
export const SightState = {
  UNKNOWN: 0,
  CLEAR: 1,
  BLOCKED: 2,
} as const

/** Matches `TownFourGateSiege.LOCAL_INTERCEPT_RANGE` and `NPC.PRIORITY_SEARCH_MARGIN`. */
export const WORKER_LOCAL_INTERCEPT_RANGE = 64
export const WORKER_PRIORITY_SEARCH_MARGIN = 1
export const WORKER_CROSS_SECTOR_OVERLAP_RANGE = 20
export const WORKER_GRID_CELL_SIZE = 8
/** Matches `ReversibleWeaponMode.RANGED_ATTACK_MIN`. */
export const WORKER_RANGED_ATTACK_MIN = 6
/** Matches `NPC.NPC_SEPARATION_RADIUS`. */
export const WORKER_SEPARATION_RADIUS = 1.2

export const ActorFlag = {
  ALIVE: 1 << 0,
  FACTION_ENEMY: 1 << 1,
  FLYING: 1 << 2,
  ELEVATED_OR_FLYING: 1 << 3,
  RANGED: 1 << 4,
  ELEVATED_TOWN: 1 << 5,
  GROUND_HEIGHT: 1 << 6,
  OUTSIDE_CITY: 1 << 7,
  HAS_PRIORITY: 1 << 8,
  QUERY_TARGET: 1 << 9,
  RAMPART_GARRISON: 1 << 10,
  QUERY_NEAREST_HOSTILE: 1 << 11,
  MOUNTED_HIGH: 1 << 12,
  HOLDS_RAMPART_FIRE: 1 << 13,
  /** Mounted melee rider choosing whom to charge (`findCavalryChargeTarget`). */
  QUERY_CHARGE: 1 << 14,
  /** That rider is still riding through, so nobody behind him counts. */
  PASSTHROUGH: 1 << 15,
  /** Flying rider choosing whom to hunt (`NPC._findEagleTarget`). */
  QUERY_EAGLE: 1 << 16,
  AIRBORNE: 1 << 17,
} as const

export const GATE_INDEX_NONE = 0x0f

export function gateIdToIndex(gateId: TownGateId | null | undefined): number {
  if (!gateId) return GATE_INDEX_NONE
  for (let i = 0; i < TOWN_GATES.length; i++) {
    if (TOWN_GATES[i].id === gateId) return i
  }
  return GATE_INDEX_NONE
}

/** Nearest authored gate index (0..3), mirroring `TownFourGateSiege.placeOf`. */
export function nearestGateIndex(x: number, z: number): number {
  let bestIndex = 0
  let bestDistSq = Infinity
  for (let i = 0; i < TOWN_GATES.length; i++) {
    const dx = x - TOWN_GATES[i].x
    const dz = z - TOWN_GATES[i].z
    const dSq = dx * dx + dz * dz
    if (dSq < bestDistSq) {
      bestDistSq = dSq
      bestIndex = i
    }
  }
  return bestIndex
}

export function isOutsideTownCity(x: number, z: number): boolean {
  return x <= TOWN_CITY.minX || x >= TOWN_CITY.maxX || z <= TOWN_CITY.minZ || z >= TOWN_CITY.maxZ
}

export function packSectorAndGate(nearestSector: number, assignedGate: number): number {
  return (nearestSector & 0x0f) | ((assignedGate & 0x0f) << 4)
}

export function unpackNearestSector(packed: number): number {
  return packed & 0x0f
}

export function unpackAssignedGate(packed: number): number {
  return (packed >> 4) & 0x0f
}

export interface SyncObstaclesWorkerMessage {
  readonly type: 'syncObstacles'
  readonly snapshot: StaticObstacleSnapshot
}

export interface TargetSearchWorkerRequest {
  readonly type: 'solve'
  readonly epoch: number
  readonly workerIndex: number
  readonly count: number
  readonly startIndex: number
  readonly endIndex: number
  readonly gateBreachedMask: number
  readonly obstacleRevision: number
  readonly dynObstacleCount: number
  readonly posXYZ: Float32Array
  readonly flags: Uint32Array
  readonly sectorAndGate: Uint8Array
  /** Alert range for a rampart guard, heading for `QUERY_CHARGE`, search range for `QUERY_EAGLE`. */
  readonly queryValue: Float32Array
  readonly currentTargetIdx: Int32Array
  readonly rangedSpeed: Float32Array
  readonly rangedMaxDist: Float32Array
  readonly dynBounds: Float32Array
  readonly dynSubBoxStart: Int32Array
  readonly dynSubBoxCount: Int32Array
  readonly dynSubBoxes: Float32Array
  readonly dynMatrixIndex: Int32Array
  readonly dynMatrices: Float32Array
}

export interface InitSharedTargetBuffersMessage {
  readonly type: 'initShared'
  readonly buffers: SharedTargetBuffers
}

export interface SolveSharedTargetRequest {
  readonly type: 'solveShared'
  readonly epoch: number
  readonly workerIndex: number
  readonly count: number
  readonly startIndex: number
  readonly endIndex: number
  readonly gateBreachedMask: number
  readonly obstacleRevision: number
  readonly dynObstacleCount: number
}

export type TargetSearchWorkerMessage =
  | SyncObstaclesWorkerMessage
  | InitSharedTargetBuffersMessage
  | SolveSharedTargetRequest
  | TargetSearchWorkerRequest

export interface SharedTargetWorkerResponse {
  readonly shared: true
  readonly epoch: number
  readonly workerIndex: number
  readonly startIndex: number
  readonly endIndex: number
}

export interface TargetSearchWorkerResponse {
  readonly shared?: false
  readonly epoch: number
  readonly workerIndex: number
  readonly startIndex: number
  readonly endIndex: number
  readonly targetIndices: Int32Array
  readonly nearestHostileDistSq: Float32Array
  /** Per-actor ballistic LOS state for `currentTargetIdx` (`SightState`). */
  readonly currentTargetSight: Uint8Array
  /** Precomputed nearest unobstructed hostile index for ranged units whose target is blocked. */
  readonly visibleRangedTargets: Int32Array
  /** Precomputed Boids horizontal separation vector (2 floats per actor: sepX, sepZ). */
  readonly separationXZ: Float32Array
  /** Input buffers returned for zero-GC transfer reuse on the main thread. */
  readonly posXYZ: Float32Array
  readonly flags: Uint32Array
  readonly sectorAndGate: Uint8Array
  readonly queryValue: Float32Array
  readonly currentTargetIdx: Int32Array
  readonly rangedSpeed: Float32Array
  readonly rangedMaxDist: Float32Array
  readonly dynBounds: Float32Array
  readonly dynSubBoxStart: Int32Array
  readonly dynSubBoxCount: Int32Array
  readonly dynSubBoxes: Float32Array
  readonly dynMatrixIndex: Int32Array
  readonly dynMatrices: Float32Array
}

export type TargetSearchWorkerReply = TargetSearchWorkerResponse | SharedTargetWorkerResponse
