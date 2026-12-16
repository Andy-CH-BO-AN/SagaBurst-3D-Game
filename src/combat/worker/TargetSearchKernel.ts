import {
  WorkerObstacleIndex,
  type StaticObstacleSnapshot,
} from './ObstacleSnapshot'
import {
  CAVALRY_SEARCH_MAX,
  cavalryScoreFactor,
  scoreCavalryTargetWithForward,
} from '../../movement/CavalryTargetScore'
import {
  ActorFlag,
  GATE_INDEX_NONE,
  SightState,
  TARGET_RESULT_FALLBACK,
  TARGET_RESULT_NONE,
  WORKER_CROSS_SECTOR_OVERLAP_RANGE,
  WORKER_GRID_CELL_SIZE,
  WORKER_LOCAL_INTERCEPT_RANGE,
  WORKER_PRIORITY_SEARCH_MARGIN,
  WORKER_RANGED_ATTACK_MIN,
  WORKER_SEPARATION_RADIUS,
  unpackAssignedGate,
  unpackNearestSector,
  type TargetSearchWorkerRequest,
} from './TargetSearchProtocol'

const CELL_KEY_OFFSET = 0x2000000
const CELL_KEY_SPAN = 0x4000000

function packCellKey(cellX: number, cellZ: number): number {
  return (cellX + CELL_KEY_OFFSET) * CELL_KEY_SPAN + (cellZ + CELL_KEY_OFFSET)
}

/**
 * Pure numeric 2D spatial hash grid for worker-side target & ranged visibility queries.
 * Stores actor indices in flat linked-list chains with zero per-cell array allocations.
 */
class NumericSpatialGrid {
  private readonly cellHead = new Map<number, number>()
  private readonly cellTail = new Map<number, number>()
  private nextInCell = new Int32Array(0)
  private occupiedHeads: number[] = []
  private minCellX = Infinity
  private maxCellX = -Infinity
  private minCellZ = Infinity
  private maxCellZ = -Infinity
  private count = 0

  rebuild(count: number, posXYZ: Float32Array, flags: Uint32Array, selectEnemy: boolean): void {
    this.cellHead.clear()
    this.cellTail.clear()
    this.occupiedHeads.length = 0
    this.minCellX = Infinity
    this.maxCellX = -Infinity
    this.minCellZ = Infinity
    this.maxCellZ = -Infinity
    this.count = 0

    if (this.nextInCell.length < count) {
      this.nextInCell = new Int32Array(Math.max(count, 256))
    }

    const wantFlag = selectEnemy ? ActorFlag.FACTION_ENEMY : 0
    const invCell = 1 / WORKER_GRID_CELL_SIZE

    for (let i = 0; i < count; i++) {
      const f = flags[i]
      if ((f & ActorFlag.ALIVE) === 0) continue
      if ((f & ActorFlag.FACTION_ENEMY) !== wantFlag) continue

      const x = posXYZ[i * 3]
      const z = posXYZ[i * 3 + 2]
      const cx = Math.floor(x * invCell)
      const cz = Math.floor(z * invCell)
      if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue

      this.nextInCell[i] = -1
      const key = packCellKey(cx, cz)
      const tail = this.cellTail.get(key)
      if (tail === undefined) {
        this.cellHead.set(key, i)
        this.cellTail.set(key, i)
        this.occupiedHeads.push(i)
      } else {
        this.nextInCell[tail] = i
        this.cellTail.set(key, i)
      }
      if (cx < this.minCellX) this.minCellX = cx
      if (cx > this.maxCellX) this.maxCellX = cx
      if (cz < this.minCellZ) this.minCellZ = cz
      if (cz > this.maxCellZ) this.maxCellZ = cz
      this.count++
    }
  }

  get isEmpty(): boolean {
    return this.count === 0
  }

