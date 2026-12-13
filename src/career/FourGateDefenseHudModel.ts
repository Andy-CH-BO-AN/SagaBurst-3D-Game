import type { CampaignGateState } from '../campaign/CampaignGate'
import type { MobileSiegeRampState } from '../campaign/MobileSiegeRampController'
import { TOWN_GATES, type TownGateId } from '../town/TownLayout'
import { FOUR_GATE_DEFENDER_CHARGE, fourGateHalfDown } from './CommanderFourGateDefenderCharge'

/** 守城 HUD 只讀資料模型：由唯讀 source 組成顯示字串與狀態，不擁有、不修改任何戰鬥狀態。 */
export type FourGateHudGateStatus = 'intact' | 'damaged' | 'critical' | 'open' | 'breached'
/** absent：尚未抵達；staged：待命或推進；docked：已接牆；abandoned：停駛／棄置；destroyed：已摧毀。 */
export type FourGateHudRampStatus = 'absent' | 'staged' | 'docked' | 'abandoned' | 'destroyed'

export const FOUR_GATE_HUD_CRITICAL_RATIO = 0.25
export const FOUR_GATE_HUD_GATE_LABELS: Readonly<Record<TownGateId, string>> = { north: '北門', east: '東門', south: '南門', west: '西門' }
export const FOUR_GATE_HUD_GATE_STATUS_LABELS: Readonly<Record<FourGateHudGateStatus, string>> = {
  intact: '完整', damaged: '受損', critical: '危急', open: '開啟', breached: '已攻破',
}
export const FOUR_GATE_HUD_RAMP_STATUS_LABELS: Readonly<Record<FourGateHudRampStatus, string>> = {
  absent: '未抵達', staged: '待命', docked: '已接牆', abandoned: '停駛', destroyed: '已摧毀',
}

/** 城門狀態：正常「開啟」與「已攻破」(destroyed) 嚴格分開，耐久只用來分級，不輸出精確數字。 */
export function fourGateHudGateStatus(state: CampaignGateState | undefined, hpRatio: number): FourGateHudGateStatus {
  if (state === 'destroyed') return 'breached'
  if (state === 'open') return 'open'
  if (!Number.isFinite(hpRatio) || hpRatio >= 1) return 'intact'
  return hpRatio < FOUR_GATE_HUD_CRITICAL_RATIO ? 'critical' : 'damaged'
}

export function fourGateHudRampStatus(state: MobileSiegeRampState | undefined): FourGateHudRampStatus {
  if (!state) return 'absent'
  if (state === 'DOCKED') return 'docked'
  if (state === 'DESTROYED') return 'destroyed'
  if (state === 'ABANDONED') return 'abandoned'
  return 'staged'
}

export function formatFourGateHudClock(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds)) : 0
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export interface FourGateHudPhaseInput {
  phase: string | null
  preparationRemaining: number
  survivalRemaining: number
  spectating: boolean
}
export interface FourGateHudPhaseView { clock: string; label: string; hint: string }

/** 沿用任務既有階段與計時；觀戰只改標籤，倒數照常更新。 */
export function fourGateHudPhase(input: FourGateHudPhaseInput): FourGateHudPhaseView {
  const spectate = input.spectating ? ' · 觀戰中' : ''
  switch (input.phase) {
    case 'PREPARING': return { clock: formatFourGateHudClock(input.preparationRemaining), label: `備戰${spectate}`, hint: input.spectating ? '' : 'H 跳過準備' }
    case 'DEPLOYING': return { clock: formatFourGateHudClock(input.survivalRemaining), label: `部署中${spectate}`, hint: '' }
    case 'SPAWNING': return { clock: formatFourGateHudClock(input.survivalRemaining), label: `敵軍抵達中${spectate}`, hint: '' }
    case 'ATTACKING': return { clock: formatFourGateHudClock(input.survivalRemaining), label: `距守城勝利${spectate}`, hint: '' }
    default: return { clock: formatFourGateHudClock(input.survivalRemaining), label: `戰鬥結束${spectate}`, hint: '' }
  }
}

/** The attacker groups the defenders' charges answer to, in display order. */
export type FourGateHudEnemyGroupKey = 'climbers' | 'vanguard' | 'archers' | 'heavy-cavalry'
export const FOUR_GATE_HUD_ENEMY_GROUP_LABELS: Readonly<Record<FourGateHudEnemyGroupKey, string>> = {
  climbers: '登城部隊', vanguard: '門前龜甲', archers: '弓兵', 'heavy-cavalry': '重騎兵',
}

