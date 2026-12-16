import type { ObstacleData } from '../../world/Terrain'
import type { SharedCollisionBuffers } from './SharedBattleBuffers'

export const COLLISION_CELL_SIZE = 4
export const COLLISION_WALL_CELL_SIZE = 8
const CELL_KEY_OFFSET = 0x2000000
const CELL_KEY_SPAN = 0x4000000
const BODY_CONTACT_EPSILON = 0.001

function packCellKey(cx: number, cz: number): number {
  return (cx + CELL_KEY_OFFSET) * CELL_KEY_SPAN + (cz + CELL_KEY_OFFSET)
}

export const BodyFlag = {
  ANCHORED: 1 << 0,
  FORMATION_MOVING: 1 << 1,
  HAS_FORMATION: 1 << 2,
} as const

export interface StaticCollisionWallSnapshot {
  readonly revision: number
  readonly count: number
  /** 6 floats per `!physicalPassable` obstacle (walls + walk surfaces): minX, minY, minZ, maxX, maxY, maxZ. */
  readonly bounds: Float32Array
  /** 1 = solid non-ramp wall (blocks pushes), 0 = walkSurface (ramps/decks/stairs, triggers nearObstacle). */
  readonly isSolidWall: Uint8Array
}

export interface EntityCollisionWorkerRequest {
  readonly type: 'resolve'
  readonly epoch: number
  readonly count: number
  readonly dynWallCount: number
  readonly posXYZ: Float32Array
  /** 3 floats per body: radius, height, pushWeight. */
  readonly bodyDims: Float32Array
  readonly bodyFlags: Uint8Array
  readonly formationIds: Int32Array
  readonly dynWallBounds: Float32Array
  readonly dynIsSolidWall: Uint8Array
}

export interface SyncCollisionWallsMessage {
  readonly type: 'syncWalls'
  readonly snapshot: StaticCollisionWallSnapshot
}

export interface InitSharedCollisionBuffersMessage {
  readonly type: 'initShared'
  readonly buffers: SharedCollisionBuffers
}

export interface ResolveSharedCollisionRequest {
  readonly type: 'resolveShared'
  readonly epoch: number
  readonly count: number
  readonly dynWallCount: number
}

export type EntityCollisionWorkerMessage =
  | SyncCollisionWallsMessage
  | InitSharedCollisionBuffersMessage
  | ResolveSharedCollisionRequest
  | EntityCollisionWorkerRequest

export interface SharedCollisionWorkerResponse {
  readonly shared: true
  readonly epoch: number
  readonly count: number
}

export interface EntityCollisionWorkerResponse {
  readonly shared?: false
  readonly epoch: number
  readonly count: number
  /** 2 floats per body: deltaX, deltaZ computed by the broad-phase resolver. */
  readonly deltaXZ: Float32Array
  /** 1 if the moved body is within obstacle/ramp margin and needs main-thread `resolveObstacleCollision`. */
  readonly nearObstacle: Uint8Array
  /** Input buffers returned for zero-GC transfer reuse. */
  readonly posXYZ: Float32Array
  readonly bodyDims: Float32Array
  readonly bodyFlags: Uint8Array
  readonly formationIds: Int32Array
  readonly dynWallBounds: Float32Array
  readonly dynIsSolidWall: Uint8Array
}

export type EntityCollisionWorkerReply = EntityCollisionWorkerResponse | SharedCollisionWorkerResponse

export function packStaticCollisionWalls(
  obstacles: readonly ObstacleData[],
  revision: number,
): StaticCollisionWallSnapshot {
  const list: ObstacleData[] = []
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i]
    if (obs.dynamic || obs.physicalPassable) continue
    list.push(obs)
  }
  const bounds = new Float32Array(list.length * 6)
  const isSolidWall = new Uint8Array(list.length)
  for (let i = 0; i < list.length; i++) {
    const obs = list[i]
    const b = obs.box
    const base = i * 6
    bounds[base] = b.min.x
    bounds[base + 1] = b.min.y
    bounds[base + 2] = b.min.z
    bounds[base + 3] = b.max.x
    bounds[base + 4] = b.max.y
    bounds[base + 5] = b.max.z
    isSolidWall[i] = obs.walkSurface ? 0 : 1
  }
  return { revision, count: list.length, bounds, isSolidWall }
}

