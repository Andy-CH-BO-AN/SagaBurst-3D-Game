import { Vector3 } from 'three'
import { getTerrainHeight } from '../../world/Terrain'
import { projectileTerrainContactTime } from '../ProjectileBallistics'
import { WorkerObstacleIndex } from './ObstacleSnapshot'

export const PROJ_CELL_SIZE = 8
export const PROJ_HASH_BUCKETS = 2048
export const PROJ_HASH_MASK = PROJ_HASH_BUCKETS - 1
export const PROJ_MAX_QUERY_CELLS = 64
export const PROJ_MAX_CANDIDATES = 16
export const PROJ_FOOT_REACH_SQ = 2.2 * 2.2
export const PROJ_PRACTICE_RADIUS_SQ = 0.62 * 0.62

export const ShotScreenFlag = {
  TERRAIN: 1 << 0,
  OBSTACLE: 1 << 1,
  SIEGE: 1 << 2,
  PRACTICE: 1 << 3,
  OVERFLOW: 1 << 4,
} as const

export const TargetMetaFlag = {
  FOOT_ONLY: 1 << 0,
  SIDE_ENEMY: 1 << 1,
  SIDE_ALLY: 1 << 2,
  SIDE_OTHER: 1 << 3,
  SIDE_ALL: (1 << 1) | (1 << 2) | (1 << 3),
} as const

export const CtrlSlot = {
  EPOCH: 0,
  REMAINING: 1,
  SHOT_COUNT: 2,
  TARGET_COUNT: 3,
  UNPLACED_COUNT: 4,
  DYN_OBSTACLE_COUNT: 5,
  SIEGE_COUNT: 6,
  PRACTICE_COUNT: 7,
  OBSTACLE_REVISION: 8,
  SLICE_COUNT: 9,
  UNBOUNDED_OBSTACLE: 10,
} as const

export function hashProjectileCell(cx: number, cz: number): number {
  return ((Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) & PROJ_HASH_MASK)
}

export interface SharedProjectileBuffers {
  readonly generation: number
  readonly shotCapacity: number
  readonly targetCapacity: number
  readonly dynCapacity: number
  readonly dynSubCapacity: number
  readonly dynMatCapacity: number
  readonly siegeCapacity: number
  readonly practiceCapacity: number
  readonly ctrl: Int32Array
  readonly metaFloat: Float32Array // [0] = maxReach
  /** 6 floats per shot: fromX, fromY, fromZ, toX, toY, toZ. */
  readonly shotSegments: Float32Array
  /** Bitmask of `TargetMetaFlag.SIDE_*` accepted by each shot. */
  readonly shotTargetMask: Uint8Array
  /** 4 floats per living target: x, y, z, reach. */
  readonly targetXYZR: Float32Array
  /** Bitmask of `TargetMetaFlag` (FOOT_ONLY + SIDE_*). */
  readonly targetMeta: Uint8Array
  /** Flat open-hash cell heads (`PROJ_HASH_BUCKETS` entries, -1 = empty). */
  readonly bucketHead: Int32Array
  /** Singly linked list next ordinal per target (-1 = end). */
  readonly nextTarget: Int32Array
  /** Ordinals whose XZ coordinates fell outside finite integer cell bounds. */
  readonly unplacedTargets: Int32Array
  /** Dynamic projectile-blocking obstacles (mirrors `DynamicObstaclePack`). */
  readonly dynBounds: Float32Array
  readonly dynSubBoxStart: Int32Array
  readonly dynSubBoxCount: Int32Array
  readonly dynSubBoxes: Float32Array
  readonly dynMatrixIndex: Int32Array
  readonly dynMatrices: Float32Array
  /** 6 floats per active siege structure: tight world AABB minX, minY, minZ, maxX, maxY, maxZ. */
  readonly siegeBounds: Float32Array
  /** 3 floats per practice target center: x, y, z. */
  readonly practiceCenters: Float32Array
  /** Output per shot: bitmask of `ShotScreenFlag`. */
  readonly outFlags: Uint8Array
  /** Output per shot: number of candidate target ordinals written (0..PROJ_MAX_CANDIDATES). */
  readonly outCandCounts: Uint8Array
  /** Output per shot: sorted ascending target ordinals (`shotIndex * PROJ_MAX_CANDIDATES + k`). */
  readonly outCandIndices: Int32Array
}

