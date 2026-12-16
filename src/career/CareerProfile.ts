import type { PlayerMountId } from '../battle/BattleConfig'
import type { BattleStatsSnapshot } from '../combat/BattleStatsTracker'
import { createDefaultSkillState, normalizeSkillState } from '../rpg/SkillManager'
import type { CharacterFaction } from '../world/CharacterVisuals'
import { cloneOfficialCommandAuthority, cloneTownCommandSquad } from './CareerCommandAuthority'
import { grantCommanderMelee } from './CareerCommanderEquipment'
import type { CareerDuelTier } from './CareerDuelState'
import { addCareerItem, careerItemTotal, isTradableCareerItem, MAX_PLAYER_OWNED_XONGKORO, normalizeCareerInventory } from './CareerInventory'
import { calculateRecruitMissionMerit } from './CareerMissionMeritPolicy'
import type { ActiveCareerMission, CareerMissionOutcome } from './CareerMissionState'
import { careerMissionTierForTemplateId, type CareerMissionTier } from './CareerMissionTier'
import { clonePersonalMission } from './CareerPersonalSquadMission'
import { clonePersonalSkills, clonePersonalSquadSkillXp, creditPersonalSquadSkillXp, type PersonalSquadSkillXp } from './PersonalSquadSkills'
import type { CareerBattleClaim, CareerBattleResult, CareerMissionClaim, CareerMountId, CareerProfile, CareerPurchaseRequest, CareerPurchaseResult, CareerPurchaseTier, CareerRank } from './CareerProfileTypes'
import { careerShopProduct } from './CareerShopCatalog'
import { hasFormalVictoryEvidence, recordCareerStoryFormalVictory, recordCareerStoryPurchase, settleCareerStoryEvent } from './CareerStoryEvents'
import { cloneTownEquipment } from './CareerTownEquipmentState'
import { claimCareerTutorialReward, createCareerTutorialState, recordCareerTutorialAppointment, recordCareerTutorialMissionSettlement, recordCareerTutorialOperation, recordCareerTutorialPurchase } from './CareerTutorialState'
import { cloneCivilianCommandSquad } from './CivilianCommandAuthority'
import { evaluateFourGateObjective } from './FourGateSiegeObjectives'
import { calculateMerit } from './MeritCalculator'

// The Career profile model lives in a type-only module that emits no JavaScript; this facade keeps every existing import path.
export type * from './CareerProfileTypes'

export function canonicalCareerMountId(id: CareerMountId): PlayerMountId {
  return id
}

export function ownsCareerHorse(profile: Pick<CareerProfile, 'ownedMounts'>): boolean {
  return profile.ownedMounts.includes('horse')
}

export const CAREER_RANK_THRESHOLDS: Readonly<Record<CareerRank, number>> = {
  recruit: 0,
  soldier: 300,
  veteran: 900,
  captain: 5000,
  commander: 20000,
}

/** Player-facing rank names; internal rank IDs stay unchanged for saves. */
export const CAREER_RANK_LABELS: Readonly<Record<CareerRank, string>> = {
  recruit: '新兵', soldier: '士兵', veteran: '老兵', captain: '隊長', commander: '指揮官',
}

export const CAREER_PURCHASE_TIER_BY_RANK: Readonly<Record<CareerRank, CareerPurchaseTier>> = {
  recruit: 1,
  soldier: 2,
  veteran: 3,
  captain: 4,
  commander: 5,
}

export const MAX_BULK_PURCHASE_QUANTITY = 20

export function createCareerProfile(faction: CharacterFaction): CareerProfile {
  return {
    version: 2,
    inventory: { version: 1, quantities: {} },
    careerMissionCompletionsByTier: { 1: 0, 2: 0, 3: 0 },
    raceScheduleVersion: 3,
    faction,
    tutorial: createCareerTutorialState(),
    careerStory: { version: 1, events: {} },
    totalMerit: 0,
    availableMerit: 0,
    rank: 'recruit',
    eliteClass: null,
    horseAppearanceVariant: 0,
    skills: createDefaultSkillState(),
    enlistmentMeritBase: 0,
    ownedWeapons: [],
    ownedArmors: [],
    ownedMounts: [],
    ownedHeroes: [],
    lifetimeStats: {
      battles: 0,
      victories: 0,
      deaths: 0,
      kills: 0,
      damage: 0,
      structureDamage: 0,
      breaches: 0,
    },
    claimedBattleIds: [],
  }
}

