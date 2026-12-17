import { validateBattleConfig, type BattleConfig } from '../../battle/BattleConfig'
import { isDefenseCampaignStageUnlocked } from '../../campaign/CampaignProgress'
import { validateDefenseCampaignLaunchConfig, type DefenseCampaignLaunchConfig } from '../../campaign/DefenseCampaignLaunch'
import { resolveCareerTownSceneContext } from '../../career/CareerFieldSceneContext'
import type { CareerProfile } from '../../career/CareerProfile'
import { CareerProfileStore } from '../../career/CareerProfileStore'
import { shouldResumeCareerTown } from '../../career/CareerResumeRouting'
import type { CoopMessage } from '../../coop/CoopLink'
import { COOP_PROTOCOL_VERSION } from '../../coop/CoopProtocol'
import type { CharacterFaction } from '../../world/CharacterVisuals'
import {
  WORKER_BATTLE_LAUNCH_ID,
  WORKER_FALLBACK_ONCE_KEY,
  buildWorkerBattlePeaceLocal,
  careerCombatLaunchToGameArgs,
  getActiveWorkerSession,
  resolveStoredCareerGameLaunch,
  resolveWorkerTownMissionKind,
  setActiveWorkerSession,
  shouldLaunchCareerGameWorkerBattle,
  shouldLaunchGameWorkerBattle,
  shouldLaunchWorkerBattle,
  terminateWorkerBattle,
  type ActiveGameWorkerLaunch,
  type ActiveWorkerSession,
  type WorkerTownMissionKind,
} from '../../worker/WorkerBattleState'

export {
  GAME_WORKER_MIN_TOTAL_UNITS,
  WORKER_BATTLE_LAUNCH_ID,
  buildWorkerBattlePeaceLocal,
  careerCombatLaunchToGameArgs,
  countBattleConfigUnits,
  countCareerGameBattleUnits,
  countDefenseCampaignUnits,
  getActiveGameWorkerLaunch,
  isWorkerBattleActive,
  markWorkerBattleFallbackOnce,
  preloadWorkerBattleHeroAssets,
  resolveStoredCareerGameLaunch,
  resolveWorkerTownMissionKind,
  setWorkerBattleProgressHandler,
  shouldLaunchCareerGameWorkerBattle,
  shouldLaunchGameWorkerBattle,
  shouldLaunchWorkerBattle,
  terminateWorkerBattle,
  waitForWorkerBattleReady,
  type ActiveGameWorkerLaunch,
  type CareerGameWorkerBattleGateInput,
  type GameWorkerBattleGateInput,
  type WorkerBattleGateInput,
  type WorkerTownMissionKind,
} from '../../worker/WorkerBattleState'

const GUEST_LAUNCH_KEY = 'sagaburst_coop_guest_launch'
const COOP_LINK_KEY = 'sagaburst_coop_link'

function snapshotStorage(storage: Storage): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key !== null) out[key] = storage.getItem(key) ?? ''
  }
  return out
}

function hasExternalGuestLaunch(): boolean {
  const raw = sessionStorage.getItem(GUEST_LAUNCH_KEY)
  if (raw === null) return false
  try {
    const parsed = JSON.parse(raw) as { id?: unknown }
    if (parsed?.id === WORKER_BATTLE_LAUNCH_ID) return false
  } catch { /* Treat malformed launch marker as external. */ }
  return true
}

function isNonGameWorkerStartupQuery(query: URLSearchParams): boolean {
  return query.get('menu') === '1'
    || query.get('training') === '1'
    || query.get('freeride') === '1'
    || query.has('devcombat')
    || query.has('devmodels')
    || query.has('damageabletest')
    || query.has('campaignoutpost')
    || query.has('bridgepreview')
    || query.has('devbowqa')
    || query.has('devhero')
    || query.has('duelarena')
    || query.has('townarchitecture')
    || query.get('fourgatepreview') === '1'
}

function readStoredGameWorkerLaunch(profile: CareerProfile | null, townEntryKey: string): ActiveGameWorkerLaunch | null {
  const query = new URLSearchParams(window.location.search)
  if (isNonGameWorkerStartupQuery(query)) return null
  const completedCareer = profile?.careerRetirement?.phase === 'completed'
  const hasPendingCareer = !completedCareer && Boolean(
    profile?.activeMission
    || profile?.activeOutpostMission
    || profile?.tutorial?.session
    || shouldResumeCareerTown(profile, sessionStorage.getItem(townEntryKey) === '1'),
  )
  if (hasPendingCareer) return null

  try {
    const rawCampaign = sessionStorage.getItem('sagaburst_campaign_config_v2')
    if (rawCampaign) {
      const parsed = JSON.parse(rawCampaign) as DefenseCampaignLaunchConfig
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
        return { campaignConfig: parsed }
      }
    }
  } catch { /* ignore malformed campaign storage */ }

  try {
    const rawBattle = sessionStorage.getItem('sagaburst_battle_config_v2')
    if (rawBattle) {
      const parsed = JSON.parse(rawBattle) as BattleConfig
      const validation = validateBattleConfig(parsed)
      if (validation.valid && !parsed.careerEagleMissionId && !parsed.careerFelineMissionId) {
        return { battleConfig: parsed }
      }
    }
  } catch { /* ignore malformed battle storage */ }

  return null
}

