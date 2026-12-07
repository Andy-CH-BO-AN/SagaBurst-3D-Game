import { townRampartHeight } from '../town/TownRamparts'
import * as THREE from 'three'
import type { TacticalOrder } from './TacticalOrder'
import type { ArmyCommandTarget } from './CommandTarget'
import {
  assignBattleFormation,
  BATTLE_FORMATION,
  battleFormationRank,
  battleShieldPose,
  corridorColumns,
  initialBattleFormationSeats,
  CorridorWidth,
  turnHeading,
  wallColumns,
  wallRows,
  type BattleFormationKind,
  type BattleFormationWall,
  type BattleFormationSeatState,
  type BattleFormationSlot,
  type BattleFormationTraits,
} from './BattleFormation'
import type { NavigationWorld } from '../navigation/NavigationWorld'
import { getOutpostNavLayer, isRampartLayer, layerSide } from '../navigation/OutpostLayeredNavigation'
import { getTerrainHeight, getWalkRampHeight, type ObstacleData, type WalkRampSurface } from '../world/Terrain'

/** The parts of an NPC a battle formation drives. */
export interface BattleFormationActor {
  readonly name: string
  readonly dead: boolean
  readonly combatPosition: THREE.Vector3
  readonly tacticalOrder: TacticalOrder
  readonly isMounted: boolean
  battleFormation: BattleFormationSeatState | null
  holdBattleFormationSeat(seat: BattleFormationSeatState, position: THREE.Vector3, facing: THREE.Vector3, speedLimit: number): void
  setTacticalOrder(order: TacticalOrder): void
}

/** Who the formation follows on Follow me: the player. */
export interface BattleFormationLeader {
  readonly combatPosition: THREE.Vector3
  readonly group: { readonly rotation: { readonly y: number } }
  readonly dead?: boolean
}

export type BattleFormationMode = 'hold' | 'advance' | 'charge' | 'follow'

interface Member<A extends BattleFormationActor> {
  actor: A
  traits: BattleFormationTraits
  seat: BattleFormationSeatState
  slot: BattleFormationSlot
  /** Order to resume when the formation is dissolved. */
  restore: TacticalOrder
  /** Seated at least once; from then on, losing the seat means another order took him away. */
  placed: boolean
}

/** Paces in m/s. Soldiers off their seat may close in a little faster than the anchor moves. */
const PACE = {
  testudo: { advance: 1.6, follow: 4.2, hold: 4.8, catchUp: 1.4, cohesion: 2.5 },
  wedge: { advance: 6, follow: 8, hold: 8, catchUp: 2.5, cohesion: 6 },
} as const

const scratch = { right: new THREE.Vector3(), forward: new THREE.Vector3(), point: new THREE.Vector3(), seat: new THREE.Vector3() }

class LiveBattleFormation<A extends BattleFormationActor> {
  mode: BattleFormationMode = 'hold'
  readonly anchor: THREE.Vector3
  heading: number
  readonly members: Member<A>[] = []
  private readonly corridor = new CorridorWidth()
  private refillAt: number | null = null
  private retargetIn = 0
  private goal: THREE.Vector3 | null = null
  /** When the front rank last touched an enemy; the march resumes only after a quiet spell. */
  private frontContactAt = -Infinity
  private waypoint: THREE.Vector3 | null = null
  private elapsed = 0
  private columns = Infinity
  private seated = false
  private measured = false
  /** Formed up along a wall walk, facing out; null on open ground. */
  private wall: (BattleFormationWall & { line: WallLine }) | null = null

  constructor(readonly id: number, readonly kind: BattleFormationKind, readonly target: ArmyCommandTarget,
    center: THREE.Vector3, forward: THREE.Vector3) {
    this.anchor = center.clone()
    this.heading = Math.atan2(forward.x, forward.z)
  }

