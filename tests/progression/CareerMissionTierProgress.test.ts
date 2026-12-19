import { careerRankFixture } from '../helpers/careerRankFixture'
import { commanderRetirementEligibility, startCommanderRetirement, type CommanderRetirementStartFailure } from '../../src/career/CareerRetirement'
import { COMMANDER_FOUR_GATE_DEFENSE_ID } from '../../src/career/CommanderFourGateDefenseRoster'
import { createActiveCareerMission } from '../../src/career/CareerMissionState'
import type { RaceRider } from '../../src/career/CareerRaceState'
import { describe, expect, it } from 'vitest'

import { cloneCareerProfile, createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { parseCareerProfile } from '../../src/career/CareerProfileStore'

const soldier = (): CareerProfile => ({ ...createCareerProfile('roman'), ...careerRankFixture('roman', 'soldier'), rank: 'soldier', totalMerit: 300, availableMerit: 300 })

describe('Home mission prerequisites by mission tier', () => {

  it('round-trips independent counters, sanitizes malformed values, and clones without sharing them', () => {
    const profile = soldier()
    profile.careerMissionCompletionsByTier = { 1: 7, 2: 4, 3: 0 }
    const loaded = parseCareerProfile(JSON.parse(JSON.stringify(profile)))!
    const copy = cloneCareerProfile(loaded)
    copy.careerMissionCompletionsByTier![2] = 5
    expect(loaded.careerMissionCompletionsByTier).toEqual({ 1: 7, 2: 4, 3: 0 })
    expect(parseCareerProfile({ ...profile, careerMissionCompletionsByTier: { 1: -1, 2: 5.9, 3: 100 } })?.careerMissionCompletionsByTier).toEqual({ 1: 0, 2: 5, 3: 100 })
  })
})

// One qualification predicate: each requirement must be necessary, not an alternative.
it('requires formal Commander appointment, ten Tier 5 wins and a recorded Four-Gate victory for retirement', () => {
  const profile: CareerProfile = { ...createCareerProfile('roman'), ...careerRankFixture('roman', 'commander'), rank: 'commander', totalMerit: 20000,
    careerMissionCompletionsByTier: { 1: 50, 4: 50, 5: 10 },
    completedCareerMissionTemplateIds: [COMMANDER_FOUR_GATE_DEFENSE_ID] }
  profile.lifetimeStats.victories = 100
  const qualified = { eligible: true, commanderVictories: 10, requiredVictories: 10, fourGateDefenseCompleted: true }
  expect(commanderRetirementEligibility(profile)).toEqual(qualified)
  expect(commanderRetirementEligibility({ ...profile, ...careerRankFixture((profile).faction, 'captain'), rank: 'captain' }).eligible).toBe(false)
  expect(commanderRetirementEligibility({ ...profile, careerMissionCompletionsByTier: { 5: 9 } }).eligible).toBe(false)
  expect(commanderRetirementEligibility({ ...profile, completedCareerMissionTemplateIds: [] }).eligible).toBe(false)
  expect(commanderRetirementEligibility({ ...profile, careerRetirement: {
    version: 1, phase: 'completed', acceptedAt: 0, combatElapsedSeconds: 42.5, outcome: 'fallen',
  } })).toEqual(qualified)
})

it('stages an isolated departing checkpoint only when every retirement start permission is present', () => {
  const profile: CareerProfile = { ...createCareerProfile('roman'), ...careerRankFixture('roman', 'commander'), rank: 'commander', totalMerit: 20000,
    availableMerit: 0, careerMissionCompletionsByTier: { 5: 10 },
    completedCareerMissionTemplateIds: [COMMANDER_FOUR_GATE_DEFENSE_ID] }
  const original = cloneCareerProfile(profile)
  const result = startCommanderRetirement(profile, 0)
  expect(result.started).toBe(true)
  expect(result.profile.careerRetirement).toEqual({ version: 1, phase: 'departing', acceptedAt: 0, combatElapsedSeconds: 0 })
  expect(result.profile).not.toBe(profile)
  expect(result.profile.ownedWeapons).not.toBe(profile.ownedWeapons)
  expect(profile).toEqual(original)

  // Each conjunct is necessary; this is one gate, not a matrix of mission/rank variants.
  const reject = (current: CareerProfile, reason: CommanderRetirementStartFailure, acceptedAt = 0) => {
    const rejected = startCommanderRetirement(current, acceptedAt)
    expect(rejected).toEqual({ started: false, profile: current, reason })
    expect(rejected.profile).toBe(current)
  }
  reject(result.profile, 'already-started')
  reject({ ...profile, careerMissionCompletionsByTier: { 5: 9 } }, 'not-eligible')
  reject({ ...profile, activeMission: createActiveCareerMission('recruit-bandits-01', 0, 1, 0, 'active') }, 'mission-active')
  reject({ ...profile, activeOutpostMission: { id: 'outpost', kind: 'outpost-defense', stageId: 1, acceptedAt: 0 } }, 'mission-active')
  const rider: RaceRider = { actorId: 'player', mountId: 'horse', position: { x: 0, y: 0, z: 0, yaw: 0 },
    mountPosition: { x: 0, y: 0, z: 0, yaw: 0 }, hp: 100, mountHp: 100, stamina: 100, mounted: true, dead: false, checkpoint: 0 }
  reject({ ...profile, activeRace: { version: 1, deployed: true, id: 'race', raceId: 'race-1', scheduleVersion: 3, phase: 'countdown',
    countdownSeconds: 10, elapsedSeconds: 0, gameSeconds: 0, phaseSeconds: 0, waypoint: 0,
    player: rider, opponent: { ...rider, actorId: 'opponent' } } }, 'race-active')
  reject({ ...profile, townEvent: { id: 'hostile-town', state: 'hostile' } }, 'town-hostile')
  reject(profile, 'invalid-time', Number.POSITIVE_INFINITY)
  reject(profile, 'invalid-time', Number.NaN)
  reject(profile, 'invalid-time', -1)
  reject(profile, 'invalid-time', 0.5)
})
