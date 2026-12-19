import { TOWN_GATE_MAX_HP } from '../../src/town/TownLayout'
import { Vector3 } from 'three'
import { allocateTownSiegeCrews, createTownSiegeCrewSlots, townSiegeFrame, TOWN_FOUR_GATE_SIEGE_LANES, TOWN_SOUTH_GATE_SIEGE_LANES, type TownSiegeRampAssignment } from '../../src/career/TownFourGateSiegePolicy'
import { parseTownFourGateSiegeCheckpoint, type TownFourGateSiegeCheckpoint } from '../../src/career/TownFourGateSiegeCheckpoint'
import { TownGateBreachPolicy } from '../../src/career/TownGateBreachPolicy'
import { describe, expect, it, vi } from 'vitest'

import { createActiveCareerMission } from '../../src/career/CareerMissionState'
import { cloneCareerProfile, createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'

import { captureBorrowedCharacterIdentities, resolveBorrowedCharacterIdentity } from '../../src/career/CareerBorrowedIdentity'

import { CAREER_STORAGE_KEY, CareerProfileStore, parseCareerProfile } from '../../src/career/CareerProfileStore'
import { MemoryStorage } from '../helpers/memoryStorage'
import { createFourGateDefenseProfile } from '../helpers/commanderFourGateDefenseFixture'
import { townSiege } from '../helpers/townSiegeDoubles'
import { COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS as survivalSeconds, fourGateSurvivalAllyAlive, parseCommanderFourGateDefenseState } from '../../src/career/CommanderFourGateDefenseState'
import type { PersonalActorCheckpoint } from '../../src/career/CareerPersonalSquadMission'
import { commanderFourGateGarrisonSlots } from '../../src/career/CommanderFourGateDefenseRoster'

/** The saved mission fields the defense state parser checks itself against. */
function defenseParseContext(profile: CareerProfile): Parameters<typeof parseCommanderFourGateDefenseState>[1] {
  const mission = profile.activeMission!
  return { missionId: mission.id, faction: profile.faction, phase: mission.phase,
    targetActorIds: mission.targetActorIds, friendlyActorIds: mission.friendlyActorIds,
    civilianActorIds: mission.civilianActorIds ?? [], deadTargetActorIds: mission.deadTargetActorIds }
}

describe('siege checkpoint ownership', () => {
  it('restores a native identity receipt independently of slot equipment and preserves wounds and deaths', () => {
    const profile = createCareerProfile('roman')
    const mission = profile.activeMission = createActiveCareerMission('recruit-bandits-01', 0, 2, 0, 'native-receipt')
    const living = 'native-rider', fallen = 'native-casualty'
    mission.targetActorIds = [living, fallen]
    mission.borrowedActorIdentities = captureBorrowedCharacterIdentities([
      { combatantId: living, characterIdentity: { characterFaction: 'viking', characterTier: 1 } },
      { combatantId: fallen, characterIdentity: { characterFaction: 'viking', characterTier: 2 } },
    ], mission.targetActorIds)
    mission.actorHealth = { [living]: { hp: 37 }, [fallen]: { hp: 0 } }
    mission.deadTargetActorIds = [fallen]
    const store = new CareerProfileStore(new MemoryStorage())
    expect(store.save(profile)).toBe(true)
    const restored = store.load()!
    expect(restored.activeMission!.borrowedActorIdentities).toEqual(mission.borrowedActorIdentities)
    const missionIdentity = { characterFaction: 'viking', characterTier: 3 } as const
    expect(resolveBorrowedCharacterIdentity(living, missionIdentity, restored.activeMission!.borrowedActorIdentities).characterTier).toBe(1)
    expect(resolveBorrowedCharacterIdentity('new-slot', missionIdentity, restored.activeMission!.borrowedActorIdentities).characterTier).toBe(3)
    expect(restored.activeMission!.actorHealth).toEqual({ [living]: { hp: 37 }, [fallen]: { hp: 0 } })
    expect(restored.activeMission!.deadTargetActorIds).toEqual([fallen])
    const staged = cloneCareerProfile(restored)
    staged.activeMission!.borrowedActorIdentities![living].characterTier = 3
    expect(restored.activeMission!.borrowedActorIdentities![living].characterTier).toBe(1)
    expect(captureBorrowedCharacterIdentities([
      { combatantId: living, characterIdentity: { characterFaction: 'viking', characterTier: 3 } },
    ], [living], restored.activeMission!.borrowedActorIdentities)[living].characterTier).toBe(1)
  })

  it('validates a deadline victory reason against the actual living defense', () => {
    const profile = createFourGateDefenseProfile('ATTACKING'), mission = profile.activeMission!, state = mission.fourGateDefense!
    const context = defenseParseContext(profile)
    state.combatElapsedSeconds = survivalSeconds; state.victoryReason = 'survival'
    expect(parseCommanderFourGateDefenseState(state, context)?.victoryReason).toBe('survival')
    expect(parseCommanderFourGateDefenseState({ ...state, victoryReason: 'elimination' }, context)).toBeUndefined()
    state.player!.dead = true; state.player!.hp = 0
    for (const id of [...mission.friendlyActorIds, ...(state.autonomousActorIds ?? []), ...mission.civilianActorIds!,
      ...commanderFourGateGarrisonSlots(mission.id).map(slot => slot.actorId)]) {
      Object.assign(state.actors[id], { status: 'dead', hp: 0 })
      if (state.siege!.actors[id]) Object.assign(state.siege!.actors[id], { status: 'dead', hp: 0 })
    }
    expect(parseCommanderFourGateDefenseState(state, context)).toBeUndefined()
    // Which allies count is owned by the rule case below; this one proves the saved state reaches it.
    expect(parseCommanderFourGateDefenseState(state, { ...context, personalActorIds: ['personal:survivor'],
      personalActors: { 'personal:survivor': { status: 'deployed', hp: 1 } } })?.victoryReason).toBe('survival')
  })


  it('counts only allies who can still hold the town toward a survival victory', () => {
    const alive = { status: 'deployed' as const, hp: 1 }, dead = { status: 'dead' as const, hp: 0 }
    const airborne = { ...alive, mount: { hp: 90, mounted: true, position: { x: 20, y: 30, z: 30, yaw: 0 },
      flight: { phase: 'cruise' as const, yaw: 0, pitch: 0, bank: 0, speed: 12, velocity: { x: 0, y: 0, z: 12 } } } }
    const fallen = { ...airborne, mount: { ...airborne.mount, hp: 0, mounted: false } }
    const personal = (actor: PersonalActorCheckpoint) => fourGateSurvivalAllyAlive(false, ['gate:north:7'], { 'gate:north:7': dead },
      ['personal:survivor'], { 'personal:survivor': actor })
    expect(fourGateSurvivalAllyAlive(true, ['gate:north:7'], { 'gate:north:7': dead })).toBe(true)
    expect(fourGateSurvivalAllyAlive(false, ['gate:north:7'], { 'gate:north:7': alive })).toBe(true)
    // A living native eagle garrison alone cannot keep survival victory alive.
    expect(fourGateSurvivalAllyAlive(false, ['gate:north:7', 'town-eagle-rider:1'],
      { 'gate:north:7': dead, 'town-eagle-rider:1': alive })).toBe(false)
    expect(personal(alive)).toBe(true)
    expect(personal(airborne)).toBe(false)
    expect(personal(fallen)).toBe(true)
    expect(personal({ status: 'reserve', hp: 1 })).toBe(false)
  })

  it('keeps the heavy cavalry charge and its gates across a save and refuses it before the attack', () => {
    const profile = createFourGateDefenseProfile('ATTACKING'), store = new CareerProfileStore(new MemoryStorage())
    Object.assign(profile.activeMission!.fourGateDefense!, { heavyCavalryCharged: true, heavyCavalryChargedGates: ['south'] })
    expect(store.save(profile)).toBe(true)
    expect(store.load()!.activeMission!.fourGateDefense!).toMatchObject({ heavyCavalryCharged: true, heavyCavalryChargedGates: ['south'] })
    // A charged gate the mission does not attack is a forged save.
    const attacking = profile.activeMission!.fourGateDefense!
    expect(parseCommanderFourGateDefenseState({ ...attacking, heavyCavalryChargedGates: ['north'] }, defenseParseContext(profile))).toBeUndefined()
    // The refusal is the defense state's own rule; a preparing defense carries no enemy records.
    const preparing = createFourGateDefenseProfile('PREPARING'), state = preparing.activeMission!.fourGateDefense!
    expect(parseCommanderFourGateDefenseState(state, defenseParseContext(preparing))?.phase).toBe('PREPARING')
    expect(parseCommanderFourGateDefenseState({ ...state, heavyCavalryCharged: true }, defenseParseContext(preparing))).toBeUndefined()
  })

  it('writes a Commander V save once and unchanged, serves it again without parsing, and fails closed on a forged roster', () => {
    const profile = createFourGateDefenseProfile('PREPARING'), storage = new MemoryStorage(), store = new CareerProfileStore(storage)
    expect(store.save(profile)).toBe(true)
    const bytes = storage.getItem(CAREER_STORAGE_KEY)!
    // Byte for byte what the former parse, clone and stringify path wrote.
    expect(bytes).toBe(JSON.stringify(cloneCareerProfile(parseCareerProfile(profile)!)))
    // The remembered profile owns its objects: rewriting every object the caller still holds changes nothing.
    const seen = new Set<object>(), visit = (value: unknown): void => {
      if (!value || typeof value !== 'object' || seen.has(value)) return
      seen.add(value)
      for (const child of Object.values(value)) visit(child)
      if (Array.isArray(value)) value.push('caller-edit')
      else (value as Record<string, unknown>).callerEdit = true
    }
    visit(profile)
    const parse = vi.spyOn(JSON, 'parse')
    const loaded = store.load()
    expect(store.save(loaded!)).toBe(true)
    expect(parse).not.toHaveBeenCalled()
    parse.mockRestore()
    expect(storage.getItem(CAREER_STORAGE_KEY)).toBe(bytes)
    // A cold reader of the same bytes sees exactly the profile the store answered with.
    expect(loaded).toStrictEqual(new CareerProfileStore(new MemoryStorage({ initialValues: [[CAREER_STORAGE_KEY, bytes]] })).load())
    // A same-size forged target roster is refused on read and the corrupt saved mission stays in place.
    const forged = createFourGateDefenseProfile(), forgedStorage = new MemoryStorage(), forgedStore = new CareerProfileStore(forgedStorage)
    forged.activeMission!.targetActorIds[229] = 'four-gate-save:air:ranger:31'
    const corrupt = JSON.stringify(forged)
    forgedStorage.setItem(CAREER_STORAGE_KEY, corrupt)
    expect(forgedStore.loadChecked().profile).toBeNull()
    expect(forgedStorage.getItem(CAREER_STORAGE_KEY)).toBe(corrupt)
  })

  it('refuses a four-gate save from before the single-gate rosters without rewriting it and still offers the career behind it', () => {
    // Roster versions are checked before any actor, so a preparing save carries the case.
    const previous = JSON.parse(JSON.stringify(createFourGateDefenseProfile()))
    Object.assign(previous.activeMission.fourGateDefense, { rosterVersion: 6, enemyRosterVersion: 5 })
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage), bytes = JSON.stringify(previous)
    storage.setItem(CAREER_STORAGE_KEY, bytes)
    expect(store.loadChecked().profile).toBeNull()
    expect(storage.getItem(CAREER_STORAGE_KEY)).toBe(bytes)
    const career = store.rejectedFourGateCareer()
    expect(career).not.toBeNull()
    expect(career!.activeMission).toBeUndefined()
  })
})

