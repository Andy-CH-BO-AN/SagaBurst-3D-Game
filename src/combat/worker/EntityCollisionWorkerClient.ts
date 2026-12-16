import { COMBAT_BALANCE } from '../CombatBalance'
import { obstacleTopologyRevision } from '../../world/ObstacleTopology'
import { AIState, type NPC } from '../../world/NPC'
import { resolveObstacleCollision, type ObstacleData } from '../../world/Terrain'
import {
  createSharedCollisionBuffers,
  isSharedArrayBufferAvailable,
  type SharedCollisionBuffers,
} from './SharedBattleBuffers'
import {
  BodyFlag,
  packDynamicCollisionWalls,
  packStaticCollisionWalls,
  type EntityCollisionWorkerReply,
  type EntityCollisionWorkerRequest,
  type InitSharedCollisionBuffersMessage,
  type ResolveSharedCollisionRequest,
  type SyncCollisionWallsMessage,
} from './EntityCollisionKernel'

const MAX_WORKER_PUSH_METRES = 1.5
const MIN_PUSH_EPS_SQ = 1e-8

export function isWorkerCollisionEnabled(): boolean {
  if (typeof Worker === 'undefined') return false
  if (typeof window !== 'undefined' && window.location?.search) {
    try {
      const params = new URLSearchParams(window.location.search)
      if (params.get('workerCollision') === '0' || params.get('workerTarget') === '0') return false
    } catch {
      // Ignore malformed query strings.
    }
  }
  return true
}

/**
 * Dedicated single-worker async pipeline for four-gate entity-entity collision resolution.
 *
 * Applies last frame's computed horizontal push deltas (guarded by main-thread
 * `resolveObstacleCollision` so units never enter walls or leave ramps) and dispatches
 * the current frame's living bodies to run in parallel with projectiles and rendering.
 */
export class EntityCollisionWorkerClient {
  private readonly worker: Worker
  private readonly useShared = isSharedArrayBufferAvailable()
  private shared: SharedCollisionBuffers | null = null
  private disposed = false
  private epoch = 0
  private inFlight = false

  private syncedObstaclesRef: readonly ObstacleData[] | null = null
  private syncedRevision = -1

  // Transferable input buffers returned by the worker each frame.
  private posXYZ: Float32Array | null = null
  private bodyDims: Float32Array | null = null
  private bodyFlags: Uint8Array | null = null
  private formationIds: Int32Array | null = null
  private dynWallBounds: Float32Array | null = null
  private dynIsSolidWall: Uint8Array | null = null
  private readonly stagingDynWalls = { count: 0, bounds: new Float32Array(128 * 6), isSolidWall: new Uint8Array(128) }

  private inFlightEpoch = 0
  private inFlightActors: NPC[] = []
  private inFlightMounted: Uint8Array = new Uint8Array(0)
  private inFlightDeltaXZ: Float32Array = new Float32Array(0)
  private inFlightNearObstacle: Uint8Array = new Uint8Array(0)

  private completedEpoch = 0
  private completedCount = 0
  private completedActors: NPC[] = []
  private completedMounted: Uint8Array = new Uint8Array(0)
  private completedDeltaXZ: Float32Array = new Float32Array(0)
  private completedNearObstacle: Uint8Array = new Uint8Array(0)