  join(actor: A, traits: BattleFormationTraits): void {
    const seat: BattleFormationSeatState = { commandId: this.id, shieldPose: null, meleeOnly: this.kind === 'wedge' && traits.ranged,
      sprint: false, contact: false, target: null }
    this.members.push({ actor, traits, seat, restore: actor.tacticalOrder === 'formation' ? 'defend' : actor.tacticalOrder,
      slot: { row: 0, column: 0, lateral: 0, back: 0 }, placed: false })
  }

  /** Seats everyone for the current head count and corridor. */
  relayout(): void {
    const forward = { x: Math.sin(this.heading), z: Math.cos(this.heading) }
    const seats = this.seated
      ? this.members.map(member => ({ id: member.actor.name, rank: battleFormationRank(this.kind, member.traits),
        previous: { row: member.slot.row, lateral: member.slot.lateral } }))
      : initialBattleFormationSeats(this.kind, this.members.map(member => ({ id: member.actor.name,
        rank: battleFormationRank(this.kind, member.traits), x: member.actor.combatPosition.x, z: member.actor.combatPosition.z })), forward)
    const { rows, slots } = assignBattleFormation(this.kind, seats, this.columns, this.wall ?? undefined)
    if (this.wall) this.seatOnWall(rows.length)
    this.seated = true
    for (const member of this.members) {
      member.slot = slots.get(member.actor.name)!
      member.seat.shieldPose = battleShieldPose(this.kind, member.slot, member.traits.shield)
    }
  }

  /** False once the formation has dissolved. */
  update(dt: number, navigation: NavigationWorld | null, obstacles: readonly ObstacleData[], leader: BattleFormationLeader | null): boolean {
    this.elapsed += dt
    const before = this.members.length
    for (let i = this.members.length - 1; i >= 0; i--) {
      const { actor, seat, placed } = this.members[i]
      // Death, or any other order given to this soldier, takes him out of the formation.
      if (actor.dead || placed && actor.battleFormation !== seat) this.members.splice(i, 1)
    }
    if (this.members.length === 0) return false
    if (this.kind === 'testudo' && this.members.every(member => member.traits.ranged)) { this.dissolve(); return false }
    if (this.kind === 'wedge' && (this.mode === 'advance' || this.mode === 'charge')
      && this.members.some(member => member.seat.contact)) {
      // The first rider to strike breaks the wedge into a free melee.
      this.dissolve(this.mode === 'charge' ? 'charge' : 'attack')
      return false
    }
    if (this.members.length < before) this.refillAt ??= this.elapsed + BATTLE_FORMATION.refillDelaySeconds

    const pace = PACE[this.kind]
    let speed = 0
    if (this.mode === 'follow' && leader && !leader.dead) {
      speed = this.followLeader(dt, leader, navigation, pace.follow)
    } else if (this.mode === 'advance' || this.mode === 'charge') {
      speed = this.advance(dt, navigation, this.mode === 'charge' ? Infinity : pace.advance)
    }
    // Measure on the march, and once where the formation first stands (a wall walk is narrow from the start).
    if (speed > 0 || !this.measured) {
      this.measured = true
      const wall = this.kind === 'testudo' ? wallFacing(navigation, this.anchor, this.heading) : null
      if (wall) {
        const rows = wallRows(wall.width)
        const columns = wallColumns(this.members.length, rows, wall.length)
        if (!this.wall || this.wall.rows !== rows || this.wall.columns !== columns) {
          this.wall = { rows, columns, line: wall }
          this.refillAt = this.elapsed
        }
      } else {
        if (this.wall) { this.wall = null; this.refillAt = this.elapsed }
        const measured = measureCorridorWidth(navigation, obstacles, this.anchor, this.heading)
        const columns = this.corridor.update(corridorColumns(this.kind, measured), dt)
        if (columns !== this.columns) { this.columns = columns; this.refillAt = this.elapsed }
      }
    }
    if (this.refillAt !== null && this.elapsed >= this.refillAt) { this.refillAt = null; this.relayout() }
    this.placeSeats(speed, pace)
    return true
  }

