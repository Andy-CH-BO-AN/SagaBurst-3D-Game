import { careerRankFixture } from '../helpers/careerRankFixture'
import { describe, expect, it } from 'vitest'
import { resolveOrdinarySoldierTier } from '../../src/combat/OrdinarySoldierProfile'
import { resolveCareerCharacterTier, resolveCareerPlayerMaxHp, preserveHpRatio } from '../../src/career/CareerPlayerProfile'
import { createCareerProfile, promoteCareer } from '../../src/career/CareerProfile'
import { characterIdentityMaxHp, resolveCharacterIdentity } from '../../src/combat/CharacterIdentity'

describe('Ordinary character health identity', () => {
  it('uses appointed rank rather than earned eligibility or purchased weapons and preserves wounds on promotion', () => {
    const profile = createCareerProfile('roman')
    profile.totalMerit = profile.availableMerit = 1000
    profile.equipment = { melee: 'sword_t5', shield: 'commander_shield_t5' }
    expect(resolveCareerCharacterTier(profile)).toBe(1)
    expect(resolveCareerPlayerMaxHp(profile)).toBe(101)
    const promoted = promoteCareer(profile)!
    expect(resolveCareerCharacterTier(promoted)).toBe(2)
    const nextMax = resolveCareerPlayerMaxHp(promoted)
    expect(nextMax).toBe(151)
    expect(preserveHpRatio(50.5, 101, nextMax)).toBe(75.5)
    expect(preserveHpRatio(0, 100, nextMax)).toBe(0)
  })
  it('adds skills once to ordinary and retained hero health profiles', () => {
    const profile = createCareerProfile('viking')
    profile.skills!.oneHanded.level = 4
    expect(resolveCareerPlayerMaxHp(profile)).toBe(94)
    Object.assign(profile, careerRankFixture(profile.faction, 'captain'));
    expect(resolveCareerCharacterTier(profile)).toBe(4)
    expect(resolveCareerPlayerMaxHp(profile)).toBe(504)
    Object.assign(profile, careerRankFixture(profile.faction, 'commander'));
    expect(resolveCareerCharacterTier(profile)).toBe(5)
    expect(resolveCareerPlayerMaxHp(profile)).toBe(904)
    profile.faction = 'roman'
    expect(resolveCareerPlayerMaxHp(profile)).toBe(854)
    expect(resolveOrdinarySoldierTier()).toBe(2)
  })
  it('keeps an explicit same-faction hero body (Centurion, Dragon Oathguard, Ironblood Warlord) and still rejects cross-faction or wrong-tier bodies', () => {
    expect(resolveCharacterIdentity({ characterFaction: 'roman', characterTier: 4, visualAssetId: 'roman-centurion-t4' }))
      .toMatchObject({ heroArchetype: 'captain', visualAssetId: 'roman-centurion-t4', combatProfileId: 'centurion' })
    expect(resolveCharacterIdentity({ characterFaction: 'viking', characterTier: 4, combatProfileId: 'dragon-oathguard' }))
      .toMatchObject({ heroArchetype: 'captain', visualAssetId: 'viking-heavy-hero-t4', combatProfileId: 'dragon-oathguard' })
    const warlord = resolveCharacterIdentity({ characterFaction: 'viking', visualAssetId: 'viking-heavy-hero-t5', combatProfileId: 'ironblood-warlord' })
    expect(warlord).toMatchObject({ characterTier: 5, heroArchetype: 'commander', visualAssetId: 'viking-heavy-hero-t5' })
    expect(characterIdentityMaxHp(warlord)).toBe(1000)
    expect(resolveCharacterIdentity({ characterFaction: 'viking', characterTier: 4 }).visualAssetId).toBe('viking-hero-t4') // default NPC body unchanged
    for (const bad of [{ characterFaction: 'roman', visualAssetId: 'viking-heavy-hero-t4' }, { characterFaction: 'viking', visualAssetId: 'roman-centurion-t4' },
      { characterFaction: 'viking', characterTier: 5, visualAssetId: 'viking-heavy-hero-t4' }, { characterFaction: 'viking', visualAssetId: 'viking-heavy-hero-t4', combatProfileId: 'varangian' }] as const) {
      expect(() => resolveCharacterIdentity(bad)).toThrow(/Conflicting/)
    }
  })
})
