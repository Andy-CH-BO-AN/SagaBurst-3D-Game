import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import {
  assignBattleFormation,
  battleFormationAvailability,
  battleFormationRank,
  battleFormationRows,
  battleShieldPose,
  CorridorWidth,
  wallColumns,
  wallRows,
  type BattleFormationSeat,
  type BattleFormationSeatState,
  type BattleFormationTraits,
} from '../../src/battle/BattleFormation'
import { BattleFormationRuntime, measureCorridorWidth } from '../../src/battle/BattleFormationRuntime'
import { NavigationGrid } from '../../src/navigation/NavigationGrid'
import { OpeningBattleFormations, type OpeningFormationActor } from '../../src/battle/OpeningBattleFormation'
import type { TacticalOrder } from '../../src/battle/TacticalOrder'
import type { NavigationWorld } from '../../src/navigation/NavigationWorld'
import { TownLayeredNavigation } from '../../src/navigation/TownLayeredNavigation'
import { getTownRampartLayout } from '../../src/town/TownRamparts'
import { claimFlatTerrainOverride, releaseFlatTerrainOverride, resolveEntityCollision, type EntityCollisionBody, type ObstacleData } from '../../src/world/Terrain'
import type { DamageableObstacle } from '../../src/world/DamageableObstacle'

const foot = (extra: Partial<BattleFormationTraits> = {}): BattleFormationTraits =>
  ({ mounted: false, flying: false, shield: false, ranged: false, lance: false, ...extra })
const rider = (extra: Partial<BattleFormationTraits> = {}): BattleFormationTraits => foot({ mounted: true, ...extra })