  findNearest(
    qx: number,
    qy: number,
    qz: number,
    posXYZ: Float32Array,
    flags: Uint32Array,
    excludeIndex: number,
    groundOnly: boolean,
    maxRadius: number = Infinity,
  ): { index: number; distSq: number } {
    if (this.count === 0) return { index: TARGET_RESULT_NONE, distSq: Infinity }

    const cellSize = WORKER_GRID_CELL_SIZE
    const originCellX = Math.floor(qx / cellSize)
    const originCellZ = Math.floor(qz / cellSize)
    if (!Number.isFinite(originCellX) || !Number.isFinite(originCellZ)) {
      return { index: TARGET_RESULT_NONE, distSq: Infinity }
    }

    let minX = this.minCellX
    let maxX = this.maxCellX
    let minZ = this.minCellZ
    let maxZ = this.maxCellZ
    const bounded = Number.isFinite(maxRadius)
    if (bounded) {
      minX = Math.max(minX, Math.floor((qx - maxRadius) / cellSize))
      maxX = Math.min(maxX, Math.floor((qx + maxRadius) / cellSize))
      minZ = Math.max(minZ, Math.floor((qz - maxRadius) / cellSize))
      maxZ = Math.min(maxZ, Math.floor((qz + maxRadius) / cellSize))
      if (minX > maxX || minZ > maxZ) return { index: TARGET_RESULT_NONE, distSq: Infinity }
    }

    const maxRing = Math.max(
      Math.abs(originCellX - minX),
      Math.abs(originCellX - maxX),
      Math.abs(originCellZ - minZ),
      Math.abs(originCellZ - maxZ),
    )

    let bestIndex = TARGET_RESULT_NONE
    let bestDistSq = bounded ? maxRadius * maxRadius : Infinity
    const nextInCell = this.nextInCell

    const scanCell = (cx: number, cz: number): void => {
      let idx = this.cellHead.get(packCellKey(cx, cz))
      while (idx !== undefined && idx !== -1) {
        if (idx !== excludeIndex) {
          if (!groundOnly || (flags[idx] & ActorFlag.ELEVATED_OR_FLYING) === 0) {
            const base = idx * 3
            const dx = posXYZ[base] - qx
            const dy = posXYZ[base + 1] - qy
            const dz = posXYZ[base + 2] - qz
            const dSq = dx * dx + dy * dy + dz * dz
            if (dSq < bestDistSq || (dSq === bestDistSq && (bestIndex === TARGET_RESULT_NONE || idx < bestIndex))) {
              bestDistSq = dSq
              bestIndex = idx
            }
          }
        }
        idx = nextInCell[idx]
      }
    }

    for (let ring = 0; ring <= maxRing; ring++) {
      if (ring === 0) {
        if (originCellX >= minX && originCellX <= maxX && originCellZ >= minZ && originCellZ <= maxZ) {
          scanCell(originCellX, originCellZ)
        }
      } else {
        const rxMin = originCellX - ring
        const rxMax = originCellX + ring
        const rzMin = originCellZ - ring
        const rzMax = originCellZ + ring
        const clampedXMin = Math.max(minX, rxMin)
        const clampedXMax = Math.min(maxX, rxMax)

        if (rzMin >= minZ && rzMin <= maxZ) {
          for (let x = clampedXMin; x <= clampedXMax; x++) scanCell(x, rzMin)
        }
        if (rzMax >= minZ && rzMax <= maxZ) {
          for (let x = clampedXMin; x <= clampedXMax; x++) scanCell(x, rzMax)
        }
        const sideZMin = Math.max(minZ, rzMin + 1)
        const sideZMax = Math.min(maxZ, rzMax - 1)
        if (rxMin >= minX && rxMin <= maxX) {
          for (let z = sideZMin; z <= sideZMax; z++) scanCell(rxMin, z)
        }
        if (rxMax >= minX && rxMax <= maxX) {
          for (let z = sideZMin; z <= sideZMax; z++) scanCell(rxMax, z)
        }
      }

      if (bestIndex !== TARGET_RESULT_NONE) {
        const leftBoundary = (originCellX - ring) * cellSize
        const rightBoundary = (originCellX + ring + 1) * cellSize
        const bottomBoundary = (originCellZ - ring) * cellSize
        const topBoundary = (originCellZ + ring + 1) * cellSize
        const nearestUnvisited = Math.min(
          qx - leftBoundary,
          rightBoundary - qx,
          qz - bottomBoundary,
          topBoundary - qz,
        )
        if (nearestUnvisited > 0 && nearestUnvisited * nearestUnvisited > bestDistSq) break
      }
    }

    return { index: bestIndex, distSq: bestIndex === TARGET_RESULT_NONE ? Infinity : bestDistSq }
  }

