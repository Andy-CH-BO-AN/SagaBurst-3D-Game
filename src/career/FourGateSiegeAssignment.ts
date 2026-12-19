import { isCivilian, townRosterIdentity } from '../town/TownRules'
import { createMissionCommandAuthority } from './CareerCommandAuthority'
import { createCareerMissionId, type ActiveCareerMission } from './CareerMissionState'
import { resolveCareerReliefMount } from './CareerOutpostMission'
import { snapshotPersonalMission } from './CareerPersonalSquadMission'
import { CAREER_RANKS, CAREER_RANK_LABELS, cloneCareerProfile, type CareerMountId, type CareerProfile, type CareerRank } from './CareerProfile'
import {
  COMMANDER_FOUR_GATE_DEFENSE_ENEMIES,
  COMMANDER_FOUR_GATE_DEFENSE_ID,
  COMMANDER_FULL_SIEGE_ID,
  COMMANDER_FOUR_GATE_DEFENSE_PREPARATION_SECONDS,
  COMMANDER_FOUR_GATE_HEAVY_CAVALRY,
  FOUR_GATE_RESERVE_SQUAD,
  commanderFourGateDefenseActorIds,
  commanderFourGateMissionSquads,
  fourGateAutonomousActorIds,
  fourGateHallDefenderIds,
} from './CommanderFourGateDefenseRoster'
import { COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS, createCommanderFourGateDefenseState } from './CommanderFourGateDefenseState'

import {
  CAPTAIN_FOUR_GATE_DEFENSE_ID,
  SOLDIER_FOUR_GATE_DEFENSE_ID,
  TIERED_FOUR_GATE_OBJECTIVES,
  VETERAN_FOUR_GATE_DEFENSE_ID,
  isTieredFourGateDefenseId,
  type TieredFourGateDefenseId,
} from './FourGateSiegeObjectives'
export {
  CAPTAIN_FOUR_GATE_DEFENSE_ID,
  SOLDIER_FOUR_GATE_DEFENSE_ID,
  TIERED_FOUR_GATE_OBJECTIVES,
  VETERAN_FOUR_GATE_DEFENSE_ID,
  evaluateFourGateObjective,
  isTieredFourGateDefenseId,
  type FourGateObjectiveEvaluation,
  type FourGateObjectiveItem,
  type FourGateObjectiveProgress,
  type FourGateObjectiveRule,
  type TieredFourGateDefenseId,
} from './FourGateSiegeObjectives'

export const FOUR_GATE_HALL_SQUAD = 11 as const
export type FourGateDefenseSquadId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | typeof FOUR_GATE_RESERVE_SQUAD | typeof FOUR_GATE_HALL_SQUAD

export const SOLDIER_FOUR_GATE_PREPARATION_SECONDS = 30
export const VETERAN_FOUR_GATE_PREPARATION_SECONDS = 30
export const CAPTAIN_FOUR_GATE_PREPARATION_SECONDS = 60

export interface FourGateSquadOption {
  squadId: FourGateDefenseSquadId
  label: string
  difficulty: '簡單' | '困難'
  positionSummary: string
  wallPost: boolean
  requiresMount: boolean
}

export const FOUR_GATE_SQUAD_OPTIONS: readonly FourGateSquadOption[] = [
  { squadId: 1, label: '城牆左龜甲陣', difficulty: '困難', positionSummary: '南牆左側接牆口 · 50 名步兵（正面迎擊攻城車）', wallPost: true, requiresMount: false },
  { squadId: 2, label: '城牆右龜甲陣', difficulty: '困難', positionSummary: '南牆右側接牆口 · 50 名步兵（正面迎擊攻城車）', wallPost: true, requiresMount: false },
  { squadId: 3, label: '城樓與城牆弓兵', difficulty: '困難', positionSummary: '南門城樓與前段城牆 · 10 名遊俠＋40 名弓兵', wallPost: true, requiresMount: false },
  { squadId: 4, label: '城牆弓兵', difficulty: '簡單', positionSummary: '南牆兩翼遠程防線 · 50 名弓兵', wallPost: true, requiresMount: false },
  { squadId: 5, label: '拒馬龜甲陣（左）', difficulty: '困難', positionSummary: '南門門後拒馬左側 · 50 名重步兵（堵住門洞第一線）', wallPost: false, requiresMount: false },
  { squadId: 6, label: '拒馬龜甲陣（右）', difficulty: '困難', positionSummary: '南門門後拒馬右側 · 50 名重步兵（堵住門洞第一線）', wallPost: false, requiresMount: false },
  { squadId: 7, label: '門後前排遠程', difficulty: '簡單', positionSummary: '南門門後 50m 弧線前排 · 50 名遠程部隊', wallPost: false, requiresMount: false },
  { squadId: 8, label: '門後後排弓兵', difficulty: '簡單', positionSummary: '南門門後弧線後排 · 50 名弓兵', wallPost: false, requiresMount: false },
  { squadId: FOUR_GATE_RESERVE_SQUAD, label: '中央機動騎兵隊', difficulty: '困難', positionSummary: '城鎮中心北側集結 · 50 名機動騎兵（支援破口與反擊）', wallPost: false, requiresMount: true },
  { squadId: FOUR_GATE_HALL_SQUAD, label: '城鎮中心守軍', difficulty: '簡單', positionSummary: '城鎮中心大門內側 · 29 名重裝步兵與武裝平民（最後防線）', wallPost: false, requiresMount: false },
]

