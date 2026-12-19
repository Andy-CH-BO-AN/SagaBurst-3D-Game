import { obstacleTopologyRevision } from './ObstacleTopology'
import { packSpatialCellKey } from './SpatialGrid'
import type { ObstacleCollisionGroup, ObstacleData } from './Terrain'

export const OBSTACLE_COLLISION_GRID_CELL_SIZE = 8

/**
 * Static spatial index for local obstacle collision queries.
 *
 * Static records occupy the grid; grouped dynamic parts first test their live
 * owner envelope, while ungrouped dynamic records retain direct bounds checks.
 * Gate/wall destruction and gate open/close mutate the
 * shared revision or length, so sync() only rebuilds when topology changes.
 *
 * queryNear() returns an ephemeral internal buffer. Callers must consume it
 * immediately and must not retain or mutate it.
 */
export class ObstacleCollisionSpatialIndex {
  /**
   * `projectile` mode is a ballistic broad phase: static records use their
   * projectile bounds (or box) in the grid, dynamic records are tested live
   * against their projectile bounds (grouped parts through the owner envelope),
   * and local-transform records without bounds are never culled, so callers'
   * exact predicate sees a superset in source order.
   */
  constructor(private readonly mode: 'collision' | 'projectile' = 'collision') {}

  private readonly unculledIndices: number[] = []
  private readonly dynamicIndices: number[] = []
  /** Projectile mode: dynamic records culled by their live projectileBounds. */
  private readonly dynamicBoundedIndices: number[] = []
  private readonly dynamicGroups: (ObstacleCollisionGroup & { indices: number[] })[] = []
  private readonly cells = new Map<number, number[]>()
  private readonly queryBuffer: ObstacleData[] = []
  private readonly queryIndices: number[] = []
  private obstacles: readonly ObstacleData[] = []
  private seenStamp = new Uint32Array(0)
  private queryStamp = 0
  private obstacleCount = -1
  private obstacleRevision = -1

