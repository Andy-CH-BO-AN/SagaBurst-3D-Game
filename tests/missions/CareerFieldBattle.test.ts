import { careerRankFixture } from '../helpers/careerRankFixture'
import { describe, expect, test } from 'vitest'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { MemoryStorage } from '../helpers/memoryStorage'
import { CareerProfileStore } from '../../src/career/CareerProfileStore'
import { createActiveCareerMission } from '../../src/career/CareerMissionState'
import { getRecruitMissionTemplate } from '../../src/career/CareerMissionCatalog'
import { createCareerFelineSpawnPlan, careerFieldTacticalOrder } from '../../src/career/CareerBridgeBattle'
import { acceptCavalrySweep, acceptCaptainCavalryCommand } from '../../src/career/CavalrySweep'
import { careerFieldBattleHeroAssetIds, isCareerFieldNoCommandMission, shouldTriggerSweepAlert } from '../../src/career/CareerFieldBattle'
import { T4_RANGER_BOW_RANGED_ID } from '../../src/rpg/WeaponDatabase'
import { Faction } from '../../src/world/NPC'

function createBanditActive(templateId: string, friendlyIds = ['captain', 'soldier-1', 'soldier-2', 'soldier-3']) {
  const tpl = getRecruitMissionTemplate(templateId)!
  const enemyCount = 'banditCount' in tpl ? tpl.banditCount : 3
  const active = createActiveCareerMission(templateId, 0, enemyCount, 0, `${templateId}-id`, 'bandit', 'captain')
  active.friendlyActorIds = [...friendlyIds]
  return active
}

describe('Phase 2B migrated career field battles', () => {

  test('keeps Recruit cavalry uncommandable while Captain cavalry retains official authority and Ranger gear', () => {
    const profile = createCareerProfile('roman')
    Object.assign(profile.inventory!.quantities, Object.fromEntries(['horse'].map(id => [id, 1]))); profile.ownedMounts = ['horse'];
    profile.selectedMountId = 'horse'
    const sweepProfile = acceptCavalrySweep(profile, 'sweep-1', ['captain', ...Array.from({ length: 58 }, (_, i) => i === 28 ? 'ranger' : undefined)])!
    const sweepPlan = createCareerFelineSpawnPlan(sweepProfile)
    expect(sweepPlan.npcSpecs.filter(s => s.faction === Faction.PLAYER && s.cavalry)).toHaveLength(59)
    expect(sweepPlan.npcSpecs.filter(s => s.faction === Faction.BANDIT)).toHaveLength(40)
    expect(sweepPlan.npcSpecs[29].actorId).toBe('ranger')
    expect(sweepPlan.npcSpecs[29].loadout?.rangedWeaponId).toBe(T4_RANGER_BOW_RANGED_ID)
    expect(isCareerFieldNoCommandMission(sweepProfile.activeMission)).toBe(true)

    const captainProfile = createCareerProfile('viking')
    Object.assign(captainProfile, careerRankFixture(captainProfile.faction, 'captain'));
    Object.assign(captainProfile.inventory!.quantities, Object.fromEntries(['horse'].map(id => [id, 1]))); captainProfile.ownedMounts = ['horse'];
    captainProfile.selectedMountId = 'horse'
    const capSweep = acceptCaptainCavalryCommand(captainProfile, 'cap-sweep-1', ['captain', ...Array.from({ length: 58 }, (_, i) => i === 28 ? 'ranger' : undefined)])!
    expect(capSweep.activeMission!.officialSquad?.type).toBe('mission-official')
    expect(capSweep.activeMission!.officialSquad?.actorIds.length).toBeGreaterThan(0)
    expect(isCareerFieldNoCommandMission(capSweep.activeMission)).toBe(false)
    expect(careerFieldBattleHeroAssetIds(capSweep)).toContain('maki-archer-t4')
  })

  test('CareerProfileStore preserves felineBattle dead actor states across save/reload for migrated field missions', () => {
    const store = new CareerProfileStore(new MemoryStorage())
    const profile = createCareerProfile('roman')
    const mission = createBanditActive('recruit-bandits-02')
    const killedEnemyId = mission.targetActorIds[0]!
    const survivingEnemyId = mission.targetActorIds[1]!
    const actors: Record<string, { status: 'reserve' | 'deployed' | 'dead'; hp?: number }> = Object.fromEntries(
      [...mission.friendlyActorIds, ...mission.targetActorIds].map(id => [id, { status: 'deployed' as const, hp: 90 }]),
    )
    actors[killedEnemyId] = { status: 'dead' as const, hp: 0 }
    actors[survivingEnemyId] = { status: 'deployed' as const, hp: 42 }
    mission.felineBattle = {
      ready: true,
      actors,
      playerStats: { damageDealt: 75, damageTaken: 12, kills: 1, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0 },
      player: {
        hp: 88,
        stamina: 95,
        dead: false,
        ammo: 0,
        shieldImpact: 0,
        position: { x: 4, y: 1.5, z: -12, yaw: 0.5 },
      },
    }
    profile.activeMission = mission
    expect(store.save(profile)).toBe(true)

    const reloaded = store.load()
    const restoredBattle = reloaded?.activeMission?.felineBattle
    expect(restoredBattle).toBeDefined()
    expect(restoredBattle?.actors[killedEnemyId]?.status).toBe('dead')
    expect(restoredBattle?.actors[survivingEnemyId]).toMatchObject({ status: 'deployed', hp: 42 })
    expect(restoredBattle?.player).toMatchObject({ hp: 88, stamina: 95, dead: false })
  })

  test('friendly charge follows the persisted one-shot flag, never deployment-ready ENGAGING phase', () => {
    const captain = createCareerProfile('roman')
    Object.assign(captain, careerRankFixture(captain.faction, 'captain'));
    Object.assign(captain.inventory!.quantities, Object.fromEntries(['horse'].map(id => [id, 1]))); captain.ownedMounts = ['horse'];
    captain.selectedMountId = 'horse'
    const captainMission = acceptCaptainCavalryCommand(captain, 'cap-charge', ['captain', ...Array.from({ length: 58 }, () => undefined)])!.activeMission!
    expect(captainMission.kind).toBe('cavalry-sweep')
    for (const mission of [createBanditActive('recruit-bandits-01'), captainMission]) {
      mission.phase = 'ENGAGING'
      mission.sweepAlerted = true
      expect(careerFieldTacticalOrder(mission, Faction.PLAYER)).not.toBe('charge')
      mission.fieldFriendlyCharge = true
      expect(careerFieldTacticalOrder(mission, Faction.PLAYER)).toBe('charge')
    }
  })

  test('alerts the sweep camp at 75m but not 85m and keeps the one-shot alert once set', () => {
    const campCenter = { x: 0, z: 0 }
    expect(shouldTriggerSweepAlert([{ x: 0, z: 85 }], campCenter, false)).toBe(false)
    expect(shouldTriggerSweepAlert([{ x: 0, z: 75 }], campCenter, false)).toBe(true)
    expect(shouldTriggerSweepAlert([{ x: 0, z: 200 }], campCenter, true)).toBe(true)
  })
})