export function resolveCareerRank(totalMerit: number): CareerRank {
  const value = Math.max(0, Math.floor(totalMerit))
  if (value >= CAREER_RANK_THRESHOLDS.commander) return 'commander'
  if (value >= CAREER_RANK_THRESHOLDS.captain) return 'captain'
  if (value >= CAREER_RANK_THRESHOLDS.veteran) return 'veteran'
  if (value >= CAREER_RANK_THRESHOLDS.soldier) return 'soldier'
  return 'recruit'
}

export function getCareerPurchaseTier(rank: CareerRank): CareerPurchaseTier {
  return CAREER_PURCHASE_TIER_BY_RANK[rank]
}

export function isCareerPurchaseTierUnlocked(
  profile: Pick<CareerProfile, 'rank'>,
  tier: CareerPurchaseTier,
): boolean {
  return tier <= getCareerPurchaseTier(profile.rank)
}

export function claimCareerBattle(
  current: CareerProfile,
  result: CareerBattleResult,
  damagePolicy: 'battle' | 'mission' = 'battle',
): CareerBattleClaim {
  const battleId = result.battleId.trim()
  if (!battleId) throw new Error('Career battleId must not be empty')

  const previousRank = current.rank
  const meritBreakdown = calculateMerit(result.stats.meritPlayer
    ? { ...result.stats, player: { ...result.stats.meritPlayer, survived: result.stats.player.survived } }
    : result.stats, result.outcome, result.role, damagePolicy)

  if (current.claimedBattleIds.includes(battleId)) {
    return {
      profile: cloneCareerProfile(current),
      meritAwarded: 0,
      meritBreakdown,
      alreadyClaimed: true,
      previousRank,
      newRank: previousRank,
    }
  }

  const structureDamage = result.role === 'offense'
    ? Math.max(0, result.stats.player.structureDamage)
    : 0
  const breaches = result.role === 'offense'
    ? Math.max(0, Math.floor(result.stats.player.gateBreaches))
    : 0

  const totalMerit = current.totalMerit + meritBreakdown.total
  const availableMerit = current.availableMerit + meritBreakdown.total
  const newRank = current.rank

  const profile = cloneCareerProfile(current)
  profile.totalMerit = totalMerit
  profile.availableMerit = availableMerit
  profile.rank = newRank
  profile.claimedBattleIds.push(battleId)
  if (current.activeOutpostMission?.id === battleId) recordCareerTutorialMissionSettlement(profile, battleId)
  profile.lifetimeStats.battles += 1
  if (result.outcome === 'victory') profile.lifetimeStats.victories += 1
  if (!result.stats.player.survived) profile.lifetimeStats.deaths += 1
  profile.lifetimeStats.kills += Math.max(0, Math.floor(result.stats.player.kills))
  profile.lifetimeStats.damage += Math.max(0, result.stats.player.damageDealt)
  profile.lifetimeStats.structureDamage += structureDamage
  profile.lifetimeStats.breaches += breaches

  return {
    profile,
    meritAwarded: meritBreakdown.total,
    meritBreakdown,
    alreadyClaimed: false,
    previousRank,
    newRank,
  }
}

/** One player's merit for a formal mission kind and outcome; shared by the claim and a co-op guest's own award. */
function careerMissionIsOffense(kind: ActiveCareerMission['kind']): boolean {
  return kind === 'cavalry-sweep' || kind === 'veteran-outpost-assault' || kind === 'captain-eagle-battle'
    || kind === 'commander-sky-raid' || kind === 'commander-decapitation' || kind === 'commander-six-feline-cavalry' || kind === 'commander-iron-legion' || kind === 'heavy-cavalry-field'
}
export function careerMissionMerit(kind: ActiveCareerMission['kind'], outcome: CareerMissionOutcome, contribution: BattleStatsSnapshot['player']) {
  const offense = careerMissionIsOffense(kind)
    ? calculateMerit({ player: contribution, squads: [] }, outcome === 'victory' ? 'victory' : 'defeat', 'offense', 'mission') : null
  const defense = kind === 'captain-outpost-defense' || kind === 'commander-outpost-last-stand' || kind === 'commander-bridgehead-battle'
    || kind === 'commander-four-gate-defense'
    ? calculateMerit({ player: contribution, squads: [] }, outcome === 'victory' ? 'victory' : 'defeat', 'defense', 'mission') : null
  const battleMerit = offense ?? defense
  return battleMerit ? { damage: battleMerit.characterDamage + battleMerit.structureDamage, kills: battleMerit.kills, contribution: battleMerit.victory + battleMerit.survival + battleMerit.gateBreaches, total: battleMerit.total } : calculateRecruitMissionMerit(contribution, outcome)
}

