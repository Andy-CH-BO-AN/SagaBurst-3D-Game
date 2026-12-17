import { calculateArmyTotal, type BattleConfig } from '../battle/BattleConfig'
import { getDefenseCampaignStage } from '../campaign/CampaignConfig'
import { defenseCampaignCapabilities, type DefenseCampaignLaunchConfig } from '../campaign/DefenseCampaignLaunch'
import { createCaptainEagleLaunch, createCaptainFrontlineLaunch, type CareerCombatLaunch } from '../career/CaptainBattleLaunch'
import { CAPTAIN_EAGLE_BATTLE_ID, CAPTAIN_FRONTLINE_COMMAND_ID } from '../career/CaptainMissionCatalog'
import { createCareerBridgeBattleLaunch, createCareerFelineBattleLaunch, isCareerBridgeBattle, isCareerFelineBattle, type CareerBridgeBattleLaunch } from '../career/CareerBridgeBattle'
import { createCareerOutpostLaunch } from '../career/CareerOutpostLaunch'
import type { CareerProfile } from '../career/CareerProfile'
import { CAREER_STORAGE_KEY } from '../career/CareerProfileStore'
import { careerVeteranOutpostResumeAction } from '../career/CareerResumeRouting'
import { createCareerVeteranOutpostLaunch } from '../career/CareerVeteranOutpost'
import { commanderFourGateHeroAssetIds } from '../career/CommanderFourGateDefenseRoster'
import { createCareerCommanderOutpostLaunch, isCareerCommanderOutpostMission } from '../career/CommanderOutpost'
import { HERO_ASSETS } from '../world/HeroAssetCatalog'
import type { CharacterFaction } from '../world/CharacterVisuals'
import { HumanoidAssetRegistry } from '../world/HumanoidAssetRegistry'

export const WORKER_BATTLE_LAUNCH_ID = 'worker-battle'
export const GAME_WORKER_MIN_TOTAL_UNITS = 300
export const WORKER_FALLBACK_ONCE_KEY = 'sagaburst_worker_battle_fallback_once'
export const WORKER_RETIREMENT_BETRAYAL_NOTICE_KEY = 'sagaburst_worker_retirement_betrayal_notice'

export type WorkerTownMissionKind =
  | 'commander-four-gate-defense'
  | 'commander-sky-raid'
  | 'commander-decapitation'
  | 'retirement-final-stand'

