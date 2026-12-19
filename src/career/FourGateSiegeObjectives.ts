export const SOLDIER_FOUR_GATE_DEFENSE_ID = 'soldier-four-gate-defense'
export const VETERAN_FOUR_GATE_DEFENSE_ID = 'veteran-four-gate-defense'
export const CAPTAIN_FOUR_GATE_DEFENSE_ID = 'captain-four-gate-defense'

export type TieredFourGateDefenseId =
  | typeof SOLDIER_FOUR_GATE_DEFENSE_ID
  | typeof VETERAN_FOUR_GATE_DEFENSE_ID
  | typeof CAPTAIN_FOUR_GATE_DEFENSE_ID

export interface FourGateObjectiveProgress {
  arrowHits: number
  cavalryKills: number
}

export interface FourGateObjectiveRule {
  scope: 'player' | 'command'
  arrowHits?: number
  cavalryKills?: number
  damageDealt: number
  kills: number
  bonusMerit: number
}

export interface FourGateObjectiveItem {
  label: string
  current: number
  target: number
  met: boolean
}

export interface FourGateObjectiveEvaluation {
  achieved: boolean
  bonusMerit: number
  summary: string
  items: readonly FourGateObjectiveItem[]
}

export const TIERED_FOUR_GATE_OBJECTIVES: Readonly<Record<TieredFourGateDefenseId, FourGateObjectiveRule>> = {
  [SOLDIER_FOUR_GATE_DEFENSE_ID]: { scope: 'player', arrowHits: 10, damageDealt: 500, kills: 2, bonusMerit: 60 },
  [VETERAN_FOUR_GATE_DEFENSE_ID]: { scope: 'player', arrowHits: 20, damageDealt: 1500, kills: 5, bonusMerit: 120 },
  [CAPTAIN_FOUR_GATE_DEFENSE_ID]: { scope: 'command', kills: 50, cavalryKills: 20, damageDealt: 30000, bonusMerit: 200 },
}

export function isTieredFourGateDefenseId(id: string): id is TieredFourGateDefenseId {
  return id === SOLDIER_FOUR_GATE_DEFENSE_ID || id === VETERAN_FOUR_GATE_DEFENSE_ID || id === CAPTAIN_FOUR_GATE_DEFENSE_ID
}

export function evaluateFourGateObjective(
  templateId: string,
  progress: Partial<FourGateObjectiveProgress> | undefined,
  playerStats: { damageDealt: number; kills: number },
  commandStats: { damageDealt: number; kills: number } = playerStats,
): FourGateObjectiveEvaluation | undefined {
  if (!isTieredFourGateDefenseId(templateId)) return undefined
  const rule = TIERED_FOUR_GATE_OBJECTIVES[templateId]
  const stats = rule.scope === 'command' ? commandStats : playerStats
  const damage = Math.max(0, Math.floor(stats.damageDealt))
  const kills = Math.max(0, Math.floor(stats.kills))
  const arrowHits = Math.max(0, Math.floor(progress?.arrowHits ?? 0))
  const cavalryKills = Math.max(0, Math.floor(progress?.cavalryKills ?? 0))
  const items: FourGateObjectiveItem[] = []
  if (rule.arrowHits !== undefined) {
    items.push({ label: '命中箭矢', current: arrowHits, target: rule.arrowHits, met: arrowHits >= rule.arrowHits })
  }
  if (rule.scope === 'command') {
    items.push({ label: '擊殺敵軍', current: kills, target: rule.kills, met: kills >= rule.kills })
    if (rule.cavalryKills !== undefined) {
      items.push({ label: '擊殺騎兵', current: cavalryKills, target: rule.cavalryKills, met: cavalryKills >= rule.cavalryKills })
    }
    items.push({ label: '造成傷害', current: damage, target: rule.damageDealt, met: damage >= rule.damageDealt })
  } else {
    items.push({ label: '造成傷害', current: damage, target: rule.damageDealt, met: damage >= rule.damageDealt })
    items.push({ label: '擊殺敵軍', current: kills, target: rule.kills, met: kills >= rule.kills })
  }
  const achieved = items.some(item => item.met)
  const summary = items.map(item => `${item.label} ${Math.min(item.current, item.target).toLocaleString()}/${item.target.toLocaleString()}`).join(' · ')
  return { achieved, bonusMerit: achieved ? rule.bonusMerit : 0, summary, items }
}
