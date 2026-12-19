import { TownLayeredNavigation } from './TownLayeredNavigation'
import type { TownRampartLayout } from '../town/TownRamparts'
import { obstacleTopologyRevision } from '../world/ObstacleTopology'
import {
  NavigationGrid,
  type NavigationCell,
  type NavigationGridOptions,
} from './NavigationGrid'
import type * as THREE from 'three'
import {
  getTerrainHeight,
  getWalkRampHeight,
  PLAYABLE_WORLD_BOUND,
  WALK_SURFACE_STEP_UP,
  type ObstacleData,
  type WalkRampSurface,
} from '../world/Terrain'
import { OutpostLayeredNavigation } from './OutpostLayeredNavigation'
import type { OutpostWalkwayLayout } from '../campaign/CampaignOutpostWalkways'

export type NavigationPathQueryResult =
  | { status: 'path'; path: NavigationCell[] }
  | { status: 'pending' }
  | { status: 'unreachable' }

/**
 * A* searches may start while this frame's searches have spent less than this many
 * milliseconds; the first search of a frame always runs so the queue keeps moving.
 * Counting searches instead under-serves open ground (~0.1ms each) and lets a few
 * long detours (several ms each) stall a large battle's frame.
 */
export const NAV_PATH_SEARCH_MS_PER_FRAME = 3

export interface NavigationPathBudget {
  msPerFrame: number
  /** Monotonic milliseconds; production uses performance.now. */
  now?: () => number
}
export const NAV_PATH_GROUP_CELLS = 2
export const NAV_SHARED_PATH_CACHE_LIMIT = 2048

/**
 * A position whose own cell is sealed looks this far for open ground it can walk to in a
 * straight line. Wide enough to leave any nav-only seal band; walls still bound the search.
 */
export const NAV_ESCAPE_RADIUS_CELLS = 6
/** openGroundCell tests this many nearest cells by selection before sorting the rest. */
const NAV_ESCAPE_LAZY_PICKS = 8
/** Solids lower than this above the ground at the walker stand in its way. */
const NAV_ESCAPE_BODY_HEIGHT = 1.8
/** Spacing of the height samples a straight escape line takes across walk surfaces. */
const NAV_ESCAPE_LEDGE_STEP = .25
const SOLID_FOOTPRINT_CELL_SIZE = 8
const SOLID_CELL_OFFSET = 0x2000000
const SOLID_CELL_SPAN = 0x4000000

function packSolidCellKey(cx: number, cz: number): number {
  return (cx + SOLID_CELL_OFFSET) * SOLID_CELL_SPAN + (cz + SOLID_CELL_OFFSET)
}

/** A watchtower floor this far above the ground counts as a firing post; its ground floor does not. */
const WATCHTOWER_FIRE_POST_HEIGHT = 3

export class NavigationWorld {
  readonly grid: NavigationGrid

