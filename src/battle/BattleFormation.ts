/**
 * Battle formations ("兵陣") chosen from Formation: infantry testudo / circle and cavalry wedge.
 * Pure shape and slot assignment; the live march, follow and refill belong to BattleFormationRuntime.
 */

export type BattleFormationKind = 'testudo' | 'circle' | 'wedge'
/** Why a group cannot form a battle formation; the menu greys the option out with this reason. */
export type BattleFormationUnavailable = 'empty' | 'mixed' | 'ranged' | 'air' | 'too_many_cavalry'
export type BattleShieldPose = 'crouchFront' | 'front' | 'frontHigh' | 'overhead'

export interface BattleFormationTraits {
  mounted: boolean
  flying: boolean
  shield: boolean
  /**
   * Fighting with a bow or javelins in hand. He stands in the rear and does not raise a shield.
   * Sheathing that weapon for melee clears this, so a working shield takes a front rank.
   */
  ranged: boolean
  lance: boolean
  /** Normal riding speed of the soldier's mount (m/s); a wedge moves at its slowest rider's pace. */
  speed?: number
}

export const BATTLE_FORMATION = {
  /**
   * A small testudo is about √n wide; a large one stops deepening at `maxRows` and widens instead
   * (up to `maxColumns`), so a big army forms a broad block rather than a long column.
   */
  testudo: { columnSpacing: 1.3, rowSpacing: 1.5, minColumns: 4, maxColumns: 30, maxRows: 8 },
  /** Concentric outward-facing rings: same inter-soldier spacing as the testudo. */
  circle: { columnSpacing: 1.3, rowSpacing: 1.5 },
  wedge: {
    columnSpacing: 2.6, rowSpacing: 3.4, maxMembers: 50, rowWidths: [1, 3, 5, 7, 9, 11, 9, 7, 5, 3, 1],
    /** Turning limit of a cavalry wedge (90° per second). */
    maxTurnRadiansPerSecond: Math.PI / 2,
    /** Cavalry wedges never halt to wheel in place; they keep riding while turning. */
    wheelInPlaceRadians: Infinity,
    /** Cavalry wedges re-aim immediately and switch to any closer enemy without hysteresis. */
    retargetSeconds: 0,
    retargetCloserRatio: 1,
    /** Cavalry wedges acquire enemies in all directions (360°). */
    forwardConeRadians: Math.PI,
    /** Front rank this close (m) to the enemy it rides at: the wedge opens and every rider charges. */
    releaseDistance: 10,
    /** A released rider has ridden through once he is this far (m) past that enemy along the charge. */
    throughDistance: 8,
    /** The released charge regroups after this long (s) even if some riders are still fighting. */
    releaseMaxSeconds: 6,
    /** The rally point lies this far (m) past the charged enemy, along the charge. */
    rallyBeyond: 35,
    /** An enemy this close (m) to the regrouping wedge's outermost seat means no open ground: it breaks up. */
    rallyEnemyMargin: 6,
    /** Regrouped once riders average this close (m) to their seats, or after `regroupMaxSeconds`. */
    gatheredLag: 3,
    regroupMaxSeconds: 8,
  },
  /** Incoming combat damage multiplier while holding a seat in each formation. */
  damageMultiplier: { testudo: 0.7, circle: 0.5, wedge: 1 } as const,
  /** A gather (集合) of only ranged soldiers stands this much more open in both directions. */
  rangedGatherSpacingScale: 1.5,
  /** Corridor probe distance ahead of the anchor along its route. */
  corridorLookahead: 10,
  /** A narrowed formation widens only after this long with room to spare. */
  widenDelaySeconds: 2,
  /** A gap left by a fallen soldier is filled after this delay. */
  refillDelaySeconds: .5,
  /** Turning limit of an advancing infantry formation (30° per second). */
  maxTurnRadiansPerSecond: Math.PI / 6,
  /** Above this remaining turn angle (60°), an advancing infantry formation halts to wheel in place. */
  wheelInPlaceRadians: Math.PI / 3,
  /** The formation's centre trails the player by this much on Follow me. */
  followDistance: 6,
  /** Seconds between re-aiming an advance at the nearest enemy group. */
  retargetSeconds: 1,
  /** An advance only aims at enemies within this angle of its heading (60° either side). */
  forwardConeRadians: Math.PI / 3,
  /** A new target must be this much closer (as a ratio) to replace the one being marched on. */
  retargetCloserRatio: .7,
  /** An enemy reported within this many metres of the current goal is the same target, moved. */
  targetTrackRadius: 4,
  /** After the front rank's last contact, the advance waits this long before marching again. */
  engagedQuietSeconds: 2,
  /** On a wall walk: front-rank gap to the battlements, and walkway width given up per row count. */
  wallFrontMargin: .9,
  wallDepthMargin: 1.5,
  /** A placement this close (radians) to square-on to a wall walk forms up along the battlements. */
  wallFacingTolerance: Math.PI / 4,
} as const

