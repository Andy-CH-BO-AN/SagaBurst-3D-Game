import { getTerrainHeight, type ObstacleData } from '../../world/Terrain'
import { PROJECTILE_GRAVITY } from '../ProjectileBallistics'

/** Slightly exceeds the game's 0.05s frame dt clamp so next-frame flight stays inside the swept envelope. */
export const ARROW_BROADPHASE_HORIZON_SECONDS = 0.055
export const ARROW_OBSTACLE_MARGIN = 0.6
/** Covers max 1-frame motion of sprinting cavalry/eagles (~1.5m) + body/shield radius (~1.1m). */
export const ARROW_TARGET_MOTION_PAD = 2.6
export const ARROW_TERRAIN_CLEARANCE = 0.6
const GRID_CELL_SIZE = 8
const CELL_KEY_OFFSET = 0x2000000
const CELL_KEY_SPAN = 0x4000000

function packCellKey(cx: number, cz: number): number {
  return (cx + CELL_KEY_OFFSET) * CELL_KEY_SPAN + (cz + CELL_KEY_OFFSET)
}

export interface StaticArrowWorldSnapshot {
  readonly revision: number
  readonly obstacleCount: number
  /** 6 floats per static non-projectilePassable obstacle: minX, minY, minZ, maxX, maxY, maxZ. */
  readonly obstacleBounds: Float32Array
  readonly practiceCount: number
  /** 4 floats per practice target sphere: x, y, z, radius. */
  readonly practiceSpheres: Float32Array
}

export interface SyncArrowWorldMessage {
  readonly type: 'syncWorld'
  readonly snapshot: StaticArrowWorldSnapshot
}

export interface ArrowBroadPhaseWorkerRequest {
  readonly type: 'classify'
  readonly epoch: number
  readonly obstacleRevision: number
  readonly arrowCount: number
  readonly targetCount: number
  readonly dynObstacleCount: number
  /** 6 floats per arrow: px, py, pz, vx, vy, vz. */
  readonly arrowPosVel: Float32Array
  readonly arrowFlightIds: Uint32Array
  /** 4 floats per living target (NPC/Player/Mount): x, y, z, radius. */
  readonly targetXYZR: Float32Array
  /** 6 floats per dynamic non-projectilePassable obstacle: minX, minY, minZ, maxX, maxY, maxZ. */
  readonly dynObstacleBounds: Float32Array
}

export type ArrowBroadPhaseWorkerMessage = SyncArrowWorldMessage | ArrowBroadPhaseWorkerRequest

export interface ArrowBroadPhaseWorkerResponse {
  readonly epoch: number
  readonly obstacleRevision: number
  readonly arrowCount: number
  /** 1 = guaranteed unobstructed for next frame (<= 0.05s), 0 = needs exact main-thread contact query. */
  readonly clearMask: Uint8Array
  readonly arrowFlightIds: Uint32Array
  /** Returned input buffers for zero-GC reuse. */
  readonly arrowPosVel: Float32Array
  readonly targetXYZR: Float32Array
  readonly dynObstacleBounds: Float32Array
}

export function packStaticArrowWorld(
  obstacles: readonly ObstacleData[],
  practiceTargets: readonly { readonly x: number; readonly y: number; readonly z: number }[],
  revision: number,
): StaticArrowWorldSnapshot {
  const staticList: ObstacleData[] = []
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i]
    if (obs.dynamic || obs.projectilePassable) continue
    staticList.push(obs)
  }
  const obstacleBounds = new Float32Array(staticList.length * 6)
  for (let i = 0; i < staticList.length; i++) {
    const b = staticList[i].projectileBounds ?? staticList[i].box
    const base = i * 6
    obstacleBounds[base] = b.min.x
    obstacleBounds[base + 1] = b.min.y
    obstacleBounds[base + 2] = b.min.z
    obstacleBounds[base + 3] = b.max.x
    obstacleBounds[base + 4] = b.max.y
    obstacleBounds[base + 5] = b.max.z
  }

  const practiceSpheres = new Float32Array(practiceTargets.length * 4)
  for (let i = 0; i < practiceTargets.length; i++) {
    const t = practiceTargets[i]
    const base = i * 4
    practiceSpheres[base] = t.x
    practiceSpheres[base + 1] = t.y
    practiceSpheres[base + 2] = t.z
    practiceSpheres[base + 3] = 1.2
  }

  return {
    revision,
    obstacleCount: staticList.length,
    obstacleBounds,
    practiceCount: practiceTargets.length,
    practiceSpheres,
  }
}

