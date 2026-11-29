import { careerRankFixture } from '../helpers/careerRankFixture'
import { Vector3, type Scene } from 'three'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { CareerArenaSession } from '../../src/arena/CareerArenaSession'
import { CareerDuelArenaScene } from '../../src/arena/CareerDuelArenaScene'
import { type UnitPresetId } from '../../src/battle/UnitPresetCatalog'
import { CareerDuelController, selectCareerDuelRoster, type CareerDuelOpponentRequest, type CareerDuelVenue } from '../../src/career/CareerDuelController'
import { createCareerDuelMission, createCareerTutorialDuelMission, isCareerDuelUnlocked, type CareerDuelTier } from '../../src/career/CareerDuelState'
import { claimCareerMission, clearCareerMission, cloneCareerProfile, createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { CareerProfileStore, parseCareerProfile } from '../../src/career/CareerProfileStore'
import type { CombatEvent } from '../../src/combat/CombatAttribution'
import { NavigationWorld } from '../../src/navigation/NavigationWorld'
import type { Player } from '../../src/player/Player'
import { townCommanderSpec } from '../../src/town/TownCommanderIdentity'
import { type TownActorSpec } from '../../src/town/TownRules'
import type { TownWorld } from '../../src/town/TownWorld'
import type { Mount } from '../../src/world/Mount'
import type { NPC } from '../../src/world/NPC'
import { Faction } from '../../src/world/NPC'
import { getTerrainHeight } from '../../src/world/Terrain'
import { MemoryStorage } from '../helpers/memoryStorage'

const stats = { damageDealt: 160, damageTaken: 20, kills: 1, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0, survived: true }

function duel(profile: CareerProfile, presetId: UnitPresetId, tier: CareerDuelTier, id = `${presetId}-${tier}`): CareerProfile {
  const activeMission = createCareerDuelMission(profile, presetId, tier, tier === 5 ? 'commander' : 'soldier-1', 'captain', id)
  expect(activeMission).not.toBeNull()
  return { ...profile, activeMission: activeMission! }
}

function win(profile: CareerProfile, presetId: UnitPresetId, tier: CareerDuelTier, id?: string): CareerProfile {
  const current = duel(profile, presetId, tier, id)
  const claim = claimCareerMission(current, current.activeMission!.id, 'victory', stats)
  return clearCareerMission(claim.profile, current.activeMission!.id)
}

/** A plain-object NPC port: position, health, equipment and order calls only (no 3D actor). */
function makeActor(id: string, x: number, z: number) {
  const position = new Vector3(x, getTerrainHeight(x, z), z)
  const body = { combatantId: id, combatPosition: position, group: { position, rotation: { y: 0 } },
    dead: false, hp: 100, maxHp: 200, characterFaction: 'roman', characterTier: 3, combatAmmo: 30, loadout: {}, target: undefined as Vector3 | undefined,
    duelUnarmed: false, setUnarmedDuel: vi.fn((enabled: boolean) => { body.duelUnarmed = enabled }),
    setDuelHostility: vi.fn(), restoreCombatLoadout: vi.fn(), restoreOrdinaryTier: vi.fn(),
    restoreForTown: vi.fn(), restoreCombatAmmo: vi.fn(),
    applyTemporaryOrdinaryTier: vi.fn(), restoreCombatHealth: vi.fn(), setTacticalOrder: vi.fn(),
    applyTemporaryCombatLoadout: vi.fn(), dismountFromMount: vi.fn(),
    assignFollowTarget: vi.fn(), assignFormationTarget: vi.fn((_id: number, point: Vector3) => { body.target = point.clone() }) }
  return body
}

/** Real controller/checkpoints and navigation; only position/order ports, no 3D actors. */
function travelingDuel(phase: 'ASSEMBLING' | 'MARCHING' | 'RESULT' | 'RETURNING', createOpponent?: (request: CareerDuelOpponentRequest) => NPC | null, venue?: CareerDuelVenue) {
  const captain = makeActor('captain', -30, 20), opponent = makeActor('soldier-1', -60, 0)
  const makeSpec = (actor: typeof captain, role: TownActorSpec['role'], duty: TownActorSpec['duty']): TownActorSpec => ({
    id: actor.combatantId, role, duty, tier: 2, index: 0, mounted: false, training: duty === 'training',
    assaultObjective: false, x: actor.combatPosition.x, z: actor.combatPosition.z })
  const residents = [{ spec: makeSpec(captain, 'captain', 'service'), npc: captain as unknown as NPC },
    { spec: makeSpec(opponent, 'archer_infantry', 'training'), npc: opponent as unknown as NPC }]
  const position = new Vector3(-90, getTerrainHeight(-90, 10) + .9, 10)
  const player = { group: { position, rotation: { y: 0 } }, combatPosition: position, dead: false,
    hp: 100, staminaValue: 100, faceDirection: vi.fn(), currentMount: null as Mount | null, unarmedDuelOnly: false,
    clearTownAction: vi.fn(), dismountFromMount: vi.fn(() => { player.currentMount = null }), mountVehicle: vi.fn((mount: Mount) => { player.currentMount = mount }),
    setHp: vi.fn((hp: number) => { player.hp = hp }), setStamina: vi.fn((stamina: number) => { player.staminaValue = stamina }) }
  let profile = duel(createCareerProfile('roman'), 'roman_archer', 1, 'travel-duel')
  if (phase === 'RESULT' || phase === 'RETURNING') profile = claimCareerMission(profile, 'travel-duel', 'victory', stats).profile
  profile.activeMission!.phase = phase
  let saveAllowed = true
  const navigation = new NavigationWorld({ minX: -150, maxX: 170, minZ: -140, maxZ: 120, cellSize: 4 })
  navigation.sync([])
  const query = vi.spyOn(navigation, 'queryPath'); onTestFinished(() => query.mockRestore())
  const controller = new CareerDuelController(null as unknown as Scene, { obstacles: [] } as unknown as TownWorld,
    navigation, residents, null as unknown as Mount, () => player as unknown as Player, () => profile,
    next => { if (!saveAllowed) return false; profile = next; return true }, undefined, createOpponent, venue)
  onTestFinished(() => controller.dispose())
  return { controller, captain, opponent, player, query, residents, read: () => profile,
    allowSave: (allowed: boolean) => { saveAllowed = allowed } }
}

describe('Career Duel physical travel and preparation', () => {
  it('accepts a Recruit practice challenge against the actual Captain without unlocking formal tiers or replacing another activity', () => {
    const profile = createCareerProfile('roman')
    expect(isCareerDuelUnlocked(profile, 'roman_sword_cavalry', 4)).toBe(false)
    const mission = createCareerTutorialDuelMission(profile, 'roman_sword_cavalry', 'captain', 'ranger')
    expect(mission).toMatchObject({ kind: 'duel', duelTier: 4, duelOpponentActorId: 'captain',
      duelRefereeActorId: 'ranger', duelTutorialCareerId: profile.tutorial!.careerId })
    expect(profile.duelHighestDefeatedTierByPreset).toBeUndefined()
    expect(profile.activeMission).toBeUndefined()
    expect(createCareerTutorialDuelMission(profile, 'roman_sword_cavalry', 'soldier-1', 'ranger')).toBeNull()
    profile.activeMission = mission!
    expect(createCareerTutorialDuelMission(profile, 'roman_sword_cavalry', 'captain', 'ranger')).toBeNull()
  })

  it('saves and resumes tutorial Captain, referee and player travel from the durable physical checkpoint', () => {
    const h = travelingDuel('MARCHING')
    h.opponent.combatantId = 'ranger'
    h.residents[1].spec.id = 'ranger'; h.residents[1].spec.role = 'ranger'
    const current = h.read(); delete current.activeMission
    current.activeMission = createCareerTutorialDuelMission(current, 'roman_sword_cavalry', 'captain', 'ranger')!
    h.read().activeMission!.phase = 'MARCHING'
    expect(h.controller.startActiveMission()).toBe(true)
    h.captain.combatPosition.set(91, getTerrainHeight(91, -31), -31)
    h.opponent.combatPosition.set(95, getTerrainHeight(95, -29), -29)
    h.player.combatPosition.set(88, getTerrainHeight(88, -27) + .9, -27)
    const expectedCaptain = h.captain.combatPosition.clone(), expectedReferee = h.opponent.combatPosition.clone()
    const expectedPlayer = h.player.combatPosition.clone()
    h.controller.persistRuntimeProgress(true)
    const parsed = parseCareerProfile(JSON.parse(JSON.stringify(h.read())))!
    expect(Object.keys(parsed.activeMission!.duelTravel!.actors).sort()).toEqual(['captain', 'ranger'])
    expect(parsed.activeMission!.duelTravel!.player).toMatchObject({ x: 88, z: -27 })
    h.controller.cleanupMission()
    Object.assign(h.read(), parsed)
    h.captain.combatPosition.set(-30, getTerrainHeight(-30, 20), 20)
    h.opponent.combatPosition.set(-60, getTerrainHeight(-60, 0), 0)
    h.player.combatPosition.set(-90, getTerrainHeight(-90, 10) + .9, 10)
    expect(h.controller.startActiveMission()).toBe(true)
    expect(h.captain.combatPosition).toEqual(expectedCaptain)
    expect(h.opponent.combatPosition).toEqual(expectedReferee)
    expect(h.player.combatPosition).toEqual(expectedPlayer)
    expect(h.read().duelHighestDefeatedTierByPreset).toBeUndefined()
  })
})

describe('Career Duel independent arena', () => {

  it('places an accepted arena duel on its fixed slots and saves PREPARING without a march, or starts nothing when that save fails', () => {
    const venue: CareerDuelVenue = { area: new Vector3(), player: { x: 0, y: 0, z: -9, yaw: 0 },
      opponent: { x: 0, y: 0, z: 9, yaw: Math.PI }, referee: { x: 16, y: 0, z: 0, yaw: -Math.PI / 2 } }
    const refused = travelingDuel('ASSEMBLING', undefined, venue)
    refused.allowSave(false)
    expect(refused.controller.startActiveMission()).toBe(false)
    expect(refused.read().activeMission!.phase).toBe('ASSEMBLING')
    const { controller, captain, opponent, player, query, read } = travelingDuel('ASSEMBLING', undefined, venue)
    expect(controller.startActiveMission()).toBe(true)
    expect(read().activeMission!.phase).toBe('PREPARING')
    expect(query).not.toHaveBeenCalled()
    expect(controller.guideTarget).toBeNull()
    expect([opponent.target!.x, opponent.target!.z]).toEqual([0, 9])
    expect([captain.target!.x, captain.target!.z]).toEqual([16, 0])
    expect(player.group.position.toArray()).toEqual([0, 0.9, -9])
    controller.update(5)
    expect(controller.phase).toBe('ENGAGING')
    expect(controller.beginReturn()).toBe(false)
  })

  it('freezes combat on the decided result after a failed settlement save and retries that same settlement once', () => {
    const exitPointerLock = vi.fn()
    vi.stubGlobal('document', { exitPointerLock })
    onTestFinished(() => { vi.unstubAllGlobals() })
    // The real arena update/settlement methods on a plain host: no renderer, scene, actor or DOM is built.
    const scene = CareerDuelArenaScene.prototype as unknown as {
      settleFrame(this: object, outcome: 'victory' | null): void
      update(this: object, dt: number): void
    }
    const panels: string[] = []
    let retry: (() => void) | null = null, failSave = true
    const live = { player: { ...stats }, squads: [] }
    const player = { hp: 150, clearTownAction: vi.fn(), update: () => { throw new Error('player combat ran while frozen') } }
    const base = createCareerProfile('roman')
    const input = { clear: vi.fn() }
    // The real save transactions; only the DOM panel and the result view are recorded.
    const session = new CareerArenaSession(duel(base, 'roman_heavy_infantry', 1, 'arena-settle'), {
      noun: '單挑', store: { save: () => !failSave },
      panel: { isOpen: false, show(title: string) { panels.push(title) }, close() {}, button(_label: string, action: () => void) { retry = action } },
      skills: {} as never, sound: {} as never, input, player: () => player as never,
      openResult: result => { panels.push(`result:${result.outcome}`) }, leave() {},
    })
    const host = Object.assign(Object.create(CareerDuelArenaScene.prototype) as object, {
      session, disposed: false, elapsed: 0,
      duel: { snapshot: () => live, update: () => { throw new Error('duel clock ran while frozen') } },
      // An arrow still in flight: it would hit the player if shots advanced.
      shots: [{ arrow: { update() { player.hp -= 60 } } }],
      arena: { update: vi.fn() }, damageNumbers: { update: vi.fn() }, camera: {},
      input, player,
    }) as unknown as { profile: CareerProfile; input: { clear: () => void }; arena: { update: () => void } }
    const merit = host.profile.totalMerit
    const expected = claimCareerMission(cloneCareerProfile(host.profile), 'arena-settle', 'victory', { ...stats }).meritAwarded
    scene.settleFrame.call(host, 'victory')
    // The failed save releases the pointer and held input and opens one stable panel.
    expect([panels, exitPointerLock.mock.calls.length, vi.mocked(host.input.clear).mock.calls.length]).toEqual([['單挑結算尚未保存'], 1, 1])
    live.player.survived = false // A later hit would change the live stats; the frozen claim must not.
    for (let frame = 0; frame < 30; frame++) {
      scene.update.call(host, 1 / 60)
      scene.settleFrame.call(host, 'victory')
    }
    expect(player.hp).toBe(150) // No shot, AI or player combat advanced.
    expect(vi.mocked(host.arena.update).mock.calls.length).toBe(30) // Presentation still moves.
    expect(panels).toEqual(['單挑結算尚未保存'])
    expect([host.profile.totalMerit, host.profile.activeMission!.result, host.profile.claimedBattleIds]).toEqual([merit, undefined, []])
    failSave = false
    retry!()
    for (let frame = 0; frame < 30; frame++) scene.settleFrame.call(host, 'victory')
    expect(panels).toEqual(['單挑結算尚未保存', 'result:victory'])
    expect(host.profile.claimedBattleIds).toEqual(['arena-settle'])
    expect(host.profile.activeMission!.result!.stats.survived).toBe(true) // The decided snapshot, not the later one.
    expect(host.profile.totalMerit - merit).toBe(expected)
    expect(expected).toBeGreaterThan(0)
  })
})

describe('Career Duel progression per unit preset', () => {

  it('keeps concurrent Archer, Spearman and Cavalry progress independent, including through reload', () => {
    let profile = win(createCareerProfile('roman'), 'roman_archer', 1)
    profile = win(profile, 'roman_archer', 2)
    profile = win(profile, 'roman_archer', 3)
    profile = win(profile, 'roman_spearman', 1)
    const loaded = parseCareerProfile(JSON.parse(JSON.stringify(profile)))!
    expect(loaded.duelHighestDefeatedTierByPreset).toEqual({ roman_archer: 3, roman_spearman: 1 })
    expect(isCareerDuelUnlocked(loaded, 'roman_archer', 4)).toBe(true)
    expect(isCareerDuelUnlocked(loaded, 'roman_spearman', 2)).toBe(true)
    expect(isCareerDuelUnlocked(loaded, 'roman_spearman', 3)).toBe(false)
    expect(isCareerDuelUnlocked(loaded, 'roman_sword_cavalry', 2)).toBe(false)
  })
})

describe('Career Duel settlement and safe storage', () => {

  it('saves T5 progress, original Commander resources and active travel through real storage and settlement', () => {
    const profile = duel({ ...createCareerProfile('viking'), ...careerRankFixture('viking', 'commander'), rank: 'commander', totalMerit: 20000,
      duelHighestDefeatedTierByPreset: { viking_sword_cavalry: 4 } }, 'viking_sword_cavalry', 5, 'commander-duel')
    const commander = townCommanderSpec({ x: 0, z: 0, yaw: 0 })
    const roster = selectCareerDuelRoster([
      { spec: { ...commander, id: 'captain', role: 'captain' }, npc: { dead: false } as NPC },
      { spec: commander, npc: { dead: false } as NPC },
    ], null as unknown as Mount, profile.activeMission!.duelPresetId!, 5)
    expect(roster?.loadout).toMatchObject({ shieldId: 'viking_berserker_shield_t5', meleeWeaponId: 'paladin_mace_t4',
      rangedWeaponId: null, mountId: 'black-cat' })
    Object.assign(profile.activeMission!, { phase: 'ENGAGING', duelCountdownElapsed: 5, duelCombatElapsed: 19.25,
      duelOpponentHp: 48, duelOpponentAmmo: 7, duelCommanderHome: { hp: 712, ammo: 13 },
      duelTravel: { actors: { captain: { x: 1, y: 2, z: 3, yaw: .5 }, commander: { x: 4, y: 5, z: 6, yaw: 1 } },
        player: { x: 7, y: 8, z: 9, yaw: 2 }, staging: true } })
    const store = new CareerProfileStore(new MemoryStorage())
    expect(store.save(profile)).toBe(true)
    const loaded = store.load()!
    expect(loaded.activeMission).toMatchObject({ duelTier: 5, duelOpponentActorId: 'commander', duelRefereeActorId: 'captain',
      duelCountdownElapsed: 5, duelCombatElapsed: 19.25, duelOpponentHp: 48, duelOpponentAmmo: 7,
      duelCommanderHome: { hp: 712, ammo: 13 }, duelTravel: profile.activeMission!.duelTravel })
    const copy = cloneCareerProfile(loaded)
    copy.activeMission!.duelTravel!.actors.commander.x = 999
    expect(loaded.activeMission!.duelTravel!.actors.commander.x).toBe(4)
    const settled = clearCareerMission(claimCareerMission(loaded, 'commander-duel', 'victory', stats).profile, 'commander-duel')
    expect(store.save(settled)).toBe(true)
    const restored = store.load()!
    expect(restored.activeMission).toBeUndefined()
    expect(restored.duelHighestDefeatedTierByPreset).toEqual({ viking_sword_cavalry: 5 })
    expect(restored.townCommanderRecovery).toEqual({ faction: 'viking', hp: 712, ammo: 13 })
    expect(restored.careerMissionCompletionsByTier).toEqual(profile.careerMissionCompletionsByTier)
  })
})

function duelDamage(method: 'melee' | 'projectile' | 'mount-impact' = 'melee', weaponId = 'unarmed'): CombatEvent {
  return { type: 'damage_applied', source: { actorId: 'player', actorType: 'player', allegiance: Faction.PLAYER, characterFaction: 'roman' },
    target: { targetId: 'soldier-1', targetType: 'npc', name: 'opponent' }, method, weaponId,
    attackSource: weaponId === 'unarmed' && method === 'melee' ? 'unarmed' : undefined,
    contactKind: 'body', requestedDamage: 5, appliedDamage: 5 }
}

describe('Unarmed Duel authority and persistence', () => {
  it('空手借用裝備與坐騎後還原原始資源，玩家存檔偏好不被清空', () => {
    const h = travelingDuel('MARCHING')
    const mount = { dead: false } as Mount
    h.player.currentMount = mount
    Object.assign(h.read().activeMission!, { duelMode: 'unarmed', duelPlayerWasMounted: true,
      duelCommanderHome: { hp: 123, ammo: 17 } })
    const equipment = JSON.stringify(h.read().equipment)
    expect(h.controller.startActiveMission()).toBe(true)
    expect(h.player.currentMount).toBeNull()
    expect(h.player.unarmedDuelOnly).toBe(true)
    expect(h.opponent.setUnarmedDuel).toHaveBeenCalledWith(true)
    expect(h.opponent.applyTemporaryCombatLoadout).toHaveBeenCalledWith({ meleeWeaponId: null, rangedWeaponId: null, shieldId: null }, expect.anything())
    h.controller.cleanupMission()
    expect(h.opponent.setUnarmedDuel).toHaveBeenLastCalledWith(false)
    expect(h.opponent.restoreCombatHealth).toHaveBeenLastCalledWith(123)
    expect(h.opponent.restoreCombatAmmo).toHaveBeenLastCalledWith(17)
    expect(h.player.unarmedDuelOnly).toBe(false)
    expect(h.player.currentMount).toBe(mount)
    expect(JSON.stringify(h.read().equipment)).toBe(equipment)
    const returned = clearCareerMission(h.read(), h.read().activeMission!.id)
    expect(parseCareerProfile(JSON.parse(JSON.stringify(returned)))!.townDuelResidentRecovery).toEqual({ hp: 123, ammo: 17, faction: 'roman', actorId: 'soldier-1' })
  })
  it('違規攻擊（武器、私兵）對對手造成有效傷害立即判負，致命違規優先於勝利且不能重複結算', () => {
    for (const [method, weaponId, owned] of [
      ['melee', 'steel_sword', false],
      ['melee', 'unarmed', true],
    ] as const) {
      const h = travelingDuel('MARCHING')
      Object.assign(h.read().activeMission!, { duelMode: 'unarmed', phase: 'ENGAGING' })
      expect(h.controller.startActiveMission()).toBe(true)
      const event = duelDamage(method, weaponId)
      if (owned) event.source = { ...event.source, actorType: 'npc', actorId: 'private-1', ownership: 'player-personal' }
      h.opponent.dead = true
      h.controller.recordCombatEvent(event)
      expect(h.read().activeMission!.duelFailureReason).toBe('illegal_attack')
      expect(h.controller.combatEnabled).toBe(false)
      expect(h.controller.evaluate()).toBe('failure')
      const loaded = parseCareerProfile(JSON.parse(JSON.stringify(h.read())))!
      expect(loaded.activeMission!.duelFailureReason).toBe('illegal_attack')
      const claim = claimCareerMission(loaded, loaded.activeMission!.id, 'victory', stats)
      expect(claim.profile.activeMission!.result!.outcome).toBe('failure')
      expect(claim.profile.unarmedDuelHighestDefeatedTier).toBeUndefined()
      expect(claimCareerMission(claim.profile, loaded.activeMission!.id, 'victory', stats).alreadyClaimed).toBe(true)
    }
  })
  it('存檔失敗時鎖定違規結算，重試保存前不能用致命傷害結算勝利', () => {
    const h = travelingDuel('MARCHING')
    Object.assign(h.read().activeMission!, { duelMode: 'unarmed', phase: 'ENGAGING' })
    h.controller.startActiveMission()
    h.allowSave(false); h.opponent.dead = true
    h.controller.recordCombatEvent(duelDamage('melee', 'steel_sword'))
    expect(h.controller.combatEnabled).toBe(false)
    expect(h.controller.evaluate()).toBeNull()
    expect(h.read().activeMission!.duelFailureReason).toBeUndefined()
    h.allowSave(true)
    expect(h.controller.evaluate()).toBe('failure')
    expect(h.read().activeMission!.duelFailureReason).toBe('illegal_attack')
  })
})

describe('Career Duel hero class selection', () => {
  const heavyDuel = (extra: Record<string, unknown> = {}, createOpponent: (request: CareerDuelOpponentRequest) => NPC | null = () => null) => {
    const h = travelingDuel('MARCHING', createOpponent)
    Object.assign(h.captain, { combatProfileId: 'praetorian', dispose: vi.fn() }); Object.assign(h.captain.group, { visible: true })
    Object.assign(h.read().activeMission!, { duelTier: 4, duelPresetId: 'roman_heavy_infantry', duelOpponentActorId: 'captain', duelRefereeActorId: 'soldier-1',
      duelClassId: 'centurion', duelOpponentHp: 700, ...extra })
    return h
  }

  it('fights the chosen class in a temporary body while the resident stays parked, unchanged, and returns on cleanup', () => {
    const dispose = vi.fn(), body = Object.assign(makeActor('captain', -30, 20), { combatProfileId: 'centurion', dispose })
    const requests: CareerDuelOpponentRequest[] = []
    const h = heavyDuel({}, request => { requests.push(request); return body as unknown as NPC }), { controller } = h
    expect(controller.startActiveMission()).toBe(true)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ presetId: 'roman_heavy_infantry', hero: { combatProfileId: 'centurion', visualAssetId: 'roman-centurion-t4' } })
    expect([controller.opponent, controller.captain]).toEqual([body, body])
    expect(controller.actors).not.toContain(h.captain)
    expect((h.captain.group as { visible?: boolean }).visible).toBe(false)
    expect(controller.isParkedResident(h.captain as unknown as NPC)).toBe(true)
    expect(h.captain.applyTemporaryCombatLoadout).not.toHaveBeenCalled()
    expect(body.restoreCombatHealth).toHaveBeenCalledWith(700)
    // The parked resident is never touched; the temporary body is the real, damageable target.
    expect(h.captain.restoreCombatHealth).not.toHaveBeenCalled()
    expect(controller.isParkedResident(body as unknown as NPC)).toBe(false)
    Object.assign(h.read().activeMission!, { phase: 'ENGAGING' })
    expect(controller.canDamageOpponent(body as unknown as NPC)).toBe(true)
    expect(controller.canDamageOpponent(h.captain as unknown as NPC)).toBe(false)
    expect(h.captain.hp).toBe(100)
    controller.cleanupMission()
    expect(dispose).toHaveBeenCalledOnce()
    expect(controller.isParkedResident(h.captain as unknown as NPC)).toBe(false)
    expect((h.captain.group as { visible?: boolean }).visible).toBe(true)
    expect(h.captain.restoreForTown).not.toHaveBeenCalled()
  })

  it('borrows the resident for its own class, and a body that cannot be built starts no duel and hides nothing', () => {
    const native = heavyDuel({ duelClassId: 'praetorian' })
    expect(native.controller.startActiveMission()).toBe(true)
    expect(native.controller.opponent).toBe(native.captain)
    expect(native.captain.applyTemporaryCombatLoadout).toHaveBeenCalledOnce()
    const failed = heavyDuel()
    expect(failed.controller.startActiveMission()).toBe(false)
    expect((failed.captain.group as { visible?: boolean }).visible).toBe(true)
    expect(failed.controller.opponent).toBeNull()
  })
})
