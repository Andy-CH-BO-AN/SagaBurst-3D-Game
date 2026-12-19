import { personalSquadFixture } from '../helpers/personalSquadFixture'
import { careerRankFixture } from '../helpers/careerRankFixture'
import { Box3, Vector3 } from 'three'
import { describe, expect, it, onTestFinished } from 'vitest'
import { CareerBridgeBattleRuntime, commitCareerBridgeBattleResult, createCareerBridgeOrphanMountPlan, createCareerBridgeSpawnPlan, createCareerFelineSpawnPlan, felineInitialTacticalOrder, markFelineVanguardCharge, recoverClaimedCareerBridgeBattle, shouldTriggerFelineVanguardCharge } from '../../src/career/CareerBridgeBattle'
import { acceptsCareerMissionStat, careerMissionCommandMeritPolicy } from '../../src/career/CareerMissionState'
import { CAREER_RANK_THRESHOLDS, claimCareerMission, clearCareerMission, createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { CAREER_STORAGE_KEY, CareerProfileStore, parseCareerProfile } from '../../src/career/CareerProfileStore'
import { decapitationOpeningThreat, needsDecapitationDeployment, planDecapitationDeployment } from '../../src/career/CommanderDecapitationDeployment'
import { townEagleRoster } from '../../src/town/TownEagleGarrison'
import { advanceCommanderFourGateDefensePreparation, createCommanderFourGateDefenseState } from '../../src/career/CommanderFourGateDefenseState'
import { acceptCommanderMission, availableCommanderMissions, COMMANDER_BRIDGEHEAD_ID, COMMANDER_DECAPITATION_ID, COMMANDER_FELINE_CAVALRY_ID, COMMANDER_FORMER_COMMANDER_SLOT, COMMANDER_MISSION_CATALOG, COMMANDER_SKY_RAID_ID, recordCommanderObjectiveDeath } from '../../src/career/CommanderMissionCatalog'
import { officialCommandHudLabel } from '../../src/career/CommanderTownSquadLabels'
import { commanderRetirementEligibility } from '../../src/career/CareerRetirement'
import {
  acceptTieredFourGateDefenseMission,
  CAPTAIN_FOUR_GATE_DEFENSE_ID,
  evaluateFourGateObjective,
  FOUR_GATE_HALL_SQUAD,
  fourGateEntryMount,
  SOLDIER_FOUR_GATE_DEFENSE_ID,
  TIERED_FOUR_GATE_OBJECTIVES,
  VETERAN_FOUR_GATE_DEFENSE_ID,
} from '../../src/career/FourGateSiegeAssignment'
import { officialCommandIsPlayerControlled } from '../../src/career/CareerCommandAuthority'
import { FOUR_GATE_RESERVE_SQUAD } from '../../src/career/CommanderFourGateDefenseRoster'
import { BattleStatsTracker } from '../../src/combat/BattleStatsTracker'
import { CombatEventStream, type CombatActorRef, type CombatEvent } from '../../src/combat/CombatAttribution'
import { Faction } from '../../src/combat/CombatFaction'
import { NavigationWorld } from '../../src/navigation/NavigationWorld'
import { MemoryStorage } from '../helpers/memoryStorage'
import { createFourGateDefenseProfile } from '../helpers/commanderFourGateDefenseFixture'

function commander(faction: 'roman' | 'viking' = 'roman'): CareerProfile {
  const profile = createCareerProfile(faction)
  Object.assign(profile, careerRankFixture(profile.faction, 'commander'));
  profile.totalMerit = 20_000
  profile.availableMerit = 20_000
  return profile
}

function accepted(templateId: string, faction: 'roman' | 'viking' = 'roman', personal = false,
  missionId = `test:${templateId}`): CareerProfile {
  const profile = commander(faction)
  if (personal) profile.personalSquad = personalSquadFixture(profile, [{ id: 'personal:hr-1', type: 'soldier' }])
  const next = acceptCommanderMission(profile, templateId, missionId)
  if (!next?.activeMission) throw new Error(`Could not accept ${templateId}`)
  return next
}

function source(overrides: Partial<CombatActorRef> = {}): CombatActorRef {
  return {
    actorId: 'player', actorType: 'player', allegiance: Faction.PLAYER, characterFaction: 'roman',
    ...overrides,
  }
}

function killed(by: CombatActorRef, targetId: string, targetType: 'npc' | 'mount' = 'npc'): CombatEvent {
  return {
    type: 'actor_killed', source: by,
    target: { targetId, targetType, name: targetId, allegiance: Faction.ENEMY, characterFaction: 'viking' },
    method: 'melee',
  }
}

describe('Commander mission board policy', () => {

  it('records repeatable Tier 5 victories once and makes every mission available again after return', () => {
    const profile = accepted(COMMANDER_SKY_RAID_ID)
    const missionId = profile.activeMission!.id
    const stats = { damageDealt: 20, damageTaken: 0, kills: 1, structureDamage: 0,
      structuresDestroyed: 0, gateBreaches: 0, survived: true }

    const first = claimCareerMission(profile, missionId, 'victory', stats)
    expect(first.profile.careerMissionCompletionsByTier?.[5]).toBe(1)
    expect(first.profile.completedCareerMissionTemplateIds).toContain(COMMANDER_SKY_RAID_ID)
    expect(claimCareerMission(first.profile, missionId, 'victory', { ...stats, damageDealt: 999 }).alreadyClaimed).toBe(true)

    const returned = clearCareerMission(first.profile, missionId)
    expect(availableCommanderMissions(returned)).toHaveLength(COMMANDER_MISSION_CATALOG.length)
  })

  it('holds the full preparation time until native deployment is ready and records spawn intent once before creating enemies', () => {
    const deploying = createCommanderFourGateDefenseState()
    expect(advanceCommanderFourGateDefensePreparation(deploying, 400, true)).toBe(deploying)
    const ready = { ...deploying, phase: 'PREPARING' as const }
    expect(advanceCommanderFourGateDefensePreparation(ready, 400, false)).toBe(ready)
    expect(ready.preparationRemainingSeconds).toBe(180)
    const preparing = advanceCommanderFourGateDefensePreparation(ready, 179.75, true)
    expect(preparing).toMatchObject({ phase: 'PREPARING', attackStarted: false, preparationRemainingSeconds: .25 })
    const resumed = JSON.parse(JSON.stringify(preparing)) as typeof preparing
    const spawning = advanceCommanderFourGateDefensePreparation(resumed, .25, true)
    expect(spawning).toMatchObject({ phase: 'SPAWNING', attackStarted: false, deploymentComplete: false,
      preparationRemainingSeconds: 0, registeredTargetActorIds: [], actors: {} })
    expect(spawning.siege).toBeUndefined()
    expect(advanceCommanderFourGateDefensePreparation(spawning, 100, true)).toBe(spawning)
    expect(ready.preparationRemainingSeconds).toBe(180)
  })
})

describe('Commander objective, merit and persistence', () => {

  it('records 100 distinct native losses without crediting background kills or accepting unrelated actors', () => {
    const profile = accepted(COMMANDER_SKY_RAID_ID), mission = profile.activeMission!
    const events = new CombatEventStream()
    const tracker = new BattleStatsTracker(events, true, event => acceptsCareerMissionStat(mission, event),
      undefined, careerMissionCommandMeritPolicy(mission))
    onTestFinished(() => tracker.dispose())
    const unsubscribe = events.subscribe(event => recordCommanderObjectiveDeath(mission, event))
    onTestFinished(unsubscribe)
    const background = source({ actorId: 'outskirts:cavalry:a:g0:0', actorType: 'npc', allegiance: Faction.TOWN })
    events.emit(killed(background, 'bandit:not-native'))
    events.emit(killed(background, mission.targetActorIds[100], 'mount'))
    for (const id of mission.targetActorIds.slice(0, 100)) events.emit(killed(background, id))
    events.emit(killed(background, mission.targetActorIds[0]))
    expect(mission.deadTargetActorIds).toHaveLength(100)
    expect(tracker.checkpoint().kills).toBe(0)
    expect(tracker.officialCommandCheckpoint()?.kills ?? 0).toBe(0)
    expect(tracker.commandCheckpoint()?.kills ?? 0).toBe(0)
    const restored = parseCareerProfile(JSON.parse(JSON.stringify(profile)))!
    expect(restored.activeMission?.deadTargetActorIds).toEqual(mission.targetActorIds.slice(0, 100))
  })

  it('completes Decapitation only for the enemy Commander identity, never a guard or former Commander', () => {
    const mission = accepted(COMMANDER_DECAPITATION_ID).activeMission!
    const formerId = mission.friendlyActorIds[0]
    expect(formerId).toContain(COMMANDER_FORMER_COMMANDER_SLOT)
    expect(formerId).not.toBe(mission.targetActorIds[0])

    expect(recordCommanderObjectiveDeath(mission, killed(source(), 'melee_infantry-0'))).toBe(false)
    expect(recordCommanderObjectiveDeath(mission, killed(source(), formerId))).toBe(false)
    expect(recordCommanderObjectiveDeath(mission, killed(source(), 'commander'))).toBe(true)
    expect(mission.deadTargetActorIds).toEqual(['commander'])
  })

  it('round-trips deployment, actor, authority and Tier 5 state through real storage JSON', () => {
    const profile = accepted(COMMANDER_DECAPITATION_ID, 'viking', true)
    const mission = profile.activeMission!
    const targetId = mission.targetActorIds[0]
    const friendlyId = mission.friendlyActorIds[0]
    mission.commanderMission = { ...mission.commanderMission!, deploymentComplete: true,
      playerPosition: { x: 12, z: -34, yaw: 1.25 } }
    mission.deadTargetActorIds = [targetId]
    mission.actorHealth = { [targetId]: { hp: 0 }, [friendlyId]: { hp: 73, mountHp: 42 } }
    mission.actorPositions = { [friendlyId]: { x: 4, z: 5, yaw: .75 } }
    mission.officialSquad!.members = { [friendlyId]: { status: 'deployed', hp: 73 } }
    const deadFriendlyId = mission.friendlyActorIds[1]
    mission.deadFriendlyActorIds = [deadFriendlyId]
    mission.officialSquad!.members[deadFriendlyId] = { status: 'dead', hp: 0 }
    profile.careerMissionCompletionsByTier = { 1: 2, 5: 3 }

    const storage = new MemoryStorage()
    const store = new CareerProfileStore(storage)
    expect(store.save(profile)).toBe(true)
    const restored = store.load()!
    expect(restored.activeMission).toMatchObject({ id: mission.id, deadTargetActorIds: [targetId] })
    expect(restored.activeMission?.commanderMission).toEqual(mission.commanderMission)
    expect(restored.activeMission?.actorHealth?.[friendlyId]).toEqual({ hp: 73, mountHp: 42 })
    expect(restored.activeMission?.actorPositions?.[friendlyId]).toEqual({ x: 4, z: 5, yaw: .75 })
    expect(restored.activeMission?.officialSquad?.members?.[friendlyId]).toMatchObject({ status: 'deployed', hp: 73 })
    expect(restored.activeMission?.officialSquad?.members?.[deadFriendlyId]).toEqual({ status: 'dead', hp: 0 })
    expect(restored.activeMission?.deadFriendlyActorIds).toEqual([deadFriendlyId])
    expect(restored.careerMissionCompletionsByTier?.[5]).toBe(3)
    expect(needsDecapitationDeployment(restored.activeMission!)).toBe(false)
    restored.activeMission!.commanderMission!.deploymentComplete = false
    expect(needsDecapitationDeployment(restored.activeMission!)).toBe(false)

    const legacy = createCareerProfile('roman')
    expect(parseCareerProfile(JSON.parse(JSON.stringify(legacy)))).toMatchObject({ rank: 'recruit', faction: 'roman' })
  })
})

describe('Decapitation safe edge deployment', () => {
  // Only the northern deployment strip and exterior gate (-127) participate.
  // Keep the full X span/cell size, without flooding unused southern terrain.
  const bounds = { minX: -350, maxX: 350, minZ: -350, maxZ: -115, cellSize: 5 }

  it('rejects a deployment disconnected from the gate instead of granting a remote spawn', () => {
    const blockedNav = new NavigationWorld(bounds)
    blockedNav.rebuild([{ box: new Box3(new Vector3(-350, -10, -200), new Vector3(350, 100, -190)), isBarricade: false }])
    expect(() => planDecapitationDeployment({ navigation: blockedNav, obstacles: [], threats: [],
      officialCount: 1, personalCount: 0, eagleCount: 0, playerEagle: false })).toThrow('deployment failed')
  })

  it('keeps a north-edge deployment while the native eagle garrison is still grounded at its pads', () => {
    const nav = new NavigationWorld(bounds)
    nav.rebuild([])
    // T4 riders: airborne bow engagement covers the whole map, but they must board first.
    const threats = townEagleRoster().map(spec => decapitationOpeningThreat(spec,
      { combatPosition: { x: spec.x, z: spec.z }, maxRangedAttackDistance: 60 }))
    const plan = planDecapitationDeployment({ navigation: nav, obstacles: [], threats,
      officialCount: 30, personalCount: 30, eagleCount: 0, playerEagle: false })
    expect(plan.personal).toHaveLength(30)
    for (const threat of threats) expect(Math.hypot(plan.player.x - threat.x, plan.player.z - threat.z)).toBeGreaterThan(threat.range + 8)
  })

})

describe('Bridgehead official field battle', () => {

  it('waits for deployment and every unique target death, allows dead-player victories and gives victory precedence on mutual destruction', () => {
    const mission = accepted(COMMANDER_BRIDGEHEAD_ID).activeMission!
    mission.bridgeDeployment = { phase: 'assault', preparationRemainingSeconds: 0 }
    const runtime = new CareerBridgeBattleRuntime(mission)
    const targetIds = mission.targetActorIds
    runtime.observe(mission, targetIds.slice(0, -1).map(combatantId => ({ combatantId, dead: true })))
    runtime.recordDeath('unrostered-mount'); runtime.recordDeath(targetIds[0])
    expect(runtime.enemyAlive).toBe(1)
    expect(runtime.outcome(true, false)).toBeNull(); expect(runtime.outcome(true, true)).toBeNull()
    runtime.observe(mission, mission.friendlyActorIds.map(combatantId => ({ combatantId, dead: true })))
    expect(runtime.outcome(true, true, 1)).toBeNull() // The last deployed HR member can still win.
    expect(runtime.outcome(true, true)).toBe('failure')
    runtime.recordDeath(targetIds.at(-1)!) // drowning and allied kills use the same confirmed NPC death
    runtime.observe(mission, [])
    expect(runtime.deadTargets).toEqual(new Set(targetIds))
    expect(runtime.outcome(true, false)).toBeNull()
    expect(runtime.outcome(true, true)).toBe('victory')
  })

  it('restores Bridgehead casualties and commands from the saved checkpoint', () => {
    const profile = accepted(COMMANDER_BRIDGEHEAD_ID, 'roman', true), mission = profile.activeMission!
    delete mission.bridgeDeployment // Legacy in-progress saves resume the assault without another countdown.
    mission.personalSquad!.sceneKey = `bridge:${mission.id}`
    mission.personalSquad!.state = 'ACTIVE'
    mission.personalSquad!.members['personal:hr-1'] = { status: 'deployed', hp: 17, order: 'formation',
      position: { x: -5, z: -100, yaw: 0 },
      formation: { commandId: 8, position: { x: 4, z: -45, yaw: 0 }, reached: false, arrivalOrder: 'defend' },
      mount: { hp: 0, mounted: false, position: { x: -6, z: -99, yaw: 0 } } }
    mission.commanderMission!.deploymentComplete = true
    mission.playerDead = true
    const [fallenRider, dismounted, secondCasualty] = mission.targetActorIds
    const casualties = [fallenRider, secondCasualty]
    mission.deadTargetActorIds = casualties
    const actor = mission.friendlyActorIds[1]
    const playerStats = { damageDealt: 0, damageTaken: 10, kills: 0, structureDamage: 0,
      structuresDestroyed: 0, gateBreaches: 0, survived: false }
    mission.bridgeBattle = { ready: true, player: { hp: 0, stamina: 0, dead: true,
      position: { x: 0, y: 1, z: -90, yaw: 0 }, ammo: 5, shieldImpact: 2 },
      playerStats: { ...playerStats }, actors: Object.fromEntries([...mission.friendlyActorIds, ...mission.targetActorIds]
        .map(id => [id, { status: mission.deadTargetActorIds!.includes(id) ? 'dead' : 'deployed', hp: mission.deadTargetActorIds!.includes(id) ? 0 : 30 }])) }
    mission.bridgeBattle.player.homeMount = { hp: 12, mounted: false, position: { x: 15, y: 0, z: -40, yaw: 1 } }
    mission.bridgeBattle.player.mountActorId = fallenRider
    mission.bridgeBattle.actors[fallenRider].mount = { hp: 42, mounted: false, position: { x: 2, z: 24, yaw: 0 } }
    mission.bridgeBattle.actors[dismounted].mount = { hp: 0, mounted: false, position: { x: 0, z: 20, yaw: 0 } }
    mission.officialSquad!.members = { [actor]: { status: 'deployed', hp: 20, order: 'formation',
      formation: { commandId: 7, position: { x: 0, y: .45, z: 0, yaw: 0 }, reached: true, arrivalOrder: 'defend' } } }
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage)
    expect(store.save(profile)).toBe(true)
    const restored = store.load()!, plan = createCareerBridgeSpawnPlan(restored)
    const survivingTargets = mission.targetActorIds.filter(id => !casualties.includes(id))
    expect(plan.npcSpecs.filter(spec => spec.faction === Faction.ENEMY).map(spec => spec.actorId).sort())
      .toEqual(survivingTargets.sort())
    expect(createCareerBridgeOrphanMountPlan(restored)).toMatchObject([{ actorId: fallenRider, stableKey: fallenRider, saved: { hp: 42 } }])
    expect(restored.activeMission!.officialSquad!.members![actor].formation).toEqual(mission.officialSquad!.members![actor].formation)
    expect(restored.activeMission!.bridgeBattle!.actors[dismounted].mount!.hp).toBe(0)
    expect(restored.activeMission!.personalSquad).toEqual(mission.personalSquad)
    expect(restored.activeMission!.bridgeBattle!.player).toMatchObject({ dead: true, mountActorId: fallenRider,
      homeMount: { hp: 12, position: { x: 15, z: -40, yaw: 1 } } })
  })

  it('resumes Bridgehead after a failed result save, then claims once and clears the mission on return', () => {
    const profile = accepted(COMMANDER_BRIDGEHEAD_ID, 'roman', true, 'b'), mission = profile.activeMission!
    profile.commanderMeleeGranted = true
    Object.assign(profile.personalSquad!.members[0], { characterFaction: 'roman', characterTier: 2,
      recruitmentRole: 'swordsman', originalHirePrice: 50 })
    mission.personalSquad!.sceneKey = `bridge:${mission.id}`
    mission.personalSquad!.state = 'ACTIVE'
    mission.personalSquad!.members['personal:hr-1'] = { status: 'deployed', hp: 17, order: 'formation',
      position: { x: -5, z: -100, yaw: 0 },
      formation: { commandId: 8, position: { x: 4, z: -45, yaw: 0 }, reached: false, arrivalOrder: 'defend' } }
    const expectedPersonalSquad = structuredClone(mission.personalSquad!)
    const playerStats = { damageDealt: 0, damageTaken: 10, kills: 0, structureDamage: 0,
      structuresDestroyed: 0, gateBreaches: 0, survived: false }
    const stats = { player: playerStats, squads: [],
      meritPlayer: { damageDealt: 80, damageTaken: 10, kills: 2, structureDamage: 0,
        structuresDestroyed: 0, gateBreaches: 0, survived: false } }
    mission.bridgeDeployment = { phase: 'assault', preparationRemainingSeconds: 0 }
    mission.commanderMission!.deploymentComplete = true
    mission.deadTargetActorIds = [...mission.targetActorIds]
    mission.bridgeBattle = { ready: true, player: { hp: 100, stamina: 70, dead: false,
      position: { x: 0, y: 1, z: -90, yaw: 0 }, ammo: 5, shieldImpact: 2 },
      playerStats: { ...playerStats }, actors: Object.fromEntries([
        ...mission.friendlyActorIds.map(id => [id, { status: 'deployed' }]),
        ...mission.targetActorIds.map(id => [id, { status: 'dead' }]),
      ]) }
    expect(mission.result).toBeUndefined()
    expect(profile.claimedBattleIds).not.toContain(mission.id)
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage)
    // Seed the current persisted identities/receipts so loadChecked has no migration write to consume the failure.
    storage.setItem(CAREER_STORAGE_KEY, JSON.stringify(profile))
    const unclaimedBytes = storage.getItem(CAREER_STORAGE_KEY)!
    const setItem = storage.setItem.bind(storage)
    let rejectNextSettlementWrite = true, storageWriteAttempts = 0
    let rejectedWrite: string | undefined
    storage.setItem = (key, value) => {
      if (key === CAREER_STORAGE_KEY) {
        storageWriteAttempts++
        if (rejectNextSettlementWrite) {
          rejectNextSettlementWrite = false
          rejectedWrite = value
          throw new Error('Injected Bridgehead settlement write failure')
        }
      }
      setItem(key, value)
    }
    expect(commitCareerBridgeBattleResult(store, mission.id, stats)).toBeNull()
    expect(storageWriteAttempts).toBe(1)
    expect(rejectedWrite).toContain('"claimed":true')
    expect(rejectedWrite).toContain('"totalMerit":20100')
    expect(storage.getItem(CAREER_STORAGE_KEY)).toBe(unclaimedBytes)
    expect(recoverClaimedCareerBridgeBattle(store.load()!, store)).toBe('resume')
    expect(storageWriteAttempts).toBe(1)
    const claimed = commitCareerBridgeBattleResult(store, mission.id, stats)!
    expect(storageWriteAttempts).toBe(2)
    expect(claimed.profile.activeMission!.result!.merit.total).toBe(100)
    expect(claimed.profile.careerMissionCompletionsByTier?.[5]).toBe(1)
    expect(claimed.profile.totalMerit).toBe(20_100)
    const reloadedClaim = store.load()!
    expect(reloadedClaim.totalMerit).toBe(claimed.profile.totalMerit)
    expect(reloadedClaim.activeMission!.result!.merit.total).toBe(100)
    const restoredPersonalSquad = reloadedClaim.activeMission!.personalSquad
    expect(restoredPersonalSquad).toBeDefined()
    expect(restoredPersonalSquad).toEqual(expectedPersonalSquad)
    expect(reloadedClaim.careerMissionCompletionsByTier?.[5]).toBe(1)
    expect(reloadedClaim.claimedBattleIds.filter(id => id === mission.id)).toHaveLength(1)

    const duplicate = commitCareerBridgeBattleResult(store, mission.id, stats)
    expect(duplicate).toMatchObject({ alreadyClaimed: true, meritAwarded: 0 })
    expect(store.load()!.totalMerit).toBe(20_100)
    expect(store.load()!.careerMissionCompletionsByTier?.[5]).toBe(1)

    expect(recoverClaimedCareerBridgeBattle(store.load()!, store)).toBe('return-to-town')
    expect(store.load()!.activeMission).toBeUndefined()
    expect(store.load()!.careerMissionCompletionsByTier?.[5]).toBe(1)
  })
})