export function battleFormationAvailability(members: readonly BattleFormationTraits[]):
  { kind: BattleFormationKind } | { unavailable: BattleFormationUnavailable } {
  if (members.length === 0) return { unavailable: 'empty' }
  if (members.some(member => member.flying)) return { unavailable: 'air' }
  const mounted = members.filter(member => member.mounted).length
  if (mounted > 0 && mounted < members.length) return { unavailable: 'mixed' }
  if (mounted > 0) {
    return members.length > BATTLE_FORMATION.wedge.maxMembers ? { unavailable: 'too_many_cavalry' } : { kind: 'wedge' }
  }
  return members.every(member => member.ranged) ? { unavailable: 'ranged' } : { kind: 'testudo' }
}

export function battleFormationUnavailableLabel(reason: BattleFormationUnavailable): string {
  switch (reason) {
    case 'empty': return '沒有可結陣的士兵'
    case 'mixed': return '步騎混編不能結兵陣'
    case 'ranged': return '純遠程部隊不能結兵陣'
    case 'air': return '空軍不能結兵陣'
    case 'too_many_cavalry': return `超過 ${BATTLE_FORMATION.wedge.maxMembers} 騎不能結錐形陣`
  }
}

/** Placement order inside the formation: lower ranks stand in front. */
export function battleFormationRank(kind: BattleFormationKind, traits: BattleFormationTraits): number {
  if (kind === 'wedge') return traits.lance ? 0 : 1
  return traits.ranged ? 2 : traits.shield ? 0 : 1
}

/** Columns of a full testudo row: about √n but never more than 8 rows deep, 4–30 wide and inside the corridor. */
export function testudoColumns(count: number, corridorColumns = Infinity): number {
  const { minColumns, maxColumns, maxRows } = BATTLE_FORMATION.testudo
  const wanted = Math.max(Math.round(Math.sqrt(count)), Math.ceil(count / maxRows))
  const preferred = Math.min(count, Math.max(minColumns, Math.min(maxColumns, wanted)))
  return Math.max(1, Math.min(preferred, Math.floor(corridorColumns)))
}

/** How many soldiers fit across `width` metres. */
export function corridorColumns(kind: BattleFormationKind, width: number): number {
  return Math.max(1, Math.floor(width / BATTLE_FORMATION[kind].columnSpacing))
}

/** Incoming combat damage multiplier for a soldier holding a seat in `kind`. */
export function battleFormationDamageMultiplier(kind: BattleFormationKind): number {
  return BATTLE_FORMATION.damageMultiplier[kind]
}

/**
 * Concentric ring radii (outermost first) and capacities for `count` soldiers in a circle.
 * Picks the smallest outer radius whose concentric rings (spaced by `rowSpacing`) fit everyone,
 * keeping the perimeter tight and the outer shield rings thick.
 */
