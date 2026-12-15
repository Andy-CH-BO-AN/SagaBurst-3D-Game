import type { ObstacleData } from '../../world/Terrain'
import { PROJECTILE_GRAVITY } from '../ProjectileBallistics'

/** Mirrors `NPC.ts` ranged trajectory constants. */
export const WORKER_RANGED_LAUNCH_HEIGHT = 1.25
export const WORKER_RANGED_MOUNTED_HIGH_LAUNCH_HEIGHT = 2.6
export const WORKER_RANGED_TARGET_HEIGHT = 1.4
export const WORKER_RANGED_SEGMENT_LENGTH = 3.0
export const WORKER_RANGED_MAX_SEGMENTS = 16
export const WORKER_OBSTACLE_CELL_SIZE = 8

const CELL_KEY_OFFSET = 0x2000000
const CELL_KEY_SPAN = 0x4000000
const EPS = 1e-8
const EXACT_PAD = 1e-6

function packCellKey(cx: number, cz: number): number {
  return (cx + CELL_KEY_OFFSET) * CELL_KEY_SPAN + (cz + CELL_KEY_OFFSET)
}

export interface StaticObstacleSnapshot {
  readonly revision: number
  readonly count: number
  /** 6 floats per obstacle: minX, minY, minZ, maxX, maxY, maxZ (broad-phase world AABB). */
  readonly bounds: Float32Array
  /** Start offset (in boxes, i.e. *6 floats) in `subBoxes`, or -1 if single world AABB (`bounds`). */
  readonly subBoxStart: Int32Array
  readonly subBoxCount: Int32Array
  readonly subBoxes: Float32Array
  /** Index (in matrices, i.e. *16 floats) in `matrices`, or -1 if world-aligned. */
  readonly matrixIndex: Int32Array
  readonly matrices: Float32Array
}

export interface DynamicObstaclePack {
  count: number
  subBoxTotal: number
  matrixTotal: number
  /** 6 floats per dynamic projectile-blocking obstacle: minX, minY, minZ, maxX, maxY, maxZ. */
  bounds: Float32Array
  subBoxStart: Int32Array
  subBoxCount: Int32Array
  subBoxes: Float32Array
  matrixIndex: Int32Array
  matrices: Float32Array
}

/**
 * Packs static projectile-blocking obstacles into flat TypedArrays.
 * Called only when `obstacleTopologyRevision(obstacles)` changes (1–5 times per full siege).
 */
export function packStaticObstacles(obstacles: readonly ObstacleData[], revision: number): StaticObstacleSnapshot {
  const staticList: ObstacleData[] = []
  let totalSubBoxes = 0
  let totalMatrices = 0

  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i]
    if (obs.dynamic || obs.projectilePassable) continue
    staticList.push(obs)
    if (obs.projectileBoxes && obs.projectileBoxes.length > 0) {
      totalSubBoxes += obs.projectileBoxes.length
      if (obs.projectileWorldToLocal) totalMatrices++
    }
  }

  const count = staticList.length
  const bounds = new Float32Array(count * 6)
  const subBoxStart = new Int32Array(count)
  const subBoxCount = new Int32Array(count)
  const subBoxes = new Float32Array(totalSubBoxes * 6)
  const matrixIndex = new Int32Array(count)
  const matrices = new Float32Array(totalMatrices * 16)

  let subCursor = 0
  let matCursor = 0
  for (let i = 0; i < count; i++) {
    const obs = staticList[i]
    const b = obs.projectileBounds ?? obs.box
    const base = i * 6
    bounds[base] = b.min.x
    bounds[base + 1] = b.min.y
    bounds[base + 2] = b.min.z
    bounds[base + 3] = b.max.x
    bounds[base + 4] = b.max.y
    bounds[base + 5] = b.max.z

    const boxes = obs.projectileBoxes
    if (boxes && boxes.length > 0) {
      subBoxStart[i] = subCursor
      subBoxCount[i] = boxes.length
      for (let j = 0; j < boxes.length; j++) {
        const sb = boxes[j]
        const sBase = (subCursor + j) * 6
        subBoxes[sBase] = sb.min.x
        subBoxes[sBase + 1] = sb.min.y
        subBoxes[sBase + 2] = sb.min.z
        subBoxes[sBase + 3] = sb.max.x
        subBoxes[sBase + 4] = sb.max.y
        subBoxes[sBase + 5] = sb.max.z
      }
      subCursor += boxes.length

      if (obs.projectileWorldToLocal) {
        matrixIndex[i] = matCursor
        const elems = obs.projectileWorldToLocal.elements
        const mBase = matCursor * 16
        for (let e = 0; e < 16; e++) matrices[mBase + e] = elems[e]
        matCursor++
      } else {
        matrixIndex[i] = -1
      }
    } else {
      subBoxStart[i] = -1
      subBoxCount[i] = 0
      matrixIndex[i] = -1
    }
  }

  return { revision, count, bounds, subBoxStart, subBoxCount, subBoxes, matrixIndex, matrices }
}

