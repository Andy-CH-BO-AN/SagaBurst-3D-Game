import { townRampartHeight } from '../town/TownRamparts'
import { activeWeather } from '../world/Weather'
import * as THREE from 'three'
import type { TacticalOrder } from './TacticalOrder'
import type { ArmyCommandTarget } from './CommandTarget'
import { FollowTrail } from './FollowTrail'
import {
  assignBattleFormation,
  BATTLE_FORMATION,
  battleFormationRank,
  battleShieldPose,
  corridorColumns,
  formationForwardConeRadians,
  formationRetargetCloserRatio,
  formationRetargetSeconds,
  formationWheelInPlaceRadians,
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
import { NavigationPathFollower } from '../navigation/NavigationPathFollower'
import type { NavigationWorld } from '../navigation/NavigationWorld'
import { getOutpostNavLayer, isRampartLayer, layerSide } from '../navigation/OutpostLayeredNavigation'
import { findBlockingObstacleAlongPath, getTerrainHeight, getWalkRampHeight, type ObstacleData, type WalkRampSurface } from '../world/Terrain'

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
  /**
   * An opening wedge lets this rider go: he leaves his seat on a Charge order, sprinting faster
   * than a normal charge (and tiring faster), shield up, until the wedge calls him back to a seat.
   */
  releaseWedgeCharge(): void
  /** Working shield. Absent keeps the traits captured when the formation opened. A broken shield is false. */
  readonly shieldActive?: boolean
  /** Bow or javelin in hand. Absent keeps the traits captured when the formation opened. */
  readonly formationRanged?: boolean
}

/** Who the formation follows on Follow me: the player. */
export interface BattleFormationLeader {
  readonly combatPosition: THREE.Vector3
  readonly group: { readonly rotation: { readonly y: number } }
  readonly dead?: boolean
}

export type BattleFormationMode = 'hold' | 'advance' | 'follow'

/**
 * A wedge on Attack cycles: `formed` rides at the enemy in shape; within `releaseDistance` it opens
 * (`released`) and every rider charges on his own and through the enemy; then it re-forms on open
 * ground past them, facing back (`regroup`), and rides in again. Enemies at the rally break it up.
 */
type WedgePhase = 'formed' | 'released' | 'regroup'

interface Member<A extends BattleFormationActor> {
  actor: A
  /** Seat identity inside this formation; names are not unique (many soldiers share a unit name). */
  key: string
  traits: BattleFormationTraits
  seat: BattleFormationSeatState
  slot: BattleFormationSlot
  /** Order to resume when the formation is dissolved. */
  restore: TacticalOrder
  /** Seated at least once; from then on, losing the seat means another order took him away. */
  placed: boolean
  /** Charging on his own from an opened wedge; his seat waits for the regroup. */
  released: boolean
  /** Seat position last frame, to derive the seat's velocity; null until first placed. */
  lastSeat: THREE.Vector3 | null
  /** Metres right of his seat this soldier is stepping, to pass a tree; eased, never jumped. */
  aside: number
}

/** Paces in m/s. Soldiers off their seat may close in a little faster than the anchor moves. */
interface Pace { advance: number; follow: number; hold: number; catchUp: number; cohesion: number; acceleration: number }

const PACE: Record<BattleFormationKind, Pace> = {
  testudo: { advance: 1.6, follow: 4.2, hold: 4.8, catchUp: 1.4, cohesion: 2.5, acceleration: 1.6 },
  circle: { advance: 1.6, follow: 4.2, hold: 4.8, catchUp: 1.4, cohesion: 2.5, acceleration: 1.6 },
  /** Fallback only: a wedge rides at its slowest mount's own speed (see `wedgePace`). */
  wedge: { advance: 12, follow: 12, hold: 12, catchUp: 2.5, cohesion: 6, acceleration: 5 },
}

/** A wedge rides at its riders' normal speed: the slowest mount's full base speed. */
function wedgePace(speeds: readonly number[]): Pace {
  const fallback = PACE.wedge
  if (speeds.length === 0) return fallback
  const slowest = Math.min(...speeds)
  return { ...fallback, advance: slowest, follow: slowest, hold: slowest }
}

/** Anchor route following: steer at the first route point at least this far ahead (m). */
const ROUTE_LOOKAHEAD = 3
/** Replan the anchor's route this often (s), or when its goal has moved this far (m). */
const ROUTE_REPLAN_SECONDS = 2
const ROUTE_GOAL_DRIFT = 3

/** Seat velocity smoothing time (s); a seat that moves this much further than its pace allows in a frame was re-seated, not marched. */
const SEAT_VELOCITY_SMOOTHING = .2
const SEAT_JUMP = 1
/** Mounted pathfinding clearances for a cavalry wedge tip (matching regular mounted NPCs). */
const WEDGE_OBSTACLE_RADIUS = 1.0
const WEDGE_OBSTACLE_HEIGHT = 2.6
const WEDGE_PATH_ARRIVAL = 3.0

const scratch = {
  right: new THREE.Vector3(),
  forward: new THREE.Vector3(),
  facing: new THREE.Vector3(),
  point: new THREE.Vector3(),
  seat: new THREE.Vector3(),
  aim: new THREE.Vector3(),
  trail: { position: new THREE.Vector3(), yaw: 0 },
  rowForward: new THREE.Vector3(),
  rowRight: new THREE.Vector3(),
}

class LiveBattleFormation<A extends BattleFormationActor, K extends string = ArmyCommandTarget> {
  mode: BattleFormationMode = 'hold'
  readonly anchor: THREE.Vector3
  heading: number
  readonly members: Member<A>[] = []
  private readonly corridor = new CorridorWidth()
  private refillAt: number | null = null
  private retargetIn = 0
  private goal: THREE.Vector3 | null = null
  /** The goal is an enemy a soldier reported, not the fallback point (a breach, a camp). */
  private goalIsEnemy = false
  /** Where an advance heads while no soldier sees an enemy ahead (a breach, a camp); null holds still. */
  fallbackGoal: THREE.Vector3 | null = null
  /** The anchor's current speed, ramped toward what the order asks for so the block never lurches. */
  private speed = 0
  /** When the front rank last touched an enemy; the march resumes only after a quiet spell. */
  private frontContactAt = -Infinity
  /** The anchor's A* route, followed forward only; replanned when the goal moves or it ages. */
  private route: { points: THREE.Vector3[]; index: number; goal: THREE.Vector3; age: number } | null = null
  private elapsed = 0
  private nextKey = 0
  private columns = Infinity
  private seated = false
  private measured = false
  /** Formed up along a wall walk, facing out; null on open ground. */
  private wall: (BattleFormationWall & { line: WallLine }) | null = null
  private wedgePhase: WedgePhase = 'formed'
  /** When the wedge last opened or began regrouping. */
  private wedgePhaseAt = 0
  /** The enemy the opened wedge charged, and the charge's direction (unit vector). */
  private readonly chargedAt = new THREE.Vector3()
  private readonly chargeDirection = new THREE.Vector3()
  /** Tip pathfinder and curved trail used by a cavalry wedge before releasing its charge. */
  private readonly wedgePath = new NavigationPathFollower()
  private readonly trail = new FollowTrail()
  private readonly tip = new THREE.Vector3()
  private trailReady = false