export function packDynamicArrowObstacles(
  obstacles: readonly ObstacleData[],
  out: { count: number; bounds: Float32Array },
): void {
  let count = 0
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i]
    if (!obs.dynamic || obs.projectilePassable) continue
    const need = (count + 1) * 6
    if (out.bounds.length < need) {
      const next = new Float32Array(Math.max(need, out.bounds.length * 2, 128 * 6))
      next.set(out.bounds)
      out.bounds = next
    }
    const b = obs.projectileBounds ?? obs.box
    const base = count * 6
    out.bounds[base] = b.min.x
    out.bounds[base + 1] = b.min.y
    out.bounds[base + 2] = b.min.z
    out.bounds[base + 3] = b.max.x
    out.bounds[base + 4] = b.max.y
    out.bounds[base + 5] = b.max.z
    count++
  }
  out.count = count
}

/**
 * Conservative next-frame broad-phase classifier for flying projectiles.
 * Marks an arrow as `clear` (1) ONLY when its full 0.055s gravity arc stays
 * strictly clear of terrain, static/dynamic obstacle AABBs, practice targets,
 * and every living actor/mount with generous motion padding.
 */
export class ArrowBroadPhaseKernel {
  private worldRevision = -1
  private staticBounds: Float32Array = new Float32Array(0)
  private readonly staticCells = new Map<number, number[]>()
  private practiceCount = 0
  private practiceSpheres: Float32Array = new Float32Array(0)

  // Flat linked-list 8m target grid rebuilt per frame with zero per-cell allocations.
  private readonly targetCellHead = new Map<number, number>()
  private targetNext = new Int32Array(0)

