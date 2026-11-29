import { personalSquadFixture } from '../helpers/personalSquadFixture'
import { careerRankFixture } from '../helpers/careerRankFixture'
import { MountArmor } from '../../src/combat/MountArmor'
import { CareerMountController } from '../../src/career/CareerMountController'
import { careerCheckpointPlayer } from '../helpers/careerCheckpointPlayer'
import { createDefaultSkillState } from '../../src/rpg/SkillManager'
import type { TownActorSpec } from '../../src/town/TownRules'
import { commitTownProfile, type TownProfileCommitRuntime, type TownProfileChange } from '../../src/town/TownProfileCommit'
import { COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS as survivalSeconds } from '../../src/career/CommanderFourGateDefenseState'
import { Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { createCaptainPatrolCommandMission } from '../../src/career/CaptainMissionCatalog'
import { createActiveCareerMission, type ActiveCareerMission } from '../../src/career/CareerMissionState'
import { snapshotPersonalMission } from '../../src/career/CareerPersonalSquadMission'
import { claimCareerMission, cloneCareerProfile, createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { CAREER_STORAGE_KEY, CareerProfileStore } from '../../src/career/CareerProfileStore'
import { TownMissionSettlement } from '../../src/town/TownMissionSettlement'
import { NPC } from '../../src/world/NPC'
import { createCareerDuelMission } from '../../src/career/CareerDuelState'
import { standingPlayerY } from '../../src/player/PlayerFootBody'
import { MemoryStorage } from '../helpers/memoryStorage'
import { townRosterIdentity } from '../../src/town/TownRules'
import { emptyPersonalContribution } from '../../src/combat/CommandMerit'
import { createFourGateDefenseProfile } from '../helpers/commanderFourGateDefenseFixture'
import { COMMANDER_FOUR_GATE_DEFENSE_ENEMIES, COMMANDER_FOUR_GATE_DEFENSE_ID } from '../../src/career/CommanderFourGateDefenseRoster'
import { TOWN_COMMANDER_ID, townCommanderSpec } from '../../src/town/TownCommanderIdentity'

import { acceptCommanderMission, COMMANDER_FELINE_CAVALRY_ID, FELINE_ENEMY_TOTAL, FELINE_FRIENDLY_TOTAL } from '../../src/career/CommanderMissionCatalog'

/** Casualty input for settlement; no controller, combat, or result transition is simulated. */
function fourGateCasualties(mission: ActiveCareerMission, ids: readonly string[]): void {
  mission.deadTargetActorIds = [...ids]
  if (ids.length === mission.targetActorIds.length) mission.fourGateDefense!.victoryReason = 'elimination'
  for (const id of ids) {
    const actor = mission.fourGateDefense!.actors[id]
    actor.status = 'dead'; actor.hp = 0
    if (actor.mount) actor.mount.mounted = false
    const ground = mission.fourGateDefense!.siege!.actors[id]
    if (ground) { ground.status = 'dead'; ground.hp = 0; if (ground.mount) ground.mount.mounted = false }
  }
}

/** Save/controller boundaries only. Position and yaw are data, never an Object3D or scene tree. */
function fixture(kind: 'bandit' | 'captain-patrol-command' | 'commander-four-gate-defense' | 'veteran-field' | 'duel' = 'bandit', completed = false) {
  const events: string[] = []
  let profile = kind === 'commander-four-gate-defense' ? createFourGateDefenseProfile('ATTACKING') : createCareerProfile('roman')
  if (kind === 'captain-patrol-command') Object.assign(profile, { rank: 'captain' as const, t4Specialization: 'paladin' as const, unlockedT4Classes: ['paladin' as const], totalMerit: 5000, availableMerit: 5000 })
  if (kind !== 'commander-four-gate-defense') profile.activeMission = kind === 'captain-patrol-command'
    ? createCaptainPatrolCommandMission(profile, ['patrol:captain'], 'settlement')
    : kind === 'duel' ? createCareerDuelMission(profile, 'roman_archer', 1, 'resident', 'captain', 'settlement')!
    : { ...createActiveCareerMission('recruit-bandits-01', 0, 1, 0, 'settlement'), kind }
  const stats = { damageDealt: 200, damageTaken: 100, kills: 2, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0, survived: false }
  if (completed) {
    if (kind === 'commander-four-gate-defense') fourGateCasualties(profile.activeMission!, profile.activeMission!.targetActorIds)
    profile = claimCareerMission(profile, profile.activeMission!.id, 'victory', stats).profile
    profile.activeMission!.phase = 'RETURNING'
  }
  const storage = new MemoryStorage(), store = new CareerProfileStore(storage)
  // The large formal input is already supplied by the persistence fixture. Seed
  // bytes directly; settlement's actual save/retry and final reload own validation.
  if (kind === 'commander-four-gate-defense') storage.setItem(CAREER_STORAGE_KEY, JSON.stringify(profile))
  else expect(store.save(profile)).toBe(true)
  const residentState = { dead: true, group: { position: new Vector3(9, 0, 9), rotation: { y: 0 } },
    dismountFromMount: vi.fn(), restoreCombatLoadout: vi.fn(),
    restoreForTown: vi.fn((_destination?: Parameters<NPC['restoreForTown']>[0]) => { residentState.dead = false; events.push('restore') }), mountVehicle: vi.fn() }
  const resident: { spec: TownActorSpec; npc: NPC; cycle: number; walkTime: number } = { spec: { id: 'resident', role: 'melee_infantry' as const, duty: 'training' as const, mounted: false, training: true, assaultObjective: false, tier: 3 as const, index: 0, x: 2, z: 3, yaw: .5 },
    npc: residentState as unknown as NPC, cycle: 3, walkTime: 2 }
  const field = { friendlies: [resident.npc], snapshot: vi.fn(() => ({ player: stats, squads: [] })), cleanupMission: vi.fn(() => events.push('cleanup')) }
  const duel = { actors: kind === 'duel' ? [resident.npc] : [], snapshot: vi.fn(() => ({ player: stats, squads: [] })), cleanupMission: vi.fn() }
  const defense = { active: kind === 'commander-four-gate-defense' ? profile.activeMission : undefined,
    snapshot: vi.fn(() => ({ player: stats, squads: [] })), snapshotActiveMission: vi.fn((): ActiveCareerMission | undefined => undefined),
    civilianSurvived: 2, civilianDeaths: 1, cleanupMission: vi.fn(() => events.push('defense-cleanup')), ceaseAssaultAirSupport: vi.fn() }
  const patrol = { actors: [resident.npc], statsSnapshot: { player: stats, squads: [] }, release: vi.fn(() => events.push('release')) }
  const player = { ...careerCheckpointPlayer(), maxHp: 437,
    fallSnapshot: undefined as { active: boolean; highestFeetY: number; velocity: { x: number; y: number; z: number } } | undefined,
    setHp: vi.fn((hp: number) => { player.hp = hp }), group: { position: new Vector3(50, 80, 70), rotation: { y: 0 } },
    standOn: vi.fn((x: number, floorY: number, z: number) => { player.group.position.set(x, standingPlayerY(floorY), z) }), resetForScene: vi.fn((x: number, y: number, z: number) => {
    expect(store.load()!.playerAerialState).toBeUndefined()
    player.group.position.set(x, y, z); player.hp = player.maxHp; player.dead = false; player.isFalling = false; events.push('reset')
  }) }
  const town = { residents: [resident], player, cat: { restoreForTown: vi.fn(), catVisual: null },
    world: { obstacles: [], restoreTownDamage: vi.fn(() => events.push('repair')) }, navigation: { sync: vi.fn(() => { events.push('navigation'); return true }) },
    preservesResident: vi.fn(() => false), inventory: { sheathAll: vi.fn() }, releaseExternalThreat: vi.fn(), beginPatrolMissionReturn: vi.fn(() => events.push('native-return')),
    clearCombatShots: vi.fn(), restPlayer: vi.fn(), restart: vi.fn(), returnPersonalSquad: vi.fn() }
  const runtime: TownProfileCommitRuntime = {
    get profile() { return profile }, set profile(next) { profile = next },
    store: { save(next) { events.push('save'); return store.save(next) } },
    player: player as unknown as NonNullable<TownProfileCommitRuntime['player']>,
    get skills() { return { skillState: profile.skills ?? createDefaultSkillState() } },
    residents: [resident], world: { faction: profile.faction }, sceneContext: { missionOnlyResidents: false },
    garrisonRestored: false, restoringAerialState: false, residentReturnPending: false,
    townRefitOnReturn: false, careerSaveFailures: 0, careerSkillsDirty: false, notice: '',
    clearCareerSkillSaveTimer() {}, unavailableTownCavalryActorIds: () => new Set(),
    captureRetirementResources() {}, applyRetirementDeparture() {},
    synchronizeEaglePatrolPolicy() {}, synchronizeCommandActors() {}, cancelCareerAudio() {},
  }
  const commit = vi.fn((next: CareerProfile, change?: TownProfileChange) => commitTownProfile(runtime, next, change))
  // The concrete controller requires the full render-facing Player.group type; only position/yaw is consumed here.
  const settlement = new TownMissionSettlement({ read: () => profile, commit }, { field, duel, defense, patrol },
    town as unknown as ConstructorParameters<typeof TownMissionSettlement>[2])
  return { settlement, field, defense, patrol, town, player, resident, residentState, storage, store, events, commit, stats, runtime,
    read: () => profile, reload: () => { profile = store.load()! }, publish: (next: CareerProfile) => { profile = next } }
}

function raceHealth(hp: number): NonNullable<CareerProfile['racePlayerState']> {
  return { actorId: 'player', mountId: 'horse', hp, dead: false, stamina: 31, mountHp: 43, mounted: false,
    checkpoint: 0, position: { x: 4, y: 1, z: 5, yaw: .3 }, mountPosition: { x: 6, y: 0, z: 7, yaw: .4 } }
}

describe('Town mission settlement transactions', () => {
  it('accepts Commander VI through the real town save with thirty private HR soldiers joining the mission', () => {
    const h = fixture()
    Object.assign(h.player.shield, { reset: vi.fn() })
    const peaceful = cloneCareerProfile(h.read())
    delete peaceful.activeMission
    Object.assign(peaceful, careerRankFixture(peaceful.faction, 'commander'));
    peaceful.totalMerit = 20_000
    peaceful.availableMerit = 20_000
    peaceful.personalSquad = personalSquadFixture(peaceful, Array.from({ length: 30 }, (_, index) => ({
      id: `personal:hr-${index + 1}`, type: 'soldier' as const,
    })))
    expect(h.store.save(peaceful)).toBe(true)
    h.publish(peaceful)

    const next = acceptCommanderMission(peaceful, COMMANDER_FELINE_CAVALRY_ID, 'test:town-feline')!
    expect(next.activeMission?.personalSquad?.memberIds).toHaveLength(30)
    expect(h.commit(next)).toBe(true)

    const stored = h.store.loadChecked().profile!
    expect(stored.activeMission?.templateId).toBe(COMMANDER_FELINE_CAVALRY_ID)
    expect(stored.activeMission?.friendlyActorIds).toHaveLength(FELINE_FRIENDLY_TOTAL)
    expect(stored.activeMission?.targetActorIds).toHaveLength(FELINE_ENEMY_TOTAL)
    expect(stored.activeMission?.personalSquad?.memberIds).toEqual(peaceful.personalSquad.members.map(member => member.id))
    expect(stored.activeMission?.personalSquad?.sceneKey).toBe('town-home')
    expect(stored.personalSquad?.members.map(member => member.id)).toEqual(peaceful.personalSquad.members.map(member => member.id))
    expect(stored.personalSquad?.members).toHaveLength(30)
  })

  it('saves the accepted native body before a field transition and publishes nothing on a rejected write', () => {
    const h = fixture()
    const peaceful = cloneCareerProfile(h.read()); delete peaceful.activeMission
    expect(h.store.save(peaceful)).toBe(true); h.publish(peaceful)
    Object.assign(h.player.shield, { reset: vi.fn() })
    Object.assign(h.residentState, { dead: false, hp: 37, characterIdentity: { characterFaction: 'roman', characterTier: 2 } })
    const next = { ...peaceful, activeMission: { ...createActiveCareerMission('recruit-bandits-01', 0, 1, 0, 'accept-native'),
      friendlyActorIds: ['resident'] } }
    vi.spyOn(h.runtime.store, 'save').mockReturnValueOnce(false)
    expect(h.commit(next)).toBe(false)
    expect(h.read().activeMission).toBeUndefined()
    expect(next.activeMission).not.toHaveProperty('borrowedActorIdentities')
    expect(h.commit(next)).toBe(true)
    expect(h.store.load()!.activeMission!.borrowedActorIdentities).toEqual({ resident: { characterFaction: 'roman', characterTier: 2 } })
  })

  it('saves a fresh Commander defense at full strength instead of the live Town wounds and casualties', () => {
    const h = fixture()
    const peaceful = cloneCareerProfile(h.read()); delete peaceful.activeMission
    Object.assign(peaceful, careerRankFixture(peaceful.faction, 'commander'), { totalMerit: 20000, availableMerit: 20000 })
    expect(h.store.save(peaceful)).toBe(true); h.publish(peaceful)
    h.resident.spec = townCommanderSpec({ x: 2, z: 3, yaw: .5 })
    // The native Commander died in Town; the player is wounded and the owned horse is spent.
    Object.assign(h.residentState, { dead: true, hp: 0, maxHp: 900, combatPosition: new Vector3(2, 0, 3), combatAmmo: 3,
      shield: { shieldImpactRemaining: 2, reset: vi.fn() } })
    Object.assign(h.player, { hp: 12, staminaValue: 4 }); Object.assign(h.player.shield, { reset: vi.fn() })
    h.runtime.careerMounts = { checkpoint: () => ({ activeMountId: 'horse', hp: { horse: 3 }, unavailable: ['corgi'] }) }
    const next = acceptCommanderMission(peaceful, COMMANDER_FOUR_GATE_DEFENSE_ID, 'fresh-defense')!

    expect(h.commit(next)).toBe(true)
    const saved = h.store.load()!.activeMission!
    expect(saved.friendlyActorIds).toContain(TOWN_COMMANDER_ID)
    expect(saved.deadFriendlyActorIds ?? []).toEqual([])
    expect(saved.actorHealth).toBeUndefined()
    expect(saved.officialSquad?.members).toBeUndefined()
    expect(saved.playerHp).toBeUndefined()
    expect(saved.playerStamina).toBeUndefined()
    expect(saved.mountState).toEqual({ activeMountId: 'horse', hp: {}, unavailable: [] })
  })


  function commanderVHomeReturnFixture() {
    const h = fixture('commander-four-gate-defense', true), profile = h.read()
    Object.assign(profile, careerRankFixture(profile.faction, 'commander')); profile.totalMerit = 20000
    profile.racePlayerState = raceHealth(23)
    profile.personalSquad = personalSquadFixture(profile, [{ id: 'personal:dead', type: 'soldier' }])
    profile.activeMission!.personalSquad = snapshotPersonalMission(profile)!
    profile.activeMission!.personalSquad!.members['personal:dead'] = { status: 'dead', hp: 0 }
    const civilians = townRosterIdentity().filter(spec => spec.role === 'civilian' || spec.role === 'merchant').map(spec => spec.id)
    profile.civilianCommandSquad = { type: 'civilian-command', squadId: 'civilians', townFaction: 'roman', sceneKey: 'town:roman',
      missionId: profile.activeMission!.id, actorIds: civilians,
      owners: Object.fromEntries(civilians.map(id => [id, 'player' as const])),
      members: Object.fromEntries(civilians.map(id => [id, { status: 'dead' as const, hp: 0 }])) }
    const services = ['commander', 'hr-officer', 'eagle-trainer', 'captain', 'horse-vendor']
    profile.townCommandSquad = { type: 'town-command', townFaction: 'roman', sceneKey: 'town-home', squadId: 1,
      commandRank: 'commander', actorIds: ['resident', ...services], squads: [{ squadId: 1, actorIds: ['resident', ...services] }],
      commandedActorIds: [...services], nativeReturnStates: { resident: 'REFIT' }, state: 'FOLLOWING', authorized: true,
      contribution: emptyPersonalContribution(), members: Object.fromEntries(['resident', ...services].map(id => [id,
        { status: 'dead' as const, hp: 0, position: { x: 500, z: 500, yaw: 1 } }])) }
    profile.townEagleGarrisons = { roman: { version: 1, sceneKey: 'town:roman', pairs: [] } }
    profile.mountArmor = { 'armored-horse': 0, 'snow-leopard': 0 }
    h.town.preservesResident.mockReturnValue(true)
    h.storage.setItem(CAREER_STORAGE_KEY, JSON.stringify(profile))
    return h
  }

  it('leaves Commander V storage and runtime untouched when the home return save fails', () => {
    const h = commanderVHomeReturnFixture()
    const beforeReturn = h.storage.getItem(CAREER_STORAGE_KEY)
    // The real mount controller is rested only through Town rest; a failed save must not reach it.
    // No scene or Player is created: restInTown only reads the profile and commits through these ports.
    type MountPorts = ConstructorParameters<typeof CareerMountController>
    const mounts = new CareerMountController({} as MountPorts[0], () => h.player as unknown as ReturnType<MountPorts[1]>,
      () => h.read(), next => h.commit(next), () => [], () => [])
    h.town.restPlayer = vi.fn((options?: { persistMount?: boolean }) => mounts.restInTown({ persist: options?.persistMount ?? false }))
    h.storage.writable = false
    expect(h.settlement.returnToTown('direct')).toEqual({ status: 'save-failed', destination: 'restart' })
    expect(h.events).toEqual(['save'])
    expect(h.town.restart).not.toHaveBeenCalled()
    expect(h.town.restPlayer).not.toHaveBeenCalled()
    expect(h.read().mountArmor).toEqual({ 'armored-horse': 0, 'snow-leopard': 0 })
    expect(mounts.checkpoint()?.armorImpact).toEqual({ 'armored-horse': 0, 'snow-leopard': 0 })
    expect(h.storage.getItem(CAREER_STORAGE_KEY)).toBe(beforeReturn)
  })

  it('atomically rebuilds Commander V at home without replaying four-gate checkpoints or rewards', () => {
    const h = commanderVHomeReturnFixture()
    expect(h.settlement.returnToTown('direct').status).toBe('restarted')
    expect(h.events).toEqual(['save', 'defense-cleanup'])
    expect(h.town.restart).toHaveBeenCalledExactlyOnceWith(h.read())
    expect(h.town.restPlayer).toHaveBeenCalledOnce()
    expect(h.town.navigation.sync).not.toHaveBeenCalled()
    h.reload()
    const saved = h.read()
    expect(saved.activeMission).toBeUndefined()
    expect(saved.mountArmor).toBeUndefined()
    const warhorse = new MountArmor('ARMORED_HORSE')
    warhorse.restore(saved.mountArmor?.['armored-horse'])
    expect(warhorse.remaining).toBe(50)
    expect(saved.racePlayerState).toBeUndefined()
    expect(saved.civilianCommandSquad?.actorIds).toHaveLength(21)
    expect(new Set(Object.values(saved.civilianCommandSquad!.owners))).toEqual(new Set(['daily']))
    expect(saved.civilianCommandSquad?.members.merchant).toEqual({ status: 'deployed', order: 'attack' })
    expect(saved.townCommandSquad?.members?.resident).toEqual({ status: 'reserve' })
    for (const id of ['commander', 'hr-officer', 'eagle-trainer', 'captain'])
      expect(saved.townCommandSquad?.members?.[id]).toEqual({ status: 'reserve', order: 'attack' })
    expect(saved.townCommandSquad?.nativeReturnStates).toBeUndefined()
    expect(saved.townCommandSquad?.commandedActorIds).toEqual([])
    expect(saved.townCommandSquad?.state).toBe('TRAINING')
    expect(saved.townEagleGarrisons?.roman).toBeUndefined()
    expect(saved.personalSquadRuntime?.members['personal:dead']).toEqual({ status: 'reserve' })
    expect(h.residentState.restoreForTown).not.toHaveBeenCalled()
    const merit = saved.totalMerit
    const savedBytes = h.storage.getItem(CAREER_STORAGE_KEY)
    expect(h.settlement.returnToTown('direct').status).toBe('ignored')
    expect(h.read().totalMerit).toBe(merit)
    expect(h.storage.getItem(CAREER_STORAGE_KEY)).toBe(savedBytes)
    expect(h.town.beginPatrolMissionReturn).not.toHaveBeenCalled()
  })

  it('atomically captures Commander V final casualties and grants defense merit and Tier 5 completion once after retry', () => {
    const h = fixture('commander-four-gate-defense'), before = h.read(), active = before.activeMission!
    const missionId = active.id, templateId = active.templateId, lastTargetId = active.targetActorIds.find(id => id.endsWith(':lancer:t4:leader'))!
    expect(active.targetActorIds).toHaveLength(COMMANDER_FOUR_GATE_DEFENSE_ENEMIES)
    // The durable frame has every death but one. Only the controller boundary knows the final contact.
    fourGateCasualties(active, active.targetActorIds.filter(id => id !== lastTargetId))
    h.storage.setItem(CAREER_STORAGE_KEY, JSON.stringify(before))
    const savedBefore = h.storage.getItem(CAREER_STORAGE_KEY), latest = structuredClone(active)
    fourGateCasualties(latest, latest.targetActorIds)
    latest.deadCivilianActorIds = [...latest.civilianActorIds!]
    for (const id of latest.deadCivilianActorIds) Object.assign(latest.fourGateDefense!.actors[id], { status: 'dead', hp: 0 })
    h.defense.civilianDeaths = 20; h.defense.civilianSurvived = 0
    latest.fourGateDefense!.actors[lastTargetId].mount!.hp = 22
    latest.fourGateDefense!.player!.hp = 57
    latest.playerHp = 57
    latest.fourGateDefense!.siege!.gates[0].hp = 400
    h.defense.snapshotActiveMission.mockReturnValue(latest)
    Object.assign(h.stats, { structureDamage: 900, structuresDestroyed: 1, gateBreaches: 1, survived: true })
    const beforeMerit = before.totalMerit, beforeAvailable = before.availableMerit
    const beforeTier5 = before.careerMissionCompletionsByTier?.[5] ?? 0
    // Inject the transaction-port rejection here; storage transport failure has
    // its own owner coverage. The successful retry still writes the complete final
    // checkpoint through the real store (whose save parses it); the survival case
    // below owns reloading a four-gate RESULT, so this one reads the durable bytes.
    h.commit.mockImplementationOnce(() => false)
    expect(h.settlement.finish('victory')).toEqual({ status: 'save-failed' })
    expect(h.read()).toBe(before)
    expect(h.read().activeMission!.result).toBeUndefined()
    expect(h.read().activeMission!.deadTargetActorIds).toHaveLength(COMMANDER_FOUR_GATE_DEFENSE_ENEMIES - 1)
    expect(h.read().activeMission!.fourGateDefense!.phase).toBe('ATTACKING')
    expect(h.read().claimedBattleIds).not.toContain(missionId)
    expect(h.storage.getItem(CAREER_STORAGE_KEY)).toBe(savedBefore)
    expect(latest.fourGateDefense!.phase).toBe('ATTACKING')
    expect(h.defense.cleanupMission).not.toHaveBeenCalled()
    expect(h.settlement.finish('victory').status).toBe('saved')
    const savedBytes = h.storage.getItem(CAREER_STORAGE_KEY)!
    const saved = JSON.parse(savedBytes) as CareerProfile, result = saved.activeMission!.result!
    expect(saved.activeMission!.deadTargetActorIds).toHaveLength(COMMANDER_FOUR_GATE_DEFENSE_ENEMIES)
    expect(saved.activeMission!.deadTargetActorIds).toContain(lastTargetId)
    expect(saved.activeMission).toMatchObject({ phase: 'RESULT',
      fourGateDefense: { phase: 'RESULT', attackStarted: true, actors: { [lastTargetId]: { status: 'dead', hp: 0, mount: { hp: 22, mounted: false } } },
        player: { hp: 57 } } })
    expect(saved.activeMission!.fourGateDefense!.siege!.gates[0].hp).toBe(400)
    // Defense: 200 / 20 damage + 2 * 8 kills + 80 victory + 20 survival, no structure/breach bonus.
    expect(result).toMatchObject({ outcome: 'victory', merit: { damage: 10, kills: 16, contribution: 100, total: 126 },
      defense: { civilianSurvived: 0, civilianDeaths: 20 }, stats: { structureDamage: 900, gateBreaches: 1 } })
    expect(saved.totalMerit).toBe(beforeMerit + 126)
    expect(saved.availableMerit).toBe(beforeAvailable + 126)
    expect(saved.careerMissionCompletionsByTier?.[5]).toBe(beforeTier5 + 1)
    expect(saved.completedCareerMissionTemplateIds?.filter(id => id === templateId)).toEqual([templateId])
    expect(saved.claimedBattleIds.filter(id => id === missionId)).toEqual([missionId])
    expect(saved.lifetimeStats).toMatchObject({ battles: 1, victories: 1, deaths: 0 })
    const published = h.read()
    expect(published.claimedBattleIds.filter(id => id === missionId)).toEqual([missionId])
    expect(h.settlement.finish('victory')).toEqual({ status: 'ignored' })
    expect(h.read()).toBe(published)
    expect(h.storage.getItem(CAREER_STORAGE_KEY)).toBe(savedBytes)
    expect(h.defense.snapshotActiveMission).toHaveBeenCalledTimes(2)
    expect(h.commit).toHaveBeenCalledTimes(2)
  })

  it('persists a survival victory at the configured deadline with live enemy air and actual merit once after a rejected commit', () => {
    const h = fixture('commander-four-gate-defense'), before = h.read(), latest = structuredClone(before.activeMission!)
    latest.fourGateDefense!.combatElapsedSeconds = survivalSeconds
    latest.fourGateDefense!.victoryReason = 'survival'
    h.defense.snapshotActiveMission.mockReturnValue(latest)
    Object.assign(h.stats, { damageDealt: 0, kills: 0, survived: true })
    h.commit.mockImplementationOnce(() => false)
    expect(h.settlement.finish('victory')).toEqual({ status: 'save-failed' })
    expect(h.read()).toBe(before)
    expect(h.read().claimedBattleIds).not.toContain(latest.id)
    expect(h.defense.cleanupMission).not.toHaveBeenCalled()
    expect(h.settlement.finish('victory').status).toBe('saved')
    h.reload()
    const saved = h.read(), active = saved.activeMission!
    expect(active.fourGateDefense).toMatchObject({ phase: 'RESULT', combatElapsedSeconds: survivalSeconds, victoryReason: 'survival' })
    expect(active.deadTargetActorIds ?? []).toHaveLength(0)
    expect(active.fourGateDefense!.actors[active.targetActorIds[229]]).toMatchObject({ status: 'deployed' })
    expect(active.result).toMatchObject({ outcome: 'victory', stats: { kills: 0 },
      merit: { damage: 0, kills: 0, contribution: 100, total: 100 } })
    expect(saved.claimedBattleIds.filter(id => id === latest.id)).toEqual([latest.id])
    expect(h.settlement.finish('victory')).toEqual({ status: 'ignored' })
  })

  it('makes completed return the single durable authority for mount armor', () => {
    const h = fixture('commander-four-gate-defense', true)
    h.read().mountArmor = { 'armored-horse': 0 }
    h.read().playerAerialState = {
      sceneKey: 'town-home', hp: 77, dead: false, position: { x: 50, y: 80, z: 70, yaw: 0 },
    }
    h.runtime.townCommand = {
      checkpoint: vi.fn(() => ({ commandedActorIds: ['stale-actor-id'], squads: [] })) as unknown as NonNullable<TownProfileCommitRuntime['townCommand']>['checkpoint'],
      stageRefit: vi.fn(p => p),
      stageMissionHandoff: vi.fn(p => p),
      applySavedState: vi.fn(),
      grant: vi.fn(),
    }
    h.runtime.player = {
      ...h.player,
      hp: 77,
      staminaValue: 10,
      dead: false,
    } as unknown as NonNullable<TownProfileCommitRuntime['player']>

    const careerMounts = new CareerMountController(
      {} as any,
      () => h.player as unknown as any,
      () => h.read(),
      next => h.commit(next),
      () => [],
      () => [],
    )
    expect(careerMounts.checkpoint()?.armorImpact).toEqual({ 'armored-horse': 0 })

    h.town.restPlayer = vi.fn((options?: { persistMount?: boolean }) => {
      careerMounts.restInTown({ persist: options?.persistMount ?? false })
    })

    expect(h.settlement.returnToTown('direct')).toEqual({ status: 'restarted' })
    expect(h.commit).toHaveBeenCalledTimes(1)
    expect(h.town.restPlayer).toHaveBeenCalledOnce()
    expect(h.town.restart).toHaveBeenCalledOnce()

    const saved = h.store.load()!
    expect(saved.mountArmor).toBeUndefined()
    expect(saved.activeMission).toBeUndefined()
    expect(saved.playerAerialState).toBeUndefined()
    expect(saved.townCommandSquad?.commandedActorIds ?? []).not.toContain('stale-actor-id')
    expect(careerMounts.checkpoint()?.armorImpact).toBeUndefined()
    // Save failure on the same Commander V return is owned by the home-return failure case above.
  })
})