  private _revision = 0
  private obstacleCount = -1
  private obstacleRevision = -1
  private obstacleSource: readonly ObstacleData[] | undefined
  private readonly dynamicFootprints = new Map<ObstacleData, Int32Array>()
  private readonly scratchFootprint = new Int32Array(4)
  private componentIds: Int32Array
  private readonly componentQueue: Int32Array
  private pathSearchesThisFrame = 0
  private pathSearchMsThisFrame = 0
  private pathSearchesDeferred = false
  /** A production default with a per-world override for tests and platform profiles. */
  private readonly pathSearchMsPerFrame: number
  private readonly now: () => number
  private readonly sharedPathCache = new Map<number | string, NavigationCell[] | null>()
  private readonly pendingPathOwners = new Map<object, { start: { x: number; z: number }; goal: { x: number; z: number } }>()
  /** Physically solid ground footprints (walls, posts, props), for the sealed-cell escape. */
  private solidFootprints: readonly THREE.Box3[] = []
  private readonly solidFootprintCells = new Map<number, number[]>()
  private solidFootprintSeen = new Uint32Array(0)
  private solidFootprintStamp = 0
  /** openGroundCell results since the last beginFrame, resumePathSearches, sync or rebuild. */
  private readonly escapeMemo = new Map<string, NavigationCell | null>()
  /** openGroundCell scratch: candidate cells and their distance, reused across calls. */
  private readonly escapeX = new Int32Array((2 * NAV_ESCAPE_RADIUS_CELLS + 1) ** 2)
  private readonly escapeZ = new Int32Array((2 * NAV_ESCAPE_RADIUS_CELLS + 1) ** 2)
  private readonly escapeDistSq = new Float64Array((2 * NAV_ESCAPE_RADIUS_CELLS + 1) ** 2)
  private readonly escapeOrder: number[] = []
  private walkLedges: readonly WalkRampSurface[] = []
  private walkLedgeBoxes: readonly THREE.Box3[] = []
  private readonly walkLedgeCells = new Map<number, number[]>()
  private walkLedgeSeen = new Uint32Array(0)
  private walkLedgeStamp = 0
  townNav: TownLayeredNavigation | null = null
  setTownRamparts(layout: TownRampartLayout): void { this.townNav = new TownLayeredNavigation(layout, (a, b) => this.areConnected(a, b)) }

  private _outpostNav: OutpostLayeredNavigation | null = null

  get outpostNav(): OutpostLayeredNavigation | null {
    return this._outpostNav
  }

  setOutpostWalkways(layout: OutpostWalkwayLayout | null): void {
    this._outpostNav = layout ? new OutpostLayeredNavigation(layout, (a, b) => this.areConnected(a, b)) : null
  }

  /** A wall walk, gatehouse, upper watchtower floor or Outpost rampart: a firing post above the field. */
  isElevatedFirePost(p: THREE.Vector3): boolean {
    const town = this.townNav
    if (town && (town.isElevated(p)
      || (town.watchtower?.surfaceAt(p) ?? -1) >= 0 && p.y - getTerrainHeight(p.x, p.z) > WATCHTOWER_FIRE_POST_HEIGHT)) return true
    const layer = this._outpostNav?.getNavLayer(p)
    return layer === 'rampart_left' || layer === 'rampart_right' || layer === 'rampart_gate'
  }

  constructor(bounds: NavigationGridOptions = {
    minX: -PLAYABLE_WORLD_BOUND,
    maxX: PLAYABLE_WORLD_BOUND,
    minZ: -PLAYABLE_WORLD_BOUND,
    maxZ: PLAYABLE_WORLD_BOUND,
  }, budget: NavigationPathBudget = { msPerFrame: NAV_PATH_SEARCH_MS_PER_FRAME }) {
    if (!Number.isFinite(budget.msPerFrame) || budget.msPerFrame <= 0) throw new RangeError('msPerFrame must be a positive number')
    this.pathSearchMsPerFrame = budget.msPerFrame
    this.now = budget.now ?? (() => performance.now())
    this.grid = new NavigationGrid(bounds)
    this.componentIds = new Int32Array(this.grid.cellCount)
    this.componentIds.fill(-1)
    this.componentQueue = new Int32Array(this.grid.cellCount)
  }

  get revision(): number {
    return this._revision
  }

  beginFrame(deferSearches = false): void {
    this.escapeMemo.clear()
    this.pathSearchesThisFrame = 0
    this.pathSearchMsThisFrame = 0
    this.pathSearchesDeferred = deferSearches
    if (!deferSearches) this.drainWaitingOwners()
  }

  /** Moving Town carriers finish their topology update before spending this
   * frame's existing budget. Cached paths remain usable during early updates. */
  resumePathSearches(): void {
    // Carriers have just moved: escape lookups read their live boxes and ramp surfaces.
    this.escapeMemo.clear()
    if (!this.pathSearchesDeferred) return
    this.pathSearchesDeferred = false
    this.drainWaitingOwners()
  }

  /** Time spent in this frame's searches, not wall time, so other frame work never starves A*. */
  private searchBudgetLeft(): boolean {
    return this.pathSearchesThisFrame === 0 || this.pathSearchMsThisFrame < this.pathSearchMsPerFrame
  }

