import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { calculateLanceChargeDamage } from '../../src/combat/CombatBalance'
import { calculateNpcMeleeDamage, calculatePlayerMeleeDamage } from '../../src/combat/PlayerMeleeDamage'
import { WEAPONS } from '../../src/rpg/WeaponDatabase'
import { punchEventsBetween, punchExtension, traceFistStrike, type FistStrike } from '../../src/combat/UnarmedCombat'
import { ShieldCollider, ShieldState, type PhysicalCombatTarget } from '../../src/combat/ShieldBlocking'
import { parsePunchTiming } from '../../src/world/HumanoidAssetRegistry'
import { NPC } from '../../src/world/NPC'

describe('Combat damage eligibility', () => {
  it('拳擊跨越多個接觸點時每拳只發出一次，左右拳動作與事件同步', () => {
    const first = punchEventsBetween(0, 1, false)
    expect(first.map(event => event.hand)).toEqual(['right', 'left', 'right'])
    const last = punchEventsBetween(1, 2, false)
    expect(last.map(event => event.index)).toEqual([3])
    expect(punchEventsBetween(.18, .18, false)).toEqual([])
    for (const event of [...first, ...last]) expect(punchExtension(event.time, event.hand, false)).toBeCloseTo(1)

    const base = { clip: 'punchCombo' as const, source: 'Meshy' as const, sourceClip: 'x', loop: false, duration: 1, punchHands: ['left', 'right'] as ('left' | 'right')[] }
    expect(() => parsePunchTiming({ ...base, events: { punch0: .5, punch1: .4 } })).toThrow()
    expect(() => parsePunchTiming({ ...base, events: { punch0: .2, punch1: 1.2 } })).toThrow()
    expect(parsePunchTiming({ ...base, punchHands: undefined })).toBeUndefined()
  })

  it('calculates mounted lance charge damage at the charge threshold and applies Byzantine bonus', () => {
    expect(calculateLanceChargeDamage(45, 'lance', true, 10)).toMatchObject({
      isCharge: false, skipImpact: false, damage: 45,
    })
    const charged = calculateLanceChargeDamage(45, 'lance', true, 10.01)
    expect(charged.isCharge).toBe(true)
    expect(charged.skipImpact).toBe(true)
    expect(charged.damage).toBeGreaterThan(45)

    // Byzantine T5 flag spear applies its unique charge bonus while ordinary commander does not (#486 absorbed)
    const weapon = WEAPONS.byzantine_standard_lance_t5
    const input = { baseDamage: weapon.damageMax, combatKind: weapon.combatKind, isLance: true,
      isMounted: true, mountSpeed: 12, oneHandedMultiplier: 1, faction: 'roman' as const, hasShield: true }
    const byzantineResult = calculatePlayerMeleeDamage({ ...input, heroAssetId: 'byzantine-cataphract-t5' })
    const regularResult = calculatePlayerMeleeDamage({ ...input, heroAssetId: 'roman-hero-t4' as any })
    expect(byzantineResult.isCharge).toBe(true)
    expect(byzantineResult.damage).toBeGreaterThan(regularResult.damage)

    // NPC lances: a mounted charge above 10 m/s triples damage and suppresses that frame's mount impact;
    // a foot lance doubles against a mounted target; the sword-only berserker bonus never applies to a lance.
    const npcLance = { baseDamage: 45, combatKind: 'lance' as const, isMounted: true, chargeSpeed: 10,
      faction: 'viking' as const, hasShield: false, targetIsMounted: false }
    expect(calculateNpcMeleeDamage(npcLance)).toEqual({ damage: 45, skipImpact: false })
    expect(calculateNpcMeleeDamage({ ...npcLance, chargeSpeed: 10.01 })).toEqual({ damage: 135, skipImpact: true })
    expect(calculateNpcMeleeDamage({ ...npcLance, isMounted: false, chargeSpeed: 12, targetIsMounted: true })).toEqual({ damage: 90, skipImpact: false })

    // The NPC contact caller: a charge latched before the contact frame is spent once, and its hit
    // suppresses the ridden mount's impact for that frame. Plain rider state, no actor construction.
    const npcContact = NPC.prototype as unknown as { _calcLanceDamage(this: object, baseDamage: number, targetIsMounted: boolean): number }
    const rider = { meleeCombatKind: 'lance', hasActiveShield: false, characterFaction: 'viking', isMounted: true,
      combatProfileId: undefined, pendingLanceChargeSpeed: 10.01, mount: { movementSpeed: 0, skipImpactThisFrame: false } }
    expect(npcContact._calcLanceDamage.call(rider, 45, false)).toBe(135)
    expect(rider.pendingLanceChargeSpeed).toBe(0)
    expect(rider.mount.skipImpactThisFrame).toBe(true)
    rider.mount.skipImpactThisFrame = false
    expect(npcContact._calcLanceDamage.call(rider, 45, false)).toBe(45)
    expect(rider.mount.skipImpactThisFrame).toBe(false)
  })
})

/** A standing body on the ground at z, with the optional shield held at (0, 1, .5); plain math data, no model. */
function fistTarget(z: number, shieldId?: string): PhysicalCombatTarget {
  const position = new THREE.Vector3(0, 0, z)
  const target: PhysicalCombatTarget = { group: { position } as THREE.Object3D, combatPosition: position, isMounted: false }
  if (shieldId) {
    const shield = new ShieldState(); shield.equip(shieldId)
    const pivot = { matrixWorld: new THREE.Matrix4().makeTranslation(0, 1, .5), updateWorldMatrix() {} } as Pick<THREE.Object3D, 'matrixWorld' | 'updateWorldMatrix'>
    target.shield = shield
    target.shieldCollider = new ShieldCollider(pivot as THREE.Object3D, shield); target.shieldCollider.setModel(shieldId)
  }
  return target
}
/** One straight jab from the attacker at the origin, reaching z = .85 (.905 with the fist radius). */
const jab = (): FistStrike => ({ from: new THREE.Vector3(0, 1, .4), to: new THREE.Vector3(0, 1, .85) })

describe('Unarmed fist contact', () => {
  it('does not reach a body behind an obstacle in the punch path', () => {
    const obstacle = { box: new THREE.Box3(new THREE.Vector3(-.5, .5, .55), new THREE.Vector3(.5, 1.5, .6)), isBarricade: false }
    expect(traceFistStrike(jab(), new THREE.Vector3(), [fistTarget(1)], [obstacle])).toBeUndefined()
  })
  it('meets a raised shield before the body behind it', () => {
    const target = fistTarget(1, 'scutum_t1')
    expect(traceFistStrike(jab(), new THREE.Vector3(), [target], [])).toMatchObject({ kind: 'shield', target })
  })
})
