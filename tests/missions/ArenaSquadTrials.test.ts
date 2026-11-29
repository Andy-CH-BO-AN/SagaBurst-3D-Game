import { CareerArenaCombatScene } from '../../src/arena/CareerArenaCombatScene'
import { CareerArenaSession } from '../../src/arena/CareerArenaSession'
import { SkillManager } from '../../src/rpg/SkillManager'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { ARENA_TRIAL_TIME_LIMIT_SECONDS, arenaTrialBlocker, arenaTrialRestorablePlan, createArenaTrialMission, resolveArenaTrialEnd, type ArenaTrialTier } from '../../src/career/CareerArenaTrials'
import { claimCareerMission, createCareerProfile, promoteCareer, type CareerProfile } from '../../src/career/CareerProfile'
import { CareerProfileStore } from '../../src/career/CareerProfileStore'
import { MemoryStorage } from '../helpers/memoryStorage'
import { PlayerInput } from '../../src/player/PlayerInput'
import { ArenaOpeningGate, type ArenaOpeningHost } from '../../src/arena/ArenaOpeningGate'

// Replace only the rendered panel; arena input, menu listeners and countdown decisions remain real.
vi.mock('../../src/ui/EquipmentUI', () => ({ EquipmentUI: class {
  visible = false
  open() { this.visible = true }
  close() { this.visible = false }
} }))

const stats = { damageDealt: 400, damageTaken: 10, kills: 3, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0, survived: false }

function profileAt(rank: CareerProfile['rank']): CareerProfile {
  let profile = createCareerProfile('roman')
  profile.totalMerit = profile.availableMerit = 80000
  while (profile.rank !== rank) profile = promoteCareer(profile)!
  return profile
}

/**
 * Thin scene caller for the opening gate: the real bindInput listeners and advancePhase hand the pointer-lock events
 * and frames to the gate, and the real checkpoint caller pauses the countdown on a refused prison save.
 */
function prisonOpeningHarness(seconds: number) {
  const win = Object.assign(new EventTarget(), { location: { search: '' } })
  const doc = Object.assign(new EventTarget(), { pointerLockElement: null as EventTarget | null })
  const canvas = Object.assign(new EventTarget(), { requestPointerLock: vi.fn(() => Promise.reject(new Error('denied'))) })
  vi.stubGlobal('window', win); vi.stubGlobal('location', win.location); vi.stubGlobal('document', doc)
  const input = new PlayerInput(), listeners = new AbortController()
  const attack = vi.fn(), save = vi.fn()
  const scene = Object.assign(Object.create(CareerArenaCombatScene.prototype) as {
    bindInput(): void; advancePhase(dt: number): void; opening: ArenaOpeningGate; openingHost(): ArenaOpeningHost
  }, {
    renderer: { domElement: canvas }, input, listeners, camera: {}, sound: { unlockAudio() {} },
    openingHud: { update() {} }, started: true, panel: null, localProfile: { activeMission: { prisonBreak: {} } },
    resumeGrace: true, pickupRetry: null, player: { dead: true }, bodies: [{ npc: { dead: false, setTacticalOrder: attack } }],
    persistProgress: save, encounter: { resolveResult: () => false, clearPickupFocus() {}, settlementPending: false },
  })
  scene.opening = new ArenaOpeningGate(scene.openingHost(), seconds)
  onTestFinished(() => { listeners.abort(); input.dispose(); vi.unstubAllGlobals() })
  scene.bindInput()
  return { scene, canvas, doc, attack, save, win, input }
}