export function packDynamicCollisionWalls(
  obstacles: readonly ObstacleData[],
  out: { count: number; bounds: Float32Array; isSolidWall: Uint8Array },
): void {
  let count = 0
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i]
    if (!obs.dynamic || obs.physicalPassable) continue
    if (out.isSolidWall.length <= count) {
      const cap = Math.max(count + 1, out.isSolidWall.length * 2, 128)
      const nextBounds = new Float32Array(cap * 6); nextBounds.set(out.bounds); out.bounds = nextBounds
      const nextSolid = new Uint8Array(cap); nextSolid.set(out.isSolidWall); out.isSolidWall = nextSolid
    }
    const b = obs.box
    const base = count * 6
    out.bounds[base] = b.min.x
    out.bounds[base + 1] = b.min.y
    out.bounds[base + 2] = b.min.z
    out.bounds[base + 3] = b.max.x
    out.bounds[base + 4] = b.max.y
    out.bounds[base + 5] = b.max.z
    out.isSolidWall[count] = obs.walkSurface ? 0 : 1
    count++
  }
  out.count = count
}

/**
 * Pure numeric entity-entity collision broad phase + pairwise horizontal push resolver.
 * Mirrors `EntityCollisionBroadPhase.resolve` + `resolveEntityCollision` with zero Three.js objects.
 */
export class EntityCollisionKernel {
  private readonly cells = new Map<number, number[]>()
  private readonly cellPool: number[][] = []
  private readonly activeCells: number[][] = []
  private bodyCellKeys: number[] = []
  private maxRadius = 0

  // Static 8m XZ spatial index for all `!physicalPassable` obstacles (walls + walk surfaces).
  private wallBounds: Float32Array = new Float32Array(0)
  private wallIsSolid: Uint8Array = new Uint8Array(0)
  private readonly wallCells = new Map<number, number[]>()

  // Working positions (copied from input so we can compute exact deltaXZ at the end).
  private workX = new Float32Array(0)
  private workZ = new Float32Array(0)