export function circleRings(count: number): { radius: number; capacity: number }[] {
  if (count <= 0) return []
  if (count === 1) return [{ radius: 0, capacity: 1 }]
  const { columnSpacing, rowSpacing } = BATTLE_FORMATION.circle
  const ringCapacity = (radius: number): number =>
    radius < columnSpacing / 2 ? 1 : Math.max(1, Math.floor(2 * Math.PI * radius / columnSpacing))
  const build = (outerRadius: number): { radius: number; capacity: number }[] => {
    const rings: { radius: number; capacity: number }[] = []
    for (let r = outerRadius; r >= -1e-6; r -= rowSpacing) {
      const clamped = r < columnSpacing / 2 ? 0 : r
      rings.push({ radius: clamped, capacity: ringCapacity(clamped) })
      if (clamped === 0) break
    }
    return rings
  }
  // Guarantee `high` always holds at least `count` (guarding against IEEE-754 floor rounding).
  let low = columnSpacing / 2
  let high = Math.max(low, ((count + 1) * columnSpacing) / (2 * Math.PI))
  while (build(high).reduce((sum, ring) => sum + ring.capacity, 0) < count) high += rowSpacing
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2
    const total = build(mid).reduce((sum, ring) => sum + ring.capacity, 0)
    if (total >= count) high = mid
    else low = mid
  }
  const full = build(high)
  const rings: { radius: number; capacity: number }[] = []
  let remaining = count
  for (const ring of full) {
    if (remaining <= 0) break
    const take = Math.min(ring.capacity, remaining)
    rings.push({ radius: ring.radius, capacity: take })
    remaining -= take
  }
  return rings
}

/**
 * Row widths front to back (or outermost ring inward for `circle`). The testudo puts ranged
 * soldiers in their own rear rows; the wedge follows the 1-3-5-…-11-…-1 diamond with rows clipped
 * to the corridor and any overflow queued behind it at the corridor's width. A short last row is
 * centred by slot placement.
 */
export function battleFormationRows(kind: BattleFormationKind, ranks: readonly number[], corridor = Infinity,
  wall?: BattleFormationWall): number[] {
  const widths: number[] = []
  if (kind === 'circle') {
    return circleRings(ranks.length).map(ring => ring.capacity)
  }
  if (kind === 'testudo' && wall) {
    // Along the battlements: shields, then melee, then archers fill rows of the wall's length in
    // rank order; rows past the walkway's depth are the reserve waiting below.
    for (let left = ranks.length; left > 0; left -= wall.columns) widths.push(Math.min(wall.columns, left))
    return widths
  }
  if (kind === 'wedge') {
    let remaining = ranks.length
    const narrow = Math.max(1, Math.floor(corridor))
    for (const width of BATTLE_FORMATION.wedge.rowWidths) {
      if (remaining <= 0) break
      const row = Math.min(width, narrow, remaining)
      widths.push(row)
      remaining -= row
    }
    while (remaining > 0) {
      const row = Math.min(narrow, Math.max(...BATTLE_FORMATION.wedge.rowWidths), remaining)
      widths.push(row)
      remaining -= row
    }
    return widths
  }
  const line = ranks.filter(rank => rank < 2).length
  const ranged = ranks.length - line
  // Width from the whole block (archers included), so their rear rows do not stretch it deeper.
  const columns = testudoColumns(Math.max(1, ranks.length), corridor)
  for (let left = line; left > 0; left -= columns) widths.push(Math.min(columns, left))
  for (let left = ranged; left > 0; left -= columns) widths.push(Math.min(columns, left))
  return widths
}

/** A testudo formed up along a wall walk, facing out. */
export interface BattleFormationWall {
  /** Rows that fit across the walkway; rows behind them wait below the wall. */
  rows: number
  /** Soldiers per row along the battlements. */
  columns: number
}

/** Rows a testudo forms on a wall walk this wide: (width − 1.5 m) ÷ row spacing, at least 2. */
export function wallRows(width: number): number {
  return Math.max(2, Math.floor((width - BATTLE_FORMATION.wallDepthMargin) / BATTLE_FORMATION.testudo.rowSpacing))
}

/** Soldiers per row on a wall: enough for `count` men in `rows` rows, but no longer than the stretch of wall. */
export function wallColumns(count: number, rows: number, length: number): number {
  const fit = Math.max(1, Math.floor(length / BATTLE_FORMATION.testudo.columnSpacing))
  return Math.max(1, Math.min(fit, Math.ceil(count / rows)))
}

