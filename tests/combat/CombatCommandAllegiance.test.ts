import { describe, expect, it } from 'vitest'
import { combatAllegiancesHostile, combatAttitudeTowardPlayer, Faction, PLAYER_COMBATANT } from '../../src/combat/CombatFaction'

describe('Combat allegiance', () => {
  it('checks hostility against Town based on player hostility in either direction and keeps unowned player troops hostile', () => {
    const table = [
      ['town-command', false, false],
      ['town-command', true, true],
      ['player-personal', false, false],
      ['player-personal', true, true],
    ] as const
    for (const [combatOwnership, hostileToPlayer, expected] of table) {
      const ally = { faction: Faction.PLAYER, combatOwnership }, town = { faction: Faction.TOWN, hostileToPlayer }
      expect(combatAllegiancesHostile(ally, town)).toBe(expected)
      expect(combatAllegiancesHostile(town, ally)).toBe(expected)
    }
    // A co-op partner's body sides with the players exactly like an owned party.
    for (const hostileToPlayer of [false, true]) {
      const partner = { faction: Faction.PLAYER, coopPuppet: true }, town = { faction: Faction.TOWN, hostileToPlayer }
      expect(combatAllegiancesHostile(partner, town)).toBe(hostileToPlayer)
      expect(combatAllegiancesHostile(town, partner)).toBe(hostileToPlayer)
    }
    // Unowned player troops default to hostile against Town residents (#495 merged)
    expect(combatAllegiancesHostile({ faction: Faction.PLAYER }, { faction: Faction.TOWN })).toBe(true)
    expect(combatAllegiancesHostile({ faction: Faction.TOWN }, { faction: Faction.PLAYER })).toBe(true)
  })

  it('judges the Player like a player-owned party, and an actor turned on the Player (Town retaliation, duel) is a foe whatever its faction', () => {
    const cases = [
      { faction: Faction.ENEMY, hostileToPlayer: false, foe: true },
      { faction: Faction.BANDIT, hostileToPlayer: false, foe: true },
      { faction: Faction.TOWN, hostileToPlayer: true, foe: true },
      { faction: Faction.TOWN, hostileToPlayer: false, foe: false },
      { faction: Faction.PLAYER, hostileToPlayer: false, foe: false },
      { faction: Faction.PLAYER, hostileToPlayer: true, foe: true },
    ]
    for (const { faction, hostileToPlayer, foe } of cases) {
      const label = `${faction} hostileToPlayer=${hostileToPlayer}`
      expect(combatAttitudeTowardPlayer(faction, hostileToPlayer), label).toBe(foe ? 'hostile' : 'friendly')
      // Without a personal turn, the Player view matches how the actor regards a player-owned party.
      if (!hostileToPlayer) expect(combatAllegiancesHostile({ faction }, PLAYER_COMBATANT), label).toBe(foe)
    }
  })
})