describe('Arena Squad Trials', () => {

  it('advances a prison resume countdown to live combat without auto-saving mid-countdown', () => {
    const h = prisonOpeningHarness(3)
    h.doc.pointerLockElement = new EventTarget() // Input counts as locked, but not by this arena's canvas.
    h.doc.dispatchEvent(new Event('pointerlockchange'))
    h.win.dispatchEvent(Object.assign(new Event('mousedown'), { button: 0 }))
    expect(h.input.isLeftMouseDown).toBe(true)
    h.canvas.dispatchEvent(new Event('click')) // The opening click is the opening's, not an attack.
    expect(h.input.isLeftMouseDown).toBe(false)
    h.doc.pointerLockElement = null; h.doc.dispatchEvent(new Event('pointerlockchange'))
    h.doc.pointerLockElement = h.canvas; h.doc.dispatchEvent(new Event('pointerlockchange'))
    h.scene.advancePhase(1)
    expect(h.scene.opening.remaining).toBe(2)
    h.scene.advancePhase(1)
    expect([h.scene.opening.phase, h.scene.opening.remaining]).toEqual(['countdown', 1])
    expect(h.attack).not.toHaveBeenCalled()
    expect(h.save).not.toHaveBeenCalled()
    h.scene.advancePhase(1.1)
    expect(h.scene.opening.phase).toBe('fight')
    expect(h.attack).toHaveBeenCalledOnce()
    expect(h.save).not.toHaveBeenCalled()
  })

  it('ends only when a team is out: a fallen player alone does not lose while a friendly body stands', () => {
    expect(resolveArenaTrialEnd({ friendlyActive: 3, enemyActive: 4, playerKnocked: true }, 30)).toBeNull()
    expect(resolveArenaTrialEnd({ friendlyActive: 0, enemyActive: 4, playerKnocked: false }, 30)).toBeNull()
    expect(resolveArenaTrialEnd({ friendlyActive: 3, enemyActive: 0, playerKnocked: true }, 30)).toEqual({ outcome: 'victory' })
    // The loss keeps its reason, so a timeout with fighters standing is never reported as elimination.
    expect(resolveArenaTrialEnd({ friendlyActive: 3, enemyActive: 2, playerKnocked: false }, ARENA_TRIAL_TIME_LIMIT_SECONDS)).toEqual({ outcome: 'failure', reason: 'timeout' })
    expect(resolveArenaTrialEnd({ friendlyActive: 0, enemyActive: 2, playerKnocked: true }, 30)).toEqual({ outcome: 'failure', reason: 'eliminated' })
    expect(resolveArenaTrialEnd({ friendlyActive: 0, enemyActive: 0, playerKnocked: true }, 30)).toEqual({ outcome: 'victory' })
  })

  it('gates acceptance by rank, and a mid-fight save restores only the standing actors', () => {
    expect(createArenaTrialMission(profileAt('recruit'), 2, 'roman-colosseum')).toBeNull()
    expect(arenaTrialBlocker({ ...profileAt('captain'), activeMission: createArenaTrialMission(profileAt('captain'), 4, 'roman-colosseum')! }, 1)).not.toBeNull()
    const profile = profileAt('commander')
    const mission = createArenaTrialMission(profile, 5, 'viking-valhalla', 'trial-fixed')!
    const [downFriend, downEnemy] = [mission.friendlyActorIds[0], mission.targetActorIds[0]]
    mission.arenaTrial = { ...mission.arenaTrial!, stage: 'engaged', combatElapsed: 12, actors: {
      [downFriend]: { status: 'knocked', hp: 0, x: 0, z: 0, yaw: 0 }, [downEnemy]: { status: 'knocked', hp: 0, x: 0, z: 0, yaw: 0 },
      [mission.targetActorIds[1]]: { status: 'active', hp: 77, x: 3, z: 4, yaw: 1 } },
    player: { knocked: true, hp: 0, stamina: 50, x: 1, z: -14, yaw: 0 } }
    const storage = new MemoryStorage()
    const store = new CareerProfileStore(storage)
    expect(store.save({ ...profile, activeMission: mission })).toBe(true)
    const restored = store.load()!.activeMission!
    const plan = arenaTrialRestorablePlan(restored, restored.arenaTrial!)
    expect(plan.map(entry => entry.actorId)).not.toContain(downFriend)
    expect(plan.map(entry => entry.actorId)).not.toContain(downEnemy)
    expect(plan).toHaveLength(mission.friendlyActorIds.length + mission.targetActorIds.length - 2)
    expect(plan.find(entry => entry.actorId === mission.targetActorIds[1])?.saved).toMatchObject({ hp: 77, x: 3 })
    expect(restored.arenaTrial?.player?.knocked).toBe(true)
    const settled = { ...restored, arenaTrial: { ...restored.arenaTrial!, endReason: 'timeout' as const } }
    expect(store.save({ ...profile, activeMission: settled })).toBe(true)
    expect(store.load()!.activeMission!.arenaTrial!.endReason).toBe('timeout')
    const tampered = JSON.parse(storage.getItem('sagaburst_career_v2')!)
    tampered.activeMission.arenaTrial.actors['not-in-roster'] = { status: 'knocked', hp: 0, x: 0, z: 0, yaw: 0 }
    storage.setItem('sagaburst_career_v2', JSON.stringify(tampered))
    expect(store.load()?.activeMission).toBeUndefined()
  })

  it('saves height, ammo and shield durability exactly, keeping zero as spent and rejecting malformed checkpoints', () => {
    const profile = profileAt('commander')
    const mission = createArenaTrialMission(profile, 5, 'viking-valhalla', 'trial-gear')!
    const [archer] = mission.friendlyActorIds
    mission.arenaTrial = { ...mission.arenaTrial!, stage: 'engaged', combatElapsed: 5, actors: {
      [archer]: { status: 'active', hp: 40, x: 8, z: -20, yaw: 1, y: 5.5, ammo: 0, shieldImpact: 0 },
      [mission.friendlyActorIds[1]]: { status: 'active', hp: 90, x: 1, z: -20, yaw: 0 } },
    player: { knocked: false, hp: 33, stamina: 20, x: 0, z: -14, yaw: 0, y: 3.95, ammo: 0, shieldImpact: 0, shieldDurability: { shield_a: 0, shield_b: 12 },
      fall: { velocityY: -12.5, grounded: false, apexY: 17.9 } } }
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage)
    expect(store.save({ ...profile, activeMission: mission })).toBe(true)
    const restored = store.load()!.activeMission!.arenaTrial!
    expect(restored.actors[archer]).toMatchObject({ y: 5.5, ammo: 0, shieldImpact: 0 })
    expect(restored.actors[mission.friendlyActorIds[1]]).not.toHaveProperty('ammo')
    expect(restored.player).toMatchObject({ y: 3.95, ammo: 0, shieldImpact: 0, shieldDurability: { shield_a: 0, shield_b: 12 } })
    expect(restored.player?.fall).toEqual({ velocityY: -12.5, grounded: false, apexY: 17.9 })
    const bad = JSON.parse(storage.getItem('sagaburst_career_v2')!)
    bad.activeMission.arenaTrial.player.fall.grounded = 'no'
    storage.setItem('sagaburst_career_v2', JSON.stringify(bad))
    expect(store.load()?.activeMission).toBeUndefined()
    bad.activeMission.arenaTrial.player.fall.grounded = false
    bad.activeMission.arenaTrial.player.ammo = -1
    storage.setItem('sagaburst_career_v2', JSON.stringify(bad))
    expect(store.load()?.activeMission).toBeUndefined()
  })

  it('settles once with normal merit and leaves formal progress, duel progress and death counts untouched', () => {
    const profile = profileAt('captain')
    const mission = createArenaTrialMission(profile, 4, 'roman-colosseum', 'trial-claim')!
    const before = { ...profile, activeMission: mission }
    const first = claimCareerMission(before, mission.id, 'victory', stats)
    expect(first.meritAwarded).toBeGreaterThan(0)
    expect(first.profile.totalMerit).toBe(profile.totalMerit + first.meritAwarded)
    expect(first.profile.lifetimeStats.deaths).toBe(profile.lifetimeStats.deaths)
    expect(first.profile.duelHighestDefeatedTierByPreset).toEqual(profile.duelHighestDefeatedTierByPreset)
    expect(first.profile.completedCareerMissionTemplateIds).toEqual(profile.completedCareerMissionTemplateIds)
    expect(first.profile.careerMissionCompletionsByTier).toEqual(profile.careerMissionCompletionsByTier)
    const again = claimCareerMission(first.profile, mission.id, 'victory', stats)
    expect(again).toMatchObject({ alreadyClaimed: true, meritAwarded: 0 })
    expect(again.profile.totalMerit).toBe(first.profile.totalMerit)
    expect(arenaTrialBlocker(profileAt('commander'), 5 as ArenaTrialTier)).toBeNull()
  })

  it('正式試煉場景沿共用 Session 凍結保存失敗的結算，重試不換結果也不重發軍功', () => {
    vi.stubGlobal('document', { exitPointerLock() {}, getElementById: () => null })
    onTestFinished(() => { vi.unstubAllGlobals() })
    const profile = profileAt('captain')
    profile.activeMission = createArenaTrialMission(profile, 3, 'roman-colosseum', 'session-trial')!
    const storage = new MemoryStorage(), store = new CareerProfileStore(storage)
    expect(store.save(profile)).toBe(true)
    const result = vi.fn(), live = { ...stats }, capture = vi.fn(() => ({ player: { ...live }, squads: [] }))
    const player = { dead: false, spectatorOnly: false, hp: 100, blockingLevel: 1, armorBreakLevel: 1, clearTownAction() {}, setHp() {}, setMaxHp() {} }
    const session = new CareerArenaSession(profile, { noun: '試煉', store, skills: new SkillManager(), sound: {} as never,
      input: { clear() {} }, player: () => player,
      panel: { isOpen: false, show() {}, button() {}, close() {} }, openResult: result, leave() {} })
    const scene = Object.assign(Object.create(CareerArenaCombatScene.prototype) as { finish(outcome: 'victory' | 'failure'): void; update(dt: number): void }, {
      session, tracker: { snapshot: capture }, bodies: [], player, disposed: false,
      arena: { update() {} }, damageNumbers: { update() {} }, camera: {},
    })
    storage.failWrites = true
    scene.finish('victory')
    expect(session.pendingSettlement?.player.damageDealt).toBe(400)
    expect(result).not.toHaveBeenCalled()
    scene.update(1 / 60) // The real scene freezes before reaching any player, AI or projectile step.
    live.damageDealt = 2000
    storage.failWrites = false
    scene.finish('failure')
    const saved = store.load()!
    expect(saved.activeMission!.result).toMatchObject({ outcome: 'victory', stats: { damageDealt: 400 } })
    expect(result).toHaveBeenCalledOnce()
    expect(capture).toHaveBeenCalledOnce()
    scene.finish('victory')
    expect(store.load()!.totalMerit).toBe(saved.totalMerit)
  })

})