  /** Every soldier resumes the order he had before forming up, unless `order` is given. */
  dissolve(order?: TacticalOrder): void {
    for (const { actor, seat, restore } of this.members) {
      if (actor.dead || actor.battleFormation !== seat) continue
      actor.setTacticalOrder(order ?? restore)
    }
    this.members.length = 0
  }

  private followLeader(dt: number, leader: BattleFormationLeader, navigation: NavigationWorld | null, maxSpeed: number): number {
    const yaw = leader.group.rotation.y
    const goal = scratch.point.set(leader.combatPosition.x - Math.sin(yaw) * BATTLE_FORMATION.followDistance, 0,
      leader.combatPosition.z - Math.cos(yaw) * BATTLE_FORMATION.followDistance)
    const step = this.stepToward(dt, goal, navigation, maxSpeed)
    this.heading = turnHeading(this.heading, yaw, dt * 2)
    return step
  }

  private advance(dt: number, navigation: NavigationWorld | null, maxSpeed: number): number {
    // On the battlements Attack holds the wall: the front rank and archers fight from their seats.
    if (this.wall) return 0
    // The front rank in contact locks the block: no march, no turning, until it has been quiet a while.
    if (this.members.some(member => member.slot.row === 0 && member.seat.contact)) this.frontContactAt = this.elapsed
    if (this.elapsed - this.frontContactAt < BATTLE_FORMATION.engagedQuietSeconds) return 0
    this.retargetIn -= dt
    if (this.retargetIn <= 0) {
      this.retargetIn = BATTLE_FORMATION.retargetSeconds
      this.goal = this.pickGoal()
      this.waypoint = null
    }
    if (!this.goal) return 0
    // Stop with the front rank at the enemy; the soldiers there fight from their seats.
    const front = Math.max(0, ...this.members.map(member => -member.slot.back))
    if (Math.hypot(this.goal.x - this.anchor.x, this.goal.z - this.anchor.z) <= front + 1.2) return 0
    const desired = Math.atan2(this.goal.x - this.anchor.x, this.goal.z - this.anchor.z)
    const turned = turnHeading(this.heading, desired, dt)
    const remaining = Math.abs(Math.atan2(Math.sin(desired - turned), Math.cos(desired - turned)))
    this.heading = turned
    // Wheel in place through a sharp turn rather than sliding sideways.
    if (remaining > Math.PI / 3) return 0
    return this.stepToward(dt, this.goal, navigation, maxSpeed, false)
  }

  /**
   * The nearest enemy ahead, inside the forward cone; enemies behind or beside never swing the
   * block round. The current target is kept unless it is gone or a new one is clearly closer.
   */
  private pickGoal(): THREE.Vector3 | null {
    const cone = Math.cos(BATTLE_FORMATION.forwardConeRadians)
    const forward = { x: Math.sin(this.heading), z: Math.cos(this.heading) }
    let best: { x: number; z: number } | null = null, bestDistance = Infinity
    let kept: { x: number; z: number } | null = null, keptDistance = Infinity
    for (const { seat } of this.members) {
      const target = seat.target
      if (!target) continue
      const dx = target.x - this.anchor.x, dz = target.z - this.anchor.z
      const distance = Math.hypot(dx, dz)
      if (distance > 1e-6 && (dx * forward.x + dz * forward.z) / distance < cone) continue
      if (distance < bestDistance) { bestDistance = distance; best = target }
      if (this.goal && Math.hypot(target.x - this.goal.x, target.z - this.goal.z) < BATTLE_FORMATION.targetTrackRadius
        && distance < keptDistance) { keptDistance = distance; kept = target }
    }
    const pick = kept && bestDistance > keptDistance * BATTLE_FORMATION.retargetCloserRatio ? kept : best
    return pick ? new THREE.Vector3(pick.x, 0, pick.z) : null
  }