export interface WorkerBattleGateInput {
  profile: Pick<CareerProfile, 'activeMission' | 'careerRetirement'> | null | undefined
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

export interface CareerGameWorkerBattleGateInput {
  profile: CareerProfile | null | undefined
  search: string
  hasCoopLink: boolean
  hasGuestLaunch: boolean
  hasWindowCoop: boolean
  supportsWorker: boolean
}

export interface ActiveGameWorkerLaunch {
  readonly battleConfig?: BattleConfig
  readonly campaignConfig?: DefenseCampaignLaunchConfig
  readonly bridgeLaunch?: CareerBridgeBattleLaunch
  readonly careerLaunch?: CareerCombatLaunch
}

export interface ActiveWorkerSession {
  worker: Worker
  missionId: string | null
  townMissionKind?: WorkerTownMissionKind
  townWorldFaction?: CharacterFaction
  gameLaunch?: ActiveGameWorkerLaunch
  started: Promise<void>
  onProgress?: (text: string) => void
  lastProgress?: string
}

/** Identify which large single-player Town battle this profile should run inside TownBattleWorker. */
export function resolveWorkerTownMissionKind(
  profile: Pick<CareerProfile, 'activeMission' | 'careerRetirement'> | null | undefined,
): WorkerTownMissionKind | null {
  if (!profile) return null
  const kind = profile.activeMission?.kind
  if (kind === 'commander-four-gate-defense' || kind === 'commander-sky-raid' || kind === 'commander-decapitation') {
    return kind
  }
  if (!profile.activeMission && profile.careerRetirement?.phase === 'final-stand') {
    return 'retirement-final-stand'
  }
  return null
}

/** Large single-player Town battles (four-gate siege, sky raid, decapitation, retirement finale) run in TownBattleWorker by default. */
export function shouldLaunchWorkerBattle(input: WorkerBattleGateInput): boolean {
  if (!input.supportsWorker || !input.townEntry) return false
  if (input.hasCoopLink || input.hasGuestLaunch || input.hasWindowCoop) return false
  if (!resolveWorkerTownMissionKind(input.profile)) return false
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

/** Resolve the stored Career standalone Game battlefield launch that should actively open on startup (excluding already-claimed auto-return saves). */
export function resolveStoredCareerGameLaunch(profile: CareerProfile | null | undefined): CareerCombatLaunch | null {
  if (!profile || profile.careerRetirement?.phase === 'completed') return null
  const active = profile.activeMission?.prisonBreak ? undefined : profile.activeMission
  if (active) {
    const captainStandalone = active.templateId === CAPTAIN_FRONTLINE_COMMAND_ID && active.kind === 'captain-outpost-defense'
      || active.templateId === CAPTAIN_EAGLE_BATTLE_ID && active.kind === 'captain-eagle-battle'
    if (captainStandalone) {
      if (profile.claimedBattleIds.includes(active.id)) return null
      return active.kind === 'captain-eagle-battle' ? createCaptainEagleLaunch(profile) : createCaptainFrontlineLaunch(profile)
    }
    const veteranAction = careerVeteranOutpostResumeAction(active, profile.claimedBattleIds)
    if (veteranAction) {
      return veteranAction === 'resume' ? createCareerVeteranOutpostLaunch(profile) : null
    }
    if (isCareerCommanderOutpostMission(active)) {
      return profile.claimedBattleIds.includes(active.id) ? null : createCareerCommanderOutpostLaunch(profile)
    }
    if (isCareerFelineBattle(active)) {
      return profile.claimedBattleIds.includes(active.id) ? null : createCareerFelineBattleLaunch(profile)
    }
    if (isCareerBridgeBattle(active)) {
      return profile.claimedBattleIds.includes(active.id) ? null : createCareerBridgeBattleLaunch(profile)
    }
  }
  const outpost = profile.activeOutpostMission
  if (outpost && !profile.claimedBattleIds.includes(outpost.id)) {
    return createCareerOutpostLaunch(profile)
  }
  return null
}

/** Total combatants scheduled for a Career standalone Game battlefield (friendly + enemy + reinforcements + personal squad + player). */
export function countCareerGameBattleUnits(profile: CareerProfile | null | undefined): number {
  if (!profile || profile.careerRetirement?.phase === 'completed') return 0
  const active = profile.activeMission?.prisonBreak ? undefined : profile.activeMission
  if (active) {
    const isGameMission = active.kind === 'captain-outpost-defense'
      || active.kind === 'captain-eagle-battle'
      || active.kind === 'veteran-outpost-defense'
      || active.kind === 'veteran-outpost-assault'
      || isCareerCommanderOutpostMission(active)
      || isCareerFelineBattle(active)
      || isCareerBridgeBattle(active)
    if (isGameMission) {
      return active.friendlyActorIds.length
        + active.targetActorIds.length
        + (active.reinforcementActorIds?.length ?? 0)
        + (active.personalSquad?.memberIds.length ?? 0)
        + 1
    }
  }
  const outpost = profile.activeOutpostMission
  if (outpost) {
    try {
      return countDefenseCampaignUnits(createCareerOutpostLaunch(profile)) + (outpost.personalSquad?.memberIds.length ?? 0)
    } catch {
      return 0
    }
  }
  return 0
}

/** Single-player Career standalone Game battlefields at or above 300 total combatants (plus Commander Last Stand) run in GameBattleWorker. */
export function shouldLaunchCareerGameWorkerBattle(input: CareerGameWorkerBattleGateInput): boolean {
  if (!input.supportsWorker || !input.profile) return false
  if (input.hasCoopLink || input.hasGuestLaunch || input.hasWindowCoop) return false
  const query = new URLSearchParams(input.search)
  if (query.has('noworkerbattle') || query.has('careerQa')) return false
  try {
    if (!resolveStoredCareerGameLaunch(input.profile)) return false
  } catch {
    return false
  }
  if (isCareerCommanderOutpostMission(input.profile.activeMission)) return true
  return countCareerGameBattleUnits(input.profile) >= GAME_WORKER_MIN_TOTAL_UNITS
}

export function careerCombatLaunchToGameArgs(config: CareerCombatLaunch): ActiveGameWorkerLaunch {
  if (config.type === 'career-bridge-battle') return { battleConfig: config.battle, bridgeLaunch: config, careerLaunch: config }
  if (config.type === 'captain-eagle' || config.type === 'career-feline-battle') return { battleConfig: config.battle, careerLaunch: config }
  return { campaignConfig: config, careerLaunch: config }
}

/** Strip active battle & retirement finale state from the Career save copy used to build the page's mirror Town scene. */
export function buildWorkerBattlePeaceLocal(local: Record<string, string>): Record<string, string> {
  const peace = { ...local }
  const raw = peace[CAREER_STORAGE_KEY]
  if (!raw) return peace
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const target = (parsed && typeof parsed === 'object' && parsed.profile && typeof parsed.profile === 'object'
      ? parsed.profile : parsed) as Record<string, unknown> | null
    if (target) {
      let changed = false
      for (const key of ['activeMission', 'careerRetirement', 'retirementRuntime', 'retirementTowerGuards'] as const) {
        if (key in target) {
          delete target[key]
          changed = true
        }
      }
      if (changed) peace[CAREER_STORAGE_KEY] = JSON.stringify(parsed)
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
  if (!activeSession?.missionId || activeSession.townMissionKind !== 'commander-four-gate-defense') return
  const ids = commanderFourGateHeroAssetIds(activeSession.missionId)
  await Promise.all(ids.map(id => HumanoidAssetRegistry.preloadAsset(HERO_ASSETS[id].descriptor)))
}

export async function waitForWorkerBattleReady(): Promise<void> {
  if (!activeSession) return
  await activeSession.started
}