  private drainWaitingOwners(): void {
    // Admit deferred followers before earlier actors can consume this frame's
    // budget again. Map insertion order gives each waiting owner a turn;
    // repeated requests update its destination without moving it to the rear.
    const waiting = this.pendingPathOwners.size
    for (let index = 0; index < waiting && this.searchBudgetLeft(); index++) {
      const next = this.pendingPathOwners.entries().next().value
      if (!next) break
      const [owner, request] = next
      this.pendingPathOwners.delete(owner)
      this.computePath(request.start, request.goal)
    }
  }

  /**
   * Obstacle creation/destruction and gate open/close all change the shared
   * obstacle collection revision or length. Rebuild only when topology changes.
   */
  sync(obstacles: readonly ObstacleData[]): boolean {
    // Box edits that keep topology (roof damage) still change escape lookups.
    this.escapeMemo.clear()
    if (obstacles === this.obstacleSource && obstacles.length === this.obstacleCount
      && obstacleTopologyRevision(obstacles) === this.obstacleRevision) {
      // Only blocking dynamic bodies need observation. Sub-cell motion and
      // height changes do not alter ground topology or invalidate every route.
      let changed = false
      for (const [obstacle, footprint] of this.dynamicFootprints) {
        if (obstacle.navigationPassable) {
          changed = true; break
        }
        this.grid.writeBoxCellRange(obstacle.navigationBox ?? obstacle.box, this.scratchFootprint)
        if (
          this.scratchFootprint[0] !== footprint[0]
          || this.scratchFootprint[1] !== footprint[1]
          || this.scratchFootprint[2] !== footprint[2]
          || this.scratchFootprint[3] !== footprint[3]
        ) {
          changed = true; break
        }
      }
      if (!changed) return false
    }
    this.rebuild(obstacles)
    return true
  }