export function createSharedProjectileBuffers(
  generation: number,
  shotCapacity: number,
  targetCapacity: number,
  dynCapacity = 128,
  dynSubCapacity = 512,
  dynMatCapacity = 128,
  siegeCapacity = 32,
  practiceCapacity = 32,
  useSharedMemory = true,
): SharedProjectileBuffers {
  const alloc = (bytes: number): ArrayBufferLike => (
    useSharedMemory ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes)
  )
  return {
    generation,
    shotCapacity,
    targetCapacity,
    dynCapacity,
    dynSubCapacity,
    dynMatCapacity,
    siegeCapacity,
    practiceCapacity,
    ctrl: new Int32Array(alloc(16 * Int32Array.BYTES_PER_ELEMENT)),
    metaFloat: new Float32Array(alloc(4 * Float32Array.BYTES_PER_ELEMENT)),
    shotSegments: new Float32Array(alloc(shotCapacity * 6 * Float32Array.BYTES_PER_ELEMENT)),
    shotTargetMask: new Uint8Array(alloc(shotCapacity)),
    targetXYZR: new Float32Array(alloc(targetCapacity * 4 * Float32Array.BYTES_PER_ELEMENT)),
    targetMeta: new Uint8Array(alloc(targetCapacity)),
    bucketHead: new Int32Array(alloc(PROJ_HASH_BUCKETS * Int32Array.BYTES_PER_ELEMENT)),
    nextTarget: new Int32Array(alloc(targetCapacity * Int32Array.BYTES_PER_ELEMENT)),
    unplacedTargets: new Int32Array(alloc(Math.min(targetCapacity, 256) * Int32Array.BYTES_PER_ELEMENT)),
    dynBounds: new Float32Array(alloc(dynCapacity * 6 * Float32Array.BYTES_PER_ELEMENT)),
    dynSubBoxStart: new Int32Array(alloc(dynCapacity * Int32Array.BYTES_PER_ELEMENT)),
    dynSubBoxCount: new Int32Array(alloc(dynCapacity * Int32Array.BYTES_PER_ELEMENT)),
    dynSubBoxes: new Float32Array(alloc(dynSubCapacity * 6 * Float32Array.BYTES_PER_ELEMENT)),
    dynMatrixIndex: new Int32Array(alloc(dynCapacity * Int32Array.BYTES_PER_ELEMENT)),
    dynMatrices: new Float32Array(alloc(dynMatCapacity * 16 * Float32Array.BYTES_PER_ELEMENT)),
    siegeBounds: new Float32Array(alloc(siegeCapacity * 6 * Float32Array.BYTES_PER_ELEMENT)),
    practiceCenters: new Float32Array(alloc(practiceCapacity * 3 * Float32Array.BYTES_PER_ELEMENT)),
    outFlags: new Uint8Array(alloc(shotCapacity)),
    outCandCounts: new Uint8Array(alloc(shotCapacity)),
    outCandIndices: new Int32Array(alloc(shotCapacity * PROJ_MAX_CANDIDATES * Int32Array.BYTES_PER_ELEMENT)),
  }
}

function segmentPointDistSq(
  fx: number, fy: number, fz: number,
  tx: number, ty: number, tz: number,
  px: number, py: number, pz: number,
): number {
  const dx = tx - fx, dy = ty - fy, dz = tz - fz
  const ox = px - fx, oy = py - fy, oz = pz - fz
  const lenSq = dx * dx + dy * dy + dz * dz
  let t = lenSq > 0 ? (ox * dx + oy * dy + oz * dz) / lenSq : 0
  if (t < 0) t = 0
  else if (t > 1) t = 1
  const ex = ox - dx * t, ey = oy - dy * t, ez = oz - dz * t
  return ex * ex + ey * ey + ez * ez
}

function segmentIntersectsAabb(
  fx: number, fy: number, fz: number,
  tx: number, ty: number, tz: number,
  minX: number, minY: number, minZ: number,
  maxX: number, maxY: number, maxZ: number,
): boolean {
  let tMin = 0
  let tMax = 1
  const dx = tx - fx
  if (Math.abs(dx) < 1e-8) {
    if (fx < minX || fx > maxX) return false
  } else {
    const inv = 1 / dx
    let t1 = (minX - fx) * inv
    let t2 = (maxX - fx) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }
  const dy = ty - fy
  if (Math.abs(dy) < 1e-8) {
    if (fy < minY || fy > maxY) return false
  } else {
    const inv = 1 / dy
    let t1 = (minY - fy) * inv
    let t2 = (maxY - fy) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }
  const dz = tz - fz
  if (Math.abs(dz) < 1e-8) {
    if (fz < minZ || fz > maxZ) return false
  } else {
    const inv = 1 / dz
    let t1 = (minZ - fz) * inv
    let t2 = (maxZ - fz) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }
  return tMax >= 0 && tMin <= 1
}