  constructor(readonly id: number, readonly kind: BattleFormationKind, readonly target: K,
    center: THREE.Vector3, forward: THREE.Vector3,
    /** This formation's own leader on Follow (an AI unit, a vehicle); absent follows the runtime's leader. */
    readonly leader?: () => BattleFormationLeader | null,
    /** Widest the block may ever stand (a gate it plugs); the passage it measures may narrow it further. */
    private readonly maxWidth = Infinity) {
    this.anchor = center.clone()
    this.heading = Math.atan2(forward.x, forward.z)
    this.columns = corridorColumns(kind, maxWidth)
  }

  join(actor: A, traits: BattleFormationTraits): void {
    const seat: BattleFormationSeatState = { commandId: this.id, kind: this.kind, shieldPose: null, meleeOnly: this.kind === 'wedge' && traits.ranged, rampart: false,
      contact: false, target: null, velocity: { x: 0, z: 0 } }
    this.members.push({ actor, key: String(this.nextKey++), traits, seat, restore: actor.tacticalOrder === 'formation' ? 'defend' : actor.tacticalOrder,
      slot: { row: 0, column: 0, lateral: 0, back: 0 }, placed: false, released: false, lastSeat: null, aside: 0 })
  }

  /** Updates each member's shield pose for the current mode (hold = 3-tier crouch/stand/overhead). */
  syncShieldPoses(): void {
    const defending = this.mode === 'hold'
    for (const member of this.members) {
      member.seat.shieldPose = battleShieldPose(this.kind, member.slot, member.traits.shield && !member.traits.ranged, defending)
    }
  }

  /** A broken shield leaves the front. Sheathing a bow joins the melee ranks; drawing it returns him to the archers. */
  private kitChanged(): boolean {
    let changed = false
    for (const member of this.members) {
      const shield = member.actor.shieldActive
      const ranged = member.actor.formationRanged
      const nextShield = shield === undefined ? member.traits.shield : shield
      const nextRanged = ranged === undefined ? member.traits.ranged : ranged
      if (nextShield === member.traits.shield && nextRanged === member.traits.ranged) continue
      member.traits = { ...member.traits, shield: nextShield, ranged: nextRanged }
      changed = true
    }
    return changed
  }

  /** Seats everyone for the current head count and corridor. */
  relayout(): void {
    const forward = { x: Math.sin(this.heading), z: Math.cos(this.heading) }
    const seats = this.seated
      ? this.members.map(member => ({ id: member.key, rank: battleFormationRank(this.kind, member.traits),
        previous: {
          row: member.slot.row,
          lateral: this.kind === 'circle' ? slotAngle(member.slot) : member.slot.lateral,
        } }))
      : initialBattleFormationSeats(this.kind, this.members.map(member => ({ id: member.key,
        rank: battleFormationRank(this.kind, member.traits), x: member.actor.combatPosition.x, z: member.actor.combatPosition.z })), forward)
    const { rows, slots } = assignBattleFormation(this.kind, seats, this.columns, this.wall ?? undefined)
    if (this.wall) this.seatOnWall(rows.length)
    this.seated = true
    for (const member of this.members) {
      member.slot = slots.get(member.key)!
    }
    if (this.kind === 'wedge' && !this.trailReady) this.resetWedgeTrail()
    this.syncShieldPoses()
  }

  private frontOffset(): number {
    return Math.max(0, ...this.members.map(member => -member.slot.back))
  }

  private resetWedgeTrail(): void {
    const front = this.frontOffset()
    const x = this.anchor.x + Math.sin(this.heading) * front
    const z = this.anchor.z + Math.cos(this.heading) * front
    this.tip.set(x, getTerrainHeight(x, z), z)
    this.trail.reset(this.tip, this.heading)
    this.trailReady = true
    this.wedgePath.clear()
  }

