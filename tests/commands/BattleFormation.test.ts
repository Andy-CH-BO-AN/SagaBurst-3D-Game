import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import {
  assignBattleFormation,
  battleFormationAvailability,
  battleFormationRank,
  battleShieldPose,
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