  visitNearbyRings(
    qx: number,
    qz: number,
    maxRadius: number,
    visit: (idx: number) => boolean,
    getStopDistance?: () => number,
  ): boolean {
    if (this.count === 0) return false
    const cellSize = WORKER_GRID_CELL_SIZE
    const originCellX = Math.floor(qx / cellSize)
    const originCellZ = Math.floor(qz / cellSize)
    if (!Number.isFinite(originCellX) || !Number.isFinite(originCellZ)) return false

    const minX = Math.max(this.minCellX, Math.floor((qx - maxRadius) / cellSize))
    const maxX = Math.min(this.maxCellX, Math.floor((qx + maxRadius) / cellSize))
    const minZ = Math.max(this.minCellZ, Math.floor((qz - maxRadius) / cellSize))
    const maxZ = Math.min(this.maxCellZ, Math.floor((qz + maxRadius) / cellSize))
    if (minX > maxX || minZ > maxZ) return false

    const maxRing = Math.max(
      Math.abs(originCellX - minX),
      Math.abs(originCellX - maxX),
      Math.abs(originCellZ - minZ),
      Math.abs(originCellZ - maxZ),
    )
    const nextInCell = this.nextInCell

    const visitCell = (cx: number, cz: number): boolean => {
      let idx = this.cellHead.get(packCellKey(cx, cz))
      while (idx !== undefined && idx !== -1) {
        if (visit(idx)) return true
        idx = nextInCell[idx]
      }
      return false
    }

    for (let ring = 0; ring <= maxRing; ring++) {
      if (ring === 0) {
        if (originCellX >= minX && originCellX <= maxX && originCellZ >= minZ && originCellZ <= maxZ) {
          if (visitCell(originCellX, originCellZ)) return true
        }
      } else {
        const rxMin = originCellX - ring
        const rxMax = originCellX + ring
        const rzMin = originCellZ - ring
        const rzMax = originCellZ + ring
        const clampedXMin = Math.max(minX, rxMin)
        const clampedXMax = Math.min(maxX, rxMax)

        if (rzMin >= minZ && rzMin <= maxZ) {
          for (let x = clampedXMin; x <= clampedXMax; x++) if (visitCell(x, rzMin)) return true
        }
        if (rzMax >= minZ && rzMax <= maxZ) {
          for (let x = clampedXMin; x <= clampedXMax; x++) if (visitCell(x, rzMax)) return true
        }
        const sideZMin = Math.max(minZ, rzMin + 1)
        const sideZMax = Math.min(maxZ, rzMax - 1)
        if (rxMin >= minX && rxMin <= maxX) {
          for (let z = sideZMin; z <= sideZMax; z++) if (visitCell(rxMin, z)) return true
        }
        if (rxMax >= minX && rxMax <= maxX) {
          for (let z = sideZMin; z <= sideZMax; z++) if (visitCell(rxMax, z)) return true
        }
      }

      if (getStopDistance && ring >= 1) {
        const stopDist = getStopDistance()
        if (Number.isFinite(stopDist)) {
          const leftBoundary = (originCellX - ring) * cellSize
          const rightBoundary = (originCellX + ring + 1) * cellSize
          const bottomBoundary = (originCellZ - ring) * cellSize
          const topBoundary = (originCellZ + ring + 1) * cellSize
          const nearestUnvisited = Math.min(
            qx - leftBoundary,
            rightBoundary - qx,
            qz - bottomBoundary,
            topBoundary - qz,
          )
          if (nearestUnvisited > stopDist) break
        }
      }
    }
    return false
  }

  forEach(visit: (idx: number) => boolean): boolean {
    const nextInCell = this.nextInCell
    for (let h = 0; h < this.occupiedHeads.length; h++) {
      let idx = this.occupiedHeads[h]
      while (idx !== -1) {
        if (visit(idx)) return true
        idx = nextInCell[idx]
      }
    }
    return false
  }
}

export class TargetSearchKernel {
  private readonly enemyGrid = new NumericSpatialGrid()
  private readonly townGrid = new NumericSpatialGrid()
  private readonly obstacleIndex = new WorkerObstacleIndex()
  /** Reusable scratch buffers for ring-ordered ranged visibility search. */
  private readonly ringCandIdx: number[] = []
  private readonly ringCandDistSq: number[] = []
  private readonly ringOrder: number[] = []