  /** False once the formation has dissolved. */
  update(dt: number, navigation: NavigationWorld | null, obstacles: readonly ObstacleData[], leader: BattleFormationLeader | null, survey: GroundSurvey): boolean {
    this.elapsed += dt
    const before = this.members.length
    for (let i = this.members.length - 1; i >= 0; i--) {
      const { actor, seat, placed, released, restore } = this.members[i]
      // Death, or any other order given to this soldier, takes him out of the formation.
      // A released rider is off his seat on purpose; only an order other than his charge takes him away.
      const left = released ? actor.tacticalOrder !== 'charge' : placed && actor.battleFormation !== seat
      if (actor.dead || left) { this.members.splice(i, 1); continue }
      // A rider whose mount fell cannot keep a wedge's pace: he leaves it alone, on the block's order,
      // and the wedge closes the gap and rides on at its remaining riders' speed.
      if (this.kind === 'wedge' && !actor.isMounted) {
        this.members.splice(i, 1)
        actor.setTacticalOrder(this.mode === 'advance' ? 'attack' : this.mode === 'hold' ? 'defend' : restore)
      }
    }
    if (this.members.length === 0) return false
    if (this.kind !== 'wedge' && this.kitChanged()) this.refillAt = this.elapsed
    if ((this.kind === 'testudo' || this.kind === 'circle') && this.members.every(member => member.traits.ranged)) { this.dissolve(); return false }
    if (this.members.length < before) this.refillAt ??= this.elapsed + BATTLE_FORMATION.refillDelaySeconds

    if (this.wedgePhase === 'released') {
      if (!this.ridersThrough()) return true
      if (!this.rally(navigation)) { this.dissolve('attack'); return false }
    }
    if (this.wedgePhase === 'regroup' && !this.regrouped()) {
      // Enemies where the wedge re-forms: no open ground, so the riders fight them where they are.
      if (this.enemyAtRally()) { this.dissolve('attack'); return false }
    }

    const pace = this.pace()
    let speed = 0
    if (this.mode === 'hold' || this.mode === 'follow' && (!leader || leader.dead) || this.wedgePhase === 'regroup') this.halt()
    if (this.mode === 'follow' && leader && !leader.dead) {
      speed = this.followLeader(dt, leader, navigation, obstacles, pace.follow)
    } else if (this.mode === 'advance' && this.wedgePhase === 'formed') {
      speed = this.advance(dt, navigation, obstacles, pace.advance)
      if (this.kind === 'wedge' && this.shouldRelease()) { this.release(); return true }
    }
    // Measure on the march, and once where the formation first stands (a wall walk is narrow from the start).
    // Standing still, only the ground under the block counts: the passage ahead (a gate it guards,
    // the gap between barricades) narrows it once it marches into that passage.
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
        const measured = Math.min(this.maxWidth,
          surveyCorridorWidth(survey, this.anchor, this.heading, speed > 0 ? BATTLE_FORMATION.corridorLookahead : 0))
        const columns = this.corridor.update(corridorColumns(this.kind, measured), dt)
        if (columns !== this.columns) { this.columns = columns; this.refillAt = this.elapsed }
      }
    }
    if (this.refillAt !== null && this.elapsed >= this.refillAt) { this.refillAt = null; this.relayout() }
    this.placeSeats(speed, pace, dt, survey)
    return true
  }

  /** Every soldier resumes the order he had before forming up, unless `order` is given. */
  dissolve(order?: TacticalOrder): void {
    for (const { actor, seat, restore, released } of this.members) {
      if (actor.dead || !released && actor.battleFormation !== seat) continue
      actor.setTacticalOrder(order ?? restore)
    }
    this.members.length = 0
  }

  /** A new order for the block: an opened wedge calls its riders straight back to their seats. */
  setMode(mode: BattleFormationMode): void {
    // The same order again changes nothing: an opened wedge keeps charging, a regroup keeps gathering.
    if (mode === this.mode) return
    this.mode = mode
    if (this.wedgePhase === 'released') {
      // Re-form around where the riders are now, still facing the way they charged.
      let x = 0, z = 0
      for (const { actor } of this.members) { x += actor.combatPosition.x; z += actor.combatPosition.z }
      this.anchor.set(x / this.members.length, this.anchor.y, z / this.members.length)
      this.route = null
      this.trailReady = false
      this.resetWedgeTrail()
      this.recallRiders()
    }
    this.wedgePath.clear()
    this.wedgePhase = 'formed'
    this.syncShieldPoses()
  }

  /** Opens the wedge within reach of the enemy (or as soon as a rider is already fighting one). */
  private shouldRelease(): boolean {
    if (this.members.some(member => member.seat.contact)) return true
    if (!this.goal || !this.goalIsEnemy) return false
    if (this.trailReady) return Math.hypot(this.goal.x - this.tip.x, this.goal.z - this.tip.z) <= BATTLE_FORMATION.wedge.releaseDistance
    const front = this.frontOffset()
    return Math.hypot(this.goal.x - this.anchor.x, this.goal.z - this.anchor.z) - front <= BATTLE_FORMATION.wedge.releaseDistance
  }

  /** Every rider leaves his seat and charges on his own, through the enemy the wedge rode at. */
  private release(): void {
    const forward = this.chargeDirection.set(Math.sin(this.heading), 0, Math.cos(this.heading))
    const contact = this.members.find(member => member.seat.contact)?.seat.target
    const target = contact ?? (this.goalIsEnemy ? this.goal : null)
    if (target) this.chargedAt.set(target.x, 0, target.z)
    else this.chargedAt.copy(this.anchor).addScaledVector(forward, BATTLE_FORMATION.wedge.releaseDistance)
    this.wedgePhase = 'released'
    this.wedgePhaseAt = this.elapsed
    this.goal = null
    this.route = null
    this.halt()
    for (const member of this.members) {
      member.released = true
      member.seat.contact = false
      member.seat.target = null
      member.lastSeat = null
      member.actor.releaseWedgeCharge()
    }
  }

  /** Every rider has ridden past the charged enemy, or the charge has run its time. */
  private ridersThrough(): boolean {
    if (this.elapsed - this.wedgePhaseAt >= BATTLE_FORMATION.wedge.releaseMaxSeconds) return true
    const { x, z } = this.chargeDirection
    return this.members.every(({ actor }) =>
      (actor.combatPosition.x - this.chargedAt.x) * x + (actor.combatPosition.z - this.chargedAt.z) * z
        >= BATTLE_FORMATION.wedge.throughDistance)
  }

  /**
   * Sets the wedge up past the charged enemy, facing back at them, and calls the riders to their
   * seats. False when that ground is not open (off the map, or a seat on blocked ground).
   */
  private rally(navigation: NavigationWorld | null): boolean {
    const forward = this.chargeDirection
    const x = this.chargedAt.x + forward.x * BATTLE_FORMATION.wedge.rallyBeyond
    const z = this.chargedAt.z + forward.z * BATTLE_FORMATION.wedge.rallyBeyond
    this.anchor.set(x, getTerrainHeight(x, z), z)
    this.heading = Math.atan2(-forward.x, -forward.z)
    this.trailReady = false
    this.wedgePath.clear()
    this.relayout()
    if (navigation) {
      const ahead = scratch.forward.set(-forward.x, 0, -forward.z)
      const right = scratch.right.set(ahead.z, 0, -ahead.x)
      for (const { slot } of this.members) {
        const seat = seatPosition(this.anchor, ahead, right, slot, scratch.seat)
        const cell = navigation.grid.worldToCell(seat)
        if (!cell || navigation.grid.isBlocked(cell)) return false
      }
    }
    this.wedgePhase = 'regroup'
    this.wedgePhaseAt = this.elapsed
    this.recallRiders()
    return true
  }

  private recallRiders(): void {
    for (const member of this.members) {
      member.released = false
      member.placed = false
      member.lastSeat = null
      member.seat.contact = false
      member.seat.target = null
    }
  }

  /** Riders are back on their seats (or have had their time): the wedge rides in again. */
  private regrouped(): boolean {
    if (this.averageLag() > BATTLE_FORMATION.wedge.gatheredLag
      && this.elapsed - this.wedgePhaseAt < BATTLE_FORMATION.wedge.regroupMaxSeconds) return false
    this.wedgePhase = 'formed'
    return true
  }

  /** A rider reports an enemy on (or close around) the ground the wedge is re-forming on. */
  private enemyAtRally(): boolean {
    const reach = Math.max(0, ...this.members.map(({ slot }) => Math.hypot(slot.lateral, slot.back)))
      + BATTLE_FORMATION.wedge.rallyEnemyMargin
    return this.members.some(({ seat }) =>
      seat.target !== null && Math.hypot(seat.target.x - this.anchor.x, seat.target.z - this.anchor.z) <= reach)
  }

  private followLeader(dt: number, leader: BattleFormationLeader, navigation: NavigationWorld | null,
    obstacles: readonly ObstacleData[], maxSpeed: number): number {
    const yaw = leader.group.rotation.y
    const goal = scratch.point.set(leader.combatPosition.x - Math.sin(yaw) * BATTLE_FORMATION.followDistance, 0,
      leader.combatPosition.z - Math.cos(yaw) * BATTLE_FORMATION.followDistance)
    if (this.kind === 'wedge') {
      const distance = Math.hypot(goal.x - this.tip.x, goal.z - this.tip.z)
      const step = this.stepWedgeToward(dt, goal, navigation, obstacles, maxSpeed, distance > 2)
      if (distance <= 2) this.heading = turnHeading(this.heading, yaw, dt * 2, this.kind)
      return step
    }
    const step = this.stepToward(dt, goal, navigation, maxSpeed)
    this.heading = turnHeading(this.heading, yaw, dt * 2, this.kind)
    return step
  }

  private advance(dt: number, navigation: NavigationWorld | null, obstacles: readonly ObstacleData[], maxSpeed: number): number {
    if (this.wall) return this.advanceAlongWall(dt, Math.min(maxSpeed, PACE[this.kind].advance))
    // The front rank in contact locks the block: no march, no turning, until it has been quiet a while.
    if (this.members.some(member => member.slot.row === 0 && member.seat.contact)) this.frontContactAt = this.elapsed
    if (this.elapsed - this.frontContactAt < BATTLE_FORMATION.engagedQuietSeconds) return this.halt()
    this.retargetIn -= dt
    if (this.retargetIn <= 0) {
      const retargetSeconds = formationRetargetSeconds(this.kind)
      this.retargetIn = retargetSeconds
      const enemy = this.pickGoal()
      this.goalIsEnemy = enemy !== null
      this.goal = enemy ?? this.fallbackGoal?.clone() ?? null
      if (retargetSeconds > 0 || !this.goal) this.route = null
    }
    if (!this.goal) return this.halt()
    if (this.kind === 'wedge') return this.stepWedgeToward(dt, this.goal, navigation, obstacles, maxSpeed, true)
    // Stop with the front rank at the enemy; the soldiers there fight from their seats.
    const front = this.frontOffset()
    if (Math.hypot(this.goal.x - this.anchor.x, this.goal.z - this.anchor.z) <= front + 1.2) return this.halt()
    const desired = Math.atan2(this.goal.x - this.anchor.x, this.goal.z - this.anchor.z)
    const turned = turnHeading(this.heading, desired, dt, this.kind)
    const remaining = Math.abs(Math.atan2(Math.sin(desired - turned), Math.cos(desired - turned)))
    this.heading = turned
    // Wheel in place through a sharp turn rather than sliding sideways.
    if (remaining > formationWheelInPlaceRadians(this.kind)) return this.halt()
    return this.stepToward(dt, this.goal, navigation, maxSpeed, false)
  }

  /**
   * On the battlements Attack keeps the block square to the wall, shields up, and slides it along
   * the walkway toward the nearest enemy a soldier reports (one who climbed onto the wall comes from
   * the side), until its end is level with him; the soldiers there fight from their seats. Anyone in
   * contact holds the block until it has been quiet a while; it never leaves the measured stretch.
   */
  private advanceAlongWall(dt: number, maxSpeed: number): number {
    const { line, columns } = this.wall!
    if (this.members.some(member => member.seat.contact)) this.frontContactAt = this.elapsed
    if (this.elapsed - this.frontContactAt < BATTLE_FORMATION.engagedQuietSeconds) return this.halt()
    let goal: { x: number; z: number } | null = null, best = Infinity
    for (const { seat } of this.members) {
      const target = seat.target
      if (!target) continue
      const distance = Math.hypot(target.x - this.anchor.x, target.z - this.anchor.z)
      if (distance < best) { best = distance; goal = target }
    }
    if (!goal) return this.halt()
    const half = (columns - 1) * BATTLE_FORMATION.testudo.columnSpacing / 2
    const offset = (goal.x - this.anchor.x) * line.axis.x + (goal.z - this.anchor.z) * line.axis.z
    const gap = Math.abs(offset) - half - WALL_ADVANCE_REACH
    const along = (this.anchor.x - line.base.x) * line.axis.x + (this.anchor.z - line.base.z) * line.axis.z
    const room = offset > 0 ? line.right - half - along : along - (half - line.left)
    if (gap <= 0 || room <= 0) return this.halt()
    const speed = this.ramp(maxSpeed * this.cohesionScale(), dt)
    const step = Math.min(gap, room, speed * dt) * Math.sign(offset)
    this.anchor.x += line.axis.x * step
    this.anchor.z += line.axis.z * step
    return speed
  }

  /**
   * The nearest enemy ahead, inside the forward cone; enemies behind or beside never swing the
   * block round. The current target is kept unless it is gone or a new one is clearly closer.
   */
  private pickGoal(): THREE.Vector3 | null {
    const cone = Math.cos(formationForwardConeRadians(this.kind))
    const forward = { x: Math.sin(this.heading), z: Math.cos(this.heading) }
    const origin = this.kind === 'wedge' && this.trailReady ? this.tip : this.anchor
    let best: { x: number; z: number } | null = null, bestDistance = Infinity
    let kept: { x: number; z: number } | null = null, keptDistance = Infinity
    for (const { seat } of this.members) {
      const target = seat.target
      if (!target) continue
      const dx = target.x - origin.x, dz = target.z - origin.z
      const distance = Math.hypot(dx, dz)
      if (distance > 1e-6 && (dx * forward.x + dz * forward.z) / distance < cone) continue
      if (distance < bestDistance) { bestDistance = distance; best = target }
      if (this.goal && Math.hypot(target.x - this.goal.x, target.z - this.goal.z) < BATTLE_FORMATION.targetTrackRadius
        && distance < keptDistance) { keptDistance = distance; kept = target }
    }
    const pick = kept && bestDistance > keptDistance * formationRetargetCloserRatio(this.kind) ? kept : best
    return pick ? new THREE.Vector3(pick.x, 0, pick.z) : null
  }

  /** Moves a cavalry wedge's tip using regular mounted pathfinding (direct-first + A*) and records its FollowTrail. */
  private stepWedgeToward(dt: number, goal: THREE.Vector3, navigation: NavigationWorld | null,
    obstacles: readonly ObstacleData[], maxSpeed: number, face: boolean): number {
    if (!this.trailReady) this.resetWedgeTrail()
    const distance = Math.hypot(goal.x - this.tip.x, goal.z - this.tip.z)
    if (distance < .5) return this.ramp(0, dt)
    let aim = goal
    if (navigation) {
      const blocked = findBlockingObstacleAlongPath(
        this.tip, goal, WEDGE_OBSTACLE_RADIUS, WEDGE_OBSTACLE_HEIGHT, 0, obstacles as ObstacleData[],
      ) !== null
      const route = this.wedgePath.resolveMoveTarget(
        this.tip, goal, navigation, blocked, scratch.aim, WEDGE_PATH_ARRIVAL,
      )
      if (route === 'pending' || route === 'unreachable') return this.ramp(0, dt)
      if (route === 'path') aim = scratch.aim
    }
    const dx = aim.x - this.tip.x, dz = aim.z - this.tip.z
    const length = Math.hypot(dx, dz)
    if (length < 1e-6) return this.ramp(0, dt)
    // Do not throttle the wedge for stragglers: they catch up on their own via `pace.catchUp`.
    const wanted = Math.min(maxSpeed, distance * 1.5)
    const speed = this.ramp(wanted, dt)
    const step = Math.min(length, speed * dt)
    this.tip.x += dx / length * step
    this.tip.z += dz / length * step
    this.tip.y = getTerrainHeight(this.tip.x, this.tip.z)
    this.trail.record(this.tip)
    if (face) this.heading = turnHeading(this.heading, Math.atan2(dx, dz), dt, 'wedge')
    this.trail.sampleFrom(this.tip, this.heading, this.frontOffset(), scratch.trail)
    this.anchor.set(scratch.trail.position.x, getTerrainHeight(scratch.trail.position.x, scratch.trail.position.z), scratch.trail.position.z)
    return speed
  }

  /** Moves the anchor toward `goal` along an A* route; returns the speed used. */
  private stepToward(dt: number, goal: THREE.Vector3, navigation: NavigationWorld | null, maxSpeed: number, face = true): number {
    const distance = Math.hypot(goal.x - this.anchor.x, goal.z - this.anchor.z)
    if (distance < .5) return this.ramp(0, dt)
    const aim = navigation ? this.routeAim(goal, navigation, dt) : goal
    const dx = aim.x - this.anchor.x, dz = aim.z - this.anchor.z
    const length = Math.hypot(dx, dz)
    if (length < 1e-6) return this.ramp(0, dt)
    // Slow down smoothly as the block stretches, rather than halting outright (which reads as a stutter).
    const wanted = Math.min(maxSpeed, distance * 1.5) * this.cohesionScale()
    const speed = this.ramp(wanted, dt)
    const step = Math.min(length, speed * dt)
    this.anchor.x += dx / length * step
    this.anchor.z += dz / length * step
    if (face && distance > 2) this.heading = turnHeading(this.heading, Math.atan2(dx, dz), dt, this.kind)
    return speed
  }

  /**
   * Next point to steer at along the cached route. Progress only moves forward: points the
   * anchor is close to or already past are dropped, so a replan never sends it back to a cell
   * behind it (which made the whole block shuffle back and forth).
   */
  private routeAim(goal: THREE.Vector3, navigation: NavigationWorld, dt: number): THREE.Vector3 {
    let route = this.route
    if (route) route.age += dt
    if (!route || route.age > ROUTE_REPLAN_SECONDS
      || Math.hypot(route.goal.x - goal.x, route.goal.z - goal.z) > ROUTE_GOAL_DRIFT) {
      const result = navigation.queryPath(this.anchor, goal, this)
      if (result.status === 'path') {
        route = this.route = { points: result.path.map(cell => navigation.grid.cellToWorld(cell)), index: 0, goal: goal.clone(), age: 0 }
      } else if (result.status !== 'pending') {
        route = this.route = null
      }
    }
    if (!route) return goal
    const { points } = route
    const at = (i: number) => Math.hypot(points[i].x - this.anchor.x, points[i].z - this.anchor.z)
    while (route.index < points.length) {
      const point = points[route.index], next = points[route.index + 1]
      const passed = next !== undefined && at(route.index + 1) <= Math.hypot(next.x - point.x, next.z - point.z)
      if (at(route.index) >= ROUTE_LOOKAHEAD && !passed) break
      route.index++
    }
    return route.index < points.length ? points[route.index] : goal
  }

  /** Movement pace: fixed for a testudo, the riders' own mount speed for a wedge; weather slows both alike. */
  private pace(): Pace {
    const pace = this.kind !== 'wedge' ? PACE[this.kind]
      : wedgePace(this.members.flatMap(member => member.traits.speed ? [member.traits.speed] : []))
    const weather = activeWeather().moveSpeedMultiplier
    return weather === 1 ? pace
      : { ...pace, advance: pace.advance * weather, follow: pace.follow * weather, hold: pace.hold * weather }
  }

  /** The anchor stands still: the next march ramps up from rest. */
  private halt(): number {
    this.speed = 0
    return 0
  }

  /** Moves the anchor's speed toward `wanted` at the formation's acceleration; returns the new speed. */
  private ramp(wanted: number, dt: number): number {
    const change = this.pace().acceleration * dt
    this.speed = wanted > this.speed ? Math.min(wanted, this.speed + change) : Math.max(wanted, this.speed - change * 2)
    return this.speed
  }

  /** 1 while the block is tight, easing to 0 as soldiers trail their seats by the cohesion distance. */
  private cohesionScale(): number {
    if (this.kind === 'wedge') return 1
    const lag = this.averageLag(), limit = this.pace().cohesion
    return Math.min(1, Math.max(0, (limit - lag) / (limit / 2)))
  }

  /** Average distance of the block's soldiers from their seats. */
  private averageLag(): number {
    let total = 0
    const forward = scratch.forward.set(Math.sin(this.heading), 0, Math.cos(this.heading))
    const right = scratch.right.set(forward.z, 0, -forward.x)
    let counted = 0
    for (const { actor, slot, seat } of this.members) {
      // The reserve below a wall is not part of the block on the walkway, and a soldier busy
      // fighting or loosing arrows from his seat catches up afterwards rather than halting the march.
      if (this.wall && slot.row >= this.wall.rows || seat.contact) continue
      seatPosition(this.anchor, forward, right, slot, scratch.seat)
      total += Math.hypot(actor.combatPosition.x - scratch.seat.x, actor.combatPosition.z - scratch.seat.z)
      counted++
    }
    return counted > 0 ? total / counted : 0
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
    this.route = null
  }

  /** Smoothed velocity of a seat; a re-seat jump (refill, narrowing) is not motion and resets it. */
  private trackSeatVelocity(member: Member<A>, position: THREE.Vector3, dt: number, maxSpeed: number): void {
    const { seat } = member
    const last = member.lastSeat
    if (!last || dt <= 0 || Math.hypot(position.x - last.x, position.z - last.z) > SEAT_JUMP + maxSpeed * dt) {
      seat.velocity.x = 0
      seat.velocity.z = 0
    } else {
      const blend = 1 - Math.exp(-dt / SEAT_VELOCITY_SMOOTHING)
      seat.velocity.x += ((position.x - last.x) / dt - seat.velocity.x) * blend
      seat.velocity.z += ((position.z - last.z) / dt - seat.velocity.z) * blend
    }
    member.lastSeat = (last ?? new THREE.Vector3()).copy(position)
  }

  /** Where `member` stands in the block right now, at the height of the surface he stands on. */
  private seatWorld(member: Member<A>, forward: THREE.Vector3, right: THREE.Vector3, front = 0, facingOut?: THREE.Vector3): THREE.Vector3 {
    const { actor, slot } = member
    let position: THREE.Vector3
    if (this.kind === 'wedge' && this.trailReady) {
      const behind = Math.max(0, slot.back + front)
      this.trail.sampleFrom(this.tip, this.heading, behind, scratch.trail)
      const yaw = scratch.trail.yaw
      const rowFwd = scratch.rowForward.set(Math.sin(yaw), 0, Math.cos(yaw))
      const rowRight = scratch.rowRight.set(rowFwd.z, 0, -rowFwd.x)
      position = new THREE.Vector3(
        scratch.trail.position.x + rowRight.x * slot.lateral,
        0,
        scratch.trail.position.z + rowRight.z * slot.lateral,
      )
      facingOut?.copy(rowFwd)
    } else {
      position = seatPosition(this.anchor, forward, right, slot, new THREE.Vector3())
      if (facingOut) seatFacing(forward, right, slot, facingOut)
    }
    position.y = !this.wall ? (raisedFloorHeight(this.anchor) ?? surfaceHeight(position.x, position.z, actor.combatPosition.y))
      : slot.row < this.wall.rows ? this.wall.line.heightAt(position.x, position.z) ?? this.wall.line.y
        : getTerrainHeight(position.x, position.z)
    return position
  }

  /** Every member's seat and heading, for standing soldiers straight onto their seats. */
  seats(): { actor: A; position: THREE.Vector3; heading: number }[] {
    const forward = new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading))
    const right = new THREE.Vector3(forward.z, 0, -forward.x)
    const front = this.frontOffset()
    return this.members.map(member => {
      const facing = new THREE.Vector3()
      const position = this.seatWorld(member, forward, right, front, facing)
      return { actor: member.actor, position, heading: Math.atan2(facing.x, facing.z) }
    })
  }

  private placeSeats(anchorSpeed: number, pace: Pace, dt: number, survey: GroundSurvey): void {
    const forward = scratch.forward.set(Math.sin(this.heading), 0, Math.cos(this.heading))
    const right = scratch.right.set(forward.z, 0, -forward.x)
    const front = this.frontOffset()
    const speedLimit = anchorSpeed > 0 ? anchorSpeed + pace.catchUp : pace.hold
    // On open ground a soldier whose seat runs onto a tree steps round it alone; the block keeps its shape.
    const ground = !this.wall && raisedFloorHeight(this.anchor) === null ? survey.probe : null
    const facings = this.members.map(() => new THREE.Vector3())
    const positions = this.members.map((member, index) => this.seatWorld(member, forward, right, front, facings[index]))
    const lead = anchorSpeed * TREE_STEP_ASIDE_LEAD_SECONDS
    const rate = Math.max(TREE_STEP_ASIDE_MIN_RATE, anchorSpeed) * dt
    const spacing = BATTLE_FORMATION[this.kind].columnSpacing
    this.members.forEach((member, index) => {
      const { actor, seat } = member
      const position = positions[index]
      const facing = facings[index]
      const rowRight = this.kind === 'wedge' && this.trailReady
        ? scratch.rowRight.set(facing.z, 0, -facing.x) : right
      const wanted = ground && position.y - getTerrainHeight(position.x, position.z) < .3
        ? treeStepAside(ground, positions, index, facing, rowRight, lead, member.slot.lateral, spacing) : 0
      // Lining up on a wall re-seats everyone at once; no step round a tree carries onto the walkway.
      member.aside = this.wall ? 0 : member.aside + Math.max(-rate, Math.min(rate, wanted - member.aside))
      if (member.aside !== 0) {
        position.addScaledVector(rowRight, member.aside)
        position.y = surfaceHeight(position.x, position.z, actor.combatPosition.y)
      }
      seat.rampart = this.wall !== null && member.slot.row < this.wall.rows
      this.trackSeatVelocity(member, position, dt, speedLimit)
      actor.holdBattleFormationSeat(seat, position, facing, speedLimit)
      member.placed ||= actor.battleFormation === seat
    })
  }
}

