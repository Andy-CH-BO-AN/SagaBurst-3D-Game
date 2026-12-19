import { personalSquadFixture } from '../helpers/personalSquadFixture'
import { careerRankFixture } from '../helpers/careerRankFixture'
import { describe, expect, it } from 'vitest'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { CareerProfileStore, CAREER_STORAGE_KEY } from '../../src/career/CareerProfileStore'
import { acceptHeavyFieldMission } from '../../src/career/HeavyFieldMission'
import type { CombatEvent } from '../../src/combat/CombatAttribution'
import { MemoryStorage } from '../helpers/memoryStorage'
import { CAPTAIN_STEEL_AVALANCHE_ID, SOLDIER_IRON_ENCOUNTER_ID, VETERAN_IRON_TIDE_ID, createHeavyFieldState, heavyTacticalOrder, parseHeavyFieldState, shouldIssueHeavyFormation, shouldTriggerHeavyCounterCharge, shouldTriggerHeavyEnemyCharge } from '../../src/career/HeavyCavalryMissions'

function damage(targetType: 'npc' | 'mount', id: string, appliedDamage: number): CombatEvent {
  return { type: 'damage_applied', method: 'melee', requestedDamage: 10, appliedDamage,
    source: { actorId: 'p', actorType: 'player', allegiance: 0, characterFaction: 'roman' },
    target: targetType === 'npc' ? { targetId: id, targetType, name: 'x' } : { targetId: `${id}:mount`, targetType, name: 'm', ownerActorId: id } } as unknown as CombatEvent
}

describe('heavy cavalry tactical triggers', () => {
  const enemies = new Set(['e1'])

  it('敵方 Charge 只由騎士或坐騎的有效傷害觸發，且只觸發一次', () => {
    const state = createHeavyFieldState(VETERAN_IRON_TIDE_ID)
    expect(shouldTriggerHeavyEnemyCharge(VETERAN_IRON_TIDE_ID, state, damage('npc', 'e1', 0), enemies)).toBe(false)
    expect(shouldTriggerHeavyEnemyCharge(VETERAN_IRON_TIDE_ID, state, damage('npc', 'stranger', 9), enemies)).toBe(false)
    expect(shouldTriggerHeavyEnemyCharge(VETERAN_IRON_TIDE_ID, state, damage('mount', 'e1', 4), enemies)).toBe(true)
    expect(shouldTriggerHeavyEnemyCharge(VETERAN_IRON_TIDE_ID, state, damage('npc', 'e1', 4), enemies)).toBe(true)
    state.enemyChargeTriggered = true
    expect(shouldTriggerHeavyEnemyCharge(VETERAN_IRON_TIDE_ID, state, damage('npc', 'e1', 4), enemies)).toBe(false)
    // Captain's infantry only charge on the 20m rule, never on damage.
    expect(shouldTriggerHeavyEnemyCharge(CAPTAIN_STEEL_AVALANCHE_ID, createHeavyFieldState(CAPTAIN_STEEL_AVALANCHE_ID), damage('npc', 'e1', 4), enemies)).toBe(false)
  })

  it('Soldier 先行軍再列陣，20m 反衝鋒只在列陣後觸發一次並可還原', () => {
    const state = createHeavyFieldState(SOLDIER_IRON_ENCOUNTER_ID)
    expect(heavyTacticalOrder(SOLDIER_IRON_ENCOUNTER_ID, 'friendly', state)).toBe('follow')
    expect(shouldTriggerHeavyCounterCharge(state, 10)).toBe(false)
    expect(shouldIssueHeavyFormation(state, { x: 0, z: 0 }, { x: 30, z: 0 })).toBe(false)
    expect(shouldIssueHeavyFormation(state, { x: 28, z: 0 }, { x: 30, z: 0 })).toBe(true)
    state.formationIssued = true
    expect(heavyTacticalOrder(SOLDIER_IRON_ENCOUNTER_ID, 'friendly', state)).toBe('formation')
    expect(shouldTriggerHeavyCounterCharge(state, 20.01)).toBe(false)
    expect(shouldTriggerHeavyCounterCharge(state, 20)).toBe(true)
    state.counterChargeTriggered = true
    expect(shouldTriggerHeavyCounterCharge(state, 5)).toBe(false)
    const restored = parseHeavyFieldState(JSON.parse(JSON.stringify(state)), SOLDIER_IRON_ENCOUNTER_ID)
    expect(heavyTacticalOrder(SOLDIER_IRON_ENCOUNTER_ID, 'friendly', restored!)).toBe('charge')
    expect(parseHeavyFieldState({ version: 1, formationIssued: false, enemyChargeTriggered: false, counterChargeTriggered: 1 }, SOLDIER_IRON_ENCOUNTER_ID)).toBeUndefined()
  })
})

