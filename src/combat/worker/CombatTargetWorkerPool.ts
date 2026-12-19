import { Faction } from '../CombatFaction'
import { isEligibleMeleeCavalry } from '../../movement/ContinuousCavalryCharge'
import { isElevatedSiegeOrFlyingTarget } from '../../navigation/PursuitPolicy'
import type { NavigationWorld } from '../../navigation/NavigationWorld'
import { obstacleTopologyRevision } from '../../world/ObstacleTopology'
import { getTerrainHeight, type ObstacleData } from '../../world/Terrain'
import type { NPC } from '../../world/NPC'
import {
  packDynamicObstacles,
  packStaticObstacles,
  type DynamicObstaclePack,
} from './ObstacleSnapshot'
import {
  createSharedTargetBuffers,
  isSharedArrayBufferAvailable,
  type SharedTargetBuffers,
} from './SharedBattleBuffers'
import {
  ActorFlag,
  SightState,
  TARGET_RESULT_FALLBACK,
  TARGET_RESULT_NONE,
  gateIdToIndex,
  isOutsideTownCity,
  nearestGateIndex,
  packSectorAndGate,
  type InitSharedTargetBuffersMessage,
  type SolveSharedTargetRequest,
  type SyncObstaclesWorkerMessage,
  type TargetSearchWorkerReply,
  type TargetSearchWorkerRequest,
} from './TargetSearchProtocol'

export interface WorkerTargetLookup {
  readonly hit: boolean
  readonly npc: NPC | null
}

interface ActorTerrainCache {
  x: number
  y: number
  z: number
  terrainFlags: number
  sector: number
}

interface WorkerSlot {
  readonly worker: Worker
  posXYZ: Float32Array | null
  flags: Uint32Array | null
  sectorAndGate: Uint8Array | null
  queryValue: Float32Array | null
  currentTargetIdx: Int32Array | null
  rangedSpeed: Float32Array | null
  rangedMaxDist: Float32Array | null
  dynBounds: Float32Array | null
  dynSubBoxStart: Int32Array | null
  dynSubBoxCount: Int32Array | null
  dynSubBoxes: Float32Array | null
  dynMatrixIndex: Int32Array | null
  dynMatrices: Float32Array | null
}

const MISS_LOOKUP: WorkerTargetLookup = { hit: false, npc: null }

export function isWorkerTargetSearchEnabled(): boolean {
  if (typeof Worker === 'undefined') return false
  if (typeof window !== 'undefined' && window.location?.search) {
    try {
      const params = new URLSearchParams(window.location.search)
      if (params.get('workerTarget') === '0') return false
    } catch {
      // Ignore malformed query strings.
    }
  }
  return true
}

function defaultWorkerCount(): number {
  const cores = typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
    ? navigator.hardwareConcurrency
    : 4
  return Math.max(2, Math.min(4, cores - 1))
}

/**
 * Non-blocking Web Worker pool for four-gate batch target acquisition and ballistic ranged LOS.
 *
 * Uses Transferable TypedArrays (no SharedArrayBuffer) and overlaps worker
 * computation with the main thread's collision/projectile/render phases so
 * the next frame consumes ready results with zero wait.
 */
export class CombatTargetWorkerPool {
  private readonly slots: WorkerSlot[] = []
  private readonly useShared = isSharedArrayBufferAvailable()
  private shared: SharedTargetBuffers | null = null
  private disposed = false
  private epoch = 0

  // Per-actor cached terrain/sector flags to skip recomputing stationary units on the main thread.
  private readonly terrainCache = new WeakMap<NPC, ActorTerrainCache>()
  private readonly actorIndexMap = new Map<NPC, number>()

  // Synced static obstacle topology tracking.
  private syncedObstaclesRef: readonly ObstacleData[] | null = null
  private syncedObstacleRevision = -1
  private readonly stagingDynamic: DynamicObstaclePack = {
    count: 0,
    subBoxTotal: 0,
    matrixTotal: 0,
    bounds: new Float32Array(256 * 6),
    subBoxStart: new Int32Array(256),
    subBoxCount: new Int32Array(256),
    subBoxes: new Float32Array(256 * 6),
    matrixIndex: new Int32Array(256),
    matrices: new Float32Array(256 * 16),
  }