export interface FourGateHudSource {
  phase: string | null
  preparationRemaining: number
  survivalRemaining: number
  spectating: boolean
  friendlyAlive: number
  enemyAlive: number
  /** The whole attacking roster, for the heavy cavalry's loss trigger. */
  enemyTotal: number
  heavyCavalryCharged: boolean
  gates: readonly {
    id: TownGateId
    gateState: CampaignGateState | undefined
    gateHpRatio: number
    ramps: readonly (MobileSiegeRampState | undefined)[]
  }[]
  /** Alive counts unspawned attackers as alive, like `enemyAlive`. */
  enemyGroups: readonly { key: FourGateHudEnemyGroupKey; alive: number; total: number }[]
  /** Optional Soldier / Veteran / Captain objective progress, independent of battle outcome. */
  objective?: { achieved: boolean; summary: string }
}

export interface FourGateHudGateView {
  id: TownGateId
  name: string
  /** Gate durability, 0–100. */
  percent: number
  status: FourGateHudGateStatus
  statusLabel: string
  /** Vehicles along the wall, left to right. */
  ramps: readonly FourGateHudRampStatus[]
}
export interface FourGateHudEnemyGroupView {
  key: FourGateHudEnemyGroupKey
  label: string
  count: string
  /** 0–100, survivors of the group. */
  percent: number
  /** Survivor percentage at which the group's trigger fires, drawn as a mark on its bar. */
  threshold?: number
  /** What the group's losses set off, or that it already has. */
  note: string
  triggered: boolean
}
export interface FourGateHudView extends FourGateHudPhaseView {
  friendly: number
  enemy: number
  /** 0–100，我方在雙方存活總數中的比例；雙方皆為 0 時為 50。 */
  friendlyPercent: number
  gates: readonly FourGateHudGateView[]
  enemyGroups: readonly FourGateHudEnemyGroupView[]
  objective?: { achieved: boolean; label: string; summary: string }
}

const percent = (alive: number, total: number): number => total > 0 ? Math.round(Math.max(0, Math.min(1, alive / total)) * 100) : 0

/** Half-down groups and what their losses release on the defending side. */
const HALF_DOWN_NOTES: Partial<Record<FourGateHudEnemyGroupKey, readonly [before: string, after: string]>> = {
  climbers: ['折半時城牆守軍衝鋒', '城牆守軍已衝鋒'],
  vanguard: ['折半時門後守軍衝鋒', '門後守軍已衝鋒'],
}

function enemyGroupView(group: FourGateHudSource['enemyGroups'][number], source: FourGateHudSource): FourGateHudEnemyGroupView {
  const { key, alive, total } = group
  const base = { key, label: FOUR_GATE_HUD_ENEMY_GROUP_LABELS[key], count: `${alive}/${total}`, percent: percent(alive, total) }
  const notes = HALF_DOWN_NOTES[key]
  if (notes) {
    const triggered = fourGateHalfDown(total, total - alive)
    return { ...base, threshold: Math.round((1 - FOUR_GATE_DEFENDER_CHARGE.halfDownShare) * 100), note: notes[triggered ? 1 : 0], triggered }
  }
  if (key === 'heavy-cavalry') {
    const loss = source.enemyTotal > 0 ? Math.round((source.enemyTotal - source.enemyAlive) / source.enemyTotal * 100) : 0
    const trigger = Math.round(FOUR_GATE_DEFENDER_CHARGE.heavyCavalryLossShare * 100)
    return { ...base, note: source.heavyCavalryCharged ? '已衝鋒' : `傷亡 ${Math.min(loss, trigger)}%／${trigger}% 或城破`,
      triggered: source.heavyCavalryCharged }
  }
  return { ...base, note: '', triggered: false }
}

/** 受攻城門依 北、東、南、西 排列，不隨戰況重排；未受攻的城門不顯示。 */
export function buildFourGateHudView(source: FourGateHudSource): FourGateHudView {
  const byId = new Map(source.gates.map(gate => [gate.id, gate]))
  const total = source.friendlyAlive + source.enemyAlive
  const phase = fourGateHudPhase(source)
  return {
    ...phase,
    friendly: source.friendlyAlive,
    enemy: source.enemyAlive,
    friendlyPercent: total > 0 ? Math.round(source.friendlyAlive / total * 100) : 50,
    gates: (['north', 'east', 'south', 'west'] as const).filter(id => TOWN_GATES.some(gate => gate.id === id) && byId.has(id)).map(id => {
      const gate = byId.get(id)
      const hp = gate?.gateState === 'destroyed' ? 0 : gate?.gateHpRatio ?? 1
      const status = fourGateHudGateStatus(gate?.gateState, hp)
      return {
        id, name: FOUR_GATE_HUD_GATE_LABELS[id], percent: percent(hp, 1),
        status, statusLabel: FOUR_GATE_HUD_GATE_STATUS_LABELS[status],
        ramps: (gate?.ramps ?? []).map(fourGateHudRampStatus),
      }
    }),
    enemyGroups: source.enemyGroups.map(group => enemyGroupView(group, source)),
    ...(source.objective ? { objective: {
      achieved: source.objective.achieved,
      label: source.objective.achieved ? '任務目標：已達成' : '任務目標（任一達成）',
      summary: source.objective.summary,
    } } : {}),
  }
}