describe('heavy cavalry field missions in Career', () => {
  const profileFor = (rank: 'soldier' | 'veteran' | 'captain' | 'commander', faction: 'roman' | 'viking' = 'roman') => {
    const profile = createCareerProfile(faction)
    Object.assign(profile, careerRankFixture(profile.faction, rank));
    profile.totalMerit = 20_000
    profile.availableMerit = 20_000
    Object.assign(profile.inventory!.quantities, Object.fromEntries(['black-cat'].map(id => [id, 1]))); profile.ownedMounts = ['black-cat'];
    profile.selectedMountId = 'black-cat'
    return profile
  }

  it('Commander in Soldier and Veteran Heavy Field round trips full squads, rejecting forged claims and tampered orders', () => {
    const store3 = new CareerProfileStore(new MemoryStorage())
    const commanderProfile = profileFor('commander')

    // 3a. Commander in Soldier Heavy Field (174 friendly actors across 4 squads)
    const acceptedCmdSoldier = acceptHeavyFieldMission(commanderProfile, SOLDIER_IRON_ENCOUNTER_ID, 'cmd-sol')!
    expect(store3.save(acceptedCmdSoldier)).toBe(true)
    const loadedCmdSoldier = store3.loadChecked().profile!
    expect(loadedCmdSoldier.activeMission?.templateId).toBe(SOLDIER_IRON_ENCOUNTER_ID)
    expect(loadedCmdSoldier.activeMission?.officialSquad?.commandRank).toBe('commander')
    expect(loadedCmdSoldier.activeMission?.officialSquad?.actorIds).toEqual(acceptedCmdSoldier.activeMission!.friendlyActorIds)

    // 3b. Commander in Veteran Heavy Field (399 friendly actors across 8 squads)
    const acceptedCmdVeteran = acceptHeavyFieldMission(commanderProfile, VETERAN_IRON_TIDE_ID, 'cmd-vet')!
    expect(store3.save(acceptedCmdVeteran)).toBe(true)
    const loadedCmdVeteran = store3.loadChecked().profile!
    expect(loadedCmdVeteran.activeMission?.templateId).toBe(VETERAN_IRON_TIDE_ID)
    expect(loadedCmdVeteran.activeMission?.officialSquad?.commandRank).toBe('commander')
    expect(loadedCmdVeteran.activeMission?.officialSquad?.squads).toEqual(acceptedCmdVeteran.activeMission!.officialSquad!.squads)
    expect(loadedCmdVeteran.activeMission?.officialSquad?.actorIds).toEqual(acceptedCmdVeteran.activeMission!.friendlyActorIds)

    // 3c. Forged Commander Heavy Field claims: injected stranger ID, tampered squad, wrong order, or wrong squad count rejected
    const forgedCmd = structuredClone(acceptedCmdVeteran)
    forgedCmd.activeMission!.officialSquad!.actorIds[0] = 'stranger_actor_id'
    expect(store3.save(forgedCmd)).toBe(false)

    const forgedCmdSquad = structuredClone(acceptedCmdVeteran)
    forgedCmdSquad.activeMission!.officialSquad!.squads![0].actorIds[0] = 'stranger_actor_id'
    expect(store3.save(forgedCmdSquad)).toBe(false)

    const forgedCmdOrder = structuredClone(acceptedCmdVeteran)
    forgedCmdOrder.activeMission!.officialSquad!.squads![0].squadId = 2 as any
    expect(store3.save(forgedCmdOrder)).toBe(false)

    const forgedCmdCount = structuredClone(acceptedCmdVeteran)
    forgedCmdCount.activeMission!.officialSquad!.squads!.pop()
    expect(store3.save(forgedCmdCount)).toBe(false)
  })

  it('rejects forged authority and corrupted current Heavy Field missions without modifying storage', () => {
    const captainSoldier = profileFor('captain')
    captainSoldier.personalSquad = personalSquadFixture(captainSoldier, [{ id: 'personal:hr-1', type: 'soldier' }])
    const acceptedCaptainSoldier = acceptHeavyFieldMission(captainSoldier, SOLDIER_IRON_ENCOUNTER_ID, 'cap-sol')!
    const legacyCaptainSave = structuredClone(acceptedCaptainSoldier)
    const friendlies = acceptedCaptainSoldier.activeMission!.friendlyActorIds
    legacyCaptainSave.activeMission!.officialSquad = {
      type: 'mission-official',
      missionId: 'cap-sol',
      townFaction: 'roman',
      squadId: 1,
      actorIds: friendlies.slice(0, 50),
      contribution: { kills: 0, damageTaken: 0, structuresDestroyed: 0, gateBreaches: 0, damageDealt: 0, arrowHits: 0, meleeHits: 0, mountDamage: 0 },
    } as any

    // 1. Forged Captain grant (unrecognizable actor ID): fail-closed, does not overwrite storage
    const forgedStorage = new MemoryStorage()
    const forgedCaptainSave = structuredClone(legacyCaptainSave)
    forgedCaptainSave.activeMission!.officialSquad!.actorIds[0] = 'stranger_id'
    forgedStorage.setItem(CAREER_STORAGE_KEY, JSON.stringify(forgedCaptainSave))
    const forgedBytes = forgedStorage.getItem(CAREER_STORAGE_KEY)!
    const forgedStore = new CareerProfileStore(forgedStorage)
    const forgedResult = forgedStore.loadChecked()
    expect(forgedResult.profile).toBeNull()
    expect(forgedStorage.getItem(CAREER_STORAGE_KEY)).toBe(forgedBytes)

    // 2. Corrupted active Heavy Field: fail-closed, does not save/drop mission
    const storage = new MemoryStorage()
    const store = new CareerProfileStore(storage)
    storage.setItem(CAREER_STORAGE_KEY, JSON.stringify(acceptedCaptainSoldier))
    const migratedProfile = store.loadChecked().profile!
    const corruptedSave = structuredClone(migratedProfile)
    corruptedSave.activeMission!.targetActorIds = ['corrupted_target']
    expect(store.save(corruptedSave)).toBe(false)
  })
})