export function claimCareerMission(
  current: CareerProfile,
  missionId: string,
  outcome: CareerMissionOutcome,
  stats: BattleStatsSnapshot['player'],
  meritStats: BattleStatsSnapshot['player'] = stats,
  personalSkillXp: PersonalSquadSkillXp | undefined = current.activeMission?.personalSquad?.contribution.skillXp,
): CareerMissionClaim {
  const active = current.activeMission
  if (!active || active.id !== missionId) {
    return { profile: cloneCareerProfile(current), meritAwarded: 0, alreadyClaimed: false }
  }
  if (current.claimedBattleIds.includes(missionId)) {
    return { profile: cloneCareerProfile(current), meritAwarded: 0, alreadyClaimed: true }
  }

  if (active.duelFailureReason === 'illegal_attack') outcome = 'failure'
  if (active.duelTutorialCareerId) {
    if (active.duelTutorialCareerId !== current.tutorial?.careerId || active.kind !== 'duel') {
      return { profile: cloneCareerProfile(current), meritAwarded: 0, alreadyClaimed: false }
    }
    const profile = cloneCareerProfile(current)
    if (!profile.tutorial!.duelOutcome) profile.tutorial!.duelOutcome = outcome === 'victory' ? 'victory' : 'defeat'
    const meritAwarded = claimCareerTutorialReward(profile, 'duel')
    recordCareerTutorialOperation(profile, 'town', 'duel')
    profile.claimedBattleIds.push(missionId)
    profile.activeMission = { ...profile.activeMission!, phase: 'RESULT', result: {
      outcome, stats: { ...stats }, merit: { damage: 0, kills: 0, contribution: meritAwarded, total: meritAwarded }, claimed: true,
    } }
    return { profile, meritAwarded, alreadyClaimed: false }
  }

  const contribution = { ...meritStats, damageTaken: stats.damageTaken, survived: stats.survived }
  const profile = cloneCareerProfile(current)
  // The veteran's invitation settles in this same claim: its fixed award replaces the damage/kill reward of this one trial.
  const storyMerit = active.storyEventId && active.kind === 'arena-squad-trial'
    ? settleCareerStoryEvent(profile, active.storyEventId, missionId, outcome === 'victory' ? 'victory' : 'defeat') : null
  const battleMerit = storyMerit !== null ? { damage: 0, kills: 0, contribution: storyMerit, total: storyMerit }
    : careerMissionMerit(active.kind, outcome, contribution)
  const objectiveEval = active.kind === 'commander-four-gate-defense'
    ? evaluateFourGateObjective(active.templateId, active.fourGateDefense?.objectiveProgress, stats, contribution) : undefined
  const objectiveMerit = objectiveEval?.achieved ? objectiveEval.bonusMerit : 0
  const merit = {
    ...battleMerit,
    ...(objectiveEval ? { objective: objectiveMerit } : {}),
    total: battleMerit.total + objectiveMerit,
  }
  profile.totalMerit += merit.total
  profile.availableMerit += merit.total
  profile.claimedBattleIds.push(missionId)
  // Private-squad skill XP is credited in the same save as the claim; the claim guard above keeps it to once.
  if (active.personalSquad) creditPersonalSquadSkillXp(profile.personalSquad?.members, personalSkillXp)
  const arenaTrial = active.kind === 'arena-squad-trial'
  if (active.kind !== 'duel' && !arenaTrial) recordCareerTutorialMissionSettlement(profile, missionId)
  profile.lifetimeStats.battles += 1
  if (outcome === 'victory') {
    profile.lifetimeStats.victories += 1
    if (active.kind === 'duel') {
      if (active.duelMode === 'unarmed' && active.duelTier) {
        profile.unarmedDuelHighestDefeatedTier = Math.max(profile.unarmedDuelHighestDefeatedTier ?? 0, active.duelTier) as CareerDuelTier
      } else if (active.duelPresetId && active.duelTier) {
        profile.duelHighestDefeatedTierByPreset = {
          ...profile.duelHighestDefeatedTierByPreset,
          [active.duelPresetId]: Math.max(profile.duelHighestDefeatedTierByPreset?.[active.duelPresetId] ?? 0, active.duelTier) as CareerDuelTier,
        }
      }
    } else if (!arenaTrial) recordCareerMissionCompletion(profile, careerMissionTierForTemplateId(active.templateId))
    if ((active.kind?.startsWith('veteran-') || active.templateId.startsWith('captain-') || active.templateId.startsWith('commander-'))
      && !(profile.completedCareerMissionTemplateIds ?? []).includes(active.templateId)) {
      profile.completedCareerMissionTemplateIds = [...(profile.completedCareerMissionTemplateIds ?? []), active.templateId]
    }
  }
  // A knocked-out trial player is not a casualty.
  if (!stats.survived && !arenaTrial) profile.lifetimeStats.deaths += 1
  profile.lifetimeStats.kills += Math.max(0, Math.floor(stats.kills))
  profile.lifetimeStats.damage += Math.max(0, stats.damageDealt)
  if (careerMissionIsOffense(active.kind)) {
    profile.lifetimeStats.structureDamage += Math.max(0, stats.structureDamage)
    profile.lifetimeStats.breaches += Math.max(0, Math.floor(stats.gateBreaches))
  }
  // The profile clone above already holds its own copy of the mission (a four-gate battle's every
  // soldier record); settle that copy instead of cloning the caller's records a second time.
  const settled = profile.activeMission!
  // The result screen reads the XP this claim credited, even when the claim had a fresher snapshot than the save.
  if (settled.personalSquad && personalSkillXp) settled.personalSquad = { ...settled.personalSquad,
    contribution: { ...settled.personalSquad.contribution, skillXp: clonePersonalSquadSkillXp(personalSkillXp) } }
  profile.activeMission = {
    ...settled,
    phase: 'RESULT',
    ...(settled.fourGateDefense ? { fourGateDefense: { ...settled.fourGateDefense, phase: 'RESULT' as const } } : {}),
    result: { outcome, stats: { ...stats }, merit, claimed: true,
      ...(active.personalSquad || active.officialSquad ? { meritStats: contribution } : {}),
      ...(objectiveEval ? { objective: { achieved: objectiveEval.achieved, merit: objectiveMerit, summary: objectiveEval.summary } } : {}) },
  }
  return { profile, meritAwarded: merit.total, alreadyClaimed: false }
}

