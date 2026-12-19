import { createCaptainEagleLaunch,createCaptainFrontlineLaunch,type CareerCombatLaunch } from './career/CaptainBattleLaunch'
import { installUiSounds } from './audio/UiSounds'
import { CAPTAIN_EAGLE_BATTLE_ID,CAPTAIN_FRONTLINE_COMMAND_ID } from './career/CaptainMissionCatalog'
import { createCareerBridgeBattleLaunch,createCareerFelineBattleLaunch,isCareerBridgeBattle,isCareerFelineBattle,recoverClaimedCareerBridgeBattle,type CareerBridgeBattleLaunch } from './career/CareerBridgeBattle'
/**
 * main.ts
 * Vite entry point.
 * Implements Custom Battle Setup official entrance with developer bypass and untrusted sessionStorage validation.
 */
import { BattleConfig,validateBattleConfig } from './battle/BattleConfig'
import {
DEFENSE_CAMPAIGN_SETUP_TARGET_STORAGE_KEY,
isDefenseCampaignStageUnlocked,
parseDefenseCampaignSetupTarget,
type DefenseCampaignSetupTarget,
} from './campaign/CampaignProgress'
import {
validateDefenseCampaignLaunchConfig,
type DefenseCampaignLaunchConfig,
} from './campaign/DefenseCampaignLaunch'
import { CAREER_RECOVERY_NOTICE_KEY,recoverFailedCareerMission } from './career/CareerMissionRecovery'
import { createCareerOutpostLaunch } from './career/CareerOutpostLaunch'
import { CAREER_OUTPOST_SESSION_KEY,clearCareerOutpost } from './career/CareerOutpostMission'
import { clearCareerMission } from './career/CareerProfile'
import { CareerProfileStore } from './career/CareerProfileStore'
import { careerVeteranOutpostResumeAction,RETIREMENT_ENDING_KEY,shouldResumeCareerTown } from './career/CareerResumeRouting'
import { commitCareerTutorial,deferCareerTutorial } from './career/CareerTutorial'
import { createCareerCaptainTutorialConfig,type CareerTutorialLaunch } from './career/CareerTutorialLaunch'
import { createCareerVeteranOutpostLaunch } from './career/CareerVeteranOutpost'
import { createCareerCommanderOutpostLaunch,isCareerCommanderOutpostMission } from './career/CommanderOutpost'
import { Game } from './Game'
import { coopSession } from './coop/CoopLink'
import { enterMirroredWorkerBattle } from './worker/WorkerBattleEntry'
import { announceCoopHostAway, announceCoopLaunch, consumeCoopGuestLaunch, isCoopGuestLaunch, listenForCoopLaunch, showCoopGuestEnd } from './coop/CoopLaunch'
import { mountCoopBadge, showCoopGuestWaiting, showCoopLobby } from './coop/CoopLobbyUI'
import { enterCareerTown,recoverSettledStartupMissionReturn,TOWN_ENTRY_KEY } from './town/CareerTownEntry'
import {
  getActiveGameWorkerLaunch,
  isWorkerBattleActive,
  markWorkerBattleFallbackOnce,
  prepareWorkerBattleIfNeeded,
  setWorkerBattleProgressHandler,
  shouldLaunchCareerGameWorkerBattle,
  shouldLaunchGameWorkerBattle,
  terminateWorkerBattle,
  waitForWorkerBattleReady,
} from './town/worker/WorkerBattleLaunch'
import { markCareerMissionReturnToSergeant } from './town/SergeantReturn'
import { BattleReferenceUI } from './ui/BattleReferenceUI'
import { BattleSetupUI } from './ui/BattleSetupUI'
import { CampaignSetupUI } from './ui/CampaignSetupUI'
import { MainMenuUI } from './ui/MainMenuUI'
import { HorseAssetLoadError } from './world/HorseAssetRegistry'

if (import.meta.env.DEV) void import('./debug/EquipmentRenderCensus')
if (import.meta.env.DEV) void import('./debug/MainPassCensus')
if (import.meta.env.DEV) void import('./debug/HorseCorneaTransmissionControl')
if (import.meta.env.DEV) void import('./debug/ShadowPassCensus')

let currentCareerMissionId: string | undefined
let recoveringCareerMission = false
let currentCareerTutorial: CareerTutorialLaunch | undefined
let recoveringCareerTutorial = false