function fourGateCheckpoint(lanes = TOWN_FOUR_GATE_SIEGE_LANES, lateral = (_: TownSiegeRampAssignment) => 25): TownFourGateSiegeCheckpoint {
  const assignments = allocateTownSiegeCrews(createTownSiegeCrewSlots('roman', lanes), lanes)
  const policy = new TownGateBreachPolicy(() => [])
  return { version: 1, faction: 'roman', ramps: assignments.map(assignment => {
    const f = townSiegeFrame(assignment.gateId)
    const position = new Vector3(f.gate.x, 10, f.gate.z).addScaledVector(f.outward, 41.9).addScaledVector(f.tangent, assignment.side * lateral(assignment))
    return { assignment, stagingZ: position.z, position: { x: position.x, y: position.y, z: position.z },
      hp: 3000, state: 'PUSHING', distance: 0, travelDistance: 40, dockingProgress: 0 }
  }), gates: policy.snapshot().map(gate => ({ ...gate, hp: TOWN_GATE_MAX_HP })), playerCommandedActorIds: [],
  actors: Object.fromEntries(assignments.flatMap(a => [...a.pusherIds, ...a.assaultIds]).map(id => [id,
    { status: 'deployed', hp: 100, order: 'attack', position: { x: 0, y: 0, z: 0, yaw: 0 }, entranceId: null, breachCompleted: false }])) }
}
describe('four-gate checkpoint boundary', () => {
  it('round-trips partial travel, casualties, destroyed carriers and local handled events without changing their identities', () => {
    const saved = fourGateCheckpoint(), east = saved.ramps.find(r => r.assignment.id === 'town-siege-ramp:east:left')!
    east.distance = 17; east.position.x -= 17; east.hp = 237
    const west = saved.ramps.find(r => r.assignment.id === 'town-siege-ramp:west:left')!
    west.state = 'DESTROYED'; west.hp = 0
    saved.actors[east.assignment.pusherIds[1]].status = 'exited'
    saved.actors[east.assignment.pusherIds[0]].status = 'dead'; saved.actors[east.assignment.pusherIds[0]].hp = 0
    const north = saved.gates.find(g => g.gateId === 'north')!
    north.gateState = 'destroyed'; north.hp = 0; north.cavalryEventHandled = true
    const loaded = parseTownFourGateSiegeCheckpoint(JSON.parse(JSON.stringify(saved)))!
    expect(loaded).toEqual(saved)
    const restored = new TownGateBreachPolicy(() => { throw new Error('replayed event') }, loaded.gates)
    restored.gate('north', 'destroyed')
    expect(loaded.ramps.find(r => r.assignment.id === east.assignment.id)).toMatchObject({ hp: 237, distance: 17 })
    expect(loaded.actors[east.assignment.pusherIds[0]]).toMatchObject({ status: 'dead', hp: 0 })
    expect(loaded.actors[east.assignment.pusherIds[1]].status).toBe('exited')
    loaded.ramps[0].hp = 2; expect(saved.ramps[0].hp).toBe(3000)
  })
  it('rejects duplicated crew membership, missing eighth vehicle, and invalid dock states at bounded parser boundary', () => {
    const saved = fourGateCheckpoint()
    saved.ramps[1].assignment.pusherIds[0] = saved.ramps[0].assignment.pusherIds[0]
    expect(parseTownFourGateSiegeCheckpoint(saved)).toBeUndefined()
    expect(parseTownFourGateSiegeCheckpoint({ ...fourGateCheckpoint(), ramps: fourGateCheckpoint().ramps.slice(0, 7) })).toBeUndefined()

    const undocked = fourGateCheckpoint(), east = undocked.ramps.find(r => r.assignment.id === 'town-siege-ramp:east:left')!
    const gate = undocked.gates.find(g => g.gateId === 'east')!
    gate.dockedRampIds = [east.assignment.id]; gate.wallEventHandled = true
    expect(parseTownFourGateSiegeCheckpoint(undocked)).toBeUndefined()
    east.state = 'DOCKED'; east.distance = 40; east.dockingProgress = 1
    expect(parseTownFourGateSiegeCheckpoint(undocked)).toBeUndefined()
    east.position.x -= 40
    expect(parseTownFourGateSiegeCheckpoint(undocked)).toEqual(undocked)
  })

  it('accepts the south-gate siege vehicles spread along the whole wall, but no farther than 65m for the four-gate layout', () => {
    const spread = fourGateCheckpoint(TOWN_SOUTH_GATE_SIEGE_LANES, a => a.lane ? 100 : 40)
    expect(parseTownFourGateSiegeCheckpoint(spread, 1024, TOWN_SOUTH_GATE_SIEGE_LANES)).toEqual(spread)
    expect(parseTownFourGateSiegeCheckpoint(fourGateCheckpoint(undefined, () => 100))).toBeUndefined()
  })

  it('accepts an expanded >1024-actor checkpoint in TownFourGateSiege while still rejecting oversized saves', () => {
    const saved = fourGateCheckpoint()
    const actorEntry = { status: 'deployed' as const, hp: 100, order: 'attack' as const,
      position: { x: 0, y: 0, z: 0, yaw: 0 }, entranceId: null, breachCompleted: false }
    const sectors = (['north', 'south', 'east', 'west'] as const).map(gateId => {
      const crew = saved.ramps.filter(r => r.assignment.gateId === gateId).flatMap(r => [...r.assignment.pusherIds, ...r.assignment.assaultIds])
      const wallActorIds = Array.from({ length: 50 }, (_, i) => `wall:${gateId}:${i}`)
      const cavalryActorIds = Array.from({ length: 50 }, (_, i) => `cav:${gateId}:${i}`)
      const extraAttackers = Array.from({ length: 140 }, (_, i) => `att:${gateId}:${i}`)
      for (const id of [...wallActorIds, ...cavalryActorIds, ...extraAttackers]) saved.actors[id] = { ...actorEntry }
      return { gateId, wallActorIds, cavalryActorIds, attackerActorIds: [...crew, ...extraAttackers] }
    })
    expect(Object.keys(saved.actors).length).toBe(1040)
    const { siege } = townSiege({ sectors, checkpoint: saved })
    expect(Object.keys(siege.savedActors!).length).toBe(1040)

    const oversized = JSON.parse(JSON.stringify(saved)) as TownFourGateSiegeCheckpoint
    for (let i = 0; i < 81; i++) oversized.actors[`extra:${i}`] = { ...actorEntry }
    expect(() => townSiege({ sectors, checkpoint: oversized })).toThrow('Invalid Town four-gate checkpoint')
  })
})