  /** Moves the anchor toward `goal` along an A* route; returns the speed used. */
  private stepToward(dt: number, goal: THREE.Vector3, navigation: NavigationWorld | null, maxSpeed: number, face = true): number {
    if (this.lagging()) return 0
    const distance = Math.hypot(goal.x - this.anchor.x, goal.z - this.anchor.z)
    if (distance < .5) return 0
    let aim: THREE.Vector3 = goal
    if (navigation) {
      if (!this.waypoint || Math.hypot(this.waypoint.x - this.anchor.x, this.waypoint.z - this.anchor.z) < 2) {
        const result = navigation.queryPath(this.anchor, goal, this)
        this.waypoint = null
        if (result.status === 'path') {
          for (const cell of result.path) {
            const point = navigation.grid.cellToWorld(cell)
            if (Math.hypot(point.x - this.anchor.x, point.z - this.anchor.z) >= 3) { this.waypoint = point; break }
          }
        }
      }
      if (this.waypoint) aim = this.waypoint
    }
    const dx = aim.x - this.anchor.x, dz = aim.z - this.anchor.z
    const length = Math.hypot(dx, dz)
    if (length < 1e-6) return 0
    const speed = Math.min(maxSpeed, distance * 1.5, maxSpeed === Infinity ? 14 : maxSpeed)
    const step = Math.min(length, speed * dt)
    this.anchor.x += dx / length * step
    this.anchor.z += dz / length * step
    if (face && distance > 2) this.heading = turnHeading(this.heading, Math.atan2(dx, dz), dt)
    return speed
  }

  /** The anchor waits while soldiers are still far from their seats, so the block never stretches. */
  private lagging(): boolean {
    let total = 0
    const forward = scratch.forward.set(Math.sin(this.heading), 0, Math.cos(this.heading))
    const right = scratch.right.set(forward.z, 0, -forward.x)
    let counted = 0
    for (const { actor, slot } of this.members) {
      // The reserve below a wall is not part of the block on the walkway.
      if (this.wall && slot.row >= this.wall.rows) continue
      seatPosition(this.anchor, forward, right, slot, scratch.seat)
      total += Math.hypot(actor.combatPosition.x - scratch.seat.x, actor.combatPosition.z - scratch.seat.z)
      counted++
    }
    return counted > 0 && total / counted > PACE[this.kind].cohesion
  }

  /**
   * Squares the block to the wall: facing straight out, front rank just behind the battlements,
   * and slid along the wall only as far as needed to keep the whole line on it.
   */
  private seatOnWall(totalRows: number): void {
    const { line, columns } = this.wall!
    const half = (columns - 1) * BATTLE_FORMATION.testudo.columnSpacing / 2
    // Slide by the least that keeps both ends on the wall (−left + half ≤ along ≤ right − half).
    const low = half - line.left, high = line.right - half
    const along = low <= high ? Math.min(Math.max(0, low), high) : (low + high) / 2
    const centre = { x: line.base.x + line.axis.x * along, z: line.base.z + line.axis.z * along }
    this.heading = Math.atan2(line.normal.x, line.normal.z)
    const front = line.width / 2 - BATTLE_FORMATION.wallFrontMargin
    const centreBack = (totalRows - 1) * BATTLE_FORMATION.testudo.rowSpacing / 2
    this.anchor.set(centre.x + line.normal.x * (front - centreBack), line.y,
      centre.z + line.normal.z * (front - centreBack))
    this.waypoint = null
  }