function handleCareerTutorialError(context: CareerTutorialLaunch, error: unknown): void {
  if (recoveringCareerTutorial) return
  const store = new CareerProfileStore(), loaded = store.loadChecked()
  if (loaded.profile?.tutorial?.careerId !== context.careerId || loaded.profile.tutorial.session?.id !== context.sessionId) return
  recoveringCareerTutorial = true
  const game = (window as unknown as { game?: unknown }).game
  if (game instanceof Game) game.abortCareerDeployment()
  console.error('[Career tutorial] Scene failure; saved progress retained', error)
  showCareerRecoveryError('訓練場出了點狀況。練過的進度和獎勵都還在，這次不算輸。', () => window.location.reload(), '重試教學')
  const back = document.createElement('button'); back.textContent = '晚點再練，先回城'
  back.onclick = () => {
    const result = commitCareerTutorial(store, context.careerId, next => deferCareerTutorial(next, context.stage), context.sessionId)
    if (!result.ok) { back.textContent = '沒存好，點一下再試'; return }
    sessionStorage.setItem(TOWN_ENTRY_KEY, '1')
    window.location.assign(window.location.pathname)
  }
  document.getElementById('career-recovery-error')?.append(back)
}

function showCareerRecoveryError(message: string, retry: () => void, label = '重試返回城鎮'): void {
  document.getElementById('asset-loading-status')?.remove()
  document.getElementById('career-recovery-error')?.remove()
  const panel = document.createElement('div')
  panel.id = 'career-recovery-error'
  panel.style.cssText = 'position:fixed;inset:0;z-index:10000;background:#171411;color:#eee;display:grid;place-content:center;gap:14px;padding:20px;font:16px system-ui;text-align:center'
  const info = document.createElement('p'); info.textContent = message
  const button = document.createElement('button')
  button.textContent = label
  button.onclick = retry
  panel.append(info, button)
  document.body.appendChild(panel)
}

function handleCareerMissionError(missionId: string, error: unknown): void {
  if (isCoopGuestLaunch()) { console.error('[coop] guest mission failed', error); showCoopGuestEnd('合作任務開不了'); return }
  if (recoveringCareerMission) return
  console.error('[Career] Technical mission deployment failure', { missionId }, error)
  const store = new CareerProfileStore()
  const loaded = store.loadChecked()
  // A late callback must not clear a newer accepted mission.
  if (loaded.profile && loaded.profile.activeMission?.id !== missionId
    && loaded.profile.activeOutpostMission?.id !== missionId) return
  const game = (window as unknown as { game?: unknown }).game
  if (game instanceof Game) game.abortCareerDeployment()
  if (loaded.profile?.activeMission?.id === missionId && isCareerBridgeBattle(loaded.profile.activeMission)) {
    showCareerRecoveryError('橋頭戰場沒能載入。部隊和戰況都還在，重新載入再試一次。', () => window.location.reload(), '重新載入')
    return
  }
  const recovered = recoverFailedCareerMission(store, missionId)
  if (recovered === 'retry-required') {
    showCareerRecoveryError('守城戰場沒能載入。任務和部隊都還在，重新載入再試一次。', () => window.location.reload(), '重新載入')
    return
  }
  if (recovered === 'stale') return
  if (recovered !== 'recovered') {
    showCareerRecoveryError('部隊沒能出發，存檔也還沒存好。原本的存檔還在。', () => handleCareerMissionError(missionId, error))
    return
  }
  recoveringCareerMission = true
  try {
    document.exitPointerLock?.()
    sessionStorage.removeItem(CAREER_OUTPOST_SESSION_KEY)
    sessionStorage.removeItem('sagaburst_campaign_config_v2')
    sessionStorage.removeItem('sagaburst_battle_config_v2')
    sessionStorage.removeItem(DEFENSE_CAMPAIGN_SETUP_TARGET_STORAGE_KEY)
    sessionStorage.setItem(CAREER_RECOVERY_NOTICE_KEY, '部隊沒能出發，你回到了城鎮。角色、私兵和軍功都還在。')
    sessionStorage.setItem(TOWN_ENTRY_KEY, '1')
    // Reload disposes even a partially constructed WebGL scene and all stale RAF jobs.
    window.location.assign(window.location.pathname)
  } catch (routeError) {
    recoveringCareerMission = false
    console.error('[Career] Could not navigate back to Town', routeError)
    showCareerRecoveryError('任務已取消，但沒能自動回城。', () => window.location.assign(window.location.pathname))
  }
}