  // Staging buffers on main thread (copied into per-worker transferable buffers).
  private stagingCapacity = 0
  private stagingPosXYZ = new Float32Array(0)
  private stagingFlags = new Uint32Array(0)
  private stagingSectorAndGate = new Uint8Array(0)
  private stagingQueryValue = new Float32Array(0)
  private stagingCurrentTargetIdx = new Int32Array(0)
  private stagingRangedSpeed = new Float32Array(0)
  private stagingRangedMaxDist = new Float32Array(0)

  // In-flight batch state.
  private inFlightEpoch = 0
  private inFlightRemaining = 0
  private inFlightCount = 0
  private inFlightActors: NPC[] = []
  private inFlightCurrentTargets: (NPC | null)[] = []
  private inFlightTargets = new Int32Array(0)
  private inFlightNearestDistSq = new Float32Array(0)
  private inFlightCurrentSight = new Uint8Array(0)
  private inFlightVisibleRanged = new Int32Array(0)
  private inFlightSeparationXZ = new Float32Array(0)
  private inFlightGateBreachedMask = -1
  private inFlightObstacleRevision = -1

  // Completed batch waiting to be promoted at next `beginFrame()`.
  private completedEpoch = 0
  private completedCount = 0
  private completedActors: NPC[] = []
  private completedCurrentTargets: (NPC | null)[] = []
  private completedTargets = new Int32Array(0)
  private completedNearestDistSq = new Float32Array(0)
  private completedCurrentSight = new Uint8Array(0)
  private completedVisibleRanged = new Int32Array(0)
  private completedSeparationXZ = new Float32Array(0)
  private completedGateBreachedMask = -1
  private completedObstacleRevision = -1

  // Active read-only results for the current frame.
  private readyCount = 0
  private readyActors: NPC[] = []
  private readyCurrentTargets: (NPC | null)[] = []
  private readyTargets = new Int32Array(0)
  private readyNearestDistSq = new Float32Array(0)
  private readyCurrentSight = new Uint8Array(0)
  private readyVisibleRanged = new Int32Array(0)
  private readySeparationXZ = new Float32Array(0)
  private readyGateBreachedMask = -1
  private readyObstacleRevision = -1

  private readonly lookupResult: { hit: boolean; npc: NPC | null } = { hit: false, npc: null }
  private readonly visibleLookupResult: { hit: boolean; npc: NPC | null } = { hit: false, npc: null }
  private readonly sepLookupResult: { hit: boolean; x: number; z: number } = { hit: false, x: 0, z: 0 }

