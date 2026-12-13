import { careerRankFixture } from '../helpers/careerRankFixture'
import { CareerRaceController } from '../../src/career/CareerRaceController'
import { TOWN_COMMANDER_ID } from '../../src/town/TownCommanderIdentity'
import { gameplayNpcSpawns } from '../../src/world/NpcSpawnScheduler'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Box3, Vector3 } from 'three'
import { createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { addCareerItem } from '../../src/career/CareerInventory'
import { CareerProfileStore, parseCareerProfile } from '../../src/career/CareerProfileStore'
import { createCareerDuelMission } from '../../src/career/CareerDuelState'
import { applyCoopRaceAward, parseCoopRaceAward } from '../../src/coop/CoopRaceAward'
import { canEnterRace, coopGuestRaceWinner, advanceRaceRider, resolveRace, raceDefinitionForSchedule, raceRecordProfile, raceIsRunning, type CareerRaceSession, type RaceRider } from '../../src/career/CareerRaceState'
import { RACE_START_SLOTS, raceWaypoints, raceMovementIsLegal, illegalTownCrossing, type RacePosition } from '../../src/career/CareerRaceRoute'
import { type ObstacleData } from '../../src/world/Terrain'
import { findSergeantResident } from '../../src/town/SergeantReturn'
import { PLAYER_FOOT_OFFSET } from '../../src/player/PlayerFootBody'
import { townRoster } from '../../src/town/TownRules'
import type { HpBar } from '../../src/ui/HpBar'
import type { CareerMountId } from '../../src/career/CareerProfile'
import { MemoryStorage } from '../helpers/memoryStorage'
import { ActorDouble, asMount, asNpc, asPlayer, MountDouble, PlayerDouble, recordingActorFactory } from '../helpers/careerActorDoubles'

const pos = (x: number, z: number): RacePosition => ({ x, z, y: 0, yaw: 0 })
function rider(actorId: string): RaceRider {
  const point = pos(-3, RACE_START_SLOTS[0].z)
  return { actorId, mountId: 'horse', position: point, mountPosition: { ...point }, hp: 100, mountHp: 100,
    stamina: 100, mounted: true, dead: false, checkpoint: 0 }
}
function session(): CareerRaceSession {
  return { version: 1, deployed: true, id: 'test-race', raceId: 'race-1', scheduleVersion: 3, phase: 'countdown', countdownSeconds: 10,
    elapsedSeconds: 0, gameSeconds: 0, phaseSeconds: 0, waypoint: 0, player: rider('player'), opponent: rider('commander'),
    opponentHome: { position: pos(25, -20), hp: 100, mounted: true, mountHp: 100, mountPosition: pos(25, -20) } }
}
function profile(): CareerProfile { const p = createCareerProfile('roman'); addCareerItem(p, 'horse', 1); return p }
const mount = { id: 'horse' as const, ownedActive: true, mounted: true, dead: false, hp: 100, airborne: false, legal: true }
function cross(r: RaceRider, from: RacePosition, to: RacePosition, time = 20): void {
  r.position = to; advanceRaceRider(r, from, time, 1, true, 100)
}

/** Actual racing caller; residents, player and mounts are plain bodies and only the race mount is materialized. */
interface RaceSetup {
  read: () => CareerProfile
  commit?: (next: CareerProfile) => boolean
  residents?: { npc: ActorDouble; homeMount?: MountDouble; spec: { id: string; role?: string; x: number; z: number; yaw?: number } }[]
  player?: PlayerDouble
  activeMountId?: CareerMountId | null
  activeMount?: MountDouble | null
  connected?: () => boolean
  obstacles?: ObstacleData[]
  groundAt?: (x: number, z: number) => number
}
let spawnFrame = performance.now() + 1e9
/** One Town render frame of the shared gameplay spawn queue. */
const tickRaceSpawns = () => gameplayNpcSpawns.tick(++spawnFrame)
function raceController(setup: RaceSetup) {
  const factory = recordingActorFactory(), player = setup.player ?? new PlayerDouble()
  const mounts = { activeMountId: setup.activeMountId ?? null, activeMount: setup.activeMount ? asMount(setup.activeMount) : null, restoreRaceMount: () => true }
  const controller = new CareerRaceController(factory, { sync: () => false, areConnected: setup.connected ?? (() => true) }, setup.obstacles ?? [],
    (setup.residents ?? []).map(r => ({ ...r, npc: asNpc(r.npc), homeMount: r.homeMount && asMount(r.homeMount) })),
    () => asPlayer(player), {} as unknown as HpBar, mounts, setup.read, setup.commit ?? (() => true))
  if (setup.groundAt) controller.returnGroundHeight = setup.groundAt
  onTestFinished(() => controller.dispose())
  return { controller, factory, player, raceMount: () => factory.mounts.values().next().value }
}
const resident = (id: string, x = 25, z = -20) => ({ spec: { id, x, z }, npc: new ActorDouble(id, { x, z }) })

describe('Mounted race policy and countdown', () => {
  it('rejects forged ownership, unavailable mounts, eagles and overlapping formal work while allowing valid mounts', () => {
    const p = createCareerProfile('viking'); p.selectedMountId = 'horse'
    expect(canEnterRace(p, mount)).toBe(false)
    delete p.selectedMountId
    addCareerItem(p, 'horse', 1)
    p.selectedMountId = 'horse'
    expect(canEnterRace(p, { ...mount, ownedActive: false })).toBe(false)
    expect(canEnterRace(p, { ...mount, mounted: false })).toBe(false)
    expect(canEnterRace(p, { ...mount, hp: 0, dead: true })).toBe(false)
    expect(canEnterRace(p, { ...mount, id: 'xongkoro', airborne: true })).toBe(false)
    expect(canEnterRace(p, mount)).toBe(true)
    for (const felineId of ['white-cat', 'orange-cat', 'serval', 'caracal'] as const) {
      const fp = createCareerProfile('viking'); addCareerItem(fp, felineId, 1)
      expect(canEnterRace(fp, { ...mount, id: felineId })).toBe(true)
    }
    Object.assign(p, careerRankFixture(p.faction, 'commander')); expect(canEnterRace(p, mount)).toBe(true)
    p.activeRace = session()
    expect(canEnterRace(p, mount)).toBe(false)
    expect(createCareerDuelMission(p, 'viking_archer', 1, 'opponent', 'captain')).toBeNull()
  })
})

describe('Mounted race route geometry', () => {
  it('validates patrol ring checkpoint sequence and rejects illegal shortcuts and solid wall penetration', () => {
    const r = rider('player'), waypoints = raceWaypoints()
    let last = r.position, elapsed = 0
    for (const p of waypoints) {
      const next = pos(p.x, p.z), dt = Math.max(1, Math.hypot(next.x - last.x, next.z - last.z) / 20)
      elapsed += dt; r.position = next
      advanceRaceRider(r, last, elapsed, dt, true, 100)
      last = next
    }
    expect(r.dnf).toBeUndefined(); expect(r.checkpoint).toBe(5)
    expect(r.finishSeconds).toBeGreaterThan(0)

    const r2 = rider('player'); r2.checkpoint = 1
    cross(r2, pos(10, 112.5), pos(-10, 112.5))
    expect(r2.checkpoint).toBe(1); expect(r2.finishSeconds).toBeUndefined()
    cross(r2, pos(0, -120), pos(0, -110))
    expect(r2.finishSeconds).toBeUndefined(); expect(r2.dnf).toBeTruthy()

    const wall = { box: new Box3(new Vector3(149.1, -1, -115.9), new Vector3(150.9, 8, 100)), isBarricade: false }
    expect(raceMovementIsLegal(pos(152, 45), pos(148, 45), [wall])).toBe(false)
    expect(illegalTownCrossing(pos(160, 45), pos(145, 45), 1)).toBe(true)
  })
})

describe('Mounted race outcome ownership', () => {
  it('evaluates race outcome ownership, trailing timeouts and dismounted finishes', () => {
    const s = session(); s.phase = 'racing'; s.elapsedSeconds = 85.1
    s.player.checkpoint = 5; s.player.finishSeconds = 85.1; s.opponent.checkpoint = 4
    resolveRace(s)
    expect(s.result).toBe('win'); expect(s.phase).toBe('finishing'); expect(raceIsRunning(s)).toBe(true)

    // Trailing rider timeout
    const s2 = session(); s2.phase = 'racing'; s2.opponent.checkpoint = 5; s2.opponent.finishSeconds = 70
    resolveRace(s2); expect(s2.phase).toBe('finishing'); expect(s2.result).toBe('loss')
    s2.player.dead = true; s2.player.hp = 0; resolveRace(s2)
    expect(s2.phase).toBe('result'); expect(s2.result).toBe('loss')

    // Dismounted foot finish
    const s3 = session(); s3.phase = 'racing'
    for (const r of [s3.player, s3.opponent]) { r.checkpoint = 4; r.mountHp = 0; r.mounted = false }
    cross(s3.player, pos(0, -120), pos(0, -110), 80); resolveRace(s3)
    expect(s3.player.finishSeconds).toBe(79.5); expect(s3.result).toBe('win')
    cross(s3.opponent, pos(0, -120), pos(0, -110), 85); resolveRace(s3)
    expect(s3.opponent.finishSeconds).toBe(84.5); expect(s3.phase).toBe('result')
  })
  it('rewards only the fastest co-op guest for a legal finish ahead of every rider, once, in its own save', () => {
    const s = session(); s.phase = 'racing'; s.id = 'host-race-session-1'
    s.opponent.finishSeconds = 70
    expect(coopGuestRaceWinner(s, [{ seat: 1, seconds: 72 }, { seat: 2, seconds: undefined }])).toBeNull()
    expect(coopGuestRaceWinner(s, [{ seat: 1, seconds: 69.5 }, { seat: 3, seconds: 69 }])?.seat).toBe(3)
    s.player.finishSeconds = 68
    expect(coopGuestRaceWinner(s, [{ seat: 3, seconds: 69 }])).toBeNull()
    expect(coopGuestRaceWinner(s, [])).toBeNull()

    const guest = profile(), before = guest.totalMerit
    const award = parseCoopRaceAward({ sessionId: s.id, raceId: s.raceId, scheduleVersion: s.scheduleVersion, guestSeconds: 69, opponentSeconds: 70 })!
    const won = applyCoopRaceAward(guest, award)!
    const merit = raceDefinitionForSchedule(s.raceId, s.scheduleVersion)!.merit
    expect(won.totalMerit - before).toBe(merit)
    expect(won.raceRecords).toEqual([expect.objectContaining({ sessionId: s.id, result: 'win', playerSeconds: 69, merit })])
    expect(parseCareerProfile(won)).not.toBeNull()
    // A resent award for the same host session never pays twice.
    expect(applyCoopRaceAward(won, award)).toBe(won)
    expect(applyCoopRaceAward(guest, { ...award, raceId: 'race-unknown' })).toBeNull()
    expect(parseCoopRaceAward({ ...award, guestSeconds: -1 })).toBeNull()
  })
})

describe('Race persistence independent of hostility and Duel', () => {
  it('fails deployment readiness on checkpoint save failure and reloads the same race for a successful retry', () => {
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage), p = profile(), s = session()
    s.deployed = false; s.phase = 'guiding'; p.activeRace = s
    expect(store.save(p)).toBe(true)
    const reload = () => raceController({ read: () => store.load()!, commit: next => store.save(next), residents: [resident(TOWN_COMMANDER_ID)] }).controller
    const first = reload()
    first.restore()
    storage.failWrites = true; tickRaceSpawns()
    expect(first.ready).toBe(false); expect(first.allMounts).toEqual([])
    // The actual simulation entry is inert before readiness: no countdown or game time is consumed.
    first.beginFrame(10, .05); first.advance(10)
    expect(first.session).toMatchObject({ phase: 'guiding', countdownSeconds: 10, gameSeconds: 0, deployed: false })
    const resumed = store.load()!.activeRace!
    expect(resumed.deployed).toBe(false); expect(resumed.id).toBe(s.id)
    storage.failWrites = false
    first.dispose()
    const retry = reload()
    retry.restore(); tickRaceSpawns()
    expect(retry.ready).toBe(true); expect(retry.allMounts).toHaveLength(1)
    expect(store.load()!.activeRace).toMatchObject({ id: s.id, deployed: true })
    expect(store.load()!.raceRecords).toBeUndefined()
    expect(store.load()!.availableMerit).toBe(p.availableMerit)
  })
  it('publishes a result only after successful storage and retries idempotently without clearing hostility', () => {
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage), p = profile(), s = session()
    s.scheduleVersion = 3; s.raceId = 'race-5'; s.opponent.mountId = 'white-cat'
    p.activeRace = s; p.townEvent = { id: 'town', state: 'hostile', deadActorIds: ['captain'] }
    expect(store.save(p)).toBe(true)
    s.player.checkpoint = 5; s.player.finishSeconds = 77; s.opponent.dnf = '坐騎已死亡'; resolveRace(s)
    const result = raceRecordProfile(p, s)
    storage.failWrites = true; expect(store.save(result)).toBe(false)
    expect(store.load()!.raceRecords).toBeUndefined()
    expect(store.load()!.availableMerit).toBe(p.availableMerit)
    storage.failWrites = false; expect(store.save(result)).toBe(true)
    const retry = raceRecordProfile(store.load()!, s); expect(store.save(retry)).toBe(true)
    expect(store.load()!.raceRecords).toHaveLength(1)
    expect(store.load()!.raceRecords![0].merit).toBe(2500)
    expect(store.load()!.availableMerit).toBe(p.availableMerit + 2500)
    expect(retry.completedRaceIds).toEqual(['race-5']); expect(retry.raceBestSeconds).toEqual({ 'race-5': 77 })
    expect(retry.townEvent).toEqual(p.townEvent)
    expect(retry.duelHighestDefeatedTierByPreset).toBeUndefined(); expect(retry.totalMerit).toBe(p.totalMerit + 2500)
  })
})

