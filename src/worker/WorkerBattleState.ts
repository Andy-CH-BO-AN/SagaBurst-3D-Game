import { calculateArmyTotal, type BattleConfig } from '../battle/BattleConfig'
import { getDefenseCampaignStage } from '../campaign/CampaignConfig'
import { defenseCampaignCapabilities, type DefenseCampaignLaunchConfig } from '../campaign/DefenseCampaignLaunch'
import type { CareerProfile } from '../career/CareerProfile'
import { CAREER_STORAGE_KEY } from '../career/CareerProfileStore'
import { commanderFourGateHeroAssetIds } from '../career/CommanderFourGateDefenseRoster'
import { HERO_ASSETS } from '../world/HeroAssetCatalog'
import { HumanoidAssetRegistry } from '../world/HumanoidAssetRegistry'

export const WORKER_BATTLE_LAUNCH_ID = 'worker-battle'
export const GAME_WORKER_MIN_TOTAL_UNITS = 300
export const WORKER_FALLBACK_ONCE_KEY = 'sagaburst_worker_battle_fallback_once'

export interface WorkerBattleGateInput {
  profile: Pick<CareerProfile, 'activeMission'> | null | undefined
  townEntry: boolean
  search: string
  hasCoopLink: boolean
  hasGuestLaunch: boolean
  hasWindowCoop: boolean
  supportsWorker: boolean
}

export interface GameWorkerBattleGateInput {
  battleConfig?: BattleConfig | null
  campaignConfig?: DefenseCampaignLaunchConfig | null
  trainingGround?: boolean
  tutorialLaunch?: boolean
  search: string
  hasCoopLink: boolean
  hasGuestLaunch: boolean
  hasWindowCoop: boolean
  supportsWorker: boolean
}

export interface ActiveGameWorkerLaunch {
  readonly battleConfig?: BattleConfig
  readonly campaignConfig?: DefenseCampaignLaunchConfig
}

export interface ActiveWorkerSession {
  worker: Worker
  missionId: string | null
  gameLaunch?: ActiveGameWorkerLaunch
  started: Promise<void>
  onProgress?: (text: string) => void
  lastProgress?: string
}

/** Single-player four-gate & full-siege missions run their simulation in a Web Worker by default. */
export function shouldLaunchWorkerBattle(input: WorkerBattleGateInput): boolean {
  if (!input.supportsWorker || !input.townEntry) return false
  if (input.hasCoopLink || input.hasGuestLaunch || input.hasWindowCoop) return false
  if (input.profile?.activeMission?.kind !== 'commander-four-gate-defense') return false
  const query = new URLSearchParams(input.search)
  if (query.has('noworkerbattle') || query.has('careerQa')) return false
  return true
}

/** Total combatants spawned in a Custom Battle (both armies plus player unless spectating). */
export function countBattleConfigUnits(config: BattleConfig): number {
  return calculateArmyTotal(config.viking) + calculateArmyTotal(config.roman) + (config.spectator ? 0 : 1)
}

/** Total combatants scheduled across all waves of a Defense Campaign stage (defenders + attackers + heroes + reinforcements + player). */
export function countDefenseCampaignUnits(config: DefenseCampaignLaunchConfig): number {
  const stage = getDefenseCampaignStage(config.stageId)
  const capabilities = defenseCampaignCapabilities(config)
  return calculateArmyTotal(config.defenderArmy)
    + stage.attackerArmy.totalUnits
    + (capabilities.attackerHeroesEnabled ? 2 : 0)
    + (capabilities.reinforcementsEnabled ? stage.reinforcement.count : 0)
    + 1
}

/** Single-player Custom Battle and Defense Campaign battles at or above 300 units run in a Web Worker. */
export function shouldLaunchGameWorkerBattle(input: GameWorkerBattleGateInput): boolean {
  if (!input.supportsWorker || input.trainingGround || input.tutorialLaunch) return false
  if (input.hasCoopLink || input.hasGuestLaunch || input.hasWindowCoop) return false
  const query = new URLSearchParams(input.search)
  if (query.has('noworkerbattle') || query.has('careerQa')) return false
  if (input.campaignConfig) {
    if (input.campaignConfig.careerMissionId || input.campaignConfig.careerVeteranOutpost || input.campaignConfig.careerCommanderOutpost) {
      return false
    }
    return countDefenseCampaignUnits(input.campaignConfig) >= GAME_WORKER_MIN_TOTAL_UNITS
  }
  if (input.battleConfig) {
    if (input.battleConfig.careerEagleMissionId || input.battleConfig.careerFelineMissionId) {
      return false
    }
    return countBattleConfigUnits(input.battleConfig) >= GAME_WORKER_MIN_TOTAL_UNITS
  }
  return false
}

/** Strip `activeMission` from the Career save copy used to build the page's mirror Town scene. */
export function buildWorkerBattlePeaceLocal(local: Record<string, string>): Record<string, string> {
  const peace = { ...local }
  const raw = peace[CAREER_STORAGE_KEY]
  if (!raw) return peace
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const target = (parsed && typeof parsed === 'object' && parsed.profile && typeof parsed.profile === 'object'
      ? parsed.profile : parsed) as Record<string, unknown> | null
    if (target && 'activeMission' in target) {
      delete target.activeMission
      peace[CAREER_STORAGE_KEY] = JSON.stringify(parsed)
    }
  } catch { /* Keep raw bytes untouched if unparseable. */ }
  return peace
}

let activeSession: ActiveWorkerSession | null = null

export function getActiveWorkerSession(): ActiveWorkerSession | null {
  return activeSession
}

export function setActiveWorkerSession(session: ActiveWorkerSession | null): void {
  activeSession = session
}

export function isWorkerBattleActive(): boolean {
  return activeSession !== null
}

export function getActiveGameWorkerLaunch(): ActiveGameWorkerLaunch | null {
  return activeSession?.gameLaunch ?? null
}

export function markWorkerBattleFallbackOnce(): void {
  try { sessionStorage.setItem(WORKER_FALLBACK_ONCE_KEY, '1') } catch { /* ignore */ }
}

export function terminateWorkerBattle(): void {
  if (!activeSession) return
  try { activeSession.worker.terminate() } catch { /* ignore */ }
  activeSession = null
}

export function setWorkerBattleProgressHandler(handler: ((text: string) => void) | undefined): void {
  if (!activeSession) return
  activeSession.onProgress = handler
  if (handler && activeSession.lastProgress) handler(activeSession.lastProgress)
}

export async function preloadWorkerBattleHeroAssets(): Promise<void> {
  if (!activeSession?.missionId) return
  const ids = commanderFourGateHeroAssetIds(activeSession.missionId)
  await Promise.all(ids.map(id => HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[id].descriptor)))
}

export async function waitForWorkerBattleReady(): Promise<void> {
  if (!activeSession) return
  await activeSession.started
}