export const SOLDIER_FOUR_GATE_SQUAD_IDS: readonly FourGateDefenseSquadId[] = [4, 7, 8, FOUR_GATE_HALL_SQUAD]
export const VETERAN_FOUR_GATE_SQUAD_IDS: readonly FourGateDefenseSquadId[] = [1, 2, 3, 5, 6, FOUR_GATE_RESERVE_SQUAD, FOUR_GATE_HALL_SQUAD]
export const CAPTAIN_FOUR_GATE_SQUAD_IDS: readonly FourGateDefenseSquadId[] = [1, 2, 3, 4, 5, 6, 7, 8, FOUR_GATE_RESERVE_SQUAD, FOUR_GATE_HALL_SQUAD]

export interface TieredFourGateDefenseDefinition {
  id: TieredFourGateDefenseId
  kind: 'commander-four-gate-defense'
  name: string
  briefing: string
  friendlyCombatants: number
  enemyCombatants: number
  risk: '中' | '高' | '極高'
  minRank: Extract<CareerRank, 'soldier' | 'veteran' | 'captain'>
  preparationSeconds: number
  selectableSquadIds: readonly FourGateDefenseSquadId[]
  leadsAssignedSquad: boolean
  requiresCompletions: 0
  requiresEnlistmentMerit: 0
  storyOnce: false
}

const FOUR_GATE_FRIENDLY_TOTAL = commanderFourGateMissionSquads('count')
  .reduce((total, squad) => total + squad.actorIds.length, 1 + fourGateAutonomousActorIds('count').length)