/**
 * Packs live dynamic projectile-blocking obstacles (including rotated siege ramp parts)
 * into reusable flat TypedArrays.
 */
export function packDynamicObstacles(
  obstacles: readonly ObstacleData[],
  out: DynamicObstaclePack,
): void {
  let count = 0
  let subCursor = 0
  let matCursor = 0
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i]
    if (!obs.dynamic || obs.projectilePassable) continue
    if (out.subBoxStart.length <= count) {
      const cap = Math.max(count + 1, out.subBoxStart.length * 2, 256)
      const nextBounds = new Float32Array(cap * 6); nextBounds.set(out.bounds); out.bounds = nextBounds
      const nextStart = new Int32Array(cap); nextStart.set(out.subBoxStart); out.subBoxStart = nextStart
      const nextCount = new Int32Array(cap); nextCount.set(out.subBoxCount); out.subBoxCount = nextCount
      const nextMatIdx = new Int32Array(cap); nextMatIdx.set(out.matrixIndex); out.matrixIndex = nextMatIdx
    }
    const b = obs.projectileBounds ?? obs.box
    const base = count * 6
    out.bounds[base] = b.min.x
    out.bounds[base + 1] = b.min.y
    out.bounds[base + 2] = b.min.z
    out.bounds[base + 3] = b.max.x
    out.bounds[base + 4] = b.max.y
    out.bounds[base + 5] = b.max.z

    const boxes = obs.projectileBoxes
    if (boxes && boxes.length > 0) {
      const needSub = (subCursor + boxes.length) * 6
      if (out.subBoxes.length < needSub) {
        const nextSub = new Float32Array(Math.max(needSub, out.subBoxes.length * 2, 256 * 6))
        nextSub.set(out.subBoxes)
        out.subBoxes = nextSub
      }
      out.subBoxStart[count] = subCursor
      out.subBoxCount[count] = boxes.length
      for (let j = 0; j < boxes.length; j++) {
        const sb = boxes[j]
        const sBase = (subCursor + j) * 6
        out.subBoxes[sBase] = sb.min.x
        out.subBoxes[sBase + 1] = sb.min.y
        out.subBoxes[sBase + 2] = sb.min.z
        out.subBoxes[sBase + 3] = sb.max.x
        out.subBoxes[sBase + 4] = sb.max.y
        out.subBoxes[sBase + 5] = sb.max.z
      }
      subCursor += boxes.length

      if (obs.projectileWorldToLocal) {
        const needMat = (matCursor + 1) * 16
        if (out.matrices.length < needMat) {
          const nextMat = new Float32Array(Math.max(needMat, out.matrices.length * 2, 256 * 16))
          nextMat.set(out.matrices)
          out.matrices = nextMat
        }
        out.matrixIndex[count] = matCursor
        const elems = obs.projectileWorldToLocal.elements
        const mBase = matCursor * 16
        for (let e = 0; e < 16; e++) out.matrices[mBase + e] = elems[e]
        matCursor++
      } else {
        out.matrixIndex[count] = -1
      }
    } else {
      out.subBoxStart[count] = -1
      out.subBoxCount[count] = 0
      out.matrixIndex[count] = -1
    }
    count++
  }
  out.count = count
  out.subBoxTotal = subCursor
  out.matrixTotal = matCursor
}

