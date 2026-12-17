import { personalSquadFixture } from '../helpers/personalSquadFixture'
import { careerRankFixture } from '../helpers/careerRankFixture'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { cloneCareerProfile, createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { areAllRetirementEnemiesDefeated, CareerRetirementFinaleOwner } from '../../src/career/CareerRetirementFinale'
import { hasCompleteRetirementMobilizationCheckpoint, retirementAssaultFormations, retirementGroundStaging, retirementMobilizationNeedsPreparation } from '../../src/career/CareerRetirementMobilization'
import type { CombatActorRef, CombatEvent, CombatTargetRef } from '../../src/combat/CombatAttribution'
import { Faction } from '../../src/combat/CombatFaction'
import { emptyPersonalContribution } from '../../src/combat/CommandMerit'
import { TOWN_RETIREMENT_EXTRACTION } from '../../src/town/TownBounds'
import { ownsTownRetirementRuntime, TownRetirementFinaleController } from '../../src/town/TownRetirementFinaleController'

// This suite owns phase/clock/latch decisions; native schema/store validation has
// real coverage in CareerRetirementMobilization and CareerRetirementPersistence. Keep that dependency explicit and isolated.
vi.mock('../../src/career/CareerRetirementMobilization', () => ({
  hasCompleteRetirementMobilizationCheckpoint: vi.fn(),
  retirementAssaultFormations: vi.fn(), retirementGroundStaging: vi.fn(), retirementMobilizationNeedsPreparation: vi.fn(),
}))
beforeEach(() => {
  vi.mocked(hasCompleteRetirementMobilizationCheckpoint).mockReset().mockReturnValue(true)
  vi.mocked(retirementAssaultFormations).mockReset()
  vi.mocked(retirementGroundStaging).mockReset()
  vi.mocked(retirementMobilizationNeedsPreparation).mockReset().mockReturnValue(false)
})

function finaleProfile(phase: 'mobilizing' | 'final-stand', combatElapsedSeconds = 0): CareerProfile {
  const profile = createCareerProfile('roman')
  Object.assign(profile, careerRankFixture(profile.faction, 'commander')); profile.totalMerit = 20000
  profile.personalSquad = personalSquadFixture(profile, [])
  profile.careerRetirement = { version: 1, phase, acceptedAt: 123, combatElapsedSeconds,
    mobilization: { version: 1, commandRevoked: true, refillCompleted: true, formationPrepared: true } }
  return profile
}

it('requires every canonical enemy to be observed dead without counting unrelated actors', () => {
  const expectedIds = new Set(['town-guard-1', 'town-guard-2'])
  const observed = new Map([
    ['town-guard-1', { dead: true }],
    ['unrelated-actor', { dead: false }],
  ])
  expect(areAllRetirementEnemiesDefeated(new Set(), observed)).toBe(false)
  expect(areAllRetirementEnemiesDefeated(expectedIds, observed)).toBe(false)
  observed.set('town-guard-2', { dead: false })
  expect(areAllRetirementEnemiesDefeated(expectedIds, observed)).toBe(false)
  observed.get('town-guard-2')!.dead = true
  expect(areAllRetirementEnemiesDefeated(expectedIds, observed)).toBe(true)
})

it('keeps only finale-owned counters across admission, checkpoint reload and a frozen completion retry', () => {
  let profile = finaleProfile('mobilizing')
  profile.personalSquad = personalSquadFixture(profile, [{ id: 'personal:owned', type: 'soldier' }])
  profile.personalSquadRuntime = { squadId: 'personal', memberIds: ['personal:owned', 'personal:unowned'],
    sceneKey: 'town-home', state: 'ACTIVE', members: { 'personal:owned': { status: 'deployed', hp: 10 } },
    contribution: { ...emptyPersonalContribution(), kills: 99 } }
  const player: CombatActorRef = { actorId: 'player', actorType: 'player', allegiance: Faction.PLAYER, characterFaction: 'roman' }
  const personal: CombatActorRef = { ...player, actorId: 'personal:owned', actorType: 'npc', squadId: 'personal', ownership: 'player-personal' }
  const enemy: CombatActorRef = { ...player, actorId: 'native', actorType: 'npc', allegiance: Faction.TOWN }
  const target: CombatTargetRef = { targetId: 'native', targetType: 'npc', name: 'Native', allegiance: Faction.TOWN }
  const killed = (source: CombatActorRef, victim = target): CombatEvent => ({ type: 'actor_killed', source, target: victim, method: 'projectile' })
  const damage = (source: CombatActorRef, victim: CombatTargetRef, amount: number): CombatEvent => ({
    type: 'damage_applied', source, target: victim, method: 'melee', requestedDamage: amount, appliedDamage: amount,
  })
  const zero = { damageDealt: 0, damageTaken: 0, kills: 0, structureDamage: 0, structuresDestroyed: 0, gateBreaches: 0 }
  let allowSave = true, emitWhileCapturing = false
  const complete = vi.fn()
  let controller: TownRetirementFinaleController
  const controllers: TownRetirementFinaleController[] = []
  onTestFinished(() => { for (const created of controllers) created.dispose() })
  const createController = () => {
    const created = new TownRetirementFinaleController({
      read: () => profile, publish: next => { profile = next }, privateFightersAlive: () => true,
      privateSquad: () => profile.personalSquadRuntime,
      residents: [{ spec: { id: 'native' }, npc: { combatantId: 'native', dead: false, combatOwnership: undefined,
        setCommandAllegiance() {}, setCommandSquad() {}, releaseOutpostRampartGarrison() {}, beginTownHostility() {} } }],
      mobilization: { formations: [{ id: 'formation', source: 'town-ground', actorIds: ['native'] }], reconcile: () => true },
      eagles: { beginRetirementFinalStand() {} }, betray() {}, complete, failed() {},
      capture: next => {
        next.retirementRuntime = { player: { position: { x: 0, y: 0, z: 0, yaw: 0 },
          hp: 20, stamina: 10, arrows: 3, shieldImpact: 0, mounted: false } }
        if (emitWhileCapturing) controller.recordEvent(killed(player))
      },
      save: next => {
        if (!allowSave) { next.retirementRuntime!.stats!.player.kills = 999; return false }
        return true
      },
    })
    controllers.push(created)
    return created
  }
  controller = createController()
  controller.recordEvent(killed(player))
  controller.beforeCombat(0, TOWN_RETIREMENT_EXTRACTION, false)
  expect(profile.retirementRuntime?.stats).toEqual({ player: zero, personal: zero })
  controller.recordEvent(damage(player, target, 4))
  controller.recordEvent(killed(player))
  controller.recordEvent(damage(personal, target, 7))
  controller.recordEvent(killed(personal))
  controller.recordEvent(damage(enemy, { targetId: 'player', targetType: 'player', name: 'Player' }, 5))
  controller.recordEvent(damage(enemy, { targetId: personal.actorId, targetType: 'npc', squadId: 'personal', name: 'Private' }, 3))
  controller.recordEvent(killed({ ...personal, actorId: 'personal:unowned' }))
  controller.recordEvent(killed({ ...personal, ownership: 'mission-official' }))
  controller.recordEvent(killed(player, { ...target, targetId: 'unrelated' }))
  controller.recordEvent(killed(personal, { ...target, allegiance: Faction.PLAYER }))
  const expected = { player: { ...zero, damageDealt: 4, damageTaken: 5, kills: 1 },
    personal: { ...zero, damageDealt: 7, damageTaken: 3, kills: 1 } }
  const checkpoint = cloneCareerProfile(profile)
  controller.captureStats(checkpoint)
  expect(checkpoint.retirementRuntime?.stats).toEqual(expected)
  controller.dispose()
  profile = checkpoint
  controller = createController()
  expect(controller.reconcile()).toBe(true)
  expect(controller.stats).toEqual(expected)
  // Membership, not current life, attributes a private projectile already in flight.
  profile.personalSquadRuntime!.members[personal.actorId].status = 'dead'
  controller.recordEvent(killed(personal))
  allowSave = false; emitWhileCapturing = true
  controller.beforeCombat(300, TOWN_RETIREMENT_EXTRACTION, false)
  controller.recordEvent(killed(player))
  expect(controller.frozen).toBe(true)
  expect(complete).not.toHaveBeenCalled()
  allowSave = true
  controller.beforeCombat(1, TOWN_RETIREMENT_EXTRACTION, false)
  expect(profile.retirementRuntime?.stats).toEqual({ player: expected.player, personal: { ...expected.personal, kills: 2 } })
  expect(profile.careerRetirement).toMatchObject({ phase: 'completed', outcome: 'escaped' })
  expect(profile.availableMerit).toBe(checkpoint.availableMerit)
  expect(profile.careerMissionCompletionsByTier).toEqual(checkpoint.careerMissionCompletionsByTier)
  expect(complete).toHaveBeenCalledOnce()
})




it('gives total friendly defeat priority over simultaneous enemy wipeout without advancing the clock', () => {
  // Total friendly defeat
  const defeatProfile = finaleProfile('final-stand', 12.5)
  const defeatOwner = new CareerRetirementFinaleOwner()
  const defeatFrame = { deltaSeconds: 42.5, playerPosition: TOWN_RETIREMENT_EXTRACTION, playerDead: true,
    privateFightersAlive: false, allTownEnemiesDefeated: true }
  defeatOwner.advance(defeatProfile, defeatFrame)
  expect(defeatOwner.outcome).toBe('fallen')
  const fallen = defeatOwner.retryCompletion(() => true)!
  expect(fallen.careerRetirement).toMatchObject({ phase: 'completed', outcome: 'fallen', combatElapsedSeconds: 12.5 })

})

it('leaves the final stand to the worker when this page only mirrors it, though its own save is in the final stand', () => {
  const home = { worldFaction: 'roman', profileFaction: 'roman', missionOnlyResidents: false }
  expect(ownsTownRetirementRuntime({ ...home, mirrorsRemoteBattle: false })).toBe(true)
  // A runtime here would never advance: its clock would stay at 05:00 and its kills at 0 over the worker's report.
  expect(ownsTownRetirementRuntime({ ...home, mirrorsRemoteBattle: true })).toBe(false)
})