export const TIERED_FOUR_GATE_DEFENSE_CATALOG: readonly TieredFourGateDefenseDefinition[] = [
  {
    id: SOLDIER_FOUR_GATE_DEFENSE_ID,
    kind: 'commander-four-gate-defense',
    name: '守城支援 · 後方遠程防線',
    briefing: `任務目標（任一達成即獲額外 ${TIERED_FOUR_GATE_OBJECTIVES[SOLDIER_FOUR_GATE_DEFENSE_ID].bonusMerit} 軍功）：命中敵軍 10 箭、造成 500 傷害，或擊殺 2 人。整場仍須打完守城戰（撐過 ${COMMANDER_FOUR_GATE_DEFENSE_SURVIVAL_SECONDS / 60} 分鐘或全殲 ${COMMANDER_FOUR_GATE_DEFENSE_ENEMIES} 名敵軍），守城勝敗與任務目標分開結算。`,
    friendlyCombatants: FOUR_GATE_FRIENDLY_TOTAL,
    enemyCombatants: COMMANDER_FOUR_GATE_DEFENSE_ENEMIES,
    risk: '中',
    minRank: 'soldier',
    preparationSeconds: SOLDIER_FOUR_GATE_PREPARATION_SECONDS,
    selectableSquadIds: SOLDIER_FOUR_GATE_SQUAD_IDS,
    leadsAssignedSquad: false,
    requiresCompletions: 0,
    requiresEnlistmentMerit: 0,
    storyOnce: false,
  },
  {
    id: VETERAN_FOUR_GATE_DEFENSE_ID,
    kind: 'commander-four-gate-defense',
    name: '守城精銳 · 前線決戰部隊',
    briefing: `任務目標（任一達成即獲額外 ${TIERED_FOUR_GATE_OBJECTIVES[VETERAN_FOUR_GATE_DEFENSE_ID].bonusMerit} 軍功）：命中敵軍 20 箭、造成 1,500 傷害，或擊殺 5 人。整場仍須打完守城戰（抵禦 ${COMMANDER_FOUR_GATE_DEFENSE_ENEMIES} 名攻城敵軍與 ${COMMANDER_FOUR_GATE_HEAVY_CAVALRY} 名重騎兵），守城勝敗與任務目標分開結算。`,
    friendlyCombatants: FOUR_GATE_FRIENDLY_TOTAL,
    enemyCombatants: COMMANDER_FOUR_GATE_DEFENSE_ENEMIES,
    risk: '高',
    minRank: 'veteran',
    preparationSeconds: VETERAN_FOUR_GATE_PREPARATION_SECONDS,
    selectableSquadIds: VETERAN_FOUR_GATE_SQUAD_IDS,
    leadsAssignedSquad: false,
    requiresCompletions: 0,
    requiresEnlistmentMerit: 0,
    storyOnce: false,
  },
  {
    id: CAPTAIN_FOUR_GATE_DEFENSE_ID,
    kind: 'commander-four-gate-defense',
    name: '守城分隊指揮 · 率領守軍部隊',
    briefing: `任務目標（你＋所指揮部隊＋私兵合計，任一達成即獲額外 ${TIERED_FOUR_GATE_OBJECTIVES[CAPTAIN_FOUR_GATE_DEFENSE_ID].bonusMerit} 軍功）：擊殺 50 人、擊殺 20 名騎兵，或造成 30,000 傷害。整場仍須打完守城戰（迎戰 ${COMMANDER_FOUR_GATE_DEFENSE_ENEMIES} 名敵軍），守城勝敗與任務目標分開結算。`,
    friendlyCombatants: FOUR_GATE_FRIENDLY_TOTAL,
    enemyCombatants: COMMANDER_FOUR_GATE_DEFENSE_ENEMIES,
    risk: '極高',
    minRank: 'captain',
    preparationSeconds: CAPTAIN_FOUR_GATE_PREPARATION_SECONDS,
    selectableSquadIds: CAPTAIN_FOUR_GATE_SQUAD_IDS,
    leadsAssignedSquad: true,
    requiresCompletions: 0,
    requiresEnlistmentMerit: 0,
    storyOnce: false,
  },
]

export function isAnyFourGateDefenseId(id: string): boolean {
  return id === COMMANDER_FOUR_GATE_DEFENSE_ID || id === COMMANDER_FULL_SIEGE_ID || isTieredFourGateDefenseId(id)
}

export function getTieredFourGateDefenseDefinition(id: string): TieredFourGateDefenseDefinition | null {
  return TIERED_FOUR_GATE_DEFENSE_CATALOG.find(entry => entry.id === id) ?? null
}

export function fourGatePreparationSeconds(templateId: string): number {
  return getTieredFourGateDefenseDefinition(templateId)?.preparationSeconds ?? COMMANDER_FOUR_GATE_DEFENSE_PREPARATION_SECONDS
}

export function getFourGateSquadOption(squadId: number): FourGateSquadOption | undefined {
  return FOUR_GATE_SQUAD_OPTIONS.find(option => option.squadId === squadId)
}

export function isFourGateSquadSelectable(templateId: string, squadId: unknown): squadId is FourGateDefenseSquadId {
  const definition = getTieredFourGateDefenseDefinition(templateId)
  return Boolean(definition && typeof squadId === 'number' && definition.selectableSquadIds.includes(squadId as FourGateDefenseSquadId))
}

export function selectableFourGateSquadOptions(templateId: TieredFourGateDefenseId): FourGateSquadOption[] {
  const definition = getTieredFourGateDefenseDefinition(templateId)
  if (!definition) return []
  return definition.selectableSquadIds
    .map(squadId => getFourGateSquadOption(squadId))
    .filter((option): option is FourGateSquadOption => Boolean(option))
}