/** Pure 3D slab test mirroring `Terrain.segmentEntryFractionBox3D`. */
function segmentIntersectsBox3D(
  sx: number, sy: number, sz: number,
  ex: number, ey: number, ez: number,
  minX: number, minY: number, minZ: number,
  maxX: number, maxY: number, maxZ: number,
): boolean {
  let tMin = 0
  let tMax = 1

  const dx = ex - sx
  if (Math.abs(dx) <= EPS) {
    if (sx < minX || sx > maxX) return false
  } else {
    const inv = 1 / dx
    let t1 = (minX - sx) * inv
    let t2 = (maxX - sx) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }

  const dy = ey - sy
  if (Math.abs(dy) <= EPS) {
    if (sy < minY || sy > maxY) return false
  } else {
    const inv = 1 / dy
    let t1 = (minY - sy) * inv
    let t2 = (maxY - sy) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }

  const dz = ez - sz
  if (Math.abs(dz) <= EPS) {
    if (sz < minZ || sz > maxZ) return false
  } else {
    const inv = 1 / dz
    let t1 = (minZ - sz) * inv
    let t2 = (maxZ - sz) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }

  return tMax >= 0 && tMin <= 1
}

function segmentTouchesBoxXZ(
  x0: number, z0: number, x1: number, z1: number,
  minX: number, minZ: number, maxX: number, maxZ: number,
): boolean {
  let tMin = 0
  let tMax = 1
  const dx = x1 - x0
  if (Math.abs(dx) <= EPS) {
    if (x0 < minX - EXACT_PAD || x0 > maxX + EXACT_PAD) return false
  } else {
    const inv = 1 / dx
    let t1 = (minX - EXACT_PAD - x0) * inv
    let t2 = (maxX + EXACT_PAD - x0) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }
  const dz = z1 - z0
  if (Math.abs(dz) <= EPS) {
    if (z0 < minZ - EXACT_PAD || z0 > maxZ + EXACT_PAD) return false
  } else {
    const inv = 1 / dz
    let t1 = (minZ - EXACT_PAD - z0) * inv
    let t2 = (maxZ + EXACT_PAD - z0) * inv
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
    if (tMin > tMax) return false
  }
  return tMax >= 0 && tMin <= 1
}

/**
 * Worker-side static + dynamic obstacle spatial index for ballistic LOS checks.
 * Zero Three.js dependencies; zero per-query allocations.
 */
export class WorkerObstacleIndex {
  private revision = -1
  private bounds: Float32Array = new Float32Array(0)
  private subBoxStart: Int32Array = new Int32Array(0)
  private subBoxCount: Int32Array = new Int32Array(0)
  private subBoxes: Float32Array = new Float32Array(0)
  private matrixIndex: Int32Array = new Int32Array(0)
  private matrices: Float32Array = new Float32Array(0)

  private readonly cells = new Map<number, number[]>()
  private seenStamp = new Uint32Array(0)
  private queryStamp = 0
  private readonly candidateStatic: number[] = []
  private readonly candidateDynamic: number[] = []

  get loadedRevision(): number {
    return this.revision
  }