window.addEventListener('error', e => {
  if (currentCareerTutorial) { e.preventDefault(); handleCareerTutorialError(currentCareerTutorial, e.error ?? new Error(e.message)); return }
  if (currentCareerMissionId && !recoveringCareerMission) {
    e.preventDefault()
    handleCareerMissionError(currentCareerMissionId, e.error ?? new Error(e.message))
    return
  }
  const errDiv = document.createElement('div')
  errDiv.style.cssText = 'position:absolute;top:10px;left:10px;color:red;z-index:9999;background:rgba(0,0,0,.8);padding:10px'
  errDiv.textContent = `Error: ${e.message} ${e.filename}:${e.lineno}`
  document.body.appendChild(errDiv)
})

window.addEventListener('unhandledrejection', e => {
  if (currentCareerTutorial) { e.preventDefault(); handleCareerTutorialError(currentCareerTutorial, e.reason); return }
  if (!currentCareerMissionId || recoveringCareerMission) return
  e.preventDefault()
  handleCareerMissionError(currentCareerMissionId, e.reason)
})

installUiSounds()
const container = document.getElementById('canvas-container')
if (!container) throw new Error('#canvas-container not found')

let gameLaunchPending = false
async function launchGame(
  battleConfig?: BattleConfig,
  campaignConfig?: DefenseCampaignLaunchConfig,
  trainingGround = false,
  bridgeLaunch?: CareerBridgeBattleLaunch,
  tutorialLaunch?: CareerTutorialLaunch,
): Promise<void> {
  if (gameLaunchPending) return
  gameLaunchPending = true
  document.getElementById('career-recovery-error')?.remove()
  const missionId = bridgeLaunch?.careerMissionId ?? campaignConfig?.careerMissionId ?? battleConfig?.careerEagleMissionId ?? battleConfig?.careerFelineMissionId
  currentCareerMissionId = missionId
  currentCareerTutorial = tutorialLaunch
  recoveringCareerTutorial = false
  const loading = document.createElement('div')
  loading.id = 'asset-loading-status'
  loading.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;color:#eee;background:#171411;z-index:9998;font:16px system-ui'
  loading.setAttribute('role', 'status')
  loading.textContent = bridgeLaunch ? '部隊正在趕往石橋…' : battleConfig?.careerFelineMissionId ? '部隊正在出發…' : battleConfig?.careerEagleMissionId ? '巨鷹正在升空…' : campaignConfig?.careerMissionId ? '正在趕往前哨…' : '戰場準備中…'
  document.body.appendChild(loading)

  try {
    // Let the overlay paint before cached assets lead into synchronous scene creation.
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const workerBattle = isWorkerBattleActive()
    if (workerBattle) setWorkerBattleProgressHandler(text => { loading.textContent = text })
    const game = await Game.create(container!, battleConfig, campaignConfig, text => { loading.textContent = text }, trainingGround, bridgeLaunch, tutorialLaunch)
    if (workerBattle && game instanceof Game) {
      await waitForWorkerBattleReady()
      setWorkerBattleProgressHandler(undefined)
      // The worker has its army; keep the loading screen until this page shows every soldier too.
      await enterMirroredWorkerBattle(game, text => { loading.textContent = text })
    }
    ;(window as unknown as { game: unknown }).game = game
    if (missionId && game instanceof Game) game.onCareerDeploymentError = error => handleCareerMissionError(missionId, error)
    loading.remove()
  } catch (error: unknown) {
    const e = error instanceof Error ? error : new Error(String(error))
    setWorkerBattleProgressHandler(undefined)
    loading.remove()
    if (isWorkerBattleActive()) {
      console.error('[worker-battle] Game worker failed; falling back to single-player', e)
      terminateWorkerBattle()
      sessionStorage.removeItem('sagaburst_coop_guest_launch')
      delete (window as unknown as { sagaburstCoop?: unknown }).sagaburstCoop
      markWorkerBattleFallbackOnce()
      window.location.reload()
      return
    }
    if (e instanceof HorseAssetLoadError) {
      showCareerRecoveryError(e.message, () => { void launchGame(battleConfig, campaignConfig, trainingGround, bridgeLaunch, tutorialLaunch) }, '重試載入')
      return
    }
    if (tutorialLaunch) { handleCareerTutorialError(tutorialLaunch, e); return }
    if (missionId) { handleCareerMissionError(missionId, e); return }
    showCareerRecoveryError(`寫實資產載入失敗：${e.message}`, () => { void launchGame(battleConfig, campaignConfig, trainingGround, bridgeLaunch, tutorialLaunch) }, '重試載入')
  } finally { gameLaunchPending = false }
}