export function clearCareerMission(current: CareerProfile, missionId: string): CareerProfile {
  const duel = current.activeMission
  if (duel?.id !== missionId) return cloneCareerProfile(current)
  // The cleared mission is dropped, so its records (a four-gate battle holds every soldier's) are never copied.
  const profile = cloneCareerProfile({ ...current, activeMission: undefined })
  delete profile.activeMission
  const home = duel.duelTier === 5 ? duel.duelCommanderHome : undefined
  if (home) profile.townCommanderRecovery = { ...home, faction: profile.faction }
  if (duel.duelMode === 'unarmed' && duel.duelTier !== 5 && duel.duelCommanderHome && duel.duelOpponentActorId)
    profile.townDuelResidentRecovery = { ...duel.duelCommanderHome, faction: profile.faction, actorId: duel.duelOpponentActorId }
  return profile
}

export function careerMissionCompletionsForTier(profile: CareerProfile, tier: CareerMissionTier): number {
  return profile.careerMissionCompletionsByTier?.[tier] ?? 0
}

export function recordCareerMissionCompletion(profile: CareerProfile, tier: CareerMissionTier): void {
  // The canonical formal-victory counter is also the first-victory story trigger; evidence is read before counting.
  recordCareerStoryFormalVictory(profile, hasFormalVictoryEvidence(profile))
  const counts: Partial<Record<CareerMissionTier, number>> = {
    1: careerMissionCompletionsForTier(profile, 1),
    2: careerMissionCompletionsForTier(profile, 2),
    3: careerMissionCompletionsForTier(profile, 3),
    ...(tier >= 4 || profile.careerMissionCompletionsByTier?.[4] !== undefined ? { 4: careerMissionCompletionsForTier(profile, 4) } : {}),
    ...(tier === 5 || profile.careerMissionCompletionsByTier?.[5] !== undefined ? { 5: careerMissionCompletionsForTier(profile, 5) } : {}),
  }
  counts[tier] = (counts[tier] ?? 0) + 1
  profile.careerMissionCompletionsByTier = counts
  profile.careerMissionCompletions = (profile.careerMissionCompletions ?? 0) + 1
}

