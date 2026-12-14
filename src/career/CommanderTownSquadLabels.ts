import {
  CIVILIAN_SQUAD_ID,
  PERSONAL_SQUAD_ID,
  isSquadCommandTarget,
  squadIdFromCommandTarget,
  type ArmyCommandTarget,
  type SquadId,
  type SquadIdentity,
} from '../battle/CommandTarget'
import { FOUR_GATE_RESERVE_SQUAD } from './CommanderFourGateDefenseRoster'
import { FOUR_GATE_HALL_SQUAD } from './FourGateSiegeAssignment'
import { isCommanderFullSiegeMission } from './CommanderFullSiegeId'
import type { OfficialCommandAuthority } from './CareerCommandAuthority'

/** Accepted authority, including legacy Captain grants, owns display semantics. */
export function officialCommandHudLabel(
  authority?: OfficialCommandAuthority,
  assignedFourGateSquadId?: number,
): string | typeof resolveCommanderTownTargetLabel | typeof resolveCommanderFourGateTargetLabel | typeof resolveCommanderFullSiegeTargetLabel | undefined {
  if (!authority) return undefined
  if (authority.type === 'mission-official') {
    if (authority.squads?.some(squad => squad.squadId === FOUR_GATE_RESERVE_SQUAD && squad.actorIds.some(id => id.includes(':reserve:lancer:')))) {
      return authority.missionId && isCommanderFullSiegeMission(authority.missionId) ? resolveCommanderFullSiegeTargetLabel : resolveCommanderFourGateTargetLabel
    }
    if (assignedFourGateSquadId !== undefined) {
      return commanderFourGateSquadLabel(assignedFourGateSquadId) ?? 'Mission Squad · 任務部隊'
    }
    const gates = authority.squads?.find(squad => squad.squadId === 8)?.actorIds.includes('hr-officer')
      && authority.squads?.find(squad => squad.squadId === 6)?.actorIds.includes('captain')
    return authority.commandRank === 'commander' ? gates ? resolveCommanderTownTargetLabel : undefined : 'Mission Squad · 任務部隊'
  }
  return authority.commandRank === 'commander' ? resolveCommanderTownTargetLabel : 'Town Command Squad · 城防指揮隊'
}

export function commanderFourGateSquadLabel(id: number): string | undefined {
  if (id === FOUR_GATE_HALL_SQUAD) return '城鎮中心守軍'
  if (id === FOUR_GATE_RESERVE_SQUAD) return '中央機動騎兵隊'
  if (id >= 1 && id <= 8) return COMMANDER_FOUR_GATE_SQUAD_LABELS[id - 1]
  return undefined
}

export function resolveCommanderFourGateTargetLabel(target: ArmyCommandTarget | null | undefined): string | undefined {
  if (!target || !isSquadCommandTarget(target)) return undefined
  const id = squadIdFromCommandTarget(target)
  if (typeof id === 'number') return commanderFourGateSquadLabel(id) ?? commanderTownSquadLabel(id)
  return commanderTownSquadLabel(id)
}

/** Full siege: each gate's wall half and gate half, north, south, east, west. */
const COMMANDER_FULL_SIEGE_SQUAD_LABELS = (['北門', '南門', '東門', '西門'] as const)
  .flatMap(gate => [`${gate}城牆守軍`, `${gate}門後守軍`])

export function resolveCommanderFullSiegeTargetLabel(target: ArmyCommandTarget | null | undefined): string | undefined {
  if (!target || !isSquadCommandTarget(target)) return undefined
  const id = squadIdFromCommandTarget(target)
  if (typeof id === 'number' && id >= 1 && id <= 8) return COMMANDER_FULL_SIEGE_SQUAD_LABELS[id - 1]
  return resolveCommanderFourGateTargetLabel(target)
}

/** Commander V: every gate squad holds the south gate. */
const COMMANDER_FOUR_GATE_SQUAD_LABELS = [
  '城牆左龜甲陣', '城牆右龜甲陣', '城樓與城牆弓兵', '城牆弓兵', '拒馬龜甲陣（左）', '拒馬龜甲陣（右）',
  '門後前排遠程', '門後後排弓兵',
] as const

export const COMMANDER_TOWN_SQUAD_LABELS: Readonly<Record<SquadIdentity, string>> = Object.freeze({
  1: '北門步兵隊',
  2: '北門騎兵隊',
  3: '南門步兵隊',
  4: '南門騎兵隊',
  5: '東門步兵隊',
  6: '東門騎兵隊',
  7: '西門步兵隊',
  8: '西門騎兵隊',
  9: '第 9 隊',
  10: '第 10 隊',
  [PERSONAL_SQUAD_ID]: 'HR 私兵',
  [CIVILIAN_SQUAD_ID]: '平民／商人',
})

/**
 * Returns the official Commander Town display name for a squad identity.
 * Accepts numeric squad IDs (1..8), 'personal', 'civilians', and 'civilian' (equipment tab alias).
 */
export function commanderTownSquadLabel(id: SquadIdentity | 'civilian' | number | string): string | undefined {
  if (id === 'civilian') return COMMANDER_TOWN_SQUAD_LABELS[CIVILIAN_SQUAD_ID]
  if (typeof id === 'number' && id >= 1 && id <= 8) {
    return COMMANDER_TOWN_SQUAD_LABELS[id as SquadId]
  }
  if (id === PERSONAL_SQUAD_ID || id === CIVILIAN_SQUAD_ID) {
    return COMMANDER_TOWN_SQUAD_LABELS[id]
  }
  return undefined
}

/**
 * Resolves an ArmyCommandTarget (e.g. 'squad:1' .. 'squad:8', 'squad:personal', 'squad:civilians')
 * to its Commander Town squad label. Returns undefined for presets or 'all'.
 */
export function resolveCommanderTownTargetLabel(target: ArmyCommandTarget | null | undefined): string | undefined {
  if (!target || !isSquadCommandTarget(target)) return undefined
  const squadId = squadIdFromCommandTarget(target)
  return commanderTownSquadLabel(squadId)
}