function slotAngle(slot: BattleFormationSlot): number {
  let angle = Math.atan2(slot.lateral, -slot.back)
  if (angle < 0) angle += Math.PI * 2
  return angle
}

function seatFacing(forward: THREE.Vector3, right: THREE.Vector3, slot: BattleFormationSlot, out: THREE.Vector3): THREE.Vector3 {
  if (!slot.facing) return out.copy(forward)
  return out.set(right.x * slot.facing.x + forward.x * slot.facing.z, 0,
    right.z * slot.facing.x + forward.z * slot.facing.z).normalize()
}

function seatPosition(anchor: THREE.Vector3, forward: THREE.Vector3, right: THREE.Vector3, slot: BattleFormationSlot, out: THREE.Vector3): THREE.Vector3 {
  return out.set(anchor.x + right.x * slot.lateral - forward.x * slot.back, anchor.y,
    anchor.z + right.z * slot.lateral - forward.z * slot.back)
}

/**
 * Town-center floors sit a short step above the ground. A formation opened on
 * that floor keeps every seat there: dropping the feet onto the terrain puts
 * them inside the foundation, which shoves the company out through the door.
 * Wall walks are higher and use their own surface.
 */
function raisedFloorHeight(anchor: THREE.Vector3): number | null {
  const rise = anchor.y - getTerrainHeight(anchor.x, anchor.z)
  return rise > .35 && rise < 2 ? anchor.y : null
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

/** A wall testudo stops sliding once its end stands this close to the enemy along the wall (m). */
const WALL_ADVANCE_REACH = 1.2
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
 * Narrowest passable width (metres) across the formation's path over the next `lookahead`
 * metres (0: just where it stands): ramps and wall walks report their built width, open ground is
 * swept on the navigation grid.
 */
export function measureCorridorWidth(navigation: NavigationWorld | null, obstacles: readonly ObstacleData[],
  anchor: THREE.Vector3, heading: number, lookahead: number = BATTLE_FORMATION.corridorLookahead): number {
  return surveyCorridorWidth(new GroundSurvey(navigation, obstacles), anchor, heading, lookahead)
}

function surveyCorridorWidth(survey: GroundSurvey, anchor: THREE.Vector3, heading: number, lookahead: number): number {
  const forward = { x: Math.sin(heading), z: Math.cos(heading) }
  const right = { x: forward.z, z: -forward.x }
  const { probe } = survey
  let width = Infinity
  for (let along = 0; along <= lookahead; along += 2.5) {
    const point = scratch.point.set(anchor.x + forward.x * along, anchor.y, anchor.z + forward.z * along)
    width = Math.min(width, builtWidthAt(survey, point) ?? groundWidthAt(probe, point, right))
  }
  return width
}

function builtWidthAt(survey: GroundSurvey, point: THREE.Vector3): number | null {
  const { navigation } = survey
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
  for (const surface of survey.walkSurfaces) {
    const y = getWalkRampHeight(surface, point.x, point.z)
    if (y !== null && Math.abs(y - point.y) < 1.5 && y - getTerrainHeight(point.x, point.z) > .3) return surface.halfWidth * 2
  }
  return null
}

/**
 * A clump of trees no wider than this (m) across the march is not a passage edge: the soldiers
 * whose seats it covers step round it and the rest keep their places. Every other obstacle — the
 * walls either side of a gate, a barricade, the map edge — still narrows the formation. Wide
 * enough for a tree whose footprint covers 2×2 grid cells, crossed corner to corner.
 */
const TREE_CLUMP_SPAN = 6
/** A soldier starts stepping aside this long (s) before his seat reaches a tree. */
const TREE_STEP_ASIDE_LEAD_SECONDS = .5
/** Slowest sideways pace (m/s) of a seat stepping round a tree, or back. */
const TREE_STEP_ASIDE_MIN_RATE = 4

/** The navigation grid, and which of its blocked cells are trees. */
interface GroundProbe {
  grid: NavigationWorld['grid']
  trees: Set<number>
}

/**
 * What the world's obstacles look like to a formation, read once and shared by every formation of
 * one runtime update: nothing a formation does in that update moves an obstacle.
 */
class GroundSurvey {
  private ground: GroundProbe | null | undefined
  private surfaces: WalkRampSurface[] | undefined

  constructor(readonly navigation: NavigationWorld | null, private readonly obstacles: readonly ObstacleData[]) {}

  get probe(): GroundProbe | null {
    return this.ground ??= this.navigation ? groundProbe(this.navigation, this.obstacles) : null
  }

  /** Walkable tops (vehicle decks, ramps) in obstacle order. */
  get walkSurfaces(): readonly WalkRampSurface[] {
    if (!this.surfaces) {
      this.surfaces = []
      for (const { walkSurface } of this.obstacles) if (walkSurface) this.surfaces.push(walkSurface)
    }
    return this.surfaces
  }
}

function groundProbe(navigation: NavigationWorld, obstacles: readonly ObstacleData[]): GroundProbe {
  const grid = navigation.grid
  const trees = new Set<number>()
  for (const obstacle of obstacles) {
    if (obstacle.damageable?.kind !== 'tree' || obstacle.navigationPassable) continue
    const [x0, x1, z0, z1] = grid.boxCellRange(obstacle.navigationBox ?? obstacle.box)
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) trees.add(z * grid.width + x)
  }
  return { grid, trees }
}