export interface BattleFormationSeat {
  id: string
  rank: number
  /** Where the soldier stood in the previous layout; absent on the first layout. */
  previous?: { row: number; lateral: number }
}

export interface BattleFormationSlot {
  row: number
  column: number
  /** Metres right of the formation centre line. */
  lateral: number
  /** Metres behind the formation's centre (negative is in front of it). */
  back: number
  /** Optional unit facing vector in formation-local space (x = right, z = forward); omitted uses formation forward. */
  facing?: { x: number; z: number }
}

/** Shortest angular distance between two angles (radians). */
function angleDistance(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
}

/**
 * Seats each soldier for the current head count. Front rows (or outer rings for `circle`) take the
 * lowest ranks first; a soldier keeps his row when it still has room for his rank, and a gap is
 * filled from the nearest row behind, by the soldier closest to it across the row (or angle).
 * Inside a row soldiers keep their left-to-right (or angular) order, so nobody crosses the block.
 */
export function assignBattleFormation(kind: BattleFormationKind, seats: readonly BattleFormationSeat[],
  corridor = Infinity, wall?: BattleFormationWall): { rows: number[]; slots: Map<string, BattleFormationSlot> } {
  const sorted = [...seats].sort((a, b) => a.rank - b.rank)
  const rings = kind === 'circle' ? circleRings(sorted.length) : null
  const rows = rings ? rings.map(ring => ring.capacity) : battleFormationRows(kind, sorted.map(seat => seat.rank), corridor, wall)
  const { columnSpacing, rowSpacing } = BATTLE_FORMATION[kind]
  const centreBack = (rows.length - 1) * rowSpacing / 2
  const slots = new Map<string, BattleFormationSlot>()
  const pool = [...seats]
  let start = 0
  for (let row = 0; row < rows.length; row++) {
    const width = rows[row]
    const wanted = sorted.slice(start, start + width)
    start += width
    const rowMembers: BattleFormationSeat[] = []
    for (const rank of new Set(wanted.map(seat => seat.rank))) {
      const need = wanted.filter(seat => seat.rank === rank).length
      // Gaps in this row sit where this row's previous members no longer stand.
      const candidates = pool.filter(seat => seat.rank === rank)
        .sort((a, b) => previousRow(a) - previousRow(b)
          || Math.abs(previousRow(a) - row) - Math.abs(previousRow(b) - row)
          || (rings
            ? circleGapDistance(a, row, pool, width) - circleGapDistance(b, row, pool, width)
            : gapDistance(a, row, pool, width, columnSpacing) - gapDistance(b, row, pool, width, columnSpacing))
          || seatOrder(a, b))
      for (const seat of candidates.slice(0, need)) {
        rowMembers.push(seat)
        pool.splice(pool.indexOf(seat), 1)
      }
    }
    rowMembers.sort((a, b) => (a.previous?.lateral ?? 0) - (b.previous?.lateral ?? 0) || seatOrder(a, b))
    if (rings) {
      const radius = rings[row].radius
      const phase = (row % 2) * (Math.PI / Math.max(1, width))
      rowMembers.forEach((seat, column) => {
        const angle = width === 1 && radius === 0 ? 0 : (column / width) * Math.PI * 2 + phase
        const sin = Math.sin(angle), cos = Math.cos(angle)
        slots.set(seat.id, {
          row,
          column,
          lateral: radius * sin,
          back: -radius * cos,
          facing: radius > 0 ? { x: sin, z: cos } : { x: 0, z: 1 },
        })
      })
    } else {
      rowMembers.forEach((seat, column) => {
        slots.set(seat.id, { row, column, lateral: (column - (width - 1) / 2) * columnSpacing, back: row * rowSpacing - centreBack })
      })
    }
  }
  return { rows, slots }
}

function previousRow(seat: BattleFormationSeat): number { return seat.previous?.row ?? Number.MAX_SAFE_INTEGER }