  constructor() {
    this.worker = new Worker(new URL('./entityCollision.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (event: MessageEvent<EntityCollisionWorkerReply>) => {
      this.onResponse(event.data)
    }
    this.worker.onerror = () => {
      this.inFlight = false
      this.inFlightEpoch = 0
    }
  }

  get isUsingSharedMemory(): boolean {
    return this.useShared
  }

  /**
   * Applies any completed collision deltas from the previous frame, then dispatches
   * the current frame's bodies to the worker.
   */
  step(actors: readonly NPC[], obstacles: ObstacleData[]): void {
    if (this.disposed) return

    // 1. Apply completed deltas from previous frame (O(moved) obstacle checks).
    if (this.completedEpoch > 0) {
      const count = this.completedCount
      const refs = this.completedActors
      const mountedFlags = this.completedMounted
      const deltaXZ = this.completedDeltaXZ
      const nearObstacle = this.completedNearObstacle
      this.completedEpoch = 0
      this.completedCount = 0

      for (let i = 0; i < count; i++) {
        let dx = deltaXZ[i * 2]
        let dz = deltaXZ[i * 2 + 1]
        const distSq = dx * dx + dz * dz
        if (distSq <= MIN_PUSH_EPS_SQ) continue

        const actor = refs[i]
        if (!actor || actor.dead || actor.isFalling || actor.mount?.isFlyingMount || actor.siegeTransport) continue

        const mounted = Boolean(actor.isMounted && actor.mount && !actor.mount.dead)
        if ((mounted ? 1 : 0) !== mountedFlags[i]) continue
        const position = mounted ? actor.mount?.group?.position : actor.combatPosition
        if (!position) continue

        if (distSq > MAX_WORKER_PUSH_METRES * MAX_WORKER_PUSH_METRES) {
          const scale = MAX_WORKER_PUSH_METRES / Math.sqrt(distSq)
          dx *= scale
          dz *= scale
        }

        const prevX = position.x
        const prevZ = position.z
        position.x += dx
        position.z += dz

        if (nearObstacle[i] !== 0) {
          const mount = mounted ? actor.mount : null
          const collision = resolveObstacleCollision(
            position,
            position,
            mount?.velY ?? 0,
            mount?.onGround ?? true,
            mounted ? 1.0 : 0.5,
            mounted ? 2.6 : 2.3,
            0,
            obstacles,
            mounted ? { mountedSurfaces: true } : { walkSurfaces: true },
          )
          if (collision.recovered) mount?.applyObstacleRecovery(collision)
        }

        if (mounted && actor.group?.position) {
          actor.group.position.x += position.x - prevX
          actor.group.position.z += position.z - prevZ
        }
      }
    }

    // 2. Dispatch current frame's bodies if the worker is idle.
    if (this.inFlight || actors.length < 2) return

    const obsRevision = obstacleTopologyRevision(obstacles)
    if (this.syncedObstaclesRef !== obstacles || this.syncedRevision !== obsRevision) {
      const wallSnap = packStaticCollisionWalls(obstacles, obsRevision)
      const msg: SyncCollisionWallsMessage = { type: 'syncWalls', snapshot: wallSnap }
      this.worker.postMessage(msg)
      this.syncedObstaclesRef = obstacles
      this.syncedRevision = obsRevision
    }

    packDynamicCollisionWalls(obstacles, this.stagingDynWalls)

    const maxBodies = actors.length
    const dynFloats = this.stagingDynWalls.count * 6
    let posXYZ: Float32Array
    let bodyDims: Float32Array
    let bodyFlags: Uint8Array
    let formationIds: Int32Array
    let dynWallBounds: Float32Array
    let dynIsSolidWall: Uint8Array

    if (this.useShared) {
      const buf = this.ensureSharedCapacity(maxBodies, this.stagingDynWalls.count)
      posXYZ = buf.posXYZ
      bodyDims = buf.bodyDims
      bodyFlags = buf.bodyFlags
      formationIds = buf.formationIds
      dynWallBounds = buf.dynWallBounds
      dynIsSolidWall = buf.dynIsSolidWall
    } else {
      posXYZ = this.acquireFloat32(this.posXYZ, maxBodies * 3)
      bodyDims = this.acquireFloat32(this.bodyDims, maxBodies * 3)
      bodyFlags = this.acquireUint8(this.bodyFlags, maxBodies)
      formationIds = this.acquireInt32(this.formationIds, maxBodies)
      dynWallBounds = this.acquireFloat32(this.dynWallBounds, Math.max(dynFloats, 64 * 6))
      dynIsSolidWall = this.acquireUint8(this.dynIsSolidWall, Math.max(this.stagingDynWalls.count, 64))
      this.posXYZ = null
      this.bodyDims = null
      this.bodyFlags = null
      this.formationIds = null
      this.dynWallBounds = null
      this.dynIsSolidWall = null
    }

    if (this.inFlightMounted.length < maxBodies) {
      this.inFlightMounted = new Uint8Array(Math.max(maxBodies, 1024))
    }

    let bodyCount = 0
    for (let i = 0; i < maxBodies; i++) {
      const actor = actors[i]
      if (actor.dead || actor.isFalling || actor.mount?.isFlyingMount) continue
      const mounted = Boolean(actor.isMounted && actor.mount && !actor.mount.dead)
      const position = mounted ? actor.mount?.group?.position : actor.combatPosition
      if (!position) continue

      const pBase = bodyCount * 3
      posXYZ[pBase] = position.x
      posXYZ[pBase + 1] = position.y
      posXYZ[pBase + 2] = position.z

      if (mounted) {
        bodyDims[pBase] = 1.0
        bodyDims[pBase + 1] = 2.6
        bodyDims[pBase + 2] = (actor.mount!.movementSpeed ?? 0) > COMBAT_BALANCE.mountImpact.minSpeed ? 4.0 : 2.0
      } else {
        bodyDims[pBase] = 0.5
        bodyDims[pBase + 1] = 2.3
        bodyDims[pBase + 2] = 1.0
      }

      let bf = 0
      if (actor.siegeTransport) bf |= BodyFlag.ANCHORED
      const formation = actor.battleFormation
      if (formation) {
        bf |= BodyFlag.HAS_FORMATION
        formationIds[bodyCount] = formation.commandId
        if (actor.tacticalOrder === 'formation' && actor.currentState !== AIState.IDLE) {
          bf |= BodyFlag.FORMATION_MOVING
        }
      } else {
        formationIds[bodyCount] = -1
      }
      bodyFlags[bodyCount] = bf
      this.inFlightActors[bodyCount] = actor
      this.inFlightMounted[bodyCount] = mounted ? 1 : 0
      bodyCount++
    }
    this.inFlightActors.length = bodyCount

    if (bodyCount < 2) {
      if (!this.useShared) {
        this.posXYZ = posXYZ
        this.bodyDims = bodyDims
        this.bodyFlags = bodyFlags
        this.formationIds = formationIds
        this.dynWallBounds = dynWallBounds
        this.dynIsSolidWall = dynIsSolidWall
      }
      return
    }

    if (dynFloats > 0) {
      dynWallBounds.set(this.stagingDynWalls.bounds.subarray(0, dynFloats))
      dynIsSolidWall.set(this.stagingDynWalls.isSolidWall.subarray(0, this.stagingDynWalls.count))
    }

    const nextEpoch = ++this.epoch
    this.inFlightEpoch = nextEpoch
    this.inFlight = true

    if (this.useShared) {
      const req: ResolveSharedCollisionRequest = {
        type: 'resolveShared',
        epoch: nextEpoch,
        count: bodyCount,
        dynWallCount: this.stagingDynWalls.count,
      }
      this.worker.postMessage(req)
      return
    }

    const req: EntityCollisionWorkerRequest = {
      type: 'resolve',
      epoch: nextEpoch,
      count: bodyCount,
      dynWallCount: this.stagingDynWalls.count,
      posXYZ,
      bodyDims,
      bodyFlags,
      formationIds,
      dynWallBounds,
      dynIsSolidWall,
    }

    this.worker.postMessage(req, [
      posXYZ.buffer,
      bodyDims.buffer,
      bodyFlags.buffer,
      formationIds.buffer,
      dynWallBounds.buffer,
      dynIsSolidWall.buffer,
    ])
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.worker.terminate()
    this.inFlightActors.length = 0
    this.completedActors.length = 0
    this.inFlight = false
    this.completedEpoch = 0
    this.completedCount = 0
  }

  private onResponse(res: EntityCollisionWorkerReply): void {
    if (this.disposed) return
    if (res.shared) {
      this.inFlight = false
      if (res.epoch !== this.inFlightEpoch || !this.shared) return

      const count = res.count
      if (this.inFlightDeltaXZ.length < count * 2) {
        const cap = Math.max(count, 1024)
        this.inFlightDeltaXZ = new Float32Array(cap * 2)
        this.inFlightNearObstacle = new Uint8Array(cap)
      }
      this.inFlightDeltaXZ.set(this.shared.outDeltaXZ.subarray(0, count * 2))
      this.inFlightNearObstacle.set(this.shared.outNearObstacle.subarray(0, count))

      const prevActors = this.completedActors
      const prevMounted = this.completedMounted
      const prevDelta = this.completedDeltaXZ
      const prevNear = this.completedNearObstacle

      this.completedEpoch = res.epoch
      this.completedCount = count
      this.completedActors = this.inFlightActors
      this.completedMounted = this.inFlightMounted
      this.completedDeltaXZ = this.inFlightDeltaXZ
      this.completedNearObstacle = this.inFlightNearObstacle

      this.inFlightActors = prevActors
      this.inFlightMounted = prevMounted
      this.inFlightDeltaXZ = prevDelta
      this.inFlightNearObstacle = prevNear
      return
    }

    this.posXYZ = res.posXYZ
    this.bodyDims = res.bodyDims
    this.bodyFlags = res.bodyFlags
    this.formationIds = res.formationIds
    this.dynWallBounds = res.dynWallBounds
    this.dynIsSolidWall = res.dynIsSolidWall
    this.inFlight = false

    if (res.epoch !== this.inFlightEpoch) return

    const prevActors = this.completedActors
    const prevMounted = this.completedMounted

    this.completedEpoch = res.epoch
    this.completedCount = res.count
    this.completedActors = this.inFlightActors
    this.completedMounted = this.inFlightMounted
    this.completedDeltaXZ = res.deltaXZ
    this.completedNearObstacle = res.nearObstacle

    this.inFlightActors = prevActors
    this.inFlightMounted = prevMounted
  }

  private ensureSharedCapacity(maxBodies: number, dynWallCount: number): SharedCollisionBuffers {
    const cur = this.shared
    if (cur && cur.capacity >= maxBodies && cur.dynWallCapacity >= dynWallCount) {
      return cur
    }
    const nextCap = Math.max(maxBodies, (cur?.capacity ?? 0) * 2, 1024)
    const nextDyn = Math.max(dynWallCount, (cur?.dynWallCapacity ?? 0) * 2, 256)
    const buffers = createSharedCollisionBuffers(nextCap, nextDyn)
    this.shared = buffers
    const msg: InitSharedCollisionBuffersMessage = { type: 'initShared', buffers }
    this.worker.postMessage(msg)
    return buffers
  }

  private acquireFloat32(existing: Float32Array | null, len: number): Float32Array {
    if (existing && existing.length >= len) return existing
    return new Float32Array(Math.max(len, 1024))
  }

  private acquireInt32(existing: Int32Array | null, len: number): Int32Array {
    if (existing && existing.length >= len) return existing
    return new Int32Array(Math.max(len, 1024))
  }

  private acquireUint8(existing: Uint8Array | null, len: number): Uint8Array {
    if (existing && existing.length >= len) return existing
    return new Uint8Array(Math.max(len, 1024))
  }
}