async function mountWorkerSession(
  worker: Worker,
  startPayload: unknown,
  options: {
    missionId: string | null
    townMissionKind?: WorkerTownMissionKind
    townWorldFaction?: CharacterFaction
    gameLaunch?: ActiveGameWorkerLaunch
  },
): Promise<void> {
  const heard = new Set<(frame: string | Uint8Array) => void>()
  const heardPosts = new Set<(message: CoopMessage, from: number) => void>()
  let resolveReady!: () => void
  let rejectReady!: (error: Error) => void
  let resolveStarted!: () => void
  let rejectStarted!: (error: Error) => void
  const ready = new Promise<void>((res, rej) => { resolveReady = res; rejectReady = rej })
  const started = new Promise<void>((res, rej) => { resolveStarted = res; rejectStarted = rej })

  const state: ActiveWorkerSession = {
    worker,
    missionId: options.missionId,
    townMissionKind: options.townMissionKind,
    townWorldFaction: options.townWorldFaction,
    gameLaunch: options.gameLaunch,
    started,
  }
  setActiveWorkerSession(state)

  worker.onerror = event => {
    const err = new Error(event.message || 'Worker 執行失敗')
    console.error('[worker-battle] worker error:', err)
    rejectReady(err)
    rejectStarted(err)
  }
  worker.onmessage = event => {
    const data = event.data as { frame?: string | Uint8Array; message?: CoopMessage; ready?: boolean; started?: boolean; progress?: string; error?: string }
    if (data.frame !== undefined) {
      let frame = data.frame
      if (typeof frame === 'string' && frame.startsWith('0{"t":"launch"')) {
        try {
          const msg = JSON.parse(frame.slice(1)) as { payload?: { id?: string } }
          if (msg.payload) msg.payload.id = WORKER_BATTLE_LAUNCH_ID
          frame = `0${JSON.stringify(msg)}`
        } catch { /* pass original */ }
      }
      for (const fn of heard) fn(frame)
      return
    }
    if (data.message) {
      for (const fn of heardPosts) fn(data.message, 0)
      return
    }
    if (data.progress) {
      state.lastProgress = data.progress
      state.onProgress?.(data.progress)
      return
    }
    if (data.ready) { resolveReady(); return }
    if (data.started) { resolveStarted(); return }
    if (data.error) {
      const err = new Error(data.error)
      console.error('[worker-battle] worker error:', data.error)
      rejectReady(err)
      rejectStarted(err)
    }
  }

  const link = { role: 'guest' as const, status: 'connected' as const, address: 'worker', port: 0, error: null, seat: 1, peers: [0] }
  ;(window as unknown as { sagaburstCoop: unknown }).sagaburstCoop = {
    status: async () => link,
    host: async () => link,
    join: async () => link,
    leave: async () => { terminateWorkerBattle() },
    onState: () => () => {},
    onMessage: (fn: (frame: string | Uint8Array) => void) => { heard.add(fn); return () => heard.delete(fn) },
    onPost: (fn: (message: CoopMessage, from: number) => void) => { heardPosts.add(fn); return () => heardPosts.delete(fn) },
    send(frame: string | Uint8Array) {
      if (typeof frame === 'string') worker.postMessage({ frame: `1${frame.slice(1)}` })
      else { frame[0] = 1; worker.postMessage({ frame }) }
    },
  }
  window.addEventListener('pagehide', () => terminateWorkerBattle(), { once: true })

  await ready
  worker.postMessage({ start: startPayload })
}

/**
 * Called at top-level startup before `coopSession().init()`.
 * Spins up the simulation worker, installs the in-page `window.sagaburstCoop` postMessage bridge,
 * and parks the guest launch payload for:
 * - single-player Town four-gate / full-siege defense (`TownBattleWorker`)
 * - single-player Custom Battle & Defense Campaign >= 300 units (`GameBattleWorker`)
 */
