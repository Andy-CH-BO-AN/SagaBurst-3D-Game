/**
 * Battle formations ("兵陣") chosen from Formation → 2: an infantry testudo and a cavalry wedge.
 * Pure shape and slot assignment; the live march, follow and refill belong to BattleFormationRuntime.
 * No numeric bonus: the testudo's shields only block what their real colliders touch.
 */

export type BattleFormationKind = 'testudo' | 'wedge'
/** Why a group cannot form a battle formation; the menu greys the option out with this reason. */
export type BattleFormationUnavailable = 'empty' | 'mixed' | 'ranged' | 'air' | 'too_many_cavalry'
export type BattleShieldPose = 'front' | 'overhead'

export interface BattleFormationTraits {
  mounted: boolean
  flying: boolean
  shield: boolean
  /**
   * Carries a ranged weapon (bow, javelins): an archer, even with a shield or a melee sidearm.
   * Archers stand in the testudo's rear ranks and never lift a shield there (both hands are on the bow).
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
  wedge: { columnSpacing: 2.6, rowSpacing: 3.4, maxMembers: 50, rowWidths: [1, 3, 5, 7, 9, 11, 9, 7, 5, 3, 1] },
  /** A gather (集合) of only ranged soldiers stands this much more open in both directions. */
  rangedGatherSpacingScale: 1.5,
  /** Corridor probe distance ahead of the anchor along its route. */
  corridorLookahead: 10,
  /** A narrowed formation widens only after this long with room to spare. */
  widenDelaySeconds: 2,
  /** A gap left by a fallen soldier is filled after this delay. */
  refillDelaySeconds: .5,
  /** Turning limit of an advancing formation (30° per second). */
  maxTurnRadiansPerSecond: Math.PI / 6,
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

/**
 * Row widths front to back. The testudo puts ranged soldiers in their own rear rows; the wedge
 * follows the 1-3-5-…-11-…-1 diamond with rows clipped to the corridor and any overflow queued
 * behind it at the corridor's width. A short last row is centred by slot placement.
 */
export function battleFormationRows(kind: BattleFormationKind, ranks: readonly number[], corridor = Infinity,
  wall?: BattleFormationWall): number[] {
  const widths: number[] = []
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
}

/**
 * Seats each soldier for the current head count. Front rows take the lowest ranks first; a
 * soldier keeps his row when it still has room for his rank, and a gap is filled from the
 * nearest row behind, by the soldier closest to it across the row. Inside a row soldiers keep
 * their left-to-right order, so nobody crosses the line to reach a seat.
 */
export function assignBattleFormation(kind: BattleFormationKind, seats: readonly BattleFormationSeat[],
  corridor = Infinity, wall?: BattleFormationWall): { rows: number[]; slots: Map<string, BattleFormationSlot> } {
  const sorted = [...seats].sort((a, b) => a.rank - b.rank)
  const rows = battleFormationRows(kind, sorted.map(seat => seat.rank), corridor, wall)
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
          || gapDistance(a, row, pool, width, columnSpacing) - gapDistance(b, row, pool, width, columnSpacing)
          || seatOrder(a, b))
      for (const seat of candidates.slice(0, need)) {
        rowMembers.push(seat)
        pool.splice(pool.indexOf(seat), 1)
      }
    }
    rowMembers.sort((a, b) => (a.previous?.lateral ?? 0) - (b.previous?.lateral ?? 0) || seatOrder(a, b))
    rowMembers.forEach((seat, column) => {
      slots.set(seat.id, { row, column, lateral: (column - (width - 1) / 2) * columnSpacing, back: row * rowSpacing - centreBack })
    })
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

/** Testudo shields: the front rank holds them forward, every rank behind lifts them overhead. */
export function battleShieldPose(kind: BattleFormationKind, slot: BattleFormationSlot, shield: boolean): BattleShieldPose | null {
  if (kind !== 'testudo' || !shield) return null
  return slot.row === 0 ? 'front' : 'overhead'
}

/** Turn `current` toward `desired` (both radians, heading = atan2(dx, dz)) by at most the turn limit. */
export function turnHeading(current: number, desired: number, dt: number): number {
  const delta = Math.atan2(Math.sin(desired - current), Math.cos(desired - current))
  const step = BATTLE_FORMATION.maxTurnRadiansPerSecond * Math.max(0, dt)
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
  shieldPose: BattleShieldPose | null
  /** Horse archers fight with their sidearm while in the wedge. */
  meleeOnly: boolean
  /**
   * The seat is on a town wall walk: its soldier keeps his rampart duty (targets out to bow range,
   * archers shoot over the battlements from the seat). Every other seat releases that duty.
   */
  rampart: boolean
  /** Charging wedge: riders may sprint on the march. */
  sprint: boolean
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
  const byDepth = [...soldiers].sort((a, b) =>
    ((b.x - cx) * forward.x + (b.z - cz) * forward.z) - ((a.x - cx) * forward.x + (a.z - cz) * forward.z))
  return byDepth.map((soldier, index) => ({
    id: soldier.id,
    rank: soldier.rank,
    previous: { row: Math.floor(index * rows / soldiers.length), lateral: (soldier.x - cx) * right.x + (soldier.z - cz) * right.z },
  }))
}
