import { Faction } from '../CombatFaction'
import { isEligibleMeleeCavalry } from '../../movement/ContinuousCavalryCharge'
import { isElevatedSiegeOrFlyingTarget } from '../../navigation/PursuitPolicy'
import type { NavigationWorld } from '../../navigation/NavigationWorld'
import { getTerrainHeight } from '../../world/Terrain'
import type { NPC } from '../../world/NPC'
import {
  ActorFlag,
  TARGET_RESULT_FALLBACK,
  TARGET_RESULT_NONE,
  gateIdToIndex,
  isOutsideTownCity,
  nearestGateIndex,
  packSectorAndGate,
  type TargetSearchWorkerRequest,
  type TargetSearchWorkerResponse,
} from './TargetSearchProtocol'

export interface WorkerTargetLookup {
  readonly hit: boolean
  readonly npc: NPC | null
}

interface WorkerSlot {
  readonly worker: Worker
  posXYZ: Float32Array | null
  flags: Uint32Array | null
  sectorAndGate: Uint8Array | null
  alertRange: Float32Array | null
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
 * Non-blocking Web Worker pool for four-gate batch target acquisition.
 *
 * Uses Transferable TypedArrays (no SharedArrayBuffer) and overlaps worker
 * computation with the main thread's collision/projectile/render phases so
 * the next frame consumes ready results with zero wait.
 */
export class CombatTargetWorkerPool {
  private readonly slots: WorkerSlot[] = []
  private disposed = false
  private epoch = 0

  // Staging buffers on main thread (copied into per-worker transferable buffers).
  private stagingCapacity = 0
  private stagingPosXYZ = new Float32Array(0)
  private stagingFlags = new Uint32Array(0)
  private stagingSectorAndGate = new Uint8Array(0)
  private stagingAlertRange = new Float32Array(0)

  // In-flight batch state.
  private inFlightEpoch = 0
  private inFlightRemaining = 0
  private inFlightCount = 0
  private inFlightActors: NPC[] = []
  private inFlightTargets = new Int32Array(0)
  private inFlightNearestDistSq = new Float32Array(0)

  // Completed batch waiting to be promoted at next `beginFrame()`.
  private completedEpoch = 0
  private completedCount = 0
  private completedActors: NPC[] = []
  private completedTargets = new Int32Array(0)
  private completedNearestDistSq = new Float32Array(0)

  // Active read-only results for the current frame.
  private readyCount = 0
  private readyActors: NPC[] = []
  private readyTargets = new Int32Array(0)
  private readyNearestDistSq = new Float32Array(0)
  private readyGateBreachedMask = -1
  private inFlightGateBreachedMask = -1
  private completedGateBreachedMask = -1

  private readonly lookupResult: { hit: boolean; npc: NPC | null } = { hit: false, npc: null }

