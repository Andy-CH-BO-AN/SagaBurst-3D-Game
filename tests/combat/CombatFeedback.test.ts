import { describe, expect, it } from 'vitest'
import type { CombatActorRef, CombatEvent, CombatTargetRef } from '../../src/combat/CombatAttribution'
import { combatCuesFor, playerFeedbackFor } from '../../src/combat/CombatFeedback'
import { Faction } from '../../src/world/NPC'

const actor = (actorId: string): CombatActorRef => ({
  actorId, actorType: actorId === 'player' ? 'player' : 'npc', allegiance: actorId === 'player' ? Faction.PLAYER : Faction.ENEMY, characterFaction: 'viking',
})
const target = (targetId: string): CombatTargetRef => ({ targetId, targetType: targetId === 'player' ? 'player' : 'npc', name: targetId, characterFaction: 'roman' })
const damage = (source: string, to: string, method: 'melee' | 'fall', appliedDamage: number): CombatEvent => ({
  type: 'damage_applied', source: actor(source), target: target(to), method, requestedDamage: appliedDamage, appliedDamage,
})

describe('Player combat feedback ownership', () => {
  it('shows only the local player\'s exchanges and points the hurt arc at the attacker, never at a fall', () => {
    expect(playerFeedbackFor(damage('enemy:1', 'ally:2', 'melee', 40))).toBeNull()
    expect(playerFeedbackFor(damage('player', 'enemy:1', 'melee', 20))).toMatchObject({ marker: 'hit', numberStyle: 'normal' })
    expect(playerFeedbackFor(damage('enemy:1', 'player', 'melee', 20))?.hurt?.fromActorId).toBe('enemy:1')
    // A knockdown fall is credited to the rider who unhorsed the player.
    const fall = playerFeedbackFor(damage('enemy:1', 'player', 'fall', 30))
    expect(fall?.marker).toBeUndefined()
    expect(fall?.hurt).toEqual({ strength: expect.any(Number) })
  })
})

describe('Synthesized combat cues', () => {
  it('confirms only the player\'s own headshots and kills, and voices a mount only when it falls or is truly hurt', () => {
    const headshot = (source: string): CombatEvent => ({ ...damage(source, 'enemy:1', 'melee', 40), method: 'projectile', headshot: true } as CombatEvent)
    expect(combatCuesFor(headshot('player'))).toEqual(['headshot'])
    expect(combatCuesFor(headshot('enemy:2'))).toEqual([])
    const mountHit = (source: string, appliedDamage: number, mountKilled?: true): CombatEvent => ({
      ...damage(source, 'mount:1', 'melee', appliedDamage), target: { targetId: 'mount:1', targetType: 'mount', name: 'horse' }, ...(mountKilled ? { mountKilled } : {}),
    } as CombatEvent)
    expect(combatCuesFor(mountHit('enemy:2', 3))).toEqual([])
    expect(combatCuesFor(mountHit('enemy:2', 20))).toEqual(['mountPain'])
    expect(combatCuesFor(mountHit('player', 20, true))).toEqual(['mountFall', 'kill'])
  })
})