  sync(obstacles: readonly ObstacleData[]): void {
    if (this.obstacles === obstacles && this.obstacleCount === obstacles.length && this.obstacleRevision === obstacleTopologyRevision(obstacles)) {
      return
    }

    this.obstacles = obstacles
    this.obstacleCount = obstacles.length
    this.obstacleRevision = obstacleTopologyRevision(obstacles)
    this.cells.clear()
    this.unculledIndices.length = 0
    this.dynamicIndices.length = 0
    this.dynamicBoundedIndices.length = 0
    this.dynamicGroups.length = 0
    this.seenStamp = new Uint32Array(obstacles.length)
    const groups = new Map<ObstacleCollisionGroup, number[]>()

    const isProjectile = this.mode === 'projectile'
    const cellPad = isProjectile ? 1e-6 : 0
    for (let index = 0; index < obstacles.length; index++) {
      const obstacle = obstacles[index]
      if (isProjectile && obstacle.projectilePassable) continue
      if (isProjectile && obstacle.projectileWorldToLocal && !obstacle.projectileBounds) {
        this.unculledIndices.push(index)
        continue
      }
      if (obstacle.dynamic) {
        // A part whose projectile bound is its own live box shares its group's envelope
        // contract (the owner's bounds enclose every part box), so it takes the group path
        // below. Other dynamic projectile bounds are tested live per query.
        if (isProjectile && obstacle.projectileBounds
          && (obstacle.projectileBounds !== obstacle.box || !obstacle.collisionGroup)) {
          this.dynamicBoundedIndices.push(index)
          continue
        }
        const group = obstacle.collisionGroup
        if (!group) this.dynamicIndices.push(index)
        else {
          let indices = groups.get(group)
          if (!indices) {
            indices = []
            groups.set(group, indices)
            this.dynamicGroups.push({ bounds: group.bounds, indices })
          }
          // Retain every source index, including repeated obstacle records.
          indices.push(index)
        }
        continue
      }
      const box = isProjectile && obstacle.projectileBounds ? obstacle.projectileBounds : obstacle.box
      const minCellX = Math.floor((box.min.x - cellPad) / OBSTACLE_COLLISION_GRID_CELL_SIZE)
      const maxCellX = Math.floor((box.max.x + cellPad) / OBSTACLE_COLLISION_GRID_CELL_SIZE)
      const minCellZ = Math.floor((box.min.z - cellPad) / OBSTACLE_COLLISION_GRID_CELL_SIZE)
      const maxCellZ = Math.floor((box.max.z + cellPad) / OBSTACLE_COLLISION_GRID_CELL_SIZE)

      for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
        for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ++) {
          const key = this._cellKey(cellX, cellZ)
          let cell = this.cells.get(key)
          if (!cell) {
            cell = []
            this.cells.set(key, cell)
          }
          cell.push(index)
        }
      }
    }
  }

  queryNear(
    x: number,
    z: number,
    radius: number,
  ): readonly ObstacleData[] {
    return this._queryBounds(x - radius, z - radius, x + radius, z + radius, false)
  }

  /** Exact X/Z swept envelope. Height/contact remains the narrow phase's job.
   * Shares queryNear's ephemeral buffer and deterministic source-index order. */
  queryBounds(minX: number, minZ: number, maxX: number, maxZ: number): readonly ObstacleData[] {
    return this._queryBounds(minX, minZ, maxX, maxZ, true)
  }

  /**
   * Exact X/Z swept envelope restricted to a straight X/Z segment (a ballistic
   * arc's ground track). Only cells and static boxes the padded segment touches
   * are returned; dynamic and unculled records keep queryBounds' rules, so the
   * result is still a superset for any path whose X/Z projection is this segment.
   */
  querySegment(x0: number, z0: number, x1: number, z1: number, pad: number): readonly ObstacleData[] {
    const segment = this.segment
    segment.x0 = x0; segment.z0 = z0; segment.x1 = x1; segment.z1 = z1; segment.pad = pad
    return this._queryBounds(Math.min(x0, x1) - pad, Math.min(z0, z1) - pad, Math.max(x0, x1) + pad, Math.max(z0, z1) + pad, true, segment)
  }

  private readonly segment = { x0: 0, z0: 0, x1: 0, z1: 0, pad: 0 }

  private _queryBounds(
    minX: number, minZ: number, maxX: number, maxZ: number, exact: boolean,
    segment: { x0: number; z0: number; x1: number; z1: number; pad: number } | null = null,
  ): readonly ObstacleData[] {
    this.queryBuffer.length = 0
    this.queryIndices.length = 0
    if (this.obstacles.length === 0) return this.queryBuffer
    const minCellX = Math.floor(minX / OBSTACLE_COLLISION_GRID_CELL_SIZE)
    const maxCellX = Math.floor(maxX / OBSTACLE_COLLISION_GRID_CELL_SIZE)
    const minCellZ = Math.floor(minZ / OBSTACLE_COLLISION_GRID_CELL_SIZE)
    const maxCellZ = Math.floor(maxZ / OBSTACLE_COLLISION_GRID_CELL_SIZE)

    const stamp = this._nextQueryStamp()

    const isProjectile = this.mode === 'projectile'
    const exactPad = isProjectile ? 1e-6 : 0
    const size = OBSTACLE_COLLISION_GRID_CELL_SIZE
    for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
      let fromCellZ = minCellZ, toCellZ = maxCellZ
      if (segment) {
        // Z extent of the padded segment inside this column.
        const dx = segment.x1 - segment.x0
        let zLo = minZ, zHi = maxZ
        if (Math.abs(dx) > 1e-9) {
          const tA = (Math.max(minX, cellX * size) - segment.x0) / dx
          const tB = (Math.min(maxX, (cellX + 1) * size) - segment.x0) / dx
          const t0 = Math.max(0, Math.min(tA, tB)), t1 = Math.min(1, Math.max(tA, tB))
          const zA = segment.z0 + (segment.z1 - segment.z0) * t0, zB = segment.z0 + (segment.z1 - segment.z0) * t1
          zLo = Math.max(minZ, Math.min(zA, zB) - segment.pad)
          zHi = Math.min(maxZ, Math.max(zA, zB) + segment.pad)
        }
        fromCellZ = Math.max(minCellZ, Math.floor(zLo / size))
        toCellZ = Math.min(maxCellZ, Math.floor(zHi / size))
      }
      for (let cellZ = fromCellZ; cellZ <= toCellZ; cellZ++) {
        const cell = this.cells.get(this._cellKey(cellX, cellZ))
        if (!cell) continue

        for (let i = 0; i < cell.length; i++) {
          const obstacleIndex = cell[i]
          if (this.seenStamp[obstacleIndex] === stamp) continue
          this.seenStamp[obstacleIndex] = stamp
          if (exact) {
            const obstacle = this.obstacles[obstacleIndex]
            const box = isProjectile && obstacle.projectileBounds ? obstacle.projectileBounds : obstacle.box
            if (maxX + exactPad < box.min.x || minX - exactPad > box.max.x
              || maxZ + exactPad < box.min.z || minZ - exactPad > box.max.z) continue
            if (segment && !segmentTouchesBoxXZ(segment, box.min.x, box.min.z, box.max.x, box.max.z)) continue
          }
          this.queryIndices.push(obstacleIndex)
        }
      }
    }

    // Read owner bounds live: movement and bridge rotation do not change
    // topology. Only nearby owners need their original per-part broad phase.
    for (const group of this.dynamicGroups) {
      const bounds = group.bounds
      if (maxX < bounds.min.x || minX > bounds.max.x
        || maxZ < bounds.min.z || minZ > bounds.max.z) continue
      for (const index of group.indices) {
        const box = this.obstacles[index].box
        if (maxX >= box.min.x && minX <= box.max.x
          && maxZ >= box.min.z && minZ <= box.max.z) this.queryIndices.push(index)
      }
    }

    for (const index of this.unculledIndices) this.queryIndices.push(index)

    // Inclusive, like every projectile caller's own exclusion test on the same bounds.
    for (const index of this.dynamicBoundedIndices) {
      const box = this.obstacles[index].projectileBounds!
      if (maxX >= box.min.x && minX <= box.max.x
        && maxZ >= box.min.z && minZ <= box.max.z) this.queryIndices.push(index)
    }

    // General dynamic records without a complete owner envelope keep the
    // existing direct-bounds fallback.
    for (const index of this.dynamicIndices) {
      const box = this.obstacles[index].box
      if (maxX >= box.min.x && minX <= box.max.x
        && maxZ >= box.min.z && minZ <= box.max.z) this.queryIndices.push(index)
    }

    // Preserve source order for callers that use the first equally close hit.
    if (this.queryIndices.length > 32) {
      this.queryIndices.sort((a, b) => a - b)
    } else {
      for (let i = 1; i < this.queryIndices.length; i++) {
        const value = this.queryIndices[i]
        let j = i - 1
        while (j >= 0 && this.queryIndices[j] > value) {
          this.queryIndices[j + 1] = this.queryIndices[j]
          j--
        }
        this.queryIndices[j + 1] = value
      }
    }

    for (let i = 0; i < this.queryIndices.length; i++) {
      this.queryBuffer.push(this.obstacles[this.queryIndices[i]])
    }

    return this.queryBuffer
  }

  private _nextQueryStamp(): number {
    if (this.queryStamp === 0xffffffff) {
      this.seenStamp.fill(0)
      this.queryStamp = 1
    } else {
      this.queryStamp++
    }
    return this.queryStamp
  }

  private _cellKey(cellX: number, cellZ: number): number {
    return packSpatialCellKey(cellX, cellZ)
  }
}