describe('Commander VI Six Feline Cavalry', () => {
  const effectiveDamage = (targetId: string, appliedDamage = 25): CombatEvent => ({
    type: 'damage_applied',
    source: source(),
    target: { targetId, targetType: 'npc', name: targetId, allegiance: Faction.ENEMY, characterFaction: 'viking' },
    method: 'projectile',
    requestedDamage: appliedDamage,
    appliedDamage,
  })

  it('charges once only on effective vanguard damage and preserves vanguard/charge state through save-load without audio-side replay state', () => {
    const profile = accepted(COMMANDER_FELINE_CAVALRY_ID), mission = profile.activeMission!
    const vanguardId = mission.commanderMission!.felineVanguardActorId!
    const otherEnemy = mission.targetActorIds.find(id => id !== vanguardId)!

    expect(shouldTriggerFelineVanguardCharge(mission, effectiveDamage(otherEnemy))).toBe(false)
    expect(shouldTriggerFelineVanguardCharge(mission, effectiveDamage(vanguardId, 0))).toBe(false)
    const lethal = effectiveDamage(vanguardId, 9_999)
    expect(shouldTriggerFelineVanguardCharge(mission, lethal)).toBe(true)
    expect(markFelineVanguardCharge(mission, lethal)).toBe(true)
    expect(mission.commanderMission!.felineChargeTriggered).toBe(true)
    expect(markFelineVanguardCharge(mission, effectiveDamage(vanguardId, 1))).toBe(false)

    const zeroStats = { damageDealt: 0, damageTaken: 0, kills: 0, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0 }
    mission.felineBattle = {
      ready: true,
      player: { hp: 100, stamina: 100, dead: false, position: { x: 0, z: -150, yaw: 0 }, ammo: 20, shieldImpact: 0 },
      playerStats: zeroStats,
      actors: Object.fromEntries([...mission.friendlyActorIds, ...mission.targetActorIds].map(id => [id, { status: 'reserve' }])),
    }
    const store = new CareerProfileStore(new MemoryStorage())
    expect(store.save(profile)).toBe(true)
    const loaded = store.load()!, restored = loaded.activeMission!
    expect(restored.commanderMission?.felineVanguardActorId).toBe(vanguardId)
    expect(restored.commanderMission?.felineChargeTriggered).toBe(true)
    expect(restored.felineBattle?.ready).toBe(true)
    const acceptedIds = [...mission.friendlyActorIds, ...mission.targetActorIds].sort()
    expect(Object.keys(restored.felineBattle!.actors).sort()).toEqual(acceptedIds)
    expect(createCareerFelineSpawnPlan(loaded).npcSpecs.map(spec => spec.actorId).sort()).toEqual(acceptedIds)
    expect(felineInitialTacticalOrder(Faction.ENEMY, restored.commanderMission?.felineChargeTriggered === true)).toBe('charge')
    expect(shouldTriggerFelineVanguardCharge(restored, effectiveDamage(vanguardId, 50))).toBe(false)

    const victoryStats = { ...zeroStats, survived: true }
    const victory = claimCareerMission(loaded, restored.id, 'victory', victoryStats)
    expect(victory.profile.activeMission?.result?.outcome).toBe('victory')
    expect(clearCareerMission(victory.profile, restored.id).activeMission).toBeUndefined()
    const failure = claimCareerMission(loaded, restored.id, 'failure', { ...zeroStats, survived: false })
    expect(failure.profile.activeMission?.result?.outcome).toBe('failure')
  })

  it('rides the Commander and the reserve cavalry into a fresh four-gate battle on their own mount, every other squad on foot', () => {
    const ride = (profile: CareerProfile, squad?: number, saved = false) => {
      const next = structuredClone(profile)
      next.inventory!.quantities.horse = 1; next.ownedMounts = ['horse']; next.selectedMountId = 'horse'
      const state = next.activeMission!.fourGateDefense!
      if (squad === undefined) delete state.assignedSquadId; else state.assignedSquadId = squad
      if (!saved) delete state.player
      return fourGateEntryMount(next)
    }
    const commander = createFourGateDefenseProfile('PREPARING')
    expect(ride(commander)).toBe('horse')
    expect(ride(commander, FOUR_GATE_RESERVE_SQUAD)).toBe('horse')
    expect(ride(commander, FOUR_GATE_HALL_SQUAD)).toBeUndefined()
    expect(ride(commander, undefined, true)).toBeUndefined()
  })

  it('persists tiered four-gate assignments with rank-scoped squad rules, mount gating, fail-closed parsing, and separate tier victory tracking', () => {
    const withRank = (rank: 'soldier' | 'veteran' | 'captain'): CareerProfile => {
      const profile = createCareerProfile('roman')
      Object.assign(profile, careerRankFixture('roman', rank))
      profile.totalMerit = CAREER_RANK_THRESHOLDS[rank]; profile.availableMerit = CAREER_RANK_THRESHOLDS[rank]
      return profile
    }
    const soldier = withRank('soldier')
    expect(acceptTieredFourGateDefenseMission(soldier, SOLDIER_FOUR_GATE_DEFENSE_ID, 1)).toBeNull()
    const soldierAccepted = acceptTieredFourGateDefenseMission(soldier, SOLDIER_FOUR_GATE_DEFENSE_ID, 4, 'test:soldier-fg')!
    expect(soldierAccepted.activeMission?.officialSquad).toBeUndefined()
    expect(soldierAccepted.activeMission?.personalSquad).toBeUndefined()
    expect(soldierAccepted.activeMission?.fourGateDefense?.assignedSquadId).toBe(4)
    expect(soldierAccepted.activeMission?.fourGateDefense?.preparationRemainingSeconds).toBe(30)
    expect(parseCareerProfile(JSON.parse(JSON.stringify(soldierAccepted)))?.activeMission?.fourGateDefense?.assignedSquadId).toBe(4)

    // Forged officialSquad on a Soldier siege save must be rejected fail-closed.
    const forgedSoldier = JSON.parse(JSON.stringify(soldierAccepted))
    forgedSoldier.activeMission.officialSquad = {
      type: 'mission-official', missionId: 'test:soldier-fg', townFaction: 'roman', squadId: 1,
      actorIds: soldierAccepted.activeMission!.friendlyActorIds.slice(0, 5),
      contribution: { damageDealt: 0, damageTaken: 0, kills: 0, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0 },
    }
    expect(parseCareerProfile(forgedSoldier)).toBeNull()

    const veteran = withRank('veteran')
    expect(acceptTieredFourGateDefenseMission(veteran, VETERAN_FOUR_GATE_DEFENSE_ID, 4)).toBeNull()
    expect(acceptTieredFourGateDefenseMission(veteran, VETERAN_FOUR_GATE_DEFENSE_ID, FOUR_GATE_RESERVE_SQUAD)).toBeNull()
    veteran.inventory!.quantities.horse = 1
    veteran.ownedMounts = ['horse']
    const veteranAccepted = acceptTieredFourGateDefenseMission(veteran, VETERAN_FOUR_GATE_DEFENSE_ID, FOUR_GATE_RESERVE_SQUAD, 'test:vet-fg')!
    expect(parseCareerProfile(JSON.parse(JSON.stringify(veteranAccepted)))?.activeMission?.fourGateDefense?.assignedSquadId).toBe(FOUR_GATE_RESERVE_SQUAD)

    const captain = withRank('captain')
    captain.personalSquad = personalSquadFixture(captain, [{ id: 'personal:hr-1', type: 'soldier' }])
    const captainAccepted = acceptTieredFourGateDefenseMission(captain, CAPTAIN_FOUR_GATE_DEFENSE_ID, 5, 'test:cap-fg')!
    expect(captainAccepted.activeMission?.officialSquad?.commandRank).toBeUndefined()
    expect(captainAccepted.activeMission?.officialSquad?.actorIds).toHaveLength(50)
    expect(captainAccepted.activeMission?.officialSquad?.commandedSquadIds).toEqual([])
    expect(captainAccepted.activeMission?.personalSquad?.memberIds).toEqual(['personal:hr-1'])
    expect(parseCareerProfile(JSON.parse(JSON.stringify(captainAccepted)))?.activeMission?.fourGateDefense?.preparationRemainingSeconds).toBe(60)

    const stats = { damageDealt: 200, damageTaken: 10, kills: 3, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0, survived: true }
    const claimed = claimCareerMission(captainAccepted, 'test:cap-fg', 'victory', stats).profile
    expect(claimed.careerMissionCompletionsByTier?.[4]).toBe(1)
    expect(claimed.careerMissionCompletionsByTier?.[5] ?? 0).toBe(0)
    expect(commanderRetirementEligibility(claimed).fourGateDefenseCompleted).toBe(false)
  })

  it('decouples Soldier, Veteran, and Captain four-gate objectives from battle win/loss and persists separate objective merit', () => {
    const soldier = createCareerProfile('roman')
    Object.assign(soldier, careerRankFixture('roman', 'soldier'))
    soldier.totalMerit = CAREER_RANK_THRESHOLDS.soldier; soldier.availableMerit = CAREER_RANK_THRESHOLDS.soldier
    const soldierAccepted = acceptTieredFourGateDefenseMission(soldier, SOLDIER_FOUR_GATE_DEFENSE_ID, 4, 'test:soldier-obj')!
    soldierAccepted.activeMission!.fourGateDefense!.objectiveProgress = { arrowHits: 10, cavalryKills: 0 }
    expect(parseCareerProfile(JSON.parse(JSON.stringify(soldierAccepted)))?.activeMission?.fourGateDefense?.objectiveProgress).toEqual({ arrowHits: 10, cavalryKills: 0 })

    // Siege defeat still grants the independent objective bonus when the Soldier objective is met.
    const lowStats = { damageDealt: 100, damageTaken: 50, kills: 0, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0, survived: false }
    const defeatWithObj = claimCareerMission(soldierAccepted, 'test:soldier-obj', 'failure', lowStats)
    const soldierBonus = TIERED_FOUR_GATE_OBJECTIVES[SOLDIER_FOUR_GATE_DEFENSE_ID].bonusMerit
    expect(defeatWithObj.profile.activeMission?.result?.outcome).toBe('failure')
    expect(defeatWithObj.profile.activeMission?.result?.objective).toMatchObject({ achieved: true, merit: soldierBonus })
    expect(defeatWithObj.profile.activeMission?.result?.merit.objective).toBe(soldierBonus)
    expect(defeatWithObj.profile.activeMission?.result?.merit.total).toBeGreaterThanOrEqual(soldierBonus)

    // Siege victory without meeting Veteran objective still wins the siege with 0 objective bonus.
    const veteran = createCareerProfile('roman')
    Object.assign(veteran, careerRankFixture('roman', 'veteran'))
    veteran.totalMerit = CAREER_RANK_THRESHOLDS.veteran; veteran.availableMerit = CAREER_RANK_THRESHOLDS.veteran
    const veteranAccepted = acceptTieredFourGateDefenseMission(veteran, VETERAN_FOUR_GATE_DEFENSE_ID, 1, 'test:vet-obj')!
    veteranAccepted.activeMission!.fourGateDefense!.objectiveProgress = { arrowHits: 19, cavalryKills: 0 }
    const vetWinNoObj = claimCareerMission(veteranAccepted, 'test:vet-obj', 'victory', { ...lowStats, damageDealt: 1499, kills: 4, survived: true })
    expect(vetWinNoObj.profile.activeMission?.result?.outcome).toBe('victory')
    expect(vetWinNoObj.profile.activeMission?.result?.objective).toMatchObject({ achieved: false, merit: 0 })
    expect(evaluateFourGateObjective(VETERAN_FOUR_GATE_DEFENSE_ID, { arrowHits: 20, cavalryKills: 0 }, { damageDealt: 0, kills: 0 })?.achieved).toBe(true)

    // Captain objective uses combined command stats (player + commanded squad + personal squad) and cavalry kills.
    const captain = createCareerProfile('roman')
    Object.assign(captain, careerRankFixture('roman', 'captain'))
    captain.totalMerit = CAREER_RANK_THRESHOLDS.captain; captain.availableMerit = CAREER_RANK_THRESHOLDS.captain
    const captainAccepted = acceptTieredFourGateDefenseMission(captain, CAPTAIN_FOUR_GATE_DEFENSE_ID, 5, 'test:cap-obj')!
    captainAccepted.activeMission!.fourGateDefense!.objectiveProgress = { arrowHits: 0, cavalryKills: 20 }
    const capClaim = claimCareerMission(captainAccepted, 'test:cap-obj', 'failure', lowStats, { ...lowStats, kills: 12, damageDealt: 5_000 })
    const capBonus = TIERED_FOUR_GATE_OBJECTIVES[CAPTAIN_FOUR_GATE_DEFENSE_ID].bonusMerit
    expect(capClaim.profile.activeMission?.result?.objective).toMatchObject({ achieved: true, merit: capBonus })
    expect(evaluateFourGateObjective(CAPTAIN_FOUR_GATE_DEFENSE_ID, { arrowHits: 0, cavalryKills: 0 }, { damageDealt: 0, kills: 0 }, { damageDealt: 30_000, kills: 10 })?.achieved).toBe(true)
    expect(evaluateFourGateObjective(CAPTAIN_FOUR_GATE_DEFENSE_ID, { arrowHits: 0, cavalryKills: 19 }, { damageDealt: 0, kills: 0 }, { damageDealt: 29_999, kills: 49 })?.achieved).toBe(false)
  })

  it('allows Soldier, Veteran, and Captain to join or lead the town-center hall squad with save round-trip and HUD labeling', () => {
    const withRank = (rank: 'soldier' | 'veteran' | 'captain'): CareerProfile => {
      const profile = createCareerProfile('roman')
      Object.assign(profile, careerRankFixture('roman', rank))
      profile.totalMerit = CAREER_RANK_THRESHOLDS[rank]; profile.availableMerit = CAREER_RANK_THRESHOLDS[rank]
      return profile
    }
    const soldierHall = acceptTieredFourGateDefenseMission(withRank('soldier'), SOLDIER_FOUR_GATE_DEFENSE_ID, FOUR_GATE_HALL_SQUAD, 'test:soldier-hall')!
    expect(parseCareerProfile(JSON.parse(JSON.stringify(soldierHall)))?.activeMission?.fourGateDefense?.assignedSquadId).toBe(FOUR_GATE_HALL_SQUAD)

    const veteranHall = acceptTieredFourGateDefenseMission(withRank('veteran'), VETERAN_FOUR_GATE_DEFENSE_ID, FOUR_GATE_HALL_SQUAD, 'test:vet-hall')!
    expect(parseCareerProfile(JSON.parse(JSON.stringify(veteranHall)))?.activeMission?.fourGateDefense?.assignedSquadId).toBe(FOUR_GATE_HALL_SQUAD)

    const captainHall = acceptTieredFourGateDefenseMission(withRank('captain'), CAPTAIN_FOUR_GATE_DEFENSE_ID, FOUR_GATE_HALL_SQUAD, 'test:cap-hall')!
    const parsedCaptain = parseCareerProfile(JSON.parse(JSON.stringify(captainHall)))!
    const authority = parsedCaptain.activeMission!.officialSquad!
    const hallTrooperId = authority.actorIds.find(id => id.includes(':hall:sword:'))!
    expect(hallTrooperId).toBeTruthy()
    expect(officialCommandHudLabel(authority, parsedCaptain.activeMission!.fourGateDefense?.assignedSquadId)).toBe('城鎮中心守軍')
    expect(officialCommandIsPlayerControlled(authority, hallTrooperId)).toBe(false)
    expect(officialCommandIsPlayerControlled({ ...authority, commandedSquadIds: [1] }, hallTrooperId)).toBe(true)
  })

})