  private placeSeats(anchorSpeed: number, pace: (typeof PACE)[BattleFormationKind]): void {
    const forward = scratch.forward.set(Math.sin(this.heading), 0, Math.cos(this.heading))
    const right = scratch.right.set(forward.z, 0, -forward.x)
    const speedLimit = anchorSpeed > 0 ? Math.min(anchorSpeed + pace.catchUp, 14) : pace.hold
    const sprint = this.mode === 'charge'
    for (const member of this.members) {
      const { actor, seat, slot } = member
      const position = seatPosition(this.anchor, forward, right, slot, new THREE.Vector3())
      position.y = !this.wall ? surfaceHeight(position.x, position.z, actor.combatPosition.y)
        : slot.row < this.wall.rows ? this.wall.line.heightAt(position.x, position.z) ?? this.wall.line.y
          : getTerrainHeight(position.x, position.z)
      seat.sprint = sprint
      actor.holdBattleFormationSeat(seat, position, forward, speedLimit)
      member.placed ||= actor.battleFormation === seat
    }
  }
}

function seatPosition(anchor: THREE.Vector3, forward: THREE.Vector3, right: THREE.Vector3, slot: BattleFormationSlot, out: THREE.Vector3): THREE.Vector3 {
  return out.set(anchor.x + right.x * slot.lateral - forward.x * slot.back, anchor.y,
    anchor.z + right.z * slot.lateral - forward.z * slot.back)
}

/** Ground height, or a walkway / ramp surface level with the soldier. */
function surfaceHeight(x: number, z: number, nearY: number): number {
  return Number.isFinite(nearY) && nearY - getTerrainHeight(x, z) > 1.2 ? nearY : getTerrainHeight(x, z)
}

/** A straight stretch of wall walk under a formation, measured across and along. */
interface WallLine {
  /** Walkway width across the wall. */
  width: number
  /** Usable length along the wall. */
  length: number
  /** The anchor dropped onto the walkway's centre line. */
  base: { x: number; z: number }
  /** Unit vector along the wall; the usable stretch runs from −`left` to +`right` metres of `base`. */
  axis: { x: number; z: number }
  left: number
  right: number
  y: number
  /** Unit vector straight out over the battlements, on the side the formation faces. */
  normal: { x: number; z: number }
  heightAt(x: number, z: number): number | null
}

interface WallWalk { surface: WalkRampSurface; y: number; heightAt(x: number, z: number): number | null }

const WALL_PROBE_STEP = .65
const WALL_PROBE_REACH = 40

/** The wall walk (not a ramp, landing or corner pad) under `point`, if any. */
function wallWalkAt(navigation: NavigationWorld | null, point: THREE.Vector3): WallWalk | null {
  const town = navigation?.townNav
  if (town && !town.rampAt(point) && town.isElevated(point)) {
    for (const deck of town.layout.decks) {
      if (deck.id.startsWith('landing:') || deck.id.startsWith('corner:')) continue
      const y = getWalkRampHeight(deck.surface, point.x, point.z)
      if (y !== null) return { surface: deck.surface, y, heightAt: (x, z) => townRampartHeight(town.layout, x, z) }
    }
  }
  const outpost = navigation?.outpostNav
  if (outpost) {
    const layer = getOutpostNavLayer(point, outpost.layout)
    if (isRampartLayer(layer)) {
      const deck = layer === 'rampart_gate' ? outpost.layout.bridge : outpost.getDeck(layerSide(layer)!)
      if (deck) {
        const surface = deck.walkSurface
        return { surface, y: deck.topY, heightAt: (x, z) => getWalkRampHeight(surface, x, z) ?? deck.topY }
      }
    }
  }
  return null
}

/**
 * The wall line a testudo at `anchor` forms on: only when it stands on a wall walk and faces
 * within 45° of square-on to it. Probes along the walkway for how much straight wall there is.
 */