/** 'tree' for a cell only trees block, 'blocked' for any other obstacle or off the map. */
function groundAt(probe: GroundProbe, x: number, z: number): 'open' | 'tree' | 'blocked' {
  const cell = probe.grid.worldToCell({ x, z })
  if (!cell) return 'blocked'
  if (!probe.grid.isBlocked(cell)) return 'open'
  return probe.trees.has(cell.z * probe.grid.width + cell.x) ? 'tree' : 'blocked'
}

function groundWidthAt(probe: GroundProbe | null, point: THREE.Vector3, right: { x: number; z: number }): number {
  if (!probe) return Infinity
  const at = (offset: number) => groundAt(probe, point.x + right.x * offset, point.z + right.z * offset)
  // A probe that starts inside an obstacle says nothing about the passage.
  if (at(0) !== 'open') return Infinity
  const step = probe.grid.cellSize / 2
  const clearTo = (side: 1 | -1): number => {
    let clear = 0
    while (clear < CORRIDOR_PROBE_HALF_WIDTH) {
      const next = at(side * (clear + step))
      if (next === 'open') { clear += step; continue }
      if (next === 'blocked') break
      // A tree: look past it. A clump wider than a few trees, or one against a wall, bounds the passage.
      let end = clear + step, ground = at(side * (end + step))
      while (ground === 'tree' && end - clear < TREE_CLUMP_SPAN) { end += step; ground = at(side * (end + step)) }
      if (ground !== 'open') break
      clear = end + step
    }
    return clear
  }
  const rightClear = clearTo(1), left = clearTo(-1)
  return rightClear >= CORRIDOR_PROBE_HALF_WIDTH && left >= CORRIDOR_PROBE_HALF_WIDTH ? Infinity : left + rightClear
}