async function launchCareerTutorial(context: CareerTutorialLaunch): Promise<void> {
  // The tutorial is single-player: co-op guests keep the host's Town and its services meanwhile.
  announceCoopHostAway()
  const loaded = new CareerProfileStore().loadChecked(), profile = loaded.profile
  if (!profile || profile.tutorial?.careerId !== context.careerId || profile.tutorial.session?.id !== context.sessionId) {
    showCareerRecoveryError('這段訓練跟你目前的角色對不上，請重新進入生涯。', () => window.location.reload(), '重新載入')
    return
  }
  try {
    await launchGame(context.stage === 'captain' ? createCareerCaptainTutorialConfig(profile) : undefined,
      undefined, context.stage === 'recruit', undefined, context)
  } catch (error) { handleCareerTutorialError(context, error) }
}

function launchCareerCombat(config: CareerCombatLaunch): Promise<void> {
  if (!isCoopGuestLaunch()) {
    const profile = new CareerProfileStore().loadChecked().profile
    if (shouldLaunchCareerGameWorkerBattle({
      profile,
      search: window.location.search,
      hasCoopLink: sessionStorage.getItem('sagaburst_coop_link') !== null,
      hasGuestLaunch: false,
      hasWindowCoop: Boolean((window as unknown as { sagaburstCoop?: unknown }).sagaburstCoop),
      supportsWorker: typeof Worker !== 'undefined',
    })) {
      sessionStorage.removeItem(TOWN_ENTRY_KEY)
      window.location.reload()
      return Promise.resolve()
    }
    announceCoopLaunch(config)
  }
  if (config.type === 'career-bridge-battle') return launchGame(config.battle, undefined, false, config)
  return config.type === 'captain-eagle' || config.type === 'career-feline-battle' ? launchGame(config.battle) : launchGame(undefined, config)
}

/** Catch errors in launch builders too, before launchGame gets a config. */
async function resumeStoredCareerMission(missionId: string, build: () => CareerCombatLaunch): Promise<void> {
  try { await launchCareerCombat(build()) }
  catch (error) { handleCareerMissionError(missionId, error) }
}