  syncObstacles(snapshot: StaticObstacleSnapshot): void {
    this.obstacleIndex.loadStatic(snapshot)
  }

  solveSlice(
    req: TargetSearchWorkerRequest,
    outTargets: Int32Array,
    outNearestDistSq: Float32Array,
    outCurrentSight: Uint8Array,
    outVisibleRanged: Int32Array,
    outSeparationXZ?: Float32Array,
  ): void {
    const {
      count, startIndex, endIndex, gateBreachedMask, obstacleRevision, dynObstacleCount,
      posXYZ, flags, sectorAndGate, queryValue, currentTargetIdx, rangedSpeed, rangedMaxDist,
      dynBounds, dynSubBoxStart, dynSubBoxCount, dynSubBoxes, dynMatrixIndex, dynMatrices,
    } = req
    this.enemyGrid.rebuild(count, posXYZ, flags, true)
    this.townGrid.rebuild(count, posXYZ, flags, false)
    this.obstacleIndex.setDynamicFrame(
      dynObstacleCount, dynBounds, dynSubBoxStart, dynSubBoxCount, dynSubBoxes, dynMatrixIndex, dynMatrices,
    )

    const sliceLen = endIndex - startIndex
    for (let local = 0; local < sliceLen; local++) {
      outTargets[local] = TARGET_RESULT_FALLBACK
      outNearestDistSq[local] = Infinity
      outCurrentSight[local] = SightState.UNKNOWN
      outVisibleRanged[local] = TARGET_RESULT_FALLBACK
      if (outSeparationXZ) {
        outSeparationXZ[local * 2] = 0
        outSeparationXZ[local * 2 + 1] = 0
      }
    }

    const obstaclesReady = obstacleRevision >= 0 && this.obstacleIndex.loadedRevision === obstacleRevision
    const interceptRangeSq = WORKER_LOCAL_INTERCEPT_RANGE * WORKER_LOCAL_INTERCEPT_RANGE
    const crossSectorRangeSq = WORKER_CROSS_SECTOR_OVERLAP_RANGE * WORKER_CROSS_SECTOR_OVERLAP_RANGE
    const minRangedSq = WORKER_RANGED_ATTACK_MIN * WORKER_RANGED_ATTACK_MIN
    const sepRadiusSq = WORKER_SEPARATION_RADIUS * WORKER_SEPARATION_RADIUS

    for (let i = startIndex; i < endIndex; i++) {
      const f = flags[i]
      if ((f & ActorFlag.ALIVE) === 0) continue
      const wantsTarget = (f & ActorFlag.QUERY_TARGET) !== 0
      const wantsNearest = (f & ActorFlag.QUERY_NEAREST_HOSTILE) !== 0
      const isRanged = (f & ActorFlag.RANGED) !== 0
      const wantsEagle = (f & ActorFlag.QUERY_EAGLE) !== 0
      if (!wantsTarget && !wantsNearest && !isRanged && !wantsEagle) continue

      const local = i - startIndex
      const hostileGrid = (f & ActorFlag.FACTION_ENEMY) !== 0 ? this.townGrid : this.enemyGrid
      const base = i * 3
      const qx = posXYZ[base]
      const qy = posXYZ[base + 1]
      const qz = posXYZ[base + 2]

      // Compute Boids separation vector across all living neighbors within 1.2m.
      if (outSeparationXZ && (f & ActorFlag.FLYING) === 0) {
        const excludeTarget = !isRanged ? currentTargetIdx[i] : -1
        let sepX = 0
        let sepZ = 0
        let sepCount = 0
        const visitNeighbor = (other: number): boolean => {
          if (other === i || other === excludeTarget) return false
          const ob = other * 3
          const dx = qx - posXYZ[ob]
          const dy = qy - posXYZ[ob + 1]
          const dz = qz - posXYZ[ob + 2]
          const dSq = dx * dx + dy * dy + dz * dz
          if (dSq < sepRadiusSq) {
            const d = Math.sqrt(dSq)
            const hSq = dx * dx + dz * dz
            if (hSq > 1e-12) {
              const scale = (1.5 / Math.max(0.1, d)) / Math.sqrt(hSq)
              sepX += dx * scale
              sepZ += dz * scale
            }
            sepCount++
          }
          return false
        }
        this.enemyGrid.visitNearbyRings(qx, qz, WORKER_SEPARATION_RADIUS, visitNeighbor)
        this.townGrid.visitNearbyRings(qx, qz, WORKER_SEPARATION_RADIUS, visitNeighbor)
        if (sepCount > 0) {
          outSeparationXZ[local * 2] = sepX / sepCount
          outSeparationXZ[local * 2 + 1] = sepZ / sepCount
        }
      }

      if (hostileGrid.isEmpty) {
        if (wantsTarget || wantsEagle) outTargets[local] = TARGET_RESULT_NONE
        outNearestDistSq[local] = Infinity
        if (isRanged && obstaclesReady) outVisibleRanged[local] = TARGET_RESULT_NONE
        continue
      }

      if (wantsTarget) {
        if ((f & ActorFlag.RAMPART_GARRISON) !== 0) {
          const res = hostileGrid.findNearest(qx, qy, qz, posXYZ, flags, i, false, queryValue[i])
          outTargets[local] = res.index
          outNearestDistSq[local] = res.distSq
        } else if ((f & ActorFlag.HAS_PRIORITY) !== 0) {
          const gateIdx = unpackAssignedGate(sectorAndGate[i])
          if (gateIdx === GATE_INDEX_NONE) {
            outTargets[local] = TARGET_RESULT_FALLBACK
          } else {
            const breached = ((gateBreachedMask >> gateIdx) & 1) !== 0
            const selfElevated = (f & ActorFlag.ELEVATED_TOWN) !== 0
            const selfGround = (f & ActorFlag.GROUND_HEIGHT) !== 0
            const preferGround = !isRanged

            let bestPriority = 3
            let bestAirRank = 2
            let bestDistSq = Infinity
            let bestOrder = Infinity
            let bestTarget = TARGET_RESULT_NONE
            let minAnyDistSq = Infinity
            let needsFallback = false

            const consider = (cand: number): boolean => {
              if (cand === i) return false
              const cf = flags[cand]
              const cBase = cand * 3
              const dx = posXYZ[cBase] - qx
              const dy = posXYZ[cBase + 1] - qy
              const dz = posXYZ[cBase + 2] - qz
              const dSq = dx * dx + dy * dy + dz * dz
              if (dSq < minAnyDistSq) minAnyDistSq = dSq
              if ((cf & ActorFlag.FLYING) !== 0) return false
              if (!breached && !selfElevated && dSq > interceptRangeSq) return false
              const targetOutside = (cf & ActorFlag.OUTSIDE_CITY) !== 0
              if (!breached && !targetOutside && !selfElevated) return false

              const targetSector = unpackNearestSector(sectorAndGate[cand])
              const isLocal = targetSector === gateIdx
              const targetGround = (cf & ActorFlag.GROUND_HEIGHT) !== 0
              const targetElevated = (cf & ActorFlag.ELEVATED_TOWN) !== 0

              let prio: number
              if (isLocal && targetGround && dSq <= interceptRangeSq && (targetOutside || breached)) {
                prio = 0
              } else if (!isLocal && targetOutside && targetGround && dSq <= crossSectorRangeSq && selfGround) {
                needsFallback = true
                return true
              } else if (isLocal && selfElevated && targetElevated) {
                prio = 0
              } else if (!breached) {
                return false
              } else if (targetElevated && !selfElevated) {
                prio = 3
              } else if (isLocal) {
                prio = 1
              } else {
                prio = 2
              }

              if (prio > bestPriority) return false
              const airRank = preferGround && (cf & ActorFlag.ELEVATED_OR_FLYING) !== 0 ? 1 : 0
              if (prio === bestPriority && airRank > bestAirRank) return false
              if (
                prio < bestPriority
                || airRank < bestAirRank
                || dSq < bestDistSq
                || (dSq === bestDistSq && cand < bestOrder)
              ) {
                bestPriority = prio
                bestAirRank = airRank
                bestDistSq = dSq
                bestOrder = cand
                bestTarget = cand
              }
              return false
            }

            if (!selfElevated) {
              hostileGrid.visitNearbyRings(
                qx,
                qz,
                WORKER_LOCAL_INTERCEPT_RANGE + WORKER_PRIORITY_SEARCH_MARGIN,
                consider,
                () => (bestPriority === 0 && bestAirRank === 0
                  ? Math.sqrt(Math.max(0, bestDistSq)) + WORKER_PRIORITY_SEARCH_MARGIN
                  : Infinity),
              )
              if (!needsFallback && bestPriority !== 0 && breached) {
                hostileGrid.forEach(consider)
              }
            } else {
              hostileGrid.forEach(consider)
            }

            outTargets[local] = needsFallback ? TARGET_RESULT_FALLBACK : bestTarget
            if (minAnyDistSq < Infinity) outNearestDistSq[local] = minAnyDistSq
          }
        } else {
          const preferGround = !isRanged
          if (preferGround) {
            const groundRes = hostileGrid.findNearest(qx, qy, qz, posXYZ, flags, i, true)
            if (groundRes.index !== TARGET_RESULT_NONE) {
              outTargets[local] = groundRes.index
              outNearestDistSq[local] = groundRes.distSq
            } else {
              const anyRes = hostileGrid.findNearest(qx, qy, qz, posXYZ, flags, i, false)
              outTargets[local] = anyRes.index
              outNearestDistSq[local] = anyRes.distSq
            }
          } else {
            const anyRes = hostileGrid.findNearest(qx, qy, qz, posXYZ, flags, i, false)
            outTargets[local] = anyRes.index
            outNearestDistSq[local] = anyRes.distSq
          }
        }
      } else if (wantsNearest) {
        const nearest = hostileGrid.findNearest(qx, qy, qz, posXYZ, flags, i, false, WORKER_LOCAL_INTERCEPT_RANGE)
        outNearestDistSq[local] = nearest.distSq
      }

      if ((f & ActorFlag.QUERY_CHARGE) !== 0) {
        // Nobody to charge leaves the wider fallback search to the main thread.
        const charge = this.findChargeTarget(
          qx, qy, qz, queryValue[i], (f & ActorFlag.PASSTHROUGH) !== 0, hostileGrid, posXYZ, flags,
        )
        outTargets[local] = charge === TARGET_RESULT_NONE ? TARGET_RESULT_FALLBACK : charge
      } else if (wantsEagle) {
        outTargets[local] = this.findEagleTarget(qx, qy, qz, queryValue[i], hostileGrid, posXYZ, flags)
      }

      // Parallel ballistic LOS & visible alternate target scan for ranged units.
      if (isRanged && obstaclesReady) {
        const speed = rangedSpeed[i]
        const maxRange = rangedMaxDist[i]
        if (speed > 0 && maxRange > WORKER_RANGED_ATTACK_MIN) {
          const maxRangeSq = maxRange * maxRange
          const mountedHigh = (f & ActorFlag.MOUNTED_HIGH) !== 0
          const curIdx = currentTargetIdx[i]
          let currentClear = false

          if (curIdx >= 0 && curIdx < count && (flags[curIdx] & ActorFlag.ALIVE) !== 0) {
            const tb = curIdx * 3
            const tx = posXYZ[tb]
            const ty = posXYZ[tb + 1]
            const tz = posXYZ[tb + 2]
            const dx = tx - qx
            const dy = ty - qy
            const dz = tz - qz
            const dSq = dx * dx + dy * dy + dz * dz
            if (dSq >= minRangedSq && dSq <= maxRangeSq) {
              currentClear = this.obstacleIndex.isRangedBallisticPathClear(
                qx, qy, qz, tx, ty, tz, speed, mountedHigh,
              )
              outCurrentSight[local] = currentClear ? SightState.CLEAR : SightState.BLOCKED
            }
          }

          // When the current target is blocked (or a rampart archer has no clear target),
          // find the nearest unobstructed hostile target in range using ring expansion.
          const holdsRampart = (f & ActorFlag.HOLDS_RAMPART_FIRE) !== 0
          if (!currentClear && (outCurrentSight[local] === SightState.BLOCKED || holdsRampart)) {
            outVisibleRanged[local] = this.findNearestVisibleRangedTarget(
              i, qx, qy, qz, curIdx, speed, mountedHigh, minRangedSq, maxRange, maxRangeSq,
              hostileGrid, posXYZ,
            )
          }
        }
      }
    }
  }