function wallFacing(navigation: NavigationWorld | null, anchor: THREE.Vector3, heading: number): WallLine | null {
  const walk = wallWalkAt(navigation, anchor)
  if (!walk) return null
  const { surface } = walk
  const axis = { x: surface.dirX, z: surface.dirZ }
  const forward = { x: Math.sin(heading), z: Math.cos(heading) }
  const across = { x: axis.z, z: -axis.x }
  const facing = forward.x * across.x + forward.z * across.z
  if (Math.abs(facing) < Math.cos(BATTLE_FORMATION.wallFacingTolerance)) return null
  const normal = facing >= 0 ? across : { x: -across.x, z: -across.z }
  // Centre line through the anchor, then how far the same straight walk runs either way.
  const offset = (anchor.x - surface.startX) * across.x + (anchor.z - surface.startZ) * across.z
  const base = { x: anchor.x - across.x * offset, z: anchor.z - across.z * offset }
  const probe = new THREE.Vector3()
  const reach = (sign: number) => {
    let distance = 0
    while (distance < WALL_PROBE_REACH) {
      const next = distance + WALL_PROBE_STEP
      probe.set(base.x + axis.x * next * sign, walk.y, base.z + axis.z * next * sign)
      const ahead = wallWalkAt(navigation, probe)
      if (!ahead || Math.abs(ahead.surface.dirX * axis.x + ahead.surface.dirZ * axis.z) < .95) break
      distance = next
    }
    return distance
  }
  const left = reach(-1), right = reach(1)
  return {
    width: surface.halfWidth * 2,
    length: left + right + BATTLE_FORMATION.testudo.columnSpacing,
    base, axis, left, right,
    y: walk.y,
    normal,
    heightAt: walk.heightAt,
  }
}

const CORRIDOR_PROBE_HALF_WIDTH = 8

/**
 * Narrowest passable width (metres) across the formation's path over the next
 * `corridorLookahead` metres: ramps and wall walks report their built width, open ground is
 * swept on the navigation grid.
 */
export function measureCorridorWidth(navigation: NavigationWorld | null, obstacles: readonly ObstacleData[],
  anchor: THREE.Vector3, heading: number): number {
  const forward = { x: Math.sin(heading), z: Math.cos(heading) }
  const right = { x: forward.z, z: -forward.x }
  let width = Infinity
  for (let along = 0; along <= BATTLE_FORMATION.corridorLookahead; along += 2.5) {
    const point = scratch.point.set(anchor.x + forward.x * along, anchor.y, anchor.z + forward.z * along)
    width = Math.min(width, builtWidthAt(navigation, obstacles, point) ?? groundWidthAt(navigation, point, right))
  }
  return width
}

function builtWidthAt(navigation: NavigationWorld | null, obstacles: readonly ObstacleData[], point: THREE.Vector3): number | null {
  const town = navigation?.townNav
  if (town) {
    const ramp = town.rampAt(point)
    if (ramp) return ramp.surface.halfWidth * 2
    if (town.isElevated(point)) {
      for (const deck of town.layout.decks) {
        if (getWalkRampHeight(deck.surface, point.x, point.z) !== null) return deck.surface.halfWidth * 2
      }
    }
  }
  const outpost = navigation?.outpostNav
  if (outpost) {
    const layer = getOutpostNavLayer(point, outpost.layout)
    if (isRampartLayer(layer)) {
      const deck = layer === 'rampart_gate' ? outpost.layout.bridge : outpost.getDeck(layerSide(layer)!)
      if (deck) return Math.min(deck.slab.max.x - deck.slab.min.x, deck.slab.max.z - deck.slab.min.z)
    }
  }
  for (const obstacle of obstacles) {
    const surface = obstacle.walkSurface
    if (!surface) continue
    const y = getWalkRampHeight(surface, point.x, point.z)
    if (y !== null && Math.abs(y - point.y) < 1.5 && y - getTerrainHeight(point.x, point.z) > .3) return surface.halfWidth * 2
  }
  return null
}