async function bootstrap(): Promise<void> {
  const query = new URLSearchParams(window.location.search)
  try {
    await prepareWorkerBattleIfNeeded(TOWN_ENTRY_KEY)
  } catch (error) {
    console.error('[worker-battle] failed to start worker, falling back to single-player', error)
    terminateWorkerBattle()
    sessionStorage.removeItem('sagaburst_coop_guest_launch')
    delete (window as unknown as { sagaburstCoop?: unknown }).sagaburstCoop
  }
  // LAN co-op runs before every save/session route: a guest never resumes its own Career inside the host's mission.
  const coop = coopSession()
  await coop.init()
  mountCoopBadge()
  listenForCoopLaunch()
  const coopLaunch = consumeCoopGuestLaunch(coop.isGuest)
  if (coopLaunch) {
    const workerGame = isWorkerBattleActive() ? getActiveGameWorkerLaunch() : null
    if (coopLaunch.scene === 'game' && workerGame) {
      if (workerGame.careerLaunch) await launchCareerCombat(workerGame.careerLaunch)
      else await launchGame(workerGame.battleConfig, workerGame.campaignConfig, false, workerGame.bridgeLaunch)
    } else if (coopLaunch.scene === 'game' && coopLaunch.config) await launchCareerCombat(coopLaunch.config)
    else if (coopLaunch.scene === 'town') await (await import('./coop/CoopGuestScenes')).launchCoopGuestTown(container!)
    else if (coopLaunch.scene === 'trial') await (await import('./coop/CoopGuestScenes')).launchCoopGuestTrial(container!)
    else if (coopLaunch.scene === 'prison') await (await import('./coop/CoopGuestScenes')).launchCoopGuestPrison(container!)
    else await (await import('./coop/CoopGuestScenes')).launchCoopGuestArena(container!)
    return
  }
  if (coop.isGuest) {
    showCoopGuestWaiting(() => window.location.assign(window.location.pathname))
    return
  }
  if (import.meta.env.DEV && query.get('careerQa') === 'retirement') {
    const { installCareerRetirementQa } = await import('./debug/CareerRetirementQA')
    installCareerRetirementQa()
  }
  if (import.meta.env.DEV && query.get('careerQa') === 'commander-v') {
    const { installCommanderFourGateQa } = await import('./debug/CommanderFourGateQA')
    installCommanderFourGateQa(query)
  }
  if (import.meta.env.DEV && query.has('duelarena')) {
    // DEV-only walk-through; never reads or writes Career/session launch state.
    const { launchDuelArenaPreview, resolveDuelArenaPreviewSetup } = await import('./debug/DuelArenaPreview')
    const setup = resolveDuelArenaPreviewSetup(query)
    if (setup) {
      await launchDuelArenaPreview(container!, setup)
      return
    }
  }
  if (import.meta.env.DEV && query.has('townarchitecture')) {
    const { launchTownArchitectureShowcase, resolveTownArchitectureShowcase } = await import('./debug/TownArchitectureShowcase')
    const faction = resolveTownArchitectureShowcase(query)
    if (faction) {
      await launchTownArchitectureShowcase(container!, faction)
      return
    }
  }
  if (import.meta.env.DEV && query.get('fourgatepreview') === '1') {
    const { launchTownFourGateSiegePreview } = await import('./debug/TownFourGateSiegePreview')
    await launchTownFourGateSiegePreview(container!)
    return
  }
  // Legacy public trial links now enter the unified sandbox. This takes priority
  // over Career/session resumes and does not inspect or change those saves.
  if (query.get('training') === '1' || query.get('freeride') === '1') {
    await launchGame(undefined, undefined, true)
    return
  }
  const menuOnly = query.get('menu') === '1'
  if (import.meta.env.DEV && ['viking-t4', 'roman-t4', 'centurion-t4', 'viking-heavy-t4', 'viking-heavy-t5', 'maki-t4', 'roman-t5', 'viking-t5', 'byzantine-t5', 'roman-civilian', 'viking-civilian', 'roman-t1', 'roman-t2', 'roman-t3', 'viking-t1', 'viking-t2', 'viking-t3'].includes(query.get('devhero') ?? '')) {
    const { launchVikingHeroPreview, ROMAN_HERO } = await import('./debug/VikingHeroPreview')
    const { HERO_ASSETS } = await import('./world/HeroAssetCatalog')
    const { CIVILIAN_HUMANOID_ASSETS, ORDINARY_HUMANOID_ASSETS, TIERED_ORDINARY_HUMANOID_ASSETS } = await import('./world/HumanoidAssetRegistry')
    const requested = query.get('devhero')
    const tiered = requested === 'roman-t1' || requested === 'roman-t2' || requested === 'viking-t1' || requested === 'viking-t2'
      ? TIERED_ORDINARY_HUMANOID_ASSETS[requested] : undefined
    const descriptor = tiered ?? (requested === 'roman-t3' ? ORDINARY_HUMANOID_ASSETS.roman : requested === 'viking-t3' ? ORDINARY_HUMANOID_ASSETS.viking : requested === 'roman-civilian' ? CIVILIAN_HUMANOID_ASSETS.roman
      : requested === 'viking-civilian' ? CIVILIAN_HUMANOID_ASSETS.viking
      : requested === 'roman-t5' ? HERO_ASSETS['roman-hero-t5'].descriptor
      : requested === 'viking-t5' ? HERO_ASSETS['viking-hero-t5'].descriptor
      : requested === 'byzantine-t5' ? HERO_ASSETS['byzantine-cataphract-t5'].descriptor
      : requested === 'centurion-t4' ? HERO_ASSETS['roman-centurion-t4'].descriptor
      : requested === 'viking-heavy-t4' ? HERO_ASSETS['viking-heavy-hero-t4'].descriptor
      : requested === 'viking-heavy-t5' ? HERO_ASSETS['viking-heavy-hero-t5'].descriptor
      : requested === 'maki-t4' ? (await import('./world/MakiRangerEquipment')).MAKI_HERO : requested === 'roman-t4' ? ROMAN_HERO : undefined)
    await launchVikingHeroPreview(container!, descriptor)
    return
  }
  const isDevCombat = query.has('devcombat')
  const isDevModels = query.has('devmodels')
  const isDamageableTest = import.meta.env.DEV && query.has('damageabletest')
  const isCampaignOutpostPreview = import.meta.env.DEV && query.has('campaignoutpost')
  const isBridgePreview = import.meta.env.DEV && query.has('bridgepreview')

  // 1. Highest priority: Developer scene modes (bypass setup UI)
  // Note: legacyhumanoids is a rendering modifier, not a standalone scene mode
  if (
    isDevCombat
    || isDevModels
    || isDamageableTest
    || isCampaignOutpostPreview
    || isBridgePreview
    || (import.meta.env.DEV && query.has('devbowqa'))
  ) {
    await launchGame()
    return
  }

  // 2. Trusted replay / reload state is stored in sessionStorage, but must
  // still pass validation before it can bypass the official menu.
  const careerStore = new CareerProfileStore()
  const outpostProfile = menuOnly ? null : careerStore.loadChecked().profile
  // A saved ending wins over stale mission fields without rewriting the Career save.
  const completedCareer = outpostProfile?.careerRetirement?.phase === 'completed'
  const activeCareerMission = completedCareer || outpostProfile?.activeMission?.prisonBreak ? undefined : outpostProfile?.activeMission
  const tutorialSession = !completedCareer && !outpostProfile?.activeMission?.prisonBreak && !activeCareerMission && !outpostProfile?.activeOutpostMission
    && !outpostProfile?.activeRace && !outpostProfile?.careerRetirement && outpostProfile?.townEvent?.state !== 'hostile'
    ? outpostProfile?.tutorial?.session : undefined
  if (tutorialSession) {
    await launchCareerTutorial({ careerId: tutorialSession.careerId, sessionId: tutorialSession.id, stage: tutorialSession.stage })
    return
  }
  // Capture is checked before generic claimed-battle recovery can consume its original mission.
  if (!completedCareer && outpostProfile?.activeMission?.prisonBreak) {
    sessionStorage.removeItem('sagaburst_battle_config_v2')
    sessionStorage.removeItem('sagaburst_campaign_config_v2')
    sessionStorage.setItem(TOWN_ENTRY_KEY, '1')
  }
  const settleClaimedOnStartup = (
    clearedProfile: ReturnType<typeof clearCareerMission>,
    personalSquad: NonNullable<typeof activeCareerMission>['personalSquad'] | undefined,
    errorMessage: string,
  ): boolean => {
    if (recoverSettledStartupMissionReturn(clearedProfile, careerStore, personalSquad)) return true
    showCareerRecoveryError(errorMessage, () => window.location.reload())
    return false
  }
  const captainStandalone = activeCareerMission?.templateId === CAPTAIN_FRONTLINE_COMMAND_ID && activeCareerMission.kind === 'captain-outpost-defense'
    || activeCareerMission?.templateId === CAPTAIN_EAGLE_BATTLE_ID && activeCareerMission.kind === 'captain-eagle-battle'
  if (outpostProfile && activeCareerMission && captainStandalone) {
    if (outpostProfile.claimedBattleIds.includes(activeCareerMission.id)) {
      if (!settleClaimedOnStartup(clearCareerMission(outpostProfile, activeCareerMission.id), activeCareerMission.personalSquad, '回城狀態沒存好，軍功都還在。')) return
    } else {
      await resumeStoredCareerMission(activeCareerMission.id, () => activeCareerMission.kind === 'captain-eagle-battle'
        ? createCaptainEagleLaunch(outpostProfile) : createCaptainFrontlineLaunch(outpostProfile))
      return
    }
  }
  const veteranAction = outpostProfile ? careerVeteranOutpostResumeAction(activeCareerMission, outpostProfile.claimedBattleIds) : null
  if (outpostProfile && activeCareerMission && veteranAction) {
    if (veteranAction === 'settle') {
      if (!settleClaimedOnStartup(clearCareerMission(outpostProfile, activeCareerMission.id), activeCareerMission.personalSquad, '回城狀態沒存好，軍功都還在。')) return
    } else {
      // A defeat lock or a terminal battle whose claim could not be saved must return to its battle for spectating or retry.
      await resumeStoredCareerMission(activeCareerMission.id, () => createCareerVeteranOutpostLaunch(outpostProfile))
      return
    }
  }
  if (outpostProfile && activeCareerMission && isCareerCommanderOutpostMission(activeCareerMission)) {
    if (outpostProfile.claimedBattleIds.includes(activeCareerMission.id)) {
      if (!settleClaimedOnStartup(clearCareerMission(outpostProfile, activeCareerMission.id), activeCareerMission.personalSquad, '回城狀態沒存好，軍功都還在。')) return
    } else {
      await resumeStoredCareerMission(activeCareerMission.id, () => createCareerCommanderOutpostLaunch(outpostProfile))
      return
    }
  }
  if (outpostProfile && activeCareerMission && isCareerFelineBattle(activeCareerMission)) {
    if (outpostProfile.claimedBattleIds.includes(activeCareerMission.id)) {
      if (!settleClaimedOnStartup(clearCareerMission(outpostProfile, activeCareerMission.id), activeCareerMission.personalSquad, '回城狀態沒存好，軍功都還在。')) return
    } else {
      await resumeStoredCareerMission(activeCareerMission.id, () => createCareerFelineBattleLaunch(outpostProfile))
      return
    }
  }
  if (outpostProfile && activeCareerMission && isCareerBridgeBattle(activeCareerMission)) {
    const recovery = recoverClaimedCareerBridgeBattle(outpostProfile, careerStore)
    if (recovery === 'save-failed') {
      showCareerRecoveryError('回城狀態沒存好，軍功都還在。', () => window.location.reload())
      return
    }
    if (recovery === 'return-to-town') {
      sessionStorage.removeItem(CAREER_OUTPOST_SESSION_KEY)
      sessionStorage.setItem(TOWN_ENTRY_KEY, '1')
      markCareerMissionReturnToSergeant()
    } else {
      await resumeStoredCareerMission(activeCareerMission.id, () => createCareerBridgeBattleLaunch(outpostProfile))
      return
    }
  }
  if (!completedCareer && outpostProfile?.activeOutpostMission) {
    const mission = outpostProfile.activeOutpostMission
    if (outpostProfile.claimedBattleIds.includes(mission.id)) {
      if (!settleClaimedOnStartup(clearCareerOutpost(outpostProfile), mission.personalSquad, '回城狀態沒存好，軍功都還在。')) return
    } else {
      // Rebuild from Career state rather than trusting a free Campaign setup loadout.
      await resumeStoredCareerMission(mission.id, () => createCareerOutpostLaunch(outpostProfile))
      return
    }
  }
  if (!menuOnly) sessionStorage.removeItem(CAREER_OUTPOST_SESSION_KEY)
  let savedCampaign: DefenseCampaignLaunchConfig | null = null
  try {
    const raw = menuOnly ? null : sessionStorage.getItem('sagaburst_campaign_config_v2')
    if (raw) {
      const parsed = JSON.parse(raw)
      const validation = validateDefenseCampaignLaunchConfig(parsed)
      if (
        validation.valid
        && !parsed.careerMissionId
        && !parsed.careerMissionKind
        && !parsed.careerReliefPhase
        && !parsed.careerVeteranOutpost
        && !parsed.careerCommanderOutpost
        && !parsed.careerPersonalSquad
        && parsed.capabilities === undefined
        && parsed.deploymentSeconds === undefined
        && isDefenseCampaignStageUnlocked(parsed.defenderFaction, parsed.stageId)
      ) {
        savedCampaign = parsed
      } else {
        console.warn('Invalid or locked campaign config; original session data retained:', validation.errors)
      }
    }
  } catch (err) {
    console.warn('Failed to parse sessionStorage campaign config:', err)
  }

  // Consumed here: only the reload right after the final battle opens the ending; a later one goes home.
  const endingJustSaved = sessionStorage.getItem(RETIREMENT_ENDING_KEY) === '1'
  sessionStorage.removeItem(RETIREMENT_ENDING_KEY)
  const careerResume = !menuOnly && shouldResumeCareerTown(outpostProfile, sessionStorage.getItem(TOWN_ENTRY_KEY) === '1', endingJustSaved)
  if (savedCampaign && !careerResume) {
    await launchGame(undefined, savedCampaign)
    return
  }

  let savedConfig: BattleConfig | null = null
  try {
    const raw = menuOnly ? null : sessionStorage.getItem('sagaburst_battle_config_v2')
    if (raw) {
      const parsed = JSON.parse(raw)
      const validation = validateBattleConfig(parsed)
      if (validation.valid && !parsed.careerEagleMissionId && !parsed.careerFelineMissionId) {
        savedConfig = parsed
      } else {
        console.warn('Invalid battle config; original session data retained:', validation.errors)
      }
    }
  } catch (err) {
    console.warn('Failed to parse sessionStorage battle config:', err)
  }

  if (savedConfig && !careerResume) {
    await launchGame(savedConfig)
    return
  }

  let requestedCampaignSetup: DefenseCampaignSetupTarget | null = null
  try {
    const raw = menuOnly ? null : sessionStorage.getItem(DEFENSE_CAMPAIGN_SETUP_TARGET_STORAGE_KEY)
    if (!menuOnly) sessionStorage.removeItem(DEFENSE_CAMPAIGN_SETUP_TARGET_STORAGE_KEY)
    if (raw) {
      const parsed = parseDefenseCampaignSetupTarget(JSON.parse(raw))
      if (
        parsed
        && isDefenseCampaignStageUnlocked(parsed.defenderFaction, parsed.stageId)
      ) {
        requestedCampaignSetup = parsed
      }
    }
  } catch (err) {
    console.warn('Failed to parse next campaign setup target:', err)
    sessionStorage.removeItem(DEFENSE_CAMPAIGN_SETUP_TARGET_STORAGE_KEY)
  }

  // 3. Official entry: choose Custom Battle or Campaign first.
  let showHome: () => void

  const showCampaignSetup = (initialTarget?: DefenseCampaignSetupTarget): void => {
    const campaignUI = new CampaignSetupUI()
    campaignUI.mount(
      document.body,
      async (config) => {
        try {
          sessionStorage.removeItem('sagaburst_battle_config_v2')
          sessionStorage.removeItem(DEFENSE_CAMPAIGN_SETUP_TARGET_STORAGE_KEY)
          sessionStorage.setItem('sagaburst_campaign_config_v2', JSON.stringify(config))
        } catch (e) {
          console.warn('sessionStorage set error', e)
        }
        if (shouldLaunchGameWorkerBattle({
          campaignConfig: config,
          search: window.location.search,
          hasCoopLink: sessionStorage.getItem('sagaburst_coop_link') !== null,
          hasGuestLaunch: isCoopGuestLaunch(),
          hasWindowCoop: Boolean((window as unknown as { sagaburstCoop?: unknown }).sagaburstCoop),
          supportsWorker: typeof Worker !== 'undefined',
        })) {
          window.location.reload()
          return
        }
        await launchGame(undefined, config)
      },
      () => {
        campaignUI.destroy()
        showHome()
      },
      initialTarget,
    )
  }

  const showCustomBattle = (initialConfig?: BattleConfig): void => {
    const setupUI = new BattleSetupUI(initialConfig)
    setupUI.mount(
      document.body,
      async (config) => {
        try {
          sessionStorage.removeItem('sagaburst_campaign_config_v2')
          sessionStorage.removeItem(DEFENSE_CAMPAIGN_SETUP_TARGET_STORAGE_KEY)
          sessionStorage.setItem('sagaburst_battle_config_v2', JSON.stringify(config))
        } catch (e) {
          console.warn('sessionStorage set error', e)
        }
        if (shouldLaunchGameWorkerBattle({
          battleConfig: config,
          search: window.location.search,
          hasCoopLink: sessionStorage.getItem('sagaburst_coop_link') !== null,
          hasGuestLaunch: isCoopGuestLaunch(),
          hasWindowCoop: Boolean((window as unknown as { sagaburstCoop?: unknown }).sagaburstCoop),
          supportsWorker: typeof Worker !== 'undefined',
        })) {
          window.location.reload()
          return
        }
        await launchGame(config)
      },
      () => {
        setupUI.destroy()
        showHome()
      },
    )
  }

  showHome = (): void => {
    sessionStorage.removeItem(TOWN_ENTRY_KEY)
    const menu = new MainMenuUI()
    menu.mount(document.body, {
      onTrainingGround: () => { menu.destroy(); void launchGame(undefined, undefined, true) },
      onCareer: () => { menu.destroy(); enterCareerTown(container!, launchCareerCombat, showHome, handleCareerMissionError, launchCareerTutorial) },
      onCoop: () => {
        menu.destroy()
        showCoopLobby(showHome,
          () => enterCareerTown(container!, launchCareerCombat, showHome, handleCareerMissionError, launchCareerTutorial),
          () => showCoopGuestWaiting(() => window.location.assign(window.location.pathname)))
      },
      onCustomBattle: () => {
        menu.destroy()
        showCustomBattle()
      },
      onCampaign: () => {
        menu.destroy()
        showCampaignSetup()
      },
      onReference: () => {
        menu.destroy()
        const referenceUI = new BattleReferenceUI()
        referenceUI.mount(document.body, () => {
          referenceUI.destroy()
          showHome()
        })
      },
    })
  }

  if (careerResume) {
    enterCareerTown(container!, launchCareerCombat, showHome, handleCareerMissionError, launchCareerTutorial)
  } else if (requestedCampaignSetup) {
    showCampaignSetup(requestedCampaignSetup)
  } else {
    showHome()
  }
}

void bootstrap()