  rebuild(obstacles: readonly ObstacleData[]): void {
    this.escapeMemo.clear()
    this.grid.clear()
    this.dynamicFootprints.clear()
    this.solidFootprints = obstacles.flatMap(obstacle =>
      obstacle.navigationPassable || obstacle.physicalPassable || obstacle.walkSurface ? [] : [obstacle.box])
    this.solidFootprintCells.clear()
    if (this.solidFootprintSeen.length < this.solidFootprints.length) {
      this.solidFootprintSeen = new Uint32Array(Math.max(this.solidFootprints.length, 256))
    }
    this.solidFootprintStamp = 0
    const invSolidCell = 1 / SOLID_FOOTPRINT_CELL_SIZE
    for (let i = 0; i < this.solidFootprints.length; i++) {
      const box = this.solidFootprints[i]
      const minCX = Math.floor(box.min.x * invSolidCell)
      const maxCX = Math.floor(box.max.x * invSolidCell)
      const minCZ = Math.floor(box.min.z * invSolidCell)
      const maxCZ = Math.floor(box.max.z * invSolidCell)
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const key = packSolidCellKey(cx, cz)
          let cell = this.solidFootprintCells.get(key)
          if (!cell) {
            cell = []
            this.solidFootprintCells.set(key, cell)
          }
          cell.push(i)
        }
      }
    }
    this.indexWalkLedges(obstacles)
    for (const obstacle of obstacles) {
      if (obstacle.navigationPassable) continue
      const box = obstacle.navigationBox ?? obstacle.box
      this.grid.setBlockedBox(box, true)
      if (obstacle.dynamic) {
        const footprint = new Int32Array(4)
        this.grid.writeBoxCellRange(box, footprint)
        this.dynamicFootprints.set(obstacle, footprint)
      }
    }
    this._rebuildComponents()
    this.sharedPathCache.clear()
    // Waiting work stores coordinates, never a path through old topology, so it
    // keeps its place: a felled tree or moving vehicle must not send everyone
    // still waiting behind actors that already hold a route, or frequent
    // rebuilds starve the rear of a large order indefinitely.
    this.obstacleCount = obstacles.length
    this.obstacleSource = obstacles
    this.obstacleRevision = obstacleTopologyRevision(obstacles)
    this._revision++
  }

  queryPath(
    startPosition: { x: number; z: number },
    goalPosition: { x: number; z: number },
    owner?: object,
  ): NavigationPathQueryResult {
    const result = this.computePath(startPosition, goalPosition)
    if (owner) {
      if (result.status === 'pending') this.pendingPathOwners.set(owner,
        { start: { ...startPosition }, goal: { ...goalPosition } })
      else this.pendingPathOwners.delete(owner)
    }
    return result
  }

  private computePath(startPosition: { x: number; z: number }, goalPosition: { x: number; z: number }): NavigationPathQueryResult {
    const startCell = this.snapCell(startPosition, 2)
    const goalCell = this.snapCell(goalPosition, 3, true)
    if (!startCell || !goalCell) return { status: 'unreachable' }

    const startComponent = this._componentId(startCell)
    const goalComponent = this._componentId(goalCell)
    if (
      startComponent < 0
      || goalComponent < 0
      || startComponent !== goalComponent
    ) {
      // Important performance fast-path: do not run a full A* search when the
      // static topology already proves these positions are disconnected.
      return { status: 'unreachable' }
    }

    const cacheKey = this._sharedPathKey(
      startCell,
      goalCell,
      startComponent,
      goalComponent,
    )
    if (this.sharedPathCache.has(cacheKey)) {
      const cached = this.sharedPathCache.get(cacheKey) ?? null
      return cached
        ? { status: 'path', path: cached }
        : { status: 'unreachable' }
    }

    if (this.pathSearchesDeferred || !this.searchBudgetLeft()) {
      return { status: 'pending' }
    }
    const searchStart = this.now()
    const path = this.grid.findPathCells(startCell, goalCell)
    this.pathSearchesThisFrame++
    this.pathSearchMsThisFrame += Math.max(0, this.now() - searchStart)
    if (!this.sharedPathCache.has(cacheKey) && this.sharedPathCache.size >= NAV_SHARED_PATH_CACHE_LIMIT) {
      const oldest = this.sharedPathCache.keys().next().value
      if (oldest !== undefined) this.sharedPathCache.delete(oldest)
    }
    this.sharedPathCache.set(cacheKey, path)
    return path
      ? { status: 'path', path }
      : { status: 'unreachable' }
  }

  areConnected(
    startPosition: { x: number; z: number },
    goalPosition: { x: number; z: number },
  ): boolean {
    const startCell = this.snapCell(startPosition, 2)
    const goalCell = this.snapCell(goalPosition, 3, true)
    if (!startCell || !goalCell) return false

    const startComponent = this._componentId(startCell)
    const goalComponent = this._componentId(goalCell)
    return startComponent >= 0 && startComponent === goalComponent
  }

  /** Component of a walkable position; blocked NPC spawn points may snap nearby. */
  componentAt(position: { x: number; z: number }): number {
    const cell = this.snapCell(position, 2)
    return cell ? this._componentId(cell) : -1
  }

  /**
   * True when a walker whose feet are at `from.y` cannot walk straight to `to` because a walk
   * surface (ramp, floor slab, rampart deck) on the way stands higher than it can step up.
   * Dropping off a surface is not blocked; climbing its raised side is.
   */
  ledgeBlocksStep(from: { x: number; y: number; z: number }, to: { x: number; z: number }): boolean {
    return this.ledgeBetween(from.x, from.z, to.x, to.z, from.y)
  }

  /**
   * The cell a position routes from or to. A position on a sealed cell (a nav-only band, or a
   * coarse cell a wall overlaps) takes the nearest walkable cell it can reach in a straight line
   * without crossing a solid, so it neither freezes on open ground nor snaps through a wall.
   * Only when no such cell is near does it fall back to the plain nearest walkable cell.
   */
  private snapCell(position: { x: number; z: number }, radiusCells: number, goal = false): NavigationCell | null {
    const grid = this.grid
    const origin = grid.worldToCell(position)
    if (!origin) return null
    if (!grid.isBlocked(origin)) return origin
    return this.openGroundCell(position, origin, goal) ?? grid.findNearestWalkableCell(position, radiusCells)
  }

  /**
   * A start walks from `position` to the chosen cell, a goal from the cell to `position`: either
   * way the straight line must not climb a walk surface's raised side, or a walker beside a ramp
   * routes onto the ramp (or toward a goal up on it) through that side and stays pressed against it.
   */
  private openGroundCell(position: { x: number; z: number; y?: number }, origin: NavigationCell, goal = false): NavigationCell | null {
    // Many actors look up the same blocked position (often a shared target) in one update, and
    // most of those lookups test every candidate and fail. Obstacles and ramps do not move between
    // beginFrame/resumePathSearches/sync/rebuild, so the same input gives the same cell until then.
    const y = goal || typeof position.y !== 'number' || !Number.isFinite(position.y) ? '' : position.y
    const key = `${position.x},${position.z},${goal ? 1 : 0},${y}`
    let cell = this.escapeMemo.get(key)
    if (cell === undefined) {
      cell = this.findOpenGroundCell(position, origin, goal)
      this.escapeMemo.set(key, cell)
    }
    return cell && { x: cell.x, z: cell.z }
  }

  private findOpenGroundCell(position: { x: number; z: number }, origin: NavigationCell, goal: boolean): NavigationCell | null {
    const grid = this.grid, reach = NAV_ESCAPE_RADIUS_CELLS
    const xs = this.escapeX, zs = this.escapeZ, distSq = this.escapeDistSq
    let count = 0
    for (let z = Math.max(0, origin.z - reach); z <= Math.min(grid.height - 1, origin.z + reach); z++) {
      for (let x = Math.max(0, origin.x - reach); x <= Math.min(grid.width - 1, origin.x + reach); x++) {
        if (grid.isBlockedXZ(x, z)) continue
        const dx = grid.minX + (x + .5) * grid.cellSize - position.x, dz = grid.minZ + (z + .5) * grid.cellSize - position.z
        xs[count] = x; zs[count] = z; distSq[count] = dx * dx + dz * dz
        count++
      }
    }
    if (!count) return null
    // Nearest first, ties by z then x: cells are unique, so this is a strict total order and
    // testing in it matches a full sort. Most lookups pass on the first few picks, so pick the
    // minimum lazily and sort what is left only when those fail.
    const before = (a: number, b: number) => distSq[a] - distSq[b] || zs[a] - zs[b] || xs[a] - xs[b]
    const order = this.escapeOrder
    order.length = count
    for (let i = 0; i < count; i++) order[i] = i
    const ground = getTerrainHeight(position.x, position.z)
    const stand = goal ? 0 : this.standHeight(position, ground)
    const passes = (candidate: number): boolean => {
      const toX = grid.minX + (xs[candidate] + .5) * grid.cellSize, toZ = grid.minZ + (zs[candidate] + .5) * grid.cellSize
      if (this.solidBetween(position.x, position.z, toX, toZ, ground)) return false
      return !(goal
        ? this.ledgeBetween(toX, toZ, position.x, position.z, this.standHeight({ x: toX, z: toZ }, getTerrainHeight(toX, toZ)))
        : this.ledgeBetween(position.x, position.z, toX, toZ, stand))
    }
    const lazyPicks = Math.min(count, NAV_ESCAPE_LAZY_PICKS)
    for (let i = 0; i < lazyPicks; i++) {
      let best = i
      for (let j = i + 1; j < count; j++) if (before(order[j], order[best]) < 0) best = j
      const pick = order[best]; order[best] = order[i]; order[i] = pick
      if (passes(pick)) return { x: xs[pick], z: zs[pick] }
    }
    if (lazyPicks === count) return null
    const rest = order.slice(lazyPicks).sort(before)
    for (const candidate of rest) if (passes(candidate)) return { x: xs[candidate], z: zs[candidate] }
    return null
  }


  private indexWalkLedges(obstacles: readonly ObstacleData[]): void {
    const ledges: WalkRampSurface[] = [], boxes: THREE.Box3[] = []
    this.walkLedgeCells.clear()
    const inv = 1 / SOLID_FOOTPRINT_CELL_SIZE
    for (const obstacle of obstacles) {
      const surface = obstacle.walkSurface
      if (!surface) continue
      const index = ledges.push(surface) - 1
      const box = obstacle.box
      boxes.push(box)
      for (let cx = Math.floor(box.min.x * inv); cx <= Math.floor(box.max.x * inv); cx++) {
        for (let cz = Math.floor(box.min.z * inv); cz <= Math.floor(box.max.z * inv); cz++) {
          const key = packSolidCellKey(cx, cz)
          let cell = this.walkLedgeCells.get(key)
          if (!cell) {
            cell = []
            this.walkLedgeCells.set(key, cell)
          }
          cell.push(index)
        }
      }
    }
    this.walkLedges = ledges
    this.walkLedgeBoxes = boxes
    if (this.walkLedgeSeen.length < ledges.length) this.walkLedgeSeen = new Uint32Array(Math.max(ledges.length, 64))
    this.walkLedgeStamp = 0
  }

  /** Feet height of a walker: its own y when given, else the highest walk surface or ground under it. */
  private standHeight(position: { x: number; z: number; y?: number }, ground: number): number {
    if (typeof position.y === 'number' && Number.isFinite(position.y)) return position.y
    const cell = this.walkLedgeCells.get(packSolidCellKey(
      Math.floor(position.x / SOLID_FOOTPRINT_CELL_SIZE), Math.floor(position.z / SOLID_FOOTPRINT_CELL_SIZE)))
    let stand = ground
    if (cell) for (const index of cell) {
      const height = getWalkRampHeight(this.walkLedges[index], position.x, position.z)
      if (height !== null && height > stand) stand = height
    }
    return stand
  }

  /**
   * True when a straight line from a walker standing at `stand` meets a walk surface (ramp,
   * floor slab, rampart deck) too high to step onto: the raised side of a ramp is a ledge, not
   * open ground, even though the surface itself is walkable from its low end.
   */
  private ledgeBetween(ax: number, az: number, bx: number, bz: number, stand: number): boolean {
    if (this.walkLedges.length === 0) return false
    const length = Math.hypot(bx - ax, bz - az)
    if (length === 0) return false
    const limit = stand + WALK_SURFACE_STEP_UP
    const steps = Math.max(1, Math.ceil(length / NAV_ESCAPE_LEDGE_STEP))
    const minX = Math.min(ax, bx), maxX = Math.max(ax, bx), minZ = Math.min(az, bz), maxZ = Math.max(az, bz)
    const inv = 1 / SOLID_FOOTPRINT_CELL_SIZE
    this.walkLedgeStamp++
    if (this.walkLedgeStamp === 0) {
      this.walkLedgeSeen.fill(0)
      this.walkLedgeStamp = 1
    }
    const stamp = this.walkLedgeStamp, seen = this.walkLedgeSeen
    for (let cx = Math.floor(minX * inv); cx <= Math.floor(maxX * inv); cx++) {
      for (let cz = Math.floor(minZ * inv); cz <= Math.floor(maxZ * inv); cz++) {
        const cell = this.walkLedgeCells.get(packSolidCellKey(cx, cz))
        if (!cell) continue
        for (let k = 0; k < cell.length; k++) {
          const index = cell[k]
          if (seen[index] === stamp) continue
          seen[index] = stamp
          const box = this.walkLedgeBoxes[index]
          if (box.max.y <= limit || box.max.x < minX || box.min.x > maxX || box.max.z < minZ || box.min.z > maxZ) continue
          const surface = this.walkLedges[index]
          for (let i = 1; i <= steps; i++) {
            const t = i / steps
            const height = getWalkRampHeight(surface, ax + (bx - ax) * t, az + (bz - az) * t)
            if (height !== null && height > limit) return true
          }
        }
      }
    }
    return false
  }

  private solidBetween(ax: number, az: number, bx: number, bz: number, ground: number): boolean {
    if (this.solidFootprints.length === 0) return false
    const minX = Math.min(ax, bx), maxX = Math.max(ax, bx), minZ = Math.min(az, bz), maxZ = Math.max(az, bz)
    const inv = 1 / SOLID_FOOTPRINT_CELL_SIZE
    const minCX = Math.floor(minX * inv), maxCX = Math.floor(maxX * inv)
    const minCZ = Math.floor(minZ * inv), maxCZ = Math.floor(maxZ * inv)
    this.solidFootprintStamp++
    if (this.solidFootprintStamp === 0) {
      this.solidFootprintSeen.fill(0)
      this.solidFootprintStamp = 1
    }
    const stamp = this.solidFootprintStamp
    const footprints = this.solidFootprints
    const seen = this.solidFootprintSeen
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const cell = this.solidFootprintCells.get(packSolidCellKey(cx, cz))
        if (!cell) continue
        for (let k = 0; k < cell.length; k++) {
          const idx = cell[k]
          if (seen[idx] === stamp) continue
          seen[idx] = stamp
          const box = footprints[idx]
          if (box.max.x < minX || box.min.x > maxX || box.max.z < minZ || box.min.z > maxZ) continue
          if (box.min.y >= ground + NAV_ESCAPE_BODY_HEIGHT || box.max.y <= ground + .2) continue
          if (segmentCrossesRect(ax, az, bx, bz, box.min.x, box.min.z, box.max.x, box.max.z)) return true
        }
      }
    }
    return false
  }

  private _componentId(cell: NavigationCell): number {
    return this.componentIds[cell.z * this.grid.width + cell.x]
  }

  private _sharedPathKey(
    start: NavigationCell,
    goal: NavigationCell,
    startComponent: number,
    goalComponent: number,
  ): number | string {
    const startGroupX = Math.floor(start.x / NAV_PATH_GROUP_CELLS)
    const startGroupZ = Math.floor(start.z / NAV_PATH_GROUP_CELLS)
    const goalGroupX = Math.floor(goal.x / NAV_PATH_GROUP_CELLS)
    const goalGroupZ = Math.floor(goal.z / NAV_PATH_GROUP_CELLS)
    const groupWidth = Math.ceil(this.grid.width / NAV_PATH_GROUP_CELLS)
    const groupHeight = Math.ceil(this.grid.height / NAV_PATH_GROUP_CELLS)
    const groupCount = groupWidth * groupHeight
    if (startComponent === goalComponent && startComponent >= 0 && startComponent < 1048576 && groupCount <= 65536) {
      const startGroupIdx = startGroupZ * groupWidth + startGroupX
      const goalGroupIdx = goalGroupZ * groupWidth + goalGroupX
      return (startComponent * 65536 + startGroupIdx) * 65536 + goalGroupIdx
    }
    return `${startComponent}:${startGroupX},${startGroupZ}>${goalComponent}:${goalGroupX},${goalGroupZ}`
  }

  private _rebuildComponents(): void {
    this.grid.labelComponents(this.componentIds, this.componentQueue)
  }
}

/** Slab test of segment a→b against an X/Z rectangle. */
function segmentCrossesRect(ax: number, az: number, bx: number, bz: number,
  minX: number, minZ: number, maxX: number, maxZ: number): boolean {
  let t0 = 0, t1 = 1
  const dx = bx - ax, dz = bz - az
  for (const [origin, delta, min, max] of [[ax, dx, minX, maxX], [az, dz, minZ, maxZ]] as const) {
    if (Math.abs(delta) < 1e-9) {
      if (origin <= min || origin >= max) return false
      continue
    }
    let near = (min - origin) / delta, far = (max - origin) / delta
    if (near > far) [near, far] = [far, near]
    t0 = Math.max(t0, near); t1 = Math.min(t1, far)
    if (t0 >= t1) return false
  }
  return true
}
