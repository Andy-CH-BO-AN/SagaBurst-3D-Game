import { Box3, Mesh, type Vector3 } from 'three'
import { Faction } from '../CombatFaction'
import type { DamageableObstacle } from '../../world/DamageableObstacle'
import { obstacleTopologyRevision } from '../../world/ObstacleTopology'
import type { ObstacleData } from '../../world/Terrain'
import {
  packDynamicObstacles,
  packStaticObstacles,
  type DynamicObstaclePack,
} from './ObstacleSnapshot'
import {
  CtrlSlot,
  PROJ_CELL_SIZE,
  PROJ_MAX_CANDIDATES,
  ProjectileBroadPhaseKernel,
  ShotScreenFlag,
  TargetMetaFlag,
  createSharedProjectileBuffers,
  hashProjectileCell,
  type SharedProjectileBuffers,
} from './ProjectileBroadPhaseKernel'
import { isSyncSharedWorkerAvailable } from './SharedBattleBuffers'
import type { ProjectileWorkerMessage } from './projectileBroadPhase.worker'

const TARGET_REACH_BASE = 4
const CELL_COORD_LIMIT = 2048
const ATOMIC_WAIT_TIMEOUT_MS = 50
export const PROJECTILE_WORKER_MIN_SHOTS = 16

export interface ScreenableTarget {
  readonly group: { readonly position: Vector3 }
  readonly dead?: boolean
  readonly mountCollider?: unknown
  readonly isMounted?: boolean
  readonly combatRadius?: number
  readonly faction?: Faction
  readonly riderPlayer?: unknown
  readonly riderNpc?: { readonly faction?: Faction } | null
  readonly combatOwner?: { readonly allegiance?: Faction } | null
}

export function isSyncProjectileWorkerEnabled(): boolean {
  if (!isSyncSharedWorkerAvailable()) return false
  if (typeof location !== 'undefined' && location.search) {
    try {
      const params = new URLSearchParams(location.search)
      if (params.get('workerArrows') === '0' || params.get('workerTarget') === '0') return false
    } catch {
      // Ignore malformed query strings.
    }
  }
  return true
}

function defaultBgWorkerCount(): number {
  const cores = typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
    ? navigator.hardwareConcurrency
    : 4
  // Caller executes the final slice concurrently; cap at 2 bg workers (3 total slices) to avoid oversubscribing 8-core CPUs.
  return Math.max(1, Math.min(2, cores - 2))
}

/**
 * Same-frame synchronous multi-core projectile screener using SharedArrayBuffer + Atomics.wait.
 *
 * Only runs inside a cross-origin-isolated Web Worker (where Atomics.wait is legal).
 * Eliminates ProjectileTargetIndex.rebuild() and skips obstacle/contact queries for clear-flight arrows
 * with zero cross-frame latency and exact tie-breaking parity.
 */
export class ProjectileWorkerPool<T extends ScreenableTarget> {
  private readonly workers: Worker[] = []
  private readonly status: Int32Array
  private readonly localKernel = new ProjectileBroadPhaseKernel()
  private shared: SharedProjectileBuffers
  private generation = 1
  private epoch = 0
  private disposed = false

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

  /** Ordered flat list of living targets for the current frame; ordinals index into this array. */
  readonly orderedTargets: T[] = []
  private readonly candidateScratch: T[] = []
  private readonly siegeBoxScratch = new Box3()
  private readonly meshBoxScratch = new Box3()

