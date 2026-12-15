import type { Player } from '../../player/Player'
import type { ArrowProjectile } from '../../world/ArrowProjectile'
import type { Mount } from '../../world/Mount'
import type { NPC } from '../../world/NPC'
import { obstacleTopologyRevision } from '../../world/ObstacleTopology'
import type { ObstacleData } from '../../world/Terrain'
import {
  packDynamicArrowObstacles,
  packStaticArrowWorld,
  type ArrowBroadPhaseWorkerRequest,
  type ArrowBroadPhaseWorkerResponse,
  type SyncArrowWorldMessage,
} from './ArrowBroadPhaseKernel'

export interface TrackedShot {
  readonly arrow: ArrowProjectile
  readonly training?: boolean
}

export function isWorkerArrowBroadPhaseEnabled(): boolean {
  if (typeof Worker === 'undefined') return false
  if (typeof window !== 'undefined' && window.location?.search) {
    try {
      const params = new URLSearchParams(window.location.search)
      if (params.get('workerArrows') === '0' || params.get('workerTarget') === '0') return false
    } catch {
      // Ignore malformed query strings.
    }
  }
  return true
}

/**
 * Dedicated single-worker async broad-phase predictor for flying arrows.
 *
 * Classifies arrows at the end of `updateShots` (while the main thread renders)
 * so arrows flying safely in open air skip `projectileObstacles.query` and
 * `shotContacts.find` on the next frame with zero chance of tunneling.
 */
export class ArrowBroadPhaseWorkerClient {
  private readonly worker: Worker
  private disposed = false
  private epoch = 0
  private inFlight = false
  private inFlightEpoch = 0

  private syncedObstaclesRef: readonly ObstacleData[] | null = null
  private syncedRevision = -1

  // Transferable input buffers reclaimed from the worker.
  private arrowPosVel: Float32Array | null = null
  private arrowFlightIds: Uint32Array | null = null
  private targetXYZR: Float32Array | null = null
  private dynObstacleBounds: Float32Array | null = null
  private readonly stagingDyn = { count: 0, bounds: new Float32Array(128 * 6) }

  // Completed batch waiting for `beginFrame()`.
  private completedEpoch = 0
  private completedRevision = -1
  private completedCount = 0
  private completedClearMask: Uint8Array = new Uint8Array(0)
  private completedFlightIds: Uint32Array = new Uint32Array(0)

  // Active O(1) lookup set of guaranteed-clear arrow flight IDs for this frame.
  private readonly readyClearIds = new Set<number>()
  private readyRevision = -1