  syncWorld(snapshot: StaticArrowWorldSnapshot): void {
    this.worldRevision = snapshot.revision
    this.staticBounds = snapshot.obstacleBounds
    this.practiceCount = snapshot.practiceCount
    this.practiceSpheres = snapshot.practiceSpheres
    this.staticCells.clear()

    const inv = 1 / GRID_CELL_SIZE
    for (let i = 0; i < snapshot.obstacleCount; i++) {
      const base = i * 6
      const minCX = Math.floor(this.staticBounds[base] * inv)
      const maxCX = Math.floor(this.staticBounds[base + 3] * inv)
      const minCZ = Math.floor(this.staticBounds[base + 2] * inv)
      const maxCZ = Math.floor(this.staticBounds[base + 5] * inv)
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const key = packCellKey(cx, cz)
          let cell = this.staticCells.get(key)
          if (!cell) {
            cell = []
            this.staticCells.set(key, cell)
          }
          cell.push(i)
        }
      }
    }
  }

  classify(req: ArrowBroadPhaseWorkerRequest, outClearMask: Uint8Array): void {
    const {
      obstacleRevision, arrowCount, targetCount, dynObstacleCount,
      arrowPosVel, targetXYZR, dynObstacleBounds,
    } = req

    if (arrowCount === 0 || this.worldRevision !== obstacleRevision) {
      outClearMask.fill(0)
      return
    }

    // Build flat 8m target grid.
    this.targetCellHead.clear()
    if (this.targetNext.length < targetCount) {
      this.targetNext = new Int32Array(Math.max(targetCount, 1024))
    }
    const inv = 1 / GRID_CELL_SIZE
    for (let i = 0; i < targetCount; i++) {
      const base = i * 4
      const cx = Math.floor(targetXYZR[base] * inv)
      const cz = Math.floor(targetXYZR[base + 2] * inv)
      if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue
      const key = packCellKey(cx, cz)
      const prev = this.targetCellHead.get(key)
      this.targetNext[i] = prev === undefined ? -1 : prev
      this.targetCellHead.set(key, i)
    }

    const H = ARROW_BROADPHASE_HORIZON_SECONDS
    const halfGHH = 0.5 * PROJECTILE_GRAVITY * H * H
    const obsPad = ARROW_OBSTACLE_MARGIN
    const tgtPad = ARROW_TARGET_MOTION_PAD

    for (let i = 0; i < arrowCount; i++) {
      const base = i * 6
      const px = arrowPosVel[base]
      const py = arrowPosVel[base + 1]
      const pz = arrowPosVel[base + 2]
      const vx = arrowPosVel[base + 3]
      const vy = arrowPosVel[base + 4]
      const vz = arrowPosVel[base + 5]

      const ex = px + vx * H
      const ey = py + vy * H - halfGHH
      const ez = pz + vz * H

      let minY = py < ey ? py : ey
      let maxY = py > ey ? py : ey
      if (vy > 0) {
        const apexT = vy / PROJECTILE_GRAVITY
        if (apexT < H) {
          const apexY = py + vy * apexT - 0.5 * PROJECTILE_GRAVITY * apexT * apexT
          if (apexY > maxY) maxY = apexY
        }
      }

      // 1. Terrain clearance check at start, midpoint, and end of the 0.055s arc.
      const mx = (px + ex) * 0.5
      const mz = (pz + ez) * 0.5
      if (
        minY <= getTerrainHeight(px, pz) + ARROW_TERRAIN_CLEARANCE
        || minY <= getTerrainHeight(mx, mz) + ARROW_TERRAIN_CLEARANCE
        || minY <= getTerrainHeight(ex, ez) + ARROW_TERRAIN_CLEARANCE
      ) {
        outClearMask[i] = 0
        continue
      }

      const minX = (px < ex ? px : ex) - obsPad
      const maxX = (px > ex ? px : ex) + obsPad
      const minZ = (pz < ez ? pz : ez) - obsPad
      const maxZ = (pz > ez ? pz : ez) + obsPad
      const obsMinY = minY - obsPad
      const obsMaxY = maxY + obsPad

      // 2. Practice target spheres.
      if (this.touchesPracticeTarget(minX, obsMinY, minZ, maxX, obsMaxY, maxZ)) {
        outClearMask[i] = 0
        continue
      }

      // 3. Static & dynamic obstacle AABBs.
      if (this.touchesObstacle(minX, obsMinY, minZ, maxX, obsMaxY, maxZ, dynObstacleBounds, dynObstacleCount)) {
        outClearMask[i] = 0
        continue
      }

      // 4. Living actor / mount / player envelope with generous 1-frame motion padding.
      if (this.touchesAnyTarget(
        (px < ex ? px : ex) - tgtPad,
        minY - 0.6,
        (pz < ez ? pz : ez) - tgtPad,
        (px > ex ? px : ex) + tgtPad,
        maxY + 0.6,
        (pz > ez ? pz : ez) + tgtPad,
        targetXYZR,
      )) {
        outClearMask[i] = 0
        continue
      }

      outClearMask[i] = 1
    }
  }

  private touchesPracticeTarget(
    minX: number, minY: number, minZ: number,
    maxX: number, maxY: number, maxZ: number,
  ): boolean {
    const spheres = this.practiceSpheres
    for (let i = 0; i < this.practiceCount; i++) {
      const b = i * 4
      const r = spheres[b + 3]
      if (
        maxX < spheres[b] - r || minX > spheres[b] + r
        || maxY < spheres[b + 1] - r || minY > spheres[b + 1] + r
        || maxZ < spheres[b + 2] - r || minZ > spheres[b + 2] + r
      ) continue
      return true
    }
    return false
  }

  private touchesObstacle(
    minX: number, minY: number, minZ: number,
    maxX: number, maxY: number, maxZ: number,
    dynBounds: Float32Array,
    dynCount: number,
  ): boolean {
    const inv = 1 / GRID_CELL_SIZE
    const minCX = Math.floor(minX * inv)
    const maxCX = Math.floor(maxX * inv)
    const minCZ = Math.floor(minZ * inv)
    const maxCZ = Math.floor(maxZ * inv)
    const sb = this.staticBounds

    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const cell = this.staticCells.get(packCellKey(cx, cz))
        if (!cell) continue
        for (let k = 0; k < cell.length; k++) {
          const base = cell[k] * 6
          if (
            maxX < sb[base] || minX > sb[base + 3]
            || maxY < sb[base + 1] || minY > sb[base + 4]
            || maxZ < sb[base + 2] || minZ > sb[base + 5]
          ) continue
          return true
        }
      }
    }

    for (let i = 0; i < dynCount; i++) {
      const base = i * 6
      if (
        maxX < dynBounds[base] || minX > dynBounds[base + 3]
        || maxY < dynBounds[base + 1] || minY > dynBounds[base + 4]
        || maxZ < dynBounds[base + 2] || minZ > dynBounds[base + 5]
      ) continue
      return true
    }
    return false
  }

  private touchesAnyTarget(
    minX: number, minY: number, minZ: number,
    maxX: number, maxY: number, maxZ: number,
    targetXYZR: Float32Array,
  ): boolean {
    const inv = 1 / GRID_CELL_SIZE
    const minCX = Math.floor(minX * inv)
    const maxCX = Math.floor(maxX * inv)
    const minCZ = Math.floor(minZ * inv)
    const maxCZ = Math.floor(maxZ * inv)
    const next = this.targetNext

    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        let idx = this.targetCellHead.get(packCellKey(cx, cz))
        while (idx !== undefined && idx !== -1) {
          const base = idx * 4
          const tx = targetXYZR[base]
          const ty = targetXYZR[base + 1]
          const tz = targetXYZR[base + 2]
          const tr = targetXYZR[base + 3]
          if (
            maxX >= tx - tr && minX <= tx + tr
            && maxZ >= tz - tr && minZ <= tz + tr
            && maxY >= ty - 0.5 && minY <= ty + 3.5
          ) {
            return true
          }
          idx = next[idx]
        }
      }
    }
    return false
  }
}