describe('Commander invitation race', () => {
  const EVENT = 'commander-circuit-race' as const
  const pending = (p: CareerProfile): CareerProfile => { p.careerStory = { version: 1, events: { [EVENT]: { status: 'pending' } } }; return p }
  /** A settled Race I session, as the live controller would persist it. */
  function finished(result: 'win' | 'loss' | 'draw', story: boolean, sourceId = 'test-race'): { p: CareerProfile; s: CareerRaceSession } {
    const s = session(); s.scheduleVersion = 3; if (story) s.story = EVENT
    s.player.checkpoint = 5; s.opponent.checkpoint = 5
    s.player.finishSeconds = result === 'loss' ? 90 : result === 'draw' ? 70 : 70
    s.opponent.finishSeconds = result === 'win' ? 90 : 70
    resolveRace(s)
    const p = pending(profile())
    p.careerStory!.events[EVENT] = { status: 'active', sourceId }
    p.activeRace = s
    return { p, s }
  }

  it('cancels a failed Commander deployment only after saving, leaving the invitation open without a result', () => {
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage)
    const s: CareerRaceSession = { ...session(), scheduleVersion: 3, story: EVENT, deployed: false, phase: 'guiding' }
    let current = pending(profile())
    current.activeRace = s
    current.careerStory!.events[EVENT] = { status: 'active', sourceId: s.id }
    current.totalMerit = 150; current.availableMerit = 75
    expect(store.save(current)).toBe(true)
    const player = Object.assign(new PlayerDouble(), { hp: 73, staminaValue: 60 }); player.group.position.set(2, 1, -3)
    // No reachable start: the racer's deployment fails on its spawn frame.
    const { controller } = raceController({ read: () => current, player, connected: () => false, residents: [resident(TOWN_COMMANDER_ID)],
      commit: next => { if (!store.save(next)) return false; current = next; return true } })
    controller.restore()
    expect(controller.cancelFailedStoryRace()).toBe(false) // Still deploying.
    tickRaceSpawns()
    storage.failWrites = true
    expect(controller.canCancelFailedStoryRace).toBe(true)
    expect(controller.cancelFailedStoryRace()).toBe(false)
    expect(controller.session?.id).toBe(s.id)
    expect(store.load()!.careerStory!.events[EVENT]).toEqual({ status: 'active', sourceId: s.id })
    storage.failWrites = false
    expect(controller.cancelFailedStoryRace()).toBe(true)
    const saved = store.load()!
    expect(saved.activeRace).toBeUndefined(); expect(controller.session).toBeUndefined()
    expect(saved.careerStory!.events[EVENT]).toEqual({ status: 'pending' })
    expect(saved.raceRecords).toBeUndefined(); expect([saved.availableMerit, saved.totalMerit]).toEqual([75, 150])
    expect(saved.racePlayerState).toMatchObject({ hp: 73, position: { x: 2, y: 1, z: -3 } })
  })

  it('accepts with the Commander on a navigation-only hall seal and refuses when a real solid takes his spot', () => {
    // The Town Center rear lip is a nav seal laid over the raised hall floor where the Commander stands.
    const box = new Box3(new Vector3(56, -1.9, -42), new Vector3(61, 2.6, -27))
    const accept = (obstacle: ObstacleData) => {
      const player = new PlayerDouble(), horse = new MountDouble('horse', 0, -20)
      player.mountVehicle(horse)
      const { controller } = raceController({ read: () => profile(), player, activeMountId: 'horse', activeMount: horse,
        obstacles: [obstacle], residents: [resident('captain', 0, -18), resident(TOWN_COMMANDER_ID, 57.4, -31.5)] })
      return { accepted: controller.accept('race-1', profile()), error: controller.error }
    }
    expect(accept({ box, isBarricade: false, physicalPassable: true, projectilePassable: true }).accepted).toBe(true)
    expect(accept({ box, isBarricade: false })).toEqual({ accepted: false, error: '指揮官身邊太擠，換個空曠點的地方。' })
  })

  it('does not pay before the result is saved, and pays once after a retry and a reload', () => {
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage)
    const { p, s } = finished('win', true)
    expect(store.save(p)).toBe(true)
    const result = raceRecordProfile(p, s)
    storage.failWrites = true; expect(store.save(result)).toBe(false)
    const unsaved = store.load()!
    expect(unsaved.availableMerit).toBe(p.availableMerit); expect(unsaved.careerStory!.events[EVENT]!.status).toBe('active')
    storage.failWrites = false; expect(store.save(raceRecordProfile(store.load()!, s))).toBe(true)
    const claimed = store.load()!
    expect(claimed.raceRecords).toEqual([result.raceRecords![0]])
    const { merit } = claimed.raceRecords![0]
    expect(merit).toBeGreaterThan(0)
    expect([claimed.totalMerit, claimed.availableMerit]).toEqual([p.totalMerit + merit, p.availableMerit + merit])
    expect(claimed.careerStory!.events[EVENT]).toMatchObject({ status: 'settled', outcome: 'victory', merit })
    expect(store.save(raceRecordProfile(store.load()!, s))).toBe(true)
    expect(store.load()).toEqual(claimed)
  })
})