  loadStatic(snapshot: StaticObstacleSnapshot): void {
    this.revision = snapshot.revision
    this.bounds = snapshot.bounds
    this.subBoxStart = snapshot.subBoxStart
    this.subBoxCount = snapshot.subBoxCount
    this.subBoxes = snapshot.subBoxes
    this.matrixIndex = snapshot.matrixIndex
    this.matrices = snapshot.matrices

    this.cells.clear()
    this.seenStamp = new Uint32Array(snapshot.count)
    this.queryStamp = 0

    const invCell = 1 / WORKER_OBSTACLE_CELL_SIZE
    for (let i = 0; i < snapshot.count; i++) {
      const base = i * 6
      const minCX = Math.floor((this.bounds[base] - EXACT_PAD) * invCell)
      const maxCX = Math.floor((this.bounds[base + 3] + EXACT_PAD) * invCell)
      const minCZ = Math.floor((this.bounds[base + 2] - EXACT_PAD) * invCell)
      const maxCZ = Math.floor((this.bounds[base + 5] + EXACT_PAD) * invCell)
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const key = packCellKey(cx, cz)
          let cell = this.cells.get(key)
          if (!cell) {
            cell = []
            this.cells.set(key, cell)
          }
          cell.push(i)
        }
      }
    }
  }

  private dynCount = 0
  private dynBounds: Float32Array = new Float32Array(0)
  private dynSubBoxStart: Int32Array = new Int32Array(0)
  private dynSubBoxCount: Int32Array = new Int32Array(0)
  private dynSubBoxes: Float32Array = new Float32Array(0)
  private dynMatrixIndex: Int32Array = new Int32Array(0)
  private dynMatrices: Float32Array = new Float32Array(0)

  setDynamicFrame(
    count: number,
    bounds: Float32Array,
    subBoxStart: Int32Array,
    subBoxCount: Int32Array,
    subBoxes: Float32Array,
    matrixIndex: Int32Array,
    matrices: Float32Array,
  ): void {
    this.dynCount = count
    this.dynBounds = bounds
    this.dynSubBoxStart = subBoxStart
    this.dynSubBoxCount = subBoxCount
    this.dynSubBoxes = subBoxes
    this.dynMatrixIndex = matrixIndex
    this.dynMatrices = matrices
  }

  /**
   * Mirrors `NPC._traceRangedTrajectoryBlocker(...) === null`.
   * Returns `true` when the low-angle gravity arc is unobstructed.
   */
  isRangedBallisticPathClear(
    shooterX: number, shooterY: number, shooterZ: number,
    targetX: number, targetY: number, targetZ: number,
    speed: number,
    mountedHigh: boolean,
  ): boolean {
    if (this.revision < 0) return false
    const ox = shooterX
    const oy = shooterY + (mountedHigh ? WORKER_RANGED_MOUNTED_HIGH_LAUNCH_HEIGHT : WORKER_RANGED_LAUNCH_HEIGHT)
    const oz = shooterZ
    const tx = targetX
    const ty = targetY + WORKER_RANGED_TARGET_HEIGHT
    const tz = targetZ

    const dx = tx - ox
    const dz = tz - oz
    const horizDistSq = dx * dx + dz * dz
    if (horizDistSq <= 1e-6) return true

    const horizDist = Math.sqrt(horizDistSq)
    const speedSq = speed * speed
    const heightDelta = ty - oy
    const discriminant = speedSq * speedSq
      - PROJECTILE_GRAVITY * (PROJECTILE_GRAVITY * horizDistSq + 2 * heightDelta * speedSq)

    if (discriminant < 0) {
      return this.isSegmentClear(ox, oy, oz, tx, ty, tz)
    }

    const tanTheta = (speedSq - Math.sqrt(discriminant)) / (PROJECTILE_GRAVITY * horizDist)
    const horizSpeed = speed / Math.sqrt(1 + tanTheta * tanTheta)
    if (horizSpeed <= 1e-6) {
      return this.isSegmentClear(ox, oy, oz, tx, ty, tz)
    }

    const vertSpeed = horizSpeed * tanTheta
    const unitX = dx / horizDist
    const unitZ = dz / horizDist
    const flightTime = horizDist / horizSpeed
    const segmentCount = Math.min(
      WORKER_RANGED_MAX_SEGMENTS,
      Math.max(1, Math.ceil(horizDist / WORKER_RANGED_SEGMENT_LENGTH)),
    )

    if (segmentCount === 1) {
      const endX = ox + unitX * horizSpeed * flightTime
      const endY = oy + vertSpeed * flightTime - 0.5 * PROJECTILE_GRAVITY * flightTime * flightTime
      const endZ = oz + unitZ * horizSpeed * flightTime
      return this.isSegmentClear(ox, oy, oz, endX, endY, endZ)
    }

    const endX = ox + unitX * horizSpeed * flightTime
    const endY = oy + vertSpeed * flightTime - 0.5 * PROJECTILE_GRAVITY * flightTime * flightTime
    const endZ = oz + unitZ * horizSpeed * flightTime

    let minY = Math.min(oy, endY)
    let maxY = Math.max(oy, endY)
    const apexTime = vertSpeed / PROJECTILE_GRAVITY
    if (apexTime > 0 && apexTime < flightTime) {
      const apexY = oy + vertSpeed * apexTime - 0.5 * PROJECTILE_GRAVITY * apexTime * apexTime
      if (apexY > maxY) maxY = apexY
    }

    this.collectCandidates(ox, oz, endX, endZ, minY - EXACT_PAD, maxY + EXACT_PAD)
    if (this.candidateStatic.length === 0 && this.candidateDynamic.length === 0) return true

    let px = ox
    let py = oy
    let pz = oz
    for (let s = 1; s <= segmentCount; s++) {
      const t = (flightTime * s) / segmentCount
      const nx = ox + unitX * horizSpeed * t
      const ny = oy + vertSpeed * t - 0.5 * PROJECTILE_GRAVITY * t * t
      const nz = oz + unitZ * horizSpeed * t
      if (this.segmentBlockedByCandidates(px, py, pz, nx, ny, nz)) return false
      px = nx
      py = ny
      pz = nz
    }
    return true
  }

  private isSegmentClear(
    sx: number, sy: number, sz: number,
    ex: number, ey: number, ez: number,
  ): boolean {
    this.collectCandidates(
      sx, sz, ex, ez,
      Math.min(sy, ey) - EXACT_PAD,
      Math.max(sy, ey) + EXACT_PAD,
    )
    if (this.candidateStatic.length === 0 && this.candidateDynamic.length === 0) return true
    return !this.segmentBlockedByCandidates(sx, sy, sz, ex, ey, ez)
  }

  private collectCandidates(
    x0: number, z0: number, x1: number, z1: number,
    minY: number, maxY: number,
  ): void {
    const outStatic = this.candidateStatic
    const outDyn = this.candidateDynamic
    outStatic.length = 0
    outDyn.length = 0

    const minX = Math.min(x0, x1) - EXACT_PAD
    const maxX = Math.max(x0, x1) + EXACT_PAD
    const minZ = Math.min(z0, z1) - EXACT_PAD
    const maxZ = Math.max(z0, z1) + EXACT_PAD

    const size = WORKER_OBSTACLE_CELL_SIZE
    const minCX = Math.floor(minX / size)
    const maxCX = Math.floor(maxX / size)
    const minCZ = Math.floor(minZ / size)
    const maxCZ = Math.floor(maxZ / size)

    this.queryStamp++
    if (this.queryStamp === 0) {
      this.seenStamp.fill(0)
      this.queryStamp = 1
    }
    const stamp = this.queryStamp
    const bounds = this.bounds
    const dx = x1 - x0

    for (let cx = minCX; cx <= maxCX; cx++) {
      let fromCZ = minCZ
      let toCZ = maxCZ
      if (Math.abs(dx) > 1e-9) {
        const tA = (Math.max(minX, cx * size) - x0) / dx
        const tB = (Math.min(maxX, (cx + 1) * size) - x0) / dx
        const t0 = Math.max(0, Math.min(tA, tB))
        const t1 = Math.min(1, Math.max(tA, tB))
        const zA = z0 + (z1 - z0) * t0
        const zB = z0 + (z1 - z0) * t1
        fromCZ = Math.max(minCZ, Math.floor((Math.min(zA, zB) - EXACT_PAD) / size))
        toCZ = Math.min(maxCZ, Math.floor((Math.max(zA, zB) + EXACT_PAD) / size))
      }
      for (let cz = fromCZ; cz <= toCZ; cz++) {
        const cell = this.cells.get(packCellKey(cx, cz))
        if (!cell) continue
        for (let k = 0; k < cell.length; k++) {
          const idx = cell[k]
          if (this.seenStamp[idx] === stamp) continue
          this.seenStamp[idx] = stamp
          const base = idx * 6
          if (
            maxX < bounds[base] || minX > bounds[base + 3]
            || maxY < bounds[base + 1] || minY > bounds[base + 4]
            || maxZ < bounds[base + 2] || minZ > bounds[base + 5]
          ) continue
          if (!segmentTouchesBoxXZ(x0, z0, x1, z1, bounds[base], bounds[base + 2], bounds[base + 3], bounds[base + 5])) continue
          outStatic.push(idx)
        }
      }
    }

    const dynBounds = this.dynBounds
    const dynCount = this.dynCount
    for (let i = 0; i < dynCount; i++) {
      const base = i * 6
      if (
        maxX < dynBounds[base] || minX > dynBounds[base + 3]
        || maxY < dynBounds[base + 1] || minY > dynBounds[base + 4]
        || maxZ < dynBounds[base + 2] || minZ > dynBounds[base + 5]
      ) continue
      if (!segmentTouchesBoxXZ(x0, z0, x1, z1, dynBounds[base], dynBounds[base + 2], dynBounds[base + 3], dynBounds[base + 5])) continue
      outDyn.push(i)
    }
  }

  private segmentBlockedByCandidates(
    sx: number, sy: number, sz: number,
    ex: number, ey: number, ez: number,
  ): boolean {
    if (this.testCandidateList(
      this.candidateStatic, sx, sy, sz, ex, ey, ez,
      this.bounds, this.subBoxStart, this.subBoxCount, this.subBoxes, this.matrixIndex, this.matrices,
    )) return true
    if (this.testCandidateList(
      this.candidateDynamic, sx, sy, sz, ex, ey, ez,
      this.dynBounds, this.dynSubBoxStart, this.dynSubBoxCount, this.dynSubBoxes, this.dynMatrixIndex, this.dynMatrices,
    )) return true
    return false
  }

  private testCandidateList(
    list: readonly number[],
    sx: number, sy: number, sz: number,
    ex: number, ey: number, ez: number,
    bounds: Float32Array,
    subBoxStart: Int32Array,
    subBoxCount: Int32Array,
    subBoxes: Float32Array,
    matrixIndex: Int32Array,
    matrices: Float32Array,
  ): boolean {
    for (let k = 0; k < list.length; k++) {
      const idx = list[k]
      const sbCount = subBoxCount[idx]
      if (sbCount === 0) {
        const base = idx * 6
        if (segmentIntersectsBox3D(
          sx, sy, sz, ex, ey, ez,
          bounds[base], bounds[base + 1], bounds[base + 2],
          bounds[base + 3], bounds[base + 4], bounds[base + 5],
        )) return true
      } else {
        let lsx = sx, lsy = sy, lsz = sz
        let lex = ex, ley = ey, lez = ez
        const mIdx = matrixIndex[idx]
        if (mIdx >= 0) {
          const mb = mIdx * 16
          lsx = matrices[mb] * sx + matrices[mb + 4] * sy + matrices[mb + 8] * sz + matrices[mb + 12]
          lsy = matrices[mb + 1] * sx + matrices[mb + 5] * sy + matrices[mb + 9] * sz + matrices[mb + 13]
          lsz = matrices[mb + 2] * sx + matrices[mb + 6] * sy + matrices[mb + 10] * sz + matrices[mb + 14]
          lex = matrices[mb] * ex + matrices[mb + 4] * ey + matrices[mb + 8] * ez + matrices[mb + 12]
          ley = matrices[mb + 1] * ex + matrices[mb + 5] * ey + matrices[mb + 9] * ez + matrices[mb + 13]
          lez = matrices[mb + 2] * ex + matrices[mb + 6] * ey + matrices[mb + 10] * ez + matrices[mb + 14]
        }
        const start = subBoxStart[idx]
        for (let b = 0; b < sbCount; b++) {
          const sb = (start + b) * 6
          if (segmentIntersectsBox3D(
            lsx, lsy, lsz, lex, ley, lez,
            subBoxes[sb], subBoxes[sb + 1], subBoxes[sb + 2],
            subBoxes[sb + 3], subBoxes[sb + 4], subBoxes[sb + 5],
          )) return true
        }
      }
    }
    return false
  }
}