describe('Battle formation shapes', () => {
  it('greys out the battle formation for mixed, all-ranged, airborne and over-50 cavalry groups', () => {
    expect(battleFormationAvailability([foot({ shield: true }), foot({ ranged: true })])).toEqual({ kind: 'testudo' })
    expect(battleFormationAvailability(Array.from({ length: 50 }, () => rider()))).toEqual({ kind: 'wedge' })
    expect(battleFormationAvailability(Array.from({ length: 51 }, () => rider()))).toEqual({ unavailable: 'too_many_cavalry' })
    expect(battleFormationAvailability([foot(), rider()])).toEqual({ unavailable: 'mixed' })
    expect(battleFormationAvailability([foot({ ranged: true }), foot({ ranged: true })])).toEqual({ unavailable: 'ranged' })
    expect(battleFormationAvailability([rider({ flying: true })])).toEqual({ unavailable: 'air' })
    // An archer carrying a shield is still an archer: rear ranks, and alone they cannot form a testudo.
    expect(battleFormationRank('testudo', foot({ shield: true, ranged: true }))).toBe(battleFormationRank('testudo', foot({ ranged: true })))
    expect(battleFormationAvailability([foot({ shield: true, ranged: true })])).toEqual({ unavailable: 'ranged' })
  })

  it('refills a fallen front-rank shield from the rank behind in the same column, never with an archer', () => {
    // 4 shields, 4 shields, 4 archers: a 4-wide testudo with archers in their own rear rank.
    const seats: BattleFormationSeat[] = [
      ...['s0', 's1', 's2', 's3', 't0', 't1', 't2', 't3'].map(id => ({ id, rank: 0 })),
      ...['a0', 'a1', 'a2', 'a3'].map(id => ({ id, rank: 2 })),
    ]
    const first = assignBattleFormation('testudo', seats)
    expect(first.rows).toEqual([4, 4, 4])
    const archersRow = new Set(['a0', 'a1', 'a2', 'a3'].map(id => first.slots.get(id)!.row))
    expect([...archersRow]).toEqual([2])
    const frontRank = [...first.slots].filter(([, slot]) => slot.row === 0)
    const fallen = frontRank.find(([, slot]) => slot.column === 1)![0]
    const behind = [...first.slots].find(([, slot]) => slot.row === 1 && slot.column === 1)![0]

    const survivors = seats.filter(seat => seat.id !== fallen).map(seat => {
      const slot = first.slots.get(seat.id)!
      return { ...seat, previous: { row: slot.row, lateral: slot.lateral } }
    })
    const next = assignBattleFormation('testudo', survivors)
    expect(next.rows).toEqual([4, 3, 4])
    expect(next.slots.get(behind)).toMatchObject({ row: 0, column: 1 })
    // Untouched front-rank shields keep their seats; archers stay at the back.
    for (const [id, slot] of frontRank) if (id !== fallen) expect(next.slots.get(id)).toMatchObject({ row: 0, column: slot.column })
    for (const id of ['a0', 'a1', 'a2', 'a3']) expect(next.slots.get(id)!.row).toBe(2)
    expect(battleShieldPose('testudo', next.slots.get(behind)!, true)).toBe('front')
    expect(battleShieldPose('testudo', next.slots.get('t0')!, true)).toBe('overhead')
  })

  it('widens a large testudo instead of letting it grow past eight ranks deep', () => {
    const rows = (line: number, archers = 0) => battleFormationRows('testudo', [...Array(line).fill(0), ...Array(archers).fill(2)])
    expect(rows(16)).toEqual([4, 4, 4, 4])
    expect(rows(50)).toHaveLength(8)
    expect(rows(200)[0]).toBe(25)
    expect(rows(200)).toHaveLength(8)
    // Past 240 men the 30-wide cap lets it deepen again, still far shorter than a 10-wide column.
    expect(rows(200, 100)[0]).toBe(30)
    expect(rows(200, 100)).toHaveLength(11)
  })

  it('builds the 1-3-5-… wedge with lances at the tip, clipping rows to a narrow corridor', () => {
    const seats = Array.from({ length: 12 }, (_, i) => ({ id: `r${String(i).padStart(2, '0')}`, rank: i < 2 ? 0 : 1 }))
    const open = assignBattleFormation('wedge', seats)
    expect(open.rows).toEqual([1, 3, 5, 3])
    expect(open.slots.get('r00')!.row).toBe(0)
    expect(open.slots.get('r01')!.row).toBe(1)
    // The short last row stands on the centre line.
    const last = [...open.slots.values()].filter(slot => slot.row === 3).map(slot => slot.lateral)
    expect(last.reduce((a, b) => a + b, 0)).toBeCloseTo(0)
    expect(assignBattleFormation('wedge', seats, 3).rows).toEqual([1, 3, 3, 3, 2])
  })

  it('lines a testudo along the battlements: rows from the walkway width, archers behind, the rest below', () => {
    expect(wallRows(10)).toBe(5) // Career town wall walk.
    expect(wallRows(3)).toBe(2) // Outpost wall walk.
    expect(wallColumns(30, 2, 40)).toBe(15)
    expect(wallColumns(30, 2, 6.5)).toBe(5) // A short stretch: the rest wait below as reserve rows.
    const seats = [
      ...Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, rank: 0 })),
      ...Array.from({ length: 2 }, (_, i) => ({ id: `a${i}`, rank: 2 })),
    ]
    const { rows, slots } = assignBattleFormation('testudo', seats, Infinity, { rows: 2, columns: 3 })
    expect(rows).toEqual([3, 3])
    // With only two rows the archers share the second rank with the overhead shields.
    expect(slots.get('a0')!.row).toBe(1)
    expect(slots.get('a1')!.row).toBe(1)
  })

  it('narrows at once for a gate but widens only after two seconds of open ground', () => {
    const corridor = new CorridorWidth()
    expect(corridor.update(8, .1)).toBe(8)
    expect(corridor.update(3, .1)).toBe(3)
    expect(corridor.update(8, 1.9)).toBe(3)
    expect(corridor.update(3, .1)).toBe(3)
    expect(corridor.update(8, 1.9)).toBe(3)
    expect(corridor.update(8, .1)).toBe(8)
  })

  it('places circle soldiers in concentric outward-facing rings (shields, unshielded melee, archers) with three-tier defending shield poses', () => {
    const seats: BattleFormationSeat[] = [
      ...Array.from({ length: 24 }, (_, i) => ({ id: `s${String(i).padStart(2, '0')}`, rank: 0 })),
      ...Array.from({ length: 4 }, (_, i) => ({ id: `m${i}`, rank: 1 })),
      ...Array.from({ length: 2 }, (_, i) => ({ id: `a${i}`, rank: 2 })),
    ]
    const circle = assignBattleFormation('circle', seats)
    expect(circle.rows.length).toBeGreaterThanOrEqual(3)
    // Every head count (including casualty shrink down to 1) must seat every soldier without dropping anyone.
    for (let n = 1; n <= 40; n++) {
      const sized = assignBattleFormation('circle', Array.from({ length: n }, (_, i) => ({ id: `c${i}`, rank: 0 })))
      expect(sized.slots.size).toBe(n)
    }
    // Outer rings hold shields, inner rings hold unshielded melee, innermost holds archers.
    const maxShieldRow = Math.max(...Array.from({ length: 24 }, (_, i) => circle.slots.get(`s${String(i).padStart(2, '0')}`)!.row))
    const minMeleeRow = Math.min(...Array.from({ length: 4 }, (_, i) => circle.slots.get(`m${i}`)!.row))
    const minArcherRow = Math.min(...Array.from({ length: 2 }, (_, i) => circle.slots.get(`a${i}`)!.row))
    expect(maxShieldRow).toBeLessThanOrEqual(minMeleeRow)
    expect(minMeleeRow).toBeLessThanOrEqual(minArcherRow)
    // Outer ring faces radially outward from the centre.
    const outerSlots = [...circle.slots.values()].filter(slot => slot.row === 0)
    for (const slot of outerSlots) {
      const len = Math.hypot(slot.lateral, -slot.back)
      expect(len).toBeGreaterThan(0)
      expect(slot.facing!.x * (slot.lateral / len) + slot.facing!.z * (-slot.back / len)).toBeCloseTo(1)
    }
    // Circle and defending testudo: row 0 crouchFront, row 1 frontHigh (45° forward-up), row 2+ overhead.
    expect(battleShieldPose('circle', { row: 0, column: 0, lateral: 0, back: 0 }, true)).toBe('crouchFront')
    expect(battleShieldPose('circle', { row: 1, column: 0, lateral: 0, back: 0 }, true)).toBe('frontHigh')
    expect(battleShieldPose('circle', { row: 2, column: 0, lateral: 0, back: 0 }, true)).toBe('overhead')
    expect(battleShieldPose('testudo', { row: 0, column: 0, lateral: 0, back: 0 }, true, true)).toBe('crouchFront')
    expect(battleShieldPose('testudo', { row: 1, column: 0, lateral: 0, back: 0 }, true, true)).toBe('frontHigh')
    expect(battleShieldPose('testudo', { row: 2, column: 0, lateral: 0, back: 0 }, true, true)).toBe('overhead')
    // Attacking testudo stays standing front on row 0 and overhead from row 1+.
    expect(battleShieldPose('testudo', { row: 0, column: 0, lateral: 0, back: 0 }, true, false)).toBe('front')
    expect(battleShieldPose('testudo', { row: 1, column: 0, lateral: 0, back: 0 }, true, false)).toBe('overhead')
  })
})