describe('Race return and deferred native Town outcomes', () => {

  it('uses the Sergeant’s floor for formal return restore and walked race settlement', () => {
    const p = profile()
    p.racePlayerState = {
      actorId: 'player', mountId: 'horse',
      position: { x: 18, z: -24, y: 1.5, yaw: 1.2 },
      mountPosition: { x: 18, z: -24, y: 1.5, yaw: 1.2 },
      hp: 84, mountHp: 65, stamina: 72, mounted: true, dead: false, checkpoint: 0,
    }
    const player = new PlayerDouble(), activeMount = new MountDouble('horse')
    player.group.position.set(60, 0.9, -5.5)
    const formal = raceController({ read: () => p, player, activeMount, groundAt: () => 4 }).controller
    formal.restorePlayer({ preservePlacement: true })
    expect([player.group.position.x, player.group.position.z]).toEqual([60, -5.5])
    expect(activeMount.group.position.toArray()).toEqual([60, 4, -5.5])
    expect(player.currentMount).toBe(activeMount)
    expect([player.hp, player.staminaValue]).toEqual([84, 72])

    const roster = townRoster()
    const captainSpec = roster.find(r => r.id === 'captain')!
    const sergeantSpec = findSergeantResident(roster.map(spec => ({ spec })))!.spec
    const walkSession = session()
    walkSession.phase = 'returning'
    walkSession.result = 'win'
    const walkProfile = raceRecordProfile(profile(), walkSession)
    walkProfile.activeRace = walkSession
    let committedProfile = walkProfile
    const walker = new PlayerDouble(); walker.group.position.set(captainSpec.x + 2, 0, captainSpec.z)
    const captain = new ActorDouble('captain', { x: captainSpec.x, z: captainSpec.z })
    const walkRace = raceController({ read: () => committedProfile, commit: next => { committedProfile = next; return true }, player: walker, groundAt: () => 4,
      residents: [{ spec: captainSpec, npc: captain }, { spec: sergeantSpec, npc: new ActorDouble(sergeantSpec.id, { x: sergeantSpec.x, z: sergeantSpec.z }) },
        resident(TOWN_COMMANDER_ID, 300, 300)] })
    const walk = walkRace.controller
    walk.restore() // Queues the reloaded racer for the next spawn frame.
    expect(walk.returnComplete).toBe(true)
    expect(walk.clear(false)).toBe(true)
    // The settled return cancels the queued racer: later spawn frames materialize nothing.
    while (gameplayNpcSpawns.pending > 0) tickRaceSpawns()
    expect(walkRace.factory.mounts.size).toBe(0)
    const settledPos = committedProfile.racePlayerState!.position
    expect(settledPos.y).toBeCloseTo(4 + PLAYER_FOOT_OFFSET)
    expect(Math.hypot(settledPos.x - sergeantSpec.x, settledPos.z - sergeantSpec.z)).toBeGreaterThanOrEqual(3.0)
    expect(Math.hypot(settledPos.x - sergeantSpec.x, settledPos.z - sergeantSpec.z)).toBeLessThanOrEqual(4.1)
    expect(Math.hypot(settledPos.x - captainSpec.x, settledPos.z - captainSpec.z)).toBeGreaterThan(10)
  })
})