  constructor(workerCount: number = defaultWorkerCount()) {
    const count = Math.max(1, Math.min(4, Math.floor(workerCount)))
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL('./targetSearch.worker.ts', import.meta.url), { type: 'module' })
      const slot: WorkerSlot = {
        worker,
        posXYZ: null,
        flags: null,
        sectorAndGate: null,
        alertRange: null,
      }
      worker.onmessage = (event: MessageEvent<TargetSearchWorkerResponse>) => {
        this.onWorkerResponse(event.data)
      }
      worker.onerror = () => {
        // Fail open: discard in-flight batch and let main thread fall back cleanly.
        this.inFlightRemaining = 0
        this.inFlightEpoch = 0
      }
      this.slots.push(slot)
    }
  }

  /** Promotes any completed worker batch so the upcoming actor loop can read it in O(1). */
  beginFrame(gateBreachedMask: number): void {
    if (this.disposed) return
    if (this.completedEpoch > 0) {
      // Swap completed -> ready without allocating.
      const prevActors = this.readyActors
      const prevTargets = this.readyTargets
      const prevNearest = this.readyNearestDistSq

      this.readyCount = this.completedCount
      this.readyActors = this.completedActors
      this.readyTargets = this.completedTargets
      this.readyNearestDistSq = this.completedNearestDistSq
      this.readyGateBreachedMask = this.completedGateBreachedMask

      this.completedCount = 0
      this.completedEpoch = 0
      this.completedActors = prevActors
      this.completedTargets = prevTargets
      this.completedNearestDistSq = prevNearest
    }

    // If a gate just breached since the snapshot was computed, invalidate priority results
    // by clearing readyCount for this single transition frame.
    if (this.readyCount > 0 && this.readyGateBreachedMask !== gateBreachedMask) {
      this.readyCount = 0
    }
  }

  /**
   * O(1) lookup for a precomputed hostile NPC target.
   * Returns `{ hit: false }` when the snapshot is missing, misaligned, or fell back.
   */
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

  /** O(1) lookup for the nearest hostile distance squared (within 64m), or `null` if unavailable. */
  lookupNearestHostileDistSq(actorIndex: number, actor: NPC): number | null {
    if (actorIndex < 0 || actorIndex >= this.readyCount) return null
    if (this.readyActors[actorIndex] !== actor) return null
    const dSq = this.readyNearestDistSq[actorIndex]
    return Number.isNaN(dSq) ? null : dSq
  }

  /**
   * Packs the live actor snapshot and dispatches slices to all workers.
   * Call right after the actor update loop so workers run in parallel with
   * collision, projectiles, scene matrix gather, and WebGL submission.
   */
  dispatch(
    actors: readonly NPC[],
    gateBreachedMask: number,
    navigation: NavigationWorld,
  ): void {
    if (this.disposed || this.slots.length === 0) return
    if (this.inFlightRemaining > 0) return // Previous batch still running; never queue up.
    const count = actors.length
    if (count < 64) return

    this.ensureCapacity(count)

    const posXYZ = this.stagingPosXYZ
    const flags = this.stagingFlags
    const sectorAndGate = this.stagingSectorAndGate
    const alertRange = this.stagingAlertRange
    const townNav = navigation.townNav

    this.inFlightActors.length = count
    for (let i = 0; i < count; i++) {
      const actor = actors[i]
      this.inFlightActors[i] = actor
      if (actor.dead) {
        flags[i] = 0
        continue
      }

      const p = actor.combatPosition
      const base = i * 3
      posXYZ[base] = p.x
      posXYZ[base + 1] = p.y
      posXYZ[base + 2] = p.z

      let f = ActorFlag.ALIVE
      if (actor.faction === Faction.ENEMY) f |= ActorFlag.FACTION_ENEMY
      const isFlying = Boolean(actor.mount?.isFlyingMount)
      if (isFlying) f |= ActorFlag.FLYING
      if (isElevatedSiegeOrFlyingTarget(actor)) f |= ActorFlag.ELEVATED_OR_FLYING
      const isRanged = actor.hasActiveRangedWeapon
      if (isRanged) f |= ActorFlag.RANGED
      if (townNav?.isElevated(p)) f |= ActorFlag.ELEVATED_TOWN
      if (Math.abs(p.y - getTerrainHeight(p.x, p.z)) < 1.1) f |= ActorFlag.GROUND_HEIGHT
      if (isOutsideTownCity(p.x, p.z)) f |= ActorFlag.OUTSIDE_CITY

      const hasPriority = Boolean(actor.combatTargetPriority)
      if (hasPriority) f |= ActorFlag.HAS_PRIORITY

      const isRampart = actor.isTownRampartGarrisonActive
      if (isRampart) {
        f |= ActorFlag.RAMPART_GARRISON
        alertRange[i] = actor.alertRange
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
      if (!isFlying) {
        f |= ActorFlag.QUERY_NEAREST_HOSTILE
      }

      flags[i] = f
      sectorAndGate[i] = packSectorAndGate(
        nearestGateIndex(p.x, p.z),
        hasPriority ? gateIdToIndex(actor.townSiegeGateId) : 0x0f,
      )
    }

    const nextEpoch = ++this.epoch
    this.inFlightEpoch = nextEpoch
    this.inFlightCount = count
    this.inFlightGateBreachedMask = gateBreachedMask

    const workerCount = this.slots.length
    const chunkSize = Math.ceil(count / workerCount)
    let dispatched = 0

    for (let w = 0; w < workerCount; w++) {
      const startIndex = w * chunkSize
      const endIndex = Math.min(count, startIndex + chunkSize)
      if (startIndex >= endIndex) continue

      const slot = this.slots[w]
      const wPos = this.acquireFloat32(slot.posXYZ, count * 3)
      const wFlags = this.acquireUint32(slot.flags, count)
      const wSector = this.acquireUint8(slot.sectorAndGate, count)
      const wAlert = this.acquireFloat32(slot.alertRange, count)
      slot.posXYZ = null
      slot.flags = null
      slot.sectorAndGate = null
      slot.alertRange = null

      wPos.set(posXYZ.subarray(0, count * 3))
      wFlags.set(flags.subarray(0, count))
      wSector.set(sectorAndGate.subarray(0, count))
      wAlert.set(alertRange.subarray(0, count))

      const req: TargetSearchWorkerRequest = {
        epoch: nextEpoch,
        workerIndex: w,
        count,
        startIndex,
        endIndex,
        gateBreachedMask,
        posXYZ: wPos,
        flags: wFlags,
        sectorAndGate: wSector,
        alertRange: wAlert,
      }

      slot.worker.postMessage(req, [
        wPos.buffer,
        wFlags.buffer,
        wSector.buffer,
        wAlert.buffer,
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
    this.completedActors.length = 0
    this.readyActors.length = 0
    this.readyCount = 0
    this.completedCount = 0
    this.inFlightRemaining = 0
  }

  private onWorkerResponse(res: TargetSearchWorkerResponse): void {
    if (this.disposed) return
    // Always reclaim returned input buffers for future frames.
    const slot = this.slots[res.workerIndex]
    if (slot) {
      slot.posXYZ = res.posXYZ
      slot.flags = res.flags
      slot.sectorAndGate = res.sectorAndGate
      slot.alertRange = res.alertRange
    }

    if (res.epoch !== this.inFlightEpoch || this.inFlightRemaining <= 0) return

    this.inFlightTargets.set(res.targetIndices, res.startIndex)
    this.inFlightNearestDistSq.set(res.nearestHostileDistSq, res.startIndex)
    this.inFlightRemaining--

    if (this.inFlightRemaining === 0) {
      // Promote inFlight -> completed (buffers swapped without allocating).
      const prevActors = this.completedActors
      const prevTargets = this.completedTargets
      const prevNearest = this.completedNearestDistSq

      this.completedEpoch = this.inFlightEpoch
      this.completedCount = this.inFlightCount
      this.completedGateBreachedMask = this.inFlightGateBreachedMask
      this.completedActors = this.inFlightActors
      this.completedTargets = this.inFlightTargets
      this.completedNearestDistSq = this.inFlightNearestDistSq

      this.inFlightActors = prevActors
      this.inFlightTargets = prevTargets
      this.inFlightNearestDistSq = prevNearest
    }
  }

  private ensureCapacity(count: number): void {
    if (this.stagingCapacity < count) {
      const cap = Math.max(count, this.stagingCapacity * 2, 1024)
      this.stagingCapacity = cap
      this.stagingPosXYZ = new Float32Array(cap * 3)
      this.stagingFlags = new Uint32Array(cap)
      this.stagingSectorAndGate = new Uint8Array(cap)
      this.stagingAlertRange = new Float32Array(cap)
    }
    if (this.inFlightTargets.length < count) {
      const cap = Math.max(count, 1024)
      this.inFlightTargets = new Int32Array(cap)
      this.inFlightNearestDistSq = new Float32Array(cap)
    }
  }

  private acquireFloat32(existing: Float32Array | null, len: number): Float32Array {
    if (existing && existing.length >= len) return existing
    return new Float32Array(Math.max(len, 1024))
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