  constructor(workerCount: number = defaultWorkerCount()) {
    const count = Math.max(1, Math.min(4, Math.floor(workerCount)))
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL('./targetSearch.worker.ts', import.meta.url), { type: 'module' })
      const slot: WorkerSlot = {
        worker,
        posXYZ: null,
        flags: null,
        sectorAndGate: null,
        queryValue: null,
        currentTargetIdx: null,
        rangedSpeed: null,
        rangedMaxDist: null,
        dynBounds: null,
        dynSubBoxStart: null,
        dynSubBoxCount: null,
        dynSubBoxes: null,
        dynMatrixIndex: null,
        dynMatrices: null,
      }
      worker.onmessage = (event: MessageEvent<TargetSearchWorkerReply>) => {
        this.onWorkerResponse(event.data)
      }
      worker.onerror = () => {
        this.inFlightRemaining = 0
        this.inFlightEpoch = 0
      }
      this.slots.push(slot)
    }
  }

  get isUsingSharedMemory(): boolean {
    return this.useShared
  }

  /** Promotes any completed worker batch so the upcoming actor loop can read it in O(1). */
  beginFrame(gateBreachedMask: number, obstacleRevision: number): void {
    if (this.disposed) return
    if (this.completedEpoch > 0) {
      const prevActors = this.readyActors
      const prevCurTargets = this.readyCurrentTargets
      const prevTargets = this.readyTargets
      const prevNearest = this.readyNearestDistSq
      const prevSight = this.readyCurrentSight
      const prevVisible = this.readyVisibleRanged
      const prevSep = this.readySeparationXZ

      this.readyCount = this.completedCount
      this.readyActors = this.completedActors
      this.readyCurrentTargets = this.completedCurrentTargets
      this.readyTargets = this.completedTargets
      this.readyNearestDistSq = this.completedNearestDistSq
      this.readyCurrentSight = this.completedCurrentSight
      this.readyVisibleRanged = this.completedVisibleRanged
      this.readySeparationXZ = this.completedSeparationXZ
      this.readyGateBreachedMask = this.completedGateBreachedMask
      this.readyObstacleRevision = this.completedObstacleRevision

      this.completedCount = 0
      this.completedEpoch = 0
      this.completedActors = prevActors
      this.completedCurrentTargets = prevCurTargets
      this.completedTargets = prevTargets
      this.completedNearestDistSq = prevNearest
      this.completedCurrentSight = prevSight
      this.completedVisibleRanged = prevVisible
      this.completedSeparationXZ = prevSep
    }

    if (this.readyCount > 0 && (this.readyGateBreachedMask !== gateBreachedMask || this.readyObstacleRevision !== obstacleRevision)) {
      this.readyCount = 0
    }
  }

  lookupTarget(actorIndex: number, actor: NPC): WorkerTargetLookup {
    if (actorIndex < 0 || actorIndex >= this.readyCount) return MISS_LOOKUP
    if (this.readyActors[actorIndex] !== actor) return MISS_LOOKUP
    const targetIdx = this.readyTargets[actorIndex]
    if (targetIdx === TARGET_RESULT_FALLBACK) return MISS_LOOKUP
    if (targetIdx === TARGET_RESULT_NONE) {
      this.lookupResult.hit = true
      this.lookupResult.npc = null
      return this.lookupResult
    }
    if (targetIdx < 0 || targetIdx >= this.readyCount) return MISS_LOOKUP
    const targetNpc = this.readyActors[targetIdx]
    if (!targetNpc || targetNpc.dead) return MISS_LOOKUP
    this.lookupResult.hit = true
    this.lookupResult.npc = targetNpc
    return this.lookupResult
  }

  /**
   * O(1) lookup for precomputed ballistic LOS against `actor`'s current NPC target.
   * Returns `SightState.CLEAR` (1), `SightState.BLOCKED` (2), or `SightState.UNKNOWN` (0).
   */
  lookupCurrentTargetSight(actorIndex: number, actor: NPC): { target: NPC | null; state: number } {
    if (actorIndex < 0 || actorIndex >= this.readyCount) return { target: null, state: SightState.UNKNOWN }
    if (this.readyActors[actorIndex] !== actor) return { target: null, state: SightState.UNKNOWN }
    const state = this.readyCurrentSight[actorIndex]
    if (state === SightState.UNKNOWN) return { target: null, state: SightState.UNKNOWN }
    const target = this.readyCurrentTargets[actorIndex] ?? null
    if (!target || target.dead) return { target: null, state: SightState.UNKNOWN }
    return { target, state }
  }

  /** O(1) lookup for the nearest unobstructed hostile target for a ranged unit. */
  lookupVisibleRangedTarget(actorIndex: number, actor: NPC): WorkerTargetLookup {
    if (actorIndex < 0 || actorIndex >= this.readyCount) return MISS_LOOKUP
    if (this.readyActors[actorIndex] !== actor) return MISS_LOOKUP
    const visIdx = this.readyVisibleRanged[actorIndex]
    if (visIdx === TARGET_RESULT_FALLBACK) return MISS_LOOKUP
    if (visIdx === TARGET_RESULT_NONE) {
      this.visibleLookupResult.hit = true
      this.visibleLookupResult.npc = null
      return this.visibleLookupResult
    }
    if (visIdx < 0 || visIdx >= this.readyCount) return MISS_LOOKUP
    const targetNpc = this.readyActors[visIdx]
    if (!targetNpc || targetNpc.dead) return MISS_LOOKUP
    this.visibleLookupResult.hit = true
    this.visibleLookupResult.npc = targetNpc
    return this.visibleLookupResult
  }

  lookupNearestHostileDistSq(actorIndex: number, actor: NPC): number | null {
    if (actorIndex < 0 || actorIndex >= this.readyCount) return null
    if (this.readyActors[actorIndex] !== actor) return null
    const dSq = this.readyNearestDistSq[actorIndex]
    return Number.isNaN(dSq) ? null : dSq
  }

  /** O(1) lookup for precomputed Boids horizontal separation vector `(x, z)`. */
  lookupSeparation(actorIndex: number, actor: NPC): { readonly hit: boolean; readonly x: number; readonly z: number } {
    if (actorIndex < 0 || actorIndex >= this.readyCount || this.readyActors[actorIndex] !== actor) {
      this.sepLookupResult.hit = false
      return this.sepLookupResult
    }
    this.sepLookupResult.hit = true
    this.sepLookupResult.x = this.readySeparationXZ[actorIndex * 2]
    this.sepLookupResult.z = this.readySeparationXZ[actorIndex * 2 + 1]
    return this.sepLookupResult
  }

  /**
   * Packs the live actor snapshot (plus obstacle delta) and dispatches slices to all workers.
   */
  dispatch(
    actors: readonly NPC[],
    gateBreachedMask: number,
    navigation: NavigationWorld,
    obstacles: readonly ObstacleData[],
  ): void {
    if (this.disposed || this.slots.length === 0) return
    if (this.inFlightRemaining > 0) return
    const count = actors.length
    if (count < 64) return

    const obsRevision = obstacleTopologyRevision(obstacles)
    if (this.syncedObstaclesRef !== obstacles || this.syncedObstacleRevision !== obsRevision) {
      const staticSnap = packStaticObstacles(obstacles, obsRevision)
      for (let w = 0; w < this.slots.length; w++) {
        const msg: SyncObstaclesWorkerMessage = { type: 'syncObstacles', snapshot: staticSnap }
        this.slots[w].worker.postMessage(msg)
      }
      this.syncedObstaclesRef = obstacles
      this.syncedObstacleRevision = obsRevision
    }

    packDynamicObstacles(obstacles, this.stagingDynamic)
    const dynCount = this.stagingDynamic.count
    const effectiveObsRev = obsRevision

    this.ensureCapacity(count)

    let posXYZ: Float32Array
    let flags: Uint32Array
    let sectorAndGate: Uint8Array
    let queryValue: Float32Array
    let currentTargetIdx: Int32Array
    let rangedSpeed: Float32Array
    let rangedMaxDist: Float32Array

    if (this.useShared) {
      const buf = this.ensureSharedCapacity(
        count,
        dynCount,
        this.stagingDynamic.subBoxTotal,
        this.stagingDynamic.matrixTotal,
      )
      posXYZ = buf.posXYZ
      flags = buf.flags
      sectorAndGate = buf.sectorAndGate
      queryValue = buf.queryValue
      currentTargetIdx = buf.currentTargetIdx
      rangedSpeed = buf.rangedSpeed
      rangedMaxDist = buf.rangedMaxDist
    } else {
      posXYZ = this.stagingPosXYZ
      flags = this.stagingFlags
      sectorAndGate = this.stagingSectorAndGate
      queryValue = this.stagingQueryValue
      currentTargetIdx = this.stagingCurrentTargetIdx
      rangedSpeed = this.stagingRangedSpeed
      rangedMaxDist = this.stagingRangedMaxDist
    }
    const townNav = navigation.townNav

    const indexMap = this.actorIndexMap
    indexMap.clear()
    this.inFlightActors.length = count
    this.inFlightCurrentTargets.length = count

    for (let i = 0; i < count; i++) {
      const actor = actors[i]
      this.inFlightActors[i] = actor
      if (!actor.dead) indexMap.set(actor, i)
    }

    for (let i = 0; i < count; i++) {
      const actor = actors[i]
      if (actor.dead) {
        flags[i] = 0
        currentTargetIdx[i] = -1
        this.inFlightCurrentTargets[i] = null
        continue
      }

      const p = actor.combatPosition
      const base = i * 3
      posXYZ[base] = p.x
      posXYZ[base + 1] = p.y
      posXYZ[base + 2] = p.z

      // Reuse terrain/sector flags whenever the actor has not moved since the last dispatch.
      let cached = this.terrainCache.get(actor)
      if (!cached || cached.x !== p.x || cached.y !== p.y || cached.z !== p.z) {
        let tf = 0
        if (townNav?.isElevated(p)) tf |= ActorFlag.ELEVATED_TOWN
        if (Math.abs(p.y - getTerrainHeight(p.x, p.z)) < 1.1) tf |= ActorFlag.GROUND_HEIGHT
        if (isOutsideTownCity(p.x, p.z)) tf |= ActorFlag.OUTSIDE_CITY
        const sector = nearestGateIndex(p.x, p.z)
        if (!cached) {
          cached = { x: p.x, y: p.y, z: p.z, terrainFlags: tf, sector }
          this.terrainCache.set(actor, cached)
        } else {
          cached.x = p.x; cached.y = p.y; cached.z = p.z
          cached.terrainFlags = tf; cached.sector = sector
        }
      }

      let f = ActorFlag.ALIVE | cached.terrainFlags
      // combat-faction: packs the actor's side for the worker; it decides no hostility here.
      if (actor.faction === Faction.ENEMY) f |= ActorFlag.FACTION_ENEMY
      const isFlying = Boolean(actor.mount?.isFlyingMount)
      if (isFlying) f |= ActorFlag.FLYING
      if (isElevatedSiegeOrFlyingTarget(actor)) f |= ActorFlag.ELEVATED_OR_FLYING
      const isRanged = actor.hasActiveRangedWeapon
      if (isRanged) {
        f |= ActorFlag.RANGED
        rangedSpeed[i] = actor.rangedProjectileSpeed
        rangedMaxDist[i] = actor.maxRangedAttackDistance
        if (actor.isMountedTownRampartGarrisonEnabled && actor.isMounted) f |= ActorFlag.MOUNTED_HIGH
        if (actor.holdsRampartFirePosition) f |= ActorFlag.HOLDS_RAMPART_FIRE
        const curTarget = actor.cachedTargetNpc
        if (curTarget && !curTarget.dead) {
          const tIdx = indexMap.get(curTarget)
          currentTargetIdx[i] = tIdx !== undefined ? tIdx : -1
          this.inFlightCurrentTargets[i] = tIdx !== undefined ? curTarget : null
        } else {
          currentTargetIdx[i] = -1
          this.inFlightCurrentTargets[i] = null
        }
      } else {
        const curTarget = actor.cachedTargetNpc
        const tIdx = curTarget && !curTarget.dead ? indexMap.get(curTarget) : undefined
        currentTargetIdx[i] = tIdx !== undefined ? tIdx : -1
        this.inFlightCurrentTargets[i] = null
      }

      const hasPriority = Boolean(actor.combatTargetPriority)
      if (hasPriority) f |= ActorFlag.HAS_PRIORITY

      const isRampart = actor.isTownRampartGarrisonActive
      if (isRampart) {
        f |= ActorFlag.RAMPART_GARRISON
        queryValue[i] = actor.alertRange
      }

      const eligibleCavalry = isEligibleMeleeCavalry(
        actor.isMounted,
        actor.mount,
        isRanged,
        actor.tacticalOrder,
        actor.hasSiegeObstacle,
        actor.holdsRampartPosition,
      )
      if (!actor.hasMissionCombatTargetOverride && !isFlying && !eligibleCavalry) {
        f |= ActorFlag.QUERY_TARGET
      }
      if (isFlying) {
        if (actor.mount!.isAirborne) f |= ActorFlag.AIRBORNE
        if (!actor.hasMissionCombatTargetOverride) {
          f |= ActorFlag.QUERY_EAGLE
          queryValue[i] = actor.eagleSearchRange
        }
      } else {
        f |= ActorFlag.QUERY_NEAREST_HOSTILE
        if (eligibleCavalry && !hasPriority && !isRampart && !actor.hasMissionCombatTargetOverride) {
          f |= ActorFlag.QUERY_CHARGE
          if (actor.ridesThrough) f |= ActorFlag.PASSTHROUGH
          queryValue[i] = actor.mount!.group.rotation.y
        }
      }

      flags[i] = f
      sectorAndGate[i] = packSectorAndGate(
        cached.sector,
        hasPriority ? gateIdToIndex(actor.townSiegeGateId) : 0x0f,
      )
    }

    const nextEpoch = ++this.epoch
    this.inFlightEpoch = nextEpoch
    this.inFlightCount = count
    this.inFlightGateBreachedMask = gateBreachedMask
    this.inFlightObstacleRevision = effectiveObsRev

    const workerCount = this.slots.length
    const chunkSize = Math.ceil(count / workerCount)
    const dynFloats = dynCount * 6
    const dynSubFloats = this.stagingDynamic.subBoxTotal * 6
    const dynMatFloats = this.stagingDynamic.matrixTotal * 16
    let dispatched = 0

    if (this.useShared && this.shared) {
      const buf = this.shared
      if (dynCount > 0) {
        buf.dynBounds.set(this.stagingDynamic.bounds.subarray(0, dynFloats))
        buf.dynSubBoxStart.set(this.stagingDynamic.subBoxStart.subarray(0, dynCount))
        buf.dynSubBoxCount.set(this.stagingDynamic.subBoxCount.subarray(0, dynCount))
        buf.dynMatrixIndex.set(this.stagingDynamic.matrixIndex.subarray(0, dynCount))
        if (dynSubFloats > 0) buf.dynSubBoxes.set(this.stagingDynamic.subBoxes.subarray(0, dynSubFloats))
        if (dynMatFloats > 0) buf.dynMatrices.set(this.stagingDynamic.matrices.subarray(0, dynMatFloats))
      }
      for (let w = 0; w < workerCount; w++) {
        const startIndex = w * chunkSize
        const endIndex = Math.min(count, startIndex + chunkSize)
        if (startIndex >= endIndex) continue
        const req: SolveSharedTargetRequest = {
          type: 'solveShared',
          epoch: nextEpoch,
          workerIndex: w,
          count,
          startIndex,
          endIndex,
          gateBreachedMask,
          obstacleRevision: effectiveObsRev,
          dynObstacleCount: dynCount,
        }
        this.slots[w].worker.postMessage(req)
        dispatched++
      }
      this.inFlightRemaining = dispatched
      return
    }

    for (let w = 0; w < workerCount; w++) {
      const startIndex = w * chunkSize
      const endIndex = Math.min(count, startIndex + chunkSize)
      if (startIndex >= endIndex) continue

      const slot = this.slots[w]
      const wPos = this.acquireFloat32(slot.posXYZ, count * 3)
      const wFlags = this.acquireUint32(slot.flags, count)
      const wSector = this.acquireUint8(slot.sectorAndGate, count)
      const wQueryValue = this.acquireFloat32(slot.queryValue, count)
      const wCurTarget = this.acquireInt32(slot.currentTargetIdx, count)
      const wSpeed = this.acquireFloat32(slot.rangedSpeed, count)
      const wMaxDist = this.acquireFloat32(slot.rangedMaxDist, count)
      const wDynBounds = this.acquireFloat32(slot.dynBounds, Math.max(dynFloats, 64 * 6))
      const wDynSubStart = this.acquireInt32(slot.dynSubBoxStart, Math.max(dynCount, 64))
      const wDynSubCount = this.acquireInt32(slot.dynSubBoxCount, Math.max(dynCount, 64))
      const wDynSubBoxes = this.acquireFloat32(slot.dynSubBoxes, Math.max(dynSubFloats, 64 * 6))
      const wDynMatIdx = this.acquireInt32(slot.dynMatrixIndex, Math.max(dynCount, 64))
      const wDynMatrices = this.acquireFloat32(slot.dynMatrices, Math.max(dynMatFloats, 64 * 16))
      slot.posXYZ = null
      slot.flags = null
      slot.sectorAndGate = null
      slot.queryValue = null
      slot.currentTargetIdx = null
      slot.rangedSpeed = null
      slot.rangedMaxDist = null
      slot.dynBounds = null
      slot.dynSubBoxStart = null
      slot.dynSubBoxCount = null
      slot.dynSubBoxes = null
      slot.dynMatrixIndex = null
      slot.dynMatrices = null

      wPos.set(posXYZ.subarray(0, count * 3))
      wFlags.set(flags.subarray(0, count))
      wSector.set(sectorAndGate.subarray(0, count))
      wQueryValue.set(queryValue.subarray(0, count))
      wCurTarget.set(currentTargetIdx.subarray(0, count))
      wSpeed.set(rangedSpeed.subarray(0, count))
      wMaxDist.set(rangedMaxDist.subarray(0, count))
      if (dynCount > 0) {
        wDynBounds.set(this.stagingDynamic.bounds.subarray(0, dynFloats))
        wDynSubStart.set(this.stagingDynamic.subBoxStart.subarray(0, dynCount))
        wDynSubCount.set(this.stagingDynamic.subBoxCount.subarray(0, dynCount))
        wDynMatIdx.set(this.stagingDynamic.matrixIndex.subarray(0, dynCount))
        if (dynSubFloats > 0) wDynSubBoxes.set(this.stagingDynamic.subBoxes.subarray(0, dynSubFloats))
        if (dynMatFloats > 0) wDynMatrices.set(this.stagingDynamic.matrices.subarray(0, dynMatFloats))
      }

      const req: TargetSearchWorkerRequest = {
        type: 'solve',
        epoch: nextEpoch,
        workerIndex: w,
        count,
        startIndex,
        endIndex,
        gateBreachedMask,
        obstacleRevision: effectiveObsRev,
        dynObstacleCount: dynCount,
        posXYZ: wPos,
        flags: wFlags,
        sectorAndGate: wSector,
        queryValue: wQueryValue,
        currentTargetIdx: wCurTarget,
        rangedSpeed: wSpeed,
        rangedMaxDist: wMaxDist,
        dynBounds: wDynBounds,
        dynSubBoxStart: wDynSubStart,
        dynSubBoxCount: wDynSubCount,
        dynSubBoxes: wDynSubBoxes,
        dynMatrixIndex: wDynMatIdx,
        dynMatrices: wDynMatrices,
      }

      slot.worker.postMessage(req, [
        wPos.buffer,
        wFlags.buffer,
        wSector.buffer,
        wQueryValue.buffer,
        wCurTarget.buffer,
        wSpeed.buffer,
        wMaxDist.buffer,
        wDynBounds.buffer,
        wDynSubStart.buffer,
        wDynSubCount.buffer,
        wDynSubBoxes.buffer,
        wDynMatIdx.buffer,
        wDynMatrices.buffer,
      ])
      dispatched++
    }

    this.inFlightRemaining = dispatched
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const slot of this.slots) {
      slot.worker.terminate()
    }
    this.slots.length = 0
    this.inFlightActors.length = 0
    this.inFlightCurrentTargets.length = 0
    this.completedActors.length = 0
    this.completedCurrentTargets.length = 0
    this.readyActors.length = 0
    this.readyCurrentTargets.length = 0
    this.actorIndexMap.clear()
    this.readyCount = 0
    this.completedCount = 0
    this.inFlightRemaining = 0
  }

  private onWorkerResponse(res: TargetSearchWorkerReply): void {
    if (this.disposed) return
    if (res.shared) {
      if (res.epoch !== this.inFlightEpoch || this.inFlightRemaining <= 0) return
      this.inFlightRemaining--
      if (this.inFlightRemaining === 0 && this.shared) {
        const count = this.inFlightCount
        this.inFlightTargets.set(this.shared.outTargetIndices.subarray(0, count))
        this.inFlightNearestDistSq.set(this.shared.outNearestHostileDistSq.subarray(0, count))
        this.inFlightCurrentSight.set(this.shared.outCurrentTargetSight.subarray(0, count))
        this.inFlightVisibleRanged.set(this.shared.outVisibleRangedTargets.subarray(0, count))
        this.inFlightSeparationXZ.set(this.shared.outSeparationXZ.subarray(0, count * 2))
        this.promoteInFlightToCompleted()
      }
      return
    }

    const slot = this.slots[res.workerIndex]
    if (slot) {
      slot.posXYZ = res.posXYZ
      slot.flags = res.flags
      slot.sectorAndGate = res.sectorAndGate
      slot.queryValue = res.queryValue
      slot.currentTargetIdx = res.currentTargetIdx
      slot.rangedSpeed = res.rangedSpeed
      slot.rangedMaxDist = res.rangedMaxDist
      slot.dynBounds = res.dynBounds
      slot.dynSubBoxStart = res.dynSubBoxStart
      slot.dynSubBoxCount = res.dynSubBoxCount
      slot.dynSubBoxes = res.dynSubBoxes
      slot.dynMatrixIndex = res.dynMatrixIndex
      slot.dynMatrices = res.dynMatrices
    }

    if (res.epoch !== this.inFlightEpoch || this.inFlightRemaining <= 0) return

    this.inFlightTargets.set(res.targetIndices, res.startIndex)
    this.inFlightNearestDistSq.set(res.nearestHostileDistSq, res.startIndex)
    this.inFlightCurrentSight.set(res.currentTargetSight, res.startIndex)
    this.inFlightVisibleRanged.set(res.visibleRangedTargets, res.startIndex)
    this.inFlightSeparationXZ.set(res.separationXZ, res.startIndex * 2)
    this.inFlightRemaining--

    if (this.inFlightRemaining === 0) {
      this.promoteInFlightToCompleted()
    }
  }

  private promoteInFlightToCompleted(): void {
    const prevActors = this.completedActors
    const prevCurTargets = this.completedCurrentTargets
    const prevTargets = this.completedTargets
    const prevNearest = this.completedNearestDistSq
    const prevSight = this.completedCurrentSight
    const prevVisible = this.completedVisibleRanged
    const prevSep = this.completedSeparationXZ

    this.completedEpoch = this.inFlightEpoch
    this.completedCount = this.inFlightCount
    this.completedGateBreachedMask = this.inFlightGateBreachedMask
    this.completedObstacleRevision = this.inFlightObstacleRevision
    this.completedActors = this.inFlightActors
    this.completedCurrentTargets = this.inFlightCurrentTargets
    this.completedTargets = this.inFlightTargets
    this.completedNearestDistSq = this.inFlightNearestDistSq
    this.completedCurrentSight = this.inFlightCurrentSight
    this.completedVisibleRanged = this.inFlightVisibleRanged
    this.completedSeparationXZ = this.inFlightSeparationXZ

    this.inFlightActors = prevActors
    this.inFlightCurrentTargets = prevCurTargets
    this.inFlightTargets = prevTargets
    this.inFlightNearestDistSq = prevNearest
    this.inFlightCurrentSight = prevSight
    this.inFlightVisibleRanged = prevVisible
    this.inFlightSeparationXZ = prevSep
  }

  private ensureSharedCapacity(
    count: number,
    dynCount: number,
    dynSubCount: number,
    dynMatCount: number,
  ): SharedTargetBuffers {
    const cur = this.shared
    if (
      cur
      && cur.capacity >= count
      && cur.dynCapacity >= dynCount
      && cur.dynSubCapacity >= dynSubCount
      && cur.dynMatCapacity >= dynMatCount
    ) {
      return cur
    }
    const nextCap = Math.max(count, (cur?.capacity ?? 0) * 2, 1024)
    const nextDyn = Math.max(dynCount, (cur?.dynCapacity ?? 0) * 2, 128)
    const nextSub = Math.max(dynSubCount, (cur?.dynSubCapacity ?? 0) * 2, 512)
    const nextMat = Math.max(dynMatCount, (cur?.dynMatCapacity ?? 0) * 2, 128)
    const buffers = createSharedTargetBuffers(nextCap, nextDyn, nextSub, nextMat)
    this.shared = buffers
    const msg: InitSharedTargetBuffersMessage = { type: 'initShared', buffers }
    for (let w = 0; w < this.slots.length; w++) {
      this.slots[w].worker.postMessage(msg)
    }
    return buffers
  }

  private ensureCapacity(count: number): void {
    if (!this.useShared && this.stagingCapacity < count) {
      const cap = Math.max(count, this.stagingCapacity * 2, 1024)
      this.stagingCapacity = cap
      this.stagingPosXYZ = new Float32Array(cap * 3)
      this.stagingFlags = new Uint32Array(cap)
      this.stagingSectorAndGate = new Uint8Array(cap)
      this.stagingQueryValue = new Float32Array(cap)
      this.stagingCurrentTargetIdx = new Int32Array(cap)
      this.stagingRangedSpeed = new Float32Array(cap)
      this.stagingRangedMaxDist = new Float32Array(cap)
    }
    if (this.inFlightTargets.length < count) {
      const cap = Math.max(count, 1024)
      this.inFlightTargets = new Int32Array(cap)
      this.inFlightNearestDistSq = new Float32Array(cap)
      this.inFlightCurrentSight = new Uint8Array(cap)
      this.inFlightVisibleRanged = new Int32Array(cap)
      this.inFlightSeparationXZ = new Float32Array(cap * 2)
    }
  }

  private acquireFloat32(existing: Float32Array | null, len: number): Float32Array {
    if (existing && existing.length >= len) return existing
    return new Float32Array(Math.max(len, 1024))
  }

  private acquireInt32(existing: Int32Array | null, len: number): Int32Array {
    if (existing && existing.length >= len) return existing
    return new Int32Array(Math.max(len, 1024))
  }

  private acquireUint32(existing: Uint32Array | null, len: number): Uint32Array {
    if (existing && existing.length >= len) return existing
    return new Uint32Array(Math.max(len, 1024))
  }

  private acquireUint8(existing: Uint8Array | null, len: number): Uint8Array {
    if (existing && existing.length >= len) return existing
    return new Uint8Array(Math.max(len, 1024))
  }
}