  constructor(bgWorkerCount: number = defaultBgWorkerCount()) {
    const count = Math.max(1, Math.min(3, Math.floor(bgWorkerCount)))
    this.status = new Int32Array(new SharedArrayBuffer(count * 2 * Int32Array.BYTES_PER_ELEMENT))
    this.status.fill(-1)
    this.shared = createSharedProjectileBuffers(this.generation, 512, 8192, 128, 512, 128, 32, 32, true)

    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL('./projectileBroadPhase.worker.ts', import.meta.url), { type: 'module' })
      this.workers.push(worker)
      const initMsg: ProjectileWorkerMessage = {
        type: 'init',
        workerIndex: i,
        buffers: this.shared,
        status: this.status,
      }
      worker.postMessage(initMsg)
    }
  }

  get workerCount(): number {
    return this.workers.length
  }

  /**
   * Synchronously screens all active shots for this frame across background workers + caller thread.
   * Returns `true` if results in `shared.outFlags` / `shared.outCandCounts` / `shared.outCandIndices` are valid.
   */
  screenFrame(
    shotSegments: readonly { readonly from: Vector3; readonly to: Vector3 }[],
    shotTargetMasks: readonly number[],
    shotCount: number,
    targetGroups: readonly (readonly T[])[],
    obstacles: readonly ObstacleData[],
    siegeTargets: ReadonlySet<DamageableObstacle>,
    practiceTargets: readonly Vector3[],
    updateSiegeMatrices: boolean,
  ): boolean {
    if (this.disposed || shotCount <= 0) return false

    // 1. Check static obstacle topology sync.
    const obsRevision = obstacleTopologyRevision(obstacles)
    let needsWorkerReset = false
    let staticSnap = null
    if (this.syncedObstaclesRef !== obstacles || this.syncedObstacleRevision !== obsRevision) {
      staticSnap = packStaticObstacles(obstacles, obsRevision)
      this.localKernel.obstacles.loadStatic(staticSnap)
      this.syncedObstaclesRef = obstacles
      this.syncedObstacleRevision = obsRevision
      needsWorkerReset = true
    }

    // 2. Pack dynamic obstacles and check for unbounded transformed obstacles (conservative guard).
    packDynamicObstacles(obstacles, this.stagingDynamic)
    const dynCount = this.stagingDynamic.count
    let hasUnboundedObstacle = false
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i]
      if (!obs.projectilePassable && obs.projectileWorldToLocal && !obs.projectileBounds) {
        hasUnboundedObstacle = true
        break
      }
    }

    // 3. Count living targets upper bound and ensure shared buffer capacities.
    let targetUpperBound = 0
    for (let g = 0; g < targetGroups.length; g++) targetUpperBound += targetGroups[g].length
    const siegeCount = siegeTargets.size
    const practiceCount = practiceTargets.length

    if (
      needsWorkerReset
      || shotCount > this.shared.shotCapacity
      || targetUpperBound > this.shared.targetCapacity
      || dynCount > this.shared.dynCapacity
      || this.stagingDynamic.subBoxTotal > this.shared.dynSubCapacity
      || this.stagingDynamic.matrixTotal > this.shared.dynMatCapacity
      || siegeCount > this.shared.siegeCapacity
      || practiceCount > this.shared.practiceCapacity
    ) {
      this.retireAndReinitWorkers(
        Math.max(shotCount, this.shared.shotCapacity),
        Math.max(targetUpperBound, this.shared.targetCapacity),
        Math.max(dynCount, this.shared.dynCapacity),
        Math.max(this.stagingDynamic.subBoxTotal, this.shared.dynSubCapacity),
        Math.max(this.stagingDynamic.matrixTotal, this.shared.dynMatCapacity),
        Math.max(siegeCount, this.shared.siegeCapacity),
        Math.max(practiceCount, this.shared.practiceCapacity),
        staticSnap,
      )
    }

    const buf = this.shared

    // 4. Write shot segments and target side masks.
    const segOut = buf.shotSegments
    const maskOut = buf.shotTargetMask
    for (let i = 0; i < shotCount; i++) {
      const { from, to } = shotSegments[i]
      const base = i * 6
      segOut[base] = from.x
      segOut[base + 1] = from.y
      segOut[base + 2] = from.z
      segOut[base + 3] = to.x
      segOut[base + 4] = to.y
      segOut[base + 5] = to.z
      maskOut[i] = shotTargetMasks[i]
    }

    // 5. Single-pass pack living targets + build O(N) shared spatial hash grid.
    const ordered = this.orderedTargets
    ordered.length = 0
    const bucketHead = buf.bucketHead
    bucketHead.fill(-1)
    const nextTarget = buf.nextTarget
    const tXYZR = buf.targetXYZR
    const tMeta = buf.targetMeta
    const unplaced = buf.unplacedTargets
    let unplacedCount = 0
    let maxReach = TARGET_REACH_BASE
    const invCell = 1 / PROJ_CELL_SIZE

    for (let g = 0; g < targetGroups.length; g++) {
      const group = targetGroups[g]
      for (let j = 0; j < group.length; j++) {
        const target = group[j]
        if (target.dead) continue
        const ord = ordered.length
        ordered.push(target)
        const p = target.group.position
        const isMount = target.mountCollider !== undefined
        const reach = TARGET_REACH_BASE + (isMount ? (target.combatRadius ?? 0) : 0)
        if (reach > maxReach) maxReach = reach
        const tBase = ord * 4
        tXYZR[tBase] = p.x
        tXYZR[tBase + 1] = p.y
        tXYZR[tBase + 2] = p.z
        tXYZR[tBase + 3] = reach

        let sideBit: number
        if (isMount) {
          if (target.riderPlayer) {
            sideBit = TargetMetaFlag.SIDE_ALLY
          } else {
            const rf = target.riderNpc?.faction ?? target.combatOwner?.allegiance
            sideBit = rf === Faction.ENEMY
              ? TargetMetaFlag.SIDE_ENEMY
              : (rf === Faction.TOWN || rf === Faction.PLAYER)
                ? TargetMetaFlag.SIDE_ALLY
                : TargetMetaFlag.SIDE_OTHER
          }
        } else {
          const f = target.faction
          sideBit = f === undefined
            ? TargetMetaFlag.SIDE_ALLY
            : f === Faction.ENEMY
              ? TargetMetaFlag.SIDE_ENEMY
              : (f === Faction.TOWN || f === Faction.PLAYER)
                ? TargetMetaFlag.SIDE_ALLY
                : TargetMetaFlag.SIDE_OTHER
        }
        tMeta[ord] = sideBit | (!isMount && !target.isMounted ? TargetMetaFlag.FOOT_ONLY : 0)

        const cx = Math.floor(p.x * invCell)
        const cz = Math.floor(p.z * invCell)
        if (Number.isFinite(cx + cz) && Math.abs(cx) < CELL_COORD_LIMIT && Math.abs(cz) < CELL_COORD_LIMIT) {
          const b = hashProjectileCell(cx, cz)
          nextTarget[ord] = bucketHead[b]
          bucketHead[b] = ord
        } else if (unplacedCount < unplaced.length) {
          unplaced[unplacedCount++] = ord
        } else {
          // Exceeded unplaced scratch: force overflow safely.
          maxReach = Infinity
        }
      }
    }
    const targetCount = ordered.length
    buf.metaFloat[0] = Number.isFinite(maxReach) ? maxReach : Infinity

    // 6. Copy dynamic obstacles, siege spheres, practice targets.
    if (dynCount > 0) {
      buf.dynBounds.set(this.stagingDynamic.bounds.subarray(0, dynCount * 6))
      buf.dynSubBoxStart.set(this.stagingDynamic.subBoxStart.subarray(0, dynCount))
      buf.dynSubBoxCount.set(this.stagingDynamic.subBoxCount.subarray(0, dynCount))
      buf.dynMatrixIndex.set(this.stagingDynamic.matrixIndex.subarray(0, dynCount))
      if (this.stagingDynamic.subBoxTotal > 0) {
        buf.dynSubBoxes.set(this.stagingDynamic.subBoxes.subarray(0, this.stagingDynamic.subBoxTotal * 6))
      }
      if (this.stagingDynamic.matrixTotal > 0) {
        buf.dynMatrices.set(this.stagingDynamic.matrices.subarray(0, this.stagingDynamic.matrixTotal * 16))
      }
    }

    let activeSiege = 0
    const siegeOut = buf.siegeBounds
    const siegeBox = this.siegeBoxScratch
    const meshBox = this.meshBoxScratch
    const pad = 0.25
    for (const target of siegeTargets) {
      if (target.destroyed) continue
      if (updateSiegeMatrices) target.root.updateMatrixWorld(true)
      siegeBox.makeEmpty()
      const meshes = target.hitMeshes
      for (let m = 0; m < meshes.length; m++) {
        const node = meshes[m]
        if (node instanceof Mesh && node.geometry) {
          if (!node.geometry.boundingBox) node.geometry.computeBoundingBox()
          if (node.geometry.boundingBox) {
            meshBox.copy(node.geometry.boundingBox).applyMatrix4(node.matrixWorld)
            siegeBox.union(meshBox)
          }
        } else {
          meshBox.setFromObject(node)
          if (!meshBox.isEmpty()) siegeBox.union(meshBox)
        }
      }
      if (siegeBox.isEmpty()) continue
      const base = activeSiege * 6
      siegeOut[base] = siegeBox.min.x - pad
      siegeOut[base + 1] = siegeBox.min.y - pad
      siegeOut[base + 2] = siegeBox.min.z - pad
      siegeOut[base + 3] = siegeBox.max.x + pad
      siegeOut[base + 4] = siegeBox.max.y + pad
      siegeOut[base + 5] = siegeBox.max.z + pad
      activeSiege++
    }

    const pracOut = buf.practiceCenters
    for (let i = 0; i < practiceCount; i++) {
      const p = practiceTargets[i]
      const base = i * 3
      pracOut[base] = p.x
      pracOut[base + 1] = p.y
      pracOut[base + 2] = p.z
    }

    // 7. Write metadata and execute across workers + caller thread if all workers are synced.
    const ctrl = buf.ctrl
    ctrl[CtrlSlot.SHOT_COUNT] = shotCount
    ctrl[CtrlSlot.TARGET_COUNT] = targetCount
    ctrl[CtrlSlot.UNPLACED_COUNT] = unplacedCount
    ctrl[CtrlSlot.DYN_OBSTACLE_COUNT] = dynCount
    ctrl[CtrlSlot.SIEGE_COUNT] = activeSiege
    ctrl[CtrlSlot.PRACTICE_COUNT] = practiceCount
    ctrl[CtrlSlot.OBSTACLE_REVISION] = obsRevision
    ctrl[CtrlSlot.UNBOUNDED_OBSTACLE] = hasUnboundedObstacle ? 1 : 0

    const bgCount = this.workers.length
    let allReady = bgCount > 0 && shotCount >= PROJECTILE_WORKER_MIN_SHOTS
    if (allReady) {
      for (let w = 0; w < bgCount; w++) {
        if (
          Atomics.load(this.status, w * 2) !== this.generation
          || Atomics.load(this.status, w * 2 + 1) !== obsRevision
        ) {
          allReady = false
          break
        }
      }
    }

    if (!allReady) {
      // Workers still initializing or absorbing a topology update: screen synchronously on caller thread.
      this.localKernel.screenRange(buf, 0, shotCount)
      return true
    }

    const sliceCount = bgCount + 1
    ctrl[CtrlSlot.SLICE_COUNT] = sliceCount
    Atomics.store(ctrl, CtrlSlot.REMAINING, bgCount)
    const nextEpoch = ++this.epoch
    Atomics.store(ctrl, CtrlSlot.EPOCH, nextEpoch)
    Atomics.notify(ctrl, CtrlSlot.EPOCH)

    // Caller executes the final slice concurrently with background workers.
    const chunk = Math.ceil(shotCount / sliceCount)
    const callerStart = bgCount * chunk
    if (callerStart < shotCount) {
      this.localKernel.screenRange(buf, callerStart, shotCount)
    }

    // Wait for all background workers to complete their slices (bounded wait prevents any stall).
    let rem = Atomics.load(ctrl, CtrlSlot.REMAINING)
    while (rem > 0) {
      const waitRes = Atomics.wait(ctrl, CtrlSlot.REMAINING, rem, ATOMIC_WAIT_TIMEOUT_MS)
      rem = Atomics.load(ctrl, CtrlSlot.REMAINING)
      if (waitRes === 'timed-out' && rem > 0) {
        // Safety fallback: finish any unfinished slices on caller thread instead of hanging.
        for (let w = 0; w < bgCount; w++) {
          const s0 = w * chunk
          const s1 = Math.min(shotCount, s0 + chunk)
          if (s0 < s1) this.localKernel.screenRange(buf, s0, s1)
        }
        break
      }
    }
    return true
  }

  getShotFlags(shotIndex: number): number {
    return this.shared.outFlags[shotIndex]
  }

  getShotCandidateCount(shotIndex: number): number {
    return this.shared.outCandCounts[shotIndex]
  }

  /** Builds a reusable ordered candidate array for shot `shotIndex`, appending any same-frame mutated targets. */
  collectShotCandidates(shotIndex: number, mutatedTargets: readonly T[]): readonly T[] {
    const out = this.candidateScratch
    out.length = 0
    const count = this.shared.outCandCounts[shotIndex]
    const indices = this.shared.outCandIndices
    const base = shotIndex * PROJ_MAX_CANDIDATES
    const ordered = this.orderedTargets
    for (let i = 0; i < count; i++) {
      const target = ordered[indices[base + i]]
      if (target && !target.dead) out.push(target)
    }
    for (let i = 0; i < mutatedTargets.length; i++) {
      const target = mutatedTargets[i]
      if (!target.dead && !out.includes(target)) out.push(target)
    }
    return out
  }

  hasAnyFlag(shotIndex: number, mask: number): boolean {
    return (this.shared.outFlags[shotIndex] & mask) !== 0
  }

  isShotOverflow(shotIndex: number): boolean {
    return (this.shared.outFlags[shotIndex] & ShotScreenFlag.OVERFLOW) !== 0
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    Atomics.store(this.shared.ctrl, CtrlSlot.EPOCH, -1)
    Atomics.notify(this.shared.ctrl, CtrlSlot.EPOCH)
    for (const worker of this.workers) {
      worker.terminate()
    }
    this.workers.length = 0
    this.orderedTargets.length = 0
    this.candidateScratch.length = 0
  }

  private retireAndReinitWorkers(
    shotCap: number,
    targetCap: number,
    dynCap: number,
    dynSubCap: number,
    dynMatCap: number,
    siegeCap: number,
    practiceCap: number,
    staticSnap: ReturnType<typeof packStaticObstacles> | null,
  ): void {
    // Permanently retire the old control block so sleeping workers wake and return to their event loop.
    Atomics.store(this.shared.ctrl, CtrlSlot.EPOCH, -1)
    Atomics.notify(this.shared.ctrl, CtrlSlot.EPOCH)

    this.generation++
    this.epoch = 0
    const nextBuf = createSharedProjectileBuffers(
      this.generation,
      Math.max(shotCap, this.shared.shotCapacity * (shotCap > this.shared.shotCapacity ? 2 : 1)),
      Math.max(targetCap, this.shared.targetCapacity * (targetCap > this.shared.targetCapacity ? 2 : 1)),
      Math.max(dynCap, this.shared.dynCapacity * (dynCap > this.shared.dynCapacity ? 2 : 1)),
      Math.max(dynSubCap, this.shared.dynSubCapacity * (dynSubCap > this.shared.dynSubCapacity ? 2 : 1)),
      Math.max(dynMatCap, this.shared.dynMatCapacity * (dynMatCap > this.shared.dynMatCapacity ? 2 : 1)),
      Math.max(siegeCap, this.shared.siegeCapacity * (siegeCap > this.shared.siegeCapacity ? 2 : 1)),
      Math.max(practiceCap, this.shared.practiceCapacity * (practiceCap > this.shared.practiceCapacity ? 2 : 1)),
      true,
    )
    this.shared = nextBuf

    for (let i = 0; i < this.workers.length; i++) {
      if (staticSnap) {
        const syncMsg: ProjectileWorkerMessage = { type: 'syncObstacles', snapshot: staticSnap }
        this.workers[i].postMessage(syncMsg)
      }
      const initMsg: ProjectileWorkerMessage = {
        type: 'init',
        workerIndex: i,
        buffers: nextBuf,
        status: this.status,
      }
      this.workers[i].postMessage(initMsg)
    }
  }
}