class Soldier implements OpeningFormationActor {
  dead = false
  readonly combatPosition: Vector3
  readonly group: { readonly position: Vector3; readonly rotation: { y: number } }
  tacticalOrder: TacticalOrder
  battleFormation: BattleFormationSeatState | null = null
  /** Absent keeps the traits from when the formation opened. */
  shieldActive?: boolean
  /** Absent keeps the traits from when the formation opened. */
  formationRanged?: boolean
  readonly seatPosition = new Vector3()
  readonly seatFacing = new Vector3(0, 0, 1)
  constructor(readonly name: string, public isMounted: boolean, x: number, z: number, order: TacticalOrder = 'attack') {
    this.combatPosition = new Vector3(x, 0, z)
    this.group = { position: this.combatPosition, rotation: { y: 0 } }
    this.tacticalOrder = order
  }
  holdBattleFormationSeat(seat: BattleFormationSeatState, position: Vector3, facing: Vector3): void {
    this.battleFormation = seat
    this.tacticalOrder = 'formation'
    this.seatPosition.copy(position)
    this.seatFacing.copy(facing)
    this.combatPosition.copy(position)
  }
  setTacticalOrder(order: TacticalOrder): void {
    this.battleFormation = null
    this.tacticalOrder = order
  }
  releaseWedgeCharge(): void { this.setTacticalOrder('charge') }
}

/** Three riders in a wedge at the origin facing +Z, on Attack. */
function attackingWedge(runtime: BattleFormationRuntime<Soldier>): Soldier[] {
  const riders = [new Soldier('c0', true, 0, 0), new Soldier('c1', true, 2, -3), new Soldier('c2', true, -2, -3)]
  runtime.create(2, 'wedge', 'roman_lancer', riders.map(actor => ({ actor, traits: rider({ lance: true, shield: true, speed: 12 }) })),
    new Vector3(), new Vector3(0, 0, 1))
  runtime.command('roman_lancer', 'attack')
  return riders
}

type Block = [minX: number, minZ: number, maxX: number, maxZ: number]

/** Open ground (2 m cells) with trees and other obstacles (walls, barricades), and no town or outpost layers. */
function groundWorld(trees: readonly Block[], others: readonly Block[] = []): { navigation: NavigationWorld; obstacles: ObstacleData[] } {
  const grid = new NavigationGrid({ minX: -50, maxX: 50, minZ: -50, maxZ: 50 })
  const obstacle = ([minX, minZ, maxX, maxZ]: Block, tree: boolean): ObstacleData => ({
    box: new Box3(new Vector3(minX, 0, minZ), new Vector3(maxX, 6, maxZ)), isBarricade: !tree,
    damageable: tree ? { kind: 'tree' } as DamageableObstacle : undefined,
  })
  const obstacles = [...trees.map(block => obstacle(block, true)), ...others.map(block => obstacle(block, false))]
  for (const { box } of obstacles) grid.setBlockedBox(box, true)
  return { navigation: { grid, townNav: null, outpostNav: null } as unknown as NavigationWorld, obstacles }
}