function groundWidthAt(navigation: NavigationWorld | null, point: THREE.Vector3, right: { x: number; z: number }): number {
  if (!navigation) return Infinity
  const grid = navigation.grid
  const blocked = (offset: number) => {
    const cell = grid.worldToCell({ x: point.x + right.x * offset, z: point.z + right.z * offset })
    return !cell || grid.isBlocked(cell)
  }
  // A probe that starts inside an obstacle says nothing about the passage.
  if (blocked(0)) return Infinity
  const step = grid.cellSize / 2
  let left = 0, rightClear = 0
  while (rightClear < CORRIDOR_PROBE_HALF_WIDTH && !blocked(rightClear + step)) rightClear += step
  while (left < CORRIDOR_PROBE_HALF_WIDTH && !blocked(-(left + step))) left += step
  return rightClear >= CORRIDOR_PROBE_HALF_WIDTH && left >= CORRIDOR_PROBE_HALF_WIDTH ? Infinity : left + rightClear
}

/** Live battle formations of one command controller. */
export class BattleFormationRuntime<A extends BattleFormationActor = BattleFormationActor> {
  private readonly formations: LiveBattleFormation<A>[] = []
  private leader: () => BattleFormationLeader | null = () => null
  private lastUpdate: number | null = null

  constructor(private readonly navigation: () => NavigationWorld | null, private readonly obstacles: readonly ObstacleData[]) {}

  /** Read each frame: the player object can be replaced (a hero swap). */
  setLeader(leader: () => BattleFormationLeader | null): void { this.leader = leader }

  /** Seats `members` around `center`, facing `forward`, holding position. Replaces any formation of `target`. */
  create(id: number, kind: BattleFormationKind, target: ArmyCommandTarget, members: readonly { actor: A; traits: BattleFormationTraits }[],
    center: THREE.Vector3, forward: THREE.Vector3): void {
    this.remove(target)
    const formation = new LiveBattleFormation<A>(id, kind, target, center, forward)
    for (const { actor, traits } of members) formation.join(actor, traits)
    formation.relayout()
    this.formations.push(formation)
    formation.update(0, this.navigation(), this.obstacles, this.leader())
  }

  formationOf(target: ArmyCommandTarget): { kind: BattleFormationKind; mode: BattleFormationMode } | null {
    const formation = this.find(target)
    return formation ? { kind: formation.kind, mode: formation.mode } : null
  }

  /**
   * Attack advances, Defend holds and Follow trails the leader. Charge sends a wedge in formed;
   * a testudo breaks up so its soldiers can take the charge order on their own ('dissolved').
   */
  command(target: ArmyCommandTarget, order: 'attack' | 'charge' | 'defend' | 'follow'): 'accepted' | 'dissolved' | 'none' {
    const formation = this.find(target)
    if (!formation) return 'none'
    if (order === 'charge' && formation.kind === 'testudo') {
      this.dissolve(target)
      return 'dissolved'
    }
    formation.mode = order === 'attack' ? 'advance' : order === 'defend' ? 'hold' : order
    return 'accepted'
  }

  dissolve(target: ArmyCommandTarget): boolean {
    const formation = this.find(target)
    if (!formation) return false
    formation.dissolve()
    this.formations.splice(this.formations.indexOf(formation), 1)
    return true
  }

  /** Call once per frame after NPC updates; `dt` in seconds. */
  update(dt?: number): void {
    const now = performance.now() / 1000
    const step = dt ?? (this.lastUpdate === null ? 0 : Math.min(.1, now - this.lastUpdate))
    this.lastUpdate = now
    if (this.formations.length === 0 || step <= 0) return
    const navigation = this.navigation()
    for (let i = this.formations.length - 1; i >= 0; i--) {
      if (!this.formations[i].update(step, navigation, this.obstacles, this.leader())) this.formations.splice(i, 1)
    }
  }

  clear(): void { this.formations.length = 0 }

  private find(target: ArmyCommandTarget): LiveBattleFormation<A> | undefined {
    return this.formations.find(formation => formation.target === target)
  }

  private remove(target: ArmyCommandTarget): void {
    const formation = this.find(target)
    if (!formation) return
    formation.dissolve()
    this.formations.splice(this.formations.indexOf(formation), 1)
  }
}
