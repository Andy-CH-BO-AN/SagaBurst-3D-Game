import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { Faction } from '../../src/combat/CombatFaction'
import { WeaponSweep } from '../../src/combat/ShieldBlocking'
import {
  findCavalryChargeTarget,
  isEligibleMeleeCavalry,
  layeredStepSuppressesCharge,
} from '../../src/movement/ContinuousCavalryCharge'
import { isHostileCombatMount } from '../../src/world/NPC'
import { SpatialGrid } from '../../src/world/SpatialGrid'

describe('Continuous Melee Cavalry Charge', () => {
  it('identifies eligible ground melee cavalry while excluding ranged, flying, defense, and siege units', () => {
    // Eligible: ground mount, melee, attack/charge
    expect(isEligibleMeleeCavalry(true, { isFlyingMount: false }, false, 'attack', false, false)).toBe(true)
    expect(isEligibleMeleeCavalry(true, { isFlyingMount: false }, false, 'charge', false, false)).toBe(true)

    // Ineligible:
    // Dismounted infantry
    expect(isEligibleMeleeCavalry(false, null, false, 'charge', false, false)).toBe(false)
    // Flying mount (Eagle)
    expect(isEligibleMeleeCavalry(true, { isFlyingMount: true }, false, 'charge', false, false)).toBe(false)
    // Ranged cavalry (Mounted archer)
    expect(isEligibleMeleeCavalry(true, { isFlyingMount: false }, true, 'charge', false, false)).toBe(false)
    // Defend order (must hold post)
    expect(isEligibleMeleeCavalry(true, { isFlyingMount: false }, false, 'defend', false, false)).toBe(false)
    // Formation / follow orders
    expect(isEligibleMeleeCavalry(true, { isFlyingMount: false }, false, 'formation', false, false)).toBe(false)
    expect(isEligibleMeleeCavalry(true, { isFlyingMount: false }, false, 'follow', false, false)).toBe(false)
    // Siege obstacle combat
    expect(isEligibleMeleeCavalry(true, { isFlyingMount: false }, false, 'charge', true, false)).toBe(false)
    // Rampart garrison
    expect(isEligibleMeleeCavalry(true, { isFlyingMount: false }, false, 'attack', false, true)).toBe(false)
  })

  it('keeps riding through on a shared wall walk but not across a ramp or stair transition', () => {
    // Same wall walk as the target: the rider charges and strikes on the move.
    expect(layeredStepSuppressesCharge(true, true)).toBe(false)
    // A ramp/stair/tower step must still reach its exact waypoint first.
    expect(layeredStepSuppressesCharge(true, false)).toBe(true)
    // Ordinary ground travel never suppresses the charge.
    expect(layeredStepSuppressesCharge(false, false)).toBe(false)
  })

  it('executes real geometric weapon sweep across candidates along charging path hitting second enemy without distance cutoff', () => {
    // Enemy 1 was originally locked at z=1, cavalry has charged past it to z=3.5
    const target1 = {
      group: { position: new THREE.Vector3(0, 0, 1) },
      combatPosition: new THREE.Vector3(0, 0, 1),
      isMounted: false,
      dead: false,
    } as any

    // Enemy 2 is in front along the charging path at z=4.0
    const target2 = {
      group: { position: new THREE.Vector3(0, 0, 4.0) },
      combatPosition: new THREE.Vector3(0, 0, 4.0),
      isMounted: false,
      dead: false,
    } as any

    const sweep = new WeaponSweep()
    // Frame 1: blade beginning swing forward at z=3.5
    sweep.capture(new THREE.Vector3(0, 1.0, 3.2), new THREE.Vector3(0, 1.0, 3.8))
    // Frame 2: blade sweeping through z=4.0 (intersecting target 2's body box: [-0.3..0.3, 0.06..1.8, 3.7..4.3])
    sweep.capture(new THREE.Vector3(0, 1.0, 3.6), new THREE.Vector3(0, 1.0, 4.2))

    // Real geometric trace across both targets
    const contact = sweep.traceFirst([target1, target2], [])

    expect(contact).toBeDefined()
    expect(contact!.kind).toBe('body')
    // Contact is geometrically confirmed on the forward target 2
    expect(contact!.target).toBe(target2)
    expect(contact!.target).not.toBe(target1)
  })

  it('evaluates hostile mount candidates fail-closed: excludes unowned neutral mounts and friendly mounts, while allowing hostile dismounted/mounted horses', () => {
    const attackerNpc = {
      faction: Faction.PLAYER,
      hostileToPlayer: false,
      mount: { id: 'own-mount' },
      combatTargetAllowed: () => true,
    } as any

    const player = {
      targetable: true,
      dead: false,
    } as any

    // 1. Unowned / neutral scene mount (no rider, no combatOwner) -> strictly excluded (fail-closed)
    const neutralSceneMount = {
      id: 'neutral-horse',
      dead: false,
      disposed: false,
      riderNpc: undefined,
      riderPlayer: undefined,
      combatOwner: undefined,
    } as any
    expect(isHostileCombatMount(attackerNpc, neutralSceneMount, player)).toBe(false)

    // 2. Dead or disposed mount -> excluded
    const deadMount = {
      id: 'dead-horse',
      dead: true,
      disposed: false,
      riderNpc: undefined,
      combatOwner: { actorType: 'npc', allegiance: Faction.ENEMY },
    } as any
    expect(isHostileCombatMount(attackerNpc, deadMount, player)).toBe(false)

    // 3. Own mount -> excluded
    expect(isHostileCombatMount(attackerNpc, attackerNpc.mount, player)).toBe(false)

    // 4. Friendly mounted mount -> excluded
    const friendlyMountedHorse = {
      id: 'friendly-mounted-horse',
      dead: false,
      disposed: false,
      riderNpc: { faction: Faction.PLAYER, dead: false },
      combatOwner: { actorType: 'npc', allegiance: Faction.PLAYER },
    } as any
    expect(isHostileCombatMount(attackerNpc, friendlyMountedHorse, player)).toBe(false)

    // 5. Friendly dismounted mount with friendly combatOwner -> excluded
    const friendlyDismountedHorse = {
      id: 'friendly-dismounted-horse',
      dead: false,
      disposed: false,
      riderNpc: undefined,
      riderPlayer: undefined,
      combatOwner: { actorType: 'npc', allegiance: Faction.PLAYER },
    } as any
    expect(isHostileCombatMount(attackerNpc, friendlyDismountedHorse, player)).toBe(false)

    // 6. Hostile mounted mount -> allowed
    const enemyMountedHorse = {
      id: 'enemy-mounted-horse',
      dead: false,
      disposed: false,
      riderNpc: { faction: Faction.ENEMY, dead: false },
      combatOwner: { actorType: 'npc', allegiance: Faction.ENEMY },
    } as any
    expect(isHostileCombatMount(attackerNpc, enemyMountedHorse, player)).toBe(true)

    // 7. Hostile dismounted mount with enemy combatOwner -> allowed
    const enemyDismountedHorse = {
      id: 'enemy-dismounted-horse',
      dead: false,
      disposed: false,
      riderNpc: undefined,
      riderPlayer: undefined,
      combatOwner: { actorType: 'npc', allegiance: Faction.ENEMY },
    } as any
    expect(isHostileCombatMount(attackerNpc, enemyDismountedHorse, player)).toBe(true)

    // 8. Enemy attacker cannot attack friendly dismounted horse
    const enemyAttacker = {
      faction: Faction.ENEMY,
      hostileToPlayer: true,
      mount: { id: 'enemy-own-mount' },
    } as any
    expect(isHostileCombatMount(enemyAttacker, enemyDismountedHorse, player)).toBe(false)
  })

  it('matches full linear scan identically when pruning SpatialGrid rings across charge and passthrough', () => {
    const grid = new SpatialGrid<any>(4)
    const enemies: any[] = []
    for (let i = 0; i < 60; i++) {
      const angle = i * 0.43
      const radius = 3 + (i % 15) * 4.5
      const npc = {
        id: `enemy-${i}`,
        combatPosition: new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius),
        dead: i % 11 === 0,
        faction: Faction.ENEMY,
        isFriendly: false,
        mount: null,
      }
      enemies.push(npc)
      if (!npc.dead) grid.insert(npc)
    }

    const player = {
      position: new THREE.Vector3(500, 0, 500),
      targetable: false,
      dead: true,
    } as any

    for (const yaw of [0, 0.9, -1.7, Math.PI]) {
      for (const isPassthrough of [false, true]) {
        const cavalry = {
          combatPosition: new THREE.Vector3(0, 0, 0),
          group: { rotation: { y: yaw } },
          mount: { group: { rotation: { y: yaw } } },
          faction: Faction.PLAYER,
          isFriendly: true,
          hostileToPlayer: false,
        } as any
        const gridResult = findCavalryChargeTarget(cavalry, player, grid, null, [], isPassthrough)
        const linearResult = findCavalryChargeTarget(cavalry, player, null, null, [], isPassthrough, undefined, enemies)
        expect(gridResult?.npc ?? null).toBe(linearResult?.npc ?? null)
      }
    }
  })

})