/** Slab test: does the padded X/Z segment touch this X/Z box? */
function segmentTouchesBoxXZ(
  segment: { x0: number; z0: number; x1: number; z1: number; pad: number },
  minX: number, minZ: number, maxX: number, maxZ: number,
): boolean {
  const pad = segment.pad
  let t0 = 0, t1 = 1
  const dx = segment.x1 - segment.x0, dz = segment.z1 - segment.z0
  if (Math.abs(dx) <= 1e-12) {
    if (segment.x0 < minX - pad || segment.x0 > maxX + pad) return false
  } else {
    let a = (minX - pad - segment.x0) / dx, b = (maxX + pad - segment.x0) / dx
    if (a > b) { const t = a; a = b; b = t }
    t0 = Math.max(t0, a); t1 = Math.min(t1, b)
    if (t0 > t1) return false
  }
  if (Math.abs(dz) <= 1e-12) {
    if (segment.z0 < minZ - pad || segment.z0 > maxZ + pad) return false
  } else {
    let a = (minZ - pad - segment.z0) / dz, b = (maxZ + pad - segment.z0) / dz
    if (a > b) { const t = a; a = b; b = t }
    t0 = Math.max(t0, a); t1 = Math.min(t1, b)
    if (t0 > t1) return false
  }
  return true
}