export function getTieredFourGateDefenseAvailability(profile: CareerProfile, templateId: string): { unlocked: boolean; reason?: string } {
  const definition = getTieredFourGateDefenseDefinition(templateId)
  if (!definition || CAREER_RANKS.indexOf(profile.rank) < CAREER_RANKS.indexOf(definition.minRank)) {
    return { unlocked: false, reason: `需要晉升為${definition ? CAREER_RANK_LABELS[definition.minRank] : '更高軍階'}。` }
  }
  if (profile.activeRace || profile.activeMission || profile.activeOutpostMission) {
    return { unlocked: false, reason: '請先完成目前的任務。' }
  }
  if (profile.townEvent?.state === 'hostile') {
    return { unlocked: false, reason: '目前仍在交戰，暫時無法接取。' }
  }
  return { unlocked: true }
}

export function getFourGateSquadOptionAvailability(
  profile: CareerProfile,
  templateId: string,
  squadId: FourGateDefenseSquadId,
): { unlocked: boolean; reason?: string } {
  const mission = getTieredFourGateDefenseAvailability(profile, templateId)
  if (!mission.unlocked) return mission
  if (!isFourGateSquadSelectable(templateId, squadId)) return { unlocked: false, reason: '此軍階無法選擇該部隊。' }
  const option = getFourGateSquadOption(squadId)
  if (option?.requiresMount && !resolveCareerReliefMount(profile)) {
    return { unlocked: false, reason: '需要一匹可使用的自有坐騎。' }
  }
  return { unlocked: true }
}

export function fourGateAssignedSquadActorIds(missionId: string, squadId: FourGateDefenseSquadId): string[] | undefined {
  if (squadId === FOUR_GATE_HALL_SQUAD) return fourGateHallDefenderIds(missionId)
  return commanderFourGateMissionSquads(missionId).find(squad => squad.squadId === squadId)?.actorIds
}

export function createTieredFourGateDefenseMission(
  profile: CareerProfile,
  templateId: TieredFourGateDefenseId,
  squadId: FourGateDefenseSquadId,
  id = createCareerMissionId(templateId),
): ActiveCareerMission | null {
  const definition = getTieredFourGateDefenseDefinition(templateId)
  if (!definition || !getFourGateSquadOptionAvailability(profile, templateId, squadId).unlocked) return null
  const squads = commanderFourGateMissionSquads(id)
  const selectedActorIds = fourGateAssignedSquadActorIds(id, squadId)
  if (!selectedActorIds?.length) return null
  const friendlyActorIds = squads.flatMap(squad => squad.actorIds)
  const targetActorIds = commanderFourGateDefenseActorIds(id)
  const personalSquad = snapshotPersonalMission(profile)
  const officialSquad = definition.leadsAssignedSquad
    ? { ...createMissionCommandAuthority(id, profile.faction, 'captain', selectedActorIds, []), commandedSquadIds: [] }
    : undefined
  return {
    id,
    templateId,
    kind: 'commander-four-gate-defense',
    targetCampId: -1,
    phase: 'DEPLOYING',
    targetActorIds,
    friendlyActorIds,
    acceptedAt: Date.now(),
    commanderMission: { version: 1, kind: 'commander-four-gate-defense', deploymentComplete: false },
    fourGateDefense: createCommanderFourGateDefenseState(id, definition.preparationSeconds, squadId),
    civilianActorIds: townRosterIdentity().filter(actor => isCivilian(actor.role)).map(actor => actor.id),
    ...(officialSquad ? { officialSquad } : {}),
    // Every tier brings the player's HR private squad (Captain+ owns one); only Captain also leads an official squad.
    ...(personalSquad ? { personalSquad } : {}),
  }
}

export function acceptTieredFourGateDefenseMission(
  profile: CareerProfile,
  templateId: TieredFourGateDefenseId,
  squadId: FourGateDefenseSquadId,
  id?: string,
): CareerProfile | null {
  const mission = createTieredFourGateDefenseMission(profile, templateId, squadId, id)
  if (!mission) return null
  const next = cloneCareerProfile(profile)
  next.activeMission = mission
  return next
}

/**
 * The mount the player rides into a fresh four-gate battle: the Commander (no assigned squad) and the [0]
 * reserve cavalry ride their own; wall, gate and hall squads start on foot. A saved battle keeps its own.
 */
export function fourGateEntryMount(profile: CareerProfile): CareerMountId | undefined {
  const active = profile.activeMission
  if (active?.kind !== 'commander-four-gate-defense' || active.result || active.playerDead || active.fourGateDefense?.player) return undefined
  const squad = active.fourGateDefense?.assignedSquadId
  return squad === undefined || squad === FOUR_GATE_RESERVE_SQUAD ? resolveCareerReliefMount(profile) : undefined
}