describe('Live battle formations', () => {
  it('breaks a testudo up on Charge', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const infantry = [new Soldier('i0', false, 0, 0, 'defend'), new Soldier('i1', false, 1, 0, 'defend')]
    runtime.create(1, 'testudo', 'roman_heavy_infantry', infantry.map(actor => ({ actor, traits: foot({ shield: true }) })),
      new Vector3(), new Vector3(0, 0, 1))
    // Charge dissolves the testudo back to each soldier's prior order; the caller then issues the charge.
    expect(runtime.command('roman_heavy_infantry', 'charge')).toBe('dissolved')
    expect(runtime.formationOf('roman_heavy_infantry')).toBeNull()
    expect(infantry.map(actor => [actor.tacticalOrder, actor.battleFormation])).toEqual([['defend', null], ['defend', null]])
  })

  it('opens a wedge into a free charge within 10 m of the enemy, then re-forms past them facing back', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const riders = attackingWedge(runtime)
    // Far off it rides in formed, shields up.
    riders[0].battleFormation!.target = { x: 0, z: 30 }
    runtime.update(.1)
    expect(riders.every(actor => actor.battleFormation?.shieldPose === 'front')).toBe(true)
    riders[0].battleFormation!.target = { x: 0, z: 10 }
    runtime.update(1.1) // The next retarget picks the enemy now within 10 m of the tip.
    expect(riders.map(actor => [actor.tacticalOrder, actor.battleFormation])).toEqual([['charge', null], ['charge', null], ['charge', null]])
    expect(runtime.formationOf('roman_lancer')).not.toBeNull()
    // Two riders are through; the third is still fighting short of the enemy line.
    riders[0].combatPosition.set(0, 0, 40)
    riders[1].combatPosition.set(3, 0, 40)
    riders[2].combatPosition.set(-3, 0, 15)
    runtime.update(.1)
    expect(riders[2].battleFormation).toBeNull()
    riders[2].combatPosition.set(-3, 0, 40)
    runtime.update(.1)
    // Everyone is back on a seat 35 m past the enemy, facing back at them (-Z).
    expect(riders.every(actor => actor.tacticalOrder === 'formation')).toBe(true)
    expect(riders[0].seatPosition.z).toBeGreaterThan(40)
    expect(riders[0].seatFacing.z).toBeCloseTo(-1)
  })

  it('breaks a regrouping wedge up into a free melee when an enemy stands where it re-forms', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const riders = attackingWedge(runtime)
    riders[0].battleFormation!.target = { x: 0, z: 10 }
    runtime.update(1.1)
    for (const actor of riders) actor.combatPosition.set(actor.combatPosition.x, 0, 40)
    runtime.update(.1)
    const rally = riders[0].seatPosition.clone()
    // Still riding in to his seat when a rider reports an enemy on the rally ground.
    riders[2].combatPosition.set(-3, 0, 20)
    riders[1].battleFormation!.target = { x: rally.x + 4, z: rally.z }
    runtime.update(.1)
    expect(runtime.formationOf('roman_lancer')).toBeNull()
    expect(riders.map(actor => [actor.tacticalOrder, actor.battleFormation])).toEqual([['attack', null], ['attack', null], ['attack', null]])
  })

  it('moves a soldier whose shield breaks behind the shields that still hold', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const soldiers = [0, 1, 2, 3, 4].map(i => {
      const soldier = new Soldier(`s${i}`, false, i, 0, 'defend')
      soldier.shieldActive = true
      return soldier
    })
    runtime.create(7, 'testudo', 'roman_heavy_infantry', soldiers.map(actor => ({ actor, traits: foot({ shield: true }) })),
      new Vector3(), new Vector3(0, 0, 1))
    runtime.command('roman_heavy_infantry', 'defend')
    runtime.update(.1)
    const broken = soldiers.reduce((front, soldier) => soldier.seatPosition.z > front.seatPosition.z ? soldier : front)
    broken.shieldActive = false
    runtime.update(.1)
    const intact = soldiers.filter(soldier => soldier !== broken)
    expect(broken.seatPosition.z).toBeLessThan(Math.min(...intact.map(soldier => soldier.seatPosition.z)))
    expect(broken.battleFormation?.shieldPose).toBeNull()
    expect(intact.every(soldier => soldier.battleFormation?.shieldPose)).toBe(true)
  })

  it('seats a shield soldier who sheathes his bow into the shield rank', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const shields = [0, 1, 2].map(i => {
      const soldier = new Soldier(`s${i}`, false, i, 0, 'defend')
      soldier.shieldActive = true
      return soldier
    })
    const hybrid = new Soldier('bow', false, 3, 0, 'defend')
    hybrid.shieldActive = true
    hybrid.formationRanged = true
    runtime.create(8, 'testudo', 'roman_heavy_infantry', [
      ...shields.map(actor => ({ actor, traits: foot({ shield: true }) })),
      { actor: hybrid, traits: foot({ shield: true, ranged: true }) },
    ], new Vector3(), new Vector3(0, 0, 1))
    runtime.command('roman_heavy_infantry', 'defend')
    runtime.update(.1)
    expect(hybrid.seatPosition.z).toBeLessThan(Math.min(...shields.map(soldier => soldier.seatPosition.z)))
    expect(hybrid.battleFormation?.shieldPose).toBeNull()
    hybrid.formationRanged = false
    runtime.update(.1)
    expect(hybrid.seatPosition.z).toBeCloseTo(Math.max(...shields.map(soldier => soldier.seatPosition.z)))
    expect(hybrid.battleFormation?.shieldPose).toBeTruthy()
  })

  it('gives soldiers who share a name (same troop type) each their own seat', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const soldiers = [0, 1, 2, 3].map(i => new Soldier('羅馬重步兵', false, i, 0))
    runtime.create(5, 'testudo', 'roman_heavy_infantry', soldiers.map(actor => ({ actor, traits: foot({ shield: true }) })),
      new Vector3(), new Vector3(0, 0, 1))
    runtime.command('roman_heavy_infantry', 'defend')
    runtime.update(.1)
    const seats = new Set(soldiers.map(actor => `${actor.seatPosition.x.toFixed(2)},${actor.seatPosition.z.toFixed(2)}`))
    expect(seats.size).toBe(4)
  })

  it('narrows for a gate or a gap between barricades, but not for a tree beside the path at any heading', () => {
    const beside = groundWorld([[2.2, 4.6, 3, 5.4]])
    expect(measureCorridorWidth(beside.navigation, beside.obstacles, new Vector3(), 0)).toBe(Infinity)
    // Marching at 45°, a tree on a cell corner (2×2 cells) is crossed corner to corner, about 5.7 m.
    const diagonal = groundWorld([[1.72, -2.52, 2.52, -1.72]])
    expect(measureCorridorWidth(diagonal.navigation, diagonal.obstacles, new Vector3(), Math.PI / 4, 0)).toBe(Infinity)
    const gate = groundWorld([], [[-50, 9.6, -3, 10.4], [3, 9.6, 50, 10.4]])
    expect(measureCorridorWidth(gate.navigation, gate.obstacles, new Vector3(), 0)).toBeLessThanOrEqual(6)
    const barricades = groundWorld([], [[-6.5, 9.6, -2.5, 10.4], [2.5, 9.6, 6.5, 10.4]])
    expect(measureCorridorWidth(barricades.navigation, barricades.obstacles, new Vector3(), 0)).toBeLessThanOrEqual(5)
  })

  it('keeps a wedge at full width past a tree, easing aside only the rider whose seat it covers', () => {
    // A tree on the line the wedge is centred on, covering the right-hand seat of its middle rank.
    const { navigation, obstacles } = groundWorld([[2.2, -.4, 3, .4]])
    const runtime = new BattleFormationRuntime<Soldier>(() => navigation, obstacles)
    const riders = Array.from({ length: 9 }, (_, i) => new Soldier(`c${i}`, true, i - 4, -i))
    runtime.create(3, 'wedge', 'roman_lancer', riders.map(actor => ({ actor, traits: rider({ speed: 12 }) })),
      new Vector3(), new Vector3(0, 0, 1))
    runtime.command('roman_lancer', 'defend')
    const rank = (z: number) => riders.filter(actor => Math.abs(actor.seatPosition.z - z) < .01).map(actor => actor.seatPosition.x).sort((a, b) => a - b)
    runtime.update(.1)
    // The seat eases aside rather than jumping (which would read as a re-seat and halt the rider).
    expect(rank(0)[2]).toBeGreaterThan(2.6 - .5)
    for (let i = 0; i < 10; i++) runtime.update(.1)
    // Rows of 1-3-5 riders 2.6 m apart: the back rank keeps its full width.
    expect(rank(-3.4).map(x => x.toFixed(1))).toEqual(['-5.2', '-2.6', '0.0', '2.6', '5.2'])
    const middle = rank(0)
    expect(middle.slice(0, 2).map(x => x.toFixed(1))).toEqual(['-2.6', '0.0'])
    expect(navigation.grid.isBlocked(navigation.grid.worldToCell({ x: middle[2], z: 0 })!)).toBe(false)
    expect(middle[2] - middle[1]).toBeGreaterThanOrEqual(1.3)
  })

  it('never stands a block wider than its cap, even on open ground (a testudo plugging a gate)', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const soldiers = Array.from({ length: 40 }, (_, i) => new Soldier(`s${i}`, false, i - 20, 0))
    runtime.create(6, 'testudo', 'roman_heavy_infantry', soldiers.map(actor => ({ actor, traits: foot({ shield: true }) })),
      new Vector3(), new Vector3(0, 0, 1), undefined, 4)
    runtime.command('roman_heavy_infantry', 'defend')
    runtime.update(.1)
    const xs = soldiers.map(actor => actor.seatPosition.x)
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(4)
    expect(new Set(soldiers.map(actor => `${actor.seatPosition.x.toFixed(2)},${actor.seatPosition.z.toFixed(2)}`)).size).toBe(40)
  })

  it('slides an attacking wall testudo along the walkway toward an enemy who climbed on beside it, shields up, rampart duty kept', () => {
    const layout = getTownRampartLayout()
    const navigation = { townNav: new TownLayeredNavigation(layout, () => true), outpostNav: null } as unknown as NavigationWorld
    const deck = layout.decks.find(entry => !entry.id.startsWith('landing:') && !entry.id.startsWith('corner:'))!.surface
    const along = (deck.length + deck.landing) / 2
    const mid = new Vector3(deck.startX + deck.dirX * along, deck.topY, deck.startZ + deck.dirZ * along)
    const out = new Vector3(deck.dirZ, 0, -deck.dirX)
    const runtime = new BattleFormationRuntime<Soldier>(() => navigation, [])
    const soldiers = Array.from({ length: 8 }, (_, i) => new Soldier(`w${i}`, false, mid.x, mid.z))
    runtime.create(9, 'testudo', 'roman_heavy_infantry', soldiers.map(actor => ({ actor, traits: foot({ shield: true }) })), mid, out)
    runtime.command('roman_heavy_infantry', 'attack')
    runtime.update(.1)
    const start = soldiers.reduce((sum, actor) => sum + actor.seatPosition.x * deck.dirX + actor.seatPosition.z * deck.dirZ, 0) / soldiers.length
    // An enemy 12m along the walkway, beside the block rather than ahead of it.
    for (const actor of soldiers) actor.battleFormation!.target = { x: mid.x + deck.dirX * 12, z: mid.z + deck.dirZ * 12 }
    for (let i = 0; i < 30; i++) runtime.update(.1)
    const now = soldiers.reduce((sum, actor) => sum + actor.seatPosition.x * deck.dirX + actor.seatPosition.z * deck.dirZ, 0) / soldiers.length
    expect(now - start).toBeGreaterThan(1)
    expect(soldiers.every(actor => actor.battleFormation?.shieldPose)).toBe(true)
    // Seated on the wall walk, they keep their rampart duty (archers shoot over the battlements).
    expect(soldiers.every(actor => actor.battleFormation?.rampart)).toBe(true)
  })

  it('advances toward the nearest enemy a soldier reports, turning at most 30° a second', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const soldiers = [new Soldier('a', false, -1, 0), new Soldier('b', false, 1, 0)]
    runtime.create(3, 'testudo', 'roman_heavy_infantry', soldiers.map(actor => ({ actor, traits: foot({ shield: true }) })),
      new Vector3(), new Vector3(0, 0, 1))
    runtime.command('roman_heavy_infantry', 'attack')
    soldiers[0].battleFormation!.target = { x: 30, z: 30 } // 45° to the formation's right, inside its 60° cone.
    runtime.update(1)
    // The rank runs left to right, a quarter turn from the heading; after one second it has turned 30°.
    const rank = Math.atan2(soldiers[1].seatPosition.x - soldiers[0].seatPosition.x, soldiers[1].seatPosition.z - soldiers[0].seatPosition.z)
    expect(rank - Math.PI / 2).toBeCloseTo(Math.PI / 6)
    // Each seat reports how fast it marches, so soldiers match its pace instead of stopping and starting.
    const { velocity } = soldiers[0].battleFormation!
    expect(Math.hypot(velocity.x, velocity.z)).toBeGreaterThan(.5)
    for (let i = 0; i < 4; i++) runtime.update(1)
    const centre = soldiers[0].seatPosition.clone().add(soldiers[1].seatPosition).multiplyScalar(.5)
    expect(centre.x).toBeGreaterThan(1)
    expect(centre.x).toBeLessThan(1.6 * 4 + .01)
  })

  it('turns a cavalry wedge at 90°/s toward enemies in any direction without halting to wheel in place', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const riders = attackingWedge(runtime)
    runtime.update(0)
    const tipStart = riders[0].seatPosition.clone()
    const heading = () => Math.atan2(riders[0].seatFacing.x, riders[0].seatFacing.z)
    // Enemy 135° behind-right (outside infantry's 60° cone): wedge still acquires it, turns at 90°/s and advances immediately.
    riders[0].battleFormation!.target = { x: 100, z: -100 }
    runtime.update(.25)
    expect(heading()).toBeCloseTo(Math.PI / 8)
    expect(riders[0].seatPosition.distanceTo(tipStart)).toBeGreaterThan(.2)
    runtime.update(.5)
    expect(heading()).toBeCloseTo((3 * Math.PI) / 8)
  })

  it('pathfinds a wedge tip around obstacles along a curved trail without throttling for stragglers', () => {
    // Wall blocking the direct line from z=0 to z=30, with an opening to the right (x > 6).
    const { navigation, obstacles } = groundWorld([], [[-20, 14, 6, 16]])
    const navWorld = {
      grid: navigation.grid,
      revision: 1,
      queryPath(start: { x: number; z: number }, goal: { x: number; z: number }) {
        const s = navigation.grid.worldToCell(start), g = navigation.grid.worldToCell(goal)
        const path = s && g ? navigation.grid.findPathCells(s, g) : null
        return path ? { status: 'path' as const, path } : { status: 'unreachable' as const }
      },
    } as unknown as NavigationWorld
    const runtime = new BattleFormationRuntime<Soldier>(() => navWorld, obstacles)
    const riders = attackingWedge(runtime)
    runtime.setFallbackGoal('roman_lancer', { x: 0, z: 30 })
    // Straggler left 30 m behind should not throttle the wedge tip.
    riders[2].combatPosition.set(-2, 0, -30)
    let maxX = 0
    for (let i = 0; i < 12; i++) {
      riders[2].combatPosition.set(-2, 0, -30)
      runtime.update(.25)
      maxX = Math.max(maxX, riders[0].seatPosition.x)
    }
    // Tip steered right past the wall opening (x > 6) and reached past the wall at full pace despite the straggler.
    expect(maxX).toBeGreaterThan(6)
    expect(riders[0].seatPosition.z).toBeGreaterThan(16)
    // Rear rank trails behind the tip along the curved path instead of sitting ahead of it.
    expect(riders[1].seatPosition.z).toBeLessThan(riders[0].seatPosition.z)
  })

  it('retargets a cavalry wedge immediately to any slightly closer enemy without waiting a second', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const riders = attackingWedge(runtime)
    // Start tracking an enemy 30 m ahead-left; then a slightly closer enemy (27 m, only 10% closer) appears ahead-right.
    riders[0].battleFormation!.target = { x: -10, z: 28 }
    runtime.update(.1)
    const initialHeading = Math.atan2(riders[0].seatFacing.x, riders[0].seatFacing.z)
    expect(initialHeading).toBeLessThan(0)
    riders[1].battleFormation!.target = { x: 10, z: 25 }
    runtime.update(.1)
    const nextHeading = Math.atan2(riders[0].seatFacing.x, riders[0].seatFacing.z)
    expect(nextHeading).toBeGreaterThan(initialHeading)
  })

  it('rides a wedge at its slowest mount\'s own speed rather than a fixed slow pace', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const riders = [new Soldier('c0', true, 0, 0), new Soldier('c1', true, 2, -3), new Soldier('c2', true, -2, -3)]
    runtime.create(5, 'wedge', 'roman_lancer', riders.map((actor, i) => ({ actor, traits: rider({ speed: i === 2 ? 10.5 : 12 }) })),
      new Vector3(), new Vector3(0, 0, 1))
    runtime.command('roman_lancer', 'attack')
    riders[0].battleFormation!.target = { x: 0, z: 200 }
    runtime.update(1)
    runtime.update(1) // Ramped up to the armoured horse's full 10.5 m/s.
    const before = riders[0].seatPosition.z
    runtime.update(1)
    expect(riders[0].seatPosition.z - before).toBeCloseTo(10.5)
  })

  it('lets a rider whose mount falls leave the wedge alone, and the rest ride on at their own speed', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const riders = [new Soldier('c0', true, 0, 0), new Soldier('c1', true, 2, -3), new Soldier('c2', true, -2, -3)]
    runtime.create(5, 'wedge', 'roman_lancer', riders.map((actor, i) => ({ actor, traits: rider({ speed: i === 2 ? 10.5 : 12 }) })),
      new Vector3(), new Vector3(0, 0, 1))
    runtime.command('roman_lancer', 'attack')
    riders[0].battleFormation!.target = { x: 0, z: 300 }
    runtime.update(1)
    riders[2].isMounted = false // The armoured horse, the slowest mount, is killed.
    runtime.update(1)
    expect([riders[2].tacticalOrder, riders[2].battleFormation]).toEqual(['attack', null])
    expect(runtime.formationOf('roman_lancer')).not.toBeNull()
    runtime.update(1)
    const before = riders[0].seatPosition.z
    runtime.update(1)
    expect(riders[0].seatPosition.z - before).toBeCloseTo(12)
  })

  it('ignores enemies behind, and holds still while the front rank fights until two quiet seconds pass', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const soldiers = [new Soldier('a', false, -1, 0), new Soldier('b', false, 1, 0)]
    runtime.create(4, 'testudo', 'roman_heavy_infantry', soldiers.map(actor => ({ actor, traits: foot({ shield: true }) })),
      new Vector3(), new Vector3(0, 0, 1))
    runtime.command('roman_heavy_infantry', 'attack')
    const centre = () => soldiers[0].seatPosition.clone().add(soldiers[1].seatPosition).multiplyScalar(.5)
    // An enemy straight behind never swings the block round.
    soldiers[0].battleFormation!.target = { x: 0, z: -30 }
    runtime.update(1)
    expect(centre().z).toBeCloseTo(0)
    // Ahead: it marches; with the front rank in contact it stops and stays stopped for two seconds.
    soldiers[0].battleFormation!.target = { x: 0, z: 30 }
    runtime.update(1)
    runtime.update(1)
    const marched = centre().z
    expect(marched).toBeGreaterThan(0)
    soldiers[0].battleFormation!.contact = true
    runtime.update(1)
    soldiers[0].battleFormation!.contact = false
    runtime.update(1)
    expect(centre().z).toBeCloseTo(marched)
    runtime.update(1)
    runtime.update(1)
    expect(centre().z).toBeGreaterThan(marched)
  })

  it('dissolves a circle on Attack, Charge, Follow, or when only archers remain, and switches testudo shield poses by mode', () => {
    const runtime = new BattleFormationRuntime<Soldier>(() => null, [])
    const makeCircle = (target: 'roman_heavy_infantry') => {
      const melee = new Soldier('m0', false, 0, 2, 'defend')
      const archer = new Soldier('a0', false, 0, 0, 'defend')
      runtime.create(10, 'circle', target, [
        { actor: melee, traits: foot({ shield: true }) },
        { actor: archer, traits: foot({ ranged: true }) },
      ], new Vector3(), new Vector3(0, 0, 1))
      return { melee, archer }
    }

    // Circle accepts defend, dissolves on attack / charge / follow.
    for (const order of ['attack', 'charge', 'follow'] as const) {
      makeCircle('roman_heavy_infantry')
      expect(runtime.command('roman_heavy_infantry', 'defend')).toBe('accepted')
      expect(runtime.command('roman_heavy_infantry', order)).toBe('dissolved')
      expect(runtime.formationOf('roman_heavy_infantry')).toBeNull()
    }

    // Auto-dissolves when the last melee infantryman falls and only archers remain.
    const { melee, archer } = makeCircle('roman_heavy_infantry')
    melee.dead = true
    runtime.update(.1)
    expect(runtime.formationOf('roman_heavy_infantry')).toBeNull()
    expect(archer.battleFormation).toBeNull()

    // Testudo switches between 3-tier defending poses and 2-tier attacking poses.
    const block = Array.from({ length: 12 }, (_, i) => new Soldier(`t${i}`, false, i % 4, -Math.floor(i / 4), 'defend'))
    runtime.create(11, 'testudo', 'roman_heavy_infantry', block.map(actor => ({ actor, traits: foot({ shield: true }) })),
      new Vector3(), new Vector3(0, 0, 1))
    expect(block.filter(actor => actor.battleFormation?.shieldPose === 'crouchFront')).toHaveLength(4)
    expect(block.filter(actor => actor.battleFormation?.shieldPose === 'frontHigh')).toHaveLength(4)
    expect(block.filter(actor => actor.battleFormation?.shieldPose === 'overhead')).toHaveLength(4)
    runtime.command('roman_heavy_infantry', 'attack')
    expect(block.filter(actor => actor.battleFormation?.shieldPose === 'crouchFront')).toHaveLength(0)
    expect(block.filter(actor => actor.battleFormation?.shieldPose === 'front')).toHaveLength(4)
    expect(block.filter(actor => actor.battleFormation?.shieldPose === 'overhead')).toHaveLength(8)
  })

  it('opens an explicit circle formation anchored behind its front rim', () => {
    const soldiers = Array.from({ length: 12 }, (_, i) => new Soldier(`g${i}`, false, 0, 0, 'defend'))
    const formations = new OpeningBattleFormations<Soldier>(() => null, [], () => foot({ shield: true }))
    const kind = formations.open({
      key: 'ground:north',
      kind: 'circle',
      actors: soldiers,
      at: { front: { x: 0, z: 10 } },
      forward: { x: 0, z: 1 },
      mode: 'defend',
      snap: true,
    })
    expect(kind).toBe('circle')
    expect(soldiers.every(actor => actor.battleFormation?.kind === 'circle')).toBe(true)
    // Frontmost soldier stands at z ≈ 10 (never spilling past the front line toward the gate).
    expect(Math.max(...soldiers.map(actor => actor.seatPosition.z))).toBeCloseTo(10, 1)
  })

  it('keeps a testudo opened on a low raised floor standing on that floor', () => {
    const owner = {}
    claimFlatTerrainOverride(owner, 0)
    try {
      const soldiers = Array.from({ length: 4 }, (_, i) => new Soldier(`h${i}`, false, i - 1.5, -8, 'defend'))
      for (const soldier of soldiers) soldier.combatPosition.y = .6
      const formations = new OpeningBattleFormations<Soldier>(() => null, [], () => foot({ shield: true }))
      const kind = formations.open({
        key: 'hall', actors: soldiers, at: { center: { x: 0, y: .6, z: -8 } },
        forward: { x: 0, z: 1 }, mode: 'defend', snap: true,
      })
      expect(kind).toBe('testudo')
      // Feet on the floor. Terrain height would plant them inside the foundation.
      expect(soldiers.every(actor => Math.abs(actor.group.position.y - .6) < 1e-6)).toBe(true)
    } finally {
      releaseFlatTerrainOverride(owner)
    }
  })

  it('lets a moving battle-formation soldier push aside a seated teammate without affecting enemy collisions', () => {
    const body = (x: number, formationId?: number, formationMoving?: boolean): EntityCollisionBody => ({
      position: new Vector3(x, 0, 0), radius: 0.5, height: 2.3, bottomOffset: 0, pushWeight: 1, formationId, formationMoving,
    })
    const mover = body(0, 7, true)
    const seated = body(0.5, 7, false)
    resolveEntityCollision(mover, seated, [])
    // Seated mate absorbs >90% of the push so the moving mate passes smoothly into his seat.
    expect(Math.abs(mover.position.x)).toBeLessThan(0.06)
    expect(seated.position.x - 0.5).toBeGreaterThan(0.44)

    // Enemy (no matching formationId) keeps symmetric 50/50 push.
    const moverVsEnemy = body(0, 7, true)
    const enemy = body(0.5, undefined, false)
    resolveEntityCollision(moverVsEnemy, enemy, [])
    expect(moverVsEnemy.position.x).toBeCloseTo(-0.25)
    expect(enemy.position.x).toBeCloseTo(0.75)
  })
})