function seatOrder(a: BattleFormationSeat, b: BattleFormationSeat): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Lateral distance from a soldier behind to the nearest empty seat of `row`. */
function gapDistance(seat: BattleFormationSeat, row: number, pool: readonly BattleFormationSeat[], width: number,
  columnSpacing: number): number {
  if (!seat.previous || seat.previous.row === row) return 0
  const occupied = pool.filter(other => other.previous?.row === row).map(other => other.previous!.lateral)
  let best = Infinity
  for (let column = 0; column < width; column++) {
    const lateral = (column - (width - 1) / 2) * columnSpacing
    if (occupied.some(taken => Math.abs(taken - lateral) < columnSpacing / 2)) continue
    best = Math.min(best, Math.abs(lateral - seat.previous.lateral))
  }
  return best
}

/** Angular distance from an inner-ring soldier to the nearest empty angular slot of ring `row`. */
function circleGapDistance(seat: BattleFormationSeat, row: number, pool: readonly BattleFormationSeat[], width: number): number {
  if (!seat.previous || seat.previous.row === row) return 0
  const occupied = pool.filter(other => other.previous?.row === row).map(other => other.previous!.lateral)
  const step = (Math.PI * 2) / Math.max(1, width)
  const phase = (row % 2) * (Math.PI / Math.max(1, width))
  let best = Infinity
  for (let column = 0; column < width; column++) {
    const angle = (column / width) * Math.PI * 2 + phase
    if (occupied.some(taken => angleDistance(taken, angle) < step / 2)) continue
    best = Math.min(best, angleDistance(angle, seat.previous.lateral))
  }
  return best
}

/**
 * Shield pose by formation and mode:
 * - Wedge: every rider with a shield holds it forward (also through his blows).
 * - Circle (always defending) and defending Testudo (`defending = true`):
 *   row 0 crouches with shield forward, row 1 stands with shield angled 45° forward-up,
 *   row 2+ lifts shield overhead.
 * - Attacking / moving Testudo (`defending = false`):
 *   row 0 stands with shield forward, row 1+ lifts shield overhead.
 */
export function battleShieldPose(kind: BattleFormationKind, slot: BattleFormationSlot, shield: boolean,
  defending = false): BattleShieldPose | null {
  if (!shield) return null
  if (kind === 'wedge') return 'front'
  if (kind === 'circle' || defending) {
    if (slot.row === 0) return 'crouchFront'
    if (slot.row === 1) return 'frontHigh'
    return 'overhead'
  }
  return slot.row === 0 ? 'front' : 'overhead'
}

/** Maximum turning rate (radians/s) for `kind`. */
export function formationTurnRate(kind: BattleFormationKind): number {
  return kind === 'wedge' ? BATTLE_FORMATION.wedge.maxTurnRadiansPerSecond : BATTLE_FORMATION.maxTurnRadiansPerSecond
}

/** Remaining turn angle (radians) above which an advancing formation halts to wheel in place. */
export function formationWheelInPlaceRadians(kind: BattleFormationKind): number {
  return kind === 'wedge' ? BATTLE_FORMATION.wedge.wheelInPlaceRadians : BATTLE_FORMATION.wheelInPlaceRadians
}

/** Seconds between re-aiming an advance for `kind`. */
export function formationRetargetSeconds(kind: BattleFormationKind): number {
  return kind === 'wedge' ? BATTLE_FORMATION.wedge.retargetSeconds : BATTLE_FORMATION.retargetSeconds
}

/** Distance ratio a new enemy must beat to replace the tracked target for `kind`. */
export function formationRetargetCloserRatio(kind: BattleFormationKind): number {
  return kind === 'wedge' ? BATTLE_FORMATION.wedge.retargetCloserRatio : BATTLE_FORMATION.retargetCloserRatio
}

/** Half-angle (radians) of the forward enemy-acquisition cone for `kind`. */
export function formationForwardConeRadians(kind: BattleFormationKind): number {
  return kind === 'wedge' ? BATTLE_FORMATION.wedge.forwardConeRadians : BATTLE_FORMATION.forwardConeRadians
}