function segmentAxisDistSq(
  fx: number, fz: number,
  tx: number, tz: number,
  px: number, pz: number,
): number {
  const dx = tx - fx, dz = tz - fz
  const ox = px - fx, oz = pz - fz
  const lenSq = dx * dx + dz * dz
  let t = lenSq > 0 ? (ox * dx + oz * dz) / lenSq : 0
  if (t < 0) t = 0
  else if (t > 1) t = 1
  const ex = ox - dx * t, ez = oz - dz * t
  return ex * ex + ez * ez
}

/**
 * Pure numeric per-shot exact broad-phase screener.
 * Runs identically in background workers and on the caller thread over disjoint `[startShot, endShot)` slices.
 */
export class ProjectileBroadPhaseKernel {
  readonly obstacles = new WorkerObstacleIndex()
  private readonly tmpFrom = new Vector3()
  private readonly tmpTo = new Vector3()
  private seenStamp = new Uint32Array(0)
  private stamp = 0

  screenRange(buf: SharedProjectileBuffers, startShot: number, endShot: number): void {
    const ctrl = buf.ctrl
    const targetCount = ctrl[CtrlSlot.TARGET_COUNT]
    const unplacedCount = ctrl[CtrlSlot.UNPLACED_COUNT]
    const dynCount = ctrl[CtrlSlot.DYN_OBSTACLE_COUNT]
    const siegeCount = ctrl[CtrlSlot.SIEGE_COUNT]
    const practiceCount = ctrl[CtrlSlot.PRACTICE_COUNT]
    const obsRev = ctrl[CtrlSlot.OBSTACLE_REVISION]
    const hasUnboundedObstacle = ctrl[CtrlSlot.UNBOUNDED_OBSTACLE] !== 0
    const maxReach = buf.metaFloat[0]

    this.obstacles.setDynamicFrame(
      dynCount,
      buf.dynBounds,
      buf.dynSubBoxStart,
      buf.dynSubBoxCount,
      buf.dynSubBoxes,
      buf.dynMatrixIndex,
      buf.dynMatrices,
    )
    const obstaclesReady = !hasUnboundedObstacle && obsRev >= 0 && this.obstacles.loadedRevision === obsRev

    if (this.seenStamp.length < targetCount) {
      this.seenStamp = new Uint32Array(Math.max(targetCount, 1024))
      this.stamp = 0
    }

    const segs = buf.shotSegments
    const shotMasks = buf.shotTargetMask
    const tXYZR = buf.targetXYZR
    const tMeta = buf.targetMeta
    const bucketHead = buf.bucketHead
    const nextTarget = buf.nextTarget
    const unplaced = buf.unplacedTargets
    const siegeBounds = buf.siegeBounds
    const practiceCenters = buf.practiceCenters
    const outFlags = buf.outFlags
    const outCandCounts = buf.outCandCounts
    const outCandIndices = buf.outCandIndices
    const seen = this.seenStamp
    const invCell = 1 / PROJ_CELL_SIZE
    const tmpFrom = this.tmpFrom
    const tmpTo = this.tmpTo

    for (let s = startShot; s < endShot; s++) {
      const sBase = s * 6
      const fx = segs[sBase]
      const fy = segs[sBase + 1]
      const fz = segs[sBase + 2]
      const tx = segs[sBase + 3]
      const ty = segs[sBase + 4]
      const tz = segs[sBase + 5]

      let flags = 0

      // 1. Terrain contact (both exact parabolic/linear contact and endpoint-below-ground check).
      tmpFrom.set(fx, fy, fz)
      tmpTo.set(tx, ty, tz)
      if (Number.isFinite(projectileTerrainContactTime(tmpFrom, tmpTo)) || ty < getTerrainHeight(tx, tz)) {
        flags |= ShotScreenFlag.TERRAIN
      }

      // 2. Static + dynamic obstacles (conservative on non-finite or >64m segments, matching TownProjectileObstacles).
      const minX = fx < tx ? fx : tx
      const maxX = fx > tx ? fx : tx
      const minY = fy < ty ? fy : ty
      const maxY = fy > ty ? fy : ty
      const minZ = fz < tz ? fz : tz
      const maxZ = fz > tz ? fz : tz
      const finite = Number.isFinite(minX + maxX + minY + maxY + minZ + maxZ)
      if (!obstaclesReady || !finite || maxX - minX > 64 || maxY - minY > 64 || maxZ - minZ > 64) {
        flags |= ShotScreenFlag.OBSTACLE
      } else if (!this.obstacles.isSegmentClear(fx, fy, fz, tx, ty, tz)) {
        flags |= ShotScreenFlag.OBSTACLE
      }

      // 3. Siege structure tight world AABBs (replaces conservative ~32m broad-phase spheres).
      if (siegeCount > 0) {
        for (let g = 0; g < siegeCount; g++) {
          const gBase = g * 6
          const bMinX = siegeBounds[gBase]
          const bMinY = siegeBounds[gBase + 1]
          const bMinZ = siegeBounds[gBase + 2]
          const bMaxX = siegeBounds[gBase + 3]
          const bMaxY = siegeBounds[gBase + 4]
          const bMaxZ = siegeBounds[gBase + 5]
          if (maxX < bMinX || minX > bMaxX || maxY < bMinY || minY > bMaxY || maxZ < bMinZ || minZ > bMaxZ) continue
          if (segmentIntersectsAabb(fx, fy, fz, tx, ty, tz, bMinX, bMinY, bMinZ, bMaxX, bMaxY, bMaxZ)) {
            flags |= ShotScreenFlag.SIEGE
            break
          }
        }
      }

      // 4. Practice target spheres (radius 0.6m + small margin).
      if (practiceCount > 0) {
        for (let p = 0; p < practiceCount; p++) {
          const pBase = p * 3
          if (segmentPointDistSq(
            fx, fy, fz, tx, ty, tz,
            practiceCenters[pBase], practiceCenters[pBase + 1], practiceCenters[pBase + 2],
          ) <= PROJ_PRACTICE_RADIUS_SQ) {
            flags |= ShotScreenFlag.PRACTICE
            break
          }
        }
      }

      // 5. Living actor/mount targets via flat shared spatial hash.
      let candCount = 0
      const outBase = s * PROJ_MAX_CANDIDATES
      if (targetCount > 0) {
        const minCX = Math.floor((minX - maxReach) * invCell)
        const maxCX = Math.floor((maxX + maxReach) * invCell)
        const minCZ = Math.floor((minZ - maxReach) * invCell)
        const maxCZ = Math.floor((maxZ + maxReach) * invCell)
        const cellSpan = (maxCX - minCX + 1) * (maxCZ - minCZ + 1)
        if (!Number.isFinite(minCX + maxCX + minCZ + maxCZ) || cellSpan > PROJ_MAX_QUERY_CELLS) {
          flags |= ShotScreenFlag.OVERFLOW
        } else {
          this.stamp++
          if (this.stamp === 0) {
            seen.fill(0)
            this.stamp = 1
          }
          const curStamp = this.stamp
          const shotMask = shotMasks[s]
          let overflow = false

          const testOrdinal = (ord: number): void => {
            if (seen[ord] === curStamp) return
            seen[ord] = curStamp
            const meta = tMeta[ord]
            if ((meta & shotMask) === 0) return
            const tBase = ord * 4
            const px = tXYZR[tBase]
            const py = tXYZR[tBase + 1]
            const pz = tXYZR[tBase + 2]
            const reach = tXYZR[tBase + 3]
            if (segmentPointDistSq(fx, fy, fz, tx, ty, tz, px, py, pz) > reach * reach) return
            if ((meta & TargetMetaFlag.FOOT_ONLY) !== 0 && segmentAxisDistSq(fx, fz, tx, tz, px, pz) > PROJ_FOOT_REACH_SQ) return
            if (candCount >= PROJ_MAX_CANDIDATES) {
              overflow = true
              return
            }
            // Insertion sort into ascending ordinal order to match ProjectileTargetIndex order.
            let pos = candCount
            while (pos > 0 && outCandIndices[outBase + pos - 1] > ord) {
              outCandIndices[outBase + pos] = outCandIndices[outBase + pos - 1]
              pos--
            }
            outCandIndices[outBase + pos] = ord
            candCount++
          }

          for (let cx = minCX; cx <= maxCX && !overflow; cx++) {
            for (let cz = minCZ; cz <= maxCZ && !overflow; cz++) {
              let ord = bucketHead[hashProjectileCell(cx, cz)]
              while (ord >= 0) {
                testOrdinal(ord)
                if (overflow) break
                ord = nextTarget[ord]
              }
            }
          }
          for (let u = 0; u < unplacedCount && !overflow; u++) {
            testOrdinal(unplaced[u])
          }
          if (overflow) {
            flags |= ShotScreenFlag.OVERFLOW
            candCount = 0
          }
        }
      }

      outFlags[s] = flags
      outCandCounts[s] = candCount
    }
  }
}