export function purchaseCareerContent(
  current: CareerProfile,
  request: CareerPurchaseRequest,
): CareerPurchaseResult {
  const id = typeof request.id === 'string' ? request.id.trim() : ''
  if (!id || request.kind !== 'hero' && !isTradableCareerItem(id)) {
    return {
      profile: cloneCareerProfile(current),
      purchased: false,
      spentMerit: 0,
      reason: 'invalid-id',
    }
  }
  if (!Number.isSafeInteger(request.cost) || request.cost < 0) {
    return {
      profile: cloneCareerProfile(current),
      purchased: false,
      spentMerit: 0,
      reason: 'invalid-cost',
    }
  }

  // Only catalog-backed shop goods have rank-free purchase rights. Never trust caller prices or tiers.
  const item = request.kind === 'hero' ? undefined : careerShopProduct(id)
  if (request.kind !== 'hero' && (!item || item.category !== request.kind)) {
    return { profile: cloneCareerProfile(current), purchased: false, spentMerit: 0, reason: 'invalid-id' }
  }
  if (item && request.cost !== item.price) {
    return { profile: cloneCareerProfile(current), purchased: false, spentMerit: 0, reason: 'invalid-cost' }
  }
  if (item && request.requiredTier !== item.tier) {
    return { profile: cloneCareerProfile(current), purchased: false, spentMerit: 0, reason: 'invalid-tier' }
  }
  const quantity = request.quantity ?? 1
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_BULK_PURCHASE_QUANTITY
    || request.kind === 'hero' && quantity !== 1) {
    return { profile: cloneCareerProfile(current), purchased: false, spentMerit: 0, reason: 'invalid-quantity' }
  }
  const totalCost = request.cost * quantity
  if (!Number.isSafeInteger(totalCost)) {
    return { profile: cloneCareerProfile(current), purchased: false, spentMerit: 0, reason: 'invalid-cost' }
  }

  const profile = cloneCareerProfile(current)
  if ((!item || item.id === 'xongkoro') && !isCareerPurchaseTierUnlocked(profile, request.requiredTier)) {
    return {
      profile,
      purchased: false,
      spentMerit: 0,
      reason: 'tier-locked',
    }
  }
  // Cap the canonical quantity, not active actors or lifetime purchases. Legacy excess stays owned.
  if (id === 'xongkoro' && careerItemTotal(profile, id) + quantity > MAX_PLAYER_OWNED_XONGKORO) {
    return { profile, purchased: false, spentMerit: 0, reason: 'ownership-limit' }
  }
  const target = request.kind === 'weapon'
    ? profile.ownedWeapons as string[]
    : request.kind === 'armor'
      ? profile.ownedArmors as string[]
      : request.kind === 'mount'
        ? profile.ownedMounts as string[]
        : profile.ownedHeroes as string[]

  if (request.kind === 'hero' && target.includes(id)) {
    return {
      profile,
      purchased: false,
      spentMerit: 0,
      reason: 'already-owned',
    }
  }
  if (profile.availableMerit < totalCost) {
    return {
      profile,
      purchased: false,
      spentMerit: 0,
      reason: 'insufficient-merit',
    }
  }

  if (request.kind !== 'hero' && !Number.isSafeInteger(careerItemTotal(profile, id) + quantity)) {
    return { profile, purchased: false, spentMerit: 0, reason: 'invalid-quantity' }
  }
  const hadHorse = ownsCareerHorse(profile) || profile.tutorial?.purchases.horse === true
  profile.availableMerit -= totalCost
  if (request.kind === 'hero') target.push(id)
  else { normalizeCareerInventory(profile); addCareerItem(profile, id, quantity) }
  recordCareerTutorialPurchase(profile, request.kind, id)
  recordCareerStoryPurchase(profile, request.kind, id, hadHorse)

  return {
    profile,
    purchased: true,
    spentMerit: totalCost,
  }
}