  constructor() {
    this.worker = new Worker(new URL('./arrowBroadPhase.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (event: MessageEvent<ArrowBroadPhaseWorkerResponse>) => {
      this.onResponse(event.data)
    }
    this.worker.onerror = () => {
      this.inFlight = false
      this.inFlightEpoch = 0
    }
  }

  beginFrame(obstacleRevision: number, dt: number): void {
    if (this.disposed) return
    if (this.completedEpoch > 0) {
      this.readyClearIds.clear()
      this.readyRevision = this.completedRevision
      for (let i = 0; i < this.completedCount; i++) {
        if (this.completedClearMask[i] === 1) {
          this.readyClearIds.add(this.completedFlightIds[i])
        }
      }
      this.completedEpoch = 0
      this.completedCount = 0
    }
    if (dt > 0.05 || this.readyRevision !== obstacleRevision) {
      this.readyClearIds.clear()
    }
  }

  isArrowGuaranteedClear(flightId: number): boolean {
    return this.readyClearIds.size > 0 && this.readyClearIds.has(flightId)
  }

  dispatch(
    shots: readonly TrackedShot[],
    runtimeActors: readonly NPC[],
    player: Player,
    coopPartners: readonly NPC[],
    mounts: readonly Mount[],
    obstacles: readonly ObstacleData[],
    practiceTargets: readonly { readonly x: number; readonly y: number; readonly z: number }[],
  ): void {
    if (this.disposed || this.inFlight) return
    const shotCount = shots.length
    if (shotCount < 64) return

    const obsRevision = obstacleTopologyRevision(obstacles)
    if (this.syncedObstaclesRef !== obstacles || this.syncedRevision !== obsRevision) {
      const snap = packStaticArrowWorld(obstacles, practiceTargets, obsRevision)
      const msg: SyncArrowWorldMessage = { type: 'syncWorld', snapshot: snap }
      this.worker.postMessage(msg)
      this.syncedObstaclesRef = obstacles
      this.syncedRevision = obsRevision
    }

    packDynamicArrowObstacles(obstacles, this.stagingDyn)

    const arrowPosVel = this.acquireFloat32(this.arrowPosVel, shotCount * 6)
    const arrowFlightIds = this.acquireUint32(this.arrowFlightIds, shotCount)
    this.arrowPosVel = null
    this.arrowFlightIds = null

    let arrowCount = 0
    for (let i = 0; i < shotCount; i++) {
      const s = shots[i]
      if (s.training || !s.arrow.isAlive || s.arrow.isStuck) continue
      const p = s.arrow.mesh.position
      const v = s.arrow.currentVelocity
      const base = arrowCount * 6
      arrowPosVel[base] = p.x
      arrowPosVel[base + 1] = p.y
      arrowPosVel[base + 2] = p.z
      arrowPosVel[base + 3] = v.x
      arrowPosVel[base + 4] = v.y
      arrowPosVel[base + 5] = v.z
      arrowFlightIds[arrowCount] = s.arrow.flightId
      arrowCount++
    }

    if (arrowCount < 64) {
      this.arrowPosVel = arrowPosVel
      this.arrowFlightIds = arrowFlightIds
      return
    }

    const maxTargets = 1 + coopPartners.length + runtimeActors.length + mounts.length
    const targetXYZR = this.acquireFloat32(this.targetXYZR, maxTargets * 4)
    const dynFloats = this.stagingDyn.count * 6
    const dynObstacleBounds = this.acquireFloat32(this.dynObstacleBounds, Math.max(dynFloats, 64 * 6))
    this.targetXYZR = null
    this.dynObstacleBounds = null

    let targetCount = 0
    if (!player.dead) {
      const p = player.combatPosition
      targetXYZR[0] = p.x; targetXYZR[1] = p.y; targetXYZR[2] = p.z; targetXYZR[3] = 1.0
      targetCount = 1
    }
    for (let i = 0; i < coopPartners.length; i++) {
      const npc = coopPartners[i]
      if (npc.dead) continue
      const p = npc.combatPosition
      const b = targetCount * 4
      targetXYZR[b] = p.x; targetXYZR[b + 1] = p.y; targetXYZR[b + 2] = p.z; targetXYZR[b + 3] = 1.0
      targetCount++
    }
    for (let i = 0; i < runtimeActors.length; i++) {
      const npc = runtimeActors[i]
      if (npc.dead) continue
      const p = npc.combatPosition
      const b = targetCount * 4
      targetXYZR[b] = p.x; targetXYZR[b + 1] = p.y; targetXYZR[b + 2] = p.z; targetXYZR[b + 3] = npc.isMounted ? 1.4 : 0.8
      targetCount++
    }
    for (let i = 0; i < mounts.length; i++) {
      const m = mounts[i]
      if (m.dead) continue
      const p = m.group.position
      const b = targetCount * 4
      targetXYZR[b] = p.x; targetXYZR[b + 1] = p.y; targetXYZR[b + 2] = p.z; targetXYZR[b + 3] = 1.6
      targetCount++
    }

    if (dynFloats > 0) {
      dynObstacleBounds.set(this.stagingDyn.bounds.subarray(0, dynFloats))
    }

    const nextEpoch = ++this.epoch
    this.inFlightEpoch = nextEpoch
    this.inFlight = true

    const req: ArrowBroadPhaseWorkerRequest = {
      type: 'classify',
      epoch: nextEpoch,
      obstacleRevision: obsRevision,
      arrowCount,
      targetCount,
      dynObstacleCount: this.stagingDyn.count,
      arrowPosVel,
      arrowFlightIds,
      targetXYZR,
      dynObstacleBounds,
    }

    this.worker.postMessage(req, [
      arrowPosVel.buffer,
      arrowFlightIds.buffer,
      targetXYZR.buffer,
      dynObstacleBounds.buffer,
    ])
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.worker.terminate()
    this.readyClearIds.clear()
    this.inFlight = false
    this.completedEpoch = 0
  }

  private onResponse(res: ArrowBroadPhaseWorkerResponse): void {
    if (this.disposed) return
    this.arrowPosVel = res.arrowPosVel
    this.targetXYZR = res.targetXYZR
    this.dynObstacleBounds = res.dynObstacleBounds
    this.inFlight = false

    if (res.epoch !== this.inFlightEpoch) {
      this.arrowFlightIds = res.arrowFlightIds
      return
    }

    const prevFlightIds = this.completedFlightIds
    this.completedEpoch = res.epoch
    this.completedRevision = res.obstacleRevision
    this.completedCount = res.arrowCount
    this.completedClearMask = res.clearMask
    this.completedFlightIds = res.arrowFlightIds

    if (prevFlightIds.length > 0) {
      this.arrowFlightIds = prevFlightIds
    }
  }

  private acquireFloat32(existing: Float32Array | null, len: number): Float32Array {
    if (existing && existing.length >= len) return existing
    return new Float32Array(Math.max(len, 512))
  }

  private acquireUint32(existing: Uint32Array | null, len: number): Uint32Array {
    if (existing && existing.length >= len) return existing
    return new Uint32Array(Math.max(len, 256))
  }
}