/**
 * How far right (m, negative is left) the soldier at `positions[index]` steps to pass a tree his
 * seat reaches within `lead` metres: the nearest open ground at least half a file from every
 * other seat, a tie going outward from the centre line. 0 when no tree is in the way, or when
 * the obstacle is not a tree (nothing to step round) or no such ground is near.
 */
function treeStepAside(probe: GroundProbe, positions: readonly THREE.Vector3[], index: number,
  forward: THREE.Vector3, right: THREE.Vector3, lead: number, lateral: number, spacing: number): number {
  const seat = positions[index]
  const gap = spacing / 2
  const first = lateral >= 0 ? 1 : -1
  const step = probe.grid.cellSize / 4
  for (let along = 0; along <= lead + 1e-6; along += probe.grid.cellSize / 2) {
    const x = seat.x + forward.x * along, z = seat.z + forward.z * along
    const ground = groundAt(probe, x, z)
    if (ground === 'open') continue
    if (ground === 'blocked') return 0
    const fits = (offset: number) => {
      if (groundAt(probe, x + right.x * offset, z + right.z * offset) !== 'open') return false
      const sx = seat.x + right.x * offset, sz = seat.z + right.z * offset
      return positions.every((other, i) => i === index || Math.hypot(other.x - sx, other.z - sz) >= gap)
    }
    for (let offset = step; offset <= TREE_CLUMP_SPAN; offset += step) {
      if (fits(first * offset)) return first * offset
      if (fits(-first * offset)) return -first * offset
    }
    return 0
  }
  return 0
}