  /** The best-scoring hostile on the ground within the widest charge search. */
  private findChargeTarget(
    qx: number, qy: number, qz: number, yaw: number, passthrough: boolean,
    hostileGrid: NumericSpatialGrid, posXYZ: Float32Array, flags: Uint32Array,
  ): number {
    const forwardX = Math.sin(yaw)
    const forwardZ = Math.cos(yaw)
    const factor = cavalryScoreFactor(passthrough)
    let best = TARGET_RESULT_NONE
    let bestScore = Infinity
    hostileGrid.visitNearbyRings(qx, qz, CAVALRY_SEARCH_MAX, cand => {
      if ((flags[cand] & ActorFlag.ELEVATED_OR_FLYING) !== 0) return false
      const base = cand * 3
      const dx = posXYZ[base] - qx
      const dy = posXYZ[base + 1] - qy
      const dz = posXYZ[base + 2] - qz
      const flatSq = dx * dx + dz * dz
      if (flatSq + dy * dy > CAVALRY_SEARCH_MAX * CAVALRY_SEARCH_MAX) return false
      if (flatSq >= .0001 && flatSq * factor * factor >= bestScore * bestScore) return false
      const score = scoreCavalryTargetWithForward(qx, qz, forwardX, forwardZ, posXYZ[base], posXYZ[base + 2], passthrough)
      if (score < bestScore) { bestScore = score; best = cand }
      return false
    }, () => bestScore / factor)
    return best
  }