export async function prepareWorkerBattleIfNeeded(townEntryKey: string): Promise<boolean> {
  if (getActiveWorkerSession()) return true
  if (sessionStorage.getItem(WORKER_FALLBACK_ONCE_KEY) !== null) {
    sessionStorage.removeItem(WORKER_FALLBACK_ONCE_KEY)
    if (sessionStorage.getItem(GUEST_LAUNCH_KEY) !== null && !hasExternalGuestLaunch()) {
      sessionStorage.removeItem(GUEST_LAUNCH_KEY)
    }
    return false
  }
  const profile = new CareerProfileStore(localStorage).loadChecked().profile
  const hasCoopLink = sessionStorage.getItem(COOP_LINK_KEY) !== null
  const hasGuestLaunch = hasExternalGuestLaunch()
  const hasWindowCoop = Boolean((window as unknown as { sagaburstCoop?: unknown }).sagaburstCoop)
  const supportsWorker = typeof Worker !== 'undefined'

  const townAllowed = shouldLaunchWorkerBattle({
    profile,
    townEntry: sessionStorage.getItem(townEntryKey) === '1',
    search: window.location.search,
    hasCoopLink,
    hasGuestLaunch,
    hasWindowCoop,
    supportsWorker,
  })
  const townMissionKind = townAllowed && profile ? resolveWorkerTownMissionKind(profile) : null
  if (townMissionKind && profile) {
    const local = snapshotStorage(localStorage)
    const session = snapshotStorage(sessionStorage)
    const peaceLocal = buildWorkerBattlePeaceLocal(local)
    const townWorldFaction = resolveCareerTownSceneContext(profile).worldFaction
    sessionStorage.setItem(GUEST_LAUNCH_KEY, JSON.stringify({
      id: WORKER_BATTLE_LAUNCH_ID,
      version: COOP_PROTOCOL_VERSION,
      scene: 'town',
      local: peaceLocal,
      session,
    }))
    const worker = new Worker(new URL('./TownBattleWorker.ts', import.meta.url), { type: 'module' })
    await mountWorkerSession(worker, { local, session }, {
      missionId: profile.activeMission?.id ?? null,
      townMissionKind,
      townWorldFaction,
    })
    return true
  }

  const query = new URLSearchParams(window.location.search)
  const careerGameAllowed = !isNonGameWorkerStartupQuery(query) && shouldLaunchCareerGameWorkerBattle({
    profile,
    search: window.location.search,
    hasCoopLink,
    hasGuestLaunch,
    hasWindowCoop,
    supportsWorker,
  })
  if (careerGameAllowed && profile) {
    const careerLaunch = resolveStoredCareerGameLaunch(profile)
    if (careerLaunch) {
      const gameLaunch = careerCombatLaunchToGameArgs(careerLaunch)
      const local = snapshotStorage(localStorage)
      const session = snapshotStorage(sessionStorage)
      sessionStorage.setItem(GUEST_LAUNCH_KEY, JSON.stringify({
        id: WORKER_BATTLE_LAUNCH_ID,
        version: COOP_PROTOCOL_VERSION,
        scene: 'game',
        config: careerLaunch,
        local,
        session,
      }))
      const worker = new Worker(new URL('../../battle/worker/GameBattleWorker.ts', import.meta.url), { type: 'module' })
      await mountWorkerSession(
        worker,
        {
          local,
          session,
          ...(gameLaunch.battleConfig ? { battleConfig: gameLaunch.battleConfig } : {}),
          ...(gameLaunch.campaignConfig ? { campaignConfig: gameLaunch.campaignConfig } : {}),
          ...(gameLaunch.bridgeLaunch ? { bridgeLaunch: gameLaunch.bridgeLaunch } : {}),
        },
        { missionId: null, gameLaunch },
      )
      return true
    }
  }

  const gameLaunch = readStoredGameWorkerLaunch(profile, townEntryKey)
  const gameAllowed = gameLaunch !== null && shouldLaunchGameWorkerBattle({
    battleConfig: gameLaunch.battleConfig,
    campaignConfig: gameLaunch.campaignConfig,
    search: window.location.search,
    hasCoopLink,
    hasGuestLaunch,
    hasWindowCoop,
    supportsWorker,
  })
  if (gameAllowed && gameLaunch) {
    const local = snapshotStorage(localStorage)
    const session = snapshotStorage(sessionStorage)
    sessionStorage.setItem(GUEST_LAUNCH_KEY, JSON.stringify({
      id: WORKER_BATTLE_LAUNCH_ID,
      version: COOP_PROTOCOL_VERSION,
      scene: 'game',
      config: { kind: 'worker-game' },
      local,
      session,
    }))
    const worker = new Worker(new URL('../../battle/worker/GameBattleWorker.ts', import.meta.url), { type: 'module' })
    await mountWorkerSession(
      worker,
      {
        local,
        session,
        ...(gameLaunch.battleConfig ? { battleConfig: gameLaunch.battleConfig } : {}),
        ...(gameLaunch.campaignConfig ? { campaignConfig: gameLaunch.campaignConfig } : {}),
      },
      { missionId: null, gameLaunch },
    )
    return true
  }

  // A battle this tab ran earlier leaves its launch behind; startup would take it for a lost co-op room
  // and clear the tab's way back into the town or menu.
  if (sessionStorage.getItem(GUEST_LAUNCH_KEY) !== null && !hasExternalGuestLaunch()) sessionStorage.removeItem(GUEST_LAUNCH_KEY)
  return false
}