/** Live battle formations of one command controller. */
export class BattleFormationRuntime<A extends BattleFormationActor = BattleFormationActor, K extends string = ArmyCommandTarget> {
  private readonly formations: LiveBattleFormation<A, K>[] = []
  private leader: () => BattleFormationLeader | null = () => null
  private lastUpdate: number | null = null

  constructor(private readonly navigation: () => NavigationWorld | null, private readonly obstacles: readonly ObstacleData[]) {}

  /** Read each frame: the player object can be replaced (a hero swap). */
  setLeader(leader: () => BattleFormationLeader | null): void { this.leader = leader }

  /**
   * Seats `members` around `center`, facing `forward`, holding position. Replaces any formation of `target`.
   * `leader` gives this formation its own Follow leader instead of the runtime's (the player).
   */
  create(id: number, kind: BattleFormationKind, target: K, members: readonly { actor: A; traits: BattleFormationTraits }[],
    center: THREE.Vector3, forward: THREE.Vector3, leader?: () => BattleFormationLeader | null, maxWidth = Infinity): void {
    this.remove(target)
    const formation = new LiveBattleFormation<A, K>(id, kind, target, center, forward, leader, maxWidth)
    for (const { actor, traits } of members) formation.join(actor, traits)
    formation.relayout()
    this.formations.push(formation)
    const navigation = this.navigation()
    formation.update(0, navigation, this.obstacles, this.leaderOf(formation), new GroundSurvey(navigation, this.obstacles))
  }