  syncWalls(snapshot: StaticCollisionWallSnapshot): void {
    this.wallBounds = snapshot.bounds
    this.wallIsSolid = snapshot.isSolidWall
    this.wallCells.clear()
    const inv = 1 / COLLISION_WALL_CELL_SIZE
    for (let i = 0; i < snapshot.count; i++) {
      const base = i * 6
      const minCX = Math.floor(this.wallBounds[base] * inv)
      const maxCX = Math.floor(this.wallBounds[base + 3] * inv)
      const minCZ = Math.floor(this.wallBounds[base + 2] * inv)
      const maxCZ = Math.floor(this.wallBounds[base + 5] * inv)
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const key = packCellKey(cx, cz)
          let cell = this.wallCells.get(key)
          if (!cell) {
            cell = []
            this.wallCells.set(key, cell)
          }
          cell.push(i)
        }
      }
    }
  }

  resolve(req: EntityCollisionWorkerRequest, outDeltaXZ: Float32Array, outNearObstacle?: Uint8Array): void {
    const { count, posXYZ, bodyDims, bodyFlags, formationIds, dynWallBounds, dynIsSolidWall, dynWallCount } = req
    if (count < 2) {
      outDeltaXZ.fill(0)
      outNearObstacle?.fill(0)
      return
    }

    if (this.workX.length < count) {
      const cap = Math.max(count, 1024)
      this.workX = new Float32Array(cap)
      this.workZ = new Float32Array(cap)
    }
    const workX = this.workX
    const workZ = this.workZ

    for (const cell of this.activeCells) {
      cell.length = 0
      this.cellPool.push(cell)
    }
    this.activeCells.length = 0
    this.cells.clear()
    this.bodyCellKeys.length = count
    this.maxRadius = 0

    const invCell = 1 / COLLISION_CELL_SIZE
    for (let i = 0; i < count; i++) {
      const x = posXYZ[i * 3]
      const z = posXYZ[i * 3 + 2]
      workX[i] = x
      workZ[i] = z
      const r = bodyDims[i * 3]
      if (r > this.maxRadius) this.maxRadius = r
      const key = packCellKey(Math.floor(x * invCell), Math.floor(z * invCell))
      this.bodyCellKeys[i] = key
      this.cellForInsert(key).push(i)
    }

    for (let i = 0; i < count; i++) {
      let nextCandidateIndex = i + 1
      const r1 = bodyDims[i * 3]
      const h1 = bodyDims[i * 3 + 1]
      const w1Base = bodyDims[i * 3 + 2]
      const y1 = posXYZ[i * 3 + 1]
      const f1 = bodyFlags[i]
      const form1 = formationIds[i]

      while (nextCandidateIndex < count) {
        const j = this.findNextCandidate(i, workX[i], workZ[i], r1, nextCandidateIndex, bodyDims)
        if (j < 0) break

        const r2 = bodyDims[j * 3]
        const h2 = bodyDims[j * 3 + 1]
        const y2 = posXYZ[j * 3 + 1]
        if (y1 < y2 + h2 && y2 < y1 + h1) {
          const dx = workX[i] - workX[j]
          const dz = workZ[i] - workZ[j]
          const minDistance = r1 + r2
          const distSq = dx * dx + dz * dz
          if (distSq < minDistance * minDistance) {
            const dist = Math.sqrt(distSq)
            const nx = dist > 0.0001 ? dx / dist : 1
            const nz = dist > 0.0001 ? dz / dist : 0
            let pushDistance = minDistance - dist
            let firstWeight = Math.max(0.01, w1Base)
            let secondWeight = Math.max(0.01, bodyDims[j * 3 + 2])
            const f2 = bodyFlags[j]
            if ((f1 & BodyFlag.HAS_FORMATION) !== 0 && (f2 & BodyFlag.HAS_FORMATION) !== 0 && form1 === formationIds[j]) {
              const m1 = (f1 & BodyFlag.FORMATION_MOVING) !== 0
              const m2 = (f2 & BodyFlag.FORMATION_MOVING) !== 0
              if (m1 && !m2) {
                firstWeight = 3.0
                secondWeight = 0.25
              } else if (!m1 && m2) {
                firstWeight = 0.25
                secondWeight = 3.0
              } else if (m1 && m2) {
                pushDistance *= 0.35
              }
            }
            const totalWeight = firstWeight + secondWeight
            const firstPush = pushDistance * (secondWeight / totalWeight)
            const secondPush = pushDistance * (firstWeight / totalWeight)

            const firstAnchored = (f1 & BodyFlag.ANCHORED) !== 0
              || this.isPushBlocked(workX[i] + nx * firstPush, y1, workZ[i] + nz * firstPush, r1, h1, dynWallBounds, dynIsSolidWall, dynWallCount, true)
            const secondAnchored = (f2 & BodyFlag.ANCHORED) !== 0
              || this.isPushBlocked(workX[j] - nx * secondPush, y2, workZ[j] - nz * secondPush, r2, h2, dynWallBounds, dynIsSolidWall, dynWallCount, true)

            if (!(firstAnchored && secondAnchored)) {
              if (firstAnchored) {
                if (!this.isPushBlocked(workX[j] - nx * pushDistance, y2, workZ[j] - nz * pushDistance, r2, h2, dynWallBounds, dynIsSolidWall, dynWallCount, true)) {
                  workX[j] -= nx * pushDistance
                  workZ[j] -= nz * pushDistance
                }
              } else if (secondAnchored) {
                if (!this.isPushBlocked(workX[i] + nx * pushDistance, y1, workZ[i] + nz * pushDistance, r1, h1, dynWallBounds, dynIsSolidWall, dynWallCount, true)) {
                  workX[i] += nx * pushDistance
                  workZ[i] += nz * pushDistance
                }
              } else {
                workX[i] += nx * firstPush
                workZ[i] += nz * firstPush
                workX[j] -= nx * secondPush
                workZ[j] -= nz * secondPush
              }
            }
          }
        }

        this.updateBodyCell(i, workX[i], workZ[i])
        this.updateBodyCell(j, workX[j], workZ[j])
        nextCandidateIndex = j + 1
      }
    }

    for (let i = 0; i < count; i++) {
      const dx = workX[i] - posXYZ[i * 3]
      const dz = workZ[i] - posXYZ[i * 3 + 2]
      outDeltaXZ[i * 2] = dx
      outDeltaXZ[i * 2 + 1] = dz
      if (outNearObstacle) {
        if (dx * dx + dz * dz > 1e-8) {
          // Generous 0.6m XZ / 0.5m Y margin accounts for 1-frame motion before main-thread apply.
          const r = bodyDims[i * 3] + 0.6
          const h = bodyDims[i * 3 + 1] + 0.5
          const y = posXYZ[i * 3 + 1] - 0.5
          outNearObstacle[i] = this.isPushBlocked(workX[i], y, workZ[i], r, h, dynWallBounds, dynIsSolidWall, dynWallCount, false) ? 1 : 0
        } else {
          outNearObstacle[i] = 0
        }
      }
    }
  }

  private findNextCandidate(
    selfIdx: number,
    bx: number,
    bz: number,
    bRadius: number,
    minimumIndex: number,
    bodyDims: Float32Array,
  ): number {
    const queryRadius = bRadius + this.maxRadius
    const inv = 1 / COLLISION_CELL_SIZE
    const minCX = Math.floor((bx - queryRadius) * inv)
    const maxCX = Math.floor((bx + queryRadius) * inv)
    const minCZ = Math.floor((bz - queryRadius) * inv)
    const maxCZ = Math.floor((bz + queryRadius) * inv)

    let nextIndex = -1
    const workX = this.workX
    const workZ = this.workZ

    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const cell = this.cells.get(packCellKey(cx, cz))
        if (!cell) continue
        for (let k = 0; k < cell.length; k++) {
          const candIdx = cell[k]
          if (candIdx < minimumIndex || candIdx === selfIdx) continue
          const dx = bx - workX[candIdx]
          const dz = bz - workZ[candIdx]
          const minDist = bRadius + bodyDims[candIdx * 3]
          if (dx * dx + dz * dz >= minDist * minDist) continue
          if (nextIndex < 0 || candIdx < nextIndex) {
            nextIndex = candIdx
          }
        }
      }
    }
    return nextIndex
  }

  private updateBodyCell(index: number, x: number, z: number): void {
    const previousKey = this.bodyCellKeys[index]
    const nextKey = packCellKey(Math.floor(x / COLLISION_CELL_SIZE), Math.floor(z / COLLISION_CELL_SIZE))
    if (previousKey === nextKey) return

    const prevCell = this.cells.get(previousKey)
    if (prevCell) {
      const slot = prevCell.indexOf(index)
      if (slot >= 0) prevCell.splice(slot, 1)
    }
    this.cellForInsert(nextKey).push(index)
    this.bodyCellKeys[index] = nextKey
  }

  private cellForInsert(key: number): number[] {
    const existing = this.cells.get(key)
    if (existing) return existing
    const cell = this.cellPool.pop() ?? []
    this.cells.set(key, cell)
    this.activeCells.push(cell)
    return cell
  }

  private isPushBlocked(
    tx: number,
    feetY: number,
    tz: number,
    radius: number,
    height: number,
    dynBounds: Float32Array,
    dynSolid: Uint8Array,
    dynCount: number,
    solidWallsOnly: boolean,
  ): boolean {
    const inv = 1 / COLLISION_WALL_CELL_SIZE
    const minCX = Math.floor((tx - radius) * inv)
    const maxCX = Math.floor((tx + radius) * inv)
    const minCZ = Math.floor((tz - radius) * inv)
    const maxCZ = Math.floor((tz + radius) * inv)
    const topY = feetY + height
    const wb = this.wallBounds
    const ws = this.wallIsSolid

    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const cell = this.wallCells.get(packCellKey(cx, cz))
        if (!cell) continue
        for (let k = 0; k < cell.length; k++) {
          const idx = cell[k]
          if (solidWallsOnly && ws[idx] === 0) continue
          const base = idx * 6
          if (feetY >= wb[base + 4] - BODY_CONTACT_EPSILON || topY <= wb[base + 1] + BODY_CONTACT_EPSILON) continue
          if (tx > wb[base] - radius && tx < wb[base + 3] + radius
            && tz > wb[base + 2] - radius && tz < wb[base + 5] + radius) {
            return true
          }
        }
      }
    }

    for (let i = 0; i < dynCount; i++) {
      if (solidWallsOnly && dynSolid[i] === 0) continue
      const base = i * 6
      if (feetY >= dynBounds[base + 4] - BODY_CONTACT_EPSILON || topY <= dynBounds[base + 1] + BODY_CONTACT_EPSILON) continue
      if (tx > dynBounds[base] - radius && tx < dynBounds[base + 3] + radius
        && tz > dynBounds[base + 2] - radius && tz < dynBounds[base + 5] + radius) {
        return true
      }
    }
    return false
  }
}
