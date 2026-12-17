import { describe, expect, it } from 'vitest'
import { Box3, Vector3, type Object3D } from 'three'
import { connectedCoopSession } from '../helpers/coopBridgeDouble'
import { CoopGuestMission, type CoopGamePort } from '../../src/coop/CoopMission'
import { damageObstacle } from '../../src/combat/DamageRouter'
import { Faction } from '../../src/combat/CombatFaction'
import type { CombatActorRef } from '../../src/combat/CombatAttribution'
import { DamageableObstacle, resolveStructureAttackerFaction } from '../../src/world/DamageableObstacle'
import { resolveCoopGuestMeleeContact } from '../../src/coop/CoopGuestMeleeContact'

const guestPlayer: CombatActorRef = { actorId: 'player', actorType: 'player', allegiance: Faction.PLAYER, characterFaction: 'viking' }
const mirroredNpc: CombatActorRef = { actorId: 'npc:7', actorType: 'npc', allegiance: Faction.ENEMY, characterFaction: 'roman' }

describe('Co-op guest structure hits', () => {
  it('asks the host to break a keyed structure, keeps local HP until the host reports it, and ignores mirrored sources', async () => {
    const { session, sent, receive } = await connectedCoopSession('guest', [0])
    const host = (message: Record<string, unknown>) => receive(0, message)
    const root = { visible: true, parent: null, removeFromParent() {} } as unknown as Object3D
    const gate = new DamageableObstacle({ kind: 'gate', maxHp: 100, root, ownerFaction: 'roman' })
    // The guest only touches its Player's position at construction; the structures are the contract here.
    const port = { player: { position: new Vector3() }, structures: () => new Map([['obstacle:3', gate]]) } as unknown as CoopGamePort
    const guest = new CoopGuestMission(port, () => {}, session)
    try {
      sent.length = 0
      const hit = damageObstacle(gate, 40, { source: guestPlayer, method: 'melee', weaponId: 'viking_axe_t1' })
      expect(hit.appliedDamage).toBe(40)
      expect(gate.currentHp).toBe(100)
      expect(sent).toEqual([{ to: 'all', message: { t: 'hit', kind: 'structure', key: 'obstacle:3', damage: 40, method: 'melee', weaponId: 'viking_axe_t1' } }])
      expect(damageObstacle(gate, 40, { source: mirroredNpc, method: 'melee' }).appliedDamage).toBe(0)
      expect(sent).toHaveLength(1)
      host({ t: 'structures', hp: [['obstacle:3', 25]] })
      expect(gate.currentHp).toBe(25)
      host({ t: 'structures', hp: [['obstacle:3', 0]] })
      expect(gate.destroyed).toBe(true)
    } finally { guest.dispose() }
  })

  it('evaluates structure damageability by combat allegiance against host culture rather than guest visual faction', () => {
    const root = { visible: true, parent: null, removeFromParent() {} } as unknown as Object3D
    const romanGate = new DamageableObstacle({ kind: 'gate', maxHp: 520, root, ownerFaction: 'roman' })
    const vikingSiegeRamp = new DamageableObstacle({ kind: 'siege_ramp', maxHp: 3000, root, ownerFaction: 'viking' })

    // Roman host + Viking guest (Faction.PLAYER): guest can damage enemy Viking siege ramp, never host Roman gate.
    const guestAttacker = resolveStructureAttackerFaction(Faction.PLAYER, 'roman')
    expect(romanGate.isDamageableBy(guestAttacker)).toBe(false)
    expect(vikingSiegeRamp.isDamageableBy(guestAttacker)).toBe(true)

    // Enemy unit in Roman host scene damages Roman gate, not its own Viking siege ramp.
    const enemyAttacker = resolveStructureAttackerFaction(Faction.ENEMY, 'roman')
    expect(romanGate.isDamageableBy(enemyAttacker)).toBe(true)
    expect(vikingSiegeRamp.isDamageableBy(enemyAttacker)).toBe(false)
  })
})

describe('Co-op guest melee contact', () => {
  const root = { visible: true, parent: null, removeFromParent() {} } as unknown as Object3D
  const ramp = new DamageableObstacle({ kind: 'siege_ramp', maxHp: 3000, root, ownerFaction: 'viking' })
  const structures = { obstacles: [{ box: new Box3(new Vector3(-1, 0, 2), new Vector3(1, 3, 4)), damageable: ramp }], hittable: new Set([ramp]), attackerFaction: 'roman' as const }

  it('gives the blow to a siege vehicle the blade crosses before the crewman also in reach', () => {
    const swing = { grip: new Vector3(0, 1, 0), tip: new Vector3(0, 1, 3), previousTip: new Vector3(0, 1, 3) }
    expect(resolveCoopGuestMeleeContact(swing, structures, () => 'crewman')).toMatchObject({ kind: 'structure', target: ramp })
  })

  it('counts a swing that crossed the vehicle between two frames', () => {
    const swing = { grip: new Vector3(3, 1, 0), tip: new Vector3(3, 1, 3), previousTip: new Vector3(-3, 1, 3) }
    expect(resolveCoopGuestMeleeContact(swing, structures, () => null)).toMatchObject({ kind: 'structure', target: ramp })
  })
})
