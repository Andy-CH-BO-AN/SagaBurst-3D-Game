import { describe, expect, it } from 'vitest'
import { ReactiveGuard, guardThreatFrom, PLAYER_PARRY_WINDOW_SECONDS, ParryTimer } from '../../src/combat/ReactiveGuard'
import { isPerfectParry } from '../../src/combat/DamageRouter'
import type { CombatDamageContext } from '../../src/combat/CombatAttribution'
import type { NPC } from '../../src/world/NPC'
import type { Player } from '../../src/player/Player'
import { Faction } from '../../src/world/NPC'

const swingInReach = guardThreatFrom({ distance: 2, ranged: false, aiming: false, swinging: true })

describe('AI reactive shield guard', () => {
  it('rolls once per threat, waits before re-rolling a failed one, and drops at once when the bearer attacks', () => {
    const guard = new ReactiveGuard()
    // A failed roll leaves the shield down and holds off another roll against the same swing.
    expect(guard.update(0.1, swingInReach, 0.5, true, () => 0.9)).toBe(false)
    expect(guard.update(0.1, swingInReach, 0.5, true, () => 0)).toBe(false)
    // Past the re-roll delay the same threat earns a new roll.
    expect(guard.update(1, swingInReach, 0.5, true, () => 0)).toBe(true)
    // Starting its own attack (canGuard false) lowers the shield in the same frame.
    expect(guard.update(0.01, swingInReach, 0.5, false, () => 0)).toBe(false)

    // A shot in the air keeps a successful guard up until it lands.
    guard.warnProjectile(1.5, 1, () => 0)
    expect(guard.update(1.6, 'none', 1, true)).toBe(true)
    expect(guard.update(0.5, 'none', 1, true)).toBe(false)
  })
})

describe('Perfect parry', () => {
  const context = (mounted = false): CombatDamageContext => ({
    source: { actorId: 'enemy:1', actorType: 'npc', allegiance: Faction.ENEMY, characterFaction: 'viking', isMounted: mounted },
    method: 'melee',
  })

  it('needs the player shield raised inside the window; mounted attackers and unblocked hits never parry', () => {
    const timer = new ParryTimer()
    const player = { get perfectParryWindowOpen() { return timer.windowOpen } } as unknown as Player
    timer.update(0.016, true)
    expect(isPerfectParry(player, context(), 10)).toBe(true)
    expect(isPerfectParry(player, context(true), 10)).toBe(false)
    expect(isPerfectParry(player, context(), 0)).toBe(false)
    timer.update(PLAYER_PARRY_WINDOW_SECONDS + 0.01, true)
    expect(isPerfectParry(player, context(), 10)).toBe(false)
    // An AI bearer parries by its tier roll.
    const veteran = { tier: 5 } as NPC
    expect(isPerfectParry(veteran, context(), 10, () => 0)).toBe(true)
    expect(isPerfectParry(veteran, context(), 10, () => 0.99)).toBe(false)
  })
})