  /** Nearest airborne hostile in range, else the nearest one on the ground. */
  private findEagleTarget(
    qx: number, qy: number, qz: number, range: number,
    hostileGrid: NumericSpatialGrid, posXYZ: Float32Array, flags: Uint32Array,
  ): number {
    let best = TARGET_RESULT_NONE
    let bestSq = range * range + 1e-6
    let bestAirborne = false
    hostileGrid.visitNearbyRings(qx, qz, range, cand => {
      const airborne = (flags[cand] & ActorFlag.AIRBORNE) !== 0
      if (bestAirborne && !airborne) return false
      const base = cand * 3
      const dx = posXYZ[base] - qx
      const dy = posXYZ[base + 1] - qy
      const dz = posXYZ[base + 2] - qz
      const dSq = dx * dx + dy * dy + dz * dz
      if (dSq > range * range || airborne === bestAirborne && dSq >= bestSq) return false
      best = cand; bestSq = dSq; bestAirborne = airborne
      return false
    })
    return best
  }

  private findNearestVisibleRangedTarget(
    selfIdx: number,
    qx: number, qy: number, qz: number,
    excludeCurIdx: number,
    speed: number,
    mountedHigh: boolean,
    minRangeSq: number,
    maxRange: number,
    maxRangeSq: number,
    hostileGrid: NumericSpatialGrid,
    posXYZ: Float32Array,
  ): number {
    let bestIdx = TARGET_RESULT_NONE
    let bestDistSq = maxRangeSq + 1
    const cIdx = this.ringCandIdx
    const cDist = this.ringCandDistSq
    const order = this.ringOrder

    cIdx.length = 0
    cDist.length = 0

    hostileGrid.visitNearbyRings(
      qx,
      qz,
      maxRange,
      cand => {
        if (cand === selfIdx || cand === excludeCurIdx) return false
        const cb = cand * 3
        const dx = posXYZ[cb] - qx
        const dy = posXYZ[cb + 1] - qy
        const dz = posXYZ[cb + 2] - qz
        const dSq = dx * dx + dy * dy + dz * dz
        if (dSq < minRangeSq || dSq > maxRangeSq || dSq >= bestDistSq) return false
        if (this.obstacleIndex.isRangedBallisticPathClear(
          qx, qy, qz, posXYZ[cb], posXYZ[cb + 1], posXYZ[cb + 2],
          speed, mountedHigh,
        )) {
          bestDistSq = dSq
          bestIdx = cand
        }
        return false
      },
      () => (bestIdx !== TARGET_RESULT_NONE ? Math.sqrt(bestDistSq) : Infinity),
    )

    // Keep unused scratch references silent.
    order.length = 0
    return bestIdx
  }
}