  /** The seats of `target`'s live formation (empty when it has none). */
  seatsOf(target: K): { actor: A; position: THREE.Vector3; heading: number }[] {
    return this.find(target)?.seats() ?? []
  }

  private leaderOf(formation: LiveBattleFormation<A, K>): BattleFormationLeader | null {
    return formation.leader ? formation.leader() : this.leader()
  }

  formationOf(target: K): { kind: BattleFormationKind; mode: BattleFormationMode } | null {
    const formation = this.find(target)
    return formation ? { kind: formation.kind, mode: formation.mode } : null
  }

  /**
   * Attack advances, Defend holds and Follow trails the leader. A wedge charges by itself on Attack
   * (it opens near the enemy), so Charge is the same as Attack for it; a testudo breaks up on
   * Charge, and a circle is defend-only (Attack, Charge and Follow break it up).
   */
  command(target: K, order: 'attack' | 'charge' | 'defend' | 'follow'): 'accepted' | 'dissolved' | 'none' {
    const formation = this.find(target)
    if (!formation) return 'none'
    if (order === 'charge' && formation.kind === 'testudo') {
      this.dissolve(target)
      return 'dissolved'
    }
    if (formation.kind === 'circle' && order !== 'defend') {
      this.dissolve(target)
      return 'dissolved'
    }
    formation.setMode(order === 'attack' || order === 'charge' ? 'advance' : order === 'defend' ? 'hold' : 'follow')
    return 'accepted'
  }

  /** Where `target`'s advance or charge heads while its soldiers see no enemy ahead. */
  setFallbackGoal(target: K, goal: { x: number; z: number } | null): void {
    const formation = this.find(target)
    if (formation) formation.fallbackGoal = goal ? new THREE.Vector3(goal.x, 0, goal.z) : null
  }

  dissolve(target: K): boolean {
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
    const navigation = this.navigation(), survey = new GroundSurvey(navigation, this.obstacles)
    for (let i = this.formations.length - 1; i >= 0; i--) {
      if (!this.formations[i].update(step, navigation, this.obstacles, this.leaderOf(this.formations[i]), survey)) this.formations.splice(i, 1)
    }
  }

  clear(): void { this.formations.length = 0 }

  private find(target: K): LiveBattleFormation<A, K> | undefined {
    return this.formations.find(formation => formation.target === target)
  }

  private remove(target: K): void {
    const formation = this.find(target)
    if (!formation) return
    formation.dissolve()
    this.formations.splice(this.formations.indexOf(formation), 1)
  }
}