/** Turn `current` toward `desired` (both radians, heading = atan2(dx, dz)) by at most the turn limit. */
export function turnHeading(current: number, desired: number, dt: number, kind?: BattleFormationKind): number {
  const delta = Math.atan2(Math.sin(desired - current), Math.cos(desired - current))
  const rate = kind ? formationTurnRate(kind) : BATTLE_FORMATION.maxTurnRadiansPerSecond
  const step = rate * Math.max(0, dt)
  return current + Math.max(-step, Math.min(step, delta))
}

/** Narrow at once, widen only after the corridor has stayed wide for `widenDelaySeconds`. */
export class CorridorWidth {
  private wideFor = 0
  columns = Infinity

  update(measured: number, dt: number): number {
    if (measured < this.columns) {
      this.columns = measured
      this.wideFor = 0
    } else if (measured > this.columns) {
      this.wideFor += dt
      if (this.wideFor >= BATTLE_FORMATION.widenDelaySeconds) {
        this.columns = measured
        this.wideFor = 0
      }
    } else {
      this.wideFor = 0
    }
    return this.columns
  }
}

/** A soldier's live seat in a battle formation: the runtime writes the pose and pace, the soldier reports contact. */
export interface BattleFormationSeatState {
  readonly commandId: number
  readonly kind: BattleFormationKind
  shieldPose: BattleShieldPose | null
  /** Horse archers fight with their sidearm while in the wedge. */
  meleeOnly: boolean
  /**
   * The seat is on a town wall walk: its soldier keeps his rampart duty (targets out to bow range,
   * archers shoot over the battlements from the seat). Every other seat releases that duty.
   */
  rampart: boolean
  /** Written by the soldier each frame: an enemy is in reach of its weapon. */
  contact: boolean
  /** Written by the soldier: where its nearest enemy stands, or null. */
  target: { x: number; z: number } | null
  /**
   * How fast the seat itself is moving (m/s, smoothed). A soldier matches this and only steers
   * gently toward the seat, so a marching block walks steadily instead of stop-and-go.
   */
  velocity: { x: number; z: number }
}

/**
 * First seating from where soldiers stand: relative to their own centre, the men furthest forward
 * take the front ranks and each rank keeps their left-to-right order, so nobody has to cross the
 * block to reach a seat (the slot matching Bannerlord and Age of Empires formations use).
 */
export function initialBattleFormationSeats(kind: BattleFormationKind,
  soldiers: readonly { id: string; rank: number; x: number; z: number }[], forward: { x: number; z: number }): BattleFormationSeat[] {
  if (soldiers.length === 0) return []
  const cx = soldiers.reduce((sum, soldier) => sum + soldier.x, 0) / soldiers.length
  const cz = soldiers.reduce((sum, soldier) => sum + soldier.z, 0) / soldiers.length
  const right = { x: forward.z, z: -forward.x }
  const rows = battleFormationRows(kind, soldiers.map(soldier => soldier.rank)).length
  if (kind === 'circle') {
    const byRadius = [...soldiers].sort((a, b) =>
      Math.hypot(b.x - cx, b.z - cz) - Math.hypot(a.x - cx, a.z - cz))
    return byRadius.map((soldier, index) => {
      const lx = (soldier.x - cx) * right.x + (soldier.z - cz) * right.z
      const lz = (soldier.x - cx) * forward.x + (soldier.z - cz) * forward.z
      let angle = Math.atan2(lx, lz)
      if (angle < 0) angle += Math.PI * 2
      return {
        id: soldier.id,
        rank: soldier.rank,
        previous: { row: Math.floor(index * rows / soldiers.length), lateral: angle },
      }
    })
  }
  const byDepth = [...soldiers].sort((a, b) =>
    ((b.x - cx) * forward.x + (b.z - cz) * forward.z) - ((a.x - cx) * forward.x + (a.z - cz) * forward.z))
  return byDepth.map((soldier, index) => ({
    id: soldier.id,
    rank: soldier.rank,
    previous: { row: Math.floor(index * rows / soldiers.length), lateral: (soldier.x - cx) * right.x + (soldier.z - cz) * right.z },
  }))
}