export function cloneCareerProfile(profile: CareerProfile): CareerProfile {
  return {
    ...profile,
    ...(profile.unlockedCareerClasses ? { unlockedCareerClasses: [...profile.unlockedCareerClasses] } : {}),
    ...(profile.unlockedT4Classes ? { unlockedT4Classes: [...profile.unlockedT4Classes] } : {}),
    ...(profile.tutorial ? { tutorial: structuredClone(profile.tutorial) } : {}),
    ...(profile.careerStory ? { careerStory: structuredClone(profile.careerStory) } : {}),
    ...(profile.retirementTowerGuards ? { retirementTowerGuards: structuredClone(profile.retirementTowerGuards) } : {}),
    ...(profile.retirementRuntime ? { retirementRuntime: structuredClone(profile.retirementRuntime) } : {}),
    ...(profile.careerRetirement ? { careerRetirement: { ...profile.careerRetirement, ...(profile.careerRetirement.mobilization ? { mobilization: { ...profile.careerRetirement.mobilization } } : {}) } } : {}),
    ...(profile.racePlayerState ? { racePlayerState: structuredClone(profile.racePlayerState) } : {}),
    ...(profile.activeRace ? { activeRace: structuredClone(profile.activeRace) } : {}),
    ...(profile.raceRecords ? { raceRecords: structuredClone(profile.raceRecords) } : {}),
    ...(profile.completedRaceIds ? { completedRaceIds: [...profile.completedRaceIds] } : {}),
    ...(profile.raceBestSeconds ? { raceBestSeconds: { ...profile.raceBestSeconds } } : {}),
    ...(profile.townDuelResidentRecovery ? { townDuelResidentRecovery: { ...profile.townDuelResidentRecovery } } : {}),
    ...(profile.townCommanderRecovery ? { townCommanderRecovery: { ...profile.townCommanderRecovery } } : {}),
    ...(profile.townCommandSquad ? { townCommandSquad: cloneTownCommandSquad(profile.townCommandSquad) } : {}),
    ...(profile.civilianCommandSquad ? { civilianCommandSquad: cloneCivilianCommandSquad(profile.civilianCommandSquad) } : {}),
    ...(profile.enemyEaglePatrols ? { enemyEaglePatrols: structuredClone(profile.enemyEaglePatrols) } : {}),
    ...(profile.townEagleGarrisons ? { townEagleGarrisons: structuredClone(profile.townEagleGarrisons) } : {}),
    ...(profile.playerAerialState ? { playerAerialState: structuredClone(profile.playerAerialState) } : {}),
    ...(profile.townOutskirts ? { townOutskirts: structuredClone(profile.townOutskirts) } : {}),
    ...(profile.townPatrols ? { townPatrols: structuredClone(profile.townPatrols) } : {}),
    ...(profile.townEquipment ? { townEquipment: cloneTownEquipment(profile.townEquipment) } : {}),
    ...(profile.inventory ? { inventory: { version: 1, quantities: { ...profile.inventory.quantities } } } : {}),
    skills: normalizeSkillState(profile.skills),
    ...(profile.personalSquad ? { personalSquad: { members: profile.personalSquad.members.map(member => ({ ...member, ...(member.equipment ? { equipment: { ...member.equipment } } : {}),
      ...(member.skills ? { skills: clonePersonalSkills(member.skills) } : {}) })) } } : {}),
    ...(profile.personalSquadRuntime ? { personalSquadRuntime: clonePersonalMission(profile.personalSquadRuntime) } : {}),
    ...(profile.activeOutpostMission ? { activeOutpostMission: {
      ...profile.activeOutpostMission,
      ...(profile.activeOutpostMission.personalSquad ? { personalSquad: clonePersonalMission(profile.activeOutpostMission.personalSquad) } : {}),
      ...(profile.activeOutpostMission.officialSquad ? { officialSquad: cloneOfficialCommandAuthority(profile.activeOutpostMission.officialSquad) } : {}),
      ...(profile.activeOutpostMission.battle ? { battle: structuredClone(profile.activeOutpostMission.battle) } : {}),
    } } : {}),
    ...(profile.completedOutpostStages ? { completedOutpostStages: [...profile.completedOutpostStages] } : {}),
    ...(profile.outpostBattleRecords ? { outpostBattleRecords: profile.outpostBattleRecords.map(record => ({ ...record, stats: { ...record.stats }, merit: { ...record.merit }, ...(record.meritStats ? { meritStats: { ...record.meritStats } } : {}) })) } : {}),
    ...(profile.equipment ? { equipment: { ...profile.equipment } } : {}),
    ...(profile.townEvent ? { townEvent: { ...profile.townEvent, ...(profile.townEvent.authorizedTownCommandActorIds ? { authorizedTownCommandActorIds: [...profile.townEvent.authorizedTownCommandActorIds] } : {}), ...(profile.townEvent.deadActorIds ? { deadActorIds: [...profile.townEvent.deadActorIds] } : {}), ...(profile.townEvent.destroyedBuildingIds ? { destroyedBuildingIds: [...profile.townEvent.destroyedBuildingIds] } : {}) } } : {}),
    ...(profile.townDialogueSeen ? { townDialogueSeen: [...profile.townDialogueSeen] } : {}),
    ...(profile.careerMissionCompletionsByTier ? { careerMissionCompletionsByTier: { ...profile.careerMissionCompletionsByTier } } : {}),
    ...(profile.duelHighestDefeatedTierByPreset ? { duelHighestDefeatedTierByPreset: { ...profile.duelHighestDefeatedTierByPreset } } : {}),
    ...(profile.activeMission ? { activeMission: {
      ...profile.activeMission,
      targetActorIds: [...profile.activeMission.targetActorIds],
      friendlyActorIds: [...profile.activeMission.friendlyActorIds],
      ...(profile.activeMission.prisonBreak ? { prisonBreak: structuredClone(profile.activeMission.prisonBreak) } : {}),
      ...(profile.activeMission.duelCommanderHome ? { duelCommanderHome: { ...profile.activeMission.duelCommanderHome } } : {}),
      ...(profile.activeMission.duelTravel ? { duelTravel: structuredClone(profile.activeMission.duelTravel) } : {}),
      ...(profile.activeMission.officialSquad ? { officialSquad: cloneOfficialCommandAuthority(profile.activeMission.officialSquad) } : {}),
      ...(profile.activeMission.patrolOutskirts ? { patrolOutskirts: structuredClone(profile.activeMission.patrolOutskirts) } : {}),
      ...(profile.activeMission.patrolAmbient ? { patrolAmbient: cloneOfficialCommandAuthority(profile.activeMission.patrolAmbient) } : {}),
      ...(profile.activeMission.patrolKilledActorIds ? { patrolKilledActorIds: [...profile.activeMission.patrolKilledActorIds] } : {}),
      ...(profile.activeMission.patrolReturnStates ? { patrolReturnStates: { ...profile.activeMission.patrolReturnStates } } : {}),
      ...(profile.activeMission.battle ? { battle: structuredClone(profile.activeMission.battle) } : {}),
      ...(profile.activeMission.fourGateDefense ? { fourGateDefense: structuredClone(profile.activeMission.fourGateDefense) } : {}),
      ...(profile.activeMission.bridgeBattle ? { bridgeBattle: structuredClone(profile.activeMission.bridgeBattle) } : {}),
      ...(profile.activeMission.bridgeDeployment ? { bridgeDeployment: { ...profile.activeMission.bridgeDeployment } } : {}),
      ...(profile.activeMission.felineBattle ? { felineBattle: structuredClone(profile.activeMission.felineBattle) } : {}),
      ...(profile.activeMission.eagleBattle ? { eagleBattle: structuredClone(profile.activeMission.eagleBattle) } : {}),
      ...(profile.activeMission.arenaTrial ? { arenaTrial: structuredClone(profile.activeMission.arenaTrial) } : {}),
      ...(profile.activeMission.personalSquad ? { personalSquad: clonePersonalMission(profile.activeMission.personalSquad) } : {}),
      ...(profile.activeMission.deadTargetActorIds ? { deadTargetActorIds: [...profile.activeMission.deadTargetActorIds] } : {}),
      ...(profile.activeMission.deadFriendlyActorIds ? { deadFriendlyActorIds: [...profile.activeMission.deadFriendlyActorIds] } : {}),
      ...(profile.activeMission.deadCivilianActorIds ? { deadCivilianActorIds: [...profile.activeMission.deadCivilianActorIds] } : {}),
      ...(profile.activeMission.playerStats ? { playerStats: { ...profile.activeMission.playerStats } } : {}),
      ...(profile.activeMission.mountState ? { mountState: {
        ...profile.activeMission.mountState,
        hp: { ...profile.activeMission.mountState.hp },
        ...(profile.activeMission.mountState.armorImpact ? { armorImpact: { ...profile.activeMission.mountState.armorImpact } } : {}),
        unavailable: [...profile.activeMission.mountState.unavailable],
      } } : {}),
      ...(profile.activeMission.result ? { result: {
        ...profile.activeMission.result,
        stats: { ...profile.activeMission.result.stats },
        merit: { ...profile.activeMission.result.merit },
        ...(profile.activeMission.result.meritStats ? { meritStats: { ...profile.activeMission.result.meritStats } } : {}),
        ...(profile.activeMission.result.defense ? { defense: { ...profile.activeMission.result.defense } } : {}),
      } } : {}),
      ...(profile.activeMission.civilianActorIds ? { civilianActorIds: [...profile.activeMission.civilianActorIds] } : {}),
      ...(profile.activeMission.reinforcementActorIds ? { reinforcementActorIds: [...profile.activeMission.reinforcementActorIds] } : {}),
      ...(profile.activeMission.chargedSquadIds ? { chargedSquadIds: [...profile.activeMission.chargedSquadIds] } : {}),
      ...(profile.activeMission.borrowedActorIds ? { borrowedActorIds: [...profile.activeMission.borrowedActorIds] } : {}),
      ...(profile.activeMission.borrowedActorIdentities ? { borrowedActorIdentities: Object.fromEntries(Object.entries(profile.activeMission.borrowedActorIdentities).map(([id, identity]) => [id, { ...identity }])) } : {}),
      ...(profile.activeMission.actorHealth ? { actorHealth: Object.fromEntries(Object.entries(profile.activeMission.actorHealth).map(([actorId, health]) => [actorId, { ...health }])) } : {}),
      ...(profile.activeMission.actorPositions ? { actorPositions: Object.fromEntries(Object.entries(profile.activeMission.actorPositions).map(([actorId, position]) => [actorId, { ...position }])) } : {}),
      ...(profile.activeMission.engagedEnemySquadIds ? { engagedEnemySquadIds: [...profile.activeMission.engagedEnemySquadIds] } : {}),
      ...(profile.activeMission.outpostSiege ? { outpostSiege: structuredClone(profile.activeMission.outpostSiege) } : {}),
      ...(profile.activeMission.outpostBattleState ? { outpostBattleState: {
        ...profile.activeMission.outpostBattleState,
        ...(profile.activeMission.outpostBattleState.playerPosition
          ? { playerPosition: { ...profile.activeMission.outpostBattleState.playerPosition } } : {}),
      } } : {}),
      ...(profile.activeMission.commanderMission ? { commanderMission: {
        ...profile.activeMission.commanderMission,
        ...(profile.activeMission.commanderMission.playerPosition
          ? { playerPosition: { ...profile.activeMission.commanderMission.playerPosition } }
          : {}),
      } } : {}),
    } } : {}),
    ...(profile.completedCareerMissionTemplateIds ? { completedCareerMissionTemplateIds: [...profile.completedCareerMissionTemplateIds] } : {}),
    ownedWeapons: [...profile.ownedWeapons],
    ownedArmors: [...profile.ownedArmors],
    ownedMounts: [...profile.ownedMounts],
    ...(profile.mountArmor ? { mountArmor: { ...profile.mountArmor } } : {}),
    ownedHeroes: [...profile.ownedHeroes],
    lifetimeStats: { ...profile.lifetimeStats },
    claimedBattleIds: [...profile.claimedBattleIds],
  }
}

export const CAREER_RANKS: CareerRank[] = ['recruit', 'soldier', 'veteran', 'captain', 'commander']
export function enlistmentMerit(profile: CareerProfile): number {
  return Math.max(0, profile.totalMerit - profile.enlistmentMeritBase)
}
export function eligibleRank(profile: CareerProfile): CareerRank {
  return resolveCareerRank(enlistmentMerit(profile))
}
export function promoteCareer(profile: CareerProfile): CareerProfile | null {
  const next = CAREER_RANKS[CAREER_RANKS.indexOf(profile.rank) + 1]
  if (!next || enlistmentMerit(profile) < CAREER_RANK_THRESHOLDS[next]) return null
  const promoted = { ...cloneCareerProfile(profile), rank: next }
  if (next === 'captain') {
    promoted.t4Specialization = promoted.faction === 'roman' ? 'paladin' : 'varangian'
    promoted.unlockedT4Classes = [promoted.t4Specialization]
  }
  if (next === 'commander') {
    promoted.eliteClass = null
    promoted.unlockedCareerClasses = [promoted.faction === 'roman' ? 'roman-commander' : 'viking-commander']
  }
  recordCareerTutorialAppointment(promoted, next)
  grantCommanderMelee(promoted)
  return promoted
}
